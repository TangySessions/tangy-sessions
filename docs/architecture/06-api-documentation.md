# 06 — API Documentation

Tangy World has no application server and no REST or GraphQL API of its own. Its API surface is the Supabase project, which offers four things:

- **(a)** PostgREST access to tables and views. RLS protects every one.
- **(b)** Postgres RPC functions, called with `supabase.rpc()`. Most are `SECURITY DEFINER` and check the caller's permission inside the function.
- **(c)** Seven Deno Edge Functions under `/functions/v1/<name>`, for anything that needs a secret: Razorpay, Resend and invitation tokens.
- **(d)** Storage and Realtime.

This document covers each of these: what it accepts and returns, who may call it, and which frontend module uses it. The database objects themselves are described in [Database architecture](05-database-architecture.md). Client-side patterns are in [Frontend architecture](03-frontend-architecture.md), and journeys that combine these APIs are in [Data flow and sequence diagrams](11-data-flow-and-sequence-diagrams.md).

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

**Contents**
1. [Operational status](#1-operational-status)
2. [API surface overview and dependency diagram](#2-api-surface-overview-and-dependency-diagram)
3. [Conventions](#3-conventions)
4. [Request lifecycle](#4-request-lifecycle)
5. [Edge Functions](#5-edge-functions)
6. [RPC functions by domain](#6-rpc-functions-by-domain)
7. [Tables and views accessed from the frontend](#7-tables-and-views-accessed-from-the-frontend)
8. [Storage API usage](#8-storage-api-usage)
9. [Realtime channels](#9-realtime-channels)
10. [Known gaps and risks](#10-known-gaps-and-risks)

---

## 1. Operational status

| Surface | Code state | Production state on 2026-12-10 |
|---|---|---|
| PostgREST tables and views, RPCs | Migrations 0001–0049 | The user reports that **0046–0049 were applied on 2026-12-10**. Production was at 0045 before that. Rollout followed the rehearsed procedure: `supabase/preflight/*_preflight.sql` → apply → `*_postcheck.sql`. Rollbacks are in `supabase/rollbacks/*.down.sql`, and those 12 safety files are not committed yet. The frontend that calls the 0046–0049 objects (saved artists, public artist media, partner pages, ⌘K people search, person notes) is on this branch, and **this branch is not deployed**. |
| Edge Functions (7) | `supabase/functions/*` | **Not deployed.** All seven returned 404 on 2026-11-11 (`docs/OPERATIONS.md`, `PRODUCTION_STATUS.md`). The Razorpay, Resend and `CRON_SECRET` secrets are not set. |
| Email-drain scheduler | Set up by hand (`docs/OPERATIONS.md` §2a) | Not configured |
| Public booking | `BookingPage` → Edge Functions | Hidden by `LAUNCH_MODE` (`src/config/launch.js`, on by default) |

---

## 2. API surface overview and dependency diagram

| Kind | Count | Access path |
|---|---|---|
| Tables | 63 in `public`, RLS on all | `supabase.from(table)`; about 57 used from `src/` |
| Views | 5: `public_artists`, `public_artist_media` (0046), `public_partners` (0047), `attendee_tickets`, `applications_overview` | `supabase.from(view)` |
| Functions | 237 in total (205 SECURITY DEFINER); about 100 distinct names called from `src/`; 113 executable by `anon` | `supabase.rpc(name, args)` |
| Edge Functions | 7 + `_shared/` (5 modules) | `supabase.functions.invoke(name)`, Razorpay servers, or a scheduler |
| Storage buckets | 7 | `supabase.storage.from(bucket)` + an XHR upload helper |
| Realtime channels | 4 kinds | `supabase.channel().on('postgres_changes')` |

```mermaid
flowchart LR
  subgraph FE["Frontend modules"]
    LIB["src/lib: contentService, archiveService, savedArtists"]
    BOOK["lib/bookingService + BookingPage"]
    HOOK["hooks/useSessionDetail + booking components"]
    CHK["lib/checkinService + TangyWorldCheckInPage"]
    ADM["admin/api.js + admin pages"]
    POR["portal/portalApi.js + PartnerProfileEditor"]
    ART["artist/portal/api.js + workspaceApi"]
    CHAT["services/chatService"]
    NOTE["services/notificationService"]
  end
  subgraph DB["Postgres via PostgREST"]
    VIEWS["Public views: public_artists, public_artist_media, public_partners"]
    TABLES["Tables under RLS"]
    RPCPUB["Public RPCs: booking_quote, event_availability, invitation_preview"]
    RPCAUTH["Authenticated RPCs: waitlist, check_in_ticket, messaging, artist"]
    RPCADM["Permission-guarded RPCs: admin_search, approve, reports"]
    RPCSVC["Service-role RPCs: create_pending_booking, settle_payment, claim_email_batch"]
  end
  subgraph EF["Edge Functions"]
    CO["razorpay-create-order"]
    VP["razorpay-verify-payment"]
    WH["razorpay-webhook"]
    STE["send-ticket-email"]
    SAE["send-approval-email"]
    SNE["send-notification-emails"]
    AIU["admin-invite-user"]
  end
  RZP["Razorpay API"]
  RS["Resend API"]
  CRON["HTTP scheduler"]
  LIB --> VIEWS
  LIB --> TABLES
  HOOK --> RPCPUB
  HOOK --> RPCAUTH
  BOOK --> CO
  BOOK --> VP
  BOOK --> STE
  CHK --> RPCAUTH
  ADM --> RPCADM
  ADM --> TABLES
  ADM --> AIU
  ADM --> STE
  NOTE --> SAE
  POR --> RPCAUTH
  POR --> TABLES
  ART --> TABLES
  ART --> RPCAUTH
  CHAT --> RPCAUTH
  CO --> RPCSVC
  VP --> RPCSVC
  WH --> RPCSVC
  SNE --> RPCSVC
  AIU --> RPCADM
  CO --> RZP
  RZP --> WH
  STE --> RS
  SAE --> RS
  SNE --> RS
  AIU --> RS
  CRON --> SNE
```

---

## 3. Conventions

### 3.1 Authentication headers

| Caller | Headers | Notes |
|---|---|---|
| Browser → PostgREST / RPC / Storage | `apikey: <publishable or anon key>`, `Authorization: Bearer <user JWT>` (or the anon key when signed out) | supabase-js adds both. The key comes from `VITE_SUPABASE_PUBLISHABLE_KEY` (legacy `VITE_SUPABASE_ANON_KEY`). A service key in any `VITE_*` variable fails the build (`assertNoSecretInBrowserEnv`). |
| Browser → Edge Function | Same, through `supabase.functions.invoke(name, { body })` | The gateway checks the JWT for 5 of the 7 functions |
| Razorpay → `razorpay-webhook` | `X-Razorpay-Signature: hex(HMAC-SHA256(raw body, RAZORPAY_WEBHOOK_SECRET))` | Deploy with `--no-verify-jwt` |
| Scheduler → `send-notification-emails` | `x-cron-secret: <CRON_SECRET>` or `Authorization: Bearer <service role key>` | Deploy with `--no-verify-jwt` |
| Edge Function → Postgres | Service role key (except `admin-invite-user`, which uses the caller's JWT) | Identity always comes from `auth.getUser()` on the caller's JWT, never from the request body |

There is no `supabase/config.toml`. `verify_jwt` therefore depends on deploy flags, documented in `supabase/README.md` and `docs/OPERATIONS.md`. If someone redeploys the webhook or the cron function without `--no-verify-jwt`, the gateway rejects their calls with 401.

### 3.2 Errors

| Source | Shape | Frontend handling |
|---|---|---|
| PostgREST / RPC | `{ code, message, details, hint }`. Common codes: 42501 permission or RLS, 23505 unique violation, P0001 `raise exception` from guards. Some guards set `hint = 'tangy:user'` to mark text that is safe to show. | `friendlyError()` (`src/admin/api.js`) maps these to safe text. `changeRows()` (`src/lib/mutation.js`) treats 0 updated rows as a refusal. |
| RLS-filtered SELECT | Fewer rows, no error | Screens show an empty state; `PersonOverview` shows "Not available for your role" when a query errors |
| Edge Functions | JSON `{ error: string, ...extra }` with an HTTP status. Bodies on 4xx are user-safe. | `bookingService` and `notificationService` parse `error.context` to show that text |

### 3.3 Idempotency

There is no HTTP `Idempotency-Key` header. Idempotency comes from the database and from deterministic keys:

| Operation | Key / mechanism |
|---|---|
| Checkout create | One pending hold per account (`bookings_one_active_hold` + a per-user advisory lock). Re-sending the same details returns the existing order with `resumed: true`. The browser also reuses its last order when the JSON payload fingerprint is unchanged (`BookingPage.jsx`). |
| Payment settlement | `settle_payment` returns `already_confirmed`. Webhook events are deduplicated by `payment_webhook_events.event_id` (unique), built as `<event>:<payment id or refund id>` from the signed body. |
| Ticket issuance | `confirm_booking_and_issue_tickets` inserts tickets only if the booking has none |
| Ticket email | `email_outbox.dedupe_key = 'ticket.confirmed:<booking_id>'` |
| Notification emails | `notify()` dedupe key per user + type + link + title per hour (chat messages per thread per 15 minutes) |
| Approval email | `application_notifications (source_table, source_id, notification_type)` unique; status `sent` is skipped unless `force` |
| Check-in | `checkins.ticket_id` unique + row locks |
| Waitlist | `waitlist_one_active_per_user` |

### 3.4 CORS

`supabase/functions/_shared/cors.ts`:
- **Allowed origins.** The allow-list comes from `ALLOWED_ORIGINS` (comma-separated), falling back to `SITE_URL`. If neither is set, only `http://localhost:*` and `127.0.0.1` are allowed, so the function fails closed. The response echoes the request origin only when it is allowed and never sends `*`.
- **Methods and headers.** Methods are `POST, OPTIONS`. Allowed headers are `authorization, x-client-info, apikey, content-type`. Responses include `Vary: Origin`.
- **Exception.** `razorpay-webhook` sends no CORS headers.

---

## 4. Request lifecycle

### 4.1 PostgREST and RPC path

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser module
  participant SJ as supabase-js
  participant GW as Supabase API gateway
  participant PR as PostgREST
  participant PG as Postgres
  participant FN as RPC SECURITY DEFINER
  B->>SJ: supabase.rpc name args, or from table select
  SJ->>SJ: refresh access token if near expiry
  SJ->>GW: HTTPS POST /rest/v1/rpc/name with apikey and Bearer JWT
  GW->>PR: forward request
  PR->>PG: set role anon or authenticated, set request.jwt.claims
  alt table or view request
    PG->>PG: apply RLS policies using auth.uid and has_permission
    PG-->>PR: visible rows only
  else RPC request
    PG->>PG: check EXECUTE grant for role
    PG->>FN: run as function owner with fixed search_path
    FN->>FN: guard via auth.uid, current_role_name, has_permission
    alt guard fails
      FN-->>PR: raise 42501 or P0001 with message
    else guard passes
      FN->>PG: locks, writes, audit_write, notify
      FN-->>PR: result rows or json
    end
  end
  PR-->>SJ: JSON body or error object
  SJ-->>B: data and error
  B->>B: friendlyError or changeRows maps error to safe text
```

Note that `current_role_name()` returns a role only when `profiles.is_active` is true. A deactivated account therefore fails every permission check, even while its JWT is still valid.

### 4.2 Edge Function path

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant GW as Functions gateway
  participant EF as Edge Function
  participant AU as Supabase Auth
  participant PG as Postgres service role
  participant EX as Razorpay or Resend
  B->>GW: OPTIONS preflight
  GW->>EF: OPTIONS
  EF-->>B: 200 ok with CORS headers, origin echoed only if allowed
  B->>GW: POST /functions/v1/name with Bearer JWT
  alt verify_jwt on
    GW->>GW: validate JWT signature and expiry
  else verify_jwt off: webhook or cron
    GW->>EF: pass through unauthenticated
  end
  GW->>EF: request
  alt webhook
    EF->>EF: HMAC SHA256 of raw body vs X-Razorpay-Signature, timing safe
  else cron
    EF->>EF: x-cron-secret or service role bearer
  else user call
    EF->>AU: auth.getUser with caller JWT
    AU-->>EF: user id or 401
    EF->>PG: activeRole or ownership check
  end
  EF->>PG: RPC such as create_pending_booking or settle_payment
  PG-->>EF: result
  opt external call
    EF->>EX: HTTPS call with server secret
    EX-->>EF: response
  end
  EF-->>B: JSON with status code and CORS headers
```

---

## 5. Edge Functions

The code lives in `supabase/functions/<name>/index.ts`, about 1,426 lines in total.
- **Runtime.** Every function is a `Deno.serve` handler and imports `https://esm.sh/@supabase/supabase-js@2`. That import is a floating major version (audit M-06).
- **Status.** All seven are **Not deployed** (§1).

### 5.0 Shared modules (`supabase/functions/_shared/`)

| Module | Exports | Notes |
|---|---|---|
| `cors.ts` | `corsFor`, `jsonResponse`, `handleOptions` | See §3.4 |
| `crypto.ts` | `hmacSha256Hex`, `timingSafeEqual`, `requireSecret(name)` | `requireSecret` returns null if the secret is missing or shorter than 8 characters, so no function ever signs with "undefined" |
| `caller.ts` | `activeRole(admin, userId)` | Reads `profiles.role` and `is_active` with the service client. Returns null unless the account is active. |
| `email.ts` | `sendEmail`, `emailConfig`, `notificationHtml` | `EMAIL_PROVIDER` = `resend` (default), `mailpit`, `log` or `disabled`. Resend is called with `POST https://api.resend.com/emails` and `RESEND_API_KEY`. Uses `EMAIL_FROM` (fallback `RESEND_FROM_EMAIL`), `EMAIL_REPLY_TO` and `MAILPIT_URL`. Never throws. |
| `ticketEmail.ts` | `buildTicketEmail`, `enqueueTicketEmail`, `markTicketEmail`, `ticketDedupeKey` | The recipient is the booking owner's `profiles.email`. A QR PNG of `TANGY:BOOKING:<group_token>` is generated with `esm.sh/qrcode@1.5.4`. The function updates `bookings.ticket_email_status`, `ticket_email_sent_at` and `ticket_email_error`. |

### 5.1 Summary

| Function | Method | Gateway JWT | Auth inside | DB key | External | Secrets / env |
|---|---|---|---|---|---|---|
| `razorpay-create-order` | POST | on | `auth.getUser()` | service role after auth | Razorpay Orders | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGINS`/`SITE_URL` |
| `razorpay-verify-payment` | POST | on | `getUser()` + booking owner + order match | service role | none (local HMAC) | `RAZORPAY_KEY_SECRET` + Supabase vars |
| `razorpay-webhook` | POST only | **off** | HMAC of raw body | service role | none | `RAZORPAY_WEBHOOK_SECRET` |
| `send-ticket-email` | POST | on | owner, active admin/super_admin, or active assigned staff | service role + caller client | Resend | email vars |
| `send-approval-email` | POST | on | `getUser()` + `activeRole` admin or super_admin | service role | Resend | email vars, `SITE_URL` |
| `send-notification-emails` | POST only | **off** | `x-cron-secret == CRON_SECRET` or service-role bearer | service role | Resend | `CRON_SECRET`, email vars, `SITE_URL` |
| `admin-invite-user` | POST | on | `getUser()`; the authorisation decision is made in Postgres | **caller JWT only** | Resend | `SITE_URL`, email vars |

### 5.2 `POST /functions/v1/razorpay-create-order`

| Item | Detail |
|---|---|
| Caller | `bookingService.createOrder` (`src/lib/bookingService.js`) ← `BookingPage.jsx` `handlePay` |
| Request body | `eventId` (uuid), `quantity` (int 1–50), `tierId` (`/^[a-z][a-z0-9_]{0,31}$/`), `attendeeName` (≤ 120 characters), `attendeeEmail`, `attendeePhone` (Indian mobile, normalised), `attendeeNames[]` (length = quantity, each ≤ 120), `details { answers, instagram, note, collabInterests, collabNote }`. **The request carries no amount.** |
| Steps | 1. Validate the body. 2. Read `events` (status, min and max quantity). If the event is not `on-sale`, continue only if it is `sold-out` and the user has a live waitlist offer. 3. Call `rpc('create_pending_booking', { p_user_id: <from JWT>, p_amount: null, p_razorpay_order_id: null, … })`. This takes an advisory lock per account and locks the event `FOR UPDATE`. It checks capacity, the ticket type, the closed-event cutoff, the rate limit and the one-hold rule, and prices the booking with `booking_quote`. 4. If the hold already has an order with the same details, return it with `resumed: true`. 5. Otherwise `POST https://api.razorpay.com/v1/orders` with Basic auth: `amount = booking.amount × 100` paise, `receipt = registration code`, `notes { event_id, user_id }`. 6. Attach `razorpay_order_id`, but only `WHERE status='pending' AND razorpay_order_id IS NULL`. |
| Response 200 | `{ order_id, amount (paise), currency: 'INR', key_id, booking_id, resumed? }`. The public `key_id` is delivered here; the build has no `VITE_RAZORPAY_KEY_ID`. |
| Status codes | 400 validation / `INVALID_*` · 401 not signed in · 404 event not found · 409 `EVENT_CLOSED`, `HOLD_IN_PROGRESS`, `SOLD_OUT`, `bookings_one_active_hold` violation, superseded hold · 429 `RATE_LIMITED` · 502 Razorpay failure (the hold is released to `failed`) · 503 Razorpay keys missing (hold released) · 500 other |
| Side effects | A `bookings` row (pending), a Razorpay order, a bump of the `event_availability_signal` version (Realtime), and an audit row when an earlier hold is superseded |
| Notes | DB errors are parsed by message-prefix regex. The registration code `TS-XXXXXXXX` uses `Math.random()`; a collision returns 500 with no retry. |

### 5.3 `POST /functions/v1/razorpay-verify-payment`

| Item | Detail |
|---|---|
| Caller | `bookingService.verifyPayment` ← the Razorpay Checkout `handler` in `BookingPage.jsx` |
| Request body | `booking_id`, `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature` |
| Steps | `getUser()` → load the booking → owner check (403) → order match (400). If the booking is already `confirmed` and `razorpay_signature_verified`, re-queue the email (a no-op) and return. Otherwise compute HMAC-SHA256(`order_id|payment_id`, `RAZORPAY_KEY_SECRET`) and compare in constant time. Then `rpc('settle_payment', { p_amount_paise: null, p_source: 'verify' })` → `enqueueTicketEmail` (errors swallowed). |
| Response 200 | `{ success: true, booking, tickets }` |
| Status codes | 400 missing fields, order mismatch or bad signature · 401 · 403 not your booking · 404 booking not found · 409 `{ error, review: true }` when settlement returns `needs_review` · 500 · 503 secret missing |
| Note | `p_amount_paise` is null on this path, so the amount is checked only on the webhook path. That is acceptable because the server set the order amount. |

### 5.4 `POST /functions/v1/razorpay-webhook`

| Item | Detail |
|---|---|
| Caller | Razorpay servers. No CORS. Methods other than POST get 405. |
| Auth | `X-Razorpay-Signature` must equal HMAC-SHA256(raw body, `RAZORPAY_WEBHOOK_SECRET`), compared in constant time |
| Dedupe | `event_id = <event>:<payment.id>`, or `<event>:<refund.id>` for refund events, derived from the signed body. The function inserts into `payment_webhook_events`. On 23505 it re-reads the row: if processed, it returns 200 `duplicate`; if not, it reprocesses. |
| Handlers | `payment.captured` / `order.paid` → `settle_payment(order, payment, amountPaise, 'webhook')` → `enqueueTicketEmail`. `payment.authorized` → `payment_status='authorized'` (pending bookings only). `payment.failed` → `payment_status='failed'` with **the hold kept**, so the customer can retry on the same order. `refund.processed` → monotonic update of `refunded_amount` and `payment_status = partially_refunded` or `refunded`. |
| Status codes | 200 success, duplicate, permanent failure or skipped · 400 bad signature or JSON · 405 · 500 retryable (Razorpay redelivers) · 503 secret missing |
| Failure path | `rpc('record_webhook_failure')` alerts holders of `payments.view` |
| Caveat | The file itself says the live Razorpay payload shapes were not verified (`index.ts:25-33`, audit M-05) |

### 5.5 `POST /functions/v1/send-ticket-email`

| Item | Detail |
|---|---|
| Callers | `bookingService.sendTicketEmail` ← `BookingPage.jsx` (best effort after verify); admin resend `src/admin/components/Bookings.jsx` (single and bulk, `force: true`) |
| Request body | `{ booking_id, force? }` |
| Auth | The booking owner, an active admin or super_admin, or active `staff` for whom `is_assigned_to_event` is true (evaluated under the caller's JWT) |
| Behaviour | 409 if the booking is not confirmed. If `ticket_email_status='sent'` and not force, returns `{ already_sent: true }`. If not force and an outbox row with `ticket.confirmed:<id>` is queued, sending or sent, returns `{ queued: true }`. Otherwise it builds the email and sends it directly. A delivery failure returns 200 `{ success: false, error }`. |
| Status codes | 400 · 401 · 403 · 404 · 409 · 500 |
| Risk | Owners may `force` unlimited resends, and no Edge Function has rate limiting (audit M-04) |

### 5.6 `POST /functions/v1/send-approval-email`

| Item | Detail |
|---|---|
| Caller | `notificationService.sendApprovalEmail` (`src/services/notificationService.js`) ← `src/admin/pages/ApplicationsPage.jsx` (drawer approve, resend, bulk approve) |
| Request body | `{ source_table: 'collaborations' or 'crew_applications' or 'artists', source_id, force? }` |
| Auth | `getUser()` + `activeRole` in (`admin`, `super_admin`). This is a role string check, not the permission model (audit L-02). |
| Behaviour | Requires the `application_notifications` row that the `approve_*` RPC inserted. Skips if it is `sent` and not force. Picks the role label from `ROLE_META`, sends to the applicant's `profiles.email`, and updates the row to `sent` or `failed`. Only the `approval` type is ever sent; no rejection sender exists. |
| Status codes | 400 · 401 · 403 · 404 · 500 |
| Note | The browser triggers it after the approve RPC succeeds. If the admin's browser fails before invoking it, the email waits for a manual resend. |

### 5.7 `POST /functions/v1/send-notification-emails`

| Item | Detail |
|---|---|
| Caller | An HTTP scheduler every 1–2 minutes (pg_net, Supabase Cron HTTP or external). No migration creates it; it is set up by hand. Run locally with `scripts/run-jobs.sh emails`. |
| Auth | `x-cron-secret == CRON_SECRET` or `Authorization: Bearer <service role>` (plain `===`, audit L-01); 403 otherwise |
| Behaviour | If no provider is configured, returns `{ configured: false }` and leaves the queue alone. Otherwise calls `rpc('claim_email_batch', { p_limit: 25 })` (`FOR UPDATE SKIP LOCKED`, reclaims rows stuck in `sending` for more than 10 minutes, fewer than 5 attempts). For each row: `ticket.confirmed` is re-rendered from the booking; other types use `notificationHtml` with `SITE_URL + link`. Each send ends with `rpc('complete_email', { p_id, p_ok, p_error })`. |
| Response 200 | `{ claimed, sent, failed, skipped }` |
| Status codes | 200 · 403 · 405 · 500 |

### 5.8 `POST /functions/v1/admin-invite-user`

| Item | Detail |
|---|---|
| Caller | `adminApi.inviteUser` (`src/admin/api.js`) ← `UsersPage` |
| Request body | `{ email, full_name, role: 'staff' or 'admin' or 'super_admin' }` |
| Auth | `getUser()`. Authorisation is decided by `create_account_invitation`, run **with the caller's JWT** (`roles.manage` for admin and super_admin, `staff.invite` for staff). The function never uses the service role. |
| Behaviour | Generates a 32-byte random token and stores only its SHA-256 hash. The link is `SITE_URL/invitation#token=…`; the fragment keeps the token out of server logs. Sends with `sendEmail`, then records `set_invitation_email_status` (`sent`, `not_configured` or `failed`). If the email was not sent, the response includes `invite_url` once so it can be delivered by hand. The role is applied only when the invitee calls `accept_account_invitation` on `/invitation`. |
| Status codes | 400 validation · 401 · 403 (DB 42501) · 500 · 503 `SITE_URL` missing |

---

## 6. RPC functions by domain

**Notation:**
- **Sec:** SD = SECURITY DEFINER, inv = SECURITY INVOKER. Every SD function sets `search_path`.
- **Exec:** who holds EXECUTE. ANON = anon and authenticated; auth = authenticated; svc = service_role only.
- **Guard:** the check inside the function.

**Why it matters.** Migration 0035 removed the `PUBLIC` grant from every SD function but kept the direct `anon` grants. As a result, 113 functions are callable by `anon`, and they rely on their internal guard. Three have no adequate guard: `event_member_kind`, `setting_number` and `is_private_conversation`. See [Database architecture](05-database-architecture.md).

### 6.1 Booking and payments

| Function (args) | Sec | Exec / guard | Purpose | Called from |
|---|---|---|---|---|
| `booking_quote(event uuid, ticket_type text, qty int)` | SD | **ANON**, intentional | Authoritative price: unit × qty + `bookings.tax_percent` | `src/hooks/useSessionDetail.js`, `components/booking/CheckoutSteps.jsx`, `admin/components/TicketTypesEditor.jsx` |
| `event_availability(event uuid)` | SD | **ANON**, intentional | Capacity, taken + held, remaining, sold_out, waitlist length, ticket types | `useSessionDetail.js`, `components/booking/WaitlistDirectory.jsx` |
| `create_pending_booking(…12 args)` | SD | svc | Checkout hold (see [11](11-data-flow-and-sequence-diagrams.md) flow 2) | Edge Function `razorpay-create-order` |
| `settle_payment(order text, payment text, amount_paise bigint, source text)` | SD | svc | Single settlement path, idempotent; mismatches go to `needs_review` | `razorpay-verify-payment`, `razorpay-webhook` |
| `confirm_booking_and_issue_tickets(booking uuid)` | SD | svc | Confirm and issue one named ticket per seat, idempotent | `settle_payment` |
| `expire_stale_bookings()` | SD | svc | Expire unpaid holds past `bookings.pending_timeout_minutes` | `run_platform_jobs`, `create_pending_booking` |
| `record_webhook_failure(text, text)` | SD | svc | Record a webhook failure and alert finance | `razorpay-webhook` |
| `admin_cancel_booking(booking uuid, reason text)` | SD | ANON; guard `bookings.manage` | Cancel the booking and its valid tickets (refused if anyone is checked in) | `src/admin/api.js` |
| `admin_cancel_ticket(ticket uuid, reason text)` | SD | ANON; guard `bookings.manage` | Cancel one ticket | `admin/api.js` |
| `admin_record_refund(booking uuid, ref text, reason text)` | SD | ANON; guard `bookings.manage` + `payments.view` | Record a refund issued in the Razorpay dashboard (no money moves) | `admin/api.js` |
| `admin_create_comp_booking(…7 args)` | SD | ANON; guard `bookings.manage` | Complimentary booking, capacity-checked | `admin/api.js` |
| `create_booking_request(…)` | SD | ANON; guarded | Booking-request creator (0020) | `admin/api.js` |

### 6.2 Waitlist

| Function | Sec | Exec / guard | Purpose | Called from |
|---|---|---|---|---|
| `join_waitlist(event uuid, qty int)` | SD | auth | Join under the event lock, only when seats don't fit or others are waiting | `components/booking/WaitlistPanel.jsx` |
| `leave_waitlist(event uuid)` | SD | auth | Leave; an offer is re-offered | `WaitlistPanel.jsx` |
| `my_waitlist()` | SD | auth | Own entries with position and offer | `useSessionDetail.js`, `WaitlistDirectory.jsx`, `pages/dashboards/PatronDashboard.jsx` |
| `admin_offer_waitlist(event uuid)` | SD | auth; guard `bookings.manage` | Run the offer engine now | `admin/sections/WaitlistSection.jsx` |
| `admin_remove_waitlist_entry(uuid, text)` | SD | auth; guard `bookings.manage` | Remove an entry | `WaitlistSection.jsx` |
| `offer_waitlist_seats(uuid)`, `expire_waitlist_offers()`, `waitlist_held_seats(uuid, uuid)` | SD | svc | Offer engine and expiry | Triggers and jobs |

### 6.3 Check-in and temporary access

| Function | Sec | Exec / guard | Purpose | Called from |
|---|---|---|---|---|
| `check_in_ticket(token text, event uuid, method text, notes text, attendee_ids uuid[], preview bool)` | SD | auth; `checkin.perform` or an active grant, plus `can_checkin_event` | Single or group check-in | `src/lib/checkinService.js`, `admin/api.js` |
| `my_checkin_events()` | SD | ANON (scoped to `auth.uid`) | Events the caller may check in | `checkinService.js`, `admin/api.js` |
| `event_checkin_stats(event uuid)` | SD | ANON; guard `can_view_event_attendees` | Issued, checked in, remaining | `checkinService.js`, `admin/api.js` |
| `get_checkin_history(uuid, bool, int, int)` | SD | ANON; guarded | Paginated history | `checkinService.js`, `admin/api.js` |
| `booking_checkin_history(booking uuid)` | SD | auth; guarded | One booking's check-ins | `checkinService.js` |
| `my_checkin_access()`, `request_checkin_access(event uuid, note text)` | SD | ANON (`auth.uid`) | A volunteer's grants and access requests | `src/portal/portalApi.js` |
| `grant_temporary_access(…)`, `revoke_temporary_access(uuid, text)`, `decline_access_request(uuid, text)` | SD | ANON; guard `access.grant` | Time-boxed grants (30 minutes to 12 hours) | `admin/pages/VolunteersPage.jsx` |
| `volunteers_overview(…)`, `volunteer_access_activity(uuid)` | SD | ANON; guard `volunteers.manage` | Volunteer console | `VolunteersPage.jsx` |

### 6.4 Applications, approvals and invitations

| Function | Sec | Exec / guard | Purpose | Called from |
|---|---|---|---|---|
| `approve_collaboration(id uuid, notes text)` / `reject_collaboration(id, reason)` | SD | ANON; guard `applications.review` | Vendor, sponsor and venue approval. Provisions `*_profiles` and the role (from `user` only). | `admin/api.js` (`approveApplication` / `rejectApplication`) ← `ApplicationsPage.jsx` |
| `approve_crew_application` / `reject_crew_application` | SD | same | Crew and volunteer approval. Event-team placement for volunteers. | same |
| `approve_artist_application` / `reject_artist_application` | SD | same | Legacy `artists` row approval; role → artist | same |
| `submit_artist_application()`, `withdraw_artist_application()` | SD | auth | 0033 application lifecycle | `src/artist/portal/api.js` |
| `review_artist_application(id uuid, action text, fields text[], message text, notes text)` | SD | auth; guard `applications.review` | start_review, request_info, approve or reject | `admin/pages/ArtistApplicationsPage.jsx` |
| `create_account_invitation(…)` | SD | auth; `roles.manage` or `staff.invite` | Store a hashed invitation | Edge Function `admin-invite-user` |
| `list_account_invitations()`, `revoke_account_invitation(uuid)` | SD | auth; guarded | Manage invitations | `admin/api.js` |
| `invitation_preview(token text)` | SD | **ANON**, intentional | State, email, role, inviter and expiry for a token | `src/pages/InvitationPage.jsx` |
| `accept_account_invitation(token text)` | SD | auth | The email must match and the rank must increase; sets `profiles.role` | `InvitationPage.jsx` |

### 6.5 Admin, RBAC, settings and search

| Function | Sec | Exec / guard | Purpose | Called from |
|---|---|---|---|---|
| `my_permissions()` | SD | ANON | Own permission list, plus `checkin.perform` while a grant is active | `admin/api.js` ← `AdminSession.jsx` |
| `get_runtime_settings()` | SD | ANON; guard `dashboard.view` | Exposed settings (idle timeout, toggles) | `admin/api.js` |
| `update_system_setting(key text, value jsonb)` | SD | ANON; guard `settings.manage` | Typed, audited update | `admin/api.js` |
| `log_auth_event(event text)` | SD | ANON; guarded | Audit sign-in and sign-out | `admin/api.js` |
| `set_role_permission(role, perm text, on bool)` | SD | ANON; guard `roles.manage` (super_admin) | Edit the admin and staff matrix | `admin/pages/RolesPage.jsx` |
| `admin_set_user_role(user uuid, role, reason text)` | SD | ANON; guard `roles.manage` | Not self; super_admin rules; protects the last super_admin | `admin/api.js` |
| `admin_set_user_active(user uuid, active bool, reason text)` | SD | ANON; guarded | Activate or deactivate | `admin/api.js` |
| `admin_search(query text, limit int)` | SD | ANON; returns nothing unless the role is staff, admin or super_admin; each result group has its own permission | ⌘K search: events, artists, partners, **partner business names (entities.manage) and any account by name, email, passport ID or phone (users.manage)**. The last two were added in 0048. | `admin/api.js` (`adminApi.search`) ← `AdminShell.jsx` `CommandPalette` |
| `send_custom_notification(user uuid, …)` | SD | ANON; guard super_admin | One-off notification | `admin/components/CustomNotification.jsx` |
| `has_permission(text)`, `is_admin()`, `current_role_name()`, `is_assigned_to_event(uuid)` | SD | ANON | RLS helpers. Also called by `send-ticket-email`. | Policies |

### 6.6 Reports and dashboards

All are SD and ANON-executable, and each is guarded by `reports.view`, `dashboard.view`, `operations.manage` or `events.*`.

| Function | Called from |
|---|---|
| `admin_dashboard_summary()`, `staff_dashboard()`, `admin_operations_overview()`, `event_health(uuid)` | `admin/api.js` |
| `report_applications`, `report_event_performance`, `report_revenue_by_month`, `report_staff_activity` (date, date) | `admin/api.js` ← `ReportsPage.jsx` (revenue chart, CSV exports) |
| `report_platform_activity(date, date)` | `admin/pages/ReportsPage.jsx` |
| `admin_calendar(date, date)` | `admin/pages/CalendarPage.jsx` |
| `artist_day_summary(date)` | `admin/pages/DashboardPage.jsx` |
| `event_command_center(uuid)` | `admin/components/EventOps.jsx` |

### 6.7 Notifications and email jobs

| Function | Sec | Exec | Purpose | Called from |
|---|---|---|---|---|
| `my_notifications(limit, before, unread, category)`, `notification_unread_count()`, `mark_notifications_read(uuid[])` | SD | ANON (`auth.uid`) | Own inbox | `src/portal/portalApi.js` |
| `my_notification_preferences()`, `set_notification_preference(key, in_app, email)` | SD | ANON (`auth.uid`) | Preferences | `portal/NotificationPreferences.jsx`, `artist/services/workspaceApi.js` |
| `portal_announcements(int)` | SD | ANON | Member announcements | `portalApi.js` |
| `notify(…)`, `notify_permission_holders(…)` | SD | svc | Central fan-out to `notifications` + `email_outbox` | Triggers and RPCs |
| `claim_email_batch(int)`, `complete_email(uuid, bool, text)` | SD | svc | Outbox drain | `send-notification-emails` |
| `run_platform_jobs(source text)` | SD | svc | pg_cron entry point every 5 minutes (single-flight) | pg_cron `tangy-platform-jobs` |

### 6.8 Messaging

All are SD, ANON-executable, and guarded by `auth.uid()`, participant checks or `messages.manage`.

| Function | Called from |
|---|---|
| `get_or_create_support_conversation(text)`, `assign_conversation(uuid, uuid)`, `reopen_conversation(uuid)` | `src/services/chatService.js` |
| `my_conversations()`, `admin_conversations(…8 args)`, `conversation_messages(uuid, int, timestamptz)`, `send_message(uuid, text)`, `mark_conversation_read(uuid)`, `set_conversation_status(uuid, status)`, `set_conversation_meta(uuid, text, bool)`, `start_partner_conversation(text, text, uuid)` | `src/portal/portalApi.js` |
| `admin_start_partner_conversation(uuid, text, text, uuid)` | `portalApi.js`, `admin/pages/ArtistDetailPage.jsx` |
| `start_private_artist_conversation(uuid, text, text)` | `ArtistDetailPage.jsx` |

### 6.9 Artist portal and line-up

| Function | Exec / guard | Called from |
|---|---|---|
| `set_artist_availability(…6 args)`, `mark_artist_request_viewed(uuid)` | auth (self) | `src/artist/portal/api.js` |
| `artist_availability_summary(uuid)`, `artist_calendar(uuid, date, date)` | ANON; self or `can_see_artist_schedule` | `artist/portal/api.js`, `components/calendar/calendarData.js`, `ArtistDetailPage.jsx` |
| `artist_profile_completion(uuid)`, `my_booking_requests()`, `respond_to_booking_request(uuid, bool, text)` | guarded (self) | `artist/services/workspaceApi.js` |
| `find_available_artists(…7 args)` | `can_see_artist_schedule` | `admin/components/ArtistAvailability.jsx` |
| `artist_schedule_check(uuid, date)`, `create_artist_request`, `manage_artist_request`, `update_event_artist`, `remove_event_artist` | `events.manage` / guarded | `admin/pages/EventDetailPage.jsx` |
| `save_event_lineup(uuid, jsonb)` | `events.manage`; serialised per artist-day | `EventEditor.jsx`, `EventDetailPage.jsx` |
| `create_assignment_request`, `cancel_assignment_request`, `respond_to_assignment_request` | legacy 0008 path | `src/services/assignmentRequestService.js` |

### 6.10 Content and partner operations

| Function | Exec / guard | Called from |
|---|---|---|
| `update_session_content(uuid, jsonb)` | auth; `content.manage_sessions` | `admin/pages/ContentPage.jsx` |
| `set_programme_sessions(uuid, uuid[])` (inv) | auth; RLS | `admin/components/ContentCollections.jsx` |
| `content_media_is_public(text)`, `is_public_artist_media(text)` (0046) | ANON, intentional | Storage policies (not called directly) |
| `my_portal_events(bool)`, `submit_requirement(uuid, text, text)` | ANON (`auth.uid`) | `portalApi.js` |
| `review_requirement(uuid, bool, text)`, `close_requirement(uuid)` | guarded | `admin/components/EventOps.jsx` |

---

## 7. Tables and views accessed from the frontend

The operations are S (select), I (insert), U (update), D (delete). The "RLS summary" column is a summary; the policy text is in the migrations named.

### 7.1 Public and content

| Table / view | Ops | Modules | RLS summary |
|---|---|---|---|
| `public_artists` (view) | S | `lib/contentService.js`, `lib/archiveService.js`, `lib/savedArtists.js`, `hooks/useSessionDetail.js`, `components/archive/ArchiveIndex.jsx` | Granted to anon and authenticated; approved artists only, PII columns excluded (0042/0045) |
| `public_artist_media` (view, 0046) | S | `contentService.js` | Approved media with `show_on_profile` for approved artists; no review fields |
| `public_partners` (view, 0047) | S | `contentService.js` (`/partners`, `/partners/:kind/:slug`) | `is_public` + slug + an approved collaboration; no GSTIN, emails or phones |
| `diary_posts`, `tv_videos`, `gallery_albums`, `gallery_photos`, `programmes`, `programme_events` | S (public); I/U/D in the console | `contentService.js`, `archiveService.js`, `ArchiveIndex.jsx`, `admin/components/ContentCollections.jsx` | Published rows readable by all; writes need `content_can(...)`; publishing needs `content.publish` (trigger) |
| `events`, `event_artists` | S; console I/U | `archiveService.js`, `useSessionDetail.js`, admin pages | Non-draft events are public; writes need `events.manage` |
| `saved_artists` (0046) | S/I/D own | `lib/savedArtists.js`; S in `admin/components/PersonOverview.jsx` | Owner only; insert only if the artist is in `public_artists`; `users.manage` may read (0048) |

### 7.2 Forms and enquiries

| Table | Ops | Modules | RLS summary |
|---|---|---|---|
| `contact_enquiries` | I (self); console S/U | `components/contact/ContactEnquiryForm.jsx`; `admin/sections/EnquiriesSection.jsx` | Authenticated self-insert (`user_id = auth.uid()`); self read; admin manage. Status forced to `new` by trigger. |
| `private_enquiries` | I; console S/U | `components/private/PrivateEnquiryForm.jsx`; `EnquiriesSection.jsx` | Same pattern (0025 removed the anonymous insert) |
| `collaborations` | I; S own | `pages/{Vendor,Sponsor,VenueHost}ApplyPage.jsx`, partner dashboards, `PersonOverview.jsx` | Self-apply, self-read, admin manage; status guarded by triggers |
| `crew_applications` | I; S own | `components/crew/CrewApplicationForm.jsx`, `VolunteerApplyPage.jsx`, crew and volunteer dashboards | Same; the insert trigger forces `pending` and validates the event |
| `artist_applications` | S/I/U own | `artist/portal/api.js`; console S | Applicant may edit only while `draft` or `needs_information`; reviewers read with `applications.view` |
| `applications_overview` (view) | S | `admin/pages/ApplicationsPage.jsx` | `security_invoker`, so the caller's RLS applies |
| `application_notifications` | S | `ApplicationsPage.jsx` | Admin only |
| `application_reviews` | S/I/U | `ArtistApplicationsPage.jsx` | `applications.view` read, `applications.review` write |

### 7.3 Booking, check-in and payments (console)

| Table / view | Ops | Modules | RLS summary |
|---|---|---|---|
| `bookings` | S | `lib/bookingService.js` (own, with embedded `events` and `tickets`), `admin/components/Bookings.jsx`, `BookingsPage.jsx`, `EventDetailPage.jsx`, `PersonOverview.jsx` | Owner read; `bookings.view_all` read; **no direct writes**: all changes go through RPCs |
| `tickets` | S | `PersonOverview.jsx`, `EventDetailPage.jsx` | Owner or permission read; writes through RPCs |
| `attendee_tickets` (view) | S | `lib/checkinService.js` | Owner-rights view filtered by `can_view_event_attendees`; email and phone only with `attendees.view_all`; tokens only with `can_checkin_event` |
| `event_ticket_types` | S/I/U | `admin/components/TicketTypesEditor.jsx`, `Bookings.jsx` | Public read; `events.manage` write; price ≥ ₹1 enforced by trigger |
| `waitlist` | S | `admin/sections/WaitlistSection.jsx`, `PatronDashboard.jsx` | Owner or `bookings.view_all`; writes through RPCs |
| `payment_webhook_events` | S | `admin/pages/BookingsPage.jsx` (webhooks tab) | `payments.view` |
| `audit_logs` | S | `Bookings.jsx`, `EventOps.jsx`, `UsersPage.jsx` | `audit.view` and scoped reads; append-only (mutations blocked by trigger) |

### 7.4 People, partners and artists

| Table | Ops | Modules | RLS summary |
|---|---|---|---|
| `profiles` | S; U (self via `patchUser`) | `context/UserAuthContext.jsx`, `UsersPage.jsx`, `TeamPage.jsx`, `PersonNotes.jsx` (author names) | Self read and update; identity fields immutable (`guard_profile_identity`); role changes blocked by `prevent_role_self_escalation` |
| `person_notes` (0049) | S/I/U/D | `admin/components/PersonNotes.jsx` ← `UsersPage.jsx` `UserDetailPage` | `users.manage` or `entities.manage`; you cannot write notes about yourself; the author edits their own notes, and `users.manage` edits any. The author is forced to `auth.uid()`. Audited. |
| `sponsor_profiles`, `vendor_profiles`, `venue_profiles` (0047 adds `slug`, `is_public`, `tagline`, `cover_url` …) | S/U self | `portal/PartnerProfileEditor.jsx` (`cfg.table`), partner dashboards, `AdminEntitySelector.jsx`, `PersonOverview.jsx` | Self read and update; admin full; slug assigned by `partner_assign_slug`; `sponsorship_tier` guarded by `guard_sponsor_tier` |
| `crew_profiles`, `volunteer_profiles` | S | `AdminEntitySelector.jsx` | Self or admin |
| `artists` | S/U | `artist/services/authService.js`, `workspaceApi.js`, `artist/pages/ProfilePage.jsx`, console pages | Self read and update of whitelisted columns (`guard_artist_self_edit`); admin full; `entities.manage` and `events.view_all` read |
| `artist_media` | S/I/U/D | `workspaceApi.js`, `artist/pages/MediaPage.jsx`; console `ReviewsPage.jsx`, `ArtistDetailPage.jsx` | The artist owns rows but cannot approve them (`guard_artist_media`); curators with `entities.manage` review; `show_on_profile` is artist-controlled (0046) |
| `artist_availability`, `artist_private_profiles`, `artist_documents` | S/I/U | `artist/portal/api.js`, `workspaceApi.js` | Self; console read by permission |
| `event_assignments`, `event_tasks`, `event_requirements`, `event_documents`, `sponsor_deliverables`, `sponsor_assets`, `partner_invoices`, `venues`, `announcements`, `role_permissions`, `system_settings`, `access_requests`, `assignment_requests`, `event_artist_details` | various | Console pages and `src/portal/*` | Mixed: newer policies use `has_permission`; 34 older table policies still use `is_admin()` |
| `conversations`, `messages`, `message_read_states` | S/I | `services/chatService.js`, `DashboardPage.jsx`, `ArtistDetailPage.jsx` | Participant or `messages.manage`; private artist threads restricted |

---

## 8. Storage API usage

| Bucket | Public | Limits | Upload by | Frontend |
|---|---|---|---|---|
| `artist-avatars` | yes | 5 MB, images | owner of `<artist_id>/` | `artist/pages/ProfilePage.jsx` |
| `artist-media` | no | 50 MB | owner; applicant into `applications/<uid>/` | `artist/pages/MediaPage.jsx` (`uploadWithProgress`), public read via `createSignedUrls` when `is_public_artist_media` (0046) |
| `artist-documents` | no | 25 MB | owner | `artist/portal/*` |
| `content-media` | no (since 0029) | 50 MB | content permissions | `admin/components/MediaLibrary.jsx`; read via `resolveMedia` |
| `event-documents` | no | 25 MB | `can_write_event_file` | `admin/components/EventOps.jsx`, portals |
| `sponsor-assets` | no | 25 MB | active sponsor, own folder | `portal/PartnerExtras.jsx` |
| `partner-avatars` (0047) | yes | **5 MB; jpeg, png, webp, gif, avif (no SVG)** | any authenticated user, own uid folder | `portal/PartnerProfileEditor.jsx` (`upload` + `getPublicUrl`) |

The missing `partner-avatars` limits were found in the audit (M-01) and **fixed in 0047 before the production apply**.

`lib/storage.js` `uploadWithProgress` posts with XHR to `/storage/v1/object/<bucket>/<path>` with the user's JWT, so it can report progress. Uploads are subject to `maxBytes` and `safeFileName`.

---

## 9. Realtime channels

The Realtime publication includes `conversations`, `messages` (0008), `notifications` (0018) and `event_availability_signal` (0029). Every subscription is RLS-scoped through the user's JWT.

| Channel | Table / filter | Event | Subscriber | Purpose |
|---|---|---|---|---|
| `notifications:<userId>` | `notifications`, `user_id=eq.<id>` | INSERT | `src/portal/useNotifications.js` (via `portalApi.subscribeInserts`) | Notification bell badge and list (portals and console) |
| `messages:<conversationId>` | `messages`, `conversation_id=eq.<id>` | INSERT | `src/portal/MessagesPanel.jsx`, `src/services/chatService.js` | Live chat |
| `conversations:inbox` | `conversations` | * | `chatService.js` | Admin and support inbox ordering |
| `availability-<eventId>` | `event_availability_signal`, `event_id=eq.<id>` | * | `src/hooks/useSessionDetail.js` | Live "seats left" on the session page, plus focus refresh and polling |

On `CHANNEL_ERROR` or `TIMED_OUT`, the channel is removed and polling continues.

---

## 10. Known gaps and risks

| ID | Issue | Where |
|---|---|---|
| H-01 | Paying a superseded (expired) checkout is accepted as a late payment, which can double-charge and issue a second set of tickets | `0037_one_pending_hold_per_account.sql`, `0027_waitlist.sql` `settle_payment` |
| M-04 | No rate limiting on Edge Functions; unlimited forced ticket-email resends by the owner | `send-ticket-email` |
| M-05 | Webhook payload shapes not verified against live Razorpay | `razorpay-webhook/index.ts:25-33` |
| M-06 | Floating `esm.sh/@supabase/supabase-js@2` import | all functions |
| L-01 | Non-constant-time cron secret comparison | `send-notification-emails` |
| L-02 | Role-string authorisation and partial HTML escaping in email functions | `send-approval-email`, `send-ticket-email` |
| — | No `config.toml`; `verify_jwt` depends on deploy flags | `supabase/functions` |
| — | Three anon-callable SD functions lack adequate guards: `event_member_kind`, `setting_number`, `is_private_conversation` | see [Database architecture](05-database-architecture.md) |
| — | Approval emails depend on the admin's browser invoking the function after the RPC | `ApplicationsPage.jsx` |
