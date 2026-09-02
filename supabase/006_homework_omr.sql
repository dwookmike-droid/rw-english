-- ===========================================================
--  006_homework_omr.sql — 종이 숙제를 시스템에 태운다
--
--  숙제가 바뀐다. 앞으로 모든 숙제는 **문제와 마킹란이 한 장에 있는 종이**로
--  나가고, 걷은 것을 통으로 스캔하면 채점·분석이 자동으로 붙는다.
--  종이를 만드는 쪽은 `omr/` (로컬 파이썬), 여기는 그 결과가 앉는 자리다.
--
--  ── 왜 exam_scores 가 아니라 homework 인가 ─────────────────
--  003 이 그은 선을 지킨다 — exam_scores 는 **오프라인 시험**이다.
--  숙제를 거기 넣으면 학부모 리포트의 성적 추이에 숙제 점수가 섞여
--  "시험을 몇 번 봤나"가 뜻을 잃는다.
--  게다가 원생 카드·학부모 화면이 이미 homework 를 읽고 있어서,
--  여기에 점수를 얹으면 화면을 새로 만들 필요가 없다.
--
--  실행: Supabase → SQL Editor 에 통째로 붙여넣고 Run. 두 번 돌려도 안전하다.
--  선행: … → 003 → 004_kiosk → 005_ops_integration
-- ===========================================================

-- ── 숙제 세트 ───────────────────────────────────────────────
-- 한 벌 = 같은 문항을 학생 전원에게 낸 것. 학생마다 다른 것은 QR 뿐이다.
--
-- items 와 layout 을 왜 DB 에 두나 — 종이를 만든 노트북이 사라져도
-- **채점을 다시 할 수 있어야 한다.** 좌표는 이미지에서 되찾을 수 없다.
create table if not exists public.hw_sets (
  id               bigserial primary key,
  title            text not null,
  kind             text,                     -- 한글쓰기 / 영어쓰기 / 문장빈칸 / 동반의어 …
  assigned_on      date not null default (now() at time zone 'Asia/Seoul')::date,
  due_on           date,
  source           text,                     -- pack:ddj-2026-2-mid/eng2-l1 · hwp:… · csv:…
  items            jsonb not null default '[]'::jsonb,   -- [{no,q,choices[],answer}]
  layout           jsonb not null default '{}'::jsonb,   -- {member_id: {markers, bubbles}}
  created_by       uuid references public.teachers (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists hw_sets_due_idx on public.hw_sets (due_on desc);

-- ── 숙제 행에 채점 결과 자리 ────────────────────────────────
-- answers 를 남기는 이유 — 점수만으로는 "무엇을 어떻게 틀렸나"를 못 되묻는다.
-- 005 에서 attempt_items 에 고른 답(given)을 남긴 것과 같은 판단이다.
alter table public.homework
  add column if not exists hw_set_id bigint references public.hw_sets (id) on delete set null,
  add column if not exists score     int,
  add column if not exists total     int,
  add column if not exists answers   jsonb,               -- {"1":3,"2":0,"3":-1} 0=무응답 -1=중복
  add column if not exists graded_at timestamptz;

create index if not exists homework_set_idx on public.homework (hw_set_id);
-- 검사 알림이 쓰는 인덱스 — 기한이 지났는데 아직 안 매긴 것.
create index if not exists homework_ungraded_idx
  on public.homework (due_on) where graded_at is null;

drop trigger if exists hw_sets_touch on public.hw_sets;
create trigger hw_sets_touch before update on public.hw_sets
  for each row execute function public.touch_updated_at();

-- ── 접근 규칙 ───────────────────────────────────────────────
-- hw_sets 에는 **정답이 들어 있다.** 학생에게 열면 숙제가 뜻을 잃는다.
alter table public.hw_sets enable row level security;
drop policy if exists hw_sets_teacher on public.hw_sets;
create policy hw_sets_teacher on public.hw_sets for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

-- homework 의 정책은 003 그대로다(학생은 자기 것 읽기, 선생님은 전부).
-- 새 컬럼도 그 정책을 따른다 — 학생이 자기 점수를 보는 것은 막을 이유가 없다.
-- 다만 **정답 자체는 homework 에 없다.** hw_sets 에만 있다.

-- ── 검사할 것 ───────────────────────────────────────────────
-- 출결 탭 신호가 부른다. "다음 시간에 무엇을 검사해야 하나" 한 줄.
create or replace function public.homework_pending()
returns table (hw_set_id bigint, title text, due_on date, n bigint)
language sql stable security definer set search_path = public as $$
  select h.hw_set_id,
         max(s.title)  as title,
         max(h.due_on) as due_on,
         count(*)      as n
    from public.homework h
    join public.hw_sets s on s.id = h.hw_set_id
   where public.is_teacher()
     and h.graded_at is null
     and h.due_on is not null
     and h.due_on <= (now() at time zone 'Asia/Seoul')::date
   group by h.hw_set_id
   order by max(h.due_on)
$$;
grant execute on function public.homework_pending() to authenticated;

-- ===========================================================
--  검산 — 다 0 이 아니면 성공이다
-- ===========================================================
-- select count(*) from information_schema.tables
--  where table_schema='public' and table_name='hw_sets';                       -- 1
-- select count(*) from information_schema.columns
--  where table_schema='public' and table_name='homework'
--    and column_name in ('hw_set_id','score','total','answers','graded_at');   -- 5
-- select count(*) from public.homework_pending();                              -- 0 이상
