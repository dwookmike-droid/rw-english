-- ===========================================================
--  동대전고 내신 학습 아카이브 — Supabase(Postgres) 스키마
--
--  설계 규칙 하나만 기억하면 된다.
--
--      파트·점수는 시험(term)에 묶고, 단어 기억과 오답은 학생에 묶는다.
--
--  1학기에 네 번 틀린 단어를 2학기 첫날에도 만나게 하려면 단어에 시험 구분이
--  있으면 안 된다. 반대로 "1과 17쪽 한글쓰기 90점"은 그 시험 안에서만 뜻이 있다.
--
--  실행: Supabase 대시보드 → SQL Editor 에 통째로 붙여넣고 Run.
--  되돌리기 전제로 만들지 않았다. 처음 한 번만 돌린다.
-- ===========================================================

-- ── 학생 ────────────────────────────────────────────────────
-- id 는 auth.users 의 id 를 그대로 쓴다(가짜 이메일 <슬러그>@ddj.local 로 가입).
create table if not exists public.students (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null,
  class       text,
  school      text,
  created_at  timestamptz not null default now(),
  last_login  timestamptz
);

-- 선생님. 이 표에 있는 계정만 남의 기록을 본다.
create table if not exists public.teachers (
  id     uuid primary key references auth.users (id) on delete cascade,
  name   text
);

-- ── 시험 ────────────────────────────────────────────────────
create table if not exists public.terms (
  id         text primary key,          -- 예: 'ddj-2026-2-mid'
  label      text not null,             -- '2026 2학기 중간고사'
  subject    text,
  exam_date  date,
  active     boolean not null default true
);

insert into public.terms (id, label, subject, exam_date)
values ('ddj-2026-2-mid', '2026 2학기 중간고사', '영어II', '2026-10-12')
on conflict (id) do nothing;

-- ── 파트 상태 (시험 단위) ───────────────────────────────────
-- 콘텐츠(문단·어휘)는 앱의 정적 JSON 에 있고, 여기에는 그 파트의 id 만 남긴다.
create table if not exists public.part_state (
  student_id  uuid not null references public.students (id) on delete cascade,
  term_id     text not null references public.terms (id),
  part_id     text not null,            -- 'eng2-l1-s1--ko'
  first_pct   int,                      -- 첫 시도 점수. 재시험으로 덮이지 않는다.
  first_at    timestamptz,
  best_pct    int not null default 0,   -- 최고 점수. 클리어 판정은 이걸로.
  last_pct    int,
  tries       int not null default 0,
  cleared_at  timestamptz,
  updated_at  timestamptz not null default now(),
  primary key (student_id, term_id, part_id)
);

-- ── 시도 = 한 판 ────────────────────────────────────────────
create table if not exists public.attempts (
  id          bigserial primary key,
  student_id  uuid not null references public.students (id) on delete cascade,
  term_id     text not null references public.terms (id),
  part_id     text,
  scope       text,
  kind        text,                     -- '힙합 음악 이야기 한글쓰기'
  score       int, total int, pct int,
  duration_s  int,
  created_at  timestamptz not null default now()
);
create index if not exists attempts_student_idx on public.attempts (student_id, created_at desc);
create index if not exists attempts_term_idx    on public.attempts (term_id, created_at desc);

-- ── 문항 단위 기록 ──────────────────────────────────────────
-- 아카이브의 값은 여기서 나온다. "언제 무엇을 뭐라고 틀렸나".
create table if not exists public.attempt_items (
  attempt_id  bigint not null references public.attempts (id) on delete cascade,
  idx         int not null,
  word        text,
  prompt      text,
  answer      text,
  given       text,
  ok          boolean not null default false,
  primary key (attempt_id, idx)
);
create index if not exists attempt_items_word_idx on public.attempt_items (word);

