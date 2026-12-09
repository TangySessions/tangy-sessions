import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import { useAsync } from '../hooks';
import { Panel, Badge, Button, KeyValue, fmt } from '../ui';
import { PersonNotes } from './PersonNotes';

// A person's whole relationship with Tangy on one screen: bookings, spend,
// attendance, applications, partnerships, their role profile and saved
// artists. Every query runs under the viewer's RLS; a section the viewer may
// not read shows "Not available for your role" instead of failing the page.

const ROLE_PROFILE = {
  sponsor: ['sponsor_profiles', 'organization_name', 'sponsor'],
  vendor: ['vendor_profiles', 'business_name', null],
  venue: ['venue_profiles', 'property_name', 'venue'],
  crew: ['crew_profiles', null, null],
  volunteer: ['volunteer_profiles', null, null],
};
const PROFILE_FIELDS = [
  ['tagline', 'Tagline'], ['city', 'City'], ['category', 'Category'], ['capacity', 'Capacity'], ['sponsorship_tier', 'Sponsorship tier'],
  ['department', 'Department'], ['skills', 'Skills'], ['availability', 'Availability'], ['website', 'Website'], ['instagram', 'Instagram'],
];
const PAID = ['confirmed'];

const settle = async (q) => {
  const { data, error } = await q;
  return error ? { denied: true, rows: [] } : { denied: false, rows: data || [] };
};

const Stat = ({ label, value }) => (
  <div className="border border-[#C99A2E]/20 rounded-md p-3 min-w-0">
    <div className="text-[11px] uppercase tracking-wider text-[#E7D5A4]/55">{label}</div>
    <div className="font-condensed text-[22px] text-[#EFE2C0] tabular-nums leading-tight">{value}</div>
  </div>
);

const Denied = () => <p className="text-[12.5px] text-[#E7D5A4]/55 m-0">Not available for your role.</p>;

