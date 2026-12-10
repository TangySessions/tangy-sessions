# Tangy World — Architecture Documentation

An evidence-based blueprint of the Tangy Sessions platform ("Tangy World"): a React 19 single-page app on a Supabase backend, where PostgreSQL row-level security and SECURITY DEFINER functions *are* the backend, with seven Deno Edge Functions for payments (Razorpay) and email (Resend). It covers the public site, booking and QR check-in, the artist portal, the sponsor/vendor/venue/crew/volunteer portals and the admin console.

Last verified: 2026-12-10 against branch `feature/performance-seo-analytics` (commit `aa86d50` plus uncommitted migration safety files). Every claim cites the file, migration or function it comes from; anything that could not be verified from the repository is labelled as such.

## Documents

| # | Document | What it answers | Diagrams |
|---|---|---|---|
| 01 | [System overview](01-system-overview.md) | What the platform is, who uses it, the big picture, key decisions and what is live vs built | 2 |
| 02 | [Technology stack](02-technology-stack.md) | Every technology, its version, purpose, where it is used and whether it is used at all | 1 |
| 03 | [Frontend architecture](03-frontend-architecture.md) | Boot sequence, the complete route map with guards, layouts, state, auth on the client, lazy loading | 6 |
| 04 | [Backend architecture](04-backend-architecture.md) | "Database as backend": RLS, RPCs, guard triggers, Edge Functions, cron and the email outbox | 4 |
| 05 | [Database architecture](05-database-architecture.md) | All 63 tables, views, functions, RBAC matrix, storage buckets, ERDs and critical transactions | 7 |
| 06 | [API documentation](06-api-documentation.md) | Edge Function endpoints, RPCs by domain, tables used directly, Realtime channels | 3 |
| 07 | [Authentication & security](07-authentication-and-security.md) | Sign-in, sessions, RBAC, RLS, payment security, headers, and the security vulnerability register | 3 |
| 08 | [AI/ML architecture](08-ai-ml-architecture.md) | The honest answer: no model is called; the assistant is rule-based; what an LLM integration should look like | 2 |
| 09 | [External integrations](09-external-integrations.md) | All 24 third-party services: method, auth, data, failure handling | 2 |
| 10 | [Infrastructure & deployment](10-infrastructure-and-deployment.md) | Vercel today, AWS next, build pipeline, environments, secrets, monitoring, backups | 5 |
| 11 | [Data flows & sequence diagrams](11-data-flow-and-sequence-diagrams.md) | Ten end-to-end journeys traced from click to database and back, including failure cases | 11 |
| 12 | [Performance & scalability](12-performance-and-scalability.md) | Bundle, media, database concurrency, scaling model, bottlenecks and single points of failure | 2 |
| 13 | [Architecture audit](13-architecture-audit.md) | **The canonical findings register** (46 findings by severity, with evidence) and strengths | 0 |
| 14 | [Future recommendations](14-future-recommendations.md) | Prioritised roadmap — Now / Next / Later — linked to audit findings | 3 |

**Reading paths**
- *New engineer:* 01 → 03 → 04 → 05 → 11.
- *CTO / engineering manager:* 01 → 13 → 14 → 10.
- *Security review:* 07 → 05 (RLS, functions) → 13.
- *DevOps / AWS migration:* 10 → 12 → 14.
- *Payments:* 11 (flow 2) → 06 (Razorpay functions) → 05 (`settle_payment`) → 07.

## The system in one diagram

```mermaid
flowchart LR
  U["Visitors, patrons, artists, partners, staff"] --> SPA["React 19 SPA<br/>Vite build on Vercel, AWS planned"]
  SPA -->|"supabase-js: PostgREST, RPC"| PG[("PostgreSQL<br/>RLS + SECURITY DEFINER RPCs")]
  SPA -->|"Auth: email OTP"| AUTH["Supabase Auth"]
  SPA -->|"signed URLs, uploads"| ST["Supabase Storage<br/>7 buckets"]
  SPA -->|"subscriptions"| RT["Supabase Realtime"]
  SPA -->|"invoke"| EF["Edge Functions x7<br/>Deno"]
  EF --> PG
  EF -->|"Orders API"| RZ["Razorpay"]
  RZ -->|"webhook, HMAC"| EF
  EF -->|"send email"| RS["Resend"]
  CRON["pg_cron every 5 min"] --> PG
  SPA -.->|"errors, RUM"| MON["Sentry and AWS CloudWatch RUM<br/>optional"]
```

## Headline numbers

