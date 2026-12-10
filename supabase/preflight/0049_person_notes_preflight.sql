-- READ-ONLY preflight for 0049_person_notes.sql — ONE SELECT statement; it
-- cannot change anything.
--
-- 0049 creates a new person_notes table (private team notes on a person) with
-- its triggers and policies. It changes no existing table or row.
--
-- Every row must show ok = true; the last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'profiles table exists', to_regclass('public.profiles') is not null),
  (2, 'set_updated_at() exists (0005)', to_regprocedure('public.set_updated_at()') is not null),
  (3, 'audit_row_change() exists (0017)', to_regprocedure('public.audit_row_change()') is not null),
  (4, 'has_permission(text) exists', to_regprocedure('public.has_permission(text)') is not null),
  (5, 'users.manage and entities.manage are granted to console roles',
      exists (select 1 from public.role_permissions where permission = 'users.manage') and exists (select 1 from public.role_permissions where permission = 'entities.manage')),
  (6, 'person_notes does not exist yet', to_regclass('public.person_notes') is null),
  (7, 'person_notes_guard() does not exist yet', to_regprocedure('public.person_notes_guard()') is null)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0049' else 'VERDICT: STOP — do not apply 0049' end, bool_and(ok) from checks
order by n;
