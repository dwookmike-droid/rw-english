-- ===========================================================
--  005_ops_integration.sql — 노션에 남아 있던 세 가지를 웹으로
--
--  003 에서 출결·성적·수강료·과제를 웹으로 옮겼다. 그때 일부러 남긴 것이
--  **상담일지·수업일지·안내사항** 세 가지였다. "아카이빙이 안 건드리는
--  손글씨 자리"로 두려던 것인데, 결과적으로 선생님이 **두 곳을 쓰게** 됐다.
--
--  진단서([OPS-PLAN] v1.0)가 세운 완성 기준 일곱 중 둘이 여기 걸려 있다.
--      · 발송 이력 ≥ 출석 학생 수 × 수업일   → 표가 없어 0건
--      · 학생 페이지 1곳에서 성적·출석·과제·**상담** 확인 → 상담만 못 봄
--  그래서 셋을 마저 들여온다. 노션은 그날부터 순수 아카이브가 된다.
--
--  ── 여기서 만드는 표 ────────────────────────────────────────
--      messages     발송 이력.  누구에게 언제 뭘 보냈나
--      lesson_logs  수업일지.   그날 무엇을 했나 (클래스 단위, 참여 학생 배열)
--      counseling   상담일지.   상담 → 등록 전환까지
--
--  ── 여기서 고치는 것 ────────────────────────────────────────
--      parent_report()  영역별 점수(sub)와 과제를 학부모 화면에 연다
--
--  실행: Supabase → SQL Editor 에 통째로 붙여넣고 Run. 두 번 돌려도 안전하다.
--  선행: schema.sql → roster.sql → 001 → 002 → 003 → 004_kiosk.sql
-- ===========================================================

