import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, Link, Navigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Navbar } from '../components/layout/Navbar';
import { Footer } from '../components/layout/Footer';
import { useUserAuth } from '../context/UserAuthContext';
import { bookingService } from '../lib/bookingService';
import { content } from '../lib/contentService';
import { supabase } from '../lib/supabaseClient';
import { NotificationPreferences, PREF_KEYS_BY_ROLE } from '../portal/NotificationPreferences';
import { savedArtists } from '../lib/savedArtists';

const STATUS_COLORS = {
  confirmed: 'bg-[#10b981]/20 text-[#10b981] border-[#10b981]/40',
  paid: 'bg-[#10b981]/20 text-[#10b981] border-[#10b981]/40',
  pending: 'bg-[#f59e0b]/20 text-[#f59e0b] border-[#f59e0b]/40',
  cancelled: 'bg-[#ef4444]/20 text-[#ef4444] border-[#ef4444]/40',
  refunded: 'bg-[#ef4444]/20 text-[#ef4444] border-[#ef4444]/40',
  failed: 'bg-[#ef4444]/20 text-[#ef4444] border-[#ef4444]/40',
};

const Badge = ({ status }) => (
  <span className={`px-2 py-0.5 text-[10px] font-bold uppercase border ${STATUS_COLORS[status] || 'bg-[#EFE2C0]/10 text-[#E7D5A4] border-[#E7D5A4]/30'}`}>
    {status || 'n/a'}
  </span>
);

const toDate = (d) => (typeof d === 'string' && d.length === 10 ? new Date(`${d}T00:00:00`) : new Date(d));
const fmtDate = (d, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => {
  if (!d) return '—';
  const date = toDate(d);
  return Number.isNaN(date.getTime()) ? String(d) : date.toLocaleDateString('en-IN', opts);
};
const localToday = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};
const daysUntil = (iso) => Math.round((toDate(iso) - toDate(localToday())) / 86400000);
const fmtTime = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return t;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const initials = (name = '') =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';

const Section = ({ title, aside, children, delay = 0 }) => (
  <motion.section initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay }} className="mb-8" aria-label={title}>
    {title && (
      <div className="flex items-baseline justify-between gap-3 mb-3 border-b border-[#C99A2E]/30 pb-2">
        <h2 className="font-mono text-[10px] font-bold text-[#C99A2E] tracking-[0.25em] uppercase m-0">{title}</h2>
        {aside}
      </div>
    )}
    {children}
  </motion.section>
);

const Empty = ({ children }) => (
  <div className="p-6 text-center font-mono text-[11px] font-bold text-[#E7D5A4]/60 border-2 border-dashed border-[#C99A2E]/30">{children}</div>
);

const Stat = ({ label, value, hint }) => (
  <div className="bg-[#EFE2C0] paperTexture text-[#11100C] border-2 border-[#11100C] p-4 shadow-[4px_4px_0px_#11100C] min-w-0">
    <span className="font-mono text-[10px] font-bold uppercase text-[#B94717] block">{label}</span>
    <div className="font-condensed text-3xl font-bold mt-1 leading-none">{value}</div>
    {hint && <span className="font-mono text-[10px] opacity-70 block mt-1 truncate">{hint}</span>}
  </div>
);

const sessionHref = (e, past) => (past ? (e?.slug ? `/sessions/archive/${e.slug}` : null) : `/sessions/${e?.slug || e?.id}`);

const BookingCard = ({ b, past }) => {
  const to = b.events ? sessionHref(b.events, past) : null;
  const checkedIn = (b.tickets || []).some((t) => t.status === 'checked_in');
  const body = (
    <>
      <div className="flex justify-between items-start gap-2">
        <h4 className="font-condensed font-bold uppercase text-sm leading-tight m-0">{b.events?.name || 'Unknown session'}</h4>
        <Badge status={b.status} />
      </div>
      <p className="font-mono text-[10px] mt-1 mb-0 opacity-80">{fmtDate(b.events?.event_date)}{b.events?.event_time ? ` · ${fmtTime(b.events.event_time)}` : ''} · {b.events?.venue || '—'}</p>
      <p className="font-mono text-[10px] mt-2 mb-0 text-[#B94717] font-bold">{b.registration_code} · QTY {b.quantity}{checkedIn ? ' · ✓ CHECKED IN' : ''}</p>
    </>
  );
  const cls = 'block bg-[#EFE2C0] paperTexture text-[#11100C] border-2 border-[#11100C] p-3';
  return to ? <Link to={to} className={`${cls} hover:shadow-[3px_3px_0px_#C99A2E]`}>{body}</Link> : <div className={cls}>{body}</div>;
};

