-- 0049 — Private team notes on a person (patron, partner, artist account).
--
-- Many notes per person, each with its author. Readable and addable by the
-- team members who can open people records (users.manage or entities.manage);
-- editable/deletable by the note's author or a user manager. Never visible to
-- the person themselves. Every change is audited (audit_row_change, 0017).

begin;

create table if not exists person_notes (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references profiles(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null default auth.uid(),
  body text not null check (length(btrim(body)) between 1 and 4000),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists person_notes_subject_idx on person_notes (subject_id, pinned desc, created_at desc);

drop trigger if exists person_notes_set_updated_at on person_notes;
create trigger person_notes_set_updated_at before update on person_notes
  for each row execute function set_updated_at();
drop trigger if exists person_notes_audit on person_notes;
create trigger person_notes_audit after insert or update or delete on person_notes
  for each row execute function audit_row_change('person_notes');

-- The author is always the signed-in team member, and never changes.
create or replace function person_notes_guard()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.author_id := auth.uid(); end if;
  elsif new.author_id is distinct from old.author_id or new.subject_id is distinct from old.subject_id then
    raise exception 'A note''s author and subject cannot be changed.';
  end if;
  return new;
end;
$$;
revoke execute on function person_notes_guard() from public, anon, authenticated;
drop trigger if exists person_notes_guard on person_notes;
create trigger person_notes_guard before insert or update on person_notes
  for each row execute function person_notes_guard();

alter table person_notes enable row level security;
drop policy if exists "person_notes: team read" on person_notes;
create policy "person_notes: team read" on person_notes for select to authenticated
  using (has_permission('users.manage') or has_permission('entities.manage'));
drop policy if exists "person_notes: team add" on person_notes;
create policy "person_notes: team add" on person_notes for insert to authenticated
  with check ((has_permission('users.manage') or has_permission('entities.manage')) and subject_id <> auth.uid());
drop policy if exists "person_notes: author or user manager edits" on person_notes;
create policy "person_notes: author or user manager edits" on person_notes for update to authenticated
  using ((author_id = auth.uid() and (has_permission('users.manage') or has_permission('entities.manage'))) or has_permission('users.manage'));
drop policy if exists "person_notes: author or user manager deletes" on person_notes;
create policy "person_notes: author or user manager deletes" on person_notes for delete to authenticated
  using ((author_id = auth.uid() and (has_permission('users.manage') or has_permission('entities.manage'))) or has_permission('users.manage'));

revoke all on person_notes from anon;
grant select, insert, update, delete on person_notes to authenticated;

commit;
