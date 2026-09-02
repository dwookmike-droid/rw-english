-- ===========================================================
--  007_ops_keys.sql — 수업일지·상담일지의 자연키를 바로잡는다
--
--  005 에서 `(날짜, 제목)`·`(날짜, 이름)` 을 유일키로 잡았다. 노션 실데이터를
--  받아 보니 둘 다 틀렸다.
--
--    수업일지  제목이 **"수요일"·"금요일"** 이다. 요일이라 같은 날 여러 반의
--              일지가 같은 제목을 갖는다. 2026-03-20 하루에만 세 줄이 겹쳤다.
--    상담일지  `이름` 이 title 이 아니라 **학생 relation** 이고, 제목 속성은
--              12행 전부 비어 있다. `(날짜, 이름)` 이 5중으로 겹쳤다.
--
--  둘 다 성격이 같다 — **노션 페이지 하나가 행 하나**다. 학생·날짜의 조합이
--  아니다. 그래서 이관의 열쇠를 notion_page_id 로 옮긴다.
--
--  웹에서 새로 쓰는 줄은 notion_page_id 가 비어 있다. 부분 유일 인덱스라
--  NULL 끼리는 서로 안 부딪히므로 몇 줄이든 들어간다. 그쪽의 "같은 것을 고친다"는
--  화면이 id 로 판단한다(teach.js — 그 날짜의 일지를 열면 고치는 상태가 된다).
--
--  실행: Supabase → SQL Editor. 두 번 돌려도 안전하다.
--  선행: 005 → 006
-- ===========================================================

-- 부분 인덱스(where notion_page_id is not null)를 쓰지 않는다.
-- PostgREST 의 on_conflict 는 조건절을 같이 보내지 않아 부분 인덱스를 못 쓰고
-- `42P10 no unique or exclusion constraint matching` 로 떨어진다(실측).
-- 조건을 떼도 결과는 같다 — 포스트그레스는 NULL 끼리 안 부딪히므로
-- 웹에서 만든 줄(notion_page_id 가 빈 줄)은 몇이든 들어간다.
drop index if exists public.lesson_logs_notion_uniq;
drop index if exists public.counseling_notion_uniq;

alter table public.lesson_logs drop constraint if exists lesson_logs_on_date_title_key;
create unique index lesson_logs_notion_uniq on public.lesson_logs (notion_page_id);

alter table public.counseling drop constraint if exists counseling_on_date_name_key;
create unique index counseling_notion_uniq on public.counseling (notion_page_id);

-- 상담일지 이름 — 노션에서 온 줄은 학생 relation 이 비어 있으면 이름이 없다.
-- not null 을 지키되 사람이 웹에서 채울 수 있게 자리만 만들어 둔다.
alter table public.counseling alter column name set default '무명';

-- ===========================================================
--  검산 — 3 · 0 이면 성공
-- ===========================================================
-- select count(*) from pg_indexes where schemaname='public'
--   and indexname in ('lesson_logs_notion_uniq','counseling_notion_uniq');          -- 2
-- select count(*) from pg_constraint
--  where conname in ('lesson_logs_on_date_title_key','counseling_on_date_name_key'); -- 0
