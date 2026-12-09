import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Navbar } from '../../components/layout/Navbar';
import { Footer } from '../../components/layout/Footer';
import { content } from '../../lib/contentService';
import { useContent } from '../../hooks/useContent';
import { usePageMeta } from '../../hooks/usePageMeta';
import { ContentLoading, ContentError } from '../../components/ui/ContentStates';

const FILTERS = [['', 'All'], ['venue', 'Venues'], ['sponsor', 'Partners']];

// /partners — every sponsor and venue host who published a page and whom
// Tangy approved (public_partners, 0047).
export const PartnersPage = () => {
  usePageMeta({ title: 'Partners & Venues', description: 'The sponsors and heritage venues that make Tangy Sessions possible.' });
  const [kind, setKind] = useState('');
  const { data, loading, error, retry } = useContent(() => content.listPartners(), []);
  const shown = (data || []).filter((p) => !kind || p.kind === kind);

  return (
    <div className="min-h-screen bg-[#181614] text-[#E7D5A4] font-mono printNoise">
      <Navbar />
      <main className="pt-20 md:pt-28 pb-10 md:pb-16 px-4 sm:px-6 max-w-5xl mx-auto">
        <p className="text-[10px] text-[#C99A2E] uppercase tracking-[0.25em] m-0">✦ The people behind the sessions</p>
        <h1 className="display text-4xl sm:text-6xl uppercase mt-2 mb-3">Partners &amp; Venues</h1>
        <p className="text-sm opacity-80 max-w-2xl m-0">The heritage homes, courtyards and brands that make Tangy Sessions possible.</p>

        <div role="group" aria-label="Filter" className="flex flex-wrap gap-2 mt-6">
          {FILTERS.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={kind === v} onClick={() => setKind(v)}
              className={`min-h-[44px] px-4 border text-xs uppercase tracking-widest ${kind === v ? 'bg-[#C99A2E] text-[#11100C] border-[#C99A2E]' : 'border-[#C99A2E]/50 hover:border-[#C99A2E]'}`}>{l}</button>
          ))}
        </div>

        {loading && <ContentLoading label="Loading partners…" />}
        {!loading && error && <ContentError onRetry={retry} />}
        {!loading && !error && (shown.length === 0 ? (
          <div className="mt-8 p-6 border-2 border-dashed border-[#C99A2E]/40 text-center text-xs">
            <p className="m-0 mb-3">No {kind === 'venue' ? 'venues' : kind === 'sponsor' ? 'partners' : 'partners or venues'} listed yet.</p>
            <Link to="/collaborate" className="underline text-[#C99A2E]">Work with Tangy →</Link>
          </div>
        ) : (
          <ul className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 list-none m-0 p-0" data-partners>
            {shown.map((p) => (
              <li key={`${p.kind}-${p.slug}`}>
                <Link to={`/partners/${p.kind}/${p.slug}`} className="flex gap-3 items-center border border-[#C99A2E]/40 hover:border-[#C99A2E] p-3 h-full">
                  <span className="w-16 h-16 shrink-0 bg-[#EFE2C0] border border-[#C99A2E] overflow-hidden flex items-center justify-center">
                    {p.avatar_url ? <img src={p.avatar_url} alt="" loading="lazy" className="w-full h-full object-contain" /> : <span className="display text-2xl text-[#11100C]">{p.name.slice(0, 1)}</span>}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[10px] text-[#C99A2E] uppercase tracking-widest">{p.kind === 'venue' ? 'Venue' : 'Partner'}{p.city ? ` · ${p.city}` : ''}</span>
                    <span className="block font-bold truncate">{p.name}</span>
                    {(p.tagline || p.capacity != null) && <span className="block text-[11px] opacity-70 truncate">{p.tagline || `${p.capacity} guests`}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ))}
        <p className="mt-10 text-xs opacity-80">Want to host a session or partner with us? <Link to="/collaborate" className="underline text-[#C99A2E]">Collaborate with Tangy →</Link></p>
      </main>
      <Footer />
    </div>
  );
};
