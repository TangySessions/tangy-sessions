-- Tangy Sessions — partner profiles and public partner pages (0047).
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
create function tt.fails(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end $$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

-- s1 approved sponsor · s2 sponsor with the same name, approved · s3 sponsor
-- whose partnership is still pending · v1 approved venue host · a1 admin.
insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000c4701', 's1@p47.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Sponsor One"}'),
  ('00000000-0000-0000-0000-0000000c4702', 's2@p47.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Sponsor Two"}'),
  ('00000000-0000-0000-0000-0000000c4703', 's3@p47.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Sponsor Pending"}'),
  ('00000000-0000-0000-0000-0000000c4704', 'v1@p47.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Venue Host"}'),
  ('00000000-0000-0000-0000-0000000c4705', 'a1@p47.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Admin"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000c4705';

insert into sponsor_profiles (id, organization_name, sponsorship_tier) values
  ('00000000-0000-0000-0000-0000000c4701', 'Chai & Co', 'Season Partner'),
  ('00000000-0000-0000-0000-0000000c4702', 'Chai & Co', null),
  ('00000000-0000-0000-0000-0000000c4703', 'Pending Brand', null);
insert into venue_profiles (id, property_name, location, capacity) values
  ('00000000-0000-0000-0000-0000000c4704', 'The Old Haveli', '12 Secret Lane, Hyderabad', 80);
insert into collaborations (type, business_name, email, user_id, status) values
  ('sponsor', 'Chai & Co', 's1@p47.tangy.test', '00000000-0000-0000-0000-0000000c4701', 'approved'),
  ('sponsor', 'Chai & Co', 's2@p47.tangy.test', '00000000-0000-0000-0000-0000000c4702', 'approved'),
  ('sponsor', 'Pending Brand', 's3@p47.tangy.test', '00000000-0000-0000-0000-0000000c4703', 'pending'),
  ('venue_host', 'The Old Haveli', 'v1@p47.tangy.test', '00000000-0000-0000-0000-0000000c4704', 'approved');

\echo '--- 1. slugs'
select tt.check((select slug from sponsor_profiles where id = '00000000-0000-0000-0000-0000000c4701') = 'chai-co', 'a slug is generated from the name');
select tt.check((select slug from sponsor_profiles where id = '00000000-0000-0000-0000-0000000c4702') = 'chai-co-2', 'a clashing name gets a numbered slug');
select tt.check(tt.fails($$update sponsor_profiles set slug = 'Bad Slug!' where id = '00000000-0000-0000-0000-0000000c4701'$$), 'an invalid slug is refused');

\echo '--- 2. partners edit their own profile'
select tt.login('00000000-0000-0000-0000-0000000c4701');
update sponsor_profiles set tagline = 'Hyderabad''s favourite chai', city = 'Hyderabad', instagram = 'https://instagram.com/chaico',
  avatar_url = 'https://example.test/logo.png', is_public = true where id = '00000000-0000-0000-0000-0000000c4701';
select tt.check((select is_public and tagline is not null from sponsor_profiles where id = '00000000-0000-0000-0000-0000000c4701'), 'a sponsor edits their new profile fields');
select tt.check(tt.fails($$update sponsor_profiles set instagram = 'instagram.com/nohttps' where id = '00000000-0000-0000-0000-0000000c4701'$$), 'links must be https');
select tt.check(tt.fails($$update sponsor_profiles set sponsorship_tier = 'Title Sponsor' where id = '00000000-0000-0000-0000-0000000c4701'$$), 'a sponsor cannot change their own tier');
select tt.check((select count(*) from sponsor_profiles where id <> '00000000-0000-0000-0000-0000000c4701') = 0, 'a sponsor cannot read other sponsors (unchanged)');
select tt.login('00000000-0000-0000-0000-0000000c4703');
update sponsor_profiles set is_public = true where id = '00000000-0000-0000-0000-0000000c4703';
select tt.login('00000000-0000-0000-0000-0000000c4704');
update venue_profiles set is_public = true, city = 'Hyderabad', tagline = 'A courtyard for 80' where id = '00000000-0000-0000-0000-0000000c4704';
select tt.login('00000000-0000-0000-0000-0000000c4705');
update sponsor_profiles set sponsorship_tier = 'Title Sponsor' where id = '00000000-0000-0000-0000-0000000c4701';
select tt.check((select sponsorship_tier from sponsor_profiles where id = '00000000-0000-0000-0000-0000000c4701') = 'Title Sponsor', 'an admin sets the tier');

\echo '--- 3. public partner pages'
select tt.anon();
select tt.check(exists (select 1 from public_partners where kind = 'sponsor' and slug = 'chai-co'), 'an approved, public sponsor is listed');
select tt.check(not exists (select 1 from public_partners where slug = 'chai-co-2'), 'an approved sponsor who has not opted in is not listed');
select tt.check(not exists (select 1 from public_partners where name = 'Pending Brand'), 'a pending partner is not listed even when opted in');
select tt.check(exists (select 1 from public_partners where kind = 'venue' and name = 'The Old Haveli' and capacity = 80 and city = 'Hyderabad'), 'an approved, public venue is listed with city and capacity');
select tt.check(not exists (select 1 from public_partners p where p::text ilike '%Secret Lane%'), 'a venue''s street address is never public');
select tt.check(not exists (select 1 from public_partners p where p::text ilike '%Title Sponsor%' or p::text ilike '%p47.tangy.test%'), 'no tier or email in the public view');
select tt.check(not exists (select 1 from information_schema.columns where table_name = 'public_partners' and column_name in ('id', 'gstin', 'phone', 'location', 'sponsorship_tier', 'contact_designation', 'emergency_contact')), 'no private columns in the view');
select tt.check(not exists (select 1 from sponsor_profiles), 'the profile tables themselves stay private');
select tt.check(tt.fails($$update public_partners set name = 'x'$$), 'the view cannot be written');

\echo '--- 4. partner-avatars storage'
select tt.login('00000000-0000-0000-0000-0000000c4701');
insert into storage.objects (bucket_id, name) values ('partner-avatars', '00000000-0000-0000-0000-0000000c4701/logo.png');
select tt.check(true, 'a partner uploads into their own folder');
select tt.check(tt.fails($$insert into storage.objects (bucket_id, name) values ('partner-avatars', '00000000-0000-0000-0000-0000000c4702/logo.png')$$), 'a partner cannot upload into another account''s folder');
select tt.logout();

\echo ''
\echo 'ALL PARTNER PROFILE DATABASE TESTS PASSED'
rollback;
