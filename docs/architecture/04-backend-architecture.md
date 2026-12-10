# 04 — Backend Architecture

Tangy World has no application server of its own. The backend is **"database-as-backend"**: a Supabase project in which PostgreSQL holds the business rules (Row Level Security on all 63 tables, 237 functions of which 205 are `SECURITY DEFINER` with a fixed `search_path`, 125 triggers), a thin layer of **7 Deno Edge Functions** handles what Postgres cannot do alone (Razorpay API calls and signature checks, email delivery through Resend, invitation emails), and **pg_cron** plus an **email outbox** run background work. The React SPA talks to PostgREST, RPCs, Storage and Realtime directly with the user's JWT; every authorisation decision is re-made in the database. This document explains where each responsibility lives, how requests flow, how validation and errors work, and what is actually deployed today.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

**Contents**
1. [Operational status (read first)](#1-operational-status-read-first)
2. [Architecture overview](#2-architecture-overview)
3. [Why database-as-backend](#3-why-database-as-backend)
4. [Services and responsibilities by domain](#4-services-and-responsibilities-by-domain)
5. [Edge Functions](#5-edge-functions)
6. [Where business logic lives](#6-where-business-logic-lives)
7. ["Middleware" equivalents](#7-middleware-equivalents)
8. [Validation](#8-validation)
9. [Error handling](#9-error-handling)
10. [Background work: pg_cron, jobs and the email outbox](#10-background-work-pg_cron-jobs-and-the-email-outbox)
11. [External communication](#11-external-communication)
12. [Known gaps and risks](#12-known-gaps-and-risks)

Related: [Database](05-database-architecture.md) · [Authentication and security](07-authentication-and-security.md)

---

## 1. Operational status (read first)

| Component | Code status | Production status (2026-12-10) |
|---|---|---|
| Postgres schema, RLS, RPCs (migrations 0001–0049) | Implemented | **Applied to 0049** (user-reported 2026-12-10: 0046–0049 applied by hand with preflight/postcheck). |
| 7 Edge Functions (`supabase/functions/*`) | Implemented | **Not deployed** — all 7 returned 404 on 2026-11-11 (`docs/OPERATIONS.md`, `PRODUCTION_STATUS.md`). |
| Razorpay / Resend / `CRON_SECRET` secrets | Names documented | **Not set** (same sources). Payments and email therefore cannot run in production. |
| pg_cron jobs `tangy-platform-jobs`, `tangy-log-expired-access` | Created by 0018/0020 *if* pg_cron is available | Unverified whether scheduled in production; check with `supabase/ops/scheduled_jobs_and_email.readonly.sql`. |
| Email drain schedule (HTTP cron → `send-notification-emails`) | Runbook in `docs/OPERATIONS.md` §2a | **Not scheduled** (no migration creates it; function not deployed). |
| Public booking / accounts / portals | Implemented | Hidden by **LAUNCH_MODE** (`src/config/launch.js`, ON unless `VITE_TEMPORARY_LAUNCH=false`): public pages show "Coming soon", `/sessions` links to a Google Form. Admin console and staff check-in remain live. |

Everything below describes the code **as built**. Statements about live behaviour are labelled.

---

## 2. Architecture overview

```mermaid
flowchart LR
  subgraph Browser["Browser SPA - React + Vite"]
    UI["Pages, portals, admin console"]
    DAL["Data access: src/lib, src/services, src/admin/api.js, src/portal/portalApi.js"]
    RZPJS["Razorpay checkout.js"]
  end

  subgraph Supabase["Supabase project"]
    AUTH["Supabase Auth - email OTP, password"]
    REST["PostgREST - tables under RLS"]
    RPC["RPCs - 205 SECURITY DEFINER functions"]
    STG["Storage - 7 buckets, storage RLS"]
    RT["Realtime - 4 published tables"]
    subgraph EF["Edge Functions - Deno"]
      CO["razorpay-create-order"]
      VP["razorpay-verify-payment"]
      WH["razorpay-webhook"]
      STE["send-ticket-email"]
      SAE["send-approval-email"]
      SNE["send-notification-emails"]
      AIU["admin-invite-user"]
    end
    CRON["pg_cron: run_platform_jobs every 5 min"]
    OUTBOX[("email_outbox")]
  end

  RZP["Razorpay API"]
  RESEND["Resend email API"]
  SCHED["HTTP scheduler with x-cron-secret"]

  UI --> DAL
  DAL -->|"anon or publishable key + user JWT"| AUTH
  DAL --> REST
  DAL --> RPC
  DAL -->|"uploads, signed URLs"| STG
  RT -->|"postgres_changes"| DAL
  DAL -->|"functions.invoke with JWT"| CO
  DAL --> VP
  DAL --> STE
  DAL --> SAE
  DAL --> AIU
  UI --> RZPJS
  RZPJS <-->|"payment modal"| RZP
  CO -->|"POST /v1/orders"| RZP
  RZP -->|"signed webhook"| WH
  CO -->|"service_role: create_pending_booking"| RPC
  VP -->|"service_role: settle_payment"| RPC
  WH -->|"service_role: settle_payment"| RPC
  VP --> OUTBOX
  WH --> OUTBOX
  RPC -->|"notify() inserts"| OUTBOX
  SCHED --> SNE
  SNE -->|"claim_email_batch, complete_email"| OUTBOX
  SNE --> RESEND
  STE --> RESEND
  SAE --> RESEND
  AIU -->|"caller JWT: create_account_invitation"| RPC
  AIU --> RESEND
  CRON --> RPC
```

Key facts:

* **One client.** `src/lib/supabaseClient.js` creates the only supabase-js client (`persistSession`, `autoRefreshToken`) with `VITE_SUPABASE_URL` and the publishable/anon key. There is no BFF, REST or GraphQL layer of our own.
* **Two trust levels in the backend.** Browser calls run as `anon` or `authenticated` and are constrained by RLS plus in-function permission checks. Edge Functions that touch money or queues use the injected `SUPABASE_SERVICE_ROLE_KEY` *after* authenticating the caller themselves, and call RPCs that are `EXECUTE`-granted only to `service_role`.
* **No AI/LLM backend.** There is no model call anywhere. The public "Tangy Assistant" is a rule-based keyword matcher over ~26 canned answers held in the browser (`src/services/aiSupportService.js`, `src/data/mock/aiKnowledge.js`); "request an agent" opens a real human support conversation via `get_or_create_support_conversation`. The admin "Tangy AI" page (`src/admin/pages/AiPage.jsx`) is Planned/disabled; no `admin-ai` function exists.

---

## 3. Why database-as-backend

| Decision | Why | Where |
|---|---|---|
| Put invariants in Postgres (RLS, CHECKs, triggers, RPCs) | A single place enforces rules for every client path (SPA, Table Editor, Edge Functions, future apps). Concurrency is solved with row locks and unique indexes in the same transaction as the write. | `supabase/migrations/*` |
| Sensitive writes only through `SECURITY DEFINER` RPCs | Tables such as `bookings`, `tickets`, `checkins`, `waitlist` have **no** client insert/update policies; the RPC checks `has_permission()` / `auth.uid()` and performs the whole state transition atomically. | 0016, 0017, 0023, 0027 |
| Money paths are `service_role`-only | The browser can never create a priced hold or confirm a booking. Only Edge Functions that verified the caller's JWT or Razorpay's HMAC may call `create_pending_booking`, `settle_payment`, `confirm_booking_and_issue_tickets`. | 0024:242–243, 0027:508–509 |
| Edge Functions only for things SQL cannot do | Outbound HTTPS with secrets (Razorpay, Resend), HMAC over raw webhook bodies, QR PNG generation. They stay thin: validate → call one RPC → call one external API. | `supabase/functions/*` |
| Fixed `search_path` on every SD function | Prevents search-path hijacking of privileged functions. Verified: 0 of 205 SD functions lack `set search_path`. | all migrations |
| Asynchronous side effects through tables (`email_outbox`, `notifications`, `application_notifications`) | Emails and notifications are written in the same transaction as the business change, then drained idempotently. Failures never roll back the business action. | 0015, 0018, 0020 |

Trade-offs: logic is spread over ~49 SQL migrations (function bodies are redefined in later migrations — always read the **latest** `create or replace`), testing needs a Postgres instance (`scripts/test-db.sh`, `scripts/test-db-local.sh`), and two authorisation layers coexist (see [05 §RBAC](05-database-architecture.md#8-rbac-model)).

---

## 4. Services and responsibilities by domain

"Service" here means a cohesive set of tables + RPCs + triggers (+ Edge Function where relevant). Function details are in [05 §Functions](05-database-architecture.md#6-functions-and-rpcs).

| Domain | Responsibility | Main RPCs / functions | Tables | Edge Function | Status |
|---|---|---|---|---|---|
| Identity & accounts | Profile creation, role/active management, invitations | `handle_new_user` (trigger), `admin_set_user_role`, `admin_set_user_active`, `create_account_invitation`, `invitation_preview`, `accept_account_invitation`, `revoke_account_invitation` | `profiles`, `account_invitations`, `person_notes` | `admin-invite-user` | Implemented |
| RBAC | Permission evaluation and editing | `current_role_name`, `has_permission`, `my_permissions`, `set_role_permission`, legacy `is_admin`, `is_staff_or_admin`, `is_super_admin` | `role_permissions` | — | Implemented (dual layer) |
| Applications | Artist / collaboration / crew applications, review, approval and role provisioning | `submit_artist_application`, `review_artist_application`, `approve_*`, `reject_*`, `withdraw_artist_application` | `artist_applications`, `artists`, `collaborations`, `crew_applications`, `application_reviews`, `application_notifications`, `private_enquiries`, `contact_enquiries` | `send-approval-email` | Implemented |
| Events & catalogue | Events, venues, ticket types, programmes, availability signal | `event_availability`, `booking_quote`, `update_session_content`, `set_programme_sessions`, `bump_availability` | `events`, `venues`, `event_ticket_types`, `programmes`, `programme_events`, `event_availability_signal` | — | Implemented |
| Booking & payments | Holds, pricing, settlement, ticket issuance, refunds, comps | `create_pending_booking`, `settle_payment`, `confirm_booking_and_issue_tickets`, `expire_stale_bookings`, `record_webhook_failure`, `admin_cancel_booking`, `admin_cancel_ticket`, `admin_record_refund`, `admin_create_comp_booking` | `bookings`, `tickets`, `payment_webhook_events` | `razorpay-create-order`, `razorpay-verify-payment`, `razorpay-webhook`, `send-ticket-email` | Implemented, **not deployed** |
| Waitlist | Join/leave, offer engine, expiry | `join_waitlist`, `leave_waitlist`, `my_waitlist`, `offer_waitlist_seats`, `expire_waitlist_offers`, `admin_offer_waitlist`, `admin_remove_waitlist_entry` | `waitlist` | — | Implemented |
| Check-in | Single and group check-in, temporary volunteer access | `check_in_ticket`, `can_checkin_event`, `event_checkin_stats`, `get_checkin_history`, `grant_temporary_access`, `revoke_temporary_access`, `request_checkin_access` | `checkins`, `temporary_access`, `access_requests` | — | Implemented |
| Artist portal & line-up | Availability, media, documents, booking requests, line-up | `set_artist_availability`, `find_available_artists`, `save_event_lineup`, `create_artist_request`, `manage_artist_request`, `respond_to_booking_request`, `lock_artist_day` | `artist_availability`, `artist_media`, `artist_documents`, `artist_private_profiles`, `artist_admin_notes`, `assignment_requests`, `event_artists`, `event_artist_details`, `saved_artists` | — | Implemented |
| Partners & operations | Event teams, tasks, requirements, documents, sponsor assets, invoices | `my_portal_events`, `event_member_kind`, `submit_requirement`, `review_requirement`, `close_requirement`, `can_read_event_file`, `can_write_event_file` | `event_assignments`, `event_tasks`, `event_requirements`, `event_documents`, `sponsor_assets`, `sponsor_deliverables`, `partner_invoices`, `*_profiles` | — | Implemented |
| Content CMS | TV, diary, gallery, programmes, announcements | `content_can`, `content_guard_publish` (trigger), `content_media_is_public` | `tv_videos`, `diary_posts`, `gallery_albums`, `gallery_photos`, `announcements` | — | Implemented |
| Messaging | Support and partner conversations | `get_or_create_support_conversation`, `send_message`, `my_conversations`, `admin_conversations`, `start_partner_conversation`, `start_private_artist_conversation` | `conversations`, `conversation_participants`, `messages`, `message_read_states` | — | Implemented |
| Notifications & email | In-app notifications, email queue | `notify`, `notify_permission_holders`, `my_notifications`, `mark_notifications_read`, `claim_email_batch`, `complete_email` | `notifications`, `notification_preferences`, `email_outbox` | `send-notification-emails` | Implemented; drain **not scheduled** |
| Reports & admin | Dashboards, reports, search, settings, audit | `admin_dashboard_summary`, `report_*`, `admin_search`, `admin_calendar`, `update_system_setting`, `get_runtime_settings`, `audit_write` | `audit_logs`, `system_settings`, `platform_job_runs` | — | Implemented |
| Scheduler | Periodic maintenance | `run_platform_jobs`, `log_expired_access` | `platform_job_runs`, `event_reminders_sent` | — | Implemented; production schedule unverified |

### Service interaction diagram

```mermaid
flowchart TD
  subgraph Clients["Callers"]
    SPA["SPA with user JWT"]
    EFN["Edge Functions with service_role"]
    CRONJ["pg_cron"]
  end

  subgraph Core["Postgres services"]
    RBAC["RBAC: has_permission, my_permissions"]
    APPS["Applications: approve_*, review_artist_application"]
    BOOK["Booking: create_pending_booking, settle_payment"]
    TIX["Tickets: confirm_booking_and_issue_tickets"]
    WL["Waitlist: offer_waitlist_seats"]
    CHK["Check-in: check_in_ticket"]
    NOTIF["Notify: notify, notify_permission_holders"]
    AUD["Audit: audit_write, audit_row_change"]
    JOBS["Jobs: run_platform_jobs"]
  end

  OUT[("email_outbox")]
  SIG[("event_availability_signal")]

  SPA --> RBAC
  SPA --> APPS
  SPA --> CHK
  SPA --> WL
  EFN --> BOOK
  BOOK --> TIX
  BOOK -->|"waitlist conversion"| WL
  BOOK -->|"needs_review alert"| NOTIF
  WL -->|"offer made"| NOTIF
  APPS -->|"role provisioning"| RBAC
  APPS --> NOTIF
  CHK --> AUD
  BOOK --> AUD
  APPS --> AUD
  WL --> AUD
  NOTIF --> OUT
  BOOK -->|"trigger bump"| SIG
  WL -->|"trigger bump"| SIG
  CRONJ --> JOBS
  JOBS -->|"expire_stale_bookings"| BOOK
  JOBS -->|"expire_waitlist_offers"| WL
  JOBS -->|"reminders, overdue tasks"| NOTIF
  CHK -->|"has_active_access"| RBAC
```

Cross-service coupling happens **inside the database**: e.g. a cancelled booking fires `bookings_release_to_waitlist` → `waitlist_on_booking_release` → `offer_waitlist_seats` → `notify()` → `email_outbox`, all in the cancelling transaction.

---

## 5. Edge Functions

Location: `supabase/functions/` — 7 functions plus `_shared/` (`caller.ts`, `cors.ts`, `crypto.ts`, `email.ts`, `ticketEmail.ts`). All are `Deno.serve` handlers importing `https://esm.sh/@supabase/supabase-js@2` (floating minor; no `deno.json`/lockfile). There is **no `supabase/config.toml`**; `verify_jwt` is controlled only by deploy flags documented in `supabase/README.md` and `docs/OPERATIONS.md` (`--no-verify-jwt` for `razorpay-webhook` and `send-notification-emails`).

| Function | Caller | Authentication | Authorisation | DB key | External | Secrets (names) |
|---|---|---|---|---|---|---|
| `razorpay-create-order` | `src/lib/bookingService.js` ← `src/pages/BookingPage.jsx` | Gateway JWT + `auth.getUser()` | Any signed-in user; DB enforces holds, capacity, rate limit | service_role after auth | Razorpay `POST /v1/orders` (Basic auth) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` |
| `razorpay-verify-payment` | `bookingService.verifyPayment` (Razorpay `handler`) | Gateway JWT + `getUser()` | `booking.user_id === user.id` (403) and order id match; HMAC of `order_id|payment_id` | service_role | — | `RAZORPAY_KEY_SECRET` |
| `razorpay-webhook` | Razorpay | **No JWT** (`--no-verify-jwt`); HMAC-SHA256 of raw body vs `X-Razorpay-Signature`, timing-safe | Signature only | service_role | — | `RAZORPAY_WEBHOOK_SECRET` |
| `send-ticket-email` | BookingPage after verify; admin resend `src/admin/components/Bookings.jsx` | Gateway JWT + `getUser()` | Booking owner, or active `admin`/`super_admin`, or active `staff` with `is_assigned_to_event` (run under caller JWT) | service_role | Resend | email vars |
| `send-approval-email` | `src/services/notificationService.js` ← `src/admin/pages/ApplicationsPage.jsx` | Gateway JWT + `getUser()` | `activeRole()` in `admin`, `super_admin` | service_role | Resend | email vars, `SITE_URL` |
| `send-notification-emails` | HTTP scheduler (manual setup) | **No JWT**; `Authorization: Bearer <service role key>` or `x-cron-secret == CRON_SECRET` | Secret only | service_role | Resend | `CRON_SECRET`, email vars, `SITE_URL` |
| `admin-invite-user` | `src/admin/api.js` (Users & roles) | Gateway JWT + `getUser()` | Delegated to `create_account_invitation` (`roles.manage` / `staff.invite`) run **with the caller's JWT** | **caller JWT only** (never service role) | Resend | `SITE_URL` (503 if unset), email vars |

`_shared` modules:

| Module | Role |
|---|---|
| `_shared/cors.ts` | `corsFor`, `jsonResponse`, `handleOptions`. Allow-list from `ALLOWED_ORIGINS` (comma-separated) or `SITE_URL`; echoes only an allowed origin; never `*`; with neither set only loopback origins are allowed (fail closed). Methods `POST, OPTIONS`; `Vary: Origin`. |
| `_shared/crypto.ts` | `hmacSha256Hex` (WebCrypto), `timingSafeEqual`, `requireSecret(name)` (returns null if missing or shorter than 8 characters, so an HMAC is never keyed with `"undefined"`). |
| `_shared/caller.ts` | `activeRole(admin, userId)` — reads `profiles.role`, `is_active` with the service client; null unless active. JWT metadata and request bodies are never trusted for roles. |
| `_shared/email.ts` | Provider abstraction: `EMAIL_PROVIDER` = `resend` (default) / `mailpit` / `log` / `disabled`; `sendEmail` never throws and returns `{ok, error?, notConfigured?}`; full HTML `esc()`. |
| `_shared/ticketEmail.ts` | Ticket email builder, outbox enqueue with dedupe key `ticket.confirmed:<booking_id>`, server-side QR PNG (`esm.sh/qrcode@1.5.4`) of `TANGY:BOOKING:<group_token>`; recipient is always the booking owner's `profiles.email`. |

### Edge Function request lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant GW as Supabase gateway
  participant F as Edge Function
  participant AU as Supabase Auth
  participant DB as Postgres
  participant X as External API

  B->>GW: OPTIONS preflight
  GW->>F: forward
  F-->>B: handleOptions with corsFor allow-list
  B->>GW: POST with Authorization Bearer user JWT
  GW->>GW: verify_jwt unless deployed with no-verify-jwt
  GW->>F: request
  F->>F: method check, parse and validate body
  F->>AU: auth.getUser with caller JWT
  AU-->>F: user or 401
  F->>DB: activeRole or ownership check, service client
  alt not allowed
    F-->>B: 403 jsonResponse
  else allowed
    F->>DB: rpc as service_role or caller JWT
    DB-->>F: result or exception with code prefix
    F->>X: optional Razorpay or Resend call
    X-->>F: response
    F->>DB: record status, for example markTicketEmail
    F-->>B: jsonResponse 2xx or mapped 4xx/5xx
  end
```

Webhook and cron variants skip CORS and the gateway JWT check; the first step after method check is the HMAC or secret comparison.

### Function-specific behaviour (summary)

* **`razorpay-create-order`** validates `eventId`, `quantity` (1–50), `tierId` (`/^[a-z][a-z0-9_]{0,31}$/`), attendee name/email/Indian mobile, `attendeeNames[]` (length = quantity), `details{}`; reads the event (allows `sold-out` only for a user holding a live waitlist offer); calls `create_pending_booking` with `p_amount: null` ("priced by the database"); resumes an identical hold's existing order (`resumed: true`); otherwise creates the Razorpay order for `amount*100` paise and attaches the order id only `where status='pending' and razorpay_order_id is null`. Returns `{order_id, amount, currency:'INR', key_id, booking_id}` — the public key id comes from the server, `VITE_RAZORPAY_KEY_ID` is unused.
* **`razorpay-verify-payment`** is idempotent for already confirmed+verified bookings; verifies HMAC; calls `settle_payment(..., p_amount_paise: null, 'verify')` (the amount check therefore happens only on the webhook path); returns 409 `{review:true}` on `needs_review`; enqueues the ticket email.
* **`razorpay-webhook`** derives a dedupe id from the **signed** body (`<event>:<payment.id>` or `<event>:<refund.id>`), inserts into `payment_webhook_events` (unique `event_id`); on 23505 re-reads and returns 200 if processed. Handles `payment.captured`/`order.paid` → `settle_payment(…, 'webhook')`; `payment.authorized` → `payment_status='authorized'`; `payment.failed` → `payment_status='failed'` but keeps the hold; `refund.processed` → monotonic `refunded_amount`, `partially_refunded|refunded`. Retryable failures → 500 (Razorpay redelivers); permanent → `record_webhook_failure` + 200. The file itself flags payload shapes as **not verified against live Razorpay** (`razorpay-webhook/index.ts:25-33`).
* **`send-ticket-email`**: 409 if not confirmed; skips if already sent unless `force`; avoids duplicates when an outbox row exists. `force` is honoured for the owner too (see [07 register](07-authentication-and-security.md#vulnerability-register)).
* **`send-approval-email`** requires an `application_notifications` row (inserted by `approve_*`), sends only `approval` type (no rejection sender exists), and is triggered **only from the admin's browser** after the approve RPC.
* **`send-notification-emails`** — see §10.
* **`admin-invite-user`** generates a 32-byte token, stores only its SHA-256 via `create_account_invitation` (72 h expiry, single use), emails `SITE_URL/invitation#token=…` (fragment, so not in server logs), records `set_invitation_email_status`, and returns `invite_url` once if email was not sent. It never creates an auth user.

---

## 6. Where business logic lives

| Logic | Location | Notes |
|---|---|---|
| Price calculation | `booking_quote(event, ticket_type, qty)` (0026) | `event_ticket_types.price * qty` + `bookings.tax_percent` setting; integer rupees. Client calls it for display only. |
| Capacity / overselling | `create_pending_booking` (latest 0038), `settle_payment` (0027), `offer_waitlist_seats` (0027/0044), `admin_create_comp_booking` | Event row `FOR UPDATE` on every capacity decision. |
| Payment confirmation | `settle_payment` (0027) → `confirm_booking_and_issue_tickets` (0023) | `service_role` only. |
| Booking cutoff | `event_booking_closed` (0038) | Compares event date to the event's local date (`timezone`, default `Asia/Kolkata`). |
| Application state machines | `guard_application_start`, `guard_artist_application`, `review_artist_application`, `approve_*` | Status transitions enforced by triggers and RPCs. |
| Role provisioning | `approve_*` RPCs, `admin_set_user_role`, `accept_account_invitation`; guarded by `prevent_role_self_escalation` | See [05 §Flows](05-database-architecture.md#12-critical-transaction-flows). |
| Notifications fan-out | `notify()` and ~19 `notify_on_*` trigger functions | Preferences respected unless critical. |
| Line-up clash detection | `assert_artist_bookable`, `assert_no_slot_overlap`, `lock_artist_day` | Advisory lock per artist-day. |
| Content publishing | `content_guard_publish` trigger | Publishing requires `content.publish`. |
| Email rendering | Edge Functions (`_shared/email.ts`, `_shared/ticketEmail.ts`) | The DB only stores subject/body/link for generic notifications. |
| Presentation rules | React (`src/admin/rbac.js` nav, `Guard`) | UI-only; never an authority. |

---

## 7. "Middleware" equivalents

There is no Express-style middleware chain. Cross-cutting concerns are implemented as follows:

| Concern | Mechanism | Where |
|---|---|---|
| Authentication | Supabase Auth JWT; PostgREST sets `auth.uid()`; Edge gateway `verify_jwt` + `auth.getUser()` | Supabase platform, each function |
| Authorisation (row level) | RLS policies on all 63 tables and on `storage.objects` (198 policies) | 0002 onwards |
| Authorisation (action level) | `has_permission('x.y')` inside SD RPCs; legacy `is_admin()` / `is_staff_or_admin()` in 38 policies | 0017, 0018 |
| Active-account gate | `current_role_name()` returns NULL for `is_active=false`, so all permission checks fail | 0017 |
| Field-level write guards | `BEFORE` triggers: `prevent_role_self_escalation`, `guard_profile_identity`, `guard_artist_self_edit`, `guard_artist_media`, `guard_event_assignment_response`, `guard_sponsor_tier`, `person_notes_guard`, … | 0003, 0035, 0040, 0047, 0049 |
| CORS | `_shared/cors.ts` allow-list, fail closed | Edge Functions |
| Audit | `audit_row_change(tag)` trigger on 17 tables, `audit_booking_system_change`, explicit `audit_write()` in RPCs; `audit_logs` append-only | 0017 onwards |
| Rate limiting | DB-level only: checkout `bookings.hold_rate_limit` per `hold_rate_window_minutes` (`RATE_LIMITED`), one hold per account, duplicate-application guards; Supabase Auth's own limits | 0025, 0037. **None in Edge Functions.** |
| Idempotency | Unique keys: `payment_webhook_events.event_id`, `email_outbox.dedupe_key`, `application_notifications(source_table, source_id, notification_type)`, `bookings_one_active_hold`, `checkins.ticket_id` | 0007, 0015, 0016, 0020, 0037 |
| Timestamps | `set_updated_at` trigger on 24 tables | various |

---

## 8. Validation

Validation is layered; the database layer is authoritative.

| Layer | Examples | Where |
|---|---|---|
| UI | Required fields, formats, quantity bounds, Google Form URL allow-list | React forms, `src/lib/bookingForm.js`, `src/config/launch.js` |
| Edge Function input | Type/regex checks for quantity, tier code, email, Indian mobile, attendee names; body shape for webhook | `razorpay-create-order/index.ts`, others |
| Function arguments | `valid_attendee_names`, `valid_booking_questions`, `booking_answers_error`, quantity bounds vs `events.booking_min/max_quantity`, active ticket type, reasons required for cancellations/refunds | 0023, 0024, 0026, 0037/0038 |
| CHECK constraints | `events.status` values; booking quantity 1–50; `event_ticket_types.price` 0–1,000,000 + `enforce_ticket_type_price` (≥ ₹1, 0039); `bookings.payment_status` list; instagram regex; note lengths; `messages.content` 1–4000; `notifications.link` must start with `/`; `temporary_access` ≤ 24 h; `artist_applications.data` < 200 kB; partner URLs must be `https://` (0047); `system_settings.key` format | many migrations |
| Guard triggers | Forced `pending` status and cleared review fields on applicant inserts (`guard_application_start`, 0035); immutable identity columns; whitelisted artist self-edit columns (0040); publish permission (`content_guard_publish`) | 0035, 0040, 0028 |
| Unique / partial indexes | One active hold per account, one active waitlist entry per user/event, one artist row per account, one open invitation per email | 0027, 0030, 0035, 0037 |
| Storage | Bucket `file_size_limit` / `allowed_mime_types`; path-prefix policies (`<artist_id>/…`, `<uid>/…`, `events/<event_id>/…`) | 0013, 0020, 0029, 0033, 0041, 0047 |

---

## 9. Error handling

### Database errors

RPCs raise `plpgsql` exceptions in two styles:

1. **Coded messages** — `raise exception 'CODE: human text'`. Codes found in migrations: `INVALID_DETAILS` (30 sites), `SOLD_OUT` (15), `EVENT_NOT_FOUND` (9), `INVALID_QUANTITY` (8), `INVALID_ATTENDEE_NAMES` (6), `INVALID_TICKET_TYPE` (5), `DUPLICATE_APPLICATION` (5), `WAITLIST_CLOSED`, `SEATS_AVAILABLE`, `RATE_LIMITED`, `INVALID_SLUG`, `INVALID_FIELD`, `HOLD_IN_PROGRESS`, `BOOKING_NOT_FOUND`, `ALREADY_WAITLISTED`, `EVENT_CLOSED`.
2. **SQLSTATE codes** — `errcode = '42501'` (insufficient privilege, 20 sites) and `23514` (check violation); user-facing messages raised with `hint = 'tangy:user'` (0034).

Status-returning RPCs avoid exceptions where the caller must branch: `settle_payment` returns `{result: confirmed | already_confirmed | needs_review | not_found}`; `check_in_ticket` returns states such as `already_checked_in`, `not_assigned`, `access_expired`.

### Edge Function mapping

`razorpay-create-order` maps DB message prefixes (regex) to HTTP: 400 `INVALID_*`; 404 event; 409 `EVENT_CLOSED`, `HOLD_IN_PROGRESS`, `SOLD_OUT`, `bookings_one_active_hold` violation, superseded hold; 429 `RATE_LIMITED`; 502 Razorpay failure (hold released → `failed`); 503 Razorpay keys missing (hold released); 500 otherwise. The webhook distinguishes retryable (500) from permanent (200 + `record_webhook_failure`, which alerts `payments.view` holders). Email functions never throw on provider failure; they record `failed`/`not_configured` status.

### Frontend mapping

`friendlyError` in `src/admin/api.js` (re-exported by `src/portal/portalApi.js`):

| Input | Output |
|---|---|
| `42501` or "row-level security / permission denied" | "You don't have permission to do that." (`forbidden: true`) |
| Network failure | "Network error — check your connection and try again." |
| `23505` | "That already exists." |
| `hint === 'tangy:user'` | message passed through |
| `P0001` matching the `SAFE_RPC_MESSAGE` prefix whitelist | message passed through |
| anything else | "Something went wrong. Please try again." (details logged in dev only) |

`update()` in `src/admin/api.js` and `changeRows()` in `src/lib/mutation.js` treat "0 rows changed" as a refusal, because RLS silently filters unauthorised updates. There is no automatic retry/backoff for data calls.

Observability: Edge Functions log with `console.*` only (no Sentry/structured logging); DB-side failures of note are persisted (`payment_webhook_events.processing_error`, `email_outbox.last_error`, `platform_job_runs.result`, `audit_logs`).

---

## 10. Background work: pg_cron, jobs and the email outbox

| Job | Schedule | Defined in | What it does |
|---|---|---|---|
| `tangy-platform-jobs` | `*/5 * * * *` → `select public.run_platform_jobs()` | 0020:2020–2027 (created only if pg_cron is available; otherwise a NOTICE says to schedule externally) | Calls `run_platform_jobs(p_source text default 'scheduler')` (latest 0034:1174) |
| `tangy-log-expired-access` | `*/5 * * * *` → `select public.log_expired_access()` | 0018:1055–1060 (only if pg_cron already installed) | Writes `access.expired` audit rows |
| Email drain | every 1–2 min, HTTP POST with `x-cron-secret` | **Not in migrations**; `docs/OPERATIONS.md` §2a; locally `scripts/run-jobs.sh emails` | Drains `email_outbox` via `send-notification-emails` |

`run_platform_jobs` is single-flight (`pg_try_advisory_xact_lock(hashtext('tangy.run_platform_jobs'))`; an overlapping run is logged as skipped in `platform_job_runs`) and runs **8 jobs** in order:

1. `expire_stale_bookings` — unpaid holds older than `bookings.pending_timeout_minutes` → `expired`
2. `expire_waitlist_offers` — lapsed offers (`SKIP LOCKED`) → re-offer
3. `expire_booking_requests` — unanswered artist booking requests
4. `send_event_reminders` — deduped through `event_reminders_sent`
5. `notify_overdue_tasks`
6. `notify_expiring_access`
7. `log_expired_access`
8. `send_availability_reminders`

All jobs are idempotent. Each returns a count recorded in `platform_job_runs.result`.

### Scheduled jobs and outbox pipeline

```mermaid
flowchart LR
  CRON["pg_cron every 5 min"] --> RPJ["run_platform_jobs - advisory lock"]
  RPJ --> J1["expire_stale_bookings"]
  RPJ --> J2["expire_waitlist_offers"]
  RPJ --> J3["expire_booking_requests"]
  RPJ --> J4["send_event_reminders"]
  RPJ --> J5["notify_overdue_tasks"]
  RPJ --> J6["notify_expiring_access"]
  RPJ --> J7["log_expired_access"]
  RPJ --> J8["send_availability_reminders"]
  RPJ --> RUNS[("platform_job_runs")]

  TRG["Business triggers and RPCs"] --> NOTIFY["notify()"]
  J1 --> NOTIFY
  J2 --> NOTIFY
  J4 --> NOTIFY
  J5 --> NOTIFY
  J6 --> NOTIFY
  J8 --> NOTIFY
  NOTIFY -->|"in-app"| NTF[("notifications")]
  NOTIFY -->|"dedupe_key, on conflict do nothing"| OB[("email_outbox: queued")]
  TKT["verify-payment and webhook: enqueueTicketEmail"] --> OB
  NTF -->|"Realtime INSERT"| BELL["Portal notification bell"]

  HTTP["HTTP scheduler with x-cron-secret"] --> SNE["send-notification-emails"]
  SNE -->|"claim_email_batch 25, FOR UPDATE SKIP LOCKED"| OB
  SNE --> RS["Resend"]
  SNE -->|"complete_email: sent, requeue, failed at 5"| OB
```

Outbox rules (0020): `claim_email_batch(n)` moves `queued → sending` (and reclaims rows stuck in `sending` > 10 min), increments `attempts`, max 5; `complete_email(id, ok, err)` sets `sent`, back to `queued`, or `failed`. `notify()` dedupe key is per user + type + link + title per hour (chat messages per thread per 15 min). If no provider is configured, `send-notification-emails` returns `{configured:false}` and leaves the queue untouched. Ticket rows (`ticket.confirmed`) are re-rendered from the booking with a QR attachment; generic rows use `notificationHtml` with `SITE_URL + link` (relative links only). Admins with `settings.manage` see the queue in Admin → Email delivery.

Other queues: `application_notifications` (0015, drained by `send-approval-email`), `bookings.ticket_email_status/_error/_sent_at` (mirrored by `_shared/ticketEmail.ts`), `account_invitations.email_status`.

Realtime publication `supabase_realtime`: `conversations`, `messages` (0008), `notifications` (0018), `event_availability_signal` (0029; carries only a version counter, no counts or PII).

---

## 11. External communication

| System | Direction | Protocol / auth | Data | Failure handling |
|---|---|---|---|---|
| Razorpay Orders API | Edge → Razorpay | HTTPS, Basic `RAZORPAY_KEY_ID:RAZORPAY_KEY_SECRET` | amount (paise), receipt (registration code), notes `{event_id, user_id}` | 502/503 and the hold is released |
| Razorpay Checkout | Browser ↔ Razorpay | `checkout.js` from `checkout.razorpay.com` (CSP-allowed) | order id, prefill name/email/phone | handler result untrusted until HMAC verified |
| Razorpay webhooks | Razorpay → Edge | HTTPS, HMAC-SHA256 `X-Razorpay-Signature` | payment/refund events | 500 retry / 200 permanent; logged in `payment_webhook_events` |
| Resend | Edge → Resend | HTTPS `POST https://api.resend.com/emails`, bearer `RESEND_API_KEY` | to, subject, HTML, PNG attachment | never throws; status recorded |
| Supabase Auth mailer | Supabase → user | Supabase SMTP/template (dashboard setting) | OTP codes, magic links | Supabase-managed |
| esm.sh | Edge cold start | HTTPS module imports | `supabase-js@2`, `qrcode@1.5.4` | function fails to boot if unreachable |
| Sentry / CloudWatch RUM | Browser → vendor | DSN / Cognito guest pool | errors, Web Vitals (PII stripped) | swallowed |

---

## 12. Known gaps and risks

| # | Item | Impact | Reference |
|---|---|---|---|
| 1 | Edge Functions and secrets not deployed | Payments and emails cannot run in production | `docs/OPERATIONS.md` |
| 2 | No `supabase/config.toml`; `--no-verify-jwt` must be remembered | A redeploy without the flag breaks the webhook/cron with gateway 401s | `supabase/README.md` |
| 3 | Email drain cron not provisioned by migrations | Notification emails accumulate in `email_outbox` | `docs/OPERATIONS.md` §2a |
| 4 | Approval emails triggered only client-side; no rejection email sender | An admin browser failure delays approval email until manual resend | `send-approval-email` |
| 5 | Superseded-checkout late payment can confirm a second booking (H-01) | Double charge requiring manual refund | [07 register](07-authentication-and-security.md#vulnerability-register) |
| 6 | No rate limiting in Edge Functions; owner can `force` ticket email resends | Resend quota abuse | [07 register](07-authentication-and-security.md#vulnerability-register) |
| 7 | Floating `esm.sh/@supabase/supabase-js@2` imports, no lockfile | Non-reproducible deploys, supply chain | all functions |
| 8 | Webhook payload shapes unverified against live Razorpay | Captured payments might not settle | `razorpay-webhook/index.ts:25-33` |
| 9 | Edge observability is console-only | Customer-facing payment errors invisible | all functions |
| 10 | No CI runs the 35 SQL test suites | Regressions in RLS/pricing can ship | `supabase/tests/` |
