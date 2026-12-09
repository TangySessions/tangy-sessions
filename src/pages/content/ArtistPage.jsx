import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Navbar } from '../../components/layout/Navbar';
import { Footer } from '../../components/layout/Footer';
import { content } from '../../lib/contentService';
import { useContent, formatDate } from '../../hooks/useContent';
import { usePageMeta } from '../../hooks/usePageMeta';
import { ContentLoading, ContentError } from '../../components/ui/ContentStates';
import { NotFoundPage } from './NotFoundPage';
import { LAUNCH_MODE } from '../../config/launch';
import { useUserAuth } from '../../context/UserAuthContext';
import { savedArtists } from '../../lib/savedArtists';

const LINKS = [['instagram', 'Instagram'], ['spotify', 'Spotify'], ['soundcloud', 'SoundCloud'], ['youtube', 'YouTube'], ['website', 'Website']];
const href = (v) => (/^https:\/\//.test(v || '') ? v : null);
const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
const lines = (v) => (v || '').split(/\n+/).map((l) => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);

const Fact = ({ label, children }) => (
  <div className="border border-[#C99A2E]/40 p-3 flex flex-col gap-1 min-w-0">
    <dt className="text-[10px] text-[#C99A2E] tracking-widest uppercase">{label}</dt>
    <dd className="m-0 text-sm font-bold break-words">{children}</dd>
  </div>
);

const Chips = ({ items }) => (
  <ul className="flex flex-wrap gap-2 list-none m-0 p-0">
    {items.map((g) => <li key={g} className="px-2 py-1 border border-[#C99A2E]/50 text-[10px] uppercase tracking-widest">{g}</li>)}
  </ul>
);

const H2 = ({ children }) => <h2 className="font-condensed text-xl uppercase text-[#C99A2E] mb-3 mt-0">{children}</h2>;

function ShareButton({ name }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: `${name} · Tangy Sessions`, url }); return; }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* share sheet dismissed */ }
  };
  return (
    <button type="button" onClick={share} className="inline-flex min-h-[44px] items-center px-3 border border-[#C99A2E] bg-[#C99A2E] text-[#11100C] text-xs font-bold uppercase tracking-widest hover:bg-transparent hover:text-[#C99A2E]">
      {copied ? 'Link copied ✓' : 'Share ↗'}
    </button>
  );
}

function SaveButton({ artistId }) {
  const { user, isLoggedIn, openLoginModal } = useUserAuth();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    if (isLoggedIn) savedArtists.isSaved(artistId).then((v) => { if (live) setSaved(v); }, () => {});
    else setSaved(false);
    return () => { live = false; };
  }, [artistId, isLoggedIn, user?.id]);
  // Accounts aren't open during the temporary launch.
  if (LAUNCH_MODE) return null;
  const toggle = async () => {
    if (!isLoggedIn) { openLoginModal('TO SAVE ARTISTS'); return; }
    setBusy(true); setErr('');
    try {
      if (saved) await savedArtists.unsave(artistId); else await savedArtists.save(artistId);
      setSaved(!saved);
    } catch { setErr('Could not update — try again.'); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" onClick={toggle} disabled={busy} aria-pressed={saved} data-save-artist
        className={`inline-flex min-h-[44px] items-center px-3 border text-xs font-bold uppercase tracking-widest disabled:opacity-60 ${saved ? 'border-[#B94717] bg-[#B94717] text-[#EFE2C0]' : 'border-[#C99A2E]/60 hover:border-[#C99A2E]'}`}>
        {saved ? '♥ Saved' : '♡ Save'}
      </button>
      {err && <span role="status" className="text-[11px] text-[#ef4444]">{err}</span>}
    </>
  );
}

const mediaKind = (m) => {
  const t = (m.mime_type || '').split('/')[0];
  if (t === 'image' || m.media_type === 'image') return 'image';
  if (t === 'video' || m.media_type === 'video') return 'video';
  if (t === 'audio' || ['audio', 'demo', 'live_set'].includes(m.media_type)) return 'audio';
  return 'file';
};

