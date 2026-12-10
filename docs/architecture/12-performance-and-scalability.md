# 12 — Performance and Scalability

Tangy World is a static React 19 single-page app (Vite/Rolldown build) served from a CDN, backed by one Supabase project: Postgres with RLS, PostgREST, Auth, Storage, Realtime and seven Deno Edge Functions, plus Razorpay and Resend. The static tier scales horizontally at almost no cost. The real limits are the size of the browser bundle and media, and the single Postgres instance, which every read, write, RPC, Realtime subscription and job runs against. Sell-outs are made safe by serialising per event inside Postgres (row locks, advisory locks, unique backstops). That is correct, but it puts the hottest event's row on the critical path. This document sets out what is built, what was measured, where it will break first, and a prioritised list of fixes with the impact we expect from each.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

## Contents

1. [Current operational state](#1-current-operational-state)
2. [Load path and scaling model](#2-load-path-and-scaling-model)
3. [Frontend bundle](#3-frontend-bundle)
4. [Lazy loading](#4-lazy-loading)
5. [Media strategy](#5-media-strategy)
6. [Caching](#6-caching)
7. [Database performance](#7-database-performance)
8. [API performance and N+1 risks](#8-api-performance-and-n1-risks)
9. [Concurrency during sell-outs](#9-concurrency-during-sell-outs)
10. [Background processing](#10-background-processing)
11. [Scaling model per tier](#11-scaling-model-per-tier)
12. [Single points of failure](#12-single-points-of-failure)
13. [Bottlenecks, ranked](#13-bottlenecks-ranked)
14. [Recommendations](#14-recommendations)

Related: [Architecture audit](13-architecture-audit.md) · [Future recommendations](14-future-recommendations.md) · [Database](05-database-architecture.md)

---

## 1. Current operational state

The code describes a system that is **not running end to end in production** today. Read the rest of this document as "how the built system will behave once switched on".

| Item | State (2026-12-10) | Source |
|---|---|---|
| Frontend host | Vercel, from GitHub `komalrubyjane/tangy-world` (`main` → production). The 2026-10-04 production deploy of `main` HEAD `cbd1151` **failed**. The last successful production deploy is `e491d04`. Whether the public domain serves `tangy-two.vercel.app` (the old prototype): **unverified**. | GitHub deployment statuses; `docs/RECOVERY.md`, `PRODUCTION_STATUS.md` |
| Proposed host | AWS Amplify, or S3 + CloudFront (`amplify.yml`, `customHttp.yml`, `deploy/aws/*`, `docs/AWS_DEPLOYMENT.md`). **Planned**, cut-over expected "within days". | this branch |
| Database | Production Supabase. The user reports that migrations 0046–0049 were applied on 2026-12-10, so the schema is at 0049. | `supabase/README.md`, user report |
| Edge Functions | **Not deployed** (all 7 returned 404 on 2026-11-11). No Razorpay, Resend or cron secrets set. | `docs/OPERATIONS.md`, `PRODUCTION_STATUS.md` |
| Public booking | Hidden by `LAUNCH_MODE` (`src/config/launch.js`, on by default). `/sessions` links to a Google Form. | `src/config/launch.js` |

---

## 2. Load path and scaling model

```mermaid
flowchart LR
  U["Visitor browser"] --> CDN["CDN edge: Vercel today, CloudFront or Amplify planned"]
  CDN --> SHELL["index.html and 49 pre-rendered heads: max-age=0, must-revalidate"]
  CDN --> APP["_app hashed JS, CSS, mp4: 1 year immutable"]
  CDN --> MEDIA["media, assets, textures: 1 week"]
  U --> SB["Supabase API gateway"]
  subgraph SUPA["Single Supabase project"]
    SB --> REST["PostgREST: tables under RLS"]
    SB --> RPCS["RPCs: SECURITY DEFINER"]
    SB --> AUTH["Auth"]
    SB --> STG["Storage: public URLs and signed URLs"]
    SB --> RT["Realtime: 4 published tables"]
    SB --> EF["Edge Functions: autoscaled Deno isolates"]
    REST --> PG[("Postgres: one primary, vertical scaling")]
    RPCS --> PG
    AUTH --> PG
    RT --> PG
    EF --> PG
    STG --> PG
    CRON["pg_cron every 5 min: run_platform_jobs"] --> PG
  end
  EF --> RZP["Razorpay Orders API"]
  EF --> RES["Resend"]
  RZP --> WH["razorpay-webhook"]
  WH --> PG
```

**How to read it.** Everything left of the Supabase box is stateless and cached, so it scales with the CDN. Everything inside the box ends at a single Postgres primary. Edge Functions scale out, but each invocation opens a Postgres session through PostgREST, so they amplify database load rather than absorbing it.

---

## 3. Frontend bundle

Measured with `npx vite build` on 2026-12-10. The build took 0.8 s across 3,246 modules.

| Metric | Value | Evidence |
|---|---|---|
| JS files emitted | 196 in `dist/_app/` (about 3.1 MB raw in total) | `find dist -name '*.js'` |
| Entry chunk | `index-*.js` **637.90 kB raw / 190.23 kB gzip**. Vite prints the "chunks larger than 500 kB" warning. | build output |
| CSS | 174 kB raw / 31 kB gzip (single file) | build output |
| Modulepreloads in `dist/index.html` | **19**, including the admin and portal modules `rbac`, `ui` (36 kB), `api`, `portalApi`, `useNotifications`, `NotificationBell` and `useFocusTrap`, plus `supabaseClient` (208 kB), `gsap` (70 kB) and `Footer` (77 kB) | `grep modulepreload dist/index.html` |
| Other large chunks | `esm` 369 kB (html5-qrcode, check-in only, lazy) · `rum` 278 kB (lazy) · `sentry` 92 kB (lazy) · `EventDetailPage` 78 kB | build output |
| `manualChunks` / `codeSplitting` | **none**. `vite.config.js:150` sets only `build: { assetsDir: '_app' }`. | `vite.config.js` |
| Ineffective dynamic import | `src/lib/contentService.js` is dynamically imported by `useContent.js` and `useEvents.js`, but statically imported by admin modules, `Archive.jsx` and `useTVPlayer.js`. Rolldown reports `INEFFECTIVE_DYNAMIC_IMPORT`. | build output |
| Eager home page | `src/App.jsx:168-177` statically imports every home section (Hero, Manifesto, Archive, TangyDiary, TangyCalendar, UpcomingEvents, Volunteer, PrivateSessions, Newsletter, Closing). The museum modals are eager too. | `src/App.jsx` |

**Why the admin code appears on the landing page.** The preloads show that modules owned by the admin console and the partner portal end up in the entry chunk's static graph. The likely causes are that `NotificationBell` and `portalApi` are reachable from shared layout (the navbar or dock, and the dev/review strips in `App.jsx`), and that Rolldown hoists shared modules. The exact import chain is **not confirmed**. To find it, inspect the bundle with `rollup-plugin-visualizer` or `vite-bundle-visualizer`.

**Impact.** The JS on the first visit to `/` is roughly 190 kB gzip for the entry plus about 120 kB gzip of preloads. On a mid-range Android phone over 4G this means a large parse and execute cost before the GSAP and Lenis hero becomes interactive. LCP itself is helped by a preloaded WebP hero image.

**What helps already.**
- 137 `React.lazy()` route components: 100 in `src/App.jsx` and 37 in `src/admin/AdminApp.jsx`.
- Sentry and RUM load only when configured, each in its own chunk (`src/monitoring/index.js`).
- html5-qrcode is imported lazily (`src/admin/TangyWorldCheckInPage.jsx`).
- After a deploy, a stale chunk triggers one reload (`src/monitoring/chunkReload.js`), so the immutable caching of hashed chunks is safe.

---

## 4. Lazy loading

| Layer | Strategy | Status |
|---|---|---|
| Routes | `lazy()` and `Suspense` with `RouteFallback`. Admin pages use a `Skeleton rows=8` fallback inside `AdminShell`. | Implemented |
| Home sections | Eager (`src/App.jsx:168-177`) | Not lazy. Below-the-fold sections are candidates. |
| Monitoring | Dynamic import gated on env (`VITE_SENTRY_DSN`, `VITE_AWS_RUM_*`) | Implemented |
| QR scanner | `import('html5-qrcode')` on the check-in page | Implemented |
| Razorpay checkout.js | Script injected on demand (`src/pages/BookingPage.jsx`) | Implemented |
| CMS data | `useContent` / `useEvents` dynamically import `contentService`, but this has no effect because of the static importers above | Partially implemented |
| Images | WebP under `public/media/opt/`. Hero image is preloaded. | Implemented |

---

## 5. Media strategy

| Asset class | Where it lives | Size | Cache | Notes |
|---|---|---|---|---|
| Background and TV videos (10 mp4s) | `src/assets/videos` imported into the bundle → `dist/_app/*.mp4` | about **31 MB** in `_app` (0.5–6.4 MB each) | 1 year immutable | The same 10 files are **also** copied from `public/media/background-video/` → `dist/media/` (discovered with `import.meta.glob` in `src/components/tv/playlist.js`). Total mp4 in `dist/` is about 64 MB, **about 31 MB of it duplicated**. `docs/AWS_DEPLOYMENT.md` §9 records this as a known limit. |
| `dist/media/` overall | `public/media/**` | **54 MB** (mp4s, WebP, demo files) | 1 week | Served from the same CDN origin as the app |
| Whole `dist/` | — | 99 MB | — | Every deploy uploads or syncs this |
| CMS media (`content-media`, private since 0029) | Supabase Storage | 50 MB per file | Signed URLs, 1 h | `resolveMedia()` batch-signs with `createSignedUrls(…, 3600)` (`src/lib/contentService.js:153`) and caches each URL in a module-level Map for about 58 min |
| Artist media (`artist-media`, private) | Supabase Storage | 50 MB | Signed URLs, 1 h | `src/lib/contentService.js:99` |
| Avatars (`artist-avatars`, `partner-avatars`) | Supabase Storage, public | 5 MB, images only | Supabase Storage CDN | `partner-avatars` limits were added in 0047 before the production apply |

**Assessment.** Shipping videos inside the app bundle ties large binaries to every frontend deploy. It doubles storage and upload time and serves the videos from the app CDN, with no adaptive bitrate and no range-optimised origin. The `<video>` elements (about 8 files) load progressive mp4 with no poster/preload policy review. Moving videos to a dedicated media origin (S3 + CloudFront under `/media`, or Supabase Storage with the CDN) and removing the `src/assets/videos` imports would cut `dist/` by about 31 MB and keep deploys small. See §14.

---

## 6. Caching

### 6.1 Static and CDN headers

The single source of truth is `deploy/security-headers.mjs` (`CACHE_RULES`, `DEFAULT_CACHE`). `scripts/generate-host-config.mjs` writes it into the host configs, and `--check` fails the build if they drift (`amplify.yml`). The Vercel step does not run `--check`.

| Path | Cache-Control | Why |
|---|---|---|
| `_app/**` | `public, max-age=31536000, immutable` | Content-hashed file names, so they never change in place |
| `media/**`, `assets/**`, `textures/**` | `public, max-age=604800` | Names are not hashed, so content can change. 1 week. |
| `icons/**` | `public, max-age=86400` | — |
| everything else (HTML, manifest, sitemap, robots) | `public, max-age=0, must-revalidate` | A deploy becomes visible on the next navigation |

| Host | Are the cache rules applied? |
|---|---|
| AWS Amplify (`customHttp.yml`) | Yes (generated). **Planned.** |
| S3 + CloudFront | `aws s3 sync` per prefix with `s3Prefix` values. CloudFront `CachingOptimized`. **Planned.** |
| Vercel (`vercel.json`) | **No.** Only the rewrite plus security headers on this branch, so Vercel's defaults apply. On `main` (live) there are no headers at all. |
| Azure (`public/staticwebapp.config.json`) | Legacy and unused |

### 6.2 Application-level caching

| Cache | Where | TTL | Notes |
|---|---|---|---|
| Signed URLs | Module-level `Map` in `src/lib/contentService.js` | about 58 min (URLs valid 60 min) | Per tab, lost on reload. It prevents re-signing on navigation. |
| Supabase session | `persistSession` in localStorage, `autoRefreshToken` | JWT lifetime | `src/lib/supabaseClient.js` |
| Permissions | `my_permissions()` loaded at sign-in. Role and `is_active` are re-checked every 60 s and on focus. | 60 s | `src/context/UserAuthContext.jsx:97` |
| Data | **None.** No SWR/React Query; `useAsync` refetches on mount. | — | Every navigation re-queries PostgREST |

There is **no server-side cache** (no Redis, no HTTP caching of PostgREST GETs). Public, read-mostly data such as `public_artists`, the CMS tables and upcoming events is fetched from Postgres on every page view.

---

## 7. Database performance

| Mechanism | Detail | Evidence |
|---|---|---|
| Indexes | 92 explicitly named indexes (`create index` / `create unique index` across `supabase/migrations/*.sql`), plus PK and unique constraints. Partial unique indexes enforce business rules: `bookings_one_active_hold`, `waitlist_one_active_per_user`, `account_invitations_one_open`, `access_requests_one_pending_idx`. | `grep -c "create index"` = 93 lines |
| Capacity locks | `SELECT … FROM events … FOR UPDATE` in every capacity decision: `create_pending_booking` (0038), `settle_payment` (0027), `join_waitlist` / `offer_waitlist_seats` (0027/0044), `admin_create_comp_booking` | db notes §9 |
| Advisory locks | `pg_advisory_xact_lock(hashtext('tangy.booking_hold'), hashtext(user_id))` serialises each account's checkouts. `pg_try_advisory_xact_lock(hashtext('tangy.run_platform_jobs'))` makes the job runner single-flight. Others: per-user application insert, per artist-day line-up, per temporary grant. | 0038, 0034 |
| Queues | `claim_email_batch` uses `FOR UPDATE SKIP LOCKED` (0020). `expire_waitlist_offers` uses `SKIP LOCKED`. | 0020, 0027 |
| Server-side pagination | `useServerTable({ table, select, build, pageSize = 25 })` in `src/admin/hooks.js:39` calls `list()` with `range(from, to)` and an exact count. It is used by Bookings, Attendees, Tasks, Announcements, Applications, Invoices, AuditLogs, Events, People and Users. | `src/admin/hooks.js` |
| Report RPCs | Aggregation happens in Postgres: `report_revenue_by_month`, `report_event_performance`, `report_applications`, `report_staff_activity`, `admin_dashboard_summary`, `admin_operations_overview`, `event_health`, `event_checkin_stats` | `src/admin/api.js` |
| Search | `admin_search` / `admin_search_people` (0048) use `ilike` with wildcards on `events.name/venue`, `artists.name/email/genre`, `profiles.full_name/email`. There is **no `pg_trgm` extension or trigram index** anywhere in the migrations. | `0048_admin_search_people.sql:36,40,50` |
| Exact counts | `list()` requests `count: 'exact'` on every page | `src/admin/api.js` |
| RLS cost | 198 policies. Many call `has_permission()`, `is_admin()` or `is_assigned_to_event()` per row. Those are `STABLE` SQL functions, but on large tables the per-row function calls still add up. | db notes §11 |

**Risks at growth.**
1. Search with a leading wildcard is a sequential scan. That is fine for thousands of profiles and slow for hundreds of thousands. Fix: `create extension pg_trgm` plus GIN trigram indexes on the searched columns.
2. `count: 'exact'` on large tables (`audit_logs`, `bookings`, `notifications`) costs a full count per page. Switch to `planned` or `estimated` above a threshold.
3. RLS predicates that call SECURITY DEFINER helpers per row. Wrap them as `(select has_permission('x'))` in policies so Postgres evaluates them once per statement (the Supabase-recommended initPlan pattern). This has **not** been benchmarked here.

---

## 8. API performance and N+1 risks

There is no custom API tier. The browser calls PostgREST, RPCs and Edge Functions directly through `supabase-js` (`src/lib/supabaseClient.js`). Round trips are therefore the main latency cost, and they are visible in code.

| Pattern | Where | Verified | Impact | Fix |
|---|---|---|---|---|
| Storage listing N+1 | `src/admin/components/MediaLibrary.jsx:15-24`: `listArea()` lists folders, then runs one `bucket.list()` per folder in `Promise.all` | Yes | 1 + N storage API calls per area (up to 200 folders) | Store media metadata in a table, or list with a prefix in one call |
| Bulk ticket resend | `src/admin/components/Bookings.jsx:401-406` calls `send-ticket-email` **sequentially**, once per selected booking, with `force: true` | Yes | N cold-start-prone Edge Function calls and N Resend sends. Slow for large selections. | Batch Edge Function or enqueue into `email_outbox` in one RPC |
| Embedded selects | `bookings` with embedded `events` and `tickets` (`src/lib/bookingService.js`), `archiveService` builds the line-up map in memory from 2 queries (`src/lib/archiveService.js:23,45`) | Yes | Good: avoids N+1 | — |
| Parallel fetches | `src/hooks/useSessionDetail.js:31` and `archiveService.js:45` use `Promise.all` | Yes | Good | — |
| Polling plus Realtime | Messages poll every 8 s (`src/portal/MessagesPanel.jsx:168`) and 20 s (`:49`). Notifications every 45 s (`src/portal/useNotifications.js:7`). Seat availability every 120 s (`src/hooks/useSessionDetail.js:75`). Auth re-check every 60 s. All except the auth check pause when the tab is hidden. | Yes | Fixed background load per signed-in user, multiplied by concurrent users. At 1,000 portal users, message polling alone is about 125 req/s. | Rely on Realtime with polling only as fallback, and lengthen intervals |
| Exact counts | `list()` | Yes | See §7 | — |
| Edge Function cold start | Each function imports `https://esm.sh/@supabase/supabase-js@2` at cold start | Yes | Adds latency to the first call after idle, and a runtime dependency on esm.sh | Pin and vendor with `deno.json` (see [13](13-architecture-audit.md) M-06) |

There is no automatic retry or backoff on data calls. Retry is manual through `reload()` / `ErrorState onRetry`. Under transient overload, users see errors rather than amplified retries. That is acceptable, and it avoids retry storms.

---

## 9. Concurrency during sell-outs

```mermaid
sequenceDiagram
  autonumber
  participant B1 as Buyer A
  participant B2 as Buyer B
  participant CO as razorpay-create-order
  participant DB as Postgres
  B1->>CO: create order qty 2
  B2->>CO: create order qty 2
  CO->>DB: create_pending_booking for A
  DB->>DB: advisory lock on account A
  DB->>DB: SELECT events FOR UPDATE
  CO->>DB: create_pending_booking for B
  DB->>DB: advisory lock on account B
  Note over DB: B waits on the event row lock
  DB->>DB: A capacity check, insert pending hold, commit
  DB->>DB: B acquires lock, recounts, SOLD_OUT or insert
  DB-->>CO: A hold created
  DB-->>CO: B hold or SOLD_OUT 409
```

| Control | Effect |
|---|---|
| Event row `FOR UPDATE` | Capacity decisions for one event are strictly serial. This makes overselling impossible: pending and confirmed holds plus held waitlist offers must fit within `capacity`. |
| Per-account advisory lock | Two tabs from one account cannot race each other |
| `bookings_one_active_hold` partial unique index | Database backstop: one pending hold per user per event |
| Same lock order in `settle_payment` (event, then booking) | No deadlock between checkout and settlement |
| `RATE_LIMITED` / `HOLD_IN_PROGRESS` | Per-account checkout throttling in the database (0037/0038) |
| Pending hold timeout | `expire_stale_bookings()` runs at the start of each checkout and every 5 minutes, which frees seats from abandoned checkouts |
| Ticket and check-in uniqueness | `tickets.token`, `checkins.ticket_id` unique, plus `FOR UPDATE` on ticket and booking rows |

**Throughput ceiling.** Because the event row lock is held for the whole `create_pending_booking` transaction (validation, `expire_stale_bookings()`, quote, inserts and audit), checkout throughput for **one** event is bounded by 1 / (transaction time). The Razorpay HTTP call happens **outside** that transaction, in the Edge Function, which is the right design. At an estimated 10–30 ms per transaction, that is roughly 30–100 holds/s per event. This is ample for venue-sized capacities of tens to hundreds of seats, but a hot drop will queue on the lock and some requests may hit PostgREST or Edge timeouts. These figures are **estimates, not measured**. `scripts/test-concurrency.sh` and `scripts/test-pending-holds-concurrency.sh` prove correctness, not throughput.

**Known defect under concurrency.** H-01 in [13](13-architecture-audit.md): paying a superseded (expired) order is confirmed as a late payment when seats are free, which creates a second confirmed booking.

---

## 10. Background processing

| Job | Trigger | Concurrency guard | Status |
|---|---|---|---|
| `tangy-platform-jobs`: `run_platform_jobs()` runs expire holds, expire waitlist offers, expire booking requests, event reminders, overdue tasks, expiring access, log expired access, availability reminders | pg_cron `*/5 * * * *` (0020:2020-2027) | `pg_try_advisory_xact_lock`. Overlaps are logged as skipped in `platform_job_runs`. | Implemented. Created only if pg_cron is available. |
| `tangy-log-expired-access` | pg_cron `*/5` (0018) | — | Implemented (only if pg_cron is already installed) |
| Email outbox drain: `send-notification-emails` | **External HTTP scheduler** (Supabase Cron HTTP job, every 1–2 min, `x-cron-secret`). **No migration creates it.** | `claim_email_batch(25)` with `FOR UPDATE SKIP LOCKED`, reclaims stuck rows after 10 min, at most 5 attempts | Code implemented. **Not deployed or scheduled.** |
| Ticket email | Enqueued by verify or webhook (`ticket.confirmed:<booking>` dedupe key), sent by the drain or directly by `send-ticket-email` | Unique `email_outbox.dedupe_key` | Implemented, not deployed |
| Webhook processing | Razorpay retries on 500 | `payment_webhook_events.event_id` unique plus a processed flag | Implemented, not deployed |

**Scalability of the outbox.** 25 rows per call, every 1–2 minutes, is about 12–25 emails per minute. That is sufficient for normal traffic, but a sell-out of 500 tickets would drain in about 20–40 minutes unless the direct `send-ticket-email` call from the browser succeeds first. Raise `p_limit`, schedule every minute, and/or loop inside one invocation while rows remain (bounded by the function time limit).

---

## 11. Scaling model per tier

| Tier | Scaling | Limit or cost driver | Status |
|---|---|---|---|
| Static SPA (CDN) | Horizontal, global edge cache. Hashed assets are immutable. | Egress for 99 MB of media-heavy `dist/`. Video is the main cost. | Vercel live (old commit). AWS planned. |
| Supabase Auth | Managed | Email OTP rate limits and SMTP. Auth emails use Supabase's mailer, not Resend. | Live |
| PostgREST / RPC | Stateless, scales with Supabase compute | Every request becomes a Postgres session. Connection pool size depends on the compute tier. | Live |
| **Postgres primary** | **Vertical only** (compute add-on size). Read replicas are possible on paid tiers but unused, and RPCs that write must hit the primary. | CPU and IO for RLS-heavy queries, exact counts, ILIKE search, polling and Realtime | Live (single project) |
| Realtime | Managed, scales with the plan's concurrent-connection quota | `postgres_changes` evaluates RLS per subscriber per change | Live (4 tables) |
| Edge Functions | Autoscaling Deno isolates | Cold starts. esm.sh fetch at cold start. Each call uses a DB connection. | **Not deployed** |
| Razorpay / Resend | External SaaS | Resend plan quota. No Edge rate limiting (M-04). | Not configured |

---

## 12. Single points of failure

| SPOF | Why it matters | Mitigation available |
|---|---|---|
| **Single Supabase project** (DB, Auth, Storage, Functions, Realtime) | An outage or bad migration takes down everything except the static shell | PITR and backups (not documented, H-03), a staging project, migration rehearsal (already done for 0046–0049) |
| **Manual cron and secret setup** | Email drain, `CRON_SECRET`, `RAZORPAY_*` and `RESEND_API_KEY` exist only if someone ran `supabase secrets set` and created the HTTP cron. No migration or IaC provisions them. | Codify in a deploy script or CI job. Check with `supabase/ops/scheduled_jobs_and_email.readonly.sql`. |
| **`verify_jwt` set only by CLI flags** | There is no `supabase/config.toml`. Redeploying `razorpay-webhook` or `send-notification-emails` without `--no-verify-jwt` makes the gateway reject Razorpay and the scheduler with 401. | Commit `supabase/config.toml` with `[functions.<name>] verify_jwt = false` |
| **Razorpay webhook configuration** | Registered by hand in the Razorpay dashboard. If the webhook is missing or wrong, payments where the browser never calls verify are never settled. The payload shape is also unverified (M-05). | Runbook check, plus a test-mode delivery as a deploy gate |
| **Manual migrations** | Applied by hand in the SQL editor with preflight and postcheck. There is no migration history table. | Already mitigated by preflight, postcheck, rollback and fingerprint scripts. Automate the fingerprint comparison in CI. |
| **Single build host** | The Vercel production build of `main` has failed since 2026-10-04 (H-02) | Fix the env vars, or cut over to AWS with a tested pipeline |
| **esm.sh at cold start** | If esm.sh is unreachable, functions fail to boot | Pin and vendor dependencies (M-06) |

---

## 13. Bottlenecks, ranked

| # | Bottleneck | When it bites | Evidence |
|---|---|---|---|
| 1 | First-load JS on the public site (entry 190 kB gzip plus about 120 kB gzip of preloads, including admin code) | Now, for every mobile visitor | §3 |
| 2 | Video in the bundle and duplicated (about 31 MB twice, 99 MB `dist/`) | Every deploy, and CDN egress | §5 |
| 3 | Postgres primary under polling, RLS and exact counts | At hundreds of concurrent signed-in users | §7, §8 |
| 4 | Per-event lock serialisation during a hot sell-out | A drop with thousands of simultaneous buyers | §9 |
| 5 | Email drain throughput (about 25 per run) | After a large sell-out | §10 |
| 6 | Admin search with ILIKE | Tens of thousands of profiles or bookings | §7 |
| 7 | Sequential bulk resend and the Media Library N+1 | Admin operations at scale | §8 |

---

## 14. Recommendations

The effort and impact figures are engineering estimates. Finding IDs refer to [13 — Architecture audit](13-architecture-audit.md). The rollout plan is in [14 — Future recommendations](14-future-recommendations.md).

| Priority | Recommendation | How / where | Expected impact | Effort |
|---|---|---|---|---|
| P0 | Make the platform actually run: deploy the Edge Functions with `config.toml` `verify_jwt`, set the secrets, create the outbox cron | `supabase/config.toml` (new), `docs/OPERATIONS.md` §2a/§3a | Removes the largest operational SPOFs. Required for any payment load. | M |
| P0 | Configure caching on whichever host is live (Vercel `headers` with the same `CACHE_RULES`, or finish the AWS cut-over) | `deploy/security-headers.mjs` → `vercel.json` generator | Repeat visits load hashed assets from the browser cache. Correct revalidation of HTML. | S |
| P1 | Remove admin and portal modules from the public entry graph. Lazy-load `NotificationBell`/`portalApi` behind the signed-in branch. Lazy-load home sections below the fold and the museum modals. Fix the static `contentService` imports. | `src/App.jsx:15-24,168-177`, navbar/dock components | Entry chunk down an estimated 30–40 %, and roughly 55 kB raw of admin code off `/` | M |
| P1 | Add `build.rolldownOptions.output` chunking for vendors (react, supabase, gsap, framer-motion) and a size budget checked in CI | `vite.config.js:150` | Stable vendor caching across deploys. Regressions caught. | S |
| P1 | Move videos out of the bundle: delete the `src/assets/videos` imports, serve from `/media` (S3 + CloudFront) with `preload="none"` or `metadata` and posters | `src/components/tv/playlist.js`, video components | `dist/` down by about 31 MB. Faster deploys. Less egress on first visit. | S–M |
| P1 | Raise outbox throughput: `claim_email_batch(100)`, a 1-minute schedule, looping until empty | `supabase/functions/send-notification-emails/index.ts` | About 4–8x faster ticket-email drain after sell-outs | S |
| P2 | Replace message and notification polling with Realtime first and polling as fallback (60–120 s) | `src/portal/MessagesPanel.jsx`, `useNotifications.js` | Background request rate down about 5–10x per portal user | S |
| P2 | `pg_trgm` plus GIN indexes for admin search, and `count: 'planned'` on large lists | new migration, `src/admin/api.js` | Search stays sub-100 ms at 100k+ rows (estimate) | S |
| P2 | RLS initPlan pattern `(select has_permission(...))` on hot tables (`bookings`, `tickets`, `notifications`, `messages`) | new migration | Lower CPU per list query. Benchmark first with `explain analyze`. | M |
| P2 | Batch ticket resend through one RPC that enqueues outbox rows | `src/admin/components/Bookings.jsx:401` | Bulk resend changes from N function calls to 1 | S |
| P3 | Short-TTL caching for public read models (upcoming events, `public_artists`, CMS) with SWR in the client, or a CDN-cached JSON snapshot regenerated on publish | `src/hooks/useContent.js`, `useEvents.js` | Removes most anonymous DB reads | M |
| P3 | Load-test the sell-out path (k6 against a staging project) to replace the estimates in §9 | new `scripts/load/` | Real numbers for capacity planning | M |
| P3 | Choose Supabase compute size and PITR plan from the load test. Consider a read replica for reports. | Supabase dashboard | Headroom for launch traffic | S |
