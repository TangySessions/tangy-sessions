// The public pages search engines and link previews should know about.
// One list feeds:
//   - sitemap.xml and robots.txt (written at build time, seo-plugin.js)
//   - a pre-rendered <head> per page (dist/<path>/index.html), so WhatsApp,
//     Instagram, X, LinkedIn and Slack previews, which never run JavaScript,
//     show the right title, description and image
//   - usePageMeta(routeMeta(path)) on pages that set no title of their own.
// Pages that call usePageMeta with their own strings keep them. Titles here
// match those strings so the preview and the live page agree.
//
// Only static, always-public routes belong here. Records loaded from the
// database (artists, diary posts, albums, videos, past sessions, programmes)
// get their tags when the page loads. Do not list sign-in, portals,
// dashboards, admin, check-in, invitations or redirects.
//
// Safe to import from Node (no import.meta.env, no JSX).
import { PRIVATE_OFFERINGS } from './privateOfferings.js';
import { LEGAL } from '../content/legal.js';

const legalRoute = (path, key) => ({
  path,
  title: LEGAL[key].title,
  description: `${LEGAL[key].title} for Tangy Sessions.`,
  // A draft legal page asks not to be indexed (LegalPage sets noindex).
  noindex: LEGAL[key].status !== 'final',
});