function MediaGallery({ items, name }) {
  const [open, setOpen] = useState(null);
  const images = items.filter((m) => mediaKind(m) === 'image');
  const videos = items.filter((m) => mediaKind(m) === 'video');
  const audio = items.filter((m) => mediaKind(m) === 'audio');
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <section aria-label="Media" className="flex flex-col gap-4" data-artist-media>
      <H2>Listen &amp; watch</H2>
      {audio.length > 0 && (
        <ul className="list-none m-0 p-0 flex flex-col gap-2">
          {audio.map((m) => (
            <li key={m.id} className="border border-[#C99A2E]/40 p-3 flex flex-col gap-2">
              <span className="text-xs font-bold">{m.title || 'Recording'}</span>
              <audio controls preload="none" src={m.url} className="w-full" />
            </li>
          ))}
        </ul>
      )}
      {videos.map((m) => (
        <figure key={m.id} className="m-0 border border-[#C99A2E]/40">
          <video controls preload="metadata" src={m.url} className="w-full bg-black max-h-[480px]" />
          {m.title && <figcaption className="p-2 text-xs">{m.title}</figcaption>}
        </figure>
      ))}
      {images.length > 0 && (
        <ul className="list-none m-0 p-0 grid grid-cols-2 sm:grid-cols-3 gap-2">
          {images.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => setOpen(m)} className="block w-full aspect-square overflow-hidden border border-[#C99A2E]/40 hover:border-[#C99A2E]" aria-label={`View photo: ${m.title || name}`}>
                <img src={m.url} alt={m.title || `${name} — photo`} loading="lazy" className="w-full h-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div role="dialog" aria-modal="true" aria-label={open.title || 'Photo'} className="fixed inset-0 z-[100] bg-black/90 flex flex-col items-center justify-center p-4" onClick={() => setOpen(null)}>
          <img src={open.url} alt={open.title || `${name} — photo`} className="max-w-full max-h-[80vh] object-contain" />
          {(open.title || open.description) && <p className="text-xs text-[#E7D5A4] mt-3 text-center max-w-xl">{[open.title, open.description].filter(Boolean).join(' — ')}</p>}
          <button type="button" onClick={() => setOpen(null)} className="mt-4 min-h-[44px] px-4 border border-[#C99A2E] text-xs uppercase tracking-widest text-[#E7D5A4]" autoFocus>Close ✕</button>
        </div>
      )}
    </section>
  );
}

// Structured data so search engines understand the page is about a performer.
function ArtistJsonLd({ artist, name }) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'MusicGroup',
    name,
    genre: [...new Set([artist.genre, ...list(artist.genres)].filter(Boolean))],
    description: artist.bio || undefined,
    image: href(artist.avatar_url) || undefined,
    url: typeof window !== 'undefined' ? window.location.href : undefined,
    sameAs: LINKS.map(([k]) => href(artist[k])).filter(Boolean),
    foundingLocation: artist.city ? { '@type': 'Place', name: [artist.city, artist.country].filter(Boolean).join(', ') } : undefined,
  };
  // JSON-LD is data, not script, so the CSP doesn't block it; escape "<" so a bio can't close the tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}