// One stamp per attended session, tilted a little like a real passport page.
const TILTS = ['-rotate-3', 'rotate-2', '-rotate-1', 'rotate-3', 'rotate-1', '-rotate-2'];
const Stamp = ({ b, i }) => (
  <li className={`list-none ${TILTS[i % TILTS.length]}`}>
    <Link to={sessionHref(b.events, true) || '/archive'} className="flex flex-col items-center justify-center text-center aspect-square rounded-full border-[3px] border-double border-[#B94717] text-[#B94717] p-3 hover:bg-[#B94717]/10" title={b.events?.name}>
      <span className="font-mono text-[9px] font-bold uppercase tracking-widest">Tangy</span>
      <span className="font-condensed text-sm sm:text-base font-bold uppercase leading-tight line-clamp-2">{b.events?.venue || b.events?.name || 'Session'}</span>
      <span className="font-mono text-[9px] font-bold mt-1">{fmtDate(b.events?.event_date, { day: '2-digit', month: 'short', year: '2-digit' }).toUpperCase()}</span>
    </Link>
  </li>
);

const ArtistCard = ({ a, sub, action }) => (
  <li className="flex items-center gap-2 border border-[#C99A2E]/40 hover:border-[#C99A2E] pr-1">
    <Link to={a.slug ? `/artists/${a.slug}` : '/artist'} className="flex flex-1 min-w-0 items-center gap-3 p-2 min-h-[56px]">
      <span className="w-10 h-10 shrink-0 bg-[#11100C] border border-[#C99A2E]/60 overflow-hidden flex items-center justify-center">
        {a.avatar_url ? <img src={a.avatar_url} alt="" className="w-full h-full object-cover" /> : <span className="font-condensed font-bold">{a.name.slice(0, 1)}</span>}
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-bold truncate">{a.name}</span>
        <span className="block text-[10px] opacity-60 truncate">{sub}</span>
      </span>
    </Link>
    {action}
  </li>
);

