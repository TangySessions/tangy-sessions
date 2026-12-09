-- Tangy Sessions — ⌘K finds patrons and partner businesses; user managers
-- see saved artists (0048). Test-owned rows only; one transaction, rolled back.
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
create function tt.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000d4801', 'super@s48.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Super Admin"}'),
  ('00000000-0000-0000-0000-0000000d4802', 'admin@s48.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Plain Admin"}'),
  ('00000000-0000-0000-0000-0000000d4803', 'staff@s48.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Staff Member"}'),
  ('00000000-0000-0000-0000-0000000d4804', 'zebra-patron@s48.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Zebra Patronname"}'),
  ('00000000-0000-0000-0000-0000000d4805', 'sponsor@s48.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Sponsor Person"}');
update profiles set role = 'super_admin' where id = '00000000-0000-0000-0000-0000000d4801';
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000d4802';
update profiles set role = 'staff' where id = '00000000-0000-0000-0000-0000000d4803';
update profiles set role = 'sponsor' where id = '00000000-0000-0000-0000-0000000d4805';
update profiles set passport_id = 'TNG-ZZ48' where id = '00000000-0000-0000-0000-0000000d4804';
insert into sponsor_profiles (id, organization_name) values ('00000000-0000-0000-0000-0000000d4805', 'Quokka Quality Teas');
insert into artists (id, name, email, status) values ('00000000-0000-0000-0000-0000000d48a1', 'Search Test Act', 'act@s48.tangy.test', 'approved');
insert into saved_artists (user_id, artist_id) values ('00000000-0000-0000-0000-0000000d4804', '00000000-0000-0000-0000-0000000d48a1');

\echo '--- 1. user managers find patrons'
select tt.login('00000000-0000-0000-0000-0000000d4801');
select tt.check(exists (select 1 from admin_search('Zebra') where kind = 'user' and link = '/admin-portal/users/00000000-0000-0000-0000-0000000d4804'), 'super admin finds a patron by name, linked to their user page');
select tt.check(exists (select 1 from admin_search('TNG-ZZ48') where kind = 'user'), '...and by passport ID');
select tt.check(exists (select 1 from admin_search('Quokka') where kind = 'sponsor' and title = 'Quokka Quality Teas'), 'partner business names are searchable');
select tt.check((select count(*) from saved_artists where user_id = '00000000-0000-0000-0000-0000000d4804') = 1, 'a user manager sees a patron''s saved artists');
select tt.check(exists (select 1 from admin_search('Search Test') where kind = 'artist'), 'existing result groups still work (artists)');

\echo '--- 2. without users.manage, no patron results'
select tt.login('00000000-0000-0000-0000-0000000d4803');
select tt.check(not exists (select 1 from admin_search('Zebra') where kind = 'user'), 'staff do not find patrons');
select tt.check(not exists (select 1 from admin_search('Quokka')), 'staff do not find partner businesses');
select tt.check(not exists (select 1 from saved_artists where user_id = '00000000-0000-0000-0000-0000000d4804'), 'staff cannot read saved artists');

\echo '--- 3. non-console accounts get nothing'
select tt.login('00000000-0000-0000-0000-0000000d4805');
select tt.check(not exists (select 1 from admin_search('Zebra')), 'a sponsor gets no search results');
select tt.check(not exists (select 1 from saved_artists where user_id = '00000000-0000-0000-0000-0000000d4804'), 'a sponsor cannot read another person''s saved artists');
select tt.logout();

\echo ''
\echo 'ALL ADMIN SEARCH PEOPLE DATABASE TESTS PASSED'
rollback;