-- ── 발송 이력 ───────────────────────────────────────────────
-- 자연키가 없다. 같은 학생에게 같은 날 두 번 보낼 수 있고, 그 두 번은 다른 사건이다.
-- 그래서 노션 dedup 은 sb_id 하나로만 한다(다른 표처럼 (원생,날짜,제목) 을 못 쓴다).
--
-- member_id 가 null 인 행은 **전체 공지**다. 원생 하나를 고르지 않은 발송이 있다.
create table if not exists public.messages (
  id               bigserial primary key,
  member_id        bigint references public.roster (id) on delete cascade,
  sent_at          timestamptz not null default now(),
  kind             text not null default '기타'
                   check (kind in ('데일리리포트','학부모링크','미납안내','공지','상담요약','기타')),
  channel          text not null default '수동'
                   check (channel in ('문자','알림톡','수동')),
  status           text not null default '성공'
                   check (status in ('성공','실패','대기')),
  title            text,
  body             text,
  sent_by          uuid references public.teachers (id),
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists messages_member_idx on public.messages (member_id, sent_at desc);
create index if not exists messages_sent_idx   on public.messages (sent_at desc);
create index if not exists messages_push_idx   on public.messages (notion_synced_at, updated_at);

-- ── 수업일지 ────────────────────────────────────────────────
-- 노션 수업일지는 클래스 단위 한 줄에 참여 학생을 relation 으로 단다.
-- 그 모양을 그대로 옮긴다 — **클래스 표를 새로 만들지 않는다.**
-- 웹에는 클래스가 `roster.class` 텍스트로만 있고, 표를 하나 더 세우면
-- 명단·출결·수업일지 세 곳이 반 이름을 각자 들고 있게 된다.
--
-- 종류별 내용(문법내용·독해내용·단어내용…)은 노션에 아홉 칸이 있는데
-- 수업마다 채워지는 칸이 다르다. 고정 컬럼으로 두면 대부분 비고
-- 과목이 늘 때마다 ALTER 가 필요하다. exam_scores.sub 와 같은 이유로 jsonb 다.
create table if not exists public.lesson_logs (
  id               bigserial primary key,
  on_date          date not null,
  class_label      text,                                  -- 노션 '클래스' 이름 그대로
  title            text not null,
  tags             text[] not null default '{}',          -- 대분류: 문법/독해/회화/단어/듣기/쓰기/토익LC/토익RC/내신
  body             text,                                  -- 수업내용
  detail           jsonb  not null default '{}'::jsonb,   -- {"문법":"…","독해":"…"}
  member_ids       bigint[] not null default '{}',        -- 참여 학생(roster.id)
  taught_by        uuid references public.teachers (id),
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (on_date, title)
);
create index if not exists lesson_logs_date_idx   on public.lesson_logs (on_date desc);
create index if not exists lesson_logs_member_idx on public.lesson_logs using gin (member_ids);
create index if not exists lesson_logs_push_idx   on public.lesson_logs (notion_synced_at, updated_at);

-- ── 상담일지 ────────────────────────────────────────────────
-- member_id 가 **null 일 수 있다.** 상담은 등록 전에 온다 — 아직 원생이 아닌 사람이
-- 이 표의 절반이고, 그 사람들이 등록으로 얼마나 이어졌는지가 이 표를 두는 이유다.
-- 그래서 이름·학교·학년을 직접 들고 있는다(명단에서 못 끌어온다).
--
-- 전화번호 컬럼은 003 과 같은 이유로 만들지 않는다. 상담 연락처는 노션에만 둔다.
create table if not exists public.counseling (
  id               bigserial primary key,
  member_id        bigint references public.roster (id) on delete set null,
  on_date          date not null,
  name             text not null,
  kind             text check (kind in ('전화상담','방문상담')),
  school_label     text,
  grade            text,
  body             text,
  follow_up        text,                    -- 후속조치
  next_on          date,                    -- 다음 상담일
  enrolled         boolean not null default false,   -- 등록 전환 여부 → 상담→등록 비율
  notion_page_id   text,
  notion_synced_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (on_date, name)
);
create index if not exists counseling_date_idx   on public.counseling (on_date desc);
create index if not exists counseling_member_idx on public.counseling (member_id, on_date desc);
create index if not exists counseling_push_idx   on public.counseling (notion_synced_at, updated_at);

-- ── 고친 시각 트리거 ────────────────────────────────────────
-- 003 의 touch_updated_at() 을 그대로 쓴다. 아카이빙이 "밀 대상"을 고르는 잣대다.
do $$
declare t text;
begin
  foreach t in array array['messages','lesson_logs','counseling'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format($f$create trigger %I_touch before update on public.%I
      for each row execute function public.touch_updated_at()$f$, t, t);
  end loop;
end $$;

-- ===========================================================
--  접근 규칙 (RLS) — 셋 다 선생님 전용
--
--  학생에게도 학부모에게도 열지 않는다.
--    · messages   누구에게 뭘 보냈는지는 보낸 쪽의 기록이다
--    · lesson_logs 반 전체의 진도라 다른 아이 이야기가 섞여 있다
--    · counseling  아직 원생이 아닌 사람의 개인정보가 절반이다
-- ===========================================================
alter table public.messages    enable row level security;
alter table public.lesson_logs enable row level security;
alter table public.counseling  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['messages','lesson_logs','counseling'] loop
    execute format('drop policy if exists %I_teacher on public.%I', t, t);
    execute format($f$create policy %I_teacher on public.%I
      for all to authenticated
      using (public.is_teacher()) with check (public.is_teacher())$f$, t, t);
  end loop;
end $$;

-- ===========================================================
--  발송 기록 — 링크를 보냈다고 남기는 한 줄
--
--  화면에서 insert 를 직접 하지 않고 함수를 두는 이유는 sent_by 다.
--  누가 보냈는지는 화면이 아니라 세션이 안다.
-- ===========================================================
create or replace function public.message_log(
  p_member_id bigint, p_kind text, p_channel text, p_title text, p_body text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare new_id bigint;
begin
  if not public.is_teacher() then raise exception '선생님 계정만 기록할 수 있습니다'; end if;
  insert into public.messages (member_id, kind, channel, title, body, sent_by)
  values (p_member_id, coalesce(p_kind, '기타'), coalesce(p_channel, '수동'),
          p_title, p_body, auth.uid())
  returning id into new_id;
  return new_id;
end $$;
grant execute on function public.message_log(bigint, text, text, text, text) to authenticated;

-- ===========================================================
--  학부모 리포트 v2 — 영역별 점수와 과제를 연다
--
--  ⚠ 이 함수의 **최신 정의는 여기다.** 이전 본문은
--     toss-attendance/supabase/migrations/004_kiosk.sql:169 에 있다.
--     004 를 다시 돌린 뒤에는 반드시 005 를 다시 돌려야 한다(순서가 곧 승자다).
--
--  004 대비 달라진 것 둘.
--    1) exams·exam_history 에 `sub`(영역별 점수) 추가.
--       듣기·독해·어휘·어법 점수다. "몇 점"보다 "어디서 깎였나"가 학부모에게 쓸모 있다.
--       memo·오답번호는 여전히 안 내려간다.
--    2) `homework` 최근 10개 추가. 제목·낸 날·마감·제출일·상태까지만.
--       body 와 comment 는 안 내려간다 — 003 이 memo·note 를 뺀 것과 같은 선이다.
-- ===========================================================
create or replace function public.parent_report(p_token text, p_last4 text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lnk    public.parent_links%rowtype;
  m      public.roster%rowtype;
  fails  int;
  today  date := (now() at time zone 'Asia/Seoul')::date;
  from_d date;
begin
  from_d := today - 34;                     -- 5주. 달이 바뀌어도 지난달 끝이 보인다

  select * into lnk from public.parent_links
   where token = p_token and active and revoked_at is null;
  if not found then
    insert into public.parent_link_attempts (token, ok) values (coalesce(p_token, ''), false);
    return jsonb_build_object('ok', false, 'reason', 'link');
  end if;

  select count(*) into fails from public.parent_link_attempts
   where token = p_token and not ok and at > now() - interval '10 minutes';
  if fails >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;

  if lnk.phone_last4 is distinct from p_last4 then
    insert into public.parent_link_attempts (token, ok) values (p_token, false);
    return jsonb_build_object('ok', false, 'reason', 'phone');
  end if;

  insert into public.parent_link_attempts (token, ok) values (p_token, true);
  update public.parent_links
     set view_count = view_count + 1, last_seen_at = now()
   where token = p_token;

  select * into m from public.roster where id = lnk.member_id;

  return jsonb_build_object(
    'ok',   true,
    'now',  to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
    'student', jsonb_build_object(
      'name',   m.name,
      'grade',  m.grade,
      'class',  m.class,
      'school', (select name from public.schools where id = m.school_id)),

    'memo', nullif(btrim(coalesce(m.parent_memo, '')), ''),

    'attendance', jsonb_build_object(
      'from', from_d, 'to', today,
      'days', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'd', on_date, 's', status,
                 'in', check_in_at, 'out', check_out_at) order by on_date)
          from public.attendance
         where member_id = m.id and on_date between from_d and today), '[]'::jsonb)),

    -- 시험 최근 5개. sub 가 여기서부터 들어간다. memo·wrong_nos 는 여전히 안 간다.
    'exams', coalesce((
      select jsonb_agg(jsonb_build_object(
               'd', e.taken_on, 'title', e.title, 'cat', e.category,
               'score', e.score, 'total', e.total, 'pct', e.pct, 'band', e.grade_band,
               'sub', e.sub)
             order by e.taken_on desc)
        from (select * from public.exam_scores
               where member_id = m.id order by taken_on desc limit 5) e), '[]'::jsonb),

    'att_history', coalesce((
      select jsonb_agg(jsonb_build_object('m', ym, 'c', cs) order by ym)
        from (select ym, jsonb_object_agg(status, n) as cs
                from (select to_char(on_date, 'YYYY-MM') as ym, status, count(*) as n
                        from public.attendance
                       where member_id = m.id
                       group by 1, status) s
               group by ym) g), '[]'::jsonb),

    'exam_history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'd', e.taken_on, 'title', e.title, 'cat', e.category,
               'score', e.score, 'total', e.total, 'pct', e.pct, 'band', e.grade_band,
               'sub', e.sub)
             order by e.taken_on)
        from (select * from public.exam_scores
               where member_id = m.id order by taken_on limit 400) e), '[]'::jsonb),

    -- 과제 최근 10개. 낸 것·낸 날·마감·제출일·상태까지.
    -- 본문(body)과 선생님 코멘트(comment)는 안 내려간다.
    'homework', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', h.title, 'a', h.assigned_on, 'due', h.due_on,
               'done', h.submitted_on, 's', h.status)
             order by h.assigned_on desc nulls last)
        from (select * from public.homework
               where member_id = m.id
               order by assigned_on desc nulls last limit 10) h), '[]'::jsonb),

    'study', case when m.student_id is null then null else jsonb_build_object(
      'plays7',  (select count(*) from public.attempts
                   where student_id = m.student_id and created_at > now() - interval '7 days'),
      'items7',  (select coalesce(sum(total), 0) from public.attempts
                   where student_id = m.student_id and created_at > now() - interval '7 days'),
      'min7',    (select coalesce(round(sum(duration_s) / 60.0), 0) from public.attempts
                   where student_id = m.student_id and created_at > now() - interval '7 days'),
      'cleared', (select count(*) from public.part_state ps
                    join public.terms t on t.id = ps.term_id
                   where ps.student_id = m.student_id
                     and ps.best_pct >= coalesce(t.pass_pct, 80)))
    end,

    'tuition', coalesce(
      (select jsonb_build_object('period', period_label, 'amount', amount,
              'due', due_on, 'paid', paid_on,
              'state', case when due_on >= today - 3 then 'pending' else 'overdue' end)
         from public.tuition
        where member_id = m.id and paid_on is null
        order by due_on limit 1),
      (select jsonb_build_object('period', period_label, 'amount', amount,
              'due', due_on, 'paid', paid_on, 'state', 'paid')
         from public.tuition
        where member_id = m.id and paid_on is not null
        order by due_on desc limit 1))
  );
end $$;

revoke all on function public.parent_report(text, text) from public;
grant execute on function public.parent_report(text, text) to anon, authenticated;

-- ===========================================================
--  검산 — Run 뒤에 이 세 줄이 다 0 이 아니면 성공이다
-- ===========================================================
-- select count(*) from information_schema.tables
--  where table_schema = 'public' and table_name in ('messages','lesson_logs','counseling');   -- 3
-- select count(*) from pg_policies
--  where schemaname = 'public' and tablename in ('messages','lesson_logs','counseling');      -- 3
-- select (parent_report('없는토큰','0000') ->> 'reason') = 'link';                            -- t
