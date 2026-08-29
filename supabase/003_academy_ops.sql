-- ===========================================================
--  003_academy_ops.sql — 학습앱 → 학원 관리 플랫폼
--
--  지금까지 이 DB 는 **학생이 앱에서 푼 것**만 담았다.
--  파트 점수·단어 상자·문항 오답. 전부 학생이 스스로 만든 행이다.
--
--  여기서 담기 시작하는 것은 성격이 다르다 — **선생님이 만드는 행**이다.
--  출결·시험 성적·수강료. 학생은 읽기만 하고, 학부모는 그중 일부만 본다.
--
--  ── 왜 노션이 아니라 여기인가 ──────────────────────────────
--  노션에 표는 이미 다 있다(출석부 252행·시험 216행·과제 174행).
--  그런데 출석부는 3주가 비었고 수강료는 3월에 멈췄다. 표가 없어서가 아니라
--  **손으로 넣는 부담** 때문이다. 그래서 입력을 웹앱으로 옮기고,
--  노션은 밤마다 받아 쌓는 아카이브가 된다(scripts/notion-archive.mjs).
--
--  ── 세 표의 역할 ──────────────────────────────────────────
--      roster    원생(사람).   출결·성적·수강료·학부모링크의 주인. 앱 가입과 무관
--      students  앱 계정.      part_state·attempts·word_memory 의 주인. auth 1:1
--      잇는 줄   roster.student_id  ← link_roster() 트리거 또는 QR 등록이 채운다
--
--  원생을 `students` 에 못 붙이는 이유 — `students.id` 가 `auth.users.id` 라
--  **아직 앱에 가입하지 않은 아이는 행 자체가 없다.** 그 아이도 출석은 찍어야 한다.
--  그래서 이미 노션 page id 와 학교·학년·반을 들고 있는 `roster` 를 원생 마스터로 쓴다.
--  표 이름은 바꾸지 않는다 — 바꾸면 roster.sql · 001_academy.sql ·
--  js/backend-supabase.js 세 곳이 동시에 깨진다.
--
--  실행: Supabase → SQL Editor 에 통째로 붙여넣고 Run. 두 번 돌려도 안전하다.
--  선행: schema.sql → roster.sql → 001_academy.sql → 002_school_lookup.sql
-- ===========================================================

comment on table public.roster is
  '원생 마스터. 출결·성적·수강료·학부모링크가 이 표를 가리킨다. 앱 계정(students)과는 student_id 로 이어진다.';

-- ── 공통: 고친 시각 ─────────────────────────────────────────
-- 노션 아카이빙이 "밀 대상"을 고르는 잣대다 — notion_synced_at < updated_at 이면 민다.
-- 이 값이 안 움직이면 고친 것이 노션에 영영 안 간다.
-- 단, 아카이버가 성공 표시로 notion_synced_at 만 갱신하는 UPDATE 는 '고침'이 아니다 —
-- 여기서 updated_at 을 같이 올리면 synced < updated 가 영원히 참이 되어 전 행이 매일 다시 밀린다.
-- to_jsonb 로 보는 이유: 이 트리거를 쓰는 표 중 notion_synced_at 이 없는 표(classes 등)도 안전하게.
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  if to_jsonb(new) ? 'notion_synced_at'
     and (to_jsonb(new)->>'notion_synced_at') is distinct from (to_jsonb(old)->>'notion_synced_at') then
    return new;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ── 원생 ────────────────────────────────────────────────────
alter table public.roster
  add column if not exists enrolled_on      date,
  add column if not exists left_on          date,
  add column if not exists goal_grade       text,     -- 노션 '목표 등급' S/A/B/C
  add column if not exists parent_memo      text,     -- 학부모 리포트에 뜨는 한마디. 비면 안 뜬다
  add column if not exists sort             int not null default 0,
  add column if not exists updated_at       timestamptz not null default now(),
  add column if not exists notion_synced_at timestamptz;

