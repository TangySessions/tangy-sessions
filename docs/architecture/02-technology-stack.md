# 02 — Technology Stack

This is the full inventory of technologies Tangy World uses: frontend libraries, the Supabase backend, the database, hosting, testing, tooling and monitoring. For each one it gives the declared version (from `package.json`, with the version locked in `package-lock.json` where it differs), what it is for, where it is used and its status. Two runtime dependencies are declared but never imported: the `@fullcalendar/*` packages and `tailwind-merge`. Both are marked **Unused**.

Last verified: 2026-12-10 against branch `feature/performance-seo-analytics`

## Contents

1. [Stack summary](#1-stack-summary)
2. [Frontend](#2-frontend)
3. [Backend (Supabase)](#3-backend-supabase)
4. [Database](#4-database)
5. [Infrastructure and hosting](#5-infrastructure-and-hosting)
6. [Monitoring](#6-monitoring)
7. [Testing](#7-testing)
8. [Tooling](#8-tooling)
9. [Unused and legacy items](#9-unused-and-legacy-items)
10. [Version and runtime notes](#10-version-and-runtime-notes)

---

## 1. Stack summary

```mermaid
flowchart TB
  subgraph FE["Frontend (browser)"]
    R["React 19 + react-router-dom 7"]
    TW["Tailwind CSS 4"]
    AN["GSAP, Lenis, framer-motion"]
    QR["html5-qrcode, qrcode"]
    SJS["supabase-js 2"]
    MON["Sentry, aws-rum-web (optional)"]
  end
  subgraph BLD["Build and tooling"]
    VT["Vite 8 (Rolldown)"]
    PL["build-guards.js, seo-plugin.js"]
    OX["oxlint"]
  end
  subgraph BE["Backend (Supabase)"]
    AU["Auth"]
    PR["PostgREST"]
    EF["Edge Functions (Deno)"]
    ST["Storage"]
    RT["Realtime"]
  end
  subgraph DBL["Database"]
    PG[("Postgres 17.6 prod")]
    CR["pg_cron, pgcrypto"]
  end
  subgraph HST["Hosting"]
    VC["Vercel (current)"]
    AM["AWS Amplify or S3 + CloudFront (proposed)"]
  end
  subgraph TST["Testing"]
    SQLT["SQL suites (35)"]
    NT["Node scripts (12)"]
    E2E["playwright-core E2E (21)"]
  end
  BLD --> FE
  FE --> BE
  BE --> DBL
  BLD --> HST
  TST -.-> FE
  TST -.-> DBL
```

The npm package name is still `temp-app` (left over from the template; `package.json`). npm scripts: `dev` (`vite`), `build` (`vite build`), `lint` (`oxlint`) and `preview` (`vite preview`). There is **no `test` script**.

## 2. Frontend

| Technology | Version (declared / locked) | Purpose | Where used | Status |
|---|---|---|---|---|
| React | `^19.2.7` / 19.2.8 | UI library | everything under `src/`; `src/main.jsx` uses `createRoot(..., { onCaughtError })` | Implemented |
| react-dom | `^19.2.7` / 19.2.8 | DOM renderer | `src/main.jsx` | Implemented |
| react-router-dom | `^7.18.1` / 7.18.2 | Client routing (declarative `<BrowserRouter>` + `<Routes>`, no data router); ~190 route declarations, 137 `lazy()` pages | `src/App.jsx`, `src/admin/AdminApp.jsx` | Implemented |
| Tailwind CSS | `^4.3.3` | Utility CSS | `src/styles/globals.css`, all components | Implemented |
| @tailwindcss/vite | `^4.3.3` | Tailwind 4 Vite plugin | `vite.config.js` | Implemented |
| clsx | `^2.1.1` | Conditional class names | `src/components/ui/CustomCursor.jsx`, `src/components/world/*` | Implemented (light use) |
| tailwind-merge | `^3.6.0` | Merge conflicting Tailwind classes | no import found in `src/` | **Unused** |
| GSAP | `^3.15.0` | Animation, ScrollTrigger | ~11 modules, e.g. homepage `Hero`, `Navbar`, `MicNavRail`, `AnnouncementCharacterOverlay`; `src/hooks/useGSAPContext.js` | Implemented |
| Lenis | `^1.3.25` | Smooth scrolling synced to the GSAP ticker; off under `prefers-reduced-motion` | `src/components/layout/LenisProvider.jsx` | Implemented |
| framer-motion | `^12.43.0` | Component transitions | e.g. `src/components/ai/TangyAssistant.jsx`, `src/components/tv/TVPlayer.jsx`, `src/pages/CrewPage.jsx` | Implemented |
| lucide-react | `^1.27.0` | Icons | `src/admin/ui.jsx`, `src/artist/portal/kit.jsx` | Implemented |
| html5-qrcode | `^2.3.8` | Camera QR scanning for staff check-in (lazy `import('html5-qrcode')`, rear camera) | `src/admin/TangyWorldCheckInPage.jsx:181` | Implemented |
| qrcode | `^1.5.4` | Booking QR as a data URL in the browser | `src/lib/qr.js` | Implemented |
| @supabase/supabase-js | `^2.112.3` | Auth, PostgREST, RPC, Storage, Realtime, Functions client | `src/lib/supabaseClient.js` (single client), service modules | Implemented |
| @fullcalendar/core, daygrid, interaction, list, react, timegrid | `^6.1.21` (6 packages) | Calendar views | no JS import in `src/`; only `src/artist/calendar.css` styles `.fc` classes, and that CSS is not imported anywhere | **Unused** |
| @types/react, @types/react-dom | `^19.2.17`, `^19.2.3` | Editor type hints (the code is JS/JSX, not TypeScript) | dev only | Implemented (tooling) |
| Google Fonts | n/a (CDN) | Anton, Caveat, Cormorant Garamond, DM Mono, DM Sans, Oswald in one request | `index.html:33-35` | Implemented |
| Razorpay Checkout.js | n/a (script loaded on demand) | Payment modal | `src/pages/BookingPage.jsx:84` | Implemented, not deployed (checkout held) |

State management: there is no Redux or Zustand. The app uses 9 React contexts (`UserAuthContext`, `AdminSession`, artist `AuthContext`, Audio, Cursor, Lenis, admin Toast and Crumb, `DemoAdminContext`), component state, and the URL.

## 3. Backend (Supabase)

| Technology | Version | Purpose | Where used | Status |
|---|---|---|---|---|
| Supabase Auth (GoTrue) | hosted | Email OTP (`signInWithOtp` / `verifyOtp`), password fallback on the admin console, session refresh | `src/components/auth/EmailOtpAuth.jsx`, `src/context/UserAuthContext.jsx` | Implemented, live |
| PostgREST | hosted | Table access under RLS (~57 tables) and RPC calls (~100 names) | `src/lib/*`, `src/admin/api.js`, `src/portal/portalApi.js`, `src/artist/services/*` | Implemented, live |
| Supabase Storage | hosted | 7 buckets: `content-media`, `artist-media`, `artist-documents`, `event-documents`, `sponsor-assets` (private); `artist-avatars`, `partner-avatars` (public) | `src/lib/storage.js`, `src/lib/contentService.js`; bucket DDL in migrations | Implemented, live |
| Supabase Realtime | hosted | `postgres_changes` INSERT/* feeds for notifications, messages, inbox, seat availability | `src/portal/useNotifications.js`, `src/services/chatService.js`, `src/hooks/useSessionDetail.js` | Implemented |
| Supabase Edge Functions | Deno runtime (hosted) | 7 functions: `razorpay-create-order`, `razorpay-verify-payment`, `razorpay-webhook`, `send-ticket-email`, `send-approval-email`, `send-notification-emails`, `admin-invite-user`; shared code in `_shared/` | `supabase/functions/` | Implemented, **Not deployed** |
| supabase-js for Deno | `https://esm.sh/@supabase/supabase-js@2` (floating major) | DB client inside functions | all 7 functions | Implemented (unpinned; see [09](09-external-integrations.md)) |
| qrcode for Deno | `https://esm.sh/qrcode@1.5.4` | QR PNG attached to ticket emails | `supabase/functions/_shared/ticketEmail.ts` | Implemented |
| Web Crypto (Deno) | built in | HMAC-SHA256, timing-safe compare, random tokens, SHA-256 | `_shared/crypto.ts`, `admin-invite-user` | Implemented |
| Supabase CLI | not pinned (`npx supabase`) | Local stack, `functions serve`, `functions deploy`, `secrets set` | `e2e/README.md`, `docs/OPERATIONS.md` | Tooling |

## 4. Database

| Technology | Version | Purpose | Where used | Status |
|---|---|---|---|---|
| PostgreSQL | 17.6 in production (`supabase/README.md`); PG16 for throwaway local tests | System of record, business logic (RLS + `SECURITY DEFINER` functions) | `supabase/migrations/0001`–`0049` | Implemented; production at **0049** (0046–0049 applied by hand on 2026-12-10, user report) |
| pgcrypto | extension | `gen_random_uuid`, hashing | `0001_schema.sql:4` | Implemented |
| pg_cron | extension (created in 0020 if available) | `tangy-log-expired-access` (`*/5`, 0018) and `tangy-platform-jobs` → `run_platform_jobs()` (`*/5`, 0020) | `0018_operations_platform.sql:1058`, `0020_platform_finalization.sql:2022-2023` | Implemented |
| pg_net | extension (enabled from the dashboard) | Needed by Supabase Cron HTTP jobs, e.g. the planned `tangy-email-drain` | `docs/OPERATIONS.md:138`; not referenced by any migration | Planned (manual setup) |
| SQL test harness (`tt.check`, `tt.expect_error`) | in-repo | 35 suites, ~1,275 assertions | `supabase/tests/*.test.sql`, `tests/local/supabase_shim.sql` | Implemented |

See [Database](05-database-architecture.md) for schema details.

## 5. Infrastructure and hosting

| Technology | Version / config | Purpose | Where | Status |
|---|---|---|---|---|
| Vercel | GitHub integration on `komalrubyjane/tangy-world` | Static hosting + CDN; `main` → production, branches → previews | `vercel.json` (generated on this branch: SPA rewrite + 6 security headers) | **Current**. The last successful production deploy is `e491d04`. |
| AWS Amplify Hosting | `amplify.yml` (Node 22, `npm ci`, `generate-host-config --check`, `npm run build`) | Proposed host (option A) | `amplify.yml`, `customHttp.yml`, `deploy/aws/amplify-custom-rules.json` | **Proposed** |
| Amazon S3 + CloudFront + ACM + Route 53 | CloudFront Function `cloudfront-js-2.0`; response headers policy | Proposed host (option B) | `deploy/aws/cloudfront-spa-routing.js`, `deploy/aws/cloudfront-response-headers-policy.json`, `docs/AWS_DEPLOYMENT.md` | **Proposed** |
| Azure Static Web Apps | `staticwebapp.config.json` | Earlier hosting target | `public/staticwebapp.config.json` | **Legacy / unused** |
| GitHub | `komalrubyjane/tangy-world` (origin), `TangySessions/tangy-sessions` (mirror, PR #1) | Source control | — | Current; **no GitHub Actions** |
| Docker | local only | Runs the local Supabase stack | `scripts/test-db.sh`, `e2e/run.sh` | Tooling |

## 6. Monitoring

| Technology | Version | Purpose | Where | Status |
|---|---|---|---|---|
| Sentry (`@sentry/react`) | `11.10.0` (pinned) | Front-end error reporting; `sendDefaultPii:false`, `tracesSampleRate:0`, no replay, query strings and user stripped | `src/monitoring/sentry.js`, `config.js`, `index.js` | Implemented, optional; not configured and not in the live build |
| AWS CloudWatch RUM (`aws-rum-web`) | `3.2.1` (pinned) | Web Vitals, performance and JS errors; `ap-south-1`, no cookies, no resource URLs | `src/monitoring/rum.js` | Implemented, optional; not configured |
| Amazon Cognito identity pool | n/a | Guest credentials for RUM | `VITE_AWS_RUM_IDENTITY_POOL_ID` | Proposed |
| Supabase function logs | hosted | `console.*` output from Edge Functions | `supabase/functions/*` | Implemented (no structured logging) |
| In-database operational logs | — | `audit_logs` (append-only), `platform_job_runs`, `email_outbox`, `payment_webhook_events` | migrations 0017, 0020, 0026 | Implemented |

## 7. Testing

| Technology | Version | Purpose | Where | Status |
|---|---|---|---|---|
| SQL test suites | — | RLS, RPC and migration behaviour | `supabase/tests/*.test.sql` (35); runners `scripts/test-db.sh`, `scripts/test-db-local.sh`, `scripts/test-fresh-db.sh` | Implemented. Three suites (`admin_system`, `named_group_checkin`, `operations_platform`) fail between 18:30 and 24:00 UTC unless run with `PGTZ=Asia/Kolkata`. |
| Bash safety tests | — | Concurrency, pending holds, migration safety, production bootstrap | `scripts/test-concurrency.sh`, `test-pending-holds-concurrency.sh`, `test-migration-safety-0035.sh`, `test-production-bootstrap.sh` | Implemented |
| Node test scripts | Node 22.6+ (type stripping) | 12 scripts, ~323 checks (build guards, edge functions, webhook payments, security headers, SEO build, …) | `scripts/test-*.mjs` | Implemented |
| playwright-core | `^1.63.0` | Browser E2E, 21 suites | `e2e/*.mjs`, `e2e/package.json`, `e2e/run.sh` | Implemented (local stack only) |
| Headless Chrome | system | E2E and `test-seo-build.mjs` | `CHROME_PATH` | Tooling |
| ffmpeg | system | Fake camera video for QR check-in E2E | `e2e/make-cam.mjs` | Tooling |
| Mailpit | in the local Supabase stack | Captures email in local tests (`EMAIL_PROVIDER=mailpit`) | `_shared/email.ts`, `e2e/invitations` suite | Tooling |

No test runs automatically: there is no CI and no pre-commit hook.

## 8. Tooling

| Technology | Version (declared / locked) | Purpose | Where | Status |
|---|---|---|---|---|
| Vite | `^8.1.1` / 8.1.5 (Rolldown bundler) | Dev server and production build; `build.assetsDir: '_app'`, no `manualChunks`, no source maps | `vite.config.js` | Implemented |
| @vitejs/plugin-react | `^6.0.3` / 6.0.4 | JSX / Fast Refresh | `vite.config.js` | Implemented |
| build-guards.js | in-repo | `deployTarget`, `assertBackendConfigured`, `reviewMode`, `demoAdmin` | `build-guards.js`, tested by `scripts/test-build-guards.mjs` | Implemented |
| seo-plugin.js | in-repo | Per-route pre-rendered heads, `sitemap.xml`, `robots.txt` | `seo-plugin.js`, `src/config/seoRoutes.js` | Implemented |
| generate-host-config.mjs | in-repo | Generates host header and cache files from `deploy/security-headers.mjs` | `scripts/generate-host-config.mjs` | Implemented |
| oxlint | `^1.71.0` / 1.75.0 | Linting (react and oxc plugins) | `.oxlintrc.json`, `npm run lint` | Implemented |
| Node.js | 22 required for builds (Vite 8 needs 20.19+ / 22.12+); `amplify.yml` pins 22 | Build runtime | `amplify.yml` | Implemented |
| Schema fingerprint tools | in-repo | Prove production schema equals the expected schema | `supabase/ops/schema_fingerprint.readonly.sql`, `scripts/schema-fingerprint.sh`, `scripts/compare-schema-fingerprint.mjs` | Implemented |
| Route inventory | in-repo | Generates `docs/ROUTES.md` | `scripts/route-inventory.mjs` | Implemented |
| Demo data seeding | in-repo | Seeds local or disposable review projects (refuses non-review URLs) | `scripts/demo-data.sh` | Implemented |
| Job runner (local) | in-repo | Runs platform jobs / email drain against the local stack | `scripts/run-jobs.sh` | Implemented |

## 9. Unused and legacy items

| Item | Kind | Evidence | Recommendation |
|---|---|---|---|
| `@fullcalendar/core`, `daygrid`, `interaction`, `list`, `react`, `timegrid` | Unused dependency (6) | No `@fullcalendar` import in `src/`; `src/artist/calendar.css` is not imported | Remove, or import if a calendar view is planned |
| `tailwind-merge` | Unused dependency | No import in `src/` | Remove |
| `VITE_RAZORPAY_KEY_ID` | Unused env var | The Razorpay key id comes from `razorpay-create-order`'s response | Remove from `.env.example` (as `PRODUCTION_STATUS.md` suggests) |
| `public/staticwebapp.config.json` | Legacy host config (Azure) | Still regenerated by `generate-host-config.mjs` | Delete once AWS is the only host (`docs/AWS_DEPLOYMENT.md` §9) |
| Mock services and data (`src/services/{eventService,bookingService,waitlistService,collaborationService,enquiryService,userService}.js`, `src/data/mock/*`) | Legacy / partly reachable | `AUTH_MODE='real'` (`src/config/auth.js`); the mock `messageService` + `aiKnowledge` still power the Tangy Assistant | See [08](08-ai-ml-architecture.md) |
| Demo admin (`src/pages/demoAdmin/*`) | Legacy; ships as chunks but cannot be activated | `demoAdmin()` build guard forces the flag to `'false'` | Delete |
| Package name `temp-app` | Hygiene | `package.json` | Rename |

## 10. Version and runtime notes

- Pinned exactly: `@sentry/react` 11.10.0 and `aws-rum-web` 3.2.1. Everything else uses caret ranges, with `package-lock.json` as the reproducible source (`npm ci` in `amplify.yml`).
- Edge Function imports come from `esm.sh` at cold start, and `supabase-js@2` is a floating major version. A breaking minor release or an esm.sh outage would affect function boot. See [External integrations](09-external-integrations.md).
- The production build emits about 197 JS chunks (~3.1 MB raw). The entry chunk is 638 kB raw / 190 kB gzip, and the CSS is 174 kB / 31 kB gzip. The lazy `rum` (278 kB) and `sentry` (92 kB) chunks load only when configured.
