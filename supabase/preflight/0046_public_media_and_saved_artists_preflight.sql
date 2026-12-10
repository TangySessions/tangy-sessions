-- READ-ONLY preflight for 0046_public_media_and_saved_artists.sql — ONE
-- SELECT statement (the SQL editor shows only the last result). It reads
-- catalogs and counts rows; it cannot change anything.
--
-- 0046 adds artist_media.show_on_profile / profile_order (default: hidden),
-- the public_artist_media view, the is_public_artist_media() helper, a
-- storage read policy on artist-media, and the saved_artists table.
-- No existing row becomes public: every file starts hidden.
--
-- Every row must show ok = true; the last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'artist_media table exists (0013/0020/0033)', to_regclass('public.artist_media') is not null),
  (2, 'artists table and public_artists view exist (0042/0045)', to_regclass('public.artists') is not null and to_regclass('public.public_artists') is not null),
  (3, 'application_status has ''approved''', exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'application_status' and e.enumlabel = 'approved')),
  (4, 'artist_media.status allows ''approved'' (0020 workflow)', exists (select 1 from pg_constraint where conrelid = to_regclass('public.artist_media') and conname = 'artist_media_status_check' and pg_get_constraintdef(oid) like '%approved%')),
  (5, 'guard_artist_media() is in place (artists cannot self-approve)', to_regprocedure('public.guard_artist_media()') is not null),
  (6, 'storage bucket artist-media exists and is PRIVATE', exists (select 1 from storage.buckets where id = 'artist-media' and not public)),
  (7, 'public_artist_media does not exist yet', to_regclass('public.public_artist_media') is null),
  (8, 'saved_artists does not exist yet', to_regclass('public.saved_artists') is null),
  (9, 'is_public_artist_media() does not exist yet', to_regprocedure('public.is_public_artist_media(text)') is null),
  (10, 'no storage policy named "artist-media: public profile read" yet', not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'artist-media: public profile read')),
  (11, '(informational) approved artist media rows: ' || (select count(*) from public.artist_media where status = 'approved')::text || ' — all start hidden', true)
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: SAFE TO APPLY 0046' else 'VERDICT: STOP — do not apply 0046' end, bool_and(ok) from checks
order by n;
