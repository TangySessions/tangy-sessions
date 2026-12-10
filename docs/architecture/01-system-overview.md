# 01 — System Overview

Tangy World is the web platform behind **Tangy Sessions**, a series of live music events held in heritage spaces in Hyderabad. It is a single React single-page application (SPA) that contains the public website, booking and ticketing (with QR check-in at the door), an artist portal, portals for partners (sponsors, vendors, venues, crew, volunteers and private-event clients), a permission-based admin console and a small content-management system (CMS). The server side is **Supabase**: Postgres with Row-Level Security (RLS) and `SECURITY DEFINER` RPCs does the business logic, alongside Supabase Auth, Storage, Realtime, `pg_cron` and seven Deno Edge Functions. Those functions integrate Razorpay for payments and Resend for email. This document covers what the system is, who uses it, how the parts fit together, the decisions that shaped it, and what is actually live today.

Last verified: 2026-12-10 against branch `feature/performance-seo-analytics`

## Contents

1. [Product scope](#1-product-scope)
2. [Actors and roles](#2-actors-and-roles)
3. [High-level system architecture](#3-high-level-system-architecture)
4. [Detailed application architecture](#4-detailed-application-architecture)
5. [Request paths at a glance](#5-request-paths-at-a-glance)
6. [Key architectural decisions](#6-key-architectural-decisions)
7. [Implementation status matrix](#7-implementation-status-matrix)
8. [Current operational state (important)](#8-current-operational-state-important)
9. [Related documents](#9-related-documents)

---

## 1. Product scope

| Area | What it does | Main code |
|---|---|---|
| Public site | Story, archive, museum-style homepage, diary, Tangy TV, gallery, artist directory, partner directory, FAQ, contact, legal pages | `src/App.jsx` (`MainWorld`), `src/pages/*`, `src/pages/content/*`, `src/components/sections/*` |
| Sessions and booking | Session listing, calendar, session detail and checkout, waitlist, add-to-calendar | `src/pages/SessionsPage.jsx`, `src/pages/BookingPage.jsx`, `src/components/booking/*`, `src/lib/bookingService.js`, `src/hooks/useSessionDetail.js` |
| Ticketing and check-in | Server-priced holds, Razorpay payment, ticket issuing, QR pass by email, staff camera check-in | Edge Functions `razorpay-*`, `send-ticket-email`; `src/admin/TangyWorldCheckInPage.jsx`, `src/lib/checkinService.js`, `src/lib/qr.js` |
| Accounts ("Passport") | Email-OTP sign-in, patron dashboard, saved artists | `src/components/auth/EmailOtpAuth.jsx`, `src/context/UserAuthContext.jsx`, `src/pages/ProfilePage.jsx`, `src/lib/savedArtists.js` |
| Artist portal | Apply, application status, dashboard, sessions, booking requests, availability, media, messages, documents, profile | `src/artist/**` (`ArtistPortalShell.jsx`, `services/workspaceApi.js`) |
| Partner portals | Sponsor, vendor, venue, volunteer, crew and private dashboards: events, schedule, requirements, messages, documents, payments, assets, tasks, check-in access | `src/pages/dashboards/*`, `src/portal/*` (`PartnerPortal.jsx`, `portalApi.js`) |
| Admin console | `/admin-portal/*`: dashboard, applications, events, bookings, payments, invoices, attendees, people, reviews, team, users and roles, content, announcements, reports, audit, settings, messages, volunteers, operations | `src/admin/**` (`AdminApp.jsx`, `rbac.js`, `api.js`) |
| CMS | Diary posts, TV videos, gallery albums and photos, public artist media, partner pages | `src/lib/contentService.js`, migration `0028_content_cms.sql`, admin `ContentPage` |
| Support | Rule-based "Tangy Assistant" plus a hand-off to a real support conversation | `src/components/ai/*`; see [AI/ML](08-ai-ml-architecture.md) |
| Operations | Scheduled expiry/reminder jobs, email outbox, audit log, webhook ledger | `run_platform_jobs()` (0020), `email_outbox`, `audit_logs` (0017), `payment_webhook_events` |

## 2. Actors and roles

The browser loads `profiles.role` for display and routing (`DashboardRedirect`). Authorization comes from **permissions**: `role_permissions` + `has_permission(text)` (migration `0017_admin_system.sql`), read by the client through `my_permissions()` and enforced by RLS and RPCs.

| Actor | How they authenticate | What they can reach | Enforced by |
|---|---|---|---|
| Visitor (anonymous) | none | Public pages, published CMS content, `booking_quote` for prices, `/sessions` (Google Form link while launch mode is on) | RLS policies for `anon`, public views such as `public_artists` |
| Patron | Email OTP (Supabase Auth) | Passport, own bookings and tickets, saved artists, support conversation | RLS on `bookings`, `tickets`, `saved_artists`, `conversations` |
| Artist | Email OTP + approved `artists` row | Artist portal (`ArtistPortalShell` sends unapproved users to `/artist/application`) | RLS on `artists`, `artist_*` tables; RPCs `respond_to_booking_request` etc. |
| Partner: sponsor / vendor / venue / volunteer / crew / private client | Email OTP + approved `*_profiles` / application row | Their own portal tabs | RLS on `*_profiles`, `event_requirements`, `sponsor_assets`, `partner_invoices`; portal RPCs (`my_portal_events`, …) |
| Staff | Invitation (`admin-invite-user` → `/invitation`) + OTP | Assigned events, check-in, attendees for assigned events | `has_permission('checkin.*')`, `is_assigned_to_event` |
| Admin | Invitation + OTP (password fallback on the console) | Most of the console, depending on `role_permissions` | `has_permission(...)` in RLS and every admin RPC |
| Super admin | Same | Everything, including `audit.view`, `roles.manage` | Same |
| Razorpay (system) | HMAC signature | `razorpay-webhook` | `RAZORPAY_WEBHOOK_SECRET` |
| Scheduler (system) | `x-cron-secret` header or service key | `send-notification-emails`; `pg_cron` runs `run_platform_jobs()` inside the DB | `CRON_SECRET` |

## 3. High-level system architecture

```mermaid
flowchart LR
  subgraph Users["Users"]
    V["Visitors and patrons"]
    A["Artists and partners"]
    S["Staff, admins, super admins"]
  end

  subgraph Hosting["Static hosting"]
    VER["Vercel CDN (current)"]
    AWS["AWS Amplify or S3 + CloudFront (proposed)"]
  end

  SPA["React 19 SPA (Vite build)<br/>public site, portals, admin, check-in"]

  subgraph SB["Supabase project"]
    AUTH["Auth: email OTP, password"]
    REST["PostgREST tables + RLS"]
    RPC["Postgres RPCs (SECURITY DEFINER)"]
    STO["Storage buckets"]
    RT["Realtime postgres_changes"]
    EF["Edge Functions (Deno) x7"]
    CRON["pg_cron every 5 min"]
    PG[("Postgres")]
  end

  RZP["Razorpay Checkout + Orders API"]
  RES["Resend email API"]
  SEN["Sentry"]
  RUM["AWS CloudWatch RUM + Cognito"]
  GF["Google Forms (launch mode)"]
  GFONT["Google Fonts"]

  V --> VER
  A --> VER
  S --> VER
  VER --> SPA
  AWS -.->|"planned"| SPA
  SPA -->|"supabase-js + user JWT"| AUTH
  SPA --> REST
  SPA --> RPC
  SPA -->|"signed URLs, uploads"| STO
  RT -->|"INSERT events"| SPA
  SPA -->|"functions.invoke"| EF
  REST --> PG
  RPC --> PG
  CRON --> PG
  EF -->|"service role after auth checks"| PG
  SPA -->|"checkout.js modal"| RZP
  EF -->|"POST v1/orders"| RZP
  RZP -->|"signed webhook"| EF
  EF -->|"POST emails"| RES
  SPA -.->|"optional, lazy"| SEN
  SPA -.->|"optional, lazy"| RUM
  SPA -->|"outbound link"| GF
  SPA --> GFONT
```

Notes:
- There is **no application server**. Every read and write either goes from the browser to Supabase under the user's JWT, or goes through an Edge Function when it needs a secret (Razorpay key, Resend key) or must be trusted (payment confirmation).
- Sentry and RUM load only when their `VITE_*` variables are valid (`src/monitoring/config.js`). Both exist only on this branch, not in the live build.

## 4. Detailed application architecture

The diagram follows each UI area through its data-access module to the Supabase objects it uses. The Supabase object names are real; see [Database](05-database-architecture.md) for the full schema.

```mermaid
flowchart LR
  subgraph AREAS["UI areas (src)"]
    PUB["Public site<br/>pages, pages/content, components/sections"]
    BOOK["Sessions and checkout<br/>SessionsPage, BookingPage, CheckoutSteps"]
    PASS["Passport and patron dashboard"]
    PART["Partner dashboards<br/>pages/dashboards, portal"]
    ARTP["Artist portal<br/>src/artist"]
    ADM["Admin console<br/>src/admin/pages"]
    CHK["Check-in terminal<br/>TangyWorldCheckInPage"]
    AST["Tangy Assistant<br/>components/ai"]
  end

  subgraph DAL["Service modules"]
    CS["lib/contentService.js<br/>lib/archiveService.js"]
    BS["lib/bookingService.js<br/>hooks/useSessionDetail.js"]
    SA["lib/savedArtists.js"]
    PAPI["portal/portalApi.js"]
    WAPI["artist/services/workspaceApi.js<br/>artist/portal/api.js"]
    AAPI["admin/api.js<br/>admin/useAdminList.js"]
    CKS["lib/checkinService.js"]
    CHAT["services/chatService.js<br/>via conversationService.js"]
    AIS["services/aiSupportService.js<br/>data/mock/aiKnowledge.js"]
    STG["lib/storage.js"]
    CLI["lib/supabaseClient.js"]
  end

  subgraph SUPA["Supabase objects"]
    T1[("tv_videos, diary_posts, gallery_albums,<br/>public_artists, public_partners")]
    T2[("events, event_ticket_types, bookings,<br/>tickets, waitlist")]
    R1["RPC booking_quote, event_availability"]
    F1["Edge: razorpay-create-order,<br/>razorpay-verify-payment, send-ticket-email"]
    T3[("saved_artists")]
    R2["RPC my_portal_events, send_message,<br/>my_notifications, submit_requirement"]
    R3["RPC my_booking_requests,<br/>respond_to_booking_request"]
    R4["RPC my_permissions, admin_*, report_*,<br/>approve_*, update_system_setting"]
    F2["Edge: admin-invite-user,<br/>send-approval-email"]
    R5["RPC check_in_ticket,<br/>event_checkin_stats"]
    R6["RPC get_or_create_support_conversation<br/>table messages + Realtime"]
    B1["Buckets: content-media, artist-media,<br/>event-documents, sponsor-assets, artist-documents (private)<br/>artist-avatars, partner-avatars (public)"]
    LS["Browser localStorage<br/>tangy_mock_*"]
  end

  PUB --> CS
  BOOK --> BS
  PASS --> SA
  PASS --> BS
  PART --> PAPI
  PART --> STG
  ARTP --> WAPI
  ARTP --> STG
  ADM --> AAPI
  CHK --> CKS
  AST --> AIS
  AST --> CHAT

  CS --> T1
  CS --> B1
  BS --> R1
  BS --> T2
  BS --> F1
  SA --> T3
  PAPI --> R2
  WAPI --> R3
  AAPI --> R4
  AAPI --> F2
  CKS --> R5
  CHAT --> R6
  AIS --> LS
  STG --> B1

  CS -.-> CLI
  BS -.-> CLI
  PAPI -.-> CLI
  WAPI -.-> CLI
  AAPI -.-> CLI
  CKS -.-> CLI
  CHAT -.-> CLI
  STG -.-> CLI
```

Facts behind the diagram:
- `src/lib/supabaseClient.js` creates the only client, with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (falling back to `VITE_SUPABASE_ANON_KEY`), `persistSession` and `autoRefreshToken`. When the variables are missing, the client is `null` and callers show "unavailable" states.
- `src/admin/api.js` wraps `rpc`, `list`, `one`, `insert` and `update`, and maps errors with `friendlyError`. `update()` treats "0 rows changed" as forbidden, because RLS silently filters updates (`src/lib/mutation.js` `changeRows` does the same for the rest of the app).
- The source references about 100 distinct RPC names and about 57 tables through `.from()`. Four Realtime channels exist: `notifications:<user>`, `messages:<conversation>`, `conversations:inbox` and `availability-<event>`.

## 5. Request paths at a glance

| Path | Route through the system | Trust boundary |
|---|---|---|
| Read public content | SPA → PostgREST (anon key) → RLS-filtered public tables/views → private media signed via `createSignedUrls(..., 3600)` | RLS |
| Staff action in the console | SPA → `rpc('admin_*')` under user JWT → `has_permission()` inside the function | Postgres |
| Buy a ticket | SPA → `razorpay-create-order` → `create_pending_booking` (server price) → Razorpay order → Checkout modal → `razorpay-verify-payment` and/or `razorpay-webhook` → `settle_payment` → `email_outbox` | Edge Function + service-role-only RPCs |
| Check in a guest | Staff camera (html5-qrcode) decodes `TANGY:BOOKING:<token>` → `rpc('check_in_ticket')` | `has_permission` + event assignment |
| Background work | `pg_cron` `tangy-platform-jobs` (`*/5`) → `run_platform_jobs()`; external HTTP cron → `send-notification-emails` | DB owner / `CRON_SECRET` |

See [Infrastructure and deployment](10-infrastructure-and-deployment.md) for hosting and [External integrations](09-external-integrations.md) for each third-party call.

## 6. Key architectural decisions

| Decision | Why | How | Where |
|---|---|---|---|
| Thin SPA, with the database as the backend (RLS + `SECURITY DEFINER` RPCs) | A small team gets one place for rules (Postgres) and avoids running an API server. Every client path, including the admin console, re-checks access in the DB, so UI guards are only cosmetic. | Tables have RLS policies. Multi-step or privileged operations are RPCs that call `has_permission()` / ownership checks and write `audit_logs`. The client calls them directly with supabase-js. | `supabase/migrations/0017_admin_system.sql` (`has_permission`), 0018, 0020, 0035 (function ACL hardening); `src/admin/api.js`; `src/portal/portalApi.js` |
| Edge Functions only where a secret or trusted step is needed | Payment keys, email keys and HMAC verification can't live in the browser. Everything else stays in SQL. | 7 Deno functions. Browser-called ones keep the gateway JWT check. `razorpay-webhook` and `send-notification-emails` are deployed with `--no-verify-jwt` and verify an HMAC or a secret themselves. | `supabase/functions/*`, `_shared/{cors,crypto,caller,email,ticketEmail}.ts` |
| Server-side pricing and confirmation | The client must never be able to set a price or mark a booking paid. | The client sends only event, tier code, quantity and attendee details. `booking_quote()` computes price × qty + tax (`bookings.tax_percent`, default 18%). `create_pending_booking` stores the amount. Only `settle_payment` (EXECUTE for `service_role` only) confirms, after HMAC verification. Amount mismatches go to `needs_review`. | `0026_ticket_types_and_settlement.sql`, `0037`/`0038`; `razorpay-create-order/index.ts`, `razorpay-verify-payment/index.ts`, `razorpay-webhook/index.ts` |
| Permissions-table RBAC (not hard-coded roles) | Roles change, and admins need to tune what each role can do without a deploy. | `role_permissions(role, permission)` + `has_permission(text)`. The client loads `my_permissions()` into a `Set` (`AdminSession.jsx`), builds the nav (`rbac.js` `buildNav`) and guards each route (`Guard requires/anyOf`). `set_role_permission` RPC for edits. | `0017_admin_system.sql`, `src/admin/rbac.js`, `src/admin/AdminApp.jsx`, `src/admin/pages/RolesPage.jsx` |
| Launch mode (feature hold) | Lets the public site go live before payments, functions and email are operational, without forking the code. | `LAUNCH_MODE = VITE_TEMPORARY_LAUNCH !== 'false'`, so it is **on by default**. 25 routes are wrapped in `held(...)` → "Coming soon". `/sessions` shows one `TEMPORARY_SESSION` linking to a validated Google Form URL. The admin console, check-in and invitations are unaffected. | `src/config/launch.js`, `src/App.jsx` (`held`), `docs/LAUNCH.md`, `seo-plugin.js` (noindex for held routes) |
| Build guards (fail unsafe builds) | Prevent shipping a build with no backend, a production build pointing at localhost, a service-role key in a `VITE_*` var, or demo/review logins in production. | `assertBackendConfigured`, `reviewMode`, `demoAdmin`, `deployTarget` in `build-guards.js`; `assertNoSecretInBrowserEnv` in `vite.config.js`. Dev tools are compiled out via `__TANGY_DEV_TOOLS__`. | `build-guards.js`, `vite.config.js`, `scripts/test-build-guards.mjs` |
| Manual migrations with preflight / postcheck / rollback | Production was recovered by hand and has no migration-history table, so each change must be proved safe and reversible before and after it runs. | Per migration: run the read-only `supabase/preflight/00NN_*_preflight.sql` (must print `SAFE TO APPLY`), apply in the Supabase SQL editor, then run `*_postcheck.sql` (must print `APPLIED CORRECTLY`). Rollbacks are in `supabase/rollbacks/00NN_*.down.sql`. Schema equality is proved with `supabase/ops/schema_fingerprint.readonly.sql` + `scripts/compare-schema-fingerprint.mjs`. | `supabase/README.md`, `supabase/preflight/`, `supabase/rollbacks/`, `supabase/production-bootstrap/` |
| Private media through signed URLs | Artist media, documents, sponsor assets and CMS uploads must not be world-readable. | Private buckets with storage RLS. The client signs on read (`createSignedUrls(..., 3600)` with a ~58 min cache in `contentService.resolveMedia`; `createSignedUrl` in `lib/storage.js`). Only `artist-avatars` and `partner-avatars` are public. `partner-avatars` was flagged in the audit (no size or MIME limit) and fixed in `0047_partner_profiles.sql` before the production apply: 5 MB, jpeg/png/webp/gif/avif only, no SVG. | `src/lib/contentService.js`, `src/lib/storage.js`, migrations 0013, 0018, 0020, 0028, 0046, 0047 |
| Outbox for email | Email sending must not block or roll back a payment, and must be retryable and de-duplicated. | `notify()` and `enqueueTicketEmail` insert into `email_outbox` (unique `dedupe_key`). `send-notification-emails` claims batches with `FOR UPDATE SKIP LOCKED` and retries up to 5 times. | `0020_platform_finalization.sql`, `supabase/functions/send-notification-emails`, `_shared/ticketEmail.ts` |
| Single host-independent header source | Vercel today, AWS tomorrow; headers must not drift between hosts. | `deploy/security-headers.mjs` is the source. `scripts/generate-host-config.mjs` writes `vercel.json`, `customHttp.yml`, `deploy/aws/cloudfront-response-headers-policy.json` and `public/staticwebapp.config.json`. `--check` runs in `amplify.yml`. | See [Infrastructure](10-infrastructure-and-deployment.md) and [Security](07-authentication-and-security.md) |
| Pre-rendered page heads for a client-rendered SPA | Social cards and search engines need per-route titles and OG tags without SSR. | `seo-plugin.js` writes `dist/<route>/index.html` for each entry in `src/config/seoRoutes.js`, plus `sitemap.xml` and `robots.txt`. | `seo-plugin.js`, `src/config/seoRoutes.js`, `src/hooks/usePageMeta.js` |

## 7. Implementation status matrix

Legend: **Implemented** = code and tests exist on this branch. **Not deployed** = built, but not running in production. **Partially implemented** = works with known gaps. **Planned** = only a seam or placeholder exists. **Unused/legacy** = present but not used.

| Capability | Code status | Production status (2026-12-10) | Evidence |
|---|---|---|---|
| Public site, CMS-driven content pages | Implemented | Live on Vercel (older commit `e491d04`); whether the public domain serves it is unverified | `src/pages/*`, `contentService.js` |
| Launch mode | Implemented | Code on this branch only; not in the live build | `src/config/launch.js` |
| Email-OTP accounts / Passport | Implemented | Held ("Coming soon") under launch mode | `EmailOtpAuth.jsx`, `held(...)` in `App.jsx` |
| Server-priced booking + Razorpay payment | Implemented (E2E-tested locally with HMAC webhooks) | **Not deployed**: functions 404, Razorpay secrets not set, checkout held | `supabase/functions/razorpay-*`, `docs/OPERATIONS.md` |
| Ticket email with QR pass | Implemented | Not deployed (no Resend key, no functions) | `_shared/ticketEmail.ts` |
| Email outbox drain | Implemented | Not deployed; the `tangy-email-drain` cron is not created | `send-notification-emails`, `docs/OPERATIONS.md` §2a |
| QR check-in (staff camera) | Implemented | DB side available; usable once events and tickets exist | `TangyWorldCheckInPage.jsx`, `check_in_ticket` |
| Waitlist with offers | Implemented (0027) | Held under launch mode | `0027_waitlist.sql` |
| Artist portal | Implemented (0033/0034 workflow) | Held under launch mode | `src/artist/portal/*` |
| Partner portals (sponsor, vendor, venue, volunteer, crew, private) | Implemented | Held under launch mode | `src/portal/*`, `src/pages/dashboards/*` |
| Partner profiles and public partner pages | Implemented (0047) | DB applied (user report, 2026-12-10); front end not yet deployed | `0047_partner_profiles.sql`, `PartnerPage` |
| Public artist media, saved artists | Implemented (0046) | DB applied (user report); front end not yet deployed | `0046_public_media_and_saved_artists.sql` |
| Admin people search, person notes | Implemented (0048, 0049) | DB applied (user report); front end not yet deployed | `0048_admin_search_people.sql`, `0049_person_notes.sql` |
| Admin console, RBAC, audit log | Implemented | Live DB side; console reachable only in the deployed build | `0017_admin_system.sql`, `src/admin/*` |
| Staff invitations | Implemented | Function not deployed; manual-link fallback built in (`invite_url`) | `admin-invite-user/index.ts` |
| Scheduled jobs (expiry, reminders) | Implemented | `pg_cron` jobs are created by 0018/0020 when the extension is available; the live job list was not checked here | `0020_platform_finalization.sql:2023` |
| In-app notifications + Realtime | Implemented | DB side live | `0018`, `src/portal/useNotifications.js` |
| Messaging (support and partner threads) | Implemented, not end-to-end encrypted by design | DB side live | `0008`, `supabase/README.md` messaging note |
| Tangy Assistant | Partially implemented: rule-based only, no AI | In the live build | [08](08-ai-ml-architecture.md) |
| Admin "Tangy AI" | Planned (UI disabled, no `admin-ai` function) | Not available | `src/admin/aiService.js` |
| Sentry / CloudWatch RUM | Implemented, optional | Not in the live build; not configured | `src/monitoring/*` |
| Security headers (CSP, HSTS, etc.) | Implemented | Not live (the live `vercel.json` on `main` only rewrites) | `deploy/security-headers.mjs` |
| AWS hosting | Planned (config ready) | Not set up | `amplify.yml`, `deploy/aws/*`, `docs/AWS_DEPLOYMENT.md` |
| CI/CD (tests on push) | Not implemented | No GitHub Actions in any repo | [10](10-infrastructure-and-deployment.md) |
| Refunds | Partially implemented: issued in the Razorpay dashboard, mirrored by the webhook, recorded by `admin_record_refund` | Not deployed | `razorpay-webhook` |
| Rejection emails | Planned (schema allows `rejection`, no sender) | — | `application_notifications` |
| Demo admin / team-review mode | Unused/legacy in production (compiled out by build guards) | Off | `src/pages/demoAdmin/*`, `build-guards.js` |
| FullCalendar, tailwind-merge | Unused dependencies | — | [02](02-technology-stack.md) |
| Azure Static Web Apps config | Legacy | Not used | `public/staticwebapp.config.json` |

## 8. Current operational state (important)

The code above is far ahead of what is running. Facts as of 2026-12-10:

| Item | State | Source |
|---|---|---|
| Frontend host | Vercel project built from GitHub `komalrubyjane/tangy-world` (`main` → production, other branches → previews) | GitHub deployment records |
| Live frontend commit | `e491d04` (2026-10-04). The production deploy of `main` HEAD `cbd1151` on 2026-10-04 **failed**. | GitHub deployment statuses |
| Public domain | `docs/RECOVERY.md` and `PRODUCTION_STATUS.md` say it may still serve `tangy-two.vercel.app`, the old prototype from `komalrubyjane/tangy`. **Unverified.** | `docs/RECOVERY.md` |
| This branch | Pushed to `TangySessions/tangy-sessions` (PR #1). No deploy and no CI is attached. | — |
| Production database | At migration **0049**. 0046–0049 were applied by hand on 2026-12-10 with preflight/postcheck, as reported by the user. Before that it was recorded at 0045 (2026-10-06). The rehearsal (preflight → apply → postcheck → full rollback → re-apply → 35/35 DB suites with `PGTZ=Asia/Kolkata`) is documented in `supabase/README.md`. The 12 preflight/postcheck/rollback files for 0046–0049 are not yet committed. | `supabase/README.md`; user report |
| Edge Functions | None of the 7 deployed (404 on 2026-11-11). Razorpay, Resend and cron secrets not set. | `docs/OPERATIONS.md`, `PRODUCTION_STATUS.md` |
| Launch mode | On by default in this branch's code. Public booking, accounts and portals show "Coming soon". | `src/config/launch.js` |
| Planned hosting move | AWS Amplify (option A) or S3 + CloudFront (option B), planned "within days" | `docs/AWS_DEPLOYMENT.md` |

## 9. Related documents

- [02 — Technology stack](02-technology-stack.md)
- [05 — Database architecture](05-database-architecture.md)
- [07 — Authentication & security](07-authentication-and-security.md)
- [08 — AI/ML architecture](08-ai-ml-architecture.md)
- [09 — External integrations](09-external-integrations.md)
- [10 — Infrastructure and deployment](10-infrastructure-and-deployment.md)
- Runbooks in the repo: `docs/OPERATIONS.md`, `docs/RECOVERY.md`, `docs/LAUNCH.md`, `docs/AWS_DEPLOYMENT.md`, `supabase/README.md`
