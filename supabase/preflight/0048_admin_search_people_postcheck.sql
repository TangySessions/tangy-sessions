-- READ-ONLY check AFTER applying 0048_admin_search_people.sql — ONE SELECT
-- statement; it cannot change anything. Every row must show ok = true; the
-- last row is the verdict.
with fn as (select p.* from pg_proc p where p.oid = to_regprocedure('public.admin_search(text,integer)'))
, checks(n, check_name, ok) as (values
  (1, 'admin_search(text, integer) exists', exists (select 1 from fn)),
  (2, 'still SECURITY DEFINER with a fixed search_path', exists (select 1 from fn where prosecdef and proconfig::text like '%search_path%')),
  (3, 'same result shape (kind, id, title, subtitle, link)', pg_get_function_result(to_regprocedure('public.admin_search(text,integer)')) = 'TABLE(kind text, id text, title text, subtitle text, link text)'),
  (4, 'new group: accounts for users.manage', exists (select 1 from fn where prosrc like '%/admin-portal/users/%' and prosrc like '%has_permission(''users.manage'')%')),
  (5, 'new group: partner business names for entities.manage', exists (select 1 from fn where prosrc like '%sponsor_profiles%' and prosrc like '%vendor_profiles%' and prosrc like '%venue_profiles%')),
  (6, 'existing groups kept (events, artists, bookings, attendees, messages)', exists (select 1 from fn where prosrc like '%from events e%' and prosrc like '%from artists a%'
      and prosrc like '%from bookings b%' and prosrc like '%from attendee_tickets t%' and prosrc like '%from conversations c%')),
  (7, 'console-role guard still first: returns nothing unless super_admin/admin/staff (grants unchanged by 0048)',
      has_function_privilege('authenticated', 'public.admin_search(text,integer)', 'EXECUTE')
      and exists (select 1 from fn where prosrc like '%current_role_name() not in (''super_admin'', ''admin'', ''staff'')%')),
  (8, 'saved_artists: "user managers read" policy (SELECT) exists',
      exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'saved_artists' and policyname = 'saved_artists: user managers read' and cmd = 'SELECT')),
  (9, 'saved_artists: patrons'' own policies unchanged (3)',
      (select count(*) from pg_policies where schemaname = 'public' and tablename = 'saved_artists' and policyname like 'saved_artists: own %') = 3)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0048 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
