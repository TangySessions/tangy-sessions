// Checks the SEO, PWA, monitoring and AWS-hosting output of a real build.
//   node scripts/test-seo-build.mjs
// 1. Builds a production bundle and a preview bundle into temp folders with a
//    dummy backend (nothing is contacted) and dummy monitoring settings.
// 2. Checks sitemap.xml, robots.txt, the pre-rendered page heads, manifest,
//    icons and the social preview image.
// 3. Serves the production bundle locally and loads it in headless Chrome
//    (CHROME_PATH or the default macOS path). Every request to Sentry, AWS
//    and Supabase is answered locally by the test, so nothing leaves this machine.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { SEO_ROUTES, indexableRoutes } from '../src/config/seoRoutes.js';

let failed = 0;
const check = (cond, label) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`); if (!cond) failed++; };

const SITE = 'https://seo-test.tangysessions.example';
const DSN = 'https://0123456789abcdef@o1.ingest.us.sentry.io/42';
const RUM_ID = '00000000-1111-2222-3333-444444444444';
const POOL = 'ap-south-1:55555555-6666-7777-8888-999999999999';
const base = {
  VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
  VITE_SITE_URL: SITE,
};
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VERCEL_ENV|TANGY_|VITE_|AWS_COMMIT_ID)/.test(k)));
const emptyEnvDir = mkdtempSync(join(tmpdir(), 'tangy-envdir-'));
function build(vars) {
  const out = mkdtempSync(join(tmpdir(), 'tangy-seo-'));
  const r = spawnSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'], {
    env: { ...clean, TANGY_ENV_DIR: emptyEnvDir, ...vars }, encoding: 'utf8', timeout: 300000,
  });
  return { out, ok: r.status === 0, log: `${r.stdout}${r.stderr}` };
}
const read = (dir, p) => readFileSync(join(dir, p), 'utf8');
const metaContent = (html, attr, key) => (html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`)) || [])[1];

// --- Production build ---------------------------------------------------------------
const prod = build({ ...base, VITE_SENTRY_DSN: DSN, VITE_AWS_RUM_APP_MONITOR_ID: RUM_ID, VITE_AWS_RUM_REGION: 'ap-south-1', VITE_AWS_RUM_IDENTITY_POOL_ID: POOL });
check(prod.ok, 'production build succeeds');
if (!prod.ok) { console.log(prod.log); process.exit(1); }
const P = prod.out;

const sitemap = read(P, 'sitemap.xml');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const expected = indexableRoutes({ launchMode: true }).map((r) => `${SITE}${r.path}`);
check(sitemap.startsWith('<?xml') && sitemap.includes('http://www.sitemaps.org/schemas/sitemap/0.9'), 'sitemap.xml is a valid urlset');
check(JSON.stringify(locs) === JSON.stringify(expected) && locs.length > 30, `sitemap lists every indexable public page (${locs.length})`);
check(!locs.some((l) => /\/(privacy|terms|refund-policy|ai|inner-circle|sessions\/waitlist)$|admin|dashboard|check-in/.test(l)), 'sitemap leaves out drafts, held pages, portals and admin');

