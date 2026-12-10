# 14 — Future Recommendations and Roadmap

This is a prioritised, evidence-linked roadmap for taking Tangy World from "built and tested" to "operating safely at launch scale". It turns the findings in [13 — Architecture audit](13-architecture-audit.md) and the bottlenecks in [12 — Performance and scalability](12-performance-and-scalability.md) into three horizons: **Now** (before the AWS cut-over and public launch, when `LAUNCH_MODE` is switched off), **Next** (the first month after launch) and **Later**. Each item gives what to do, why (with finding IDs), how, where in the repo, and the effort (S under 1 day, M 1–5 days, L more than 1 week). Nothing here is implemented yet unless it is marked so.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

## Contents

1. [Starting point](#1-starting-point)
2. [Roadmap at a glance](#2-roadmap-at-a-glance)
3. [Now: before the AWS cut-over and launch](#3-now-before-the-aws-cut-over-and-launch)
4. [Next: first month](#4-next-first-month)
5. [Later](#5-later)
6. [AWS migration plan](#6-aws-migration-plan)
7. [Reference CI pipeline](#7-reference-ci-pipeline)
8. [Optional: AI assistant through an Edge Function proxy](#8-optional-ai-assistant-through-an-edge-function-proxy)
9. [Launch gate checklist](#9-launch-gate-checklist)

Related: [Database](05-database-architecture.md)

---

## 1. Starting point

| Area | State on 2026-12-10 |
|---|---|
| Database | Production Supabase. The user reports 0046–0049 were applied on 2026-12-10 after the rehearsal (preflight, apply, postcheck, rollback, re-apply, 35/35 suites). |
| Edge Functions | 7 written and tested locally. **Not deployed.** No Razorpay, Resend or cron secrets. |
| Frontend | Vercel production is on `e491d04`, because the deploy of `main` `cbd1151` failed. AWS (Amplify or S3 + CloudFront) is planned "within days". Config is on this branch. |
| Launch posture | `LAUNCH_MODE` on (`src/config/launch.js`). Booking, accounts and portals are held. `/sessions` goes to a Google Form. The admin console and check-in are live in code. |
| CI | None. Tests are run by hand. |

---

## 2. Roadmap at a glance

```mermaid
gantt
  title Tangy World roadmap from 2026-12-11
  dateFormat YYYY-MM-DD
  section Now
  Verify partner-avatars limits and commit safety files :n1, 2026-12-11, 1d
  Fix H-01 superseded checkout double charge            :n2, 2026-12-11, 3d
  Backups and PITR decision plus restore drill          :n3, 2026-12-11, 3d
  Pin Edge deps and add config.toml                     :n4, 2026-12-12, 1d
  Deploy Edge Functions and set secrets                 :n5, after n4, 2d
  Outbox drain cron and queue alert                     :n6, after n5, 1d
  Verify Razorpay webhook payloads in test mode         :n7, after n5, 2d
  Restrict ticket email force flag                      :n8, 2026-12-12, 1d
  Minimal CI pipeline                                   :n9, 2026-12-12, 3d
  AWS cut-over and DNS                                  :n10, after n9, 3d
  section Next
  Admin MFA and remove password fallback                :x1, after n10, 4d
  Edge rate limiting                                    :x2, after n10, 3d
  Per-route error boundaries                            :x3, after n10, 2d
  Bundle splitting and size budget                      :x4, after x3, 4d
  Media out of the bundle onto CDN                      :x5, after n10, 3d
  Edge observability and alerts                         :x6, after x2, 3d
  Remove mock, demo and dead code                       :x7, after x4, 4d
  DB fixes waitlist rejoin, order id unique, audits     :x8, after n10, 3d
  section Later
  Unify RBAC on has_permission                          :l1, 2027-01-18, 10d
  Revoke anon EXECUTE on console RPCs                   :l2, after l1, 3d
  Search indexes and RLS initPlan tuning                :l3, 2027-01-18, 4d
  Load test sell-out path                               :l4, 2027-01-25, 4d
  Staging project and scripted provisioning             :l5, 2027-02-01, 10d
  Optional AI assistant via Edge proxy                  :l6, 2027-02-15, 10d
```

Dates are indicative and assume one engineer working through Now in parallel streams. Re-plan after the AWS cut-over.

---

## 3. Now: before the AWS cut-over and launch

| # | What | Why | How | Where | Effort |
|---|---|---|---|---|---|
| N-1 | **Verify the partner-avatars bucket limits in production** | M-01 was fixed in 0047 before the apply. Confirm that production really has the 5 MB, images-only limits. | In the SQL editor, run `supabase/preflight/0047_partner_profiles_postcheck.sql`. Check 11 ("partner-avatars bucket: public, 5 MB limit, images only (no SVG)") must pass. If it fails, re-run section 4 of 0047. | `supabase/preflight/0047_partner_profiles_postcheck.sql:25` | S |
| N-2 | **Commit the preflight, postcheck and rollback files** (and the modified 0047) | L-10. Production now runs 0046–0049, but their safety files exist only on one laptop. | `git add supabase/preflight/004{6,7,8,9}_* supabase/rollbacks/004{6,7,8,9}_*.down.sql supabase/migrations/0047_partner_profiles.sql supabase/README.md`, then commit | `supabase/preflight/`, `supabase/rollbacks/` | S |
| N-3 | **Fix H-01: double charge in `settle_payment`** | H-01. Paying a superseded order confirms a second booking. | New migration `0050_settle_superseded_payment.sql` with a preflight, postcheck and rollback. In `settle_payment`, when `v_late` and another `pending`/`confirmed` booking exists for the same `user_id` + `event_id`, set `payment_status = 'needs_review'`, audit, `notify_permission_holders('payments.view')` and return `needs_review`. Optionally cancel the old Razorpay order in `razorpay-create-order` when a hold is superseded. SQL test: "pay old order after replacement". | `supabase/migrations/0027_waitlist.sql:440-505` (current definition), `supabase/tests/` | M |
| N-4 | **Backups and PITR** | H-03. A payments DB with manual migrations and data-dropping rollbacks. | Enable PITR (or confirm daily backups and their retention) on the Supabase plan. Document the RPO and RTO in `docs/OPERATIONS.md`. Run one restore into a scratch project and compare with `supabase/ops/schema_fingerprint.readonly.sql` and `scripts/compare-schema-fingerprint.mjs`. | Supabase dashboard, `docs/OPERATIONS.md` | S–M |
| N-5 | **Pin Edge Function dependencies and commit `supabase/config.toml`** | M-06, M-12 | Add `supabase/functions/deno.json` with `"@supabase/supabase-js": "npm:@supabase/supabase-js@2.<exact>"` and `qrcode`. Commit `deno.lock`. Add `supabase/config.toml` with `[functions.razorpay-webhook] verify_jwt = false`, `[functions.send-notification-emails] verify_jwt = false`, and `true` for the other five. | `supabase/functions/*/index.ts`, new `supabase/config.toml` | S |
| N-6 | **Deploy the Edge Functions and set the secrets** | H-02, I-04. Nothing server-side is live. | Follow `docs/OPERATIONS.md` §3a from **this branch** (never from `main`; see `docs/RECOVERY.md`). Use `supabase secrets set` for `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `SITE_URL`, `ALLOWED_ORIGINS`, `CRON_SECRET`. Start with Razorpay **test** keys. | `supabase/functions/`, `docs/OPERATIONS.md` | M |
| N-7 | **Outbox drain cron and queue-age alert** | M-13. Emails queue forever without it. | A migration or script that creates `pg_cron` + `pg_net` job `tangy-email-drain` (every minute), POSTing to `/functions/v1/send-notification-emails` with `x-cron-secret` read from Supabase Vault. Monitor with `supabase/ops/scheduled_jobs_and_email.readonly.sql`. Also raise `claim_email_batch` to 100 (see [12 §10](12-performance-and-scalability.md#10-background-processing)). | `supabase/migrations/`, `supabase/functions/send-notification-emails/index.ts` | S |
| N-8 | **Verify the Razorpay webhook against real payloads** | M-05, L-15 | Register the webhook URL in the Razorpay dashboard (test mode). Capture `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`. Add them as fixtures to `scripts/test-webhook-payments.mjs` and remove the caveat at `razorpay-webhook/index.ts:25-33`. In verify, compare the order amount before settling. | `supabase/functions/razorpay-webhook/index.ts`, `razorpay-verify-payment/index.ts:78` | S–M |
| N-9 | **Restrict `force` on ticket emails, and fix the cron compare** | M-04, L-01 | In `send-ticket-email`, honour `force` only for admin or assigned staff. Add a per-booking cooldown (`ticket_email_sent_at > now() - interval '5 minutes'` → 429). In `send-notification-emails`, use `requireSecret` + `timingSafeEqual`. | `supabase/functions/send-ticket-email/index.ts:39-70`, `send-notification-emails/index.ts:47` | S |
| N-10 | **Minimal CI pipeline** | M-07, M-09, L-09 | GitHub Actions on `TangySessions/tangy-sessions` (see [§7](#7-reference-ci-pipeline)): oxlint, `node scripts/test-*.mjs`, `generate-host-config --check`, `vite build`, and DB suites with `PGTZ=Asia/Kolkata`. Also fix the three test seeds to `(now() at time zone 'Asia/Kolkata')::date + 1`. | new `.github/workflows/ci.yml`, `supabase/tests/{admin_system,named_group_checkin,operations_platform}.test.sql` | M |
| N-11 | **AWS cut-over** | H-02, I-01, I-07 | See [§6](#6-aws-migration-plan) | `amplify.yml`, `customHttp.yml`, `deploy/aws/*`, `docs/AWS_DEPLOYMENT.md` | M |
| N-12 | **Protect review deployments** | M-03 | Host-level password on any review build. `scripts/demo-data.sh` refuses the production project ref. | `scripts/demo-data.sh:25-27` | S |

**Exit criteria for Now:**
- A test-mode booking works end to end (hold, pay, webhook, tickets, email) on the AWS host.
- CI is green on the branch.
- The restore drill is documented.
- The 0047 postcheck passes in production.

---

## 4. Next: first month

| # | What | Why | How | Where | Effort |
|---|---|---|---|---|---|
| X-1 | **MFA for admin roles; remove the password fallback** | M-02 | Enable Supabase TOTP MFA. Add an enrol/verify step in `AdminGate`. Require `aal2` for console roles inside `has_permission()` (`coalesce(auth.jwt()->>'aal','aal1') = 'aal2'` when the role is staff, admin or super_admin). Remove the "Use password instead" toggle. | `src/admin/AdminGate.jsx:36,101`, new migration | M |
| X-2 | **Rate limiting on Edge Functions** | M-04 | A small `edge_rate_limits(key, window_start, count)` table and a SECURITY DEFINER `hit_rate_limit(key, max, window)` called from each browser-facing function, keyed by user id (plus IP for `razorpay-create-order`). Combine with CloudFront or WAF rate rules on the static host. | `supabase/functions/_shared/` (new `rateLimit.ts`), new migration | M |
| X-3 | **Per-route error boundaries** | M-14 | Wrap the `<Routes>` outlet in `App.jsx`, the `AdminShell` outlet, the portal and artist shells, and each home section in a boundary that renders an inline `ErrorState` and calls `reportError` | `src/App.jsx`, `src/admin/AdminShell.jsx`, `src/components/AppErrorBoundary.jsx` | S |
| X-4 | **Bundle splitting** | M-08 | Find the chain that pulls `NotificationBell`/`portalApi`/`admin/ui` into the entry (bundle visualiser), then make them lazy behind the signed-in branch. Lazy-load home sections below the fold and the museum modals. Remove the static `contentService` imports from public modules. Add vendor chunking in `vite.config.js` and a CI size budget (entry under 120 kB gzip). | `src/App.jsx:15-24,168-177`, `vite.config.js:150` | M |
| X-5 | **Media through a CDN instead of bundling** | L-21 | Stop importing `src/assets/videos/*`. Reference `/media/background-video/*` (already copied) or a dedicated media bucket behind CloudFront. Add `preload="metadata"` and posters. This removes about 31 MB from every deploy. | `src/components/tv/playlist.js`, video components | S–M |
| X-6 | **Observability for Edge Functions** | L-08 | Structured JSON logger in `_shared/log.ts` (request id, function, user id hash, outcome, latency). Sentry Deno SDK, or a Supabase log drain, with alerts on 5xx rate for `razorpay-create-order` and `razorpay-verify-payment`. Add an uptime check on `/` and a synthetic `OPTIONS` to the functions. | `supabase/functions/_shared/` | M |
| X-7 | **Remove mock, dead and unused code and dependencies** | M-10, L-06, L-20, I-01, I-06 | Delete `src/services/{event,booking,waitlist,assignment,assignmentRequest}Service.js`, the `isMockAuth` branches and `src/config/auth.js`, `src/pages/demoAdmin/*`, `DemoAdminContext`, `config/demoAdmin.js`, `ArtistProtectedRoute`, the 15 empty folders, `tangy-world.html` and `public/staticwebapp.config.json`. `npm rm @fullcalendar/* tailwind-merge`. Rename the package. Move archive and museum content into the CMS tables. | `src/`, `package.json` | M |
| X-8 | **Database correctness fixes** | M-15, L-12, L-14, L-11, L-13 | One migration that: drops `waitlist_event_id_email_key` · adds a unique partial index on `bookings(razorpay_order_id) where razorpay_order_id is not null` (after a duplicate check) · adds an audit trigger on `profiles.role` / `is_active` changes · revokes anon on `event_member_kind` · restricts `event_artists` reads to published events. Each change gets a test. | new migration plus preflight, postcheck and rollback | M |
| X-9 | **Email hardening** | L-02, L-16, L-17 | Use `esc()` in `send-approval-email` and `ticketEmail.ts`. Authorise with `has_permission`. Move approval and rejection emails into `email_outbox` from the `approve_*`/`reject_*` RPCs so they no longer depend on the admin's browser. | `supabase/functions/send-approval-email/index.ts`, `_shared/ticketEmail.ts:70` | M |
| X-10 | **Polling reduction** | [12 §8](12-performance-and-scalability.md#8-api-performance-and-n1-risks) | Realtime first for messages and notifications, with polling at 60–120 s only as a fallback | `src/portal/MessagesPanel.jsx:49,168`, `src/portal/useNotifications.js:7` | S |
| X-11 | **CI: add e2e nightly** | M-07 | A nightly job running `e2e/run.sh` against `supabase start` (needs Chrome, ffmpeg and Mailpit services) | `.github/workflows/nightly.yml` | M |

---

## 5. Later

| # | What | Why | How | Where | Effort |
|---|---|---|---|---|---|
| L-A | **Unify RBAC on `has_permission`** | M-11 | Rewrite the 38 `is_admin()`/`is_staff_or_admin()` policies to specific permissions. Add tests that revoke each permission from `admin` and assert denial. Then retire `is_staff_or_admin()`. | migrations 0002, 0006, 0011–0017 policies (new migration) | L |
| L-B | **Revoke anon EXECUTE on console and write RPCs** | L-18, I-05 | Allowlist the RPCs that anon genuinely needs (`booking_quote`, `event_availability`, public content). Revoke the rest. Add a SQL test that diffs anon-executable functions against the allowlist. | new migration, `supabase/tests/` | M |
| L-C | **Search and RLS tuning** | L-19, [12 §7](12-performance-and-scalability.md#7-database-performance) | `pg_trgm` plus GIN indexes on the searched columns. `count: 'planned'` for large lists. `(select has_permission(...))` initPlan wrapping on hot tables, benchmarked with `explain analyze`. | new migration, `src/admin/api.js` | M |
| L-D | **Load-test the sell-out path** | [12 §9](12-performance-and-scalability.md#9-concurrency-during-sell-outs) | k6 against a staging project: N buyers on one event, measuring hold latency, lock waits and timeouts. Size Supabase compute from the results. | new `scripts/load/` | M |
| L-E | **Staging project and scripted provisioning** | I-04, H-03 | A second Supabase project. Migrations applied by CI (`supabase db push` or a scripted runner that keeps the preflight and postcheck gates). Secrets, cron and functions deployed from CI. Turns manual SPOFs into code. | `.github/workflows/`, `supabase/` | L |
| L-F | **Public read caching** | [12 §6](12-performance-and-scalability.md#6-caching) | SWR or React Query on the client. Optionally a CDN-cached JSON snapshot of upcoming events and `public_artists`, regenerated on publish. | `src/hooks/useContent.js`, `useEvents.js` | M |
| L-G | **Consolidate UI kits and auth contexts** | L-07, I-02 | One kit (`src/admin/ui.jsx` is the most complete). Derive the artist auth context from `UserAuthContext`. Split `App.jsx` into `routes/*`. | `src/` | L |
| L-H | **CSP tightening** | L-03 | Pin `connect-src` to the project host. Move inline styles to `style-src-attr`. | `deploy/security-headers.mjs` | S |
| L-I | **Optional AI assistant** | Product. The current assistant is rule-based. | See [§8](#8-optional-ai-assistant-through-an-edge-function-proxy) | new Edge Function | M–L |

---

## 6. AWS migration plan

Status: **Planned.** The config exists on this branch. Option A (Amplify) is recommended for speed. Option B (S3 + CloudFront) gives more control.

```mermaid
flowchart TD
  A["Step 1: Fix N-1 to N-10 and get CI green"] --> B["Step 2: Create Amplify app from TangySessions/tangy-sessions"]
  B --> C["Step 3: Set branch env vars: VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_SITE_URL, Sentry and RUM"]
  C --> D["Step 4: Paste deploy/aws/amplify-custom-rules.json rewrite"]
  D --> E["Step 5: Build: amplify.yml runs header check and npm run build"]
  E --> F["Step 6: Smoke test on amplifyapp.com URL: headers, SPA routes, chunk reload"]
  F --> G["Step 7: Supabase Auth Site URL and redirects, ALLOWED_ORIGINS, SITE_URL"]
  G --> H["Step 8: Custom domain tangysessions.com with ACM certificate"]
  H --> I["Step 9: DNS cut-over, low TTL first"]
  I --> J["Step 10: Post-deploy curl checks from docs/AWS_DEPLOYMENT.md"]
  J --> K["Step 11: Test-mode booking end to end"]
  K --> L2["Step 12: Retire Vercel projects and staticwebapp.config.json"]
  L2 --> M2["Step 13: Switch Razorpay to live keys and turn LAUNCH_MODE off"]
```

| Step | Detail | Rollback |
|---|---|---|
| 1–2 | Connect Amplify to GitHub `TangySessions/tangy-sessions`. Build per `amplify.yml` (Node 22, `npm ci`, `generate-host-config --check`, `npm run build`). | n/a |
| 3 | Env vars per branch. The build fails without the Supabase vars (`assertBackendConfigured`). That is the likely cause of the failed Vercel production deploy (H-02, unconfirmed). | — |
| 4–6 | SPA rewrite. Security and cache headers come from `customHttp.yml`. Verify CSP, HSTS and `_app` immutable caching with `curl -I`. | Delete the app |
| 7 | Align `SITE_URL`, `ALLOWED_ORIGINS` (apex and www), the Auth redirect URLs and the RUM app-monitor domain (`docs/AWS_DEPLOYMENT.md`) | Restore the previous values |
| 8–9 | ACM certificate, then the custom domain. Lower the DNS TTL beforehand. This resolves which site the public domain serves (I-07). | Point DNS back to Vercel |
| 10–11 | `docs/AWS_DEPLOYMENT.md` post-deploy checks. Book a test-mode ticket and confirm the webhook, tickets and email. | Unset `RAZORPAY_KEY_SECRET` (kill switch, `docs/OPERATIONS.md`) |
| 12 | Remove `vercel.json` and `public/staticwebapp.config.json` from the generator once Vercel is retired | — |
| 13 | Live keys. `VITE_TEMPORARY_LAUNCH=false` turns launch mode off. | Set `VITE_TEMPORARY_LAUNCH` back and redeploy |

---

## 7. Reference CI pipeline

Status: **Planned.** Nothing like this exists today (M-07).

| Job | Steps | Trigger | Notes |
|---|---|---|---|
| `lint-build` | `npm ci` → `npx oxlint src` (deny `jsx-key` and `rules-of-hooks`) → `node scripts/generate-host-config.mjs --check` → `npx vite build` with dummy `VITE_SUPABASE_*` → entry-size budget check | PR and push | Fast (under 2 min) |
| `node-checks` | `node scripts/test-build-guards.mjs`, `test-security-headers.mjs`, `test-edge-functions.mjs`, `test-edge-shared.mjs`, `test-webhook-payments.mjs`, `test-create-order.mjs`, `test-ticket-email.mjs`, `test-email-auth.mjs`, `test-email-config.mjs`, `test-mutation-helper.mjs`, `test-checkin-service.mjs` | PR | Node 22.6+. `test-seo-build.mjs` needs Chrome, so run it in a separate job. |
| `db-suites` | Start PG16 → `PGTZ=Asia/Kolkata scripts/test-db-local.sh` (shim, no Docker), or `supabase start` + `scripts/test-fresh-db.sh` | PR touching `supabase/**` | Fixes the M-09 flake. Also run `test-concurrency.sh` and `test-pending-holds-concurrency.sh`. |
| `e2e-nightly` | `supabase start`, Mailpit, ffmpeg, Chrome → `e2e/run.sh` | Nightly | 21 suites |
| `deploy` | Amplify auto-build on merge to `main`. Functions deploy with `supabase functions deploy` using `config.toml` (manual approval). | Merge | Migrations stay manual with preflight and postcheck until L-E |

---

## 8. Optional: AI assistant through an Edge Function proxy

Status: **Planned / optional.** Today there is no LLM call anywhere. The public "Tangy Assistant" is a rule-based keyword matcher over about 26 canned answers (`src/services/aiSupportService.js`, `src/data/mock/aiKnowledge.js`) with history in localStorage. The admin "Tangy AI" page is disabled (`src/admin/aiService.js`, `isConfigured = false`; the `ai.use` permission exists in 0017).

```mermaid
flowchart LR
  UI["TangyAssistant.jsx"] --> FN["Edge Function: assistant-chat"]
  FN --> RL["Rate limit and auth check"]
  RL --> KB["Retrieve: FAQ, public events, CMS rows via service role read-only views"]
  KB --> LLM["LLM provider API, key held as Edge secret"]
  LLM --> FN
  FN --> LOG["assistant_logs table: no PII, retention policy"]
  FN --> UI
  UI --> HUMAN["Request an agent: existing support conversation"]
```

| Concern | Design |
|---|---|
| Key handling | The provider key is set with `supabase secrets set` and never exposed through `VITE_*`. `assertNoSecretInBrowserEnv` already guards the browser env. |
| Grounding | Answer only from the FAQ (`aiKnowledge.js` moved into a table), public events and CMS content. Refuse booking, payment or account actions and hand off to "Request an agent" (the existing `get_or_create_support_conversation`). |
| Abuse and cost | Reuse X-2 rate limiting. Per-user daily cap. Cap max tokens. Anonymous use only behind a CAPTCHA, or not at all. |
| Privacy | Do not send emails or phone numbers to the provider. Log prompts with PII redacted, and add a retention job to `run_platform_jobs`. |
| UX honesty | Keep the "AI-generated, may be wrong" label. Fall back to the rule-based matcher when the function is unavailable. |
| Admin AI | Gate on `has_permission('ai.use')` and read-only report RPCs. Never give the model write tools. |

---

## 9. Launch gate checklist

| Gate | Linked items | Done when |
|---|---|---|
| Payments correct | N-3, N-8 | H-01 test passes. Real test-mode webhook fixtures pass. |
| Server side live | N-5, N-6, N-7 | All 7 functions respond, cron drains the outbox, and the queue-age alert is in place |
| Data safe | N-1, N-2, N-4 | 0047 postcheck passes in production, safety files are committed, and a restore drill is documented |
| Quality gated | N-10 | CI is required on `main` |
| Host ready | N-11 | AWS serves the domain with the expected headers and caching. Vercel is retired. |
| Abuse controls | N-9, N-12 (X-1 and X-2 in the first month) | Forced resend is staff-only. Review builds are password-protected. |
