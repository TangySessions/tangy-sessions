-- 0047 — Richer partner profiles (sponsor, vendor, venue, crew, volunteer),
-- optional public pages for sponsors and venues.
--
-- 1. Shared self-edited fields on every partner profile table: photo/logo,
--    tagline, description, city, website, Instagram. Links must be https.
-- 2. Sponsors and venues may publish a page: is_public, slug, cover_url.
--    public_partners lists a page only when the partner switched it on AND
--    Tangy approved their partnership (collaborations.status = 'approved').
--    It never carries the account id, GSTIN, phone numbers, emergency
--    contacts, a venue's street address (location) or the sponsorship tier.
-- 3. sponsorship_tier is set by the team (admin People page); a sponsor can
--    no longer change their own tier through the self-update policy.
-- 4. partner-avatars: a public bucket for images only (5 MB; no SVG); each
--    account writes only its own <uid>/… folder.

begin;

do $$
begin
  if to_regclass('public.sponsor_profiles') is null or to_regclass('public.venue_profiles') is null
     or to_regprocedure('public.content_slugify(text)') is null then
    raise exception 'STOP: 0047 expects the partner profile tables (0006/0011) and content_slugify (0028).';
  end if;
end $$;

-- 1 ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['sponsor_profiles', 'vendor_profiles', 'venue_profiles', 'crew_profiles', 'volunteer_profiles'] loop
    execute format($f$
      alter table %1$I
        add column if not exists avatar_url text check (avatar_url is null or avatar_url ~ '^(/|https://)\S+$'),
        add column if not exists tagline text check (tagline is null or length(tagline) <= 160),
        add column if not exists city text check (city is null or length(city) <= 120),
        add column if not exists instagram text check (instagram is null or instagram ~ '^https://\S+$'),
        add column if not exists description text check (description is null or length(description) <= 2000)
    $f$, t);
  end loop;
end $$;
-- sponsor_profiles already has website (no check; existing values are kept).
alter table vendor_profiles add column if not exists website text check (website is null or website ~ '^https://\S+$');
alter table venue_profiles add column if not exists website text check (website is null or website ~ '^https://\S+$');

-- 2 ---------------------------------------------------------------------------
alter table sponsor_profiles
  add column if not exists is_public boolean not null default false,
  add column if not exists slug text,
  add column if not exists cover_url text check (cover_url is null or cover_url ~ '^(/|https://)\S+$');
alter table venue_profiles
  add column if not exists is_public boolean not null default false,
  add column if not exists slug text,
  add column if not exists cover_url text check (cover_url is null or cover_url ~ '^(/|https://)\S+$');
create unique index if not exists sponsor_profiles_slug_key on sponsor_profiles (slug);
create unique index if not exists venue_profiles_slug_key on venue_profiles (slug);

-- Slug from the name column given as the trigger argument (like artists, 0028).
create or replace function partner_assign_slug()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_base text;
  v_slug text;
  v_taken boolean;
  n int := 1;
begin
  if new.slug is not null then
    if new.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(new.slug) > 80 then
      raise exception 'INVALID_SLUG: use lowercase letters, numbers and hyphens.';
    end if;
    return new;
  end if;
  v_base := content_slugify(to_jsonb(new) ->> tg_argv[0]);
  if v_base is null then
    return new;                         -- no name yet; assigned once there is one
  end if;
  v_base := left(v_base, 70);
  v_slug := v_base;
  loop
    execute format('select exists (select 1 from %I where slug = $1 and id <> $2)', tg_table_name)
      into v_taken using v_slug, new.id;
    exit when not v_taken;
    n := n + 1;
    v_slug := v_base || '-' || n;
  end loop;
  new.slug := v_slug;
  return new;
end;
$$;
drop trigger if exists sponsor_profiles_slug on sponsor_profiles;
create trigger sponsor_profiles_slug before insert or update on sponsor_profiles
  for each row execute function partner_assign_slug('organization_name');
drop trigger if exists venue_profiles_slug on venue_profiles;
create trigger venue_profiles_slug before insert or update on venue_profiles
  for each row execute function partner_assign_slug('property_name');
-- Existing rows get their slug now.
update sponsor_profiles set slug = null where slug is null;
update venue_profiles set slug = null where slug is null;

create or replace view public_partners as
  select 'sponsor'::text as kind, s.slug, s.organization_name as name, s.tagline, s.description,
         s.avatar_url, s.cover_url, s.website, s.instagram, s.city, null::int as capacity, s.updated_at
  from sponsor_profiles s
  where s.is_public and s.slug is not null and s.organization_name is not null
    and exists (select 1 from collaborations c where c.user_id = s.id and c.type = 'sponsor' and c.status = 'approved')
  union all
  select 'venue'::text, v.slug, v.property_name, v.tagline, v.description,
         v.avatar_url, v.cover_url, v.website, v.instagram, v.city, v.capacity, v.updated_at
  from venue_profiles v
  where v.is_public and v.slug is not null and v.property_name is not null
    and exists (select 1 from collaborations c where c.user_id = v.id and c.type = 'venue_host' and c.status = 'approved');
revoke all on public_partners from anon, authenticated;
grant select on public_partners to anon, authenticated;

-- 3 ---------------------------------------------------------------------------
create or replace function guard_sponsor_tier()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.sponsorship_tier is distinct from old.sponsorship_tier
     and auth.uid() is not null and not is_admin() then
    raise exception 'The sponsorship tier is set by the Tangy team.';
  end if;
  return new;
end;
$$;
drop trigger if exists sponsor_profiles_tier_guard on sponsor_profiles;
create trigger sponsor_profiles_tier_guard before update on sponsor_profiles
  for each row execute function guard_sponsor_tier();

-- Trigger functions are never called directly (0035's rule: none is
-- executable by anon or authenticated).
revoke execute on function partner_assign_slug() from public, anon, authenticated;
revoke execute on function guard_sponsor_tier() from public, anon, authenticated;

-- 4 ---------------------------------------------------------------------------
-- Images only, 5 MB — the same limits 0029 set on artist-avatars. No SVG
-- (it can carry script) and nothing else, so the bucket is not open hosting.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('partner-avatars', 'partner-avatars', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "partner-avatars: self upload" on storage.objects;
create policy "partner-avatars: self upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'partner-avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "partner-avatars: self update" on storage.objects;
create policy "partner-avatars: self update" on storage.objects for update to authenticated
  using (bucket_id = 'partner-avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "partner-avatars: self delete" on storage.objects;
create policy "partner-avatars: self delete" on storage.objects for delete to authenticated
  using (bucket_id = 'partner-avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "partner-avatars: admin manage" on storage.objects;
create policy "partner-avatars: admin manage" on storage.objects for all
  using (bucket_id = 'partner-avatars' and public.is_admin());

commit;