export const PersonOverview = ({ profile }) => {
  const id = profile.id;
  const data = useAsync(async () => {
    const roleCfg = ROLE_PROFILE[profile.role];
    const [bookings, tickets, collabs, crewApps, artist, assignments, saved, roleProfile] = await Promise.all([
      settle(supabase.from('bookings').select('id, registration_code, status, quantity, amount, created_at, events(name, event_date)').eq('user_id', id).order('created_at', { ascending: false }).limit(200)),
      settle(supabase.from('tickets').select('id, status').eq('user_id', id).limit(1000)),
      settle(supabase.from('collaborations').select('id, type, business_name, status, created_at').eq('user_id', id).order('created_at', { ascending: false })),
      settle(supabase.from('crew_applications').select('id, category, role_interest, status, created_at').eq('user_id', id).order('created_at', { ascending: false })),
      settle(supabase.from('artists').select('id, name, stage_name, slug, status').eq('user_id', id).limit(1)),
      settle(supabase.from('event_assignments').select('id, status, assignee_role, events(name, event_date)').eq('assignee_id', id).order('created_at', { ascending: false }).limit(20)),
      settle(supabase.from('saved_artists').select('artist_id', { count: 'exact', head: false }).eq('user_id', id)),
      roleCfg ? settle(supabase.from(roleCfg[0]).select('*').eq('id', id).limit(1)) : Promise.resolve(null),
    ]);
    return { bookings, tickets, collabs, crewApps, artist, assignments, saved, roleProfile };
  }, [id, profile.role]);

  if (data.loading && !data.data) return <Panel title="Overview"><p className="text-[12.5px] text-[#E7D5A4]/60 m-0">Loading…</p></Panel>;
  if (!data.data) return null;
  const d = data.data;
  const today = new Date().toISOString().slice(0, 10);
  const paid = d.bookings.rows.filter((b) => PAID.includes(b.status));
  const spend = paid.reduce((s, b) => s + (b.amount || 0), 0);
  const attended = paid.filter((b) => b.events?.event_date && b.events.event_date < today).length;
  const checkedIn = d.tickets.rows.filter((t) => t.status === 'checked_in').length;
  const upcoming = paid.filter((b) => b.events?.event_date >= today).length;
  const roleCfg = ROLE_PROFILE[profile.role];
  const rp = d.roleProfile?.rows?.[0];
  const artist = d.artist.rows[0];
  const apps = [
    ...d.collabs.rows.map((c) => ({ id: c.id, kind: c.type.replace('_', ' '), name: c.business_name, status: c.status, at: c.created_at })),
    ...d.crewApps.rows.map((c) => ({ id: c.id, kind: c.category || 'crew', name: c.role_interest, status: c.status, at: c.created_at })),
  ];

  return (
    <>
      <Panel title="Engagement" subtitle="Confirmed bookings only for spend and attendance">
        {d.bookings.denied ? <Denied /> : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" data-person-stats>
            <Stat label="Bookings" value={d.bookings.rows.length} />
            <Stat label="Spend" value={fmt.money(spend)} />
            <Stat label="Sessions attended" value={attended} />
            <Stat label="Tickets checked in" value={d.tickets.denied ? '—' : checkedIn} />
            <Stat label="Upcoming" value={upcoming} />
            <Stat label="Saved artists" value={d.saved.denied ? '—' : d.saved.rows.length} />
          </div>
        )}
      </Panel>

      <PersonNotes subjectId={id} />

      {!d.bookings.denied && d.bookings.rows.length > 0 && (
        <Panel title="Recent bookings" flush>
          <ul className="divide-y divide-[#E7D5A4]/[0.06]">
            {d.bookings.rows.slice(0, 8).map((b) => (
              <li key={b.id}>
                <Link to={`/admin-portal/bookings/${b.id}`} className="flex items-center justify-between gap-3 px-4 py-2 text-[12.5px] hover:bg-[#C99A2E]/[0.06]">
                  <span className="min-w-0">
                    <span className="block text-[#EFE2C0] truncate">{b.events?.name || 'Session'}</span>
                    <span className="block text-[#E7D5A4]/55">{fmt.date(b.events?.event_date)} · {b.registration_code} · ×{b.quantity} · {fmt.money(b.amount)}</span>
                  </span>
                  <Badge status={b.status} />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {(apps.length > 0 || artist) && (
        <Panel title="Applications & partnerships">
          <ul className="flex flex-col gap-2 m-0 p-0 list-none text-[12.5px]">
            {artist && (
              <li className="flex items-center justify-between gap-3">
                <span><span className="text-[#EFE2C0]">Artist</span> · {artist.stage_name || artist.name}</span>
                <span className="flex items-center gap-2"><Badge status={artist.status} /><Button size="sm" variant="ghost" to={`/admin-portal/people/artists/${artist.id}`}>Open</Button></span>
              </li>
            )}
            {apps.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate"><span className="text-[#EFE2C0] capitalize">{a.kind}</span> · {a.name} · {fmt.date(a.at)}</span>
                <Badge status={a.status} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {!d.assignments.denied && d.assignments.rows.length > 0 && (
        <Panel title="Event assignments" flush>
          <ul className="divide-y divide-[#E7D5A4]/[0.06]">
            {d.assignments.rows.slice(0, 8).map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2 text-[12.5px]">
                <span className="min-w-0 truncate"><span className="text-[#EFE2C0]">{a.events?.name || 'Event'}</span> · {fmt.date(a.events?.event_date)} · {a.assignee_role}</span>
                <Badge status={a.status} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {roleCfg && (
        <Panel title="Role profile" subtitle={rp?.is_public ? 'Public page is on' : undefined}
          actions={rp?.is_public && rp?.slug && roleCfg[2] ? <Button size="sm" variant="ghost" icon="ExternalLink" to={`/partners/${roleCfg[2]}/${rp.slug}`}>Public page</Button> : null}>
          {d.roleProfile.denied ? <Denied /> : !rp ? <p className="text-[12.5px] text-[#E7D5A4]/55 m-0">No profile yet — it is created when their application is approved.</p> : (
            <KeyValue items={[
              roleCfg[1] && ['Name', rp[roleCfg[1]]],
              ...PROFILE_FIELDS.filter(([k]) => rp[k] != null && rp[k] !== '').map(([k, l]) => [l, String(rp[k])]),
              ['Updated', fmt.dateTime(rp.updated_at)],
            ].filter(Boolean)} />
          )}
        </Panel>
      )}
    </>
  );
};
