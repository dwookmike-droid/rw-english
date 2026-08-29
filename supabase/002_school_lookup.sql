-- ===========================================================
--  002_school_lookup.sql — 학교를 목록이 아니라 '대조'로 받는다
--
--  첫 화면에 학교 목록을 그리면 **학원 밖 사람도 어느 학교를 가르치는지 본다.**
--  주소만 알면 열리는 페이지라 목록 자체가 정보가 된다.
--
--  그렇다고 학생이 친 글자를 그대로 믿으면 계정이 갈린다 —
--  "동대전고", "동대전고등학교", "동대전 고"가 각각 다른 학생이 되어
--  한 사람의 기록이 세 조각으로 쪼개진다.
--
--  그래서 **학생은 치고, 서버가 대조한다.** 등록된 학교만 통과하고,
--  띄어쓰기·'등학교' 같은 꼬리는 서버가 알아서 떼고 맞춘다.
-- ===========================================================

-- 대조용 정규화 — 공백/점 제거, '고등학교→고', '중학교→중', 소문자.
create or replace function public.norm_school(t text) returns text
language sql immutable set search_path = public as $fn$
  select regexp_replace(
           replace(replace(replace(lower(coalesce(t,'')), ' ', ''), '·', ''), '.', ''),
           '(고등학교|중학교|초등학교)$',
           case
             when lower(coalesce(t,'')) like '%고등학교' then '고'
             when lower(coalesce(t,'')) like '%중학교'   then '중'
             else '초'
           end);
$fn$;

-- 학생이 친 이름 → 학교 한 줄. 못 맞히면 아무것도 안 돌려준다(목록 열거 불가).
create or replace function public.resolve_school(t text)
returns table (school_id bigint, code text, name text)
language sql stable security definer set search_path = public as $fn$
  select s.id, s.code, s.name
    from public.schools s
   where public.norm_school(s.name) = public.norm_school(t)
      or lower(s.code) = lower(trim(coalesce(t,'')))
   limit 1;
$fn$;

grant execute on function public.resolve_school(text) to anon, authenticated;
grant execute on function public.norm_school(text)    to anon, authenticated;

-- 학교 목록의 익명 공개를 닫는다. 로그인한 뒤(대시보드)에만 읽힌다.
drop policy if exists schools_read on public.schools;
create policy schools_read on public.schools for select to authenticated using (true);