// launchHeld: during the temporary launch (src/config/launch.js) the route shows
// "Coming soon", so it is left out of the sitemap and pre-rendered as noindex.
export const SEO_ROUTES = [
  { path: '/', title: null, description: null },
  { path: '/sessions', title: 'Upcoming Sessions', description: 'Tangy Sessions — live music in Hyderabad’s heritage spaces. Register for our next session.' },
  { path: '/sessions/calendar', title: 'Session Calendar', description: 'Every upcoming Tangy session, month by month.' },
  { path: '/sessions/concert-culture', title: 'Concert Culture', description: 'The three rules behind every Tangy session — unamplified acoustics, no phones in the air and collectible tickets.' },
  { path: '/sessions/archive', title: 'Previous Sessions', description: 'Every past Tangy session — venues, line-ups, photos, recordings and programmes.' },
  { path: '/sessions/waitlist', title: 'Join Waitlist', description: 'Join the waitlist for sold-out Tangy sessions — released seats are offered in order and held for you.', launchHeld: true },

  { path: '/about', title: 'Our Story & Manifesto', description: 'The story behind Tangy Sessions — heritage spaces, independent artists and unamplified sound in Hyderabad.' },
  { path: '/about/why-tangy', title: 'Why Tangy', description: 'Why Tangy Sessions exists — heritage spaces, independent artists and unamplified sound.' },
  { path: '/about/chronology', title: 'Chronology', description: 'How Tangy Sessions grew, year by year.' },
  { path: '/about/team', title: 'Tangy Team', description: 'The people behind Tangy Sessions.' },
  { path: '/about/full-story', title: 'Full Story', description: 'The full story of Tangy Sessions.' },

  { path: '/artists', title: 'Artists', description: 'The artists who play Tangy Sessions — on stage now and on record.' },
  { path: '/tv', title: 'Tangy TV', description: 'Live sessions and field recordings from Tangy Sessions.' },
  { path: '/gallery', title: 'Gallery', description: 'Photographs from Tangy Sessions.' },
  { path: '/gallery/archive', title: 'Gallery Archive', description: 'Every Tangy photo album — browse by year, venue and what it shows.' },
  { path: '/diary', title: 'Diary', description: 'Stories, field notes and behind-the-scenes from Tangy Sessions.' },
  { path: '/diary/journal', title: 'Museum Journal', description: 'The interactive Tangy diary — turn each handwritten page.' },
  { path: '/diary/stories', title: 'Recent Stories', description: 'The latest field notes, session recaps and archive updates from the Tangy desk.' },

  { path: '/archive', title: 'The Full Archive', description: 'Recordings, 35mm contact sheets, performance memories and heritage archives from Tangy Sessions, 2016 to the present.' },
  { path: '/archive/programmes', title: 'Programmes', description: 'Tangy Sessions programmes by year — the seasons and series every session belonged to.' },
  { path: '/archive/museum-timeline', title: 'Museum Timeline', description: 'The Tangy Sessions story as a museum timeline.' },
  { path: '/archive/past-memories', title: 'Past Memories', description: 'Moments from past Tangy Sessions.' },
  { path: '/archive/contact-sheets', title: '35mm Contact Sheets', description: 'Film contact sheets from the Tangy archive.' },

  { path: '/private-sessions', title: 'Private sessions', description: 'Book a private Tangy music experience — gatherings, corporate events, weddings and heritage evenings.' },
  ...PRIVATE_OFFERINGS.map((o) => ({ path: `/private/${o.slug}`, title: o.navLabel, description: o.intro })),

  { path: '/crew', title: 'Crew', description: 'Help build Tangy Sessions behind the scenes — production, stage operations and volunteering in Hyderabad’s heritage spaces.' },
  { path: '/crew/volunteer', title: 'Volunteer Opportunities', description: 'Volunteer roles at Tangy Sessions.' },
  { path: '/crew/production', title: 'Production Team', description: 'The Tangy production crew — analog audio and lighting.' },
  { path: '/crew/stage-operations', title: 'Stage Operations', description: 'Heritage stage logistics at Tangy Sessions.' },
  { path: '/crew/apply', title: 'Crew Application', description: 'Apply to join the Tangy crew — photography, video, backstage, sound, reception and social.' },
  { path: '/volunteer/apply', title: 'Volunteer Application', description: 'Apply to volunteer at Tangy Sessions — no experience needed.' },

  { path: '/collaborate', title: 'Collaborate', description: 'Tangy Sessions works with craft vendors, cultural sponsors, heritage venues and independent creatives.' },
  { path: '/partners', title: 'Partners & Venues', description: 'The sponsors and heritage venues that make Tangy Sessions possible.' },
  { path: '/collaborate/opportunities', title: 'Explore Opportunities', description: 'Ways to work with Tangy Sessions — vendors, sponsors, venues and hosts.' },
  { path: '/apply/vendors', title: 'Vendor Applications', description: 'Food artisans, chai stalls, print presses, craft makers and local producers: be a vendor at Tangy Sessions.' },
  { path: '/apply/sponsors', title: 'Sponsors & Grants', description: 'Support heritage music, analog recording and architectural conservation as a Tangy Sessions sponsor.' },
  { path: '/apply/venue-host', title: 'Host a Session', description: 'Have a stepwell, Nizam-era courtyard, haveli or acoustic space? Host a Tangy session.' },
  { path: '/inner-circle', title: 'The Inner Circle', description: 'Session announcements, early access and member extras from Tangy Sessions.', launchHeld: true },

  { path: '/faq', title: 'FAQ', description: 'How booking, the waitlist, applications and payments work at Tangy Sessions.' },
  { path: '/contact', title: 'Contact', description: 'Write to Tangy Sessions — questions, press, collaborations and venues.' },
  { path: '/contact/email', title: 'Email Dispatch', description: 'Write to the Tangy Sessions dispatch desk — questions, press, collaborations and venues.' },
  { path: '/contact/instagram', title: 'Instagram', description: 'Follow Tangy Sessions on Instagram for session clues, recaps and dispatches.' },
  { path: '/contact/location', title: 'Location & Map', description: 'Where Tangy Sessions happen — Hyderabad’s heritage spaces, with directions.' },

  legalRoute('/terms', 'terms'),
  legalRoute('/privacy', 'privacy'),
  legalRoute('/refund-policy', 'refunds'),

  // A fixed-answer lookup, not content for search results.
  { path: '/ai', title: 'Tangy Assistant', description: 'Answers to common questions about Tangy Sessions.', noindex: true },
];

const BY_PATH = new Map(SEO_ROUTES.map((r) => [r.path, r]));

/** Title/description/noindex for a listed path, ready for usePageMeta. */
export function routeMeta(path, { launchMode = true } = {}) {
  const r = BY_PATH.get(path);
  if (!r) return {};
  return {
    title: r.title || undefined,
    description: r.description || undefined,
    noindex: Boolean(r.noindex || (launchMode && r.launchHeld)),
  };
}

/** Routes that belong in sitemap.xml for this build. */
export function indexableRoutes({ launchMode }) {
  return SEO_ROUTES.filter((r) => !r.noindex && !(launchMode && r.launchHeld));
}

// Areas crawlers are asked to stay out of (robots.txt). Every page under
// them also sends noindex, or needs a sign-in, so this only saves crawl time.
export const ROBOTS_DISALLOW = [
  '/admin', '/admin-portal', '/demo', '/demo-admin', '/team-demo', '/check-in', '/invitation',
  '/join', '/profile', '/dashboard', '/artist/', '/vendor/', '/sponsor/', '/venue/', '/crew/dashboard',
  '/volunteer/dashboard', '/private/dashboard', '/book/', '/404',
];
