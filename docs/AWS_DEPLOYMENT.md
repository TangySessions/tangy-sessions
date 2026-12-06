# Deploying the Tangy Sessions website on AWS

The website is a static build (`npm run build` → `dist/`). The backend stays on
**Supabase** (database, auth, storage, Edge Functions); nothing about it changes
on AWS. This guide covers two ways to host the frontend:

- **A. AWS Amplify Hosting**: simplest. Connects to GitHub and builds every push.
- **B. Amazon S3 + CloudFront**: more control. You build and upload yourself (or from CI).

Pick one. Both use the same build and the same security headers.

> Nothing in this repository deploys by itself. Every step below is run by a
> person with access to the AWS account.

---

## 1. What the repository provides

| File | Used by | Purpose |
|---|---|---|
| `amplify.yml` | Amplify | Build spec: Node 22, `npm ci`, header check, `npm run build`, publish `dist/` |
| `customHttp.yml` | Amplify | Security headers + cache rules (generated) |
| `deploy/aws/amplify-custom-rules.json` | Amplify | Rewrite rule: unknown paths → `/index.html` |
| `deploy/aws/cloudfront-response-headers-policy.json` | CloudFront | Security headers policy (generated) |
| `deploy/aws/cloudfront-spa-routing.js` | CloudFront | Function: `/about` → `/about/index.html` |
| `deploy/security-headers.mjs` | all | **The one place to edit headers and cache rules** |
| `scripts/generate-host-config.mjs` | all | Regenerates the files marked "generated" |

After editing `deploy/security-headers.mjs`, run
`node scripts/generate-host-config.mjs` and commit the results. The Amplify
build runs it with `--check` and fails if a generated file is out of date.

### What a build contains

```
dist/
  index.html                 home page + fallback for every other path
  about/index.html, ...      48 public pages, each with its own <head> (title,
                             description, canonical, social preview tags)
  _app/                      hashed JS/CSS/video bundles (cache for a year)
  media/ assets/ textures/   images and video (cache for a week)
  icons/ favicon.svg apple-touch-icon.png manifest.webmanifest og-image.jpg
  sitemap.xml robots.txt
```

The pre-rendered pages exist for **link previews** (WhatsApp, Instagram, X,
LinkedIn, Slack never run JavaScript). The app itself is identical on every
path. The host must serve `/about` from `/about/index.html` and fall back to
`/index.html` for any path that has no file. If the first part doesn't happen,
nothing breaks: previews just show the home page's title.

---

## 2. Environment variables (build time)

Set these in Amplify (**App settings → Environment variables**, per branch) or in
your CI before `npm run build`. Values starting `VITE_` end up in the public
JavaScript; **never put a secret in one** (the build refuses Supabase secret keys).

| Variable | Production | Preview / staging | Notes |
|---|---|---|---|
| `VITE_SUPABASE_URL` | required | required | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | required | required | publishable (or legacy anon) key only |
| `VITE_SITE_URL` | **required** | the preview URL | e.g. `https://tangysessions.com`, no trailing slash |
| `TANGY_DEPLOY_ENV` | leave unset | `preview` | preview builds are `noindex` and `robots.txt` blocks everything |
| `VITE_TEMPORARY_LAUNCH` | unset (launch mode on) | as needed | `false` turns on booking and accounts (docs/LAUNCH.md) |
| `VITE_TEMP_SESSION_FORM_URL` | while launch mode is on | optional | Google Form for "Book now" |
| `VITE_SENTRY_DSN` | recommended | optional | section 5 |
| `VITE_AWS_RUM_APP_MONITOR_ID` | recommended | optional | section 6 |
| `VITE_AWS_RUM_REGION` | with RUM | | must equal `AWS_RUM_REGION` in `deploy/security-headers.mjs` (`ap-south-1`) |
| `VITE_AWS_RUM_IDENTITY_POOL_ID` | with RUM | | `ap-south-1:…` |
| `VITE_AWS_RUM_GUEST_ROLE_ARN` | only for the "basic" Cognito flow | | |
| `VITE_AWS_RUM_SESSION_SAMPLE_RATE` | optional | | `0`–`1`, default `1` |

Never set `VITE_DEMO_ADMIN_ENABLED`, `VITE_TEAM_REVIEW_*` or
`TANGY_ALLOW_*` on a production branch. The build compiles those features out of
production anyway (build-guards.js).

### Supabase settings that depend on the AWS domain

The Edge Functions only accept browser calls from listed origins. When the
domain is live, set these **Edge Function secrets** (`supabase secrets set …`):

- `SITE_URL=https://tangysessions.com` (links in emails)
- `ALLOWED_ORIGINS=https://tangysessions.com,https://www.tangysessions.com`
  (add a preview origin, e.g. `https://staging.<appid>.amplifyapp.com`, only if
  previews must call the functions)

In the Supabase dashboard, also add the domain under **Authentication → URL
Configuration** (Site URL and redirect URLs).

---

## 3. Option A: AWS Amplify Hosting

1. **Create the app.** Amplify console → *Create new app* → GitHub →
   `TangySessions/tangy-sessions`. Pick the production branch. Amplify detects
   `amplify.yml`; keep it.
