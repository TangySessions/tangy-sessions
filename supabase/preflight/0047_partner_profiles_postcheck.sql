-- READ-ONLY check AFTER applying 0047_partner_profiles.sql — ONE SELECT
-- statement; it cannot change anything. Every row must show ok = true; the
-- last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'all five partner tables have avatar_url, tagline, city, instagram, description',
      (select count(*) from information_schema.columns where table_schema = 'public'
        and table_name in ('sponsor_profiles', 'vendor_profiles', 'venue_profiles', 'crew_profiles', 'volunteer_profiles')
        and column_name in ('avatar_url', 'tagline', 'city', 'instagram', 'description')) = 25),
  (2, 'vendor_profiles and venue_profiles have website', (select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('vendor_profiles', 'venue_profiles') and column_name = 'website') = 2),
  (3, 'sponsor_profiles and venue_profiles have is_public, slug, cover_url',
      (select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('sponsor_profiles', 'venue_profiles') and column_name in ('is_public', 'slug', 'cover_url')) = 6),
  (4, 'every named sponsor and venue has a slug',
      not exists (select 1 from public.sponsor_profiles where organization_name is not null and slug is null)
      and not exists (select 1 from public.venue_profiles where property_name is not null and slug is null)),
  (5, 'slugs are unique (indexes present)', to_regclass('public.sponsor_profiles_slug_key') is not null and to_regclass('public.venue_profiles_slug_key') is not null),
  (6, 'no public pages yet (all start OFF)', (select count(*) from public.public_partners) = 0),
  (7, 'public_partners: anon may SELECT, not write', has_table_privilege('anon', 'public.public_partners', 'SELECT') and not has_table_privilege('anon', 'public.public_partners', 'INSERT')),
  (8, 'public_partners has no private columns', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'public_partners'
      and column_name in ('id', 'gstin', 'phone', 'location', 'sponsorship_tier', 'contact_designation', 'emergency_contact', 'email'))),
  (9, 'triggers: sponsor/venue slug and sponsor tier guard', (select count(*) from pg_trigger where not tgisinternal
      and tgname in ('sponsor_profiles_slug', 'venue_profiles_slug', 'sponsor_profiles_tier_guard')) = 3),
  (10, 'trigger functions not callable by anon or authenticated',
      not has_function_privilege('anon', 'public.partner_assign_slug()', 'EXECUTE') and not has_function_privilege('authenticated', 'public.partner_assign_slug()', 'EXECUTE')
      and not has_function_privilege('anon', 'public.guard_sponsor_tier()', 'EXECUTE') and not has_function_privilege('authenticated', 'public.guard_sponsor_tier()', 'EXECUTE')),
  (11, 'partner-avatars bucket: public, 5 MB limit, images only (no SVG)',
      exists (select 1 from storage.buckets where id = 'partner-avatars' and public and file_size_limit = 5242880
              and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']
              and not ('image/svg+xml' = any (allowed_mime_types)) and cardinality(allowed_mime_types) = 5)),
  (12, 'partner-avatars: 4 storage policies (self upload/update/delete, admin manage)',
      (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'partner-avatars:%') = 4),
  (13, 'self-update policies on partner tables unchanged (one per table)',
      (select count(*) from pg_policies where schemaname = 'public' and policyname like '%_profiles: self update'
        and tablename in ('sponsor_profiles', 'vendor_profiles', 'venue_profiles', 'crew_profiles', 'volunteer_profiles')) = 5)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0047 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