// /artists/:slug — an approved artist's public page (public_artists view:
// approved artists only, no private fields) and their Tangy sessions.
export const ArtistPage = () => {
  const { slug } = useParams();
  const [expanded, setExpanded] = useState(false);
  const { data: artist, loading, error, retry } = useContent(() => content.getArtist(slug), [slug]);
  const { data: media } = useContent(() => (artist ? content.artistMedia(artist.id) : Promise.resolve({ data: [] })), [artist?.id]);
  const { data: sessions } = useContent(() => (artist ? content.artistSessions(artist.id) : Promise.resolve({ data: [] })), [artist?.id]);
  const name = artist ? artist.stage_name || artist.name : '';
  usePageMeta({ title: name || (loading ? 'Artist' : 'Not found'), description: artist?.bio, image: artist?.avatar_url, noindex: !loading && !artist });

  if (!loading && !error && !artist) return <NotFoundPage what="artist" back={{ to: '/artist', label: 'All artists' }} />;
  const today = new Date().toISOString().slice(0, 10);
  const published = (sessions || []).filter((s) => s.status !== 'draft');
  // Temporary launch: no session is offered publicly, so none is listed as upcoming.
  const upcoming = LAUNCH_MODE ? [] : published.filter((s) => s.event_date >= today).reverse();
  const past = published.filter((s) => s.event_date < today);

  const genres = artist ? [...new Set([artist.genre, artist.subgenre, ...list(artist.genres)].filter(Boolean))] : [];
  const place = artist ? [artist.city, artist.country].filter(Boolean).join(', ') : '';
  const highlights = artist ? lines(artist.highlights) : [];
  const longBio = artist?.long_bio && artist.long_bio !== artist.bio ? artist.long_bio : '';
  const links = artist ? LINKS.filter(([k]) => href(artist[k])) : [];

  return (
    <div className="min-h-screen bg-[#181614] text-[#E7D5A4] font-mono printNoise">
      <Navbar />
      <main className="pt-20 md:pt-28 pb-10 md:pb-16 px-4 sm:px-6 max-w-5xl mx-auto">
        <Link to="/artist" className="text-[10px] text-[#C99A2E] tracking-widest uppercase hover:underline">← All artists</Link>
        {loading && <ContentLoading label="Loading artist…" />}
        {!loading && error && <ContentError onRetry={retry} />}
        {artist && (
          <article className="mt-4 flex flex-col gap-8" data-artist-page>
            <ArtistJsonLd artist={artist} name={name} />

            {/* Header: cover banner with the portrait overlapping it */}
            <header className="relative">
              <div className="h-40 sm:h-64 border-2 border-[#C99A2E]/60 overflow-hidden bg-[#11100C]">
                {artist.cover_url
                  ? <img src={artist.cover_url} alt="" className="w-full h-full object-cover" />
                  : <div aria-hidden="true" className="w-full h-full bg-[repeating-linear-gradient(135deg,#1d1915_0_12px,#11100C_12px_24px)]" />}
              </div>
              <div className="flex flex-col sm:flex-row sm:items-end gap-4 -mt-16 sm:-mt-20 px-3 sm:px-6">
                <div className="w-32 h-32 sm:w-44 sm:h-44 shrink-0 bg-[#11100C] border-2 border-[#C99A2E] flex items-center justify-center overflow-hidden shadow-[4px_4px_0px_#11100C]">
                  {artist.avatar_url ? <img src={artist.avatar_url} alt={name} className="w-full h-full object-cover" /> : <span aria-hidden="true" className="display text-6xl">{name.slice(0, 1)}</span>}
                </div>
                <div className="flex flex-col gap-2 min-w-0 pb-1">
                  <h1 className="display text-4xl sm:text-6xl uppercase m-0 break-words">{name}</h1>
                  <p className="text-xs text-[#C99A2E] uppercase tracking-widest m-0">
                    {[artist.performance_type, place].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
            </header>

            <div className="flex flex-wrap gap-2 items-center">
              <ShareButton name={name} />
              <SaveButton artistId={artist.id} />
              {links.map(([k, label]) => (
                <a key={k} href={href(artist[k])} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center px-3 border border-[#C99A2E]/60 text-xs hover:border-[#C99A2E]">{label} ↗</a>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[1fr_280px] gap-8">
              <div className="flex flex-col gap-8 min-w-0">
                {(artist.bio || longBio) && (
                  <section aria-label="About">
                    <H2>About</H2>
                    {artist.bio && <p className="text-sm leading-relaxed whitespace-pre-line m-0">{artist.bio}</p>}
                    {longBio && (
                      <>
                        {expanded && <p className="text-sm leading-relaxed whitespace-pre-line mt-3 mb-0">{longBio}</p>}
                        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="mt-3 min-h-[44px] text-xs text-[#C99A2E] uppercase tracking-widest hover:underline">
                          {expanded ? 'Show less ↑' : 'Read the full story ↓'}
                        </button>
                      </>
                    )}
                  </section>
                )}

                {media?.length > 0 && <MediaGallery items={media} name={name} />}

                {highlights.length > 0 && (
                  <section aria-label="Highlights">
                    <H2>Highlights</H2>
                    <ul className="list-none m-0 p-0 flex flex-col gap-2">
                      {highlights.map((h) => <li key={h} className="text-sm border-l-2 border-[#C99A2E] pl-3">{h}</li>)}
                    </ul>
                  </section>
                )}

                {list(artist.notable_venues).length > 0 && (
                  <section aria-label="Notable venues">
                    <H2>Has played</H2>
                    <Chips items={list(artist.notable_venues)} />
                  </section>
                )}

                {[['Upcoming at Tangy', upcoming, false], ['Played at Tangy', past, true]].map(([title, items, isPast]) => items.length > 0 && (
                  <section key={title} aria-label={title}>
                    <H2>{title}</H2>
                    <ul className="list-none m-0 p-0 flex flex-col gap-2">
                      {items.map((s) => (
                        <li key={s.id}><Link to={isPast ? `/sessions/archive/${s.slug}` : `/sessions/${s.slug || s.id}`} data-artist-session={s.slug} className="flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-3 border border-[#C99A2E]/40 p-3 min-h-[44px] hover:border-[#C99A2E]"><span className="font-bold">{s.name}</span><span className="text-xs opacity-70">{formatDate(s.event_date)}{s.venue ? ` · ${s.venue}` : ''}</span></Link></li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>

              {/* Fact sheet */}
              <aside aria-label="Fact sheet" className="flex flex-col gap-4">
                <dl className="grid grid-cols-2 md:grid-cols-1 gap-2 m-0">
                  {past.length > 0 && <Fact label="Tangy sessions">{past.length}</Fact>}
                  {artist.years_active != null && <Fact label="Years active">{artist.years_active}</Fact>}
                  {place && <Fact label="Based in">{place}</Fact>}
                  {list(artist.languages).length > 0 && <Fact label="Languages">{list(artist.languages).join(', ')}</Fact>}
                </dl>
                {genres.length > 0 && <div><H2>Sound</H2><Chips items={genres} /></div>}
                {list(artist.instruments).length > 0 && <div><H2>Instruments</H2><Chips items={list(artist.instruments)} /></div>}
              </aside>
            </div>
          </article>
        )}
      </main>
      <Footer />
    </div>
  );
};