-- 전화번호 컬럼은 **일부러 만들지 않는다.**
-- 학부모 확인에는 뒷 4자리면 되고, 그건 parent_links 에만 들어간다.
-- 전체 번호는 노션에만 둔다 — 안 옮기는 것이 안 새게 하는 유일하게 확실한 방법이다.

-- ── 출결 ────────────────────────────────────────────────────
-- 하루 한 줄. 학생이 QR 로 찍든 선생님이 탭으로 찍든 같은 줄에 앉는다.
create table if not exists public.attendance (
  id               bigserial primary key,
  member_id        bigint not null references public.roster (id) on delete cascade,
  on_date          date   not null,
  status           text   not null default '출석'
                   check (status in ('출석','결석','지각','보강','휴강')),
  source           text   not null default 'teacher'
                   check (source in ('teacher','qr')),
  note             text,                    -- 선생님 내부용. 학부모에게 안 간다
  marked_by        uuid references public.teachers (id),
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (member_id, on_date)
);
create index if not exists attendance_date_idx   on public.attendance (on_date desc);
create index if not exists attendance_member_idx on public.attendance (member_id, on_date desc);
create index if not exists attendance_push_idx   on public.attendance (notion_synced_at, updated_at);

-- ── 시험 성적 (오프라인 시험) ───────────────────────────────
-- 학생이 앱에서 푼 `attempts` 와 **합치지 않는다.**
-- 하나는 학생이 만드는 행, 하나는 선생님이 만드는 행이라 접근 규칙이 정반대다.
create table if not exists public.exam_scores (
  id               bigserial primary key,
  member_id        bigint not null references public.roster (id) on delete cascade,
  taken_on         date   not null,
  category         text   not null default '내신'
                   check (category in ('모의고사','내신','단어','문법','듣기','기타')),
  title            text   not null,
  score            numeric,
  total            numeric,
  raw_score        numeric,                 -- 모의고사 100점 환산 원점수
  pct              numeric generated always as
                   (case when total > 0 then round(100 * score / total) end) stored,
  grade_band       text,                    -- 1등급 … 9등급
  -- 영역별 점수. 노션은 듣기·독해·어휘·어법 네 칸을 쓰는데 시험유형마다 채워지는 게 달라
  -- 고정 컬럼으로 두면 대부분 비고 유형이 늘 때마다 ALTER 가 필요하다.
  sub              jsonb  not null default '{}'::jsonb,
  wrong_nos        text,                    -- '33,34,37'
  status           text,                    -- 미진행/재시험/완료/통과
  memo             text,                    -- 선생님 내부용. 학부모 RPC 가 안 내려준다
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (member_id, taken_on, title)
);
create index if not exists exam_scores_member_idx on public.exam_scores (member_id, taken_on desc);
create index if not exists exam_scores_push_idx   on public.exam_scores (notion_synced_at, updated_at);

-- ── 수강료 ──────────────────────────────────────────────────
-- '미납' 을 컬럼으로 저장하지 않는다. 노션의 미납판단 수식은 오늘 날짜에 기대므로
-- 저장하는 순간 썩는다(3월에 멈춘 뒤로 4~6월 내내 틀린 값을 뿌렸다).
-- 읽는 쪽에서 paid_on 과 due_on 으로 그때그때 센다.
create table if not exists public.tuition (
  id               bigserial primary key,
  member_id        bigint not null references public.roster (id) on delete cascade,
  period_label     text   not null,          -- '2026-09'
  amount           int,
  due_on           date   not null,
  paid_on          date,
  method           text check (method in ('현금','카드','계좌이체','기타')),
  toss_payment_id  text unique,              -- 토스플레이스 웹훅이 채운다
  memo             text,
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (member_id, period_label)
);
create index if not exists tuition_due_idx  on public.tuition (due_on) where paid_on is null;
create index if not exists tuition_push_idx on public.tuition (notion_synced_at, updated_at);