export const ProfilePage = () => {
  const navigate = useNavigate();
  const { user, loading, isLoggedIn, logout, patchUser } = useUserAuth();

  const [bookings, setBookings] = useState([]);
  const [bookingsLoading, setBookingsLoading] = useState(true);
  const [bookingsError, setBookingsError] = useState('');
  const [artists, setArtists] = useState([]);
  const [saved, setSaved] = useState(null);
  const [savedError, setSavedError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState(null);
  const [pwForm, setPwForm] = useState({ next: '', confirm: '' });
  const [pwMsg, setPwMsg] = useState(null);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const loadBookings = useCallback(async () => {
    if (!user) return;
    setBookingsLoading(true);
    setBookingsError('');
    try {
      setBookings(await bookingService.getMyBookings(user.id));
    } catch (err) {
      setBookings([]);
      setBookingsError(err.message);
    } finally {
      setBookingsLoading(false);
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadBookings(); }, [loadBookings]);

  const today = localToday();
  const { upcoming, attended, history, venues } = useMemo(() => {
    const live = bookings.filter((b) => b.events?.event_date);
    const up = live.filter((b) => b.events.event_date >= today && b.status !== 'cancelled' && b.status !== 'refunded' && b.status !== 'failed')
      .sort((a, b) => a.events.event_date.localeCompare(b.events.event_date));
    const att = live.filter((b) => b.events.event_date < today && b.status === 'confirmed')
      .sort((a, b) => b.events.event_date.localeCompare(a.events.event_date));
    const hist = bookings.filter((b) => !up.includes(b));
    return { upcoming: up, attended: att, history: hist, venues: new Set(att.map((b) => b.events.venue).filter(Boolean)) };
  }, [bookings, today]);

  const attendedIds = useMemo(() => [...new Set(attended.map((b) => b.events.id || b.event_id).filter(Boolean))], [attended]);
  useEffect(() => {
    let live = true;
    content.artistsForEvents(attendedIds).then(({ data }) => { if (live) setArtists(data || []); });
    return () => { live = false; };
  }, [attendedIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user?.id) return undefined;
    let live = true;
    savedArtists.list().then((l) => { if (live) setSaved(l); }, () => { if (live) { setSaved([]); setSavedError('Could not load your saved artists.'); } });
    return () => { live = false; };
  }, [user?.id]);

  const unsave = async (a) => {
    setSavedError('');
    try { await savedArtists.unsave(a.id); setSaved((l) => l.filter((x) => x.id !== a.id)); }
    catch { setSavedError(`Could not remove ${a.name} — try again.`); }
  };

  if (!loading && !isLoggedIn) return <Navigate to="/join/login" replace />;
  if (loading || !user) {
    return <div className="min-h-screen bg-[#181614] text-[#E7D5A4] flex items-center justify-center font-mono text-xs printNoise">LOADING PASSPORT...</div>;
  }

  const startEdit = () => {
    setEditForm({ fullName: user.full_name || '', phone: user.phone || '' });
    setEditing(true);
    setSaveMsg(null);
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    const fields = { full_name: editForm.fullName.trim(), phone: editForm.phone.trim() || null };
    if (fields.phone && !/^\+?[\d\s-]{7,20}$/.test(fields.phone)) {
      setSaveMsg({ ok: false, text: 'Enter a valid phone number (digits, spaces, + or -).' });
      return;
    }
    setSaving(true);
    const { error } = await supabase.from('profiles').update(fields).eq('id', user.id);
    setSaving(false);
    if (error) {
      setSaveMsg({ ok: false, text: 'Could not save — please try again.' });
      return;
    }
    patchUser(fields);
    setSaveMsg({ ok: true, text: '✓ SAVED TO YOUR PROFILE RECORD.' });
    setEditing(false);
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (pwForm.next !== pwForm.confirm) { setPwMsg({ ok: false, text: 'Passwords do not match.' }); return; }
    const { error } = await supabase.auth.updateUser({ password: pwForm.next });
    setPwMsg(error ? { ok: false, text: error.message } : { ok: true, text: '✓ PASSWORD UPDATED.' });
    if (!error) {
      setPwForm({ next: '', confirm: '' });
      window.setTimeout(() => setPwMsg(null), 4000);
    }
  };

  const handleLogout = async () => { await logout(); navigate('/'); };

  const displayName = user.full_name || user.email;
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const memberSince = user.member_since || user.created_at;
  const next = upcoming[0];
  const nextIn = next ? daysUntil(next.events.event_date) : null;
  const missing = [!user.full_name && 'your name', !user.phone && 'a phone number'].filter(Boolean);
  const msgCls = (m) => (m.ok ? 'bg-[#10b981]/20 border-[#10b981]/40 text-[#10b981]' : 'bg-[#ef4444]/15 border-[#ef4444]/40 text-[#ef4444]');
  const shownHistory = showAllHistory ? history : history.slice(0, 6);

  return (
    <div className="min-h-screen bg-[#181614] text-[#E7D5A4] font-mono selection:bg-[#C89D35] selection:text-[#11100C] overflow-x-hidden">
      <Navbar />

      <main className="pt-20 sm:pt-28 pb-20 px-4 sm:px-6 max-w-5xl mx-auto">
        {/* HEADER */}
        <Section delay={0}>
          <div className="bg-[#4A171D] border-2 border-[#C99A2E] p-5 sm:p-7 shadow-[4px_4px_0px_#11100C] relative overflow-hidden">
            <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 bg-[#EFE2C0] text-[#11100C] rounded-full border-2 border-[#B94717] flex items-center justify-center">
                <span className="font-condensed text-xl sm:text-2xl font-bold">{initials(displayName)}</span>
              </div>
              <div className="min-w-0 flex-1">
                <span className="font-mono text-[10px] font-bold text-[#C99A2E] uppercase tracking-[0.25em] block mb-1">✦ TANGY DIGITAL PASSPORT</span>
                <h1 className="font-condensed text-2xl sm:text-3xl font-bold uppercase leading-tight truncate m-0">{displayName}</h1>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase border border-[#C99A2E] text-[#C99A2E] bg-[#181614]">{user.role === 'user' ? 'Patron' : user.role}</span>
                  {user.passport_id && <span className="font-mono text-[10px] text-[#E7D5A4]/80">No. {user.passport_id}</span>}
                  <span className="font-mono text-[10px] text-[#E7D5A4]/70">Member since {fmtDate(memberSince)}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link to="/ai" className="inline-flex min-h-[44px] items-center border border-[#C99A2E]/60 text-[#E7D5A4] hover:bg-[#C99A2E]/10 px-3 text-[10px] font-bold uppercase tracking-wider">✦ ASK TANGY AI</Link>
                {!isAdmin && <Link to="/dashboard" className="inline-flex min-h-[44px] items-center border border-[#C99A2E]/60 text-[#E7D5A4] hover:bg-[#C99A2E]/10 px-3 text-[10px] font-bold uppercase tracking-wider">DASHBOARD →</Link>}
              </div>
            </div>
          </div>
          {missing.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-dashed border-[#C99A2E]/60 p-3 text-[11px]">
              <span>Add {missing.join(' and ')} so the door team can find your booking quickly.</span>
              <button type="button" onClick={startEdit} className="min-h-[44px] px-3 border border-[#C99A2E] text-[#C99A2E] text-[10px] font-bold uppercase tracking-widest hover:bg-[#C99A2E] hover:text-[#11100C]">Complete profile</button>
            </div>
          )}
        </Section>

        {!isAdmin && (
          <>
            {/* NEXT SESSION */}
            {next && (
              <Section title="Your next session" delay={0.05}>
                <div className="bg-[#EFE2C0] paperTexture text-[#11100C] border-2 border-[#11100C] shadow-[4px_4px_0px_#C99A2E] grid grid-cols-1 sm:grid-cols-[1fr_auto]">
                  <div className="p-5 min-w-0">
                    <h3 className="font-condensed text-2xl sm:text-3xl font-bold uppercase leading-tight m-0">{next.events.name}</h3>
                    <p className="font-mono text-xs mt-2 mb-0">{fmtDate(next.events.event_date, { weekday: 'long', day: 'numeric', month: 'long' })}{next.events.event_time ? ` · ${fmtTime(next.events.event_time)}` : ''}</p>
                    <p className="font-mono text-xs mt-1 mb-0 opacity-80">{next.events.venue || 'Venue to be announced'} · {next.quantity} {next.quantity === 1 ? 'ticket' : 'tickets'} · <Badge status={next.status} /></p>
                    <div className="flex flex-wrap gap-2 mt-4">
                      <Link to="/dashboard/bookings" className="inline-flex min-h-[44px] items-center px-4 bg-[#11100C] text-[#E7D5A4] text-[10px] font-bold uppercase tracking-widest hover:bg-[#B5532A]">View tickets &amp; QR →</Link>
                      <Link to={sessionHref(next.events, false)} className="inline-flex min-h-[44px] items-center px-4 border-2 border-[#11100C] text-[10px] font-bold uppercase tracking-widest hover:bg-[#11100C]/10">Session details</Link>
                    </div>
                  </div>
                  <div className="border-t-2 sm:border-t-0 sm:border-l-2 border-dashed border-[#11100C] p-5 flex sm:flex-col items-center justify-center gap-2 text-center">
                    <span className="font-condensed text-5xl font-bold leading-none">{nextIn <= 0 ? 'Tonight' : nextIn}</span>
                    {nextIn > 0 && <span className="font-mono text-[10px] font-bold uppercase">{nextIn === 1 ? 'day to go' : 'days to go'}</span>}
                  </div>
                </div>
              </Section>
            )}

            {/* STATS */}
            <Section title="Your Tangy story" delay={0.1}>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat label="Sessions attended" value={bookingsError ? '—' : attended.length} hint={attended[0] ? `Last: ${fmtDate(attended[0].events.event_date)}` : 'Your first is waiting'} />
                <Stat label="Venues visited" value={bookingsError ? '—' : venues.size} />
                <Stat label="Artists heard" value={bookingsError ? '—' : artists.length} />
                <Stat label="Upcoming" value={bookingsError ? '—' : upcoming.length} />
              </div>
            </Section>

            {bookingsLoading ? (
              <div className="p-6 text-center font-mono text-[11px] text-[#E7D5A4]/60">LOADING YOUR PASSPORT...</div>
            ) : bookingsError ? (
              <div role="alert" className="mb-8 p-6 text-center font-mono text-[11px] font-bold text-[#E7D5A4] border-2 border-dashed border-[#B94717]/60 flex flex-col items-center gap-3">
                <span>{bookingsError}</span>
                <button type="button" onClick={loadBookings} className="min-h-[44px] border-2 border-[#C99A2E] px-3 uppercase hover:bg-[#C99A2E] hover:text-[#11100C]">Try again</button>
              </div>
            ) : (
              <>
                {/* STAMPS */}
                <Section title="Passport stamps" aside={<span className="text-[10px] opacity-60">{attended.length} collected</span>} delay={0.15}>
                  {attended.length === 0 ? (
                    <Empty>NO STAMPS YET. EVERY SESSION YOU ATTEND ADDS ONE HERE.</Empty>
                  ) : (
                    <ul className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-4 m-0 p-4 bg-[#EFE2C0] paperTexture border-2 border-[#11100C]">
                      {attended.map((b, i) => <Stamp key={b.id} b={b} i={i} />)}
                    </ul>
                  )}
                </Section>

                {/* SAVED ARTISTS */}
                <Section title="Saved artists" aside={saved?.length ? <span className="text-[10px] opacity-60">{saved.length} saved</span> : null} delay={0.18}>
                  {savedError && <p role="alert" className="text-[11px] text-[#ef4444] mt-0">{savedError}</p>}
                  {saved === null ? (
                    <div className="p-4 text-center text-[11px] text-[#E7D5A4]/60">LOADING…</div>
                  ) : saved.length === 0 ? (
                    <Empty>NO SAVED ARTISTS YET. TAP ♡ SAVE ON ANY <Link to="/artist" className="underline text-[#C99A2E]">ARTIST PAGE</Link> TO KEEP THEM HERE.</Empty>
                  ) : (
                    <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 list-none m-0 p-0" data-saved-artists>
                      {saved.map((a) => (
                        <ArtistCard key={a.id} a={a} sub={[a.genre, a.city].filter(Boolean).join(' · ')}
                          action={<button type="button" onClick={() => unsave(a)} aria-label={`Remove ${a.name} from saved artists`} className="shrink-0 w-11 h-11 text-[#B94717] hover:bg-[#B94717]/10">♥</button>} />
                      ))}
                    </ul>
                  )}
                </Section>

                {/* ARTISTS */}
                {artists.length > 0 && (
                  <Section title="Artists you've heard live" delay={0.2}>
                    <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 list-none m-0 p-0">
                      {artists.map((a) => <ArtistCard key={a.id} a={a} sub={[a.genre, a.times > 1 ? `heard ${a.times}×` : null].filter(Boolean).join(' · ')} />)}
                    </ul>
                  </Section>
                )}

                {/* BOOKINGS */}
                <Section title="Bookings" delay={0.25}>
                  <h3 className="font-condensed text-base font-bold uppercase mb-2 text-[#E7D5A4]/90">Upcoming</h3>
                  {upcoming.length === 0 ? (
                    <div className="mb-6"><Empty>NO UPCOMING BOOKINGS. <Link to="/sessions" className="underline text-[#C99A2E]">BROWSE SESSIONS</Link> AND BOOK YOUR NEXT NIGHT.</Empty></div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">{upcoming.map((b) => <BookingCard key={b.id} b={b} />)}</div>
                  )}
                  <h3 className="font-condensed text-base font-bold uppercase mb-2 text-[#E7D5A4]/90">History</h3>
                  {history.length === 0 ? (
                    <Empty>NO PAST TICKETS ON RECORD.</Empty>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{shownHistory.map((b) => <BookingCard key={b.id} b={b} past />)}</div>
                      {history.length > 6 && (
                        <button type="button" onClick={() => setShowAllHistory((v) => !v)} className="mt-3 min-h-[44px] text-[10px] font-bold uppercase tracking-widest text-[#C99A2E] hover:underline">
                          {showAllHistory ? 'Show fewer ↑' : `Show all ${history.length} ↓`}
                        </button>
                      )}
                    </>
                  )}
                </Section>
              </>
            )}
          </>
        )}

        {/* ADMIN */}
        {isAdmin && (
          <Section title="Admin" delay={0.1}>
            <div className="bg-[#181614] border-2 border-[#C99A2E]/40 p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <p className="font-mono text-xs text-[#E7D5A4]/80 leading-relaxed max-w-md m-0">Full management tools — bookings, events, applications, inbox and more — live in the admin console.</p>
              <Link to="/admin-portal" className="shrink-0 inline-flex min-h-[44px] items-center bg-[#C99A2E] text-[#11100C] hover:bg-[#E7D5A4] font-mono text-xs font-bold uppercase tracking-widest px-4 border-2 border-[#11100C]">OPEN ADMIN CONSOLE →</Link>
            </div>
          </Section>
        )}

        {/* ACCOUNT SETTINGS */}
        <Section title="Account" delay={0.3}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#EFE2C0] paperTexture text-[#11100C] border-2 border-[#11100C] p-5 shadow-[4px_4px_0px_#11100C]">
              <h3 className="font-condensed text-base font-bold uppercase mb-3 mt-0">Your details</h3>
              {!editing ? (
                <>
                  <dl className="grid grid-cols-1 gap-2 text-xs m-0 mb-4">
                    {[['Name', user.full_name], ['Email', user.email], ['Phone', user.phone], ['Passport ID', user.passport_id]].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3 border-b border-[#11100C]/15 pb-1">
                        <dt className="font-bold uppercase text-[10px]">{k}</dt>
                        <dd className="m-0 text-right break-all">{v || '—'}</dd>
                      </div>
                    ))}
                  </dl>
                  <button type="button" onClick={startEdit} className="w-full min-h-[44px] bg-[#181614] text-[#E7D5A4] hover:bg-[#B5532A] font-bold uppercase text-[10px] tracking-widest border-2 border-[#11100C]">EDIT NAME &amp; PHONE</button>
                </>
              ) : (
                <form onSubmit={saveEdit} className="flex flex-col gap-3 text-xs">
                  <label className="block">
                    <span className="block text-[10px] font-bold uppercase mb-1">Full name</span>
                    <input required maxLength={120} autoComplete="name" value={editForm.fullName} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} className="w-full p-2.5 bg-[#F5E9C9] border-2 border-[#11100C] outline-none focus:border-[#B94717]" />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-bold uppercase mb-1">Phone</span>
                    <input type="tel" inputMode="tel" autoComplete="tel" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full p-2.5 bg-[#F5E9C9] border-2 border-[#11100C] outline-none focus:border-[#B94717]" />
                  </label>
                  <div className="flex gap-2">
                    <button type="submit" disabled={saving} className="flex-1 min-h-[44px] bg-[#181614] text-[#E7D5A4] hover:bg-[#B5532A] disabled:opacity-60 font-bold uppercase text-[10px] tracking-widest border-2 border-[#11100C]">{saving ? 'SAVING…' : 'SAVE'}</button>
                    <button type="button" onClick={() => { setEditing(false); setSaveMsg(null); }} className="flex-1 min-h-[44px] bg-transparent text-[#11100C] font-bold uppercase text-[10px] tracking-widest border-2 border-[#11100C]">CANCEL</button>
                  </div>
                </form>
              )}
              {saveMsg && <div role="status" className={`mt-3 p-2 border text-[10px] font-bold ${msgCls(saveMsg)}`}>{saveMsg.text}</div>}
            </div>

            <div className="bg-[#181614] border-2 border-[#C99A2E]/40 p-5">
              <h3 className="font-condensed text-base font-bold uppercase mb-3 mt-0 text-[#E7D5A4]">Change password</h3>
              <form onSubmit={handlePasswordChange} className="flex flex-col gap-3 text-xs">
                <input type="password" required minLength={6} autoComplete="new-password" aria-label="New password" placeholder="New password (6+ characters)" value={pwForm.next} onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })} className="w-full p-2.5 bg-[#11100C] border border-[#C99A2E]/60 text-[#E7D5A4] outline-none" />
                <input type="password" required autoComplete="new-password" aria-label="Confirm new password" placeholder="Confirm new password" value={pwForm.confirm} onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })} className="w-full p-2.5 bg-[#11100C] border border-[#C99A2E]/60 text-[#E7D5A4] outline-none" />
                <button type="submit" className="min-h-[44px] bg-[#C89D35] text-[#11100C] hover:bg-[#EFE2C0] font-bold uppercase text-[10px] tracking-widest border-2 border-[#11100C]">UPDATE PASSWORD</button>
              </form>
              {pwMsg && <div role="status" className={`mt-3 p-2 border text-[10px] font-bold ${msgCls(pwMsg)}`}>{pwMsg.text}</div>}
              <button type="button" onClick={handleLogout} className="w-full mt-5 min-h-[44px] bg-[#B5532A] text-[#E7D5A4] hover:bg-[#181614] border border-[#B94717] font-mono text-[10px] font-bold uppercase tracking-widest">LOG OUT ✕</button>
            </div>
          </div>

          {!isAdmin && (
            <div className="mt-4">
              <NotificationPreferences keys={PREF_KEYS_BY_ROLE.patron} />
            </div>
          )}
        </Section>
      </main>

      <Footer />
    </div>
  );
};