const robots = read(P, 'robots.txt');
check(robots.includes(`Sitemap: ${SITE}/sitemap.xml`) && /Disallow: \/admin-portal/.test(robots) && /Allow: \//.test(robots), 'robots.txt: allows the site, blocks admin, points at the sitemap');

let headsOk = true;
for (const r of SEO_ROUTES.filter((x) => x.path !== '/')) {
  const f = join(P, r.path, 'index.html');
  if (!existsSync(f)) { headsOk = false; console.log(`  missing ${r.path}/index.html`); continue; }
  const html = readFileSync(f, 'utf8');
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const indexable = locs.includes(`${SITE}${r.path}`);
  const ok = title.includes('Tangy Sessions')
    && (!r.title || title.startsWith(r.title.replace(/&/g, '&amp;')))
    && metaContent(html, 'property', 'og:url') === `${SITE}${r.path}`
    && metaContent(html, 'property', 'og:image') === `${SITE}/og-image.jpg`
    && metaContent(html, 'name', 'twitter:card') === 'summary_large_image'
    && (indexable ? html.includes(`<link rel="canonical" href="${SITE}${r.path}" />`) && !/name="robots"/.test(html)
      : /<meta name="robots" content="noindex"/.test(html) && !html.includes('rel="canonical"'));
  if (!ok) { headsOk = false; console.log(`  wrong head for ${r.path}: "${title}"`); }
}
check(headsOk, `every listed page has its own pre-rendered head (${SEO_ROUTES.length - 1} pages)`);
const home = read(P, 'index.html');
check(metaContent(home, 'property', 'og:image') === `${SITE}/og-image.jpg` && /name="description"/.test(home) && !home.includes('rel="canonical"'),
  'index.html: description + absolute og:image, and no canonical (it is also the fallback for every other path)');
check(!/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(home), 'index.html still has no inline script');

const manifest = JSON.parse(read(P, 'manifest.webmanifest'));
check(manifest.name === 'Tangy Sessions' && manifest.start_url === '/' && manifest.display === 'standalone', 'manifest.webmanifest: name, start_url, standalone');
const icons = manifest.icons.filter((i) => i.type === 'image/png');
check(icons.some((i) => i.sizes === '192x192') && icons.some((i) => i.sizes === '512x512' && i.purpose === 'any') && icons.some((i) => i.purpose === 'maskable'), 'manifest: 192, 512 and maskable icons');
const pngSize = (p) => { const b = readFileSync(join(P, p)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };
check(icons.every((i) => pngSize(i.src) === i.sizes) && pngSize('apple-touch-icon.png') === '180x180', 'icon files have the sizes the manifest claims; apple-touch-icon is 180×180');
const og = readFileSync(join(P, 'og-image.jpg'));
let w = 0, h = 0;
for (let i = 2; i < og.length;) { const m = og[i + 1]; const len = og.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) { h = og.readUInt16BE(i + 5); w = og.readUInt16BE(i + 7); break; } i += 2 + len; }
check(w === 1200 && h === 630 && og.length < 300 * 1024, `og-image.jpg is 1200×630 and small (${w}×${h}, ${Math.round(og.length / 1024)} KB)`);
check(!read(P, 'favicon.svg').includes('#863bff'), 'favicon is the Tangy mark, not the Vite logo');

const chunks = readdirSync(join(P, '_app'));
check(chunks.some((f) => /^sentry-.*\.js$/.test(f)) && chunks.some((f) => /^rum-.*\.js$/.test(f)), 'Sentry and RUM are separate chunks (not in the main bundle)');
const entry = (home.match(/src="\/_app\/(index-[^"]+\.js)"/) || [])[1];
check(entry && !/ingest\.sentry|dataplane\.rum|AwsRum/.test(read(P, `_app/${entry}`)), 'the entry bundle contains neither Sentry nor RUM');

const videos = readdirSync('public/media/background-video').map((f) => statSync(join('public/media/background-video', f)).size);
check(Math.max(...videos) < 8 * 1024 * 1024 && videos.reduce((a, b) => a + b, 0) < 40 * 1024 * 1024, `Tangy TV videos are compressed (largest ${(Math.max(...videos) / 1048576).toFixed(1)} MB)`);

// --- Preview build: must not be indexed -----------------------------------------------
const prev = build({ ...base, TANGY_DEPLOY_ENV: 'preview' });
check(prev.ok && read(prev.out, 'robots.txt').trim() === 'User-agent: *\nDisallow: /'.trim(), 'preview build: robots.txt disallows everything');
check(prev.ok && /<meta name="robots" content="noindex"/.test(read(prev.out, 'index.html')) && /<meta name="robots" content="noindex"/.test(read(prev.out, 'about/index.html')), 'preview build: every page says noindex');
check(prev.ok && !read(prev.out, 'sitemap.xml').includes('<url>'), 'preview build: empty sitemap');
rmSync(prev.out, { recursive: true, force: true });

// --- In the browser -------------------------------------------------------------------
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chromePath)) {
  console.log(`SKIP  browser checks (no Chrome at ${chromePath}; set CHROME_PATH)`);
} else {
  const require = createRequire(new URL('../e2e/package.json', import.meta.url));
  const { chromium } = require('playwright-core');
  const PORT = 4179;
  const server = spawn('npx', ['vite', 'preview', '--outDir', P, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { env: { ...clean, TANGY_ENV_DIR: emptyEnvDir, ...base }, stdio: 'ignore' });
  const URL0 = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 60; i++) { try { await fetch(URL0); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const page = await browser.newPage();
    const outbound = { sentry: 0, cognito: 0, other: [] };
    // Playwright tries the most recently added route first: catch-all first.
    await page.route((u) => !u.href.startsWith(URL0) && !/fonts\.(googleapis|gstatic)\.com/.test(u.href), (r) => { outbound.other.push(r.request().url()); return r.abort(); });
    await page.route(/supabase\.co/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await page.route(/amazonaws\.com/, (r) => { if (/cognito-identity/.test(r.request().url())) outbound.cognito++; return r.fulfill({ status: 400, body: '{}' }); });
    await page.route(/sentry\.io/, (r) => { outbound.sentry++; return r.fulfill({ status: 200, body: '{}' }); });

    await page.goto(`${URL0}/about`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.title.startsWith('Our Story'), null, { timeout: 15000 }).catch(() => {});
    check((await page.title()).startsWith('Our Story & Manifesto · Tangy Sessions'), `/about: page title set in the app ("${await page.title()}")`);
    check(await page.evaluate(() => document.querySelector('link[rel="canonical"]')?.href) === `${SITE}/about`, '/about: canonical link points at the public site');

    await page.goto(`${URL0}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    check(await page.evaluate(() => document.title) === 'Tangy Sessions — Hyderabad', 'home page: default title');
    check(outbound.cognito > 0, 'CloudWatch RUM loads and asks Cognito for guest credentials (answered locally)');
    await page.evaluate(() => setTimeout(() => { throw new Error('tangy-seo-test: deliberate error'); }, 0));
    await page.waitForTimeout(2500);
    check(outbound.sentry > 0, 'an uncaught error is reported to Sentry (answered locally)');
    check(outbound.other.length === 0, `no other outside requests (${outbound.other.slice(0, 3).join(', ')})`);

    // What CloudFront does: run the real viewer-request function, then fetch.
    const cfHandler = vm.runInNewContext(`${readFileSync('deploy/aws/cloudfront-spa-routing.js', 'utf8')}; handler`, {});
    const viaCloudFront = async (path) => fetch(`${URL0}${cfHandler({ request: { uri: path } }).uri}`);
    check(cfHandler({ request: { uri: '/about' } }).uri === '/about/index.html' && cfHandler({ request: { uri: '/about/' } }).uri === '/about/index.html'
      && cfHandler({ request: { uri: '/_app/index-abc.js' } }).uri === '/_app/index-abc.js' && cfHandler({ request: { uri: '/' } }).uri === '/index.html',
    'CloudFront function: /about and /about/ → /about/index.html; files and / unchanged');
    const raw = await (await viaCloudFront('/private-sessions')).text();
    check(raw.includes('<title>Private sessions · Tangy Sessions</title>'), '/private-sessions via the CloudFront function serves its own head (what link previews read)');
    const fallback = await viaCloudFront('/diary/some-post-that-is-not-prerendered');
    check(fallback.status === 200 && (await fallback.text()).includes('<div id="root">'), 'a path with no pre-rendered head still gets the app');

    // A tab opened before a deployment asks for a chunk that no longer exists.
    const stale = await browser.newPage();
    await stale.route((u) => !u.href.startsWith(URL0) && !/fonts\.(googleapis|gstatic)\.com/.test(u.href), (r) => r.abort());
    await stale.route(/\/_app\/AboutPage-[^/]+\.js$/, (r) => r.fulfill({ status: 404, body: 'gone' }));
    let loads = 0;
    stale.on('load', () => { loads++; });
    await stale.goto(`${URL0}/about`, { waitUntil: 'load' });
    const shown = await stale.locator('[data-app-error]').waitFor({ timeout: 20000 }).then(() => true, () => false);
    const text = shown ? await stale.locator('[data-app-error]').innerText() : '';
    check(shown && /has been updated/i.test(text) && loads === 2, `missing chunk after a deployment: one automatic reload, then a "Reload" screen instead of a blank page (loads=${loads})`);
    await stale.close();
  } finally {
    await browser.close();
    server.kill();
  }
}

rmSync(P, { recursive: true, force: true });
rmSync(emptyEnvDir, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'ALL SEO / PWA / MONITORING CHECKS PASSED');
process.exit(failed ? 1 : 0);
