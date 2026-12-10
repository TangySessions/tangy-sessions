-- REVERSE of 0046_public_media_and_saved_artists.sql — run by hand only,
-- AFTER rollbacks/0047_partner_profiles.down.sql and 0048/0049 if applied.
--
-- Removes the public media view and storage read rule (media goes private
-- again immediately), the show_on_profile / profile_order columns, and the
-- saved_artists table. DATA LOSS: every patron's saved artists list and every
-- artist's "show on profile" choices are deleted. No media file is touched.

begin;

drop policy if exists "artist-media: public profile read" on storage.objects;
drop function if exists is_public_artist_media(text);
drop view if exists public_artist_media;
drop index if exists artist_media_public_idx;
alter table artist_media
  drop column if exists show_on_profile,
  drop column if exists profile_order;

drop table if exists saved_artists;

commit;
