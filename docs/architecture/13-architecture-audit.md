# 13 — Architecture Audit

This is the formal architecture, security and operability audit of Tangy World. It consolidates and de-duplicates the security audit with the database, backend, frontend and infrastructure analyses into one numbered findings register. Each finding has a severity, a category, file-level evidence, its impact, a recommendation and an effort estimate. The audit found **no CRITICAL issues**. The database layer is well hardened: RLS is on all 63 tables, payment RPCs are service-role only, pricing is server-side, and there are 35 SQL test suites. The highest risks are a payment edge case that can double-charge (H-01) and operational readiness: the production deploy is broken, there is no CI, and backups are undocumented. One finding, the unrestricted `partner-avatars` bucket, was fixed in 0047 before the production apply and is listed as **FIXED**.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

## Contents

1. [Scope and method](#1-scope-and-method)
2. [Severity summary](#2-severity-summary)
3. [Findings table](#3-findings-table)
4. [Detailed findings: HIGH](#4-high)
5. [Detailed findings: MEDIUM](#5-medium)
6. [Detailed findings: LOW](#6-low)
7. [Detailed findings: INFORMATIONAL](#7-informational)
8. [Strengths](#8-strengths)
9. [Corrections to earlier notes](#9-corrections-to-earlier-notes)

Related: [Performance and scalability](12-performance-and-scalability.md) · [Future recommendations](14-future-recommendations.md) · [Database](05-database-architecture.md)

---

## 1. Scope and method

| Item | Detail |
|---|---|
| Repository | `/Users/malaparajukomaltej/tangy world`, branch `feature/performance-seo-analytics`, HEAD `aa86d50` plus the working tree (0047 bucket fix, untracked preflight/postcheck/rollback files) |
| Method | Code reading. Migration replay analysis (0001–0049). `git ls-files` secret scan. `npx oxlint src` (65 warnings, 0 errors). `npx vite build` (wrote only `dist/`). GitHub deployment-status queries. |
| Operational context | Production DB: migrations 0046–0049 were reported applied by the user on 2026-12-10. Edge Functions: not deployed (404 on 2026-11-11), secrets not set. `LAUNCH_MODE` on: public booking, accounts and portals show "Coming soon". Frontend: Vercel, where the last successful production deploy is `e491d04`. |
| Severity scale | **CRITICAL**: exploitable now, or data or money loss at scale. **HIGH**: likely money or customer impact, or a launch blocker. **MEDIUM**: real risk needing a planned fix. **LOW**: hygiene or defence-in-depth. **INFORMATIONAL**: context, no direct risk. |
| Effort | **S**: under 1 day · **M**: 1–5 days · **L**: more than 1 week |
| Not in scope | Live penetration testing. Supabase dashboard settings that cannot be seen from the repo (PITR plan, Auth rate limits, SMTP). Razorpay dashboard. |

---

## 2. Severity summary

| Severity | Open | Fixed | Total |
|---|---|---|---|
| CRITICAL | 0 | 0 | 0 |
| HIGH | 3 | 0 | 3 |
| MEDIUM | 14 | 1 (M-01) | 15 |
| LOW | 21 | 0 | 21 |
| INFORMATIONAL | 7 | 0 | 7 |
| **Total** | **45** | **1** | **46** |

| Category | Findings |
|---|---|
| security | M-01 (fixed), M-02, M-03, M-04, M-06, M-11, L-01, L-02, L-03, L-04, L-11, L-13, L-16, L-18, I-05 |
| reliability | H-01, H-02, H-03, M-05, M-12, M-13, M-14, M-15, L-12, L-15, L-17 |
| testing | M-07, M-09 |
| scalability | M-08, L-19, L-21, I-03 |
| technical debt | M-10, L-09, L-10, I-02 |
| duplication | L-05, L-07 |
| unused code | L-06, L-20, I-01, I-06 |
| observability | L-08, L-14 |
| inconsistency | I-07 |
| single point of failure / coupling | I-04 |

---

## 3. Findings table

| ID | Severity | Category | Title | Evidence (file:line) |
|---|---|---|---|---|
| H-01 | HIGH | reliability | Paying a superseded (expired) checkout is confirmed as a late payment, which creates a second booking and a double charge | `supabase/migrations/0027_waitlist.sql:470-471`, `0037_one_pending_hold_per_account.sql:192` |
| H-02 | HIGH | reliability | Production frontend is stuck: the deploy of `main` failed, live is `e491d04` with no security headers, and Edge Functions are not deployed | GitHub deployment statuses (`cbd1151` failure), `vercel.json` on `main`, `docs/OPERATIONS.md` |
| H-03 | HIGH | reliability | No documented backups, PITR or restore drill for a payments database whose rollbacks drop data | `supabase/production-bootstrap/README.md`, `supabase/rollbacks/*.down.sql` |
| M-01 | MEDIUM · **FIXED** | security | `partner-avatars` public bucket had no size or MIME limit (fixed in 0047 before production apply) | `supabase/migrations/0047_partner_profiles.sql:143-144` |
| M-02 | MEDIUM | security | Console sign-in keeps a password fallback, and there is no MFA for admin roles | `src/admin/AdminGate.jsx:36,101` |
| M-03 | MEDIUM | security | Team-review shared password is compiled into review bundles, and the seeding guard cannot recognise production | `src/config/teamReview.js:10`, `scripts/demo-data.sh:25-27` |
| M-04 | MEDIUM | security | Booking owner can `force` unlimited ticket-email resends, and no Edge Function has rate limiting | `supabase/functions/send-ticket-email/index.ts:39,65` |
| M-05 | MEDIUM | reliability | Razorpay webhook event names and payload shape have not been checked against live payloads | `supabase/functions/razorpay-webhook/index.ts:25-33` |
| M-06 | MEDIUM | security | Edge Functions import floating `supabase-js@2` from esm.sh, with no import map or lockfile | `supabase/functions/razorpay-create-order/index.ts:11` (8 esm.sh imports) |
| M-07 | MEDIUM | testing | No CI: lint, SQL, Node and e2e suites never gate a merge or deploy | no `.github/`, `amplify.yml:16-17`, `package.json` scripts |
| M-08 | MEDIUM | scalability | Entry chunk is 638 kB (190 kB gzip), and admin/portal modules are preloaded on the public landing page | `dist/index.html` (19 modulepreloads), `src/App.jsx:168-177`, `vite.config.js:150` |
| M-09 | MEDIUM | testing | Three DB suites fail between 18:30 and 24:00 UTC (UTC `current_date` vs the Asia/Kolkata cutoff) | `supabase/tests/admin_system.test.sql:95`, `0038_no_booking_after_event_date.sql:37` |
| M-10 | MEDIUM | technical debt | Mock and demo content is served on production paths (archive, assistant transcript, demo routes) | `src/pages/ArchivePage.jsx:6`, `src/services/aiSupportService.js`, `src/App.jsx:440-446` |
| M-11 | MEDIUM | security | Dual permission layer: 38 policies use `is_admin()`/`is_staff_or_admin()`, so revoking a permission does not revoke table access | `0002_*.sql:30-94`, `0017_admin_system.sql:75` |
| M-12 | MEDIUM | reliability | No `supabase/config.toml`, so `verify_jwt` depends on remembering CLI flags at deploy time | missing `supabase/config.toml`, `docs/OPERATIONS.md:114-117` |
| M-13 | MEDIUM | reliability | No migration creates the outbox-drain cron caller. Email delivery depends on a manual scheduler. | `0020_*.sql:2020-2027` (only `run_platform_jobs`), `docs/OPERATIONS.md` §2a |
| M-14 | MEDIUM | reliability | A single global React error boundary: any render error blanks the whole app | `src/main.jsx:27`, `src/components/AppErrorBoundary.jsx:8` |
| M-15 | MEDIUM | reliability | Waitlist re-join fails: the 0001 `unique (event_id, email)` was never dropped | `0001_schema.sql:124`, `0044_*.sql:47-48` |
| L-01 | LOW | security | Cron and service-key check uses non-constant-time `===` with no minimum secret length | `supabase/functions/send-notification-emails/index.ts:47` |
| L-02 | LOW | security | `send-approval-email` escapes only `<`. Email functions authorise by role string rather than `has_permission`. | `supabase/functions/send-approval-email/index.ts:35,115` |
| L-03 | LOW | security | CSP has `style-src 'unsafe-inline'` and a wildcard `*.supabase.co` in `connect-src` | `deploy/security-headers.mjs:16,21` |
| L-04 | LOW | security | Raw backend error text is shown to users (sign-up, invite) | `src/context/UserAuthContext.jsx:121`, `supabase/functions/admin-invite-user/index.ts:61` |
| L-05 | LOW | duplication | Duplicate, weaker ICS exporter with no newline escaping | `src/artist/portal/pages/CalendarPage.jsx:11` vs `src/lib/ics.js:11` |
| L-06 | LOW | unused code | Unused dependencies (6× `@fullcalendar/*`, `tailwind-merge`). Package is named `temp-app` and has no `test` script. | `package.json:2,13-18,32` |
| L-07 | LOW | duplication | Four UI kits. Two auth contexts, each with its own `onAuthStateChange` listener. | `src/admin/ui.jsx`, `src/artist/portal/kit.jsx`, `src/context/UserAuthContext.jsx:73`, `src/artist/contexts/AuthContext.jsx:58` |
| L-08 | LOW | observability | Edge Functions log only to the console. No error tracking or alerting beyond webhook failures. | `supabase/functions/razorpay-create-order/index.ts:169,213,251` |
| L-09 | LOW | technical debt | 65 lint warnings, including 8 `jsx-key` and 1 `exhaustive-deps` | `src/admin/pages/ApplicationsPage.jsx:131-153`, `src/hooks/useGSAPContext.js:21` |
| L-10 | LOW | technical debt | Preflight, postcheck and rollback files for 0046–0049 are untracked in git | `supabase/preflight/0046…0049_*`, `supabase/rollbacks/0046…0049_*.down.sql` |
| L-11 | LOW | security | `event_member_kind(event, uid)` is anon-executable and does not check `p_uid`, so it leaks membership | `0018_*.sql:125`, `0035_*.sql:252-283` |
| L-12 | LOW | reliability | `bookings.razorpay_order_id` is not unique, and `settle_payment` picks an arbitrary row | `0007_payments.sql:16`, `0027_waitlist.sql:440+` |
| L-13 | LOW | security | `event_artists` is world-readable, including the line-ups of draft events | `0002_*.sql:51` |
| L-14 | LOW | observability | Role and `is_active` changes made through direct `profiles` writes are not audited | `0002_*.sql:31`, `0030_*.sql:294-330` |
| L-15 | LOW | reliability | The verify path calls `settle_payment` with `p_amount_paise: null`, so no amount check is made there | `supabase/functions/razorpay-verify-payment/index.ts:78` |
| L-16 | LOW | security | Ticket email HTML does not escape the event name or venue | `supabase/functions/_shared/ticketEmail.ts:70` |
| L-17 | LOW | reliability | The approval email is triggered only from the admin's browser, and no rejection email exists | `src/admin/pages/ApplicationsPage.jsx:98,109,258`, `supabase/functions/send-approval-email/index.ts` |
| L-18 | LOW | security | 99 SECURITY DEFINER RPCs (including write RPCs) remain EXECUTE-able by `anon`, guarded only internally | `0035_*.sql:267-283` |
| L-19 | LOW | scalability | Admin search uses wildcard `ilike` with no `pg_trgm` index | `0048_admin_search_people.sql:36,40,50` |
| L-20 | LOW | unused code | Dead code: about 14 `isMockAuth` branches, 5 unreachable service modules, `ArtistProtectedRoute`, 15 empty page folders | `src/config/auth.js:12`, `src/services/eventService.js`, `src/artist/components/ArtistProtectedRoute.jsx` |
| L-21 | LOW | scalability | 10 videos (about 31 MB) are bundled into `_app/` **and** copied to `media/`, giving a 99 MB `dist/` | `src/assets/videos/*`, `src/components/tv/playlist.js` |
| I-01 | INFO | unused code | Legacy artefacts: `tangy-world.html` (46 KB) and Azure `public/staticwebapp.config.json` | repo root, `public/` |
| I-02 | INFO | technical debt | 15 source files of 445–667 lines mix data, state and UI. `App.jsx` is 601 lines. | `src/admin/pages/EventDetailPage.jsx`, `src/App.jsx` |
| I-03 | INFO | scalability | Sequential bulk ticket resend, and an N+1 in the Media Library storage listing | `src/admin/components/Bookings.jsx:401-406`, `src/admin/components/MediaLibrary.jsx:19-21` |
| I-04 | INFO | coupling / SPOF | Single Supabase project for DB, Auth, Storage, Functions and Realtime. Cron, secrets and webhook are configured by hand. | `docs/OPERATIONS.md`, `docs/RECOVERY.md` |
| I-05 | INFO | security | `setting_number()` and `is_private_conversation()` are anon-callable and bypass RLS for non-secret data | `0020_*.sql:44`, `0034_*.sql:963` |
| I-06 | INFO | unused code | Orphaned trigger functions `flag_late_payment` and `prevent_artist_media_self_approval` | `0026_*.sql:348`, `0020_*.sql:290-295` |
| I-07 | INFO | inconsistency | Docs disagree about what is live (`tangy-world.vercel.app` vs prototype `tangy-two.vercel.app`) | `docs/RECOVERY.md`, `PRODUCTION_STATUS.md` |

Note on file names: `0002_*.sql`, `0018_*.sql` and similar stand for the single migration with that number in `supabase/migrations/`.

---

## 4. HIGH

### H-01 — Paying a superseded checkout creates a second confirmed booking (double charge)
- **Category:** reliability (payments) · **Effort:** M
- **Evidence**
  - `0037_one_pending_hold_per_account.sql:192`: `update bookings set status = 'expired', expired_at = now() where id = v_existing.id;` The old Razorpay order is still payable.
  - `0027_waitlist.sql:470-471` (current `settle_payment`): `elsif v_booking.status in ('expired', 'failed') then v_late := true;` If seats are free, the expired booking is confirmed, without checking for the same user's other booking for the event. `PRODUCTION_STATUS.md:105` acknowledges this.
- **Impact.** A user with two tabs, or a stale Razorpay modal, pays both orders. Both bookings confirm, two ticket sets are issued, seats are consumed twice, and a manual refund is needed. Both `razorpay-verify-payment` and `razorpay-webhook` route to this function.
- **Recommendation.**
  1. In `settle_payment`, when `v_late` is set and the booking was superseded (audit `booking.superseded`), look up another `pending`/`confirmed` booking with the same `user_id` and `event_id`. If one exists, set `needs_review` and notify `payments.view`, and do not confirm.
  2. Optionally cancel the superseded Razorpay order through the Orders API when 0037 replaces a hold.
  3. Add a SQL test: "pay the old order after replacement → needs_review".

### H-02 — Production frontend is in an unknown or broken state
- **Category:** reliability · **Effort:** M
- **Evidence.**
  - GitHub deployment statuses for `komalrubyjane/tangy-world`: the production deploy of `main` HEAD `cbd1151` (2026-10-04) is **failure**, and the last success is `e491d04`. `main`'s `vercel.json` contains only the SPA rewrite: no CSP and no HSTS.
  - Edge Functions are not deployed (404) and secrets are not set (`docs/OPERATIONS.md`, `PRODUCTION_STATUS.md`).
- **Impact.** The hardening on this branch is not live: security headers, build guards, launch mode and monitoring. Fixes cannot ship through the normal path. A likely cause (not confirmed from Vercel logs) is `assertBackendConfigured` in `build-guards.js`, which fails the build because `VITE_SUPABASE_URL`/key are unset in Vercel.
- **Recommendation.** Pick one host for the launch (the AWS cut-over is planned). Set the `VITE_*` env vars and verify a green build of this branch. Deploy the functions with `config.toml` (M-12). Then run the post-deploy checks in `docs/AWS_DEPLOYMENT.md`.

### H-03 — No documented backups, PITR or restore drill
- **Category:** reliability · **Effort:** S (decision) to M (drill)
- **Evidence.** `supabase/production-bootstrap/README.md`: "Take a database backup first and stop at the first error." That is the only backup mention. Several rollbacks drop tables or columns (0020, 0023, 0024 `.down.sql`).
- **Impact.** The database holds bookings, payments, tickets and the audit log, and migrations are applied by hand. Without PITR and a tested restore, a bad manual migration or operator error could lose payment records.
- **Recommendation.** Enable PITR on the Supabase plan (or at least confirm daily backups and their retention). Document the RPO and RTO in `docs/OPERATIONS.md`. Run a restore drill into a scratch project and compare it with `supabase/ops/schema_fingerprint.readonly.sql` and `scripts/compare-schema-fingerprint.mjs`.

---

## 5. MEDIUM

### M-01 — `partner-avatars` bucket was unrestricted public hosting — **FIXED**
- **Category:** security · **Status:** found in this audit, **fixed in 0047 before the production apply** (2026-12-10)
- **Evidence (now).** `0047_partner_profiles.sql:143-144`: `values ('partner-avatars', 'partner-avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])`. That is 5 MB, images only, and no SVG.
- **Residual.** Any authenticated account (not only approved sponsors and venues) may still upload images of up to 5 MB to its own folder. This is acceptable for avatars.
- **Follow-up.** Verify the limits in production with `supabase/preflight/0047_partner_profiles_postcheck.sql`, check 11 ("partner-avatars bucket: public, 5 MB limit, images only (no SVG)"). Commit the fixed migration, which is currently a working-tree modification.

### M-02 — Password fallback and no MFA on the console
- **Category:** security · **Effort:** M
- **Evidence.** `src/admin/AdminGate.jsx:36` says "Password sign-in stays available as a fallback for…", and `:101` holds the `'Use password instead'` toggle. There are no `mfa`, `aal2` or `totp` matches in `src/` or the migrations.
- **Impact.** `super_admin`/`admin` accounts (roles, payments, PII exports) are protected by a single factor.
- **Recommendation.** Remove the password path once the OTP template is verified. Require Supabase TOTP MFA (`aal2`) for console roles, enforced in `has_permission()` with `auth.jwt()->>'aal' = 'aal2'`.

### M-03 — Review-mode password in the bundle; demo seeding cannot detect production
- **Category:** security · **Effort:** S
- **Evidence.** `src/config/teamReview.js:10`: `export const TEAM_REVIEW_PASSWORD = TEAM_REVIEW_MODE ? import.meta.env.VITE_TEAM_REVIEW_PASSWORD : undefined;`. `scripts/demo-data.sh:25-27` accepts any `https://*.supabase.co` URL. Mitigation: `build-guards.js` disables review mode in production builds, and this audit's build contained no review strings.
- **Impact.** Anyone who loads a review deployment can sign in as `super_admin` on that project. Pointing `.env.review.local` at production would seed published credentials into production.
- **Recommendation.** Put host-level password protection on review deployments. Have `demo-data.sh` refuse production project refs, or require a `system_settings` marker row.

### M-04 — Unlimited forced ticket-email resends; no Edge rate limiting
- **Category:** security (abuse) · **Effort:** S
- **Evidence.** `send-ticket-email/index.ts:39`: `const { booking_id, force } = await req.json();` and `:65`: `if (booking.ticket_email_status === 'sent' && !force)`. The `force` flag is honoured for the booking owner.
- **Impact.** A customer can loop the call and exhaust the Resend quota, which blocks every ticket and notification email and damages sender reputation.
- **Recommendation.** Allow `force` only for admin or assigned staff. Add a per-booking cooldown (429) and a small per-user counter table for Edge Functions.

### M-05 — Webhook payload handling not verified against live Razorpay
- **Category:** reliability · **Effort:** S
- **Evidence.** `razorpay-webhook/index.ts:25-33` asks the reader to verify "`event_id` extraction and the exact event names … against the current Razorpay webhook payload reference before going live".
- **Impact.** If field paths differ, captured payments are never settled, or are recorded as permanent failures, so customers pay and get no tickets.
- **Recommendation.** Capture test-mode deliveries for `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`. Add them as fixtures to `scripts/test-webhook-payments.mjs`. Remove the caveat.

### M-06 — Unpinned esm.sh imports in Edge Functions
- **Category:** security (supply chain) · **Effort:** S
- **Evidence.** `razorpay-create-order/index.ts:11`: `import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';`. There is no `deno.json`, `import_map.json` or `deno.lock` under `supabase/functions/`.
- **Impact.** Code that holds the service-role key and Razorpay secrets can pick up a different 2.x build on each cold start or deploy. Builds are not reproducible, and esm.sh availability becomes a boot dependency.
- **Recommendation.** Use `npm:@supabase/supabase-js@2.x.y` with an exact version through `deno.json`, and commit `deno.lock`.

### M-07 — No CI
- **Category:** testing · **Effort:** M
- **Evidence.** There is no `.github/`, and GitHub Actions has 0 workflows on both repositories. `amplify.yml:16-17` runs only `generate-host-config.mjs --check` and `npm run build`. `package.json` has no `test` script.
- **Impact.** 35 SQL suites (about 1,275 assertions), 12 Node scripts (about 323 checks) and 21 e2e suites exist, but none of them gates a change. Regressions in RLS, pricing or payments can ship.
- **Recommendation.** Add a GitHub Actions pipeline: oxlint, the `node scripts/test-*.mjs` scripts, `vite build` with a size budget, DB suites on `supabase start` or `scripts/test-db-local.sh` with `PGTZ=Asia/Kolkata`, and optional nightly e2e. See [14](14-future-recommendations.md).

### M-08 — Large entry chunk, with admin code on public pages
- **Category:** scalability (frontend performance) · **Effort:** M
- **Evidence.** The build prints `dist/_app/index-DTvJAz-f.js 637.90 kB │ gzip: 190.23 kB`. `dist/index.html` preloads `rbac`, `ui`, `api`, `portalApi`, `useNotifications` and `NotificationBell`.
- **Impact.** Slower TTI and LCP on mobile, and admin code shipped to anonymous visitors.
- **Recommendation.** See [12 §14](12-performance-and-scalability.md#14-recommendations): lazy home sections, a signed-in-only bell, vendor chunking and a CI size budget.

### M-09 — Time-zone flake in DB tests
- **Category:** testing · **Effort:** S
- **Evidence.** `0038_no_booking_after_event_date.sql:37` compares against `(p_at at time zone coalesce(nullif(p_timezone,''), 'Asia/Kolkata'))::date`. `admin_system.test.sql:95` seeds `'Test Night A', current_date, …`. No script sets `PGTZ` (`grep PGTZ scripts/*.sh` is empty).
- **Impact.** `admin_system`, `named_group_checkin` and `operations_platform` fail from 18:30 to 24:00 UTC, which will make CI flaky.
- **Recommendation.** Seed with `(now() at time zone 'Asia/Kolkata')::date + 1`, as `artist_portal.test.sql:194` already does. Also export `PGTZ=Asia/Kolkata` in `scripts/test-db*.sh`.

### M-10 — Mock and demo content in production paths
- **Category:** technical debt · **Effort:** M
- **Evidence.** `src/pages/ArchivePage.jsx:6` imports `data/mock/archive`. The public "Tangy Assistant" uses `src/services/aiSupportService.js` (a keyword matcher over about 26 canned answers, labelled "not a trained AI") and `messageService.js` (a localStorage transcript). `src/App.jsx:440-446` registers `/demo-admin*` and `/demo/*`, and the production build emits `DemoAdminLogin`, `DemoControlRoom`, `DemoRoleDashboard` and `DemoArtistDashboard` chunks. Activation is blocked by the `vite.config.js` `define`.
- **Impact.** Static mock content is presented as the real archive. It also makes it harder to see which code paths persist data, enlarges the bundle, and raises the risk that a flag flip re-enables fake paths.
- **Recommendation.** Move archive and museum content into the CMS tables (0028). Delete `src/pages/demoAdmin`, `DemoAdminContext` and `config/demoAdmin.js` (their headers say they are safe to delete). Keep the assistant, but say clearly that it is rule-based. See the optional LLM design in [14](14-future-recommendations.md).

### M-11 — Dual permission layer (role helpers vs `has_permission`)
- **Category:** security / inconsistency · **Effort:** M–L
- **Evidence.** 38 policies (34 on tables and 4 on `storage.objects`) use `is_admin()` / `is_staff_or_admin()`. For example, `0002:31` has `create policy "profiles: admin update all" on profiles for update using (is_admin());`. `is_staff_or_admin()` has been an alias of `is_admin()` since `0017:75`.
- **Impact.** Revoking e.g. `events.manage` or `bookings.view_all` from `admin` through `set_role_permission` does not remove the table access. The permission matrix shown to super admins overstates what it controls.
- **Recommendation.** Write a migration that rewrites the 38 policies to `has_permission('<specific>')`, with tests that revoke each permission and assert denial. Then make the matrix authoritative.

### M-12 — `verify_jwt` controlled only by deploy flags
- **Category:** reliability · **Effort:** S
- **Evidence.** `supabase/config.toml` does not exist. `docs/OPERATIONS.md:114` uses `supabase functions deploy send-notification-emails --no-verify-jwt`, and `:117` says "`--no-verify-jwt` is required".
- **Impact.** A routine redeploy without the flag makes the gateway reject Razorpay webhooks and the scheduler with 401. Payments stop settling and emails stop draining.
- **Recommendation.** Commit `supabase/config.toml` with `[functions.razorpay-webhook] verify_jwt = false` and `[functions.send-notification-emails] verify_jwt = false`, and `true` for the other five.

### M-13 — Outbox drain cron is not provisioned
- **Category:** reliability · **Effort:** S
- **Evidence.** Migrations create only `tangy-platform-jobs` and `tangy-log-expired-access` (`0020:2020-2027`, 0018). The HTTP job that calls `send-notification-emails` with `x-cron-secret` must be created by hand (`docs/OPERATIONS.md` §2a).
- **Impact.** Notification and ticket emails queue up indefinitely if the step is forgotten. Only the best-effort browser call to `send-ticket-email` delivers tickets.
- **Recommendation.** Write a migration or deploy script that creates the `pg_cron` + `pg_net` job, reading the secret from Supabase Vault. Add an alert when the oldest `queued` row is more than 10 min old (`supabase/ops/scheduled_jobs_and_email.readonly.sql`).

### M-14 — Single global error boundary
- **Category:** reliability · **Effort:** S
- **Evidence.** `src/main.jsx:27`: `<AppErrorBoundary>` is the only boundary (`src/components/AppErrorBoundary.jsx:8`). There are no route-level boundaries and no `errorElement`.
- **Impact.** A render error in any widget, such as one admin table, replaces the entire app with the error screen, including navigation.
- **Recommendation.** Add boundaries around the route outlet in `App.jsx`, the `AdminShell` outlet, the portal and artist shells, and the home sections. Reuse `reportError` for each.

### M-15 — Waitlist re-join fails with a unique violation
- **Category:** reliability (functional bug) · **Effort:** S
- **Evidence.** `0001_schema.sql:124` declares `unique (event_id, email)` on `waitlist`, and no migration drops it (0027 drops only the quantity, status and offer checks). `0044:47-48` always does `insert into waitlist (event_id, user_id, name, email, …)`.
- **Impact.** A person whose earlier entry for the event was left, expired or converted cannot join again, even though `expire_waitlist_offers` tells them they can.
- **Recommendation.** Drop `waitlist_event_id_email_key` (the active-entry partial index `waitlist_one_active_per_user` already prevents duplicates), or re-activate the old row. Add a test.

---

## 6. LOW

| ID | Evidence excerpt | Impact | Recommendation | Effort |
|---|---|---|---|---|
| L-01 | `send-notification-emails/index.ts:47`: ``auth === `Bearer ${serviceRoleKey}` \|\| (cronSecret && req.headers.get('x-cron-secret') === cronSecret)`` | Theoretical timing side channel. A 1-character `CRON_SECRET` would be accepted. | Use `requireSecret('CRON_SECRET')` and `timingSafeEqual` from `_shared/crypto.ts` | S |
| L-02 | `send-approval-email/index.ts:35`: `const safeName = name.replace(/</g, '&lt;');`. `:115` authorises via `['admin','super_admin'].includes(...)`. | Low XSS risk in email. Authorisation can drift from the DB permission model. | Reuse `esc()` from `_shared/email.ts`. Authorise with `rpc('has_permission')` under the caller's JWT. | S |
| L-03 | `deploy/security-headers.mjs:16` `'unsafe-inline'`. `:21` `'https://*.supabase.co'` | Inline-style injection is possible. Exfiltration to any Supabase project. | Pin `connect-src` to the project host. Plan hashed styles or `style-src-attr`. | S |
| L-04 | `UserAuthContext.jsx:121`: `setAuthError(error.message);` | Minor information disclosure and inconsistent UX | Map to friendly messages, like `friendlySignInError` | S |
| L-05 | `CalendarPage.jsx:11`: ``const esc = (t) => String(t).replace(/[,;\\]/g, …)`` | A newline in a title injects ICS properties | Use `src/lib/ics.js` | S |
| L-06 | `package.json:13-18` `@fullcalendar/*`, `:32` `tailwind-merge`. `:2` `"name": "temp-app"` | Install size and audit surface | `npm rm` the 7 packages, rename the package, add a `test` script | S |
| L-07 | `src/admin/ui.jsx` (577 lines), `src/artist/portal/kit.jsx`, `src/pages/dashboards/portal/PortalUI.jsx`. Two `onAuthStateChange` listeners. | Inconsistent UI and accessibility. Duplicate profile fetches on every auth event. | Converge on `src/admin/ui.jsx`. Derive the artist context from `UserAuthContext`. | M |
| L-08 | `razorpay-create-order/index.ts:169`: `console.error(...)` (18 `console.error` across the functions) | Payment-creation failures are invisible | Structured logs with a request id. Sentry Deno or a log drain with 5xx alerts. | M |
| L-09 | oxlint: 41 only-export-components, 15 no-unused-vars, 8 jsx-key, 1 exhaustive-deps | Missing keys cause row-state bugs in admin tables | Fix `jsx-key` and hooks warnings. Make those rules errors in CI. | S |
| L-10 | `git status`: `?? supabase/preflight/0046…0049_*`, `?? supabase/rollbacks/0046…0049_*.down.sql` | Migrations are now in production, but their safety files are not in git | Commit them, together with the modified `0047_partner_profiles.sql` | S |
| L-11 | `0018:125`: `create or replace function event_member_kind(p_event_id uuid, p_uid uuid default auth.uid())`. 0035 §7b revoked only the sibling. | Anon can test whether a known user id is a member of an event | Revoke from anon, or ignore `p_uid` unless the caller is admin | S |
| L-12 | `0007_payments.sql:16`: `create index if not exists bookings_razorpay_order_id_idx on bookings (razorpay_order_id);` | Duplicate order ids would settle an arbitrary booking | Make it a unique partial index (`where razorpay_order_id is not null`) after a duplicate check | S |
| L-13 | `0002:51`: `create policy "event_artists: public read" on event_artists for select using (true);` | Draft line-ups (ids only) are readable | Restrict to published events, or go through `public_artists` joins | S |
| L-14 | `0002:31` `profiles: admin update all … using (is_admin())`. There is no audit trigger on `profiles`. | Role and `is_active` changes can bypass `admin_set_user_role` and its `audit_write` | Add an audit trigger on changes to `profiles.role` and `is_active`, or revoke direct updates of those columns | S |
| L-15 | `razorpay-verify-payment/index.ts:78`: `p_amount_paise: null, p_source: 'verify'` | The amount is checked only on the webhook path | Fetch the payment from the Razorpay API, or compare the order amount, before settling | S |
| L-16 | `_shared/ticketEmail.ts:70`: `<strong>Venue:</strong> ${event?.venue \|\| '—'}` | Admin-controlled HTML is injected into customer email | Wrap with `esc()` | S |
| L-17 | `ApplicationsPage.jsx:98,109,258` invoke `send-approval-email` after the approve RPC | If the admin's browser fails, no email is sent. Rejected applicants get none. | Enqueue approval and rejection into `email_outbox` from the `approve_*`/`reject_*` RPCs | M |
| L-18 | `0035:267-283` deliberately keeps anon EXECUTE on 99 SD RPCs (e.g. `admin_set_user_role`, `admin_record_refund`) | A single missed internal check in a future change would be reachable unauthenticated | Revoke anon from console and write RPCs. Add a test that lists anon-executable functions against an allowlist. | M |
| L-19 | `0048:50`: `and (p.full_name ilike q or p.email ilike q)` | Sequential scans at scale | `pg_trgm` plus GIN indexes | S |
| L-20 | `src/config/auth.js:12`: `export const isMockAuth = false;`, referenced in 7 files. `services/{event,booking,waitlist,assignment,assignmentRequest}Service.js` are unreachable. 15 empty `src/pages/*` folders. | Review cost and confusion | Delete them | S |
| L-21 | Build: `dist/_app/Video-63639-*.mp4` and `dist/media/background-video/Video-63639.mp4` (6.4 MB each) | About 31 MB duplicated. Large deploys. | Serve video only from `/media` or a media CDN | S |

---

## 7. INFORMATIONAL

| ID | Detail | Suggestion |
|---|---|---|
| I-01 | `tangy-world.html` (46,397 bytes) at the repo root is referenced only in a comment (`src/App.jsx:450`). `public/staticwebapp.config.json` (Azure) is copied into `dist/` and served publicly. | Delete both once AWS is the only host (`docs/AWS_DEPLOYMENT.md` §9) |
| I-02 | Largest files: `EventDetailPage.jsx` 667, `PortalSections.jsx` 664, `TangyDiary.jsx` 621, `App.jsx` 601, `admin/ui.jsx` 577, `DashboardPage.jsx` 570 lines. About 42.3k lines across 355 files. | Split `App.jsx` into `routes/*`. Extract data hooks from `BookingPage.jsx` and `PatronDashboard.jsx`. |
| I-03 | `Bookings.jsx:401-406` resends sequentially. `MediaLibrary.jsx:19-21` makes one storage `list` per folder. | See [12 §8](12-performance-and-scalability.md#8-api-performance-and-n1-risks) |
| I-04 | One Supabase project hosts everything. Cron, secrets, the Razorpay webhook URL, the Auth redirect URLs and the Resend domain are set by hand in dashboards. | A staging project, plus scripted provisioning |
| I-05 | `setting_number(key, default)` reads any numeric `system_settings` value. `is_private_conversation(uuid)` reveals a conversation's type. | Revoke from anon when convenient |
| I-06 | Trigger functions `flag_late_payment` (0026:348) and `prevent_artist_media_self_approval` (0020:290-295) are no longer attached | Drop them in a cleanup migration |
| I-07 | `docs/RECOVERY.md` and `PRODUCTION_STATUS.md` say the public site may serve the prototype `tangy-two.vercel.app` (repo `komalrubyjane/tangy`). GitHub shows a `tangy-world.vercel.app` project. **Unverified.** | Settle this at the DNS cut-over, and update the docs |

---

## 8. Strengths

| Area | Evidence |
|---|---|
| **RLS everywhere** | All 63 tables have `enable row level security`, including the internal `_security_0035_function_acl` (`0035:56`). 198 policies. |
| **SECURITY DEFINER hygiene** | All 205 SD functions set `search_path = public`. 0035 revoked PUBLIC execute on trigger and definer functions. Payment RPCs are service-role only: `0027:508-509` `revoke execute on function settle_payment(...) from public, anon, authenticated;` |
| **Server-side pricing** | `razorpay-create-order/index.ts:129` `p_amount: null, // priced by the database`. `booking_quote()` computes totals. `settle_payment` compares the paid amount on the webhook path (`0027:466`). |
| **Overselling impossible by construction** | Event row `FOR UPDATE`, a per-account advisory lock, the `bookings_one_active_hold` partial unique index and a consistent lock order (event, then booking). Correctness is tested by `scripts/test-concurrency.sh` and `test-pending-holds-concurrency.sh`. |
| **Payment verification** | HMAC-SHA256 with constant-time compare (`_shared/crypto.ts:9-14`). Webhook signature checked over the raw body before parsing (`razorpay-webhook/index.ts:59-63`). Idempotent `payment_webhook_events.event_id` unique. Retryable vs permanent failures, with `record_webhook_failure` alerts. |
| **Idempotent email** | `email_outbox.dedupe_key` unique, `FOR UPDATE SKIP LOCKED` claims, at most 5 attempts, reclaim after 10 min |
| **CORS** | Allowlist from `ALLOWED_ORIGINS`/`SITE_URL`, never `*`, fails closed to loopback (`_shared/cors.ts:23-32`) |
| **Build-time guards** | `vite.config.js` `assertNoSecretInBrowserEnv` refuses service-role keys in `VITE_*`. `build-guards.js` defaults unknown hosts to production and compiles out demo and review mode (unit-tested in `scripts/test-build-guards.mjs`). |
| **Privilege escalation guards** | `prevent_role_self_escalation` (0003, 0030). `guard_application_start` (`0035:74-105`). Legacy "anyone can apply" policies dropped (0015, 0025, 0027). `public_artists` writes revoked (0045). `attendee_tickets` masks PII by permission (`0024:258-266`). |
| **XSS and CSV posture** | One `dangerouslySetInnerHTML` (escaped JSON-LD, `src/pages/content/ArtistPage.jsx:159`). `https://`-only profile links enforced by DB checks (`0047:37,43-44`). Formula-safe CSV in `src/admin/csv.js:4-9`. |
| **Security headers** | One source (`deploy/security-headers.mjs`) with a drift check. Strict `script-src`, `object-src 'none'`, `frame-ancestors 'none'`, 2-year HSTS. |
| **Secrets hygiene** | No real secrets in tracked files or history. `.env.example` holds empty values. |
| **Audit trail** | `audit_logs` append-only through a trigger, written only by `audit_write()` (`0017:167-175`). Late payments and reviews are audited. |
| **Migration discipline** | 22+ preflight/postcheck files, 33+ rollbacks, a schema fingerprint compare and a production-bootstrap set with `SHA256SUMS`. 0046–0049 were rehearsed (apply, rollback, re-apply, 35/35 suites) before production. |
| **Test depth** | 35 SQL suites (about 1,275 assertions), 12 Node scripts (about 323 checks), 21 e2e suites (at least 836 checks) |
| **Privacy-aware monitoring** | Sentry `sendDefaultPii: false` with query strings stripped (`src/monitoring/sentry.js:13`). Cookie-less RUM (`rum.js:14`). |
| **Honest AI labelling** | The assistant UI states it is a rule-based guide, not a trained AI. The admin "Tangy AI" page is disabled (`src/admin/aiService.js`, `isConfigured = false`). |

---

## 9. Corrections to earlier notes

| Note claim | Verified state |
|---|---|
| "partner-avatars has no limits" (audit, db notes) | Fixed in the working-tree 0047 (5 MB, images only). Listed as M-01 FIXED. |
| "6 unimported services" (frontend notes) | 5 are unreachable (`eventService`, `bookingService` (mock), `waitlistService`, `assignmentService`, plus `assignmentRequestService`, which only the dead facade imports). `chatService` is live through `conversationService.js`. |
| "54 MB of bundled mp4s" | `dist/media/` is 54 MB (videos plus images). The bundled mp4s in `dist/_app/` total about 31 MB, and the same files are duplicated in `dist/media/`. |
| "34 SQL suites" (audit) | 35 suites (`supabase/tests/`), matching the 2026-12-10 rehearsal (35/35) |
| "Production DB at 0045" | The user reports 0046–0049 were applied on 2026-12-10 |