-- ── 단어 기억 (시험을 넘어 누적) ────────────────────────────
create table if not exists public.word_memory (
  student_id  uuid not null references public.students (id) on delete cascade,
  word        text not null,
  box         int  not null default 1,  -- 라이트너 1~5
  right_n     int  not null default 0,
  wrong_n     int  not null default 0,
  last_seen   date,
  first_term  text,                     -- 이 단어를 처음 만난 시험
  primary key (student_id, word)
);

-- ── 가벼운 상태 (연속일·오답노트·이어하기) ──────────────────
create table if not exists public.device_state (
  student_id  uuid not null references public.students (id) on delete cascade,
  key         text not null,
  value       jsonb,
  updated_at  timestamptz not null default now(),
  primary key (student_id, key)
);

-- ── 문항 오류 신고 ──────────────────────────────────────────
create table if not exists public.reports (
  id          bigserial primary key,
  student_id  uuid references public.students (id) on delete set null,
  term_id     text,
  item_id     text,
  where_      text,
  reason      text,
  stem        text,
  status      text default '신규',
  created_at  timestamptz not null default now()
);

-- ===========================================================
--  접근 규칙 (RLS)
--
--  익명 키는 정적 페이지에 그대로 실린다 — 학생이 소스만 열면 보인다.
--  그러니 **키가 아니라 정책이 지킨다.** 학생은 자기 행만, 선생님은 전부.
-- ===========================================================
alter table public.students      enable row level security;
alter table public.teachers      enable row level security;
alter table public.terms         enable row level security;
alter table public.part_state    enable row level security;
alter table public.attempts      enable row level security;
alter table public.attempt_items enable row level security;
alter table public.word_memory   enable row level security;
alter table public.device_state  enable row level security;
alter table public.reports       enable row level security;

create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teachers t where t.id = auth.uid());
$$;

-- 시험 목록은 로그인한 사람 누구나 읽는다.
drop policy if exists terms_read on public.terms;
create policy terms_read on public.terms for select to authenticated using (true);

-- 학생 명단: 자기 행 읽고 쓰기, 선생님은 전부 읽기.
drop policy if exists students_self on public.students;
create policy students_self on public.students
  for all to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists students_teacher on public.students;
create policy students_teacher on public.students
  for select to authenticated using (public.is_teacher());

drop policy if exists teachers_self on public.teachers;
create policy teachers_self on public.teachers for select to authenticated using (id = auth.uid());

-- 학생 자료 네 표: 같은 규칙을 그대로 적용한다.
do $$
declare t text;
begin
  foreach t in array array['part_state','attempts','word_memory','device_state'] loop
    execute format('drop policy if exists %I_self on public.%I', t, t);
    execute format($f$create policy %I_self on public.%I
      for all to authenticated using (student_id = auth.uid()) with check (student_id = auth.uid())$f$, t, t);
    execute format('drop policy if exists %I_teacher on public.%I', t, t);
    execute format($f$create policy %I_teacher on public.%I
      for select to authenticated using (public.is_teacher())$f$, t, t);
  end loop;
end $$;

-- 문항 기록은 시도(attempt)의 주인을 따라간다.
drop policy if exists attempt_items_self on public.attempt_items;
create policy attempt_items_self on public.attempt_items
  for all to authenticated
  using (exists (select 1 from public.attempts a where a.id = attempt_id and a.student_id = auth.uid()))
  with check (exists (select 1 from public.attempts a where a.id = attempt_id and a.student_id = auth.uid()));
drop policy if exists attempt_items_teacher on public.attempt_items;
create policy attempt_items_teacher on public.attempt_items
  for select to authenticated using (public.is_teacher());

-- 신고는 학생이 넣고 선생님이 본다.
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated with check (true);
drop policy if exists reports_teacher on public.reports;
create policy reports_teacher on public.reports for select to authenticated using (public.is_teacher());

-- ===========================================================
--  선생님 계정 만들기 (한 번)
--   1) Supabase → Authentication → Users → Add user 로 이메일·비밀번호 생성
--   2) 그 사용자 id 를 아래에 넣고 실행
--
--   insert into public.teachers (id, name) values ('<uuid>', '강동욱');
-- ===========================================================
