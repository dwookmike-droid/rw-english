-- 009_qa.sql — 학생 질문함 (2026-12-11)
--
-- 학생이 앱에서 글·사진으로 질문을 올리면 여기 쌓인다.
-- 원장 Mac 의 예약 작업(기말고사/_질문답변/)이 service_role 로 새 질문을 가져가
-- 우리 자료에서 답을 찾아 써 넣는다(자동 전송). 선생님은 나중에 기록을 보고 고친다.
--
-- 학생: 자기 질문만 쓰고 읽는다. 답 칸은 못 건드린다.
-- 선생님(is_teacher): 전부 읽고 고친다.
-- 사진: 비공개 버킷 qa-photos, 경로 첫 칸이 자기 uid 인 것만.

create table if not exists public.qa_questions (
  id           bigint generated always as identity primary key,
  student_id   uuid not null default auth.uid() references public.students (id) on delete cascade,
  parent_id    bigint references public.qa_questions (id) on delete cascade,  -- 이어서 묻기
  body         text not null default '' check (char_length(body) <= 2000),
  photo_paths  text[] not null default '{}' check (cardinality(photo_paths) <= 4),
  status       text not null default 'new'
               check (status in ('new', 'working', 'answered', 'failed')),
  answer       text,
  answer_ref   text,          -- 답에 쓴 자료(경로·쪽·문항). 학생 화면에도 보인다
  claimed_at   timestamptz,
  answered_at  timestamptz,
  teacher_note text,          -- 선생님이 고친 기록
  edited_at    timestamptz,
  seen_at      timestamptz,   -- 학생이 답을 연 시각
  created_at   timestamptz not null default now()
);

create index if not exists qa_questions_student on public.qa_questions (student_id, created_at desc);
create index if not exists qa_questions_status  on public.qa_questions (status, created_at);

alter table public.qa_questions enable row level security;

-- 학생: 자기 행 읽기
drop policy if exists qa_self_read on public.qa_questions;
create policy qa_self_read on public.qa_questions
  for select to authenticated using (student_id = auth.uid());

-- 학생: 새 질문만 넣는다. 답·상태는 비운 채로.
drop policy if exists qa_self_insert on public.qa_questions;
create policy qa_self_insert on public.qa_questions
  for insert to authenticated
  with check (student_id = auth.uid() and status = 'new' and answer is null
              and answer_ref is null and teacher_note is null);

-- 선생님: 전부
drop policy if exists qa_teacher_all on public.qa_questions;
create policy qa_teacher_all on public.qa_questions
  for all to authenticated using (public.is_teacher()) with check (public.is_teacher());

-- 학생이 답을 열었다고 표시 (seen_at 만 바꾼다)
create or replace function public.qa_mark_seen(qid bigint) returns void
language sql security definer set search_path = public as $$
  update public.qa_questions set seen_at = now()
   where id = qid and student_id = auth.uid() and seen_at is null and status = 'answered';
$$;
grant execute on function public.qa_mark_seen(bigint) to authenticated;

-- 도배 막기: 한 학생 1시간 30개
create or replace function public.qa_rate_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.qa_questions
       where student_id = new.student_id and created_at > now() - interval '1 hour') >= 30 then
    raise exception '질문이 너무 많습니다. 조금 뒤에 다시 보내 주세요.';
  end if;
  return new;
end $$;
drop trigger if exists qa_rate_limit on public.qa_questions;
create trigger qa_rate_limit before insert on public.qa_questions
  for each row execute function public.qa_rate_limit();

-- ── 사진 버킷 ─────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qa-photos', 'qa-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists qa_photo_insert on storage.objects;
create policy qa_photo_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'qa-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists qa_photo_read on storage.objects;
create policy qa_photo_read on storage.objects
  for select to authenticated
  using (bucket_id = 'qa-photos'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_teacher()));