| Measure | Count | Source |
|---|---|---|
| Frontend source files analysed | 355 JS/JSX files, about 42,300 lines | `src/` |
| Routes | about 190 (`src/App.jsx` 136, `src/admin/AdminApp.jsx` 54), 137 lazy-loaded | [03](03-frontend-architecture.md) |
| Database migrations | 49 (about 14,300 lines of SQL), plus 22 preflight/post-check and 33 rollback scripts | `supabase/` |
| Database tables / views | 63 tables (all with RLS on) / 5 views | [05](05-database-architecture.md) |
| Database functions | about 237 (205 SECURITY DEFINER, every one with a fixed `search_path`) | [05](05-database-architecture.md) |
| RLS policies / triggers | about 198 / 125 | [05](05-database-architecture.md) |
| Edge Functions | 7 (+5 shared modules) | `supabase/functions/` |
| RPCs called from the frontend | about 100 | [06](06-api-documentation.md) |
| External integrations | 24 | [09](09-external-integrations.md) |
| Technologies inventoried | runtime, build, backend, testing and monitoring — see [02](02-technology-stack.md) | `package.json` |
| Tests | 35 SQL suites (about 1,290 assertions), 21 browser E2E suites, 12 Node check scripts — none run by CI | [10](10-infrastructure-and-deployment.md) |
| Mermaid diagrams | 52 (51 in documents 01–14, 1 here) | this folder |
| Audit findings | 0 critical · 3 high · 15 medium (1 fixed) · 21 low · 7 informational | [13](13-architecture-audit.md) |

## Current state at a glance (2026-12-10)

| Area | State |
|---|---|
| Live frontend | Vercel, project connected to `komalrubyjane/tangy-world`. The 2026-10-04 production deploy of `main` failed; live is the earlier `e491d04`, without the security headers on this branch. Whether the public domain serves this project or the older prototype is unverified. |
| This branch | Pushed to `TangySessions/tangy-sessions` (pull request #1). No deployment or CI is connected to that repository. |
| Database | Production Supabase at migration 0049 (0046–0049 applied by hand on 2026-12-10, as reported by the project owner). |
| Edge Functions, payment and email secrets, outbox cron | Not deployed / not set, according to `docs/OPERATIONS.md` (2026-11-11). |
| Launch mode | On by default (`src/config/launch.js`): public booking, accounts and portals show "Coming soon"; `/sessions` links to a Google Form. Admin console and check-in stay live. |
| AI | No model is called anywhere; the "Tangy Assistant" is a rule-based matcher ([08](08-ai-ml-architecture.md)). |
| Next | Migration of hosting from Vercel to AWS (Amplify or S3 + CloudFront) — see [10](10-infrastructure-and-deployment.md) and [14](14-future-recommendations.md). |

## Most important findings

Full evidence and fixes are in [13 — Architecture audit](13-architecture-audit.md); the roadmap is in [14](14-future-recommendations.md).

1. **H-01 — double charge on a superseded checkout.** Starting a new checkout only expires the old hold; paying the old Razorpay order is then confirmed as a "late payment", creating a second booking (`0037_one_pending_hold_per_account.sql:192`, `0027_waitlist.sql:470`).
2. **H-02 — production frontend is stuck on an old build** without the hardening on this branch, and the Edge Functions that payments and email need are not deployed.
3. **H-03 — no documented backups or point-in-time recovery** for a database that holds payments, while several rollbacks delete data.
4. **Two permission layers.** `role_permissions` + `has_permission()` drive the UI and RPCs, but 38 policies still use the older `is_admin()` / `is_staff_or_admin()` helpers ([05](05-database-architecture.md)).
5. **No CI and no rate limiting.** 35 database suites and 21 E2E suites exist but nothing runs them automatically; Edge Functions have no rate limits (for example, unlimited forced ticket-email resends by a booking owner).
6. **Fixed during this review:** the public `partner-avatars` bucket (0047) had no size or type limits; it now accepts images only, up to 5 MB, with no SVG. Confirm in production with `supabase/preflight/0047_partner_profiles_postcheck.sql` (check 11).

Strengths are equally clear: RLS on every table, server-side pricing, payment settlement callable only by the service role, constant-time HMAC verification with webhook de-duplication, an immutable audit log, a build that refuses to ship secret keys in `VITE_` variables, and a disciplined preflight → apply → post-check → rollback process for migrations.

## How this documentation was produced

1. Five parallel, read-only analyses — database (replaying all 49 migrations to their final state), backend and integrations, frontend, infrastructure and testing, security and quality audit — each writing evidence notes with file and line references.
2. Key claims were re-checked against the code and against GitHub (deployment statuses, FullCalendar usage, test-suite counts, the H-01 code path, bucket limits).
3. The migration safety scripts were exercised in a throwaway PostgreSQL 16: preflight → apply → post-check for 0046–0049, full rollback, re-apply, then all 35 SQL suites.
4. All Mermaid blocks were checked with a structural linter (labels, quoting, block balance, ER relationship syntax). They were not rendered with the Mermaid CLI, which is not installed in this environment; GitHub renders them when the files are viewed there.
5. No secret values appear in these documents — environment variables are listed by name only.

## Keeping it current

- Update the relevant document in the same pull request as the change it describes; bump its "Last verified" line.
- New migrations: add the table/function to [05](05-database-architecture.md) and the endpoint to [06](06-api-documentation.md); add preflight, post-check and rollback scripts as described in `supabase/README.md`.
- New findings go into [13](13-architecture-audit.md) with the next free ID; [07](07-authentication-and-security.md) mirrors only the security subset.
- After the AWS cut-over, move the Vercel material in [10](10-infrastructure-and-deployment.md) to a "Previous hosting" section.
