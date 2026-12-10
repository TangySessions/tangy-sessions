-- READ-ONLY preflight for 0048_admin_search_people.sql — ONE SELECT
-- statement; it cannot change anything.
--
-- 0048 replaces the body of admin_search(text, integer) (0020) with the same
-- signature, SECURITY DEFINER and search_path, adding two permission-gated
-- result groups, and lets users.manage read saved_artists. No data changes.
--
-- Every row must show ok = true; the last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'admin_search(text, integer) exists', to_regprocedure('public.admin_search(text,integer)') is not null),
  (2, 'admin_search is SECURITY DEFINER with a fixed search_path', exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_search(text,integer)') and prosecdef and proconfig::text like '%search_path%')),
  (3, 'admin_search returns (kind, id, title, subtitle, link)', pg_get_function_result(to_regprocedure('public.admin_search(text,integer)')) = 'TABLE(kind text, id text, title text, subtitle text, link text)'),
  (4, 'admin_search is still the 0020 version (no patron results yet)', (select prosrc not like '%/admin-portal/users/%' from pg_proc where oid = to_regprocedure('public.admin_search(text,integer)'))),
  (5, '0046 applied: saved_artists exists', to_regclass('public.saved_artists') is not null),
  (6, '0047 applied: public_partners and partner profile names exist', to_regclass('public.public_partners') is not null),
  (7, 'has_permission() and current_role_name() exist', to_regprocedure('public.has_permission(text)') is not null and to_regprocedure('public.current_role_name()') is not null),
  (8, 'users.manage is granted to at least one console role', exists (select 1 from public.role_permissions where permission = 'users.manage')),
  (9, 'no "saved_artists: user managers read" policy yet', not exists (select 1 from pg_policies where schemaname = 'public' and policyname = 'saved_artists: user managers read'))
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0048' else 'VERDICT: STOP — do not apply 0048' end, bool_and(ok) from checks
order by n;
