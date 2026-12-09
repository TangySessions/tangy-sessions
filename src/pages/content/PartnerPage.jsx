import { Link, useParams } from 'react-router-dom';
import { Navbar } from '../../components/layout/Navbar';
import { Footer } from '../../components/layout/Footer';
import { content } from '../../lib/contentService';
import { useContent } from '../../hooks/useContent';
import { usePageMeta } from '../../hooks/usePageMeta';
import { ContentLoading, ContentError } from '../../components/ui/ContentStates';
import { NotFoundPage } from './NotFoundPage';

const KINDS = { sponsor: { label: 'Tangy partner', back: { to: '/partners', label: 'All partners & venues' } }, venue: { label: 'Tangy venue', back: { to: '/partners', label: 'All partners & venues' } } };
const href = (v) => (/^https:\/\//.test(v || '') ? v : null);

// /partners/:kind/:slug — a sponsor's or venue host's public page. Only what
// public_partners exposes (0047): never contact details, address or tier.
export const PartnerPage = () => {
  const { kind, slug } = useParams();
  const known = KINDS[kind];
  const { data: p, loading, error, retry } = useContent(() => (known ? content.getPartner(kind, slug) : Promise.resolve({ data: null })), [kind, slug]);
  usePageMeta({ title: p?.name || (loading ? 'Partner' : 'Not found'), description: p?.tagline || p?.description, image: p?.cover_url || p?.avatar_url, noindex: !loading && !p });

  if (!known || (!loading && !error && !p)) return <NotFoundPage what="page" back={known?.back || { to: '/', label: 'Home' }} />;
  const links = p ? [['website', 'Website'], ['instagram', 'Instagram']].filter(([k]) => href(p[k])) : [];

  return (
    <div className="min-h-screen bg-[#181614] text-[#E7D5A4] font-mono printNoise">
      <Navbar />
      <main className="pt-20 md:pt-28 pb-10 md:pb-16 px-4 sm:px-6 max-w-4xl mx-auto">
        <Link to={known.back.to} className="text-[10px] text-[#C99A2E] tracking-widest uppercase hover:underline">← {known.back.label}</Link>
        {loading && <ContentLoading label="Loading…" />}
        {!loading && error && <ContentError onRetry={retry} />}
        {p && (
          <article className="mt-4 flex flex-col gap-6" data-partner-page={kind}>
            <header>
              <div className="h-40 sm:h-60 border-2 border-[#C99A2E]/60 overflow-hidden bg-[#11100C]">
                {p.cover_url
                  ? <img src={p.cover_url} alt="" className="w-full h-full object-cover" />
                  : <div aria-hidden="true" className="w-full h-full bg-[repeating-linear-gradient(135deg,#1d1915_0_12px,#11100C_12px_24px)]" />}
              </div>
              <div className="flex flex-col sm:flex-row sm:items-end gap-4 -mt-12 sm:-mt-16 px-3 sm:px-6">
                <div className="w-24 h-24 sm:w-32 sm:h-32 shrink-0 bg-[#EFE2C0] border-2 border-[#C99A2E] overflow-hidden flex items-center justify-center shadow-[4px_4px_0px_#11100C]">
                  {p.avatar_url ? <img src={p.avatar_url} alt={`${p.name} logo`} className="w-full h-full object-contain" /> : <span className="display text-5xl text-[#11100C]">{p.name.slice(0, 1)}</span>}
                </div>
                <div className="min-w-0 pb-1">
                  <p className="text-[10px] text-[#C99A2E] uppercase tracking-[0.25em] m-0">✦ {known.label}</p>
                  <h1 className="display text-4xl sm:text-5xl uppercase m-0 break-words">{p.name}</h1>
                  {p.tagline && <p className="text-sm m-0 mt-1 opacity-85">{p.tagline}</p>}
                </div>
              </div>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-6">
              <div className="min-w-0">
                {p.description
                  ? <p className="text-sm leading-relaxed whitespace-pre-line m-0">{p.description}</p>
                  : <p className="text-sm opacity-60 m-0">{p.name} is part of the Tangy Sessions family.</p>}
                {links.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-5">
                    {links.map(([k, label]) => <a key={k} href={href(p[k])} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center px-3 border border-[#C99A2E]/60 text-xs hover:border-[#C99A2E]">{label} ↗</a>)}
                  </div>
                )}
              </div>
              <dl className="grid grid-cols-2 md:grid-cols-1 gap-2 m-0 content-start">
                {p.city && <div className="border border-[#C99A2E]/40 p-3"><dt className="text-[10px] text-[#C99A2E] uppercase tracking-widest">City</dt><dd className="m-0 text-sm font-bold">{p.city}</dd></div>}
                {p.capacity != null && <div className="border border-[#C99A2E]/40 p-3"><dt className="text-[10px] text-[#C99A2E] uppercase tracking-widest">Capacity</dt><dd className="m-0 text-sm font-bold">{p.capacity} guests</dd></div>}
              </dl>
            </div>
          </article>
        )}
      </main>
      <Footer />
    </div>
  );
};