-- ── 과제 ────────────────────────────────────────────────────
-- 표만 먼저 만든다. 노션 과제 174행을 받을 자리이고, 화면은 뒤 단계다.
create table if not exists public.homework (
  id               bigserial primary key,
  member_id        bigint not null references public.roster (id) on delete cascade,
  assigned_on      date,
  due_on           date,
  submitted_on     date,
  title            text not null,
  status           text check (status in ('우수','완료','미완료','안 함')),
  body             text,
  comment          text,
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (member_id, assigned_on, title)
);
create index if not exists homework_member_idx on public.homework (member_id, assigned_on desc);

-- ── 학부모 링크 ─────────────────────────────────────────────
-- 1차 자물쇠는 이 32자 토큰이다. 전화 뒷 4자리는 1만 가지뿐이라
-- **링크를 잘못 보냈거나 단톡방에 샜을 때**를 막는 2차 자물쇠다.
create table if not exists public.parent_links (
  token        text primary key,
  member_id    bigint not null references public.roster (id) on delete cascade,
  phone_last4  text not null check (phone_last4 ~ '^[0-9]{4}$'),
  active       boolean not null default true,
  view_count   int not null default 0,
  last_seen_at timestamptz,
  created_by   uuid references public.teachers (id),
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz
);
create index if not exists parent_links_member_idx on public.parent_links (member_id) where active;

-- 뒷 4자리 무차별 대입을 막는 데만 쓴다. 모르는 토큰의 시도도 남기므로 FK 를 걸지 않는다.
create table if not exists public.parent_link_attempts (
  id    bigserial primary key,
  token text not null,
  ok    boolean not null,
  at    timestamptz not null default now()
);
create index if not exists parent_link_attempts_idx on public.parent_link_attempts (token, at desc);

