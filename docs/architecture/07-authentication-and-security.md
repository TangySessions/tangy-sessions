# 07 — Authentication and Security

Tangy World delegates identity to **Supabase Auth** (email OTP as the primary method, a password fallback in the staff console, invitation-only console roles) and enforces authorisation **in the database**: Row Level Security on all 63 tables, a permission model (`role_permissions` + `has_permission()`) checked inside 205 `SECURITY DEFINER` functions, and guard triggers that make privilege escalation impossible through the API. The browser's guards (`AdminGate`, `Guard`, `StaffAuthGate`, `ProtectedRoute`) only decide what to render. Payments are priced and confirmed server-side only, with timing-safe HMAC verification and idempotent settlement. This document describes each control with evidence and ends with a consolidated, de-duplicated vulnerability register.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

**Contents**
1. [Deployment context](#1-deployment-context)
2. [Login, registration and invitations](#2-login-registration-and-invitations)
3. [Session and token handling](#3-session-and-token-handling)
4. [RBAC and permissions](#4-rbac-and-permissions)
5. [Row Level Security and database guards](#5-row-level-security-and-database-guards)
6. [API security (Edge Functions)](#6-api-security-edge-functions)
7. [Input validation](#7-input-validation)
8. [Secret management](#8-secret-management)
9. [Payment security](#9-payment-security)
10. [Rate limiting](#10-rate-limiting)
11. [CORS](#11-cors)
12. [Security headers and CSP](#12-security-headers-and-csp)
13. [Sensitive data handling](#13-sensitive-data-handling)
14. [Vulnerability register](#vulnerability-register)

Related: [Backend](04-backend-architecture.md) · [Database](05-database-architecture.md)

---

## 1. Deployment context

| Item | State (2026-12-10) |
|---|---|
| Frontend host | Vercel, from GitHub `komalrubyjane/tangy-world` (`main` → production). Last **successful** production deploy is `e491d04`; the `cbd1151` deploy of `main` HEAD failed. The public domain may still serve the old prototype `tangy-two.vercel.app` — **unverified**. |
| Security headers | Defined on this branch only (`deploy/security-headers.mjs` → `vercel.json`, `customHttp.yml`, CloudFront policy, `public/staticwebapp.config.json`). **Live Vercel `main` sends none** (its `vercel.json` is only the SPA rewrite). |
| Database | Production at migration **0049** (user-reported; 0046–0049 applied by hand with preflight/postcheck). |
| Edge Functions | **Not deployed** (404 on 2026-11-11); Razorpay/Resend/`CRON_SECRET` secrets not set. |
| LAUNCH_MODE | ON by default (`src/config/launch.js`): public sign-up/sign-in, booking, partner and artist portals show "Coming soon". The admin console (`/admin-portal`), staff check-in and `/invitation` remain live. |
| Proposed | AWS Amplify or S3+CloudFront (`amplify.yml`, `customHttp.yml`, `deploy/aws/*`, `docs/AWS_DEPLOYMENT.md`) — Planned. |

---

## 2. Login, registration and invitations

| Method | Where | Implementation | Status |
|---|---|---|---|
| **Email OTP** (primary) | `src/components/auth/EmailOtpAuth.jsx`, used by `/join/login`, `UserLoginModal`, `/artist/login`, `AdminLoginPanel` | `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: allowSignup } })` → 6-digit code → `verifyOtp({ email, token, type: 'email' })`. Codes are generated, emailed and verified by Supabase Auth; Tangy never stores them. | Implemented (public entry points held by LAUNCH_MODE) |
| Self-registration | Same OTP component with `shouldCreateUser: true`; `signUp` with password still in `src/context/UserAuthContext.jsx` | A new `auth.users` row fires `on_auth_user_created` → `handle_new_user` (0001), creating `profiles` with role `user` and passport `TS-xxxxxxxx`. | Implemented, held |
| **Admin password fallback** | `src/admin/AdminGate.jsx:35-57` ("Password sign-in stays available as a fallback for existing staff accounts until the project's OTP email template is verified") | `signInWithPassword`; toggle "Use password instead". Admin OTP uses `allowSignup={false}` so the console cannot create accounts. | Implemented (live) |
| MFA | — | No `mfa`, `aal2` or TOTP usage in `src/` or migrations. | **Absent** |
| **Console invitations** | `supabase/functions/admin-invite-user/index.ts`; `/invitation` page; RPCs from 0030 | See below | Implemented (function not deployed) |

**Invitation model (0030):**
1. An inviter calls `admin-invite-user` with `{email, full_name, role ∈ staff|admin|super_admin}`. The function uses **the caller's JWT only** (never the service role).
2. `create_account_invitation` authorises in SQL: super_admin/admin invitations need `roles.manage`; staff needs `staff.invite` (`can_invite_role`). One open invitation per email (`account_invitations_one_open`).
3. A 32-byte random token is generated; only its **SHA-256** is stored (`token_hash` unique). Expiry 72 hours (`now() + interval '72 hours'`, 0030:147); single use; revocable (`revoke_account_invitation`).
4. Link `SITE_URL/invitation#token=…` — the token is in the URL **fragment**, so it never reaches server logs.
5. The recipient previews with `invitation_preview(token)` (anon-callable; the token proves receipt), signs in **with the invited email**, then `accept_account_invitation(token)`: email must match, role rank must increase, sets `profiles.role` (allowed by `prevent_role_self_escalation` only for this path).
6. Email delivery status is recorded with `set_invitation_email_status`; if not sent, the inviter receives `invite_url` once for manual delivery.

The first super admin is bootstrapped by direct SQL / Table Editor (`supabase/README.md` §2); the role guard only applies to API (JWT) callers.

### Authentication flow (console)

```mermaid
sequenceDiagram
  autonumber
  actor U as Staff user
  participant G as AdminGate
  participant O as EmailOtpAuth
  participant SA as Supabase Auth
  participant UA as UserAuthProvider
  participant AS as AdminSessionProvider
  participant DB as Postgres

  U->>G: open /admin-portal
  G-->>U: AdminLoginPanel - OTP or password fallback
  U->>O: email
  O->>SA: signInWithOtp shouldCreateUser false
  SA-->>U: 6 digit code by email
  U->>O: code
  O->>SA: verifyOtp
  SA-->>UA: session with access and refresh tokens
  UA->>DB: select profiles where id = auth.uid
  DB-->>UA: role and is_active under RLS
  AS->>DB: rpc my_permissions and get_runtime_settings
  DB-->>AS: permission list - empty if inactive
  AS-->>G: perms Set
  G->>G: can dashboard.view
  alt allowed
    G->>DB: rpc log_auth_event auth.login once per session
    G-->>U: AdminShell with nav built from perms
  else not allowed or deactivated
    G-->>U: No access or Account deactivated card
  end
```

---

## 3. Session and token handling

| Aspect | Implementation | Evidence |
|---|---|---|
| Client | Single supabase-js client, `persistSession: true`, `autoRefreshToken: true`, publishable/anon key only | `src/lib/supabaseClient.js` |
| Storage | supabase-js default browser storage (`localStorage`) holds the access JWT and refresh token | supabase-js default |
| JWT | Supabase-issued access token sent as `Authorization: Bearer` to PostgREST, Storage, Realtime and Edge Functions (`functions.invoke` attaches it). Postgres sees it via `auth.uid()`, `auth.jwt()`. | — |
| Refresh | Automatic refresh by supabase-js; no custom retry | `supabaseClient.js` |
| Profile re-check | `UserAuthContext` re-reads `role` and `is_active` every 60 s and on window focus, so a deactivation or role change reaches the UI quickly (authority stays in the DB) | `src/context/UserAuthContext.jsx:85-103` |
| Idle timeout (console) | `useIdleTimeout` signs out after `auth.admin_idle_timeout_minutes` (default 60; 0 disables) | `src/admin/AdminShell.jsx:59-60, 349-352` |
| Sign-out | `useConsoleSignOut` logs an audit event, stores the reason in `sessionStorage`, calls `supabase.auth.signOut()` | `src/admin/*` |
| Deactivation | `current_role_name()` returns NULL when `is_active=false`; every `has_permission()` fails immediately, independent of token lifetime | 0017 |
| Edge Function role lookup | `activeRole()` reads `profiles` with the service client; JWT `user_metadata` and request bodies are never trusted for roles | `supabase/functions/_shared/caller.ts` |

Trade-off: tokens in `localStorage` are readable by any script running on the origin; the strict `script-src` CSP (this branch) is the main mitigation against injected scripts.

---

## 4. RBAC and permissions

* **Model:** `profiles.role` (`user_role` enum) + `role_permissions(role, permission)`. Only console roles (super_admin 39, admin 31, staff 7 permissions) have rows. Full matrix: [05 §8](05-database-architecture.md#8-rbac-model).
* **Evaluation:** `has_permission('x.y')` (SD, 0017) inside RPCs and newer policies. `my_permissions()` returns the caller's list (plus `checkin.perform` with an active temporary grant).
* **Frontend:** `src/admin/rbac.js` (`P` constants, `allowed(perms, {requires, anyOf})`, `NAV`, `buildNav(perms)`); `AdminSessionProvider` (`src/admin/AdminSession.jsx`) loads permissions; `AdminGate` (`src/admin/AdminGate.jsx`) requires `dashboard.view` (or a given permission); each admin route is wrapped in `Guard` → `<Forbidden/>`; `StaffAuthGate` (`src/admin/StaffAuthGate.jsx`) wraps standalone staff surfaces (check-in terminal, `/admin/preview/*`) in the same gate with `checkin.perform` or `operations.manage`; `ProtectedRoute` (`src/components/auth/ProtectedRoute.jsx`) only requires a session for public/partner dashboards.
* **Edit control:** `set_role_permission` (super_admin, `roles.manage`) can edit admin and staff rows only; `roles.manage` is not delegable. `admin_set_user_role` protects the last super_admin and forbids self-change.
* **Known weakness:** the legacy `is_admin()` / `is_staff_or_admin()` layer still drives 38 policies, so the matrix does not fully control the admin role (SEC-03).

### Authorisation layers

```mermaid
flowchart TD
  U["User action in SPA"] --> L1["Layer 1 UI: AdminGate, Guard, StaffAuthGate, ProtectedRoute using my_permissions"]
  L1 -->|"render only, never trusted"| REQ["Request with JWT to PostgREST, RPC or Storage"]
  REQ --> L2["Layer 2 Postgres role and grants: anon, authenticated, service_role EXECUTE ACLs"]
  L2 --> L3["Layer 3 RLS policies: ownership, has_permission, legacy is_admin, membership helpers"]
  L2 --> L4["Layer 4 SECURITY DEFINER checks: auth.uid, has_permission, can_checkin_event, state checks"]
  L3 --> L5["Layer 5 guard triggers: prevent_role_self_escalation, guard_profile_identity, guard_artist_self_edit"]
  L4 --> L5
  L5 --> L6["Layer 6 constraints and unique backstops"]
  L6 --> DATA[("Tables")]
  EF["Edge Function"] -->|"getUser, ownership or activeRole, HMAC or secret"| L2
```

---

## 5. Row Level Security and database guards

* **RLS enabled on all 63 tables** (scripted diff of `create table` vs `enable row level security`). Supabase default privileges grant `ALL` to anon/authenticated, so RLS is the only table gate — nothing relies on missing grants.
* **Write-free tables:** `bookings`, `tickets`, `checkins`, `waitlist` have **no** insert/update/delete policies; all writes go through SD RPCs (client booking insert removed in 0016; status edits moved to RPCs in 0017).
* **Policies without rows:** `account_invitations`, `event_reminders_sent`, `_security_0035_function_acl` — RPC/internal only.
* **Privilege escalation guards:** `prevent_role_self_escalation` (0003, latest 0030); `guard_profile_identity` (0035: id, email, passport_id, member_since, created_at immutable); `guard_application_start` (0035: force pending, clear review fields); `guard_artist_self_edit` (0040: whitelisted columns); `guard_artist_media` (no self-approval); `guard_sponsor_tier` (0047); `guard_conversation_admin_participant` (0035); `person_notes_guard` (0049).
* **SECURITY DEFINER hygiene:** all 205 SD functions `set search_path`; 0035 §7 revoked `PUBLIC` EXECUTE on SD and trigger functions; money/queue RPCs are `service_role`-only (e.g. `0027:508-509`, `0024:242-243`).
* **Anonymous inserts removed:** 0015, 0025, 0027 dropped legacy "anyone can apply/submit/join" policies; all public forms require an account.
* **Waitlist email read** uses the verified JWT email (0035), not the editable `profiles.email`.
* **Private artist threads** hidden from non-participant admins (0034).

---

## 6. API security (Edge Functions)

| Function | Gateway JWT | In-function authentication | Authorisation |
|---|---|---|---|
| `razorpay-create-order` | on | `auth.getUser()` | any signed-in user; DB enforces the rest |
| `razorpay-verify-payment` | on | `getUser()` | booking owner + order match + HMAC |
| `send-ticket-email` | on | `getUser()` | owner, active admin/super_admin, or assigned staff (`is_assigned_to_event` under caller JWT) |
| `send-approval-email` | on | `getUser()` | `activeRole` ∈ admin, super_admin |
| `admin-invite-user` | on | `getUser()` | delegated to `create_account_invitation` under caller JWT |
| `razorpay-webhook` | **off** (`--no-verify-jwt`) | HMAC-SHA256 of raw body with `RAZORPAY_WEBHOOK_SECRET`, timing-safe, verified **before** JSON parse | signature only; 405 for non-POST; no CORS |
| `send-notification-emails` | **off** | `Authorization: Bearer <service role key>` or `x-cron-secret == CRON_SECRET` (plain `===`) | secret only |

Notes: there is no `supabase/config.toml`, so `verify_jwt` depends on deploy flags (`supabase/README.md`, `docs/OPERATIONS.md`). `requireSecret()` in `_shared/crypto.ts` refuses missing secrets or secrets shorter than 8 characters (503), so an HMAC is never keyed with an empty value. Edge Functions authorise by role string (`admin`, `super_admin`) rather than `has_permission()` (SEC-14).

---

## 7. Input validation

| Layer | Controls |
|---|---|
| Browser | Form validation; Google Form URL restricted to `docs.google.com/forms` / `forms.gle` (`src/config/launch.js`); public profile links filtered to `https://` (`src/pages/content/ArtistPage.jsx:15`, `PartnerPage.jsx:11`) |
| Edge Functions | Strict field validation in `razorpay-create-order` (quantity 1–50, tier regex, email regex, Indian mobile, names ≤ 120 chars, `attendeeNames.length === quantity`); webhook ignores unsigned headers (dedupe id derived from the signed body) |
| RPC arguments | `valid_attendee_names`, `valid_booking_questions`, `booking_answers_error`; ticket type must be active; reasons required for cancellations/refunds; invitation role whitelist |
| Constraints | CHECKs on statuses, quantities, prices (≥ ₹1 via 0039 trigger), lengths, URL schemes (0020, 0033, 0047), regexes (instagram, slugs, video URLs), `notifications.link` must start with `/` (no open redirects from notifications) |
| Storage | MIME and size limits on every bucket (0029, 0033, 0047 fix); path-prefix ownership policies |
| Output encoding | React escaping; one `dangerouslySetInnerHTML` (JSON-LD with `<` escaped, `ArtistPage.jsx:159`); React 19 blocks `javascript:` URLs; `rel="noopener noreferrer"` on external links; email HTML via `esc()` in `_shared/email.ts` (exceptions: SEC-14, SEC-19) |
| CSV | `src/admin/csv.js:4-9` quotes all cells and prefixes formula leaders (`=`, `+`, `-`, `@`); used by all three exporters |

---

## 8. Secret management

| Secret class | Where it lives | Controls |
|---|---|---|
| Browser config (`VITE_*`) | Build-time env (Vercel project settings; Amplify console when adopted) | Only the Supabase URL and **publishable/anon** key are needed. `assertNoSecretInBrowserEnv` (`vite.config.js:104-125`) aborts dev and build if any `VITE_*` value starts with `sb_secret_`, is a JWT whose role is `service_role`, or equals `SUPABASE_SERVICE_ROLE_KEY`. `assertBackendConfigured` fails a build with no backend or a production build pointing at localhost. |
| Build guards | `build-guards.js` | Defaults unknown hosts to production; compiles out demo admin (`VITE_DEMO_ADMIN_ENABLED` forced false) and team-review mode unless `TANGY_ALLOW_DEMO_BUILD` / `TANGY_ALLOW_REVIEW_BUILD` on a non-production target; tested by `scripts/test-build-guards.mjs`. Dev role switcher and `/__dev/mock-session` are serve-only and loopback-only. |
| Server secrets | Supabase Edge Function secrets (`supabase secrets set`): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RESEND_API_KEY`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SITE_URL`, `ALLOWED_ORIGINS`, `CRON_SECRET`. `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase. | None currently set in production. |
| Git | `.env.local`, `.env.*.local` gitignored; only `.env.example` (empty values) committed; matches in `scripts/test-*.mjs` are mocked-test placeholders | Secret scan of tracked files and history found no real secrets. |
| Review deployments | `VITE_TEAM_REVIEW_PASSWORD` is compiled into review builds by design | SEC-07 |
| Kill switches | Unset `RAZORPAY_KEY_SECRET` (checkouts → 503, seats released) or `RESEND_API_KEY` (email waits in queue) | `docs/OPERATIONS.md` |

`VITE_RAZORPAY_KEY_ID` is listed in `.env.example` but unused — the public key id is returned by `razorpay-create-order`.

---

## 9. Payment security

| Control | Implementation | Evidence |
|---|---|---|
| Server-side pricing | Client sends only event, tier code, quantity; `create_pending_booking` prices via `booking_quote` and ignores `p_amount`; create-order passes `p_amount: null` and sends `amount*100` paise to Razorpay | `razorpay-create-order/index.ts:129`; 0026; 0038 |
| Over-selling | Advisory lock per account + event `FOR UPDATE`; pending + confirmed + offered seats counted; per-type capacity; `bookings_one_active_hold` | 0037, 0038 |
| Checkout signature | HMAC-SHA256(`order_id|payment_id`, `RAZORPAY_KEY_SECRET`), `timingSafeEqual`; ownership and order-id match | `razorpay-verify-payment/index.ts:45-46`; `_shared/crypto.ts:9-14` |
| Webhook signature | HMAC-SHA256(raw body, `RAZORPAY_WEBHOOK_SECRET`) vs `X-Razorpay-Signature`, timing-safe, before parse | `razorpay-webhook/index.ts:59-63` |
| Webhook dedupe | `payment_webhook_events.event_id` UNIQUE (id derived from signed body); processed flag; unprocessed duplicates re-processed idempotently | 0007; webhook `:91-107` |
| Settlement authority | Only `settle_payment` (service_role-only) confirms; idempotent (`already_confirmed`); amount mismatch, cancelled/refunded, late-without-seats → `needs_review` + audit + `payments.view` alert | 0027:440–509 |
| Ticket issuance | `confirm_booking_and_issue_tickets` (service_role-only), idempotent; 160-bit random ticket tokens | 0023 |
| Refunds | Executed in the Razorpay dashboard; DB records via `admin_record_refund` (`bookings.manage` + `payments.view`) and webhook `refund.processed` (monotonic) | webhook `:156-198` |
| Client trust | Razorpay `handler` payload is unproven until HMAC verified; client never sets price or status | — |

### Payment security flow

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant CO as razorpay-create-order
  participant DB as Postgres
  participant RZ as Razorpay
  participant VP as razorpay-verify-payment
  participant WH as razorpay-webhook

  B->>CO: event, tier, qty, attendees with JWT - no amount
  CO->>CO: getUser and validate input
  CO->>DB: create_pending_booking as service_role
  DB->>DB: account advisory lock, event FOR UPDATE, booking_quote price, capacity, rate limit
  DB-->>CO: pending hold with server amount
  CO->>RZ: create order with server amount in paise
  RZ-->>CO: order_id
  CO-->>B: order_id, amount, public key_id
  B->>RZ: checkout modal and pay
  RZ-->>B: payment_id, order_id, signature
  B->>VP: verify with JWT
  VP->>VP: owner check and timing-safe HMAC of order and payment
  VP->>DB: settle_payment source verify
  DB-->>VP: confirmed, already_confirmed or needs_review
  RZ->>WH: signed webhook payment.captured
  WH->>WH: timing-safe HMAC over raw body
  WH->>DB: insert payment_webhook_events unique event_id
  WH->>DB: settle_payment source webhook with amount check
  DB-->>WH: already_confirmed - idempotent
  WH-->>RZ: 200, or 500 to request retry
```

Gaps: verify passes `p_amount_paise: null` (amount checked only on the webhook path, acceptable because the order amount was server-set); superseded-hold late payment (SEC-01); webhook payload shapes unverified (SEC-05).

---

## 10. Rate limiting

| Surface | Control | Status |
|---|---|---|
| Supabase Auth (OTP, password) | Supabase Auth's built-in per-IP/email limits (project settings) | Platform default; not configured in repo |
| Checkout holds | `bookings.hold_rate_limit` per `bookings.hold_rate_window_minutes` (defaults 6 per 10 min) → `RATE_LIMITED` (429); one hold per account; `HOLD_IN_PROGRESS` | Implemented (0037/0038) |
| Applications / enquiries | `guard_duplicate_application` (advisory lock per user; e.g. contact enquiries 24 h window) → `DUPLICATE_APPLICATION` | Implemented (0025) |
| Notification email | `notify()` dedupe key per hour (chat per 15 min) | Implemented (0020) |
| Edge Functions | **None** (no per-user/IP throttling; `send-ticket-email` `force` usable by owner) | **Absent** (SEC-04) |
| Host / WAF | None configured (Vercel defaults; AWS WAF not in proposed config) | Absent |

---

## 11. CORS

`supabase/functions/_shared/cors.ts`: allowed origins come from `ALLOWED_ORIGINS` (comma-separated) or `SITE_URL`, each normalised to scheme+host+port. A request's `Origin` is echoed **only** if on the list; otherwise no `Access-Control-Allow-Origin` is sent. Never `*`. With neither variable set, only `http://localhost:<port>` / `http://127.0.0.1:<port>` are allowed — a deployment that forgets `SITE_URL` **fails closed**. Methods `POST, OPTIONS`; headers `authorization, x-client-info, apikey, content-type`; `Vary: Origin`. CORS is defence in depth: every browser-called function also verifies the JWT. The webhook and cron functions send no CORS headers. PostgREST/Storage CORS is Supabase-managed.

---

## 12. Security headers and CSP

Single source: `deploy/security-headers.mjs`, generated by `scripts/generate-host-config.mjs` into `vercel.json`, `customHttp.yml`, `deploy/aws/cloudfront-response-headers-policy.json` and `public/staticwebapp.config.json` (legacy Azure). `amplify.yml` runs `--check` before building; `scripts/test-security-headers.mjs` (~32 checks) asserts all host files match and the CSP allows exactly what the app uses. **Status: exists only on this branch; the live Vercel deployment from `main` sends no CSP, HSTS, X-Frame-Options or other security headers** (SEC-06).

| CSP directive | Value |
|---|---|
| `default-src` | `'self'` |
| `script-src` | `'self' https://checkout.razorpay.com` |
| `style-src` | `'self' 'unsafe-inline' https://fonts.googleapis.com` |
| `font-src` | `'self' data: https://fonts.gstatic.com` |
| `img-src` | `'self' data: blob: https:` |
| `media-src` | `'self' blob: https:` |
| `connect-src` | `'self' https://*.supabase.co wss://*.supabase.co https://*.razorpay.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io https://dataplane.rum.ap-south-1.amazonaws.com https://cognito-identity.ap-south-1.amazonaws.com https://sts.ap-south-1.amazonaws.com` |
| `frame-src` | `https://*.razorpay.com https://www.youtube-nocookie.com https://player.vimeo.com` |
| `worker-src` | `'self' blob:` |
| `manifest-src` | `'self'` |
| `object-src` | `'none'` |
| `base-uri` | `'self'` |
| `form-action` | `'self'` |
| `frame-ancestors` | `'none'` |
| flag | `upgrade-insecure-requests` |

| Header | Value |
|---|---|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=(), usb=(), payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")` |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (no preload) |

Relaxations: `style-src 'unsafe-inline'` (framer-motion/GSAP style attributes), wildcard `*.supabase.co` in `connect-src`, any `https:` for images/media (SEC-15).

---

## 13. Sensitive data handling

| Data | Where | Protection |
|---|---|---|
| Attendee PII (name, email, phone, Instagram, notes) | `bookings`, `tickets` | Owner read + `bookings.view_all`; `attendee_tickets` masks email/phone unless `attendees.view_all`, shows tokens only to check-in-capable callers |
| Ticket tokens / group token | `tickets.token`, `bookings.group_token` | 160-bit random; visible to owner and check-in staff only; QR encodes `TANGY:BOOKING:<group_token>` |
| Public profiles | `public_artists`, `public_artist_media`, `public_partners` | Explicit column lists exclude emails, user ids, phones, GSTIN, review data, fees |
| Artist private data | `artist_private_profiles`, `artist_documents`, `artist_admin_notes`, `event_artist_details` | Owner and `entities.manage`/`events.manage` only; private buckets |
| Team notes | `person_notes` (0049) | `users.manage`/`entities.manage`; cannot write notes about yourself; audited (note bodies copied to `audit_logs.metadata`) |
| Files | Private buckets | Signed URLs (`createSignedUrls(…, 3600)`; short-lived URLs for documents); path-prefix ownership policies |
| Payment payloads | `payment_webhook_events.payload` | Admin read (legacy `is_admin()`) |
| Email queue | `email_outbox` (`to_email`, body) | `settings.manage` read |
| Audit log | `audit_logs` | Append-only (`audit_logs_block_mutation` blocks UPDATE/DELETE), read `audit.view` (super_admin), inserts only via `audit_write()`/SD RPCs; no FKs so history outlives users |
| CSV exports | `src/admin/csv.js` | Formula-injection guard; exports gated by permissions |
| Monitoring | `src/monitoring/*` | Sentry `sendDefaultPii:false`, user deleted, query strings stripped; RUM no cookies, no resource URLs |
| Invitation tokens | `account_invitations.token_hash` | SHA-256 only; token in URL fragment |

---

## Vulnerability register

Consolidated from the security audit and the database review, de-duplicated. Severities: CRITICAL / HIGH / MEDIUM / LOW / INFO. Status: **Open** unless stated. Paths are relative to the repo root.

**Summary:** CRITICAL 0 · HIGH 1 · MEDIUM 8 · LOW 15 · INFO 6 · Fixed 1.

| ID | Sev | Title | Evidence (file:line) | Impact | Recommendation |
|---|---|---|---|---|---|
| SEC-01 | **HIGH** | Paying a superseded checkout confirms a second booking (double charge) | `supabase/migrations/0037_one_pending_hold_per_account.sql:192` (old hold → `expired`, Razorpay order stays payable); `0027_waitlist.sql:470-474` (`expired`/`failed` + seats free → confirm); acknowledged in `PRODUCTION_STATUS.md:105` | Two tabs / stale Razorpay window → both orders paid, two confirmed bookings, double seat consumption, manual refund | In `settle_payment`, if late and the same user has another pending/confirmed booking for the event (or the hold was superseded), route to `needs_review`; cancel superseded Razorpay orders; add a SQL test |
| SEC-02 | MEDIUM | Console single-factor auth with password fallback; no MFA | `src/admin/AdminGate.jsx:35-57`; no `mfa`/`aal2` anywhere | Phished/reused password → super_admin (roles, payments, PII exports) | Remove password path once OTP template verified; require Supabase MFA (`aal2`) for admin/super_admin, enforced in `has_permission()` via `auth.jwt()->>'aal'` |
| SEC-03 | MEDIUM | Dual authorisation layer: 38 policies use legacy `is_admin()`/`is_staff_or_admin()` | `0002_rls.sql:30-94`, `0006:60-74`, `0011:53`, `0012:38`, `0013:42,73,96`, `0015:79`, `0017:75,497` | Revoking a permission from `admin` via `set_role_permission` does not remove table power; matrix overstates control | Migrate the 38 policies to `has_permission()` equivalents; add a test asserting no policy references `is_admin()` |
| SEC-04 | MEDIUM | No Edge Function rate limiting; booking owner can `force` unlimited ticket-email resends | `supabase/functions/send-ticket-email/index.ts:39,65` (force honoured for owner; authz at `:51-60`) | Resend quota exhaustion and sender reputation damage | Restrict `force` to admin/event staff; per-booking cooldown (429); per-user counter for Edge Functions |
| SEC-05 | MEDIUM | Webhook payload handling not verified against live Razorpay payloads | `supabase/functions/razorpay-webhook/index.ts:25-33` | If field names differ, paid customers get no tickets or failures are recorded as permanent | Capture real test-mode deliveries; add fixtures to `scripts/test-webhook-payments.mjs` |
| SEC-06 | MEDIUM | Live production serves no security headers | `main:vercel.json` (rewrite only); headers only in this branch's `deploy/security-headers.mjs` | No CSP/HSTS/framing protection on the live site; tokens in localStorage exposed to any injected script | Merge and deploy the header configuration (Vercel or AWS) |
| SEC-07 | MEDIUM | Team-review password compiled into review bundles; seeding guard cannot recognise production | `src/config/teamReview.js:10,13`; `scripts/demo-data.sh:25-27` (any `*.supabase.co` accepted) | Anyone loading a review deploy can sign in as super_admin there; pointed at production it would create published super_admin credentials | Host-level protection for review deploys; deny-list the production project ref or require a `system_settings` environment marker |
| SEC-08 | MEDIUM | Unpinned remote imports in privileged functions | `supabase/functions/*/index.ts` (e.g. `razorpay-create-order/index.ts:11` `esm.sh/@supabase/supabase-js@2`); no `deno.json`/`deno.lock` | Non-reproducible deploys; supply-chain risk in code holding service-role and Razorpay secrets | Pin exact versions via import map; commit `deno.lock` |
| SEC-09 | MEDIUM | No CI: RLS/payment SQL suites and guard tests never gate merges | no `.github/`; `amplify.yml:16-17`; `package.json` has no `test` | Security regressions can ship | CI running `scripts/test-db.sh` (with `PGTZ=Asia/Kolkata`), `scripts/test-*.mjs`, lint, build |
| SEC-10 | LOW | `partner-avatars` upload open to any signed-in account | `0047_partner_profiles.sql:149-150` | Any account can host up to 5 MB images publicly under the brand domain | Restrict insert to accounts with an approved sponsor/venue collaboration |
| SEC-11 | LOW | `event_member_kind(p_event_id, p_uid)` anon-executable, no check on `p_uid` | `0018_operations_platform.sql:125,1740`; `0035:252-283` (omitted from §7b) | Membership of an arbitrary user id can be probed (UUIDs not publicly exposed) | Ignore `p_uid` unless caller holds `events.view_all`; revoke from anon |
| SEC-12 | LOW | `setting_number` and `is_private_conversation` unguarded, anon-executable | `0020_platform_finalization.sql:44`; `0034_event_artist_workflow.sql:963` | Reads numeric settings past `settings.manage` RLS (currently non-secret); reveals a thread's type for a known id | Revoke from anon; whitelist keys in `setting_number` |
| SEC-13 | LOW | 99 SD RPCs (including admin writes) remain EXECUTE-able by anon | `0035_phase1_security_gaps.sql:267-283` | Safe today because each checks internally; one missed check in a future replacement is reachable unauthenticated | Revoke anon EXECUTE on all non-public RPCs; keep an explicit allow-list |
| SEC-14 | LOW | Email functions: partial HTML escaping and role-string authorisation | `send-approval-email/index.ts:35` (only `<` escaped), `:115`; `send-ticket-email/index.ts:52`; ticket email interpolates event name/venue unescaped (`_shared/ticketEmail.ts`) | Low injection risk (admin-controlled data); authz drifts from permission model | Use `esc()` from `_shared/email.ts`; authorise via `has_permission` RPC under caller JWT |
| SEC-15 | LOW | CSP relaxations | `deploy/security-headers.mjs:16` (`'unsafe-inline'` styles), `:21` (`*.supabase.co`) | Style injection possible; exfiltration to any Supabase project | Pin `connect-src` to the project host; move to hashed/nonce styles |
| SEC-16 | LOW | Non-constant-time cron/service-key comparison, no length floor | `send-notification-emails/index.ts:47` | Theoretical timing side channel; a 1-char `CRON_SECRET` would be accepted | Use `requireSecret` + `timingSafeEqual` |
| SEC-17 | LOW | Unaudited role/active changes via direct `profiles` PATCH | `0002_rls.sql:31` (admin update all); `0030:294-330` (`prevent_role_self_escalation`); no audit trigger on `profiles` | `applications.review` holders can make a user an artist/vendor/etc. without an application; `roles.manage` holders bypass `admin_set_user_role` auditing | Add `audit_row_change` to `profiles`; restrict role/active columns to RPCs |
| SEC-18 | LOW | `bookings.razorpay_order_id` not unique | `0007_payments.sql:16`; `settle_payment` `select … where razorpay_order_id` | Arbitrary row chosen if duplicates ever exist | Partial unique index where not null |
| SEC-19 | LOW | Raw backend error text shown to users | `src/context/UserAuthContext.jsx:121`; `admin-invite-user/index.ts:61` | Minor information disclosure | Map to friendly messages; log details server-side |
| SEC-20 | LOW | `event_artists` publicly readable `using (true)` | `0002_rls.sql:51` | Line-up ids for draft events / unapproved artists visible | Restrict to non-draft events and approved artists |
| SEC-21 | LOW | Duplicate ICS exporter without newline escaping | `src/artist/portal/pages/CalendarPage.jsx:11` vs `src/lib/ics.js:11` | ICS property injection into an artist's calendar file | Use `src/lib/ics.js` |
| SEC-22 | LOW | Edge Function observability is console-only | e.g. `razorpay-create-order/index.ts:169,213,251` | Payment errors invisible unless logs are read | Structured logging + Sentry/log drain alerts |
| SEC-23 | LOW | `verify_jwt` depends on deploy flags; no `supabase/config.toml` | `supabase/README.md`; `docs/OPERATIONS.md` | Mis-deploy breaks webhook/cron or, conversely, exposes functions without the gateway check | Commit `supabase/config.toml` with per-function `verify_jwt` |
| SEC-24 | LOW | Mock/demo code still shipped (non-activatable) | `src/App.jsx:440-446` demo routes; `src/services/*` mock modules; `isMockAuth` branches | Review cost; risk a flag flip re-enables fake-success paths | Delete demo/mock modules per their own headers |
| SEC-25 | INFO | Edge Functions and secrets not deployed; payments/email inactive in production | `docs/OPERATIONS.md`, `PRODUCTION_STATUS.md` | Controls in §6/§9 are untested in production | Follow `docs/RECOVERY.md` order with test keys first; never deploy functions from `main` |
| SEC-26 | INFO | PII concentration in logs/queues | `payment_webhook_events.payload` (0007:34), `email_outbox` (0020), `audit_logs.metadata` incl. `person_notes` bodies (0049) | Broader exposure for holders of those permissions | Retention policy; redact note bodies in audit metadata |
| SEC-27 | INFO | Artist-application guard trusts GUC `tangy.application_rpc` | `0033_artist_portal.sql:216` | Sound today (PostgREST cannot `set_config`); implicit trust channel | Document; keep `set_config` out of any client-callable function |
| SEC-28 | INFO | 32 SECURITY INVOKER functions lack `search_path` | migration replay | Low (caller rights, mostly pure helpers) | Add `set search_path` for consistency |
| SEC-29 | INFO | Preflight/postcheck/rollback files for 0046–0049 and the 0047 storage fix are uncommitted | `git status` (`supabase/preflight/0046…0049_*`, `supabase/rollbacks/0046…0049_*.down.sql`, `M supabase/migrations/0047_partner_profiles.sql`) | Deployers from git lack rollbacks and could apply the unfixed 0047 | Commit them together |
| SEC-30 | INFO | Waitlist re-join fails on 0001 `unique (event_id, email)` (functional, not security) | `0001_schema.sql:124`; `0044:47` | Users told they can re-join get an error | Drop the 0001 constraint |
| SEC-F1 | ~~MEDIUM~~ **Fixed** | `partner-avatars` public bucket had no size/MIME limits | Found in audit; fixed in `0047_partner_profiles.sql:143-146` before production apply (5 MB; jpeg/png/webp/gif/avif; no SVG) | — | Verify on production: `select file_size_limit, allowed_mime_types from storage.buckets where id = 'partner-avatars'` |

### Strengths (verified)

RLS on every table; zero SD functions without `search_path`; service_role-only money RPCs; server-side pricing; timing-safe HMAC for checkout and webhook; idempotent settlement and webhook log; self-escalation guards on role, status, identity and application fields; one artist row per account; append-only audit log; fail-closed CORS; build-time secret-leak guard; CSV formula guard; PII-masking views; cookie-less, PII-stripped monitoring.