2. **Environment variables** (section 2) for that branch.
3. **Rewrites.** *Hosting → Rewrites and redirects → Manage → Open text editor*,
   paste `deploy/aws/amplify-custom-rules.json`:
   `/<*>` → `/index.html`, type **404 (rewrite)**, shown as `404-200`. This sends
   paths with no file to the app, and leaves real files (including the
   pre-rendered `about/index.html`) alone.
4. **Headers.** Amplify reads `customHttp.yml` from the repository root at build
   time. If your Amplify app shows a *Custom headers* editor with different
   content, replace it with the file's contents.
5. **Domain.** *Hosting → Custom domains → Add domain*. Amplify issues the
   certificate. Point DNS (Route 53 or your registrar) as it instructs. Add
   `www` and redirect it to the apex (or the other way round), and use that one
   address for `VITE_SITE_URL`, `SITE_URL` and `ALLOWED_ORIGINS`.
6. **Previews (optional).** For a staging branch, set `TANGY_DEPLOY_ENV=preview`
   and its own `VITE_SITE_URL`. Turn on password protection
   (*Access control*) if it shouldn't be public.

Check after the first deploy (section 7). In particular, confirm that `/about` returns its
own title:

```bash
curl -s https://<domain>/about | grep -o '<title>[^<]*'
# <title>Our Story &amp; Manifesto · Tangy Sessions
```

If it shows the home title, Amplify isn't serving folder index files for that
app. Add `200` rewrites above the catch-all (e.g. `/about` → `/about/index.html`)
for the pages whose previews matter most, or use option B.

---

## 4. Option B: Amazon S3 + CloudFront

One-time setup (console or IaC):

1. **S3 bucket**, e.g. `tangy-sessions-site-prod`, region `ap-south-1`.
   *Block all public access*: **on**. No static website hosting. CloudFront
   reads it through Origin Access Control.
2. **Certificate.** ACM in **us-east-1** (CloudFront requires it) for
   `tangysessions.com` and `www.tangysessions.com`, DNS-validated.
3. **CloudFront function.** *CloudFront → Functions → Create*, runtime
   `cloudfront-js-2.0`, paste `deploy/aws/cloudfront-spa-routing.js`, publish.
4. **Response headers policy.**
   ```bash
   aws cloudfront create-response-headers-policy \
     --response-headers-policy-config file://deploy/aws/cloudfront-response-headers-policy.json
   ```
   After a header change, use `update-response-headers-policy` with the
   policy's id and ETag.
5. **Distribution.**
   - Origin: the bucket, with **Origin Access Control** (let CloudFront update the bucket policy).
   - Default behaviour: *Redirect HTTP to HTTPS*; GET/HEAD; compression on;
     cache policy **CachingOptimized**; the response headers policy from step 4;
     viewer request → the function from step 3.
   - Default root object: `index.html`.
   - **Custom error responses:** 403 → `/index.html`, response code **200**,
     error caching TTL **0**; the same for 404. (A private S3 bucket answers
     403 for a missing key.)
   - Alternate domain names + the ACM certificate. HTTP/2 and HTTP/3 on.
6. **DNS.** Route 53 alias A/AAAA records (or CNAME at your registrar) to the distribution.

### Each deployment

```bash
# 1. Build with the production variables from section 2 in the environment
#    (never from a committed file).
npm ci
node scripts/generate-host-config.mjs --check
npm run build

BUCKET=s3://tangy-sessions-site-prod
DIST_ID=<distribution id>

# 2. Hashed bundles first, cached for a year. No --delete: a visitor with the
#    previous version open may still request old chunks. Clear _app/ files
#    older than a few weeks from time to time.
aws s3 sync dist/_app "$BUCKET/_app" --cache-control "public, max-age=31536000, immutable"

# 3. Media and images (names don't change with content): one week.
for d in media assets textures; do
  aws s3 sync "dist/$d" "$BUCKET/$d" --delete --cache-control "public, max-age=604800"
done
aws s3 sync dist/icons "$BUCKET/icons" --delete --cache-control "public, max-age=86400"

# 4. Everything else (HTML for every page, sitemap, robots, images at the root):
#    always revalidate, so the new version shows on the next page load.
aws s3 sync dist "$BUCKET" --delete \
  --exclude "_app/*" --exclude "media/*" --exclude "assets/*" --exclude "textures/*" --exclude "icons/*" \
  --cache-control "public, max-age=0, must-revalidate"

# 5. The manifest needs its content type (the CLI doesn't know .webmanifest).
aws s3 cp dist/manifest.webmanifest "$BUCKET/manifest.webmanifest" \
  --content-type "application/manifest+json" --cache-control "public, max-age=0, must-revalidate"

# 6. Drop cached copies of the HTML.
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*"
```

If a visitor still has an old version open and asks for a chunk that's gone,
the app reloads once by itself and then shows "Tangy Sessions has been
updated → Reload" instead of a blank page (`src/monitoring/chunkReload.js`).

---

## 5. Error monitoring: Sentry

1. Create a Sentry project (platform **React**). Copy the DSN from *Project
   Settings → Client Keys*. A DSN can only send events, so it's safe in the bundle.
