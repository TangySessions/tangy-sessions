-- REVERSE of 0049_person_notes.sql — run by hand only, BEFORE
-- rollbacks/0048_admin_search_people.down.sql.
--
-- DATA LOSS: every team note is deleted (the audit log keeps the history of
-- each note's creation and changes).

begin;

drop table if exists person_notes;
drop function if exists person_notes_guard();

commit;
