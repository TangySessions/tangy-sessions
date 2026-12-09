// Build-time SEO for a static host (AWS Amplify Hosting or S3 + CloudFront).
//
// - index.html: absolute og:image / twitter:image from VITE_SITE_URL, and
//   noindex on preview / development builds.
// - dist/<path>/index.html for each public route in src/config/seoRoutes.js:
//   a copy of index.html with that page's title, description, canonical and
//   social tags in <head>. The app itself is identical; only the head differs,
//   so link previews (which don't run JavaScript) show the right page.
// - dist/sitemap.xml and dist/robots.txt.
//
// The host must serve /about from /about/index.html and fall back to
// /index.html for every other path (docs/AWS_DEPLOYMENT.md). If it doesn't,
// nothing breaks: every route still gets index.html and its defaults.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SITE_NAME, DEFAULT_DESCRIPTION, DEFAULT_OG_IMAGE, DEFAULT_SITE_URL, normaliseSiteUrl,
} from './src/config/site.js';
import { SEO_ROUTES, indexableRoutes, routeMeta, ROBOTS_DISALLOW } from './src/config/seoRoutes.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Resolve the site origin for this build; a production build must set a valid VITE_SITE_URL. */
export function resolveSiteUrl(env, target) {
  const url = normaliseSiteUrl(env.VITE_SITE_URL);
  if (url) return { url, warning: null };
  const why = env.VITE_SITE_URL ? `VITE_SITE_URL ("${env.VITE_SITE_URL}") is not a valid https origin` : 'VITE_SITE_URL is not set';
  return {
    url: DEFAULT_SITE_URL,
    warning: target === 'production' ? `${why}: canonical links, social previews and sitemap.xml use ${DEFAULT_SITE_URL}. Set it to the real domain before deploying.` : null,
  };
}

// Replace (or add) one tag in <head>. `pattern` matches the whole existing tag.
function upsert(html, pattern, tag) {
  return pattern.test(html) ? html.replace(pattern, tag) : html.replace('</head>', `    ${tag}\n  </head>`);
}
const metaRe = (attr, key) => new RegExp(`<meta\\s+${attr}="${key.replace(/:/g, '\\:')}"[^>]*>`);

/** index.html with the head for one route (exported for tests). */
export function headFor(html, { siteUrl, path, title, description, noindex }) {
  const fullTitle = title ? `${title} · ${SITE_NAME}` : `${SITE_NAME} — Hyderabad`;
  const desc = (description || DEFAULT_DESCRIPTION).replace(/\s+/g, ' ').trim().slice(0, 200);
  const url = `${siteUrl}${path === '/' ? '/' : path}`;
  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(fullTitle)}</title>`);
  out = upsert(out, metaRe('name', 'description'), `<meta name="description" content="${esc(desc)}" />`);
  out = upsert(out, metaRe('property', 'og:title'), `<meta property="og:title" content="${esc(fullTitle)}" />`);
  out = upsert(out, metaRe('property', 'og:description'), `<meta property="og:description" content="${esc(desc)}" />`);
  out = upsert(out, metaRe('name', 'twitter:title'), `<meta name="twitter:title" content="${esc(fullTitle)}" />`);
  out = upsert(out, metaRe('name', 'twitter:description'), `<meta name="twitter:description" content="${esc(desc)}" />`);
  out = upsert(out, metaRe('property', 'og:url'), `<meta property="og:url" content="${esc(url)}" />`);
  if (noindex) {
    out = upsert(out, metaRe('name', 'robots'), '<meta name="robots" content="noindex" />');
  } else {
    out = upsert(out, /<link\s+rel="canonical"[^>]*>/, `<link rel="canonical" href="${esc(url)}" />`);
  }
  return out;
}

export function sitemapXml(siteUrl, routes) {
  const urls = routes.map((r) => `  <url><loc>${esc(`${siteUrl}${r.path}`)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt(siteUrl, target) {
  if (target !== 'production') {
    // Preview and development deployments must never be indexed.
    return 'User-agent: *\nDisallow: /\n';
  }
  return ['User-agent: *', 'Allow: /', ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`), '', `Sitemap: ${siteUrl}/sitemap.xml`, ''].join('\n');
}

export function seoPlugin({ env, target }) {
  const launchMode = env.VITE_TEMPORARY_LAUNCH !== 'false';
  const { url: siteUrl, warning } = resolveSiteUrl(env, target);
  let outDir = 'dist';
  let isBuild = false;
  return {
    name: 'tangy-seo',
    configResolved(config) {
      outDir = config.build.outDir;
      isBuild = config.command === 'build';
      if (isBuild && warning) console.warn(`\n[tangy] ${warning}\n`);
    },
    transformIndexHtml(html) {
      const image = new URL(DEFAULT_OG_IMAGE, `${siteUrl}/`).href;
      let out = upsert(html, metaRe('property', 'og:image'), `<meta property="og:image" content="${esc(image)}" />`);
      out = upsert(out, metaRe('name', 'twitter:image'), `<meta name="twitter:image" content="${esc(image)}" />`);
      if (isBuild && target !== 'production') out = upsert(out, metaRe('name', 'robots'), '<meta name="robots" content="noindex" />');
      return out;
    },
    closeBundle() {
      if (!isBuild) return;
      const index = readFileSync(join(outDir, 'index.html'), 'utf8');
      let pages = 0;
      for (const r of SEO_ROUTES) {
        if (r.path === '/') continue;
        const meta = routeMeta(r.path, { launchMode });
        const html = headFor(index, { siteUrl, path: r.path, ...meta, noindex: meta.noindex || target !== 'production' });
        const dir = join(outDir, r.path);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'index.html'), html);
        pages++;
      }
      const indexable = indexableRoutes({ launchMode });
      writeFileSync(join(outDir, 'sitemap.xml'), sitemapXml(siteUrl, target === 'production' ? indexable : []));
      writeFileSync(join(outDir, 'robots.txt'), robotsTxt(siteUrl, target));
      console.log(`[tangy] SEO: ${pages} page heads, sitemap.xml (${target === 'production' ? indexable.length : 0} URLs), robots.txt (${target}) for ${siteUrl}`);
    },
  };
}
