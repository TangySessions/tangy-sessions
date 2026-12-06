-- 0046 — Public media on artist profiles, and patrons' saved artists.
--
-- 1. artist_media.show_on_profile: the ARTIST chooses which media fans see.
--    Approval (status = 'approved', curators only — guard_artist_media, 0020)
--    is Tangy's review for bookings, not consent to publish, so both are
--    required. guard_artist_media already lets artists change this column.
-- 2. public_artist_media: approved + shown media of approved artists only.
--    No review notes, reviewer, event link or file size.
-- 3. A storage read policy (via a definer helper) so anyone can create a short-lived signed URL for
--    exactly those files in the private artist-media bucket — nothing else.
-- 4. saved_artists: a patron's own list of artists; private to that patron.

begin;

do $$
begin
  if to_regclass('public.artist_media') is null or to_regclass('public.public_artists') is null then
    raise exception 'STOP: 0046 expects artist_media (0013/0020/0033) and public_artists (0042/0045).';
  end if;
end $$;

-- 1 ---------------------------------------------------------------------------
alter table artist_media
  add column if not exists show_on_profile boolean not null default false,
  add column if not exists profile_order int check (profile_order is null or profile_order between 0 and 999);

-- 2 ---------------------------------------------------------------------------
create or replace view public_artist_media as
  select m.id, m.artist_id, m.title, m.description, m.media_type, m.mime_type, m.kind,
         m.taken_on, m.storage_path, m.profile_order, m.created_at
  from artist_media m
  join artists a on a.id = m.artist_id
  where m.status = 'approved'
    and m.show_on_profile
    and a.status = 'approved'::application_status;
revoke all on public_artist_media from anon, authenticated;
grant select on public_artist_media to anon, authenticated;

create index if not exists artist_media_public_idx on artist_media (artist_id)
  where status = 'approved' and show_on_profile;

-- 3 ---------------------------------------------------------------------------
-- The check runs as the function owner: storage policies are evaluated with
-- the caller's RLS, and visitors cannot read artist_media or artists directly.
create or replace function is_public_artist_media(p_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from artist_media m
    join artists a on a.id = m.artist_id
    where m.storage_path = p_name
      and m.status = 'approved' and m.show_on_profile
      and a.status = 'approved'::application_status
  );
$$;
revoke all on function is_public_artist_media(text) from public;
grant execute on function is_public_artist_media(text) to anon, authenticated;

drop policy if exists "artist-media: public profile read" on storage.objects;
create policy "artist-media: public profile read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'artist-media' and public.is_public_artist_media(name));

-- 4 ---------------------------------------------------------------------------
create table if not exists saved_artists (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  artist_id uuid not null references artists(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, artist_id)
);
create index if not exists saved_artists_artist_idx on saved_artists (artist_id);
alter table saved_artists enable row level security;

drop policy if exists "saved_artists: own read" on saved_artists;
create policy "saved_artists: own read" on saved_artists for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "saved_artists: own add" on saved_artists;
create policy "saved_artists: own add" on saved_artists for insert to authenticated
  with check (
    user_id = auth.uid()
    -- public_artists lists approved artists only, and patrons can read it (artists they cannot).
    and exists (select 1 from public_artists p where p.id = artist_id)
  );
drop policy if exists "saved_artists: own remove" on saved_artists;
create policy "saved_artists: own remove" on saved_artists for delete to authenticated
  using (user_id = auth.uid());

revoke all on saved_artists from anon;
grant select, insert, delete on saved_artists to authenticated;

commit;
