-- 0048 — Admin: patrons and partner business names in ⌘K search; user
-- managers can see a person's saved artists in the person overview.
--
-- 1. admin_search (0020) gains two result groups, each behind its own
--    permission: partner business names (entities.manage) and any account by
--    name, email, passport ID or phone (users.manage). Everything else is
--    unchanged.
-- 2. saved_artists (0046) stays private to its owner, plus read-only access
--    for users.manage — the same people who can already open every account.

begin;

do $$
begin
  if to_regclass('public.saved_artists') is null or to_regclass('public.public_partners') is null then
    raise exception 'STOP: 0048 expects 0046 (saved_artists) and 0047 (partner profiles).';
  end if;
end $$;

-- 1 ---------------------------------------------------------------------------
create or replace function admin_search(p_query text, p_limit int default 6)
returns table (kind text, id text, title text, subtitle text, link text)
language plpgsql stable security definer set search_path = public
as $$
declare
  q text := '%' || replace(replace(trim(coalesce(p_query, '')), '%', ''), '_', '') || '%';
  n int := least(greatest(p_limit, 1), 20);
begin
  if length(trim(coalesce(p_query, ''))) < 2 or current_role_name() not in ('super_admin', 'admin', 'staff') then
    return;
  end if;
  return query
  (select 'event', e.id::text, e.name, to_char(e.event_date, 'DD Mon YYYY') || coalesce(' · ' || e.venue, ''),
          case when has_permission('events.view_all') then '/admin-portal/events/' || e.id else '/admin-portal/my-events/' || e.id end
   from events e
   where (has_permission('events.view_all') or is_assigned_to_event(e.id)) and (e.name ilike q or e.venue ilike q)
   order by e.event_date desc limit n)
  union all
  (select 'artist', a.id::text, a.name, concat_ws(' · ', a.genre, a.city, a.status::text), '/admin-portal/people/artists?q=' || a.name
   from artists a where has_permission('entities.manage') and (a.name ilike q or a.email ilike q or a.genre ilike q)
   order by a.name limit n)
  union all
  (select case p.role when 'sponsor' then 'sponsor' when 'vendor' then 'vendor' when 'venue' then 'venue host' else 'volunteer' end,
          p.id::text, coalesce(p.full_name, p.email), p.email,
          case p.role when 'sponsor' then '/admin-portal/people/sponsors' when 'vendor' then '/admin-portal/people/vendors'
                      when 'venue' then '/admin-portal/people/venue-hosts' else '/admin-portal/volunteers' end || '?q=' || coalesce(p.full_name, p.email)
   from profiles p
   where p.role in ('sponsor', 'vendor', 'venue', 'volunteer')
     and ((p.role = 'volunteer' and has_permission('volunteers.manage')) or (p.role <> 'volunteer' and has_permission('entities.manage')))
     and (p.full_name ilike q or p.email ilike q)
   order by p.full_name limit n)
  union all
  -- Partner business names (0048): sponsor organisation, vendor business, venue property.
  (select x.kind, x.id::text, x.name, concat_ws(' · ', p.full_name, p.email), x.link || '?q=' || x.name
   from (
     select 'sponsor'::text as kind, s.id, s.organization_name as name, '/admin-portal/people/sponsors'::text as link from sponsor_profiles s
     union all select 'vendor', v.id, v.business_name, '/admin-portal/people/vendors' from vendor_profiles v
     union all select 'venue host', h.id, h.property_name, '/admin-portal/people/venue-hosts' from venue_profiles h
   ) x join profiles p on p.id = x.id
   where has_permission('entities.manage') and x.name ilike q
   order by x.name limit n)
  union all
  -- Patrons and every other account, for user managers (0048).
  (select 'user', p.id::text, coalesce(p.full_name, p.email), concat_ws(' · ', p.email, p.passport_id, p.role::text), '/admin-portal/users/' || p.id
   from profiles p
   where has_permission('users.manage') and (p.full_name ilike q or p.email ilike q or p.passport_id ilike q or p.phone ilike q)
   order by p.full_name limit n)
  union all
  (select 'booking', b.id::text, b.registration_code, b.attendee_name || ' · ' || e.name, '/admin-portal/bookings?q=' || b.registration_code
   from bookings b join events e on e.id = b.event_id
   where has_permission('bookings.view_all') and (b.registration_code ilike q or b.attendee_name ilike q or b.attendee_email ilike q)
   order by b.created_at desc limit n)
  union all
  (select 'attendee', t.ticket_id::text, t.attendee_name, t.ticket_number || ' · ' || t.event_name, '/admin-portal/attendees?q=' || t.ticket_number
   from attendee_tickets t
   where not has_permission('bookings.view_all') and (t.attendee_name ilike q or t.ticket_number ilike q)
   limit n)
  union all
  (select 'message', c.id::text, coalesce(p.full_name, p.email), coalesce(c.subject, c.last_message_preview), '/admin-portal/messages?c=' || c.id
   from conversations c left join profiles p on p.id = c.external_user_id
   where has_permission('messages.manage') and c.conversation_type <> 'general'
     and (p.full_name ilike q or p.email ilike q or c.subject ilike q)
   order by c.last_message_at desc nulls last limit n);
end;
$$;

-- 2 ---------------------------------------------------------------------------
drop policy if exists "saved_artists: user managers read" on saved_artists;
create policy "saved_artists: user managers read" on saved_artists for select to authenticated
  using (has_permission('users.manage'));

commit;