2. Set `VITE_SENTRY_DSN` (and rebuild). The build's `release` is the commit
   (`AWS_COMMIT_ID` on Amplify, `CODEBUILD_RESOLVED_SOURCE_VERSION` on
   CodeBuild, `git rev-parse` locally). The environment is the build target.
3. Recommended in Sentry: an alert rule for new issues, and *Data Scrubbing* left on.

What's sent: uncaught errors and errors the app's error screen shows, with the
page path. Query strings, cookies, IP address and user details are stripped
(`src/monitoring/sentry.js`). No performance tracing (it would add headers that
Supabase's CORS rules reject), no session replay.

Source maps are not uploaded, so stack traces show minified names. To add them
later, enable `build.sourcemap`, upload with `sentry-cli` in the build, and
delete the `.map` files before publishing.

## 6. Analytics: Amazon CloudWatch RUM

1. CloudWatch console → **Application Signals → RUM → Add app monitor**,
   region **ap-south-1** (Mumbai, closest to Hyderabad).
   - Application domain: `tangysessions.com` (and `www.` if used).
   - Data: *Performance telemetry* and *JavaScript errors*. Leave HTTP
     telemetry and cookies **off** (the code doesn't send them either).
   - Authorization: *Create a new Cognito identity pool* (guest access).
2. From *View JavaScript*, copy the app monitor ID, identity pool ID and region
   into the `VITE_AWS_RUM_*` variables. Set `VITE_AWS_RUM_GUEST_ROLE_ARN` only
   if the snippet contains a `guestRoleArn`.
3. Rebuild. Page views (each route change), load times and Core Web Vitals
   appear in the RUM dashboard within a few minutes.

To use another region, change `AWS_RUM_REGION` in `deploy/security-headers.mjs`,
regenerate (`node scripts/generate-host-config.mjs`) and set
`VITE_AWS_RUM_REGION` to match. Otherwise the CSP blocks RUM.

Cost: RUM bills per event recorded. Use `VITE_AWS_RUM_SESSION_SAMPLE_RATE`
(e.g. `0.5`) to record a share of visits if volume grows.

### Privacy

Sentry and CloudWatch RUM process visitors' technical data (pages visited,
browser, errors). The privacy notice (`src/content/legal.js`, still a draft)
says the site uses no advertising cookies, which stays true (both run
cookie-free). It should also name error monitoring and performance analytics
before the notice is finalised. That's a wording decision for the team and its
advisers.

---

## 7. After every production deployment

```bash
D=https://tangysessions.com
curl -sI $D/ | grep -iE 'content-security-policy|strict-transport|x-frame|cache-control'
curl -sI $D/_app/$(curl -s $D/ | grep -oE 'index-[^"]+\.js' | head -1) | grep -i cache-control   # max-age=31536000, immutable
curl -s $D/robots.txt                       # Allow: / … Sitemap: https://tangysessions.com/sitemap.xml
curl -s $D/sitemap.xml | grep -c '<url>'    # 43 while launch mode is on
curl -s $D/about | grep -o '<title>[^<]*'   # the page's own title
curl -s -o /dev/null -w '%{http_code}\n' $D/diary/anything   # 200 (the app's not-found page)
```

- Paste a few URLs into the **Facebook Sharing Debugger** and the **LinkedIn
  Post Inspector** (both re-fetch and show the preview), or send one in WhatsApp.
- Add the domain to **Google Search Console** and submit `sitemap.xml`.
- Sentry: trigger nothing on purpose in production. Check that the first real
  sessions appear with the right `environment` and `release`.
- CloudWatch RUM: page views appear for the visits you just made.

## 8. Local checks before deploying

```bash
node scripts/test-security-headers.mjs   # headers identical on every host, CSP rules
node scripts/test-build-guards.mjs       # no demo/review/dev tools in production builds
node scripts/test-seo-build.mjs          # sitemap, robots, page heads, PWA, monitoring, CloudFront routing
```

`test-seo-build.mjs` builds with dummy settings and loads the result in headless
Chrome. Every request to Sentry, AWS and Supabase is answered by the test
itself, so nothing leaves the machine.

## 9. Known limits

- Pages loaded from the database (artist profiles, diary posts, albums, videos,
  past sessions, programmes) are not pre-rendered: their link previews show
  the site default. Google still sees their own titles (it runs JavaScript).
  Pre-rendering them needs a build step that reads Supabase.
- Tangy TV imports its videos from `public/media/background-video/`, so the
  build contains them twice (`media/` and `_app/`). Visitors only download the
  `_app/` copy; the duplicate costs only storage (~31 MB). Moving the folder out
  of `public/` fixes it, but needs the two mock-data references updated.
- No service worker: the site can be added to a home screen, but doesn't work
  offline. That's deliberate, since cached pages and a payment flow don't mix well.
- `vercel.json` and `public/staticwebapp.config.json` (Vercel, Azure) are still
  generated so older deployments keep the same headers. Delete them once AWS is
  the only host (and drop them from `scripts/generate-host-config.mjs` and
  `scripts/test-security-headers.mjs`).
