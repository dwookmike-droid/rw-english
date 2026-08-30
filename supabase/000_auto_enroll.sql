-- ===========================================================
--  000_auto_enroll.sql — 라이브 DB 에만 살던 함수의 회수
--
--  backend-supabase.js 가 로그인 직후 rpc/auto_enroll 을 부르는데,
--  정의가 어느 SQL 파일에도 없이 라이브 DB 에만 있었다. 프로젝트를
--  새로 세우면 로그인이 조용히 깨지는 상태였다 — 2026-08-30 에
--  pg_get_functiondef 로 뽑아 여기 둔다.
--
--  이름은 000 이지만 **001 뒤에** 돌려야 한다(terms 확장 컬럼·enrollments 가
--  001 에서 생긴다). 전체 순서: schema → roster → 001 → 002 → 000 → 003 → 004.
--
--  하는 일 — 로그인한 학생의 학교·학년에 맞는 활성 시험(term)을 골라
--  enrollments 에 앉힌다. 없으면 null (currentTerm 이 null 을 받는다).
-- ===========================================================
CREATE OR REPLACE FUNCTION public.auto_enroll()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tid text;
begin
  select t.id into tid
    from public.terms t
    join public.students s on s.id = auth.uid()
   where coalesce(t.active, true)
     and t.school_id = s.school_id
     and (t.grade is null or t.grade = s.grade)
   order by t.sort desc, t.exam_date desc nulls last
   limit 1;
  if tid is null then return null; end if;
  insert into public.enrollments (student_id, term_id) values (auth.uid(), tid)
    on conflict do nothing;
  return tid;
end $function$;

-- pg_get_functiondef 는 권한을 안 보여준다. 새 프로젝트에서도 학생이 부를 수 있게 명시한다.
revoke all on function public.auto_enroll() from public;
grant execute on function public.auto_enroll() to authenticated;