-- ── 학생 카드 QR (계정 등록) ────────────────────────────────
-- 학생마다 한 장 인쇄해 준다. 자기 폰으로 찍으면 그 폰이 그 원생이 된다.
-- 이름·학교로 명단에 이어 붙이다 조용히 실패하던 문제가 여기서 사라진다 —
-- 이 토큰은 명단 줄을 **직접** 가리킨다.
create table if not exists public.enroll_tokens (
  token      text primary key,
  member_id  bigint not null references public.roster (id) on delete cascade,
  created_by uuid references public.teachers (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_at    timestamptz,
  used_by    uuid references public.students (id)
);

-- ── 교실 QR (매일 출석) ─────────────────────────────────────
create table if not exists public.checkin_codes (
  code       text primary key,
  label      text,                          -- '본원 교실'
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ── 고친 시각 트리거 ────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['roster','attendance','exam_scores','tuition','homework'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format($f$create trigger %I_touch before update on public.%I
      for each row execute function public.touch_updated_at()$f$, t, t);
  end loop;
end $$;

-- ===========================================================
--  접근 규칙 (RLS)
--
--  익명 키는 js/config.js 에 커밋돼 인터넷에 있다. **정책이 유일한 자물쇠다.**
--
--  기존 DO 루프(schema.sql:161-172)를 다시 돌리지 않는다. 그 루프는 `_self` 가
--  `for all` 이라 학생이 쓸 수 있는데, 출결·성적·수강료는 학생이 쓰면 안 된다.
--  그래서 **읽기만 주는 루프를 따로 돈다.** 접두사 규칙(<표>_self / <표>_teacher)은 그대로.
-- ===========================================================

alter table public.attendance           enable row level security;
alter table public.exam_scores          enable row level security;
alter table public.tuition              enable row level security;
alter table public.homework             enable row level security;
alter table public.parent_links         enable row level security;
alter table public.parent_link_attempts enable row level security;
alter table public.enroll_tokens        enable row level security;
alter table public.checkin_codes        enable row level security;

-- 내 명단 줄. security definer 인 이유 — roster_self 정책이 select 에 걸려 있어
-- 정책 평가 중에 재귀가 생길 수 있다. 돌려주는 값이 자기 id 하나뿐이라 노출 위험은 없다.
create or replace function public.my_member_id() returns bigint
language sql stable security definer set search_path = public as $$
  select id from public.roster where student_id = auth.uid() limit 1
$$;

do $$
declare t text;
begin
  foreach t in array array['attendance','exam_scores','homework'] loop
    execute format('drop policy if exists %I_self on public.%I', t, t);
    execute format($f$create policy %I_self on public.%I
      for select to authenticated using (member_id = public.my_member_id())$f$, t, t);
    execute format('drop policy if exists %I_teacher on public.%I', t, t);
    execute format($f$create policy %I_teacher on public.%I
      for all to authenticated
      using (public.is_teacher()) with check (public.is_teacher())$f$, t, t);
  end loop;
end $$;

-- 수강료는 학생에게도 안 보인다. 돈 이야기는 선생님과 학부모 사이의 것이다.
drop policy if exists tuition_teacher on public.tuition;
create policy tuition_teacher on public.tuition for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

-- 링크·토큰·교실코드는 선생님만. 학생도 못 본다.
do $$
declare t text;
begin
  foreach t in array array['parent_links','parent_link_attempts','enroll_tokens','checkin_codes'] loop
    execute format('drop policy if exists %I_teacher on public.%I', t, t);
    execute format($f$create policy %I_teacher on public.%I
      for all to authenticated
      using (public.is_teacher()) with check (public.is_teacher())$f$, t, t);
  end loop;
end $$;

-- ===========================================================
--  학부모 — 세션이 없는 손님
--
--  표 정책에 `to anon` 을 **한 줄도 주지 않는다.** 익명 롤이 어떤 표에도 닿지 않는 것이
--  유일하게 안전한 상태다. 대신 함수 하나만 연다.
--
--  이 함수의 select 목록이 곧 개인정보 노출 상한이다. 그래서 짧아야 하고,
--  다른 원생의 어떤 행도, exam_scores.memo 도, attendance.note 도 내려보내지 않는다.
-- ===========================================================
-- 함수 본문은 **004_kiosk.sql 에 있다.**
--
-- 학부모에게 보여 줄 등원 시각(`attendance.check_in_at`)이 004 에서 생기기 때문이다.
-- 여기에 두면 아직 없는 컬럼을 읽는 함수가 되고, 004 에서 다시 정의하면
-- 같은 함수가 두 파일에 생겨 어느 쪽이 진짜인지 모르게 된다.
--
-- 여기(003)에는 학부모 링크 **표와 발급 함수**까지만 둔다.

-- 링크 발급. 재발급하면 옛 토큰은 그 자리에서 죽는다.
create or replace function public.parent_link_issue(p_member_id bigint, p_last4 text)
returns text
language plpgsql security definer set search_path = public as $$
declare tok text;
begin
  if not public.is_teacher() then raise exception '선생님 계정만 발급할 수 있습니다'; end if;
  if p_last4 !~ '^[0-9]{4}$' then raise exception '전화 뒷 4자리를 숫자로 넣어 주세요'; end if;

  update public.parent_links set active = false, revoked_at = now()
   where member_id = p_member_id and active;

  tok := replace(gen_random_uuid()::text, '-', '');   -- 32자. pgcrypto 없이 된다
  insert into public.parent_links (token, member_id, phone_last4, created_by)
  values (tok, p_member_id, p_last4, auth.uid());
  return tok;
end $$;
grant execute on function public.parent_link_issue(bigint, text) to authenticated;

-- ===========================================================
--  QR — 등록과 출석
-- ===========================================================

-- 학생 카드 QR 을 찍고 로그인한 뒤 부른다. 그 계정이 이 명단 줄의 주인이 된다.
create or replace function public.enroll_claim(p_token text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.enroll_tokens%rowtype; m public.roster%rowtype;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'reason', 'auth'); end if;

  select * into t from public.enroll_tokens where token = p_token;
  if not found
     or (t.expires_at is not null and t.expires_at < now())
     or (t.used_at is not null and t.used_by is distinct from auth.uid()) then
    return jsonb_build_object('ok', false, 'reason', 'token');
  end if;

  select * into m from public.roster where id = t.member_id;
  -- 이미 다른 계정이 이 원생을 잡고 있으면 막는다. 두 계정이 한 사람을 가리키면
  -- 기록이 둘로 갈리고 어느 쪽이 진짜인지 나중에 알 수 없다.
  if m.student_id is not null and m.student_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'reason', 'taken');
  end if;

  update public.roster set student_id = auth.uid() where id = m.id;
  update public.enroll_tokens set used_at = now(), used_by = auth.uid() where token = p_token;

  return jsonb_build_object('ok', true, 'member_id', m.id, 'name', m.name,
                            'grade', m.grade, 'class', m.class);
end $$;
grant execute on function public.enroll_claim(text) to authenticated;

-- 교실 QR. 학생이 등원해서 찍는다.
-- **선생님이 이미 찍어 둔 줄은 안 덮는다** — 지각·결석 판단을 학생 태그가 지우면 안 된다.
create or replace function public.checkin(p_code text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid bigint; today date; existing text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'reason', 'auth'); end if;
  if not exists (select 1 from public.checkin_codes where code = p_code and active) then
    return jsonb_build_object('ok', false, 'reason', 'code');
  end if;

  mid := public.my_member_id();
  if mid is null then return jsonb_build_object('ok', false, 'reason', 'member'); end if;

  today := (now() at time zone 'Asia/Seoul')::date;
  select status into existing from public.attendance where member_id = mid and on_date = today;

  insert into public.attendance (member_id, on_date, status, source)
  values (mid, today, '출석', 'qr')
  on conflict (member_id, on_date) do nothing;

  return jsonb_build_object('ok', true, 'date', today,
                            'status', coalesce(existing, '출석'),
                            'already', existing is not null);
end $$;
grant execute on function public.checkin(text) to authenticated;

-- ===========================================================
--  검산 — 주석이 아니라 실제로 돈다.
--
--  새 표에 `enable row level security` 를 한 줄 빠뜨리면 그 표가 통째로
--  인터넷에 공개된다. 익명 키가 페이지에 실려 있기 때문이다.
--  그래서 마이그레이션 끝에서 직접 센다. 하나라도 있으면 여기서 멈춘다.
-- ===========================================================
do $$
declare mine text; others text;
  new_tables text[] := array['attendance','exam_scores','tuition','homework',
                             'parent_links','parent_link_attempts','enroll_tokens','checkin_codes'];
begin
  -- 이 파일이 만든 표는 하나라도 새면 **멈춘다.**
  select string_agg(c.relname, ', ' order by c.relname) into mine
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and c.relname = any (new_tables) and not c.relrowsecurity;
  if mine is not null then
    raise exception 'RLS 가 안 걸린 새 표가 있습니다: %', mine;
  end if;

  -- 그 밖의 표는 알리기만 한다. 이 마이그레이션과 무관한 옛 표 하나 때문에
  -- 전체가 롤백되면 고칠 수 있는 것까지 못 고친다.
  select string_agg(c.relname, ', ' order by c.relname) into others
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and not c.relname = any (new_tables) and not c.relrowsecurity;
  if others is not null then
    raise warning '⚠ RLS 가 안 걸린 다른 표가 있습니다 (익명 키로 읽힐 수 있습니다): %', others;
  end if;

  raise notice '003_academy_ops.sql 적용 완료 — 새 표 8개에 RLS 가 걸려 있습니다.';
end $$;
