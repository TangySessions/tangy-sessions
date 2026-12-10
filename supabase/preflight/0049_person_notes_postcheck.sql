-- READ-ONLY check AFTER applying 0049_person_notes.sql — ONE SELECT
-- statement; it cannot change anything. Every row must show ok = true; the
-- last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'person_notes exists with row-level security on', (select relrowsecurity from pg_class where oid = to_regclass('public.person_notes'))),
  (2, '4 policies (team read, team add, edit, delete)', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'person_notes') = 4),
  (3, '3 triggers (updated_at, audit, author guard)', (select count(*) from pg_trigger where tgrelid = to_regclass('public.person_notes') and not tgisinternal
      and tgname in ('person_notes_set_updated_at', 'person_notes_audit', 'person_notes_guard')) = 3),
  (4, 'anon has no access', not has_table_privilege('anon', 'public.person_notes', 'SELECT') and not has_table_privilege('anon', 'public.person_notes', 'INSERT')),
  (5, 'authenticated may select/insert/update/delete (RLS decides who)',
      has_table_privilege('authenticated', 'public.person_notes', 'SELECT') and has_table_privilege('authenticated', 'public.person_notes', 'INSERT')
      and has_table_privilege('authenticated', 'public.person_notes', 'UPDATE') and has_table_privilege('authenticated', 'public.person_notes', 'DELETE')),
  (6, 'person_notes_guard() not callable by anon or authenticated',
      not has_function_privilege('anon', 'public.person_notes_guard()', 'EXECUTE') and not has_function_privilege('authenticated', 'public.person_notes_guard()', 'EXECUTE')),
  (7, 'body length check present', exists (select 1 from pg_constraint where conrelid = to_regclass('public.person_notes') and contype = 'c' and pg_get_constraintdef(oid) like '%length%')),
  (8, 'table is empty', (select count(*) from public.person_notes) = 0)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0049 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
