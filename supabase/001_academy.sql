-- ===========================================================
--  001_academy.sql — 동대전고 한 벌 → 리드앤라이트 학원 전체
--
--  지금 구조는 "한 학교·한 시험"을 전제로 한다.
--    · 시험 식별자가 배포 전역에 하나 (CONFIG.TERM_ID)
--    · 학생 계정 키에 학교가 없어 다른 학교 동명이인이 같은 계정을 잡는다
--    · 학생이 어느 시험을 보는지 서버가 모른다
--
--  이 마이그레이션이 그 셋을 푼다. **기존 데이터는 지우지 않는다.**
--  표와 컬럼을 더하고, 지금 있는 값들을 동대전고 2학년 시험으로 채워 넣는다.
--
--  실행: Supabase → SQL Editor. 두 번 돌려도 안전하다.
-- ===========================================================

-- ── 학교 ────────────────────────────────────────────────────
-- schools 는 roster.sql 에서 이미 만들었다(동대전고·남대전고·탄방중·법동중).
-- 여기서는 앱이 쓸 짧은 코드(code)를 붙인다 — 로그인 계정 키에 들어간다.
alter table public.schools add column if not exists code text;
alter table public.schools add column if not exists sort int not null default 0;

update public.schools set code = case name
    when '동대전고등학교' then 'ddj'
    when '남대전고등학교' then 'ndj'
    when '탄방중학교'     then 'tb'
    when '법동중학교'     then 'bd'
    else code end
  where code is null;
create unique index if not exists schools_code_uq on public.schools (code) where code is not null;

-- ── 학생 ────────────────────────────────────────────────────
-- 학교·학년은 roster.sql 에서 이미 더했다. 여기서는 로그인 키를 붙인다.
alter table public.students
  add column if not exists auth_email text,
  add column if not exists class      text,
  add column if not exists active     boolean not null default true;

-- 지금 있는 학생(동대전고 2학년)을 승계한다.
update public.students s
   set school_id = coalesce(s.school_id, (select id from public.schools where code = 'ddj')),
       grade     = coalesce(s.grade, '고2')
 where s.school_id is null or s.grade is null;

create index if not exists students_school_idx on public.students (school_id, grade, class);

-- ── 시험 ────────────────────────────────────────────────────
-- 시험이 학교·학년에 매인다. 날짜·기간·통과기준도 시험마다 다르다
-- (지금은 config.js 에 배포 전역 상수로 박혀 있다).
alter table public.terms
  add column if not exists school_id    bigint references public.schools (id),
  add column if not exists grade        text,
  add column if not exists pack_id      text,        -- data/packs/<pack_id>/
  add column if not exists course_start date,
  add column if not exists course_end   date,
  add column if not exists pass_pct     int not null default 80,
  add column if not exists sort         int not null default 0;

update public.terms
   set school_id    = coalesce(school_id, (select id from public.schools where code = 'ddj')),
       grade        = coalesce(grade, '고2'),
       pack_id      = coalesce(pack_id, id),         -- 팩 id = 시험 id (1:1)
       course_start = coalesce(course_start, date '2026-08-27'),
       course_end   = coalesce(course_end,   date '2026-10-11')
 where id = 'ddj-2026-2-mid';

-- ── 학생 ↔ 시험 배정 ────────────────────────────────────────
-- 한 학생이 여러 시험을 볼 수 있다(내신 + 다음 시험). 지금 볼 것은 active 로 고른다.
create table if not exists public.enrollments (
  student_id  uuid not null references public.students (id) on delete cascade,
  term_id     text not null references public.terms (id) on delete cascade,
  active      boolean not null default true,
  assigned_at timestamptz not null default now(),
  primary key (student_id, term_id)
);
create index if not exists enrollments_term_idx on public.enrollments (term_id);

-- 지금 있는 학생 전원을 이번 시험에 배정
insert into public.enrollments (student_id, term_id)
select s.id, 'ddj-2026-2-mid' from public.students s
where s.school_id = (select id from public.schools where code = 'ddj')
on conflict do nothing;

-- ── 단어 기억: 오염된 컬럼 정리 ─────────────────────────────
-- first_term 은 저장할 때마다 '지금 시험'으로 덮여 왔다.
-- "이 단어를 처음 만난 시험"이라는 뜻이 이미 사라진 값이라 읽지 않는다.
alter table public.word_memory add column if not exists first_seen_at timestamptz default now();
comment on column public.word_memory.first_term is
  '폐기. 저장마다 덮여 온 값이라 신뢰할 수 없다. first_seen_at 을 쓴다.';

-- ── 조회 성능 ───────────────────────────────────────────────
create index if not exists part_state_term_idx on public.part_state (term_id);
create index if not exists word_memory_box_idx on public.word_memory (student_id, box);

-- ── 명단 ↔ 계정 잇기 ────────────────────────────────────────
-- 노션에서 가져온 명단(roster)과 실제 가입한 학생을 이름·학교로 맞춰 붙인다.
-- 학생이 스스로 가입하는 방식이라, 명단은 "누가 아직 안 들어왔나"를 보는 눈이 된다.
create or replace function public.link_roster() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.roster r
     set student_id = new.id
   where r.student_id is null
     and r.name = new.name
     and (r.school_id is null or r.school_id = new.school_id);
  return new;
end $$;

drop trigger if exists students_link_roster on public.students;
create trigger students_link_roster after insert or update of name, school_id
  on public.students for each row execute function public.link_roster();

-- 이미 가입해 있는 학생들도 한 번 맞춰 둔다.
update public.roster r
   set student_id = s.id
  from public.students s
 where r.student_id is null and r.name = s.name
   and (r.school_id is null or r.school_id = s.school_id);

-- ── 접근 규칙 ───────────────────────────────────────────────
alter table public.enrollments enable row level security;

drop policy if exists enrollments_self on public.enrollments;
create policy enrollments_self on public.enrollments for select to authenticated
  using (student_id = auth.uid());
drop policy if exists enrollments_teacher on public.enrollments;
create policy enrollments_teacher on public.enrollments for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

-- 시험 목록: 학생은 자기에게 배정된 것만, 선생님은 전부.
drop policy if exists terms_read on public.terms;
create policy terms_read on public.terms for select to authenticated using (
  public.is_teacher()
  or exists (select 1 from public.enrollments e
              where e.term_id = terms.id and e.student_id = auth.uid())
);

-- 학교 목록은 로그인 화면에서 고르는 값이라 누구나 읽는다(이름뿐이다).
drop policy if exists schools_read on public.schools;
create policy schools_read on public.schools for select to anon, authenticated using (true);

-- 학생이 가입할 때 자기 행을 만든다(학교·학년·반을 스스로 적는다).
drop policy if exists students_self on public.students;
create policy students_self on public.students for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
