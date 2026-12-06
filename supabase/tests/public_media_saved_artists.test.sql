-- Tangy Sessions — public profile media and saved artists (0046).
-- Test-owned rows only; one transaction, rolled back.
-- Run: scripts/test-db.sh / scripts/test-db-local.sh

\set ON_ERROR_STOP 1
\set QUIET 1
begin;

create schema tt;
create function tt.check(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAIL [%]', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;
create function tt.login(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tt.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;
create function tt.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- true when the statement raises (RLS / policy refusal).
create function tt.fails(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end $$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000b4601', 'artist@media46.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Media Artist"}'),
  ('00000000-0000-0000-0000-0000000b4602', 'pat@media46.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Patron One"}'),
  ('00000000-0000-0000-0000-0000000b4603', 'pat2@media46.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Patron Two"}');
insert into artists (id, user_id, name, email, status) values
  ('00000000-0000-0000-0000-0000000b46a1', '00000000-0000-0000-0000-0000000b4601', 'Approved Act', 'artist@media46.tangy.test', 'approved'),
  ('00000000-0000-0000-0000-0000000b46a2', null, 'Pending Act', 'pending@media46.tangy.test', 'pending');
insert into storage.buckets (id, name, public) values ('artist-media', 'artist-media', false) on conflict (id) do nothing;

-- m1 approved + shown (public) · m2 approved, not shown · m3 shown but still
-- under review · m4 approved + shown, but the artist is not approved.
insert into artist_media (id, artist_id, storage_path, file_name, status, show_on_profile, title, review_note) values
  ('00000000-0000-0000-0000-0000000b46e1', '00000000-0000-0000-0000-0000000b46a1', '00000000-0000-0000-0000-0000000b46a1/live.jpg', 'live.jpg', 'approved', true, 'Live at the stepwell', 'internal: great shot'),
  ('00000000-0000-0000-0000-0000000b46e2', '00000000-0000-0000-0000-0000000b46a1', '00000000-0000-0000-0000-0000000b46a1/private.mp3', 'private.mp3', 'approved', false, 'Unreleased demo', null),
  ('00000000-0000-0000-0000-0000000b46e3', '00000000-0000-0000-0000-0000000b46a1', '00000000-0000-0000-0000-0000000b46a1/review.mp4', 'review.mp4', 'under_review', true, 'In review', null),
  ('00000000-0000-0000-0000-0000000b46e4', '00000000-0000-0000-0000-0000000b46a2', '00000000-0000-0000-0000-0000000b46a2/pending.jpg', 'pending.jpg', 'approved', true, 'Pending artist photo', null);
insert into storage.objects (bucket_id, name) values
  ('artist-media', '00000000-0000-0000-0000-0000000b46a1/live.jpg'),
  ('artist-media', '00000000-0000-0000-0000-0000000b46a1/private.mp3'),
  ('artist-media', '00000000-0000-0000-0000-0000000b46a1/review.mp4'),
  ('artist-media', '00000000-0000-0000-0000-0000000b46a2/pending.jpg');

\echo '--- 1. anonymous visitors see only approved + shown media of approved artists'
select tt.anon();
select tt.check((select count(*) from public_artist_media where artist_id in ('00000000-0000-0000-0000-0000000b46a1', '00000000-0000-0000-0000-0000000b46a2')) = 1, 'exactly one media item is public');
select tt.check(exists (select 1 from public_artist_media where id = '00000000-0000-0000-0000-0000000b46e1'), 'approved + shown media is public');
select tt.check(not exists (select 1 from information_schema.columns where table_name = 'public_artist_media' and column_name in ('review_note', 'reviewed_by', 'event_id', 'file_size_bytes', 'show_on_profile')), 'no review / internal columns in the view');
select tt.check(not exists (select 1 from artist_media where artist_id = '00000000-0000-0000-0000-0000000b46a1'), 'the artist_media table itself is not readable anonymously');
select tt.check((select count(*) from storage.objects where bucket_id = 'artist-media' and name like '00000000-0000-0000-0000-0000000b46a%') = 1, 'storage: only the public file is readable');
select tt.check(exists (select 1 from storage.objects where name = '00000000-0000-0000-0000-0000000b46a1/live.jpg'), 'storage: the public file itself is readable');
select tt.check(tt.fails($$insert into public_artist_media (id) values (gen_random_uuid())$$), 'the view cannot be written');

\echo '--- 2. the artist controls show_on_profile; approval stays with curators'
select tt.login('00000000-0000-0000-0000-0000000b4601');
update artist_media set show_on_profile = true where id = '00000000-0000-0000-0000-0000000b46e2';
select tt.check((select show_on_profile from artist_media where id = '00000000-0000-0000-0000-0000000b46e2'), 'the artist can show their approved media');
select tt.check(tt.fails($$update artist_media set status = 'approved' where id = '00000000-0000-0000-0000-0000000b46e3'$$), 'the artist still cannot approve their own media');
update artist_media set show_on_profile = false where id = '00000000-0000-0000-0000-0000000b46e1';
select tt.anon();
select tt.check(not exists (select 1 from public_artist_media where id = '00000000-0000-0000-0000-0000000b46e1'), 'hiding media removes it from the public view');
select tt.check(not exists (select 1 from storage.objects where name = '00000000-0000-0000-0000-0000000b46a1/live.jpg'), '...and from public storage reads');
select tt.check(exists (select 1 from public_artist_media where id = '00000000-0000-0000-0000-0000000b46e2'), 'newly shown approved media becomes public');

\echo '--- 3. saved artists are private to each patron'
select tt.login('00000000-0000-0000-0000-0000000b4602');
insert into saved_artists (artist_id) values ('00000000-0000-0000-0000-0000000b46a1');
select tt.check((select user_id from saved_artists where artist_id = '00000000-0000-0000-0000-0000000b46a1') = '00000000-0000-0000-0000-0000000b4602', 'a patron saves an approved artist (user_id defaults to them)');
select tt.check(tt.fails($$insert into saved_artists (artist_id) values ('00000000-0000-0000-0000-0000000b46a2')$$), 'a pending artist cannot be saved');
select tt.check(tt.fails($$insert into saved_artists (user_id, artist_id) values ('00000000-0000-0000-0000-0000000b4603', '00000000-0000-0000-0000-0000000b46a1')$$), 'a patron cannot save on someone else''s behalf');
select tt.check(tt.fails($$insert into saved_artists (artist_id) values ('00000000-0000-0000-0000-0000000b46a1')$$), 'saving the same artist twice is refused');
select tt.login('00000000-0000-0000-0000-0000000b4603');
select tt.check(not exists (select 1 from saved_artists), 'another patron cannot see the list');
delete from saved_artists where artist_id = '00000000-0000-0000-0000-0000000b46a1';
select tt.anon();
select tt.check(tt.fails($$select 1 from saved_artists$$), 'anonymous visitors cannot read saved artists');
select tt.login('00000000-0000-0000-0000-0000000b4602');
select tt.check(exists (select 1 from saved_artists where artist_id = '00000000-0000-0000-0000-0000000b46a1'), 'another patron''s delete did not remove it');
delete from saved_artists where artist_id = '00000000-0000-0000-0000-0000000b46a1';
select tt.check(not exists (select 1 from saved_artists), 'the patron can unsave');
select tt.logout();

\echo ''
\echo 'ALL PUBLIC MEDIA & SAVED ARTISTS DATABASE TESTS PASSED'
rollback;
