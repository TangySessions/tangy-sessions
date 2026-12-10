-- REVERSE of 0047_partner_profiles.sql — run by hand only, AFTER
-- rollbacks/0048 (and 0049) if applied, BEFORE 0046's rollback.
--
-- Removes public partner pages, the new profile fields, slugs, the sponsor
-- tier guard and the partner-avatars policies. DATA LOSS: every partner's
-- photo/logo link, tagline, city, Instagram, website (vendors and venues),
-- description (sponsors, crew, volunteers), cover image and public-page
-- choice is deleted. Columns that existed before 0047 are KEPT:
-- sponsor_profiles.website and vendor/venue_profiles.description.
-- The partner-avatars bucket and its files are left in place (delete them in
-- the Storage dashboard if wanted); without the policies nobody can upload.

begin;

drop view if exists public_partners;

drop trigger if exists sponsor_profiles_tier_guard on sponsor_profiles;
drop function if exists guard_sponsor_tier();
drop trigger if exists sponsor_profiles_slug on sponsor_profiles;
drop trigger if exists venue_profiles_slug on venue_profiles;
drop function if exists partner_assign_slug();
drop index if exists sponsor_profiles_slug_key;
drop index if exists venue_profiles_slug_key;

alter table sponsor_profiles
  drop column if exists is_public, drop column if exists slug, drop column if exists cover_url,
  drop column if exists avatar_url, drop column if exists tagline, drop column if exists city,
  drop column if exists instagram, drop column if exists description;
alter table venue_profiles
  drop column if exists is_public, drop column if exists slug, drop column if exists cover_url,
  drop column if exists avatar_url, drop column if exists tagline, drop column if exists city,
  drop column if exists instagram, drop column if exists website;
alter table vendor_profiles
  drop column if exists avatar_url, drop column if exists tagline, drop column if exists city,
  drop column if exists instagram, drop column if exists website;
alter table crew_profiles
  drop column if exists avatar_url, drop column if exists tagline, drop column if exists city,
  drop column if exists instagram, drop column if exists description;
alter table volunteer_profiles
  drop column if exists avatar_url, drop column if exists tagline, drop column if exists city,
  drop column if exists instagram, drop column if exists description;

drop policy if exists "partner-avatars: self upload" on storage.objects;
drop policy if exists "partner-avatars: self update" on storage.objects;
drop policy if exists "partner-avatars: self delete" on storage.objects;
drop policy if exists "partner-avatars: admin manage" on storage.objects;

commit;
