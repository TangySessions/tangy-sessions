# 10 — Infrastructure and Deployment

Tangy World is a static SPA in front of a managed Supabase backend. **Today** the frontend is hosted on Vercel, built automatically from GitHub `komalrubyjane/tangy-world`: `main` goes to production and other branches to previews. Production still serves commit `e491d04`, because the 2026-10-04 deploy of `main` HEAD `cbd1151` failed. **The proposal** is to move hosting to AWS (Amplify, or S3 + CloudFront) within days, and this branch already holds the configuration for it. **Legacy**: an Azure Static Web Apps config remains in `public/`. There is **no CI** anywhere. Database migrations, Edge Function deploys, secrets and cron jobs are all **manual** operator steps. This document separates current, proposed and legacy setups, and covers the build, environments, environment variables, Edge Function operations, monitoring, backup and recovery, and DNS.

Last verified: 2026-12-10 against branch `feature/performance-seo-analytics`

## Contents

1. [Status at a glance](#1-status-at-a-glance)
2. [Current infrastructure](#2-current-infrastructure)
3. [Proposed AWS infrastructure](#3-proposed-aws-infrastructure)
4. [Legacy](#4-legacy)
5. [Deployment pipeline (CI/CD)](#5-deployment-pipeline-cicd)
6. [Environment architecture](#6-environment-architecture)
7. [Build process](#7-build-process)
8. [Security headers and caching](#8-security-headers-and-caching)
9. [Environment variable inventory](#9-environment-variable-inventory)
10. [Database migrations](#10-database-migrations)
11. [Edge Functions: deployment, secrets and cron](#11-edge-functions-deployment-secrets-and-cron)
12. [Monitoring and logging](#12-monitoring-and-logging)
13. [Backup and recovery](#13-backup-and-recovery)
14. [DNS and domains](#14-dns-and-domains)
15. [Gaps and recommendations](#15-gaps-and-recommendations)

---

## 1. Status at a glance

| Component | Current | Proposed | Legacy |
|---|---|---|---|
| Frontend hosting | Vercel (GitHub integration, `komalrubyjane/tangy-world`) | AWS Amplify (option A) or S3 + CloudFront (option B) | Azure Static Web Apps (`public/staticwebapp.config.json`) |
| Live frontend commit | `e491d04` (last successful production deploy, 2026-10-04). `cbd1151` (`main` HEAD) **failed**. | This branch, after merge | — |
| Public domain | May still serve `tangy-two.vercel.app`, the old prototype from `komalrubyjane/tangy` (per `docs/RECOVERY.md`, `PRODUCTION_STATUS.md`). **Unverified.** | `tangysessions.com` | — |
| Security headers | None live (the `main` `vercel.json` has only the SPA rewrite) | 6 headers from `deploy/security-headers.mjs` on every host | Azure `globalHeaders` (still generated) |
| CI | None (0 GitHub Actions workflows in either repo) | Amplify builds on push (option A) | — |
| Database | Supabase Postgres 17.6 at migration **0049** (0046–0049 applied by hand on 2026-12-10, user report) | unchanged | — |
| Edge Functions | 7 written; **none deployed** (404 on 2026-11-11) | Deploy per `docs/OPERATIONS.md` §3a | — |
| Secrets (Razorpay, Resend, cron) | **Not set** | Set with `supabase secrets set` | — |
| Monitoring | None live | Sentry + CloudWatch RUM (code ready on this branch) | — |

## 2. Current infrastructure

```mermaid
flowchart LR
  U["Visitors, partners, staff"] -->|"HTTPS"| VCDN["Vercel CDN<br/>tangy-world.vercel.app"]
  VCDN --> SPA["Static SPA build of e491d04<br/>vercel.json on main: rewrite only, no security headers"]
  U -.->|"public domain, unverified"| PROTO["tangy-two.vercel.app<br/>old prototype komalrubyjane/tangy"]
  U -->|"supabase-js REST, Auth, Storage, Realtime"| SB[("Supabase production<br/>Postgres 17.6 at 0049")]
  SB --> CRON["pg_cron every 5 min<br/>run_platform_jobs, log_expired_access"]
  U -.->|"functions.invoke"| EF["Edge Functions x7<br/>NOT DEPLOYED (404)"]
  EF -.-> RZP["Razorpay"]
  EF -.-> RES["Resend"]
  GH["GitHub komalrubyjane/tangy-world"] -->|"Vercel GitHub integration"| VCDN
```

| Fact | Evidence |
|---|---|
| Vercel has recorded 75 production and 25 preview deployments, created by `vercel[bot]` | GitHub deployments API on `komalrubyjane/tangy-world` |
| The latest preview on origin is from 2026-10-15 (`ba1b0ea`). This branch is not on origin, so it has no Vercel preview. | `git branch -a`, deployments API |
| Likely cause of the `cbd1151` failure (hypothesis, not confirmed from Vercel logs): commit `627a692` added `assertBackendConfigured`, which fails the build when `VITE_SUPABASE_URL` / key are unset, and `PRODUCTION_STATUS.md` still lists setting them in Vercel as a to-do | `build-guards.js`, `PRODUCTION_STATUS.md` |
| `main` lacks `build-guards.js` hardening headers, `seo-plugin.js`, `src/monitoring/`, `src/config/launch.js`, `amplify.yml`, `customHttp.yml` and `deploy/` | `git ls-tree main` |

## 3. Proposed AWS infrastructure

Runbook: `docs/AWS_DEPLOYMENT.md` ("Nothing in this repository deploys by itself.")

```mermaid
flowchart LR
  U["Browsers"] -->|"HTTPS tangysessions.com"| DNS["Route 53 or registrar DNS"]
  DNS --> CH{"Option A or B"}
  CH -->|"A"| AMP["AWS Amplify Hosting<br/>amplify.yml build<br/>customHttp.yml headers and cache<br/>rewrite to /index.html 404-200"]
  CH -->|"B"| CF["CloudFront distribution<br/>ACM cert in us-east-1<br/>response headers policy<br/>CloudFront Function spa routing"]
  CF -->|"Origin Access Control"| S3[("S3 tangy-sessions-site-prod<br/>ap-south-1, private")]
  AMP --> DIST["dist: index.html, route heads,<br/>_app immutable 1y, media 1w, sitemap, robots"]
  S3 --> DIST
  U -->|"REST, Auth, Realtime"| SB[("Supabase, unchanged")]
  U -->|"Edge Function calls, CORS ALLOWED_ORIGINS"| EF["Supabase Edge Functions"]
  U -.-> SEN["Sentry ingest"]
  U -.-> RUM["CloudWatch RUM + Cognito guest pool<br/>ap-south-1"]
```

| File | Option | Content |
|---|---|---|
| `amplify.yml` | A | preBuild: `nvm install 22`, `npm ci --cache .npm --prefer-offline`. build: `node scripts/generate-host-config.mjs --check`, `npm run build`. Artifacts: `dist/**/*`. Cache: `.npm/`. Env vars are set per branch in the Amplify console. |
| `customHttp.yml` | A | Generated. `**` → 6 security headers. Cache-Control: `_app/**` 1 year immutable; `media/**`, `assets/**`, `textures/**` 604800 s; `icons/**` 86400 s. |
| `deploy/aws/amplify-custom-rules.json` | A | Pasted into the console: `/<*>` → `/index.html` (404-200) |
| `deploy/aws/cloudfront-spa-routing.js` | B | CloudFront Function (`cloudfront-js-2.0`, viewer-request). `/about` and `/about/` → `/about/index.html` (the pre-rendered head); paths with a dot pass through. |
| `deploy/aws/cloudfront-response-headers-policy.json` | B | Generated policy `tangy-sessions-security-headers`: CSP, frame options, nosniff, referrer policy, HSTS (63072000 s, includeSubdomains, preload **false**), Permissions-Policy as a custom header |
| `docs/AWS_DEPLOYMENT.md` | A and B | Option B: private S3 bucket `tangy-sessions-site-prod` (ap-south-1) with OAC, ACM certificate in us-east-1, CachingOptimized, 403/404 → `/index.html` 200 (TTL 0), Route 53 alias, a per-deploy `aws s3 sync` + `/*` invalidation script, and post-deploy curl checks |

Option B deploy order: sync `_app/` without `--delete`, so old hashed chunks stay available to open tabs. The Tangy TV videos ship twice (`media/` and `_app/`), about 31 MB of duplicate storage (`docs/AWS_DEPLOYMENT.md` §9).

## 4. Legacy

| Item | Status | Action |
|---|---|---|
| `public/staticwebapp.config.json` (Azure SWA: navigation fallback, `globalHeaders`, `.webmanifest` MIME type) | Unused. Still regenerated "so older deployments keep the same headers", and copied into `dist/`. | Delete with `vercel.json` once AWS is the only host (`docs/AWS_DEPLOYMENT.md` §9) |
| `tangy-two.vercel.app` / repo `komalrubyjane/tangy` | Old prototype. `docs/RECOVERY.md` records an incident where UPI payments were taken with no bookings recorded. | Retire once the domain points at Tangy World |
| Root `tangy-world.html` | Legacy static file | Not routed |

## 5. Deployment pipeline (CI/CD)

```mermaid
flowchart TD
  DEV["Developer laptop<br/>tests run by hand"] -->|"git push"| GH["GitHub komalrubyjane/tangy-world"]
  DEV -->|"git push mirror"| ORG["GitHub TangySessions/tangy-sessions<br/>PR 1, no deploy, no Actions"]
  GH -->|"Vercel GitHub integration, no GitHub Actions"| VB["Vercel build: install + vite build<br/>build guards, VITE secret guard"]
  VB -->|"branch is not main"| PREV["Preview deployment<br/>VERCEL_ENV preview, noindex"]
  VB -->|"main"| PROD["Production deployment<br/>last success e491d04, cbd1151 failed"]
  ORG -.->|"proposed"| AMPB["Amplify build per amplify.yml<br/>Node 22, npm ci, generate-host-config check, npm run build"]
  AMPB -.-> AWSP["AWS production or preview branch"]
  DEV -->|"manual"| SQL["Supabase SQL editor"]
  SQL --> PF["00NN preflight.sql must print SAFE TO APPLY"]
  PF --> MIG["apply migration 00NN"]
  MIG --> PC["00NN postcheck.sql must print APPLIED CORRECTLY"]
  PC --> FP["schema_fingerprint.readonly.sql to CSV<br/>compare-schema-fingerprint.mjs"]
  DEV -->|"manual CLI"| FN["supabase functions deploy<br/>supabase secrets set"]
  DEV -->|"manual dashboard"| CRN["Supabase Cron job tangy-email-drain"]
```

| Stage | What happens | Automated? |
|---|---|---|
| Tests | 35 SQL suites, 12 Node scripts, 21 E2E suites, lint: all run by hand on a laptop | **No** |
| Frontend build + deploy (current) | Vercel builds with its default install/build (`vercel.json` sets no build command). The `generate-host-config --check` step does **not** run on Vercel. | Yes (Vercel) |
| Frontend build + deploy (proposed A) | Amplify runs `amplify.yml` on every push to the connected branch | Yes (Amplify) |
| Frontend build + deploy (proposed B) | `npm run build` → `aws s3 sync` with per-prefix Cache-Control → CloudFront invalidation | Manual script |
| DB migrations | Preflight → apply → postcheck in the SQL editor, one file per query, in order | **No** |
| Edge Functions | `supabase functions deploy <name>` from the repo root | **No** |
| Secrets, cron, Auth URLs, Razorpay webhook URL, Resend domain | Dashboard / CLI | **No** |

Frontend rollback: Vercel instant rollback or redeploy of a previous deployment (implicit, not documented). On AWS: redeploy the previous commit; old `_app/` chunks remain.

## 6. Environment architecture

```mermaid
flowchart TB
  subgraph LOCAL["Local development"]
    VD["vite dev on 5173<br/>.env.development.local, loopback URL<br/>dev role switcher, devMockSession"]
    LS[("Local Supabase stack in Docker<br/>Postgres, Auth, PostgREST, Storage, Realtime, Mailpit")]
    LF["supabase functions serve<br/>EMAIL_PROVIDER mailpit"]
    PG16[("Throwaway PG16 + supabase_shim.sql<br/>test-db-local.sh")]
    VD --> LS
    VD --> LF
    LF --> LS
  end
  subgraph REVIEW["Review, disposable"]
    RV["Vercel preview or review build<br/>VITE_TEAM_REVIEW_MODE + password<br/>TANGY_DEPLOY_ENV preview"]
    RSB[("Hosted review Supabase project<br/>seeded by DEMO_TARGET review demo-data.sh")]
    RV --> RSB
  end
  subgraph PRODENV["Production"]
    PV["Vercel production from main<br/>later AWS Amplify or CloudFront"]
    PSB[("Supabase production project<br/>migrations by hand, 0001 to 0049")]
    PV --> PSB
  end
  BUILD["vite build, mode production<br/>.env.local or host env vars"] -.-> PV
```

| Environment | Frontend | Backend | Config source | Notes |
|---|---|---|---|---|
| Local | `vite` on :5173 | Local Supabase stack (Docker), created in a scratch folder with `npx supabase init && npx supabase start`. There is **no `supabase/config.toml`** in the repo. | `.env.development.local` (loopback URL) overrides `.env.local` | Dev role switcher (`__TANGY_DEV_TOOLS__`); `/__dev/mock-session` uses `SUPABASE_SERVICE_ROLE_KEY` from the dev server's env only |
| Test-only DB | — | Throwaway PG16 + `tests/local/supabase_shim.sql` (`scripts/test-db-local.sh`), or scratch DB `tangy_fresh` (`scripts/test-fresh-db.sh`) | `PG_BIN`, `UP_TO` | Run DB suites with `PGTZ=Asia/Kolkata` (see §15) |
| Review | Vercel preview / review build (`TANGY_DEPLOY_ENV=preview`, `noindex`, robots `Disallow: /`) | Disposable hosted review project | `.env.review.local` (server-side only) for `DEMO_TARGET=review scripts/demo-data.sh seed`, which refuses non-review URLs | Review login is compiled out of production unless `TANGY_ALLOW_REVIEW_BUILD=1` |
| Production | Vercel production (`main`) | Supabase production project (Postgres 17.6) | Host env vars (Vercel / Amplify console) | Launch mode on unless `VITE_TEMPORARY_LAUNCH=false` |

`deployTarget()` in `build-guards.js` decides the target: `TANGY_DEPLOY_ENV` wins (unknown values → `production`); otherwise `VERCEL_ENV` `preview`/`development`; otherwise `production` (the safe default for unknown hosts).

## 7. Build process

```mermaid
flowchart LR
  ENV["loadEnv: host env + .env files"] --> GUARD["build-guards.js<br/>deployTarget, assertBackendConfigured,<br/>reviewMode, demoAdmin"]
  ENV --> LEAK["vite.config.js<br/>assertNoSecretInBrowserEnv"]
  GUARD --> VITE["vite build (Rolldown)<br/>react, tailwindcss plugins"]
  LEAK --> VITE
  VITE --> DEF["define: __TANGY_DEV_TOOLS__ false,<br/>__TANGY_REVIEW_MODE__, __TANGY_DEPLOY_TARGET__, __TANGY_RELEASE__"]
  VITE --> SEO["seo-plugin.js<br/>transformIndexHtml + closeBundle"]
  SEO --> OUT["dist: index.html, route heads,<br/>sitemap.xml, robots.txt, _app chunks"]
  HDR["deploy/security-headers.mjs"] --> GEN["scripts/generate-host-config.mjs"]
  GEN --> HOSTS["vercel.json, customHttp.yml,<br/>cloudfront policy, staticwebapp.config.json"]
```

| Step | Behaviour | File |
|---|---|---|
| Env loading | `loadEnv(mode, envDir, '')`, with `envDir = TANGY_ENV_DIR` or the working directory | `vite.config.js` |
| Secret leak guard | Fails dev **and** build if any `VITE_*` value starts with `sb_secret_`, is a JWT with `role: service_role`, or equals `SUPABASE_SERVICE_ROLE_KEY` | `vite.config.js` `assertNoSecretInBrowserEnv` |
| Backend guard | Fails the build if the Supabase URL/key is missing or invalid, is non-local `http:`, or a production build points at localhost. `TANGY_ALLOW_UNCONFIGURED_BUILD=1` is refused for production. | `build-guards.js` `assertBackendConfigured` |
| Review / demo guards | Review mode compiled out of production unless `TANGY_ALLOW_REVIEW_BUILD=1`; demo admin forced to `'false'` unless `TANGY_ALLOW_DEMO_BUILD=1` on a non-production target | `build-guards.js` |
| Static env names | `src/config/launch.js` and `src/monitoring/config.js` read each `import.meta.env.VITE_X` by full name, so Vite never inlines every `VITE_*` variable (which would include `VITE_TEAM_REVIEW_PASSWORD`). Checked by `scripts/test-build-guards.mjs`. | — |
| Release id | First set of: `VITE_APP_RELEASE`, `AWS_COMMIT_ID`, `CODEBUILD_RESOLVED_SOURCE_VERSION`, `git rev-parse --short=12 HEAD`, `unknown` | `vite.config.js` |
| Output layout | `build.assetsDir: '_app'`; no `manualChunks`, no source maps; ~197 JS chunks | `vite.config.js` |
| SEO | Absolute OG image from `VITE_SITE_URL`; `noindex` on non-production builds; `dist/<route>/index.html` for each `src/config/seoRoutes.js` entry (49 heads in the last local build); `sitemap.xml` (production only); `robots.txt` (`Disallow: /` outside production). A production build without a valid https `VITE_SITE_URL` warns and falls back to `https://tangysessions.com`. | `seo-plugin.js` |
| Host config | `node scripts/generate-host-config.mjs` writes the 4 host files; `--check` exits 1 if any is stale and refuses a CSP over 1783 characters (CloudFront's limit) | `scripts/generate-host-config.mjs` |

## 8. Security headers and caching

The single source is `deploy/security-headers.mjs`. Headers: `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera self, payment self + Razorpay, everything else off), and `Strict-Transport-Security: max-age=63072000; includeSubDomains`. `scripts/test-security-headers.mjs` (~32 checks) verifies that all host files agree. The full CSP and its rationale are in [Security architecture](07-authentication-and-security.md).

| Path | Cache-Control (AWS hosts) |
|---|---|
| `_app/**` | 1 year, immutable (hashed) |
| `media/**`, `assets/**`, `textures/**` | 604800 s (1 week) |
| `icons/**` | 86400 s |
| everything else (HTML, sitemap, robots) | `public, max-age=0, must-revalidate` |

`vercel.json` carries the headers but no Cache-Control rules (Vercel defaults apply). **None of these headers is live**: production is built from `main`, whose `vercel.json` has only the rewrite.

Edge Function CORS (`supabase/functions/_shared/cors.ts`): the allow-list comes from `ALLOWED_ORIGINS`, falling back to `SITE_URL`. A matching origin is echoed (never `*`); with neither set, only loopback origins are allowed. `Vary: Origin`, methods `POST, OPTIONS`.

## 9. Environment variable inventory

Names only. Values are never committed. `.env.local` and `.env.*.local` are gitignored; `.env.example` (19 names) is committed.

### 9.1 Browser / build-time (`VITE_*`): compiled into the public bundle

| Name | Purpose | Read in |
|---|---|---|
| `VITE_SUPABASE_URL` | Supabase API origin (required) | `src/lib/supabaseClient.js`, `src/lib/storage.js`, `build-guards.js` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key (preferred) | `src/lib/supabaseClient.js`, `build-guards.js` |
| `VITE_SUPABASE_ANON_KEY` | Legacy anon key (fallback) | same |
| `VITE_SITE_URL` | Canonical origin for OG tags, canonical links, sitemap | `src/config/site.js`, `seo-plugin.js` |
| `VITE_TEMPORARY_LAUNCH` | Launch mode; on unless `'false'` | `src/config/launch.js`, `seo-plugin.js` |
| `VITE_TEMP_SESSION_FORM_URL` | Google Form for launch-mode registration | `src/config/launch.js` |
| `VITE_DEMO_ADMIN_ENABLED` | Demo admin (forced `'false'` in builds) | `src/config/demoAdmin.js`, `vite.config.js` |
| `VITE_TEAM_REVIEW_MODE` | Review-build demo login | `build-guards.js` |
| `VITE_TEAM_REVIEW_PASSWORD` | Shared review password; **public once built** (review builds only) | `src/config/teamReview.js` |
| `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT` | Sentry | `src/monitoring/config.js` |
| `VITE_AWS_RUM_APP_MONITOR_ID`, `VITE_AWS_RUM_REGION`, `VITE_AWS_RUM_IDENTITY_POOL_ID`, `VITE_AWS_RUM_GUEST_ROLE_ARN`, `VITE_AWS_RUM_SESSION_SAMPLE_RATE` | CloudWatch RUM (region must be `ap-south-1`) | `src/monitoring/config.js` |
| `VITE_MONITORING_IN_DEV` | Enable monitoring on the dev server | `src/monitoring/config.js` |
| `VITE_APP_RELEASE` | Release id override | `vite.config.js` |
| `VITE_RAZORPAY_KEY_ID` | **Unused** (the key id comes from `razorpay-create-order`) | — |

### 9.2 Build / host control (never shipped)

| Name | Purpose |
|---|---|
| `TANGY_DEPLOY_ENV` | `production` / `preview` / `development` target override |
| `TANGY_ALLOW_UNCONFIGURED_BUILD`, `TANGY_ALLOW_REVIEW_BUILD`, `TANGY_ALLOW_DEMO_BUILD` | Explicit escape hatches for the build guards |
| `TANGY_DEV_TOOLS` | `off` hides the dev role switcher (used by E2E) |
| `TANGY_ENV_DIR` | Directory for `.env` files (tests use an empty folder) |
| `VERCEL_ENV` | Set by Vercel |
| `AWS_COMMIT_ID`, `CODEBUILD_RESOLVED_SOURCE_VERSION` | Set by Amplify / CodeBuild; used for the release id |
| `SUPABASE_SERVICE_ROLE_KEY` | Vite **dev server** only (`/__dev/mock-session`); refused if found in a `VITE_*` variable |

### 9.3 Edge Function secrets

| Name | Set by | Used by |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Injected by Supabase | All functions (service role in 6; `admin-invite-user` uses only the caller's JWT) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Operator | `razorpay-create-order`, `razorpay-verify-payment` |
| `RAZORPAY_WEBHOOK_SECRET` | Operator | `razorpay-webhook` |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`, `RESEND_FROM_EMAIL` (legacy), `EMAIL_REPLY_TO`, `MAILPIT_URL` (local) | Operator | `_shared/email.ts` |
| `SITE_URL` | Operator | `_shared/cors.ts`; links in `admin-invite-user`, `send-approval-email`, `send-notification-emails` |
| `ALLOWED_ORIGINS` | Operator | `_shared/cors.ts` |
| `CRON_SECRET` | Operator | `send-notification-emails` |

### 9.4 Test and script variables

`ANON_KEY`, `SERVICE_ROLE_KEY` (from `npx supabase status -o env`), `DB_CONTAINER`, `CHROME_PATH`, `E2E_BASE`, `RAZORPAY_WEBHOOK_SECRET_LOCAL`, `DEV_MOCK_BASE`, `DEV_LOCAL_BASE`, `PG_BIN`, `UP_TO`, `DEMO_TARGET`, `PGTZ`. `.env.review.local` holds `SUPABASE_URL`, `SUPABASE_DB_URL`, `SUPABASE_SECRET_KEY` and `TEAM_REVIEW_PASSWORD` for review seeding (server-side only).

## 10. Database migrations

| Aspect | Detail |
|---|---|
| Files | `supabase/migrations/0001`–`0049` (49 files); `main` has 36 |
| Production | Postgres 17.6. Recorded at 0045 on 2026-10-06 (0037–0045 applied by hand). **0046–0049 applied by hand on 2026-12-10** with preflight/postcheck (user report), so production is at **0049**. 0004 (seed) was never applied. |
| Method | Supabase **SQL editor**, one file per query, in order. No `supabase db push` and no migration-history table. |
| Safety process | `supabase/preflight/00NN_*_preflight.sql` (read-only, must print `SAFE TO APPLY`) → apply → `00NN_*_postcheck.sql` (must print `APPLIED CORRECTLY`) |
| Rollbacks | `supabase/rollbacks/*.down.sql` (0017–0049), run by hand in reverse order. 0019 is a no-op by design (enum values can't be dropped). Several rollbacks drop data (e.g. 0020, 0023, 0024); export first. |
| Rehearsal for 0046–0049 | preflight → apply → postcheck → full rollback → re-apply → 35/35 DB suites pass with `PGTZ=Asia/Kolkata` (`supabase/README.md`) |
| Uncommitted | The 12 preflight/postcheck/rollback files for 0046–0049 are untracked in git as of this writing |
| Empty-DB bootstrap | `supabase/production-bootstrap/`: seedless copies (0017 and 0028 have seed rows stripped), `SHA256SUMS`, `checks/production_inventory.readonly.sql`; validated by `scripts/test-production-bootstrap.sh` |
| Schema proof | `supabase/ops/schema_fingerprint.readonly.sql` (production → CSV) vs `scripts/schema-fingerprint.sh` (expected) via `scripts/compare-schema-fingerprint.mjs` → `SCHEMA MATCHES` or a diff |

See [Database](05-database-architecture.md) for schema content.

## 11. Edge Functions: deployment, secrets and cron

| Function | Called by | Deploy flag | Required secrets |
|---|---|---|---|
| `razorpay-create-order` | Browser (JWT) | default (gateway JWT on) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, CORS vars |
| `razorpay-verify-payment` | Browser (JWT) | default | `RAZORPAY_KEY_SECRET` |
| `razorpay-webhook` | Razorpay | `--no-verify-jwt` | `RAZORPAY_WEBHOOK_SECRET` |
| `send-ticket-email` | Browser / admin (JWT) | default | email vars |
| `send-approval-email` | Admin browser (JWT) | default | email vars, `SITE_URL` |
| `send-notification-emails` | Cron (`x-cron-secret`) | `--no-verify-jwt` | `CRON_SECRET`, email vars, `SITE_URL` |
| `admin-invite-user` | Admin browser (JWT) | default | `SITE_URL` (503 if missing), email vars |

Operator procedure (`docs/OPERATIONS.md` §3a, `docs/RECOVERY.md`):

1. Prove the production schema matches with the fingerprint.
2. Deploy from the repo root: `supabase functions deploy <name>` (with `--no-verify-jwt` for the two listed). **Never deploy functions from `main`**: its old create-order and webhook logic conflict with migrations 0037/0038.
3. `supabase secrets set ...` (names in §9.3), starting with Razorpay **test** keys.
4. Register the webhook URL `/functions/v1/razorpay-webhook` in the Razorpay dashboard.
5. Create the Supabase Cron HTTP job `tangy-email-drain` (enable `pg_net` when asked), every 1–2 min, header `x-cron-secret`. Verify with `supabase/ops/scheduled_jobs_and_email.readonly.sql`.
6. Run the Razorpay scenarios before switching to live keys.

Rollback: redeploy the previous commit's function directory. Kill switches: unset `RAZORPAY_KEY_SECRET` (stops payments) or `RESEND_API_KEY` (email waits in the queue); deactivate `tangy-email-drain` to pause notifications only.

In-database jobs (created by migrations if `pg_cron` is available): `tangy-log-expired-access` (`*/5`, 0018) and `tangy-platform-jobs` → `run_platform_jobs()` (`*/5`, 0020): expire holds and waitlist offers, expire artist requests, reminders, overdue notices; single-flight advisory lock; logged in `platform_job_runs`. Local equivalent: `scripts/run-jobs.sh [emails]`.

Risk: there is no `supabase/config.toml`, so `verify_jwt` is set only by CLI flags. A redeploy without `--no-verify-jwt` breaks the webhook and cron with gateway 401s.

## 12. Monitoring and logging

| Layer | Mechanism | Status |
|---|---|---|
| Front-end errors | Sentry (`src/monitoring/sentry.js`), PII-scrubbed, no tracing, no source maps | Code on this branch; not configured |
| Front-end performance | CloudWatch RUM `ap-south-1` (`src/monitoring/rum.js`) | Code on this branch; not configured |
| Stale deploys | `src/monitoring/chunkReload.js`: one reload on chunk-load error (sessionStorage guard), then "updated, reload" message | Code on this branch |
| Edge Functions | `console.*` → Supabase function logs; no structured logging, no external sink | Not deployed |
| Payments | `payment_webhook_events` + `record_webhook_failure()` alerting `payments.view` holders | DB live |
| Jobs and email | `platform_job_runs`, `email_outbox` (Admin → Email delivery) | DB live |
| Audit | `audit_logs` (append-only trigger, readable with `audit.view`) | DB live |
| Ops queries | `supabase/ops/payments_and_webhooks.readonly.sql`, `scheduled_jobs_and_email.readonly.sql`, `schema_fingerprint.readonly.sql` | Manual |
| Alerting / uptime | Only what Sentry would provide; **no uptime checks** | Not implemented |

## 13. Backup and recovery

| Topic | State |
|---|---|
| Supabase automated backups / PITR | **Not documented anywhere in the repo.** The plan tier, retention, PITR status and restore procedure are unknown. The only mention is "Take a database backup first" in `supabase/production-bootstrap/README.md` and `supabase/README.md`. |
| Restore drill | None documented |
| Schema-level recovery | Hand-written rollbacks (`supabase/rollbacks/`), schema fingerprint comparison, `production_inventory.readonly.sql` |
| Storage objects | No backup or replication documented |
| Frontend | Rebuildable from git; Vercel keeps previous deployments |
| Secrets | Held only in Supabase / host consoles; no documented escrow |

Recommendation: confirm the Supabase plan's backup and PITR settings, take a manual backup before each SQL-editor migration, and document a restore drill in `docs/OPERATIONS.md`.

## 14. DNS and domains

| Name | Role | Evidence |
|---|---|---|
| `tangysessions.com` | Intended canonical domain; `DEFAULT_SITE_URL`, sitemap base, `hello@tangysessions.com` | `src/config/site.js`, `src/config/launch.js` |
| `tangy-world.vercel.app` | Production URL of this repo's Vercel project (GitHub repo homepage) | GitHub |
| `tangy-world-*-komalrubyjanes-projects.vercel.app` | Per-deployment preview URLs | GitHub deployments |
| `tangy-two.vercel.app` | Old prototype (`komalrubyjane/tangy`); per `docs/RECOVERY.md` the public site may still point here. **Unverified.** | `docs/RECOVERY.md` |
| `tangysessions.in` | Prototype mail domain with no mail records; mismatch with `.com` is an open item | infra notes / `PRODUCTION_STATUS.md` |

No DNS or infrastructure-as-code files exist in the repo; DNS is managed in a console. When the domain goes live, align: `VITE_SITE_URL` (build), `SITE_URL` and `ALLOWED_ORIGINS` (Edge secrets, apex and www), Supabase Auth Site URL and redirect URLs, the RUM app-monitor domain, and the Amplify custom domain or ACM certificate (us-east-1) + Route 53 alias. Steps for Vercel are in `docs/LAUNCH.md`.

## 15. Gaps and recommendations

| Gap | Recommendation |
|---|---|
| No CI | Add a workflow running `npm run lint`, `node scripts/test-*.mjs`, `generate-host-config --check` and `vite build` on each PR; run DB suites against a Supabase service container with `PGTZ=Asia/Kolkata` |
| Time-of-day test flake | Three DB suites (`admin_system`, `named_group_checkin`, `operations_platform`) fail between 18:30 and 24:00 UTC because 0038 compares against the Asia/Kolkata event date. No script sets `PGTZ`; set it in `scripts/test-db*.sh`. |
| Production frontend is stale and unhardened | Set `VITE_SUPABASE_URL` / key on the host, merge this branch, deploy, then verify headers with the curl checks in `docs/AWS_DEPLOYMENT.md` |
| Functions, secrets and cron not deployed | Follow §11 |
| Manual migrations | Keep preflight/postcheck, and commit the 0046–0049 safety files |
| Backups undocumented | See §13 |
| `verify_jwt` only by CLI flag | Commit `supabase/config.toml` |
| Header check skipped on Vercel | Run `generate-host-config --check` in CI |
