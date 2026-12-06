// Site identity used by page titles, social previews, the sitemap and the
// pre-rendered page heads (seo-plugin.js). Safe to import from Node:
// `import.meta.env` is absent there, so the defaults below apply.
//
// VITE_SITE_URL is the public origin the site is served from (no trailing
// slash), e.g. https://tangysessions.com. It must be set for production
// builds on AWS; canonical links, og:url and sitemap.xml are built from it.
let siteUrlRaw;
try {
  siteUrlRaw = import.meta.env.VITE_SITE_URL;
} catch {
  // Node (no import.meta.env).
}

export const DEFAULT_SITE_URL = 'https://tangysessions.com';

export function normaliseSiteUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export const SITE_URL = normaliseSiteUrl(siteUrlRaw) || DEFAULT_SITE_URL;
export const SITE_NAME = 'Tangy Sessions';
export const SITE_LOCALE = 'en_IN';
export const DEFAULT_DESCRIPTION = 'Live music in Hyderabad’s heritage spaces — sessions, artists, Tangy TV and the diary.';
// 1200×630 social preview (public/og-image.jpg).
export const DEFAULT_OG_IMAGE = '/og-image.jpg';
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_ALT = 'Tangy Sessions — live music in Hyderabad’s heritage spaces';
export const THEME_COLOR = '#4A171D';
