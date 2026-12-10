-- READ-ONLY preflight for 0047_partner_profiles.sql — ONE SELECT statement;
-- it reads catalogs and counts rows; it cannot change anything.
--
-- 0047 adds profile columns to the five partner tables, public-page columns
-- and slugs to sponsor_profiles / venue_profiles (every page starts OFF), the
-- public_partners view, a sponsor-tier guard, and the public partner-avatars
-- bucket. It fills slugs for existing sponsor and venue rows (which also bumps
-- their updated_at); no other existing value changes.
--
-- Every row must show ok = true; the last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'sponsor/vendor/venue/crew/volunteer profile tables exist',
      to_regclass('public.sponsor_profiles') is not null and to_regclass('public.vendor_profiles') is not null and to_regclass('public.venue_profiles') is not null
      and to_regclass('public.crew_profiles') is not null and to_regclass('public.volunteer_profiles') is not null),
  (2, 'content_slugify(text) exists (0028)', to_regprocedure('public.content_slugify(text)') is not null),
  (3, 'is_admin() and set_updated_at() exist', to_regprocedure('public.is_admin()') is not null and to_regprocedure('public.set_updated_at()') is not null),
  (4, 'collaborations has user_id, type and status', (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'collaborations' and column_name in ('user_id', 'type', 'status')) = 3),
  (5, 'collaboration_type has ''sponsor'' and ''venue_host''', (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'collaboration_type' and e.enumlabel in ('sponsor', 'venue_host')) = 2),
  (6, 'sponsor_profiles.website exists (kept as is)', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sponsor_profiles' and column_name = 'website')),
  (7, 'vendor_profiles.description and venue_profiles.description exist (kept as is)',
      (select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('vendor_profiles', 'venue_profiles') and column_name = 'description') = 2),
  (8, 'none of the new columns exist yet (no clash)', not exists (select 1 from information_schema.columns where table_schema = 'public'
      and table_name in ('sponsor_profiles', 'vendor_profiles', 'venue_profiles', 'crew_profiles', 'volunteer_profiles')
      and column_name in ('avatar_url', 'tagline', 'city', 'instagram', 'is_public', 'slug', 'cover_url'))),
  (9, 'public_partners, partner_assign_slug(), guard_sponsor_tier() do not exist yet',
      to_regclass('public.public_partners') is null and to_regprocedure('public.partner_assign_slug()') is null and to_regprocedure('public.guard_sponsor_tier()') is null),
  (10, 'no partner-avatars storage policies yet', not exists (select 1 from pg_policies where schemaname = 'storage' and policyname like 'partner-avatars:%')),
  (11, '(informational) rows: sponsors ' || (select count(*) from public.sponsor_profiles)::text || ', venue hosts ' || (select count(*) from public.venue_profiles)::text
      || ', vendors ' || (select count(*) from public.vendor_profiles)::text || ' — all public pages start OFF', true),
  (12, '(informational) partner-avatars bucket already exists: ' || exists (select 1 from storage.buckets where id = 'partner-avatars')::text, true)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0047' else 'VERDICT: STOP — do not apply 0047' end, bool_and(ok) from checks
order by n;
