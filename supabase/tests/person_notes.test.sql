-- Tangy Sessions — private team notes on a person (0049).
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

-- su super admin · ad admin (entities.manage, not users.manage) · st staff · pa patron
insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000e4901', 'su@n49.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Super"}'),
  ('00000000-0000-0000-0000-0000000e4902', 'ad@n49.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000e4903', 'st@n49.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Staff"}'),
  ('00000000-0000-0000-0000-0000000e4904', 'pa@n49.tangy.test', 'authenticated', 'authenticated', '{"full_name":"Patron"}');
update profiles set role = 'super_admin' where id = '00000000-0000-0000-0000-0000000e4901';
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000e4902';
update profiles set role = 'staff' where id = '00000000-0000-0000-0000-0000000e4903';

\echo '--- 1. team members add notes; the author is always themselves'
select tt.login('00000000-0000-0000-0000-0000000e4902');
insert into person_notes (subject_id, body, author_id) values ('00000000-0000-0000-0000-0000000e4904', 'Prefers WhatsApp', '00000000-0000-0000-0000-0000000e4901');
select tt.check((select author_id from person_notes where body = 'Prefers WhatsApp') = '00000000-0000-0000-0000-0000000e4902', 'the author is set to the signed-in admin, not the value sent');
select tt.check(tt.fails($$insert into person_notes (subject_id, body) values ('00000000-0000-0000-0000-0000000e4904', '   ')$$), 'blank notes are refused');
select tt.check(tt.fails($$insert into person_notes (subject_id, body) values ('00000000-0000-0000-0000-0000000e4902', 'about myself')$$), 'nobody writes notes about themselves');
select tt.logout();
select tt.check(exists (select 1 from audit_logs where action = 'person_notes.created'), 'adding a note is audited');

\echo '--- 2. editing'
select tt.login('00000000-0000-0000-0000-0000000e4901');
insert into person_notes (subject_id, body) values ('00000000-0000-0000-0000-0000000e4904', 'VIP at the stepwell show');
select tt.login('00000000-0000-0000-0000-0000000e4902');
update person_notes set pinned = true where body = 'VIP at the stepwell show';
select tt.check(not (select pinned from person_notes where body = 'VIP at the stepwell show'), 'an admin cannot edit someone else''s note');
update person_notes set pinned = true where body = 'Prefers WhatsApp';
select tt.check((select pinned from person_notes where body = 'Prefers WhatsApp'), 'the author edits their own note');
select tt.check(tt.fails($$update person_notes set author_id = '00000000-0000-0000-0000-0000000e4903' where body = 'Prefers WhatsApp'$$), 'the author cannot be changed');
select tt.login('00000000-0000-0000-0000-0000000e4901');
delete from person_notes where body = 'Prefers WhatsApp';
select tt.check(not exists (select 1 from person_notes where body = 'Prefers WhatsApp'), 'a user manager can delete any note');

\echo '--- 3. who cannot see notes'
select tt.login('00000000-0000-0000-0000-0000000e4903');
select tt.check(not exists (select 1 from person_notes), 'staff cannot read notes');
select tt.check(tt.fails($$insert into person_notes (subject_id, body) values ('00000000-0000-0000-0000-0000000e4904', 'x')$$), 'staff cannot add notes');
select tt.login('00000000-0000-0000-0000-0000000e4904');
select tt.check(not exists (select 1 from person_notes), 'the person never sees notes about them');
select tt.logout();

\echo ''
\echo 'ALL PERSON NOTES DATABASE TESTS PASSED'
rollback;
