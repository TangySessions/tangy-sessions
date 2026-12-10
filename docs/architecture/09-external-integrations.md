# 09 — External Integrations

This document lists every third-party service, CDN, SDK, embed and outbound link that Tangy World depends on. For each one it gives the purpose, the integration method, the endpoints or SDK involved, how calls are authenticated, what data is exchanged, what happens on failure, and the exact files. Status matters here. The integrations behind payment and email (Razorpay, Resend, the Edge Functions and the email cron) are **implemented and tested locally but not deployed**: no Edge Function is deployed and none of their secrets is set. Sentry and CloudWatch RUM are implemented but optional and unconfigured. Supabase Auth, PostgREST, Storage and Realtime are live.

Last verified: 2026-12-10 against branch `feature/performance-seo-analytics`

## Contents

1. [Integration map](#1-integration-map)
2. [Master table](#2-master-table)
3. [Supabase subsystems](#3-supabase-subsystems)
4. [Payments: Razorpay](#4-payments-razorpay)
5. [Email: Resend and Mailpit](#5-email-resend-and-mailpit)
6. [Monitoring: Sentry and CloudWatch RUM](#6-monitoring-sentry-and-cloudwatch-rum)
7. [Content embeds and outbound links](#7-content-embeds-and-outbound-links)
8. [Libraries with integration behaviour](#8-libraries-with-integration-behaviour)
9. [CSP coverage](#9-csp-coverage)
10. [Risks and gaps](#10-risks-and-gaps)

---

## 1. Integration map

```mermaid
flowchart LR
  subgraph BR["Browser SPA"]
    APP["React app"]
    RJS["Razorpay checkout.js"]
    MONS["Sentry SDK (lazy)"]
    MONR["aws-rum-web (lazy)"]
    QRS["html5-qrcode camera"]
  end

  subgraph SUP["Supabase"]
    AUTH["Auth"]
    REST["PostgREST + RPC"]
    STO["Storage"]
    RT["Realtime wss"]
    EF["Edge Functions x7"]
    PGC["pg_cron"]
    PGN["pg_net + Supabase Cron (planned)"]
  end

  RZAPI["Razorpay Orders API"]
  RZWH["Razorpay webhooks"]
  RESEND["Resend API"]
  MAILPIT["Mailpit (local only)"]
  ESM["esm.sh CDN"]
  SENTRY["Sentry ingest"]
  COG["Cognito identity pool"]
  RUMDP["CloudWatch RUM dataplane"]
  GFONTS["Google Fonts"]
  GFORMS["Google Forms"]
  GLINKS["Google Maps and Calendar links"]
  EMB["YouTube nocookie and Vimeo embeds"]
  SOC["Instagram, Spotify, SoundCloud links"]

  APP -->|"supabase-js"| AUTH
  APP --> REST
  APP --> STO
  APP <-->|"postgres_changes"| RT
  APP -->|"functions.invoke"| EF
  APP --> RJS
  RJS <--> RZAPI
  EF -->|"POST v1/orders"| RZAPI
  RZWH -->|"HMAC signed POST"| EF
  EF -->|"POST emails"| RESEND
  EF -.->|"local tests"| MAILPIT
  EF -.->|"imports at cold start"| ESM
  PGC --> REST
  PGN -.->|"HTTP x-cron-secret"| EF
  MONS -.-> SENTRY
  MONR -.-> COG
  MONR -.-> RUMDP
  APP --> GFONTS
  APP -->|"outbound link"| GFORMS
  APP -->|"outbound link"| GLINKS
  APP -->|"iframe (admin review)"| EMB
  APP -->|"outbound link"| SOC
  QRS -->|"decoded token"| REST
```

## 2. Master table

| # | Service | Purpose | Method | Endpoints / SDK | Auth | Data exchanged | Failure handling | Where (files) | Status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Supabase Auth | Accounts and sessions: email OTP, password fallback (console), sign-up, refresh | SDK | `@supabase/supabase-js` `auth.signInWithOtp`, `verifyOtp`, `signInWithPassword`, `signUp`, `getSession`, `onAuthStateChange` | Publishable key (`VITE_SUPABASE_PUBLISHABLE_KEY`, fallback `VITE_SUPABASE_ANON_KEY`) | Email, OTP/password, JWT | Client is `null` when unconfigured → "unavailable" UI; OTP errors shown inline | `src/lib/supabaseClient.js`, `src/components/auth/EmailOtpAuth.jsx`, `src/context/UserAuthContext.jsx`, `src/artist/services/authService.js` | Live |
| 2 | Supabase PostgREST + RPC | All data reads and writes (~57 tables, ~100 RPCs) | SDK (REST) | `.from()`, `.rpc()` → `https://<ref>.supabase.co/rest/v1/` | User JWT + RLS; `SECURITY DEFINER` RPCs check `has_permission` | Application data | `friendlyError` (`src/admin/api.js`) maps 42501, 23505, network errors; `changeRows` treats 0 rows as refusal; no automatic retries | `src/lib/*`, `src/admin/api.js`, `src/portal/portalApi.js`, `src/artist/services/workspaceApi.js` | Live |
| 3 | Supabase Storage | Media and documents in 7 buckets | SDK + raw XHR for upload progress | `storage.from(b).createSignedUrl(s)`, `remove`; XHR `POST /storage/v1/object/<bucket>/<path>` | User JWT + storage RLS | Files; signed URLs (1 h for CMS/artist media, ~58 min client cache) | Size caps; mapped messages; unauthorised media resolves to `null` | `src/lib/storage.js`, `src/lib/contentService.js` | Live |
| 4 | Supabase Realtime | Live notifications, messages, inbox, seat availability | SDK (WebSocket) | `channel().on('postgres_changes', ...)` on `notifications`, `messages`, `conversations`, `event_availability_signal`; `wss://*.supabase.co` | JWT; RLS-scoped | Row change events | Channel removed on `CHANNEL_ERROR` / `TIMED_OUT`; callers also poll or refresh on focus | `src/portal/useNotifications.js`, `src/portal/MessagesPanel.jsx`, `src/services/chatService.js`, `src/hooks/useSessionDetail.js` | Live |
| 5 | Supabase Edge Functions | Payments, email, invitations | SDK + HTTP | `supabase.functions.invoke(name)` → `/functions/v1/<name>` | Gateway JWT check (5 functions); HMAC or cron secret for `razorpay-webhook` and `send-notification-emails` (`--no-verify-jwt`) | See §4–§5 | 4xx body parsed into user-safe `error` | `src/lib/bookingService.js`, `src/services/notificationService.js`, `src/admin/api.js`, `src/admin/components/Bookings.jsx` | **Not deployed** (404 on 2026-11-11) |
| 6 | pg_cron | In-DB scheduler | Postgres extension | `cron.schedule('tangy-log-expired-access','*/5 ...')` (0018), `cron.schedule('tangy-platform-jobs','*/5 ...')` → `run_platform_jobs()` (0020) | DB owner | — | 0020 tolerates the extension being absent (notice); runs logged in `platform_job_runs` with an advisory lock | `0018_operations_platform.sql:1058`, `0020_platform_finalization.sql:2022-2023` | Created by migrations; live job state not checked |
| 7 | pg_net / Supabase Cron HTTP | Call `send-notification-emails` every 1–2 min (`tangy-email-drain`) | Dashboard-created HTTP cron | POST `/functions/v1/send-notification-emails`, header `x-cron-secret` | `CRON_SECRET` | none in body | Without an email provider the function leaves the queue untouched | `docs/OPERATIONS.md` §2a (line ~138); check with `supabase/ops/scheduled_jobs_and_email.readonly.sql` | **Not configured** |
| 8 | Razorpay Checkout.js | Payment modal | Script injected on demand | `https://checkout.razorpay.com/v1/checkout.js` | Public `key_id` returned by `razorpay-create-order` | Order id, amount, prefill name/email/phone → payment id, order id, signature | Script load error → failure message; `payment.failed` and `ondismiss` handled; the same order is reused for an identical payload | `src/pages/BookingPage.jsx:81-145` | Implemented; held by launch mode |
| 9 | Razorpay Orders API | Create server-side orders | REST from Edge Function | `POST https://api.razorpay.com/v1/orders` | HTTP Basic `RAZORPAY_KEY_ID:RAZORPAY_KEY_SECRET` | `amount` (paise), `currency INR`, `receipt` (registration code), `notes {event_id, user_id}` | 502 on Razorpay failure and 503 on missing keys, both releasing the hold | `supabase/functions/razorpay-create-order/index.ts` | **Not deployed** |
| 10 | Razorpay webhooks | Authoritative payment and refund events | Inbound HTTPS | `POST /functions/v1/razorpay-webhook`; events `payment.captured`, `order.paid`, `payment.authorized`, `payment.failed`, `refund.processed` | HMAC-SHA256 of raw body with `RAZORPAY_WEBHOOK_SECRET` vs `X-Razorpay-Signature` (timing-safe) | Payment/refund payloads | Dedupe in `payment_webhook_events`; 500 for retryable (Razorpay redelivers), 200 + `record_webhook_failure()` for permanent; 503 if secret missing | `supabase/functions/razorpay-webhook/index.ts` | **Not deployed**; URL must be registered in the Razorpay dashboard |
| 11 | Resend | Transactional email (tickets with QR PNG, approvals, invitations, notifications) | REST from Edge Functions | `POST https://api.resend.com/emails` | Bearer `RESEND_API_KEY` | to, from (`EMAIL_FROM`), reply-to, subject, HTML, PNG attachment | `sendEmail` never throws and returns `{ok, error, notConfigured}`; statuses recorded in `email_outbox`, `bookings.ticket_email_status`, `application_notifications`, `account_invitations.email_status`; up to 5 attempts | `supabase/functions/_shared/email.ts`, `_shared/ticketEmail.ts` | **Not deployed**; domain SPF/DKIM/DMARC to set up |
| 12 | Mailpit | Local email capture | HTTP API | `MAILPIT_URL` | none | Same as Resend | — | `_shared/email.ts` (`EMAIL_PROVIDER=mailpit`), `e2e/` | Local only |
| 13 | esm.sh | Deno module CDN for Edge Functions | URL import at cold start | `https://esm.sh/@supabase/supabase-js@2` (7 files), `https://esm.sh/qrcode@1.5.4` (1 file) | none | Module code | Function fails to boot if unreachable or if a breaking version is served | all `supabase/functions/*/index.ts`, `_shared/ticketEmail.ts` | Implemented; `supabase-js@2` unpinned |
| 14 | Sentry | Front-end error monitoring | SDK (lazy chunk) | `@sentry/react` 11.10.0 → `*.ingest.sentry.io` / `.us.` / `.de.` | DSN (`VITE_SENTRY_DSN`, validated) | Errors with PII stripped; no tracing, no replay | Init failures swallowed; up to 20 errors queued before load | `src/monitoring/{config,index,sentry}.js`, `src/main.jsx` | Implemented, optional; not configured, not in live build |
| 15 | AWS CloudWatch RUM | Web Vitals, performance, JS errors | SDK (lazy chunk) | `aws-rum-web` 3.2.1 → `dataplane.rum.ap-south-1.amazonaws.com` | Cognito guest credentials | Performance + error telemetry; `allowCookies:false`, `recordResourceUrl:false`, page ids by path | Swallowed | `src/monitoring/rum.js` | Implemented, optional; not configured |
| 16 | Amazon Cognito (+ STS) | Unauthenticated identity for RUM | SDK (via aws-rum-web) | `cognito-identity.ap-south-1.amazonaws.com`, `sts.ap-south-1.amazonaws.com` | Identity pool `VITE_AWS_RUM_IDENTITY_POOL_ID` (+ `VITE_AWS_RUM_GUEST_ROLE_ARN` for the basic flow) | Temporary credentials | Swallowed | `src/monitoring/rum.js` | Proposed |
| 17 | Google Fonts | Typography | `<link>` stylesheet | `fonts.googleapis.com`, `fonts.gstatic.com` | none | Font CSS and files; visitor IP is visible to Google | Browser fallback fonts | `index.html:33-35` | Live |
| 18 | Google Forms | Registration while launch mode is on | Outbound link | `VITE_TEMP_SESSION_FORM_URL`, accepted only for `https://docs.google.com/forms/...` or `https://forms.gle/<id>` | none | Navigation only | Invalid or missing URL → "Registration opens soon" (no button) | `src/config/launch.js` (`toGoogleFormUrl`), `src/components/launch/TemporarySession.jsx` | Implemented (on by default) |
| 19 | Google Maps | Venue directions | Outbound link | `https://www.google.com/maps/search/...` | none | Venue text in URL | — | `src/pages/BookingPage.jsx`, `src/portal/PortalSections.jsx`, `src/artist/components/ArtistEventDrawer.jsx` | Implemented |
| 20 | Google Calendar / ICS | Add to calendar | Outbound link + local `.ics` file | `https://calendar.google.com/calendar/render?...` | none | Event title, time, place | — | `src/lib/ics.js:63` | Implemented |
| 21 | YouTube (nocookie) / Vimeo | Play applicant performance videos during admin review | `<iframe>` embed | `https://www.youtube-nocookie.com/embed/<id>`, `https://player.vimeo.com/video/<id>` | none | Video id | Non-matching URL → plain link | `src/admin/pages/ArtistApplicationsPage.jsx:70-83` | Implemented (admin only) |
| 22 | Instagram / Spotify / SoundCloud / YouTube profiles | Social links on contact, artist and partner pages | Outbound link | user- or staff-entered URLs | none | — | — | `src/pages/ContactPage.jsx`, `src/pages/subsections/InstagramPage.jsx`, `src/artist/pages/ArtistDetailsPage.jsx`, `src/artist/pages/ProfilePage.jsx`, `src/artist/portal/pages/ApplyPage.jsx`, `src/portal/PartnerProfileEditor.jsx` | Implemented |
| 23 | html5-qrcode | Staff camera QR scanning | npm library, lazy import | `Html5Qrcode`, `facingMode: environment` | Camera permission (`Permissions-Policy: camera=(self)`) | Decoded `TANGY:BOOKING:<token>` → `rpc('check_in_ticket')` | Camera error → manual check-in message | `src/admin/TangyWorldCheckInPage.jsx:181-199` | Implemented |
| 24 | qrcode | Booking QR rendering | npm library (browser); esm.sh copy (server) | `QRCode.toDataURL` | none | Opaque group token | — | `src/lib/qr.js`; `_shared/ticketEmail.ts` | Implemented |

## 3. Supabase subsystems

| Subsystem | Live? | Key objects | Notes |
|---|---|---|---|
| Auth | Yes | `auth.users`, `profiles` | OTP emails are sent by **Supabase Auth's own mailer/SMTP** (template in `supabase/README.md` §2b), not by Resend. Site URL and redirect URLs are set in the dashboard. |
| PostgREST / RPC | Yes | RLS on every table; `has_permission()`; service-role-only RPCs (`create_pending_booking`, `settle_payment`, `claim_email_batch`, `complete_email`) | Production schema at 0049 (user report, 2026-12-10) |
| Storage | Yes | Private: `content-media`, `artist-media`, `artist-documents`, `event-documents`, `sponsor-assets`. Public: `artist-avatars`, `partner-avatars`. | `partner-avatars` was found in the audit with no size or MIME limit and fixed in `0047_partner_profiles.sql` before the production apply (5 MB; jpeg/png/webp/gif/avif; no SVG) |
| Realtime | Yes | 4 channel types (see table row 4) | No presence or broadcast channels |
| Edge Functions | **No** | 7 functions + `_shared` | No `supabase/config.toml`, so `verify_jwt` depends on remembering `--no-verify-jwt` for two functions at deploy time |
| pg_cron | Created by migrations | `tangy-log-expired-access`, `tangy-platform-jobs` | — |
| Supabase Cron (HTTP, pg_net) | **No** | `tangy-email-drain` (planned) | Manual setup per `docs/OPERATIONS.md` |

## 4. Payments: Razorpay

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser BookingPage
  participant CO as razorpay-create-order
  participant DB as Postgres
  participant RZ as Razorpay
  participant VP as razorpay-verify-payment
  participant WH as razorpay-webhook
  B->>CO: invoke with JWT, event, tier, qty, attendees
  CO->>DB: create_pending_booking computes amount
  CO->>RZ: POST v1/orders amount in paise
  RZ-->>CO: order id
  CO-->>B: order_id, amount, key_id, booking_id
  B->>RZ: checkout.js modal
  RZ-->>B: payment_id, signature
  B->>VP: verify, HMAC of order and payment
  VP->>DB: settle_payment source verify
  RZ->>WH: payment.captured signed
  WH->>DB: payment_webhook_events dedupe, settle_payment with amount
  WH-->>RZ: 200, or 500 to request retry
```

| Topic | Detail |
|---|---|
| Who sets the price | Postgres only (`booking_quote`, `create_pending_booking`). The browser never sends an amount. |
| Public key | `key_id` comes back from `razorpay-create-order`. `VITE_RAZORPAY_KEY_ID` is unused. |
| Signature checks | Checkout: HMAC(`order_id|payment_id`, `RAZORPAY_KEY_SECRET`). Webhook: HMAC(raw body, `RAZORPAY_WEBHOOK_SECRET`). Both timing-safe (`_shared/crypto.ts`); a missing or short (< 8 chars) secret → 503. |
| Idempotency | `payment_webhook_events.event_id` unique (derived from the signed body); `settle_payment` returns `already_confirmed`; ticket email deduped by `ticket.confirmed:<booking_id>`. |
| Refunds | Issued in the Razorpay dashboard. `refund.processed` updates `refunded_amount` monotonically; `admin_record_refund` records manual refunds. |
| Kill switch | Unset `RAZORPAY_KEY_SECRET`: new checkouts answer 503 and release seats (`docs/OPERATIONS.md`). |
| Unverified | Live payload shapes (especially `payment.failed`'s `order_id`) are flagged in `razorpay-webhook/index.ts:25-33` as not yet checked against real Razorpay payloads. |

## 5. Email: Resend and Mailpit

| Topic | Detail |
|---|---|
| Provider switch | `EMAIL_PROVIDER` = `resend` (default) / `mailpit` / `log` / `disabled` (`_shared/email.ts`) |
| Sender | `EMAIL_FROM` (legacy fallback `RESEND_FROM_EMAIL`; default "Tangy Sessions <hello@tangysessions.com>"), optional `EMAIL_REPLY_TO` |
| Senders of email | `send-ticket-email` (direct, best-effort after payment; admin resend with `force`), `send-approval-email` (after `approve_*` RPCs, triggered from the admin browser), `admin-invite-user`, `send-notification-emails` (outbox drain) |
| Queue | `email_outbox` (`queued → sending → sent / failed / skipped`); claimed with `FOR UPDATE SKIP LOCKED`, reclaimed after 10 min, max 5 attempts |
| Data minimisation | Recipient is the account email from `profiles`, never a typed attendee email; `log` mode logs only recipient and subject |
| Kill switch | Unset `RESEND_API_KEY`: email waits in the queue |
| Open item | Mail domain mismatch: the prototype used `tangysessions.in`, this repo uses `.com`. SPF/DKIM/DMARC for the sending domain are dashboard tasks. |

## 6. Monitoring: Sentry and CloudWatch RUM

Both are loaded by `startMonitoring()` (`src/monitoring/index.js`) only when `src/monitoring/config.js` validates their variables. Each is its own lazy chunk, so an unconfigured build pays nothing.

| Control | Sentry | RUM |
|---|---|---|
| PII | `sendDefaultPii:false`; `event.user` deleted; query strings and cookies stripped; console breadcrumbs kept for warn/error only | No cookies; resource URLs not recorded; page id = path; `stripQuery()` |
| Sampling | `tracesSampleRate:0` (tracing off, so no extra headers on Supabase requests) | `VITE_AWS_RUM_SESSION_SAMPLE_RATE` (default 1) |
| Tags | environment = `__TANGY_DEPLOY_TARGET__`, release = git sha (`__TANGY_RELEASE__`) | same release |
| Source maps | Not generated or uploaded | n/a |
| Region | `*.ingest.sentry.io` (+ US/DE) | `ap-south-1` only (CSP pinned) |

## 7. Content embeds and outbound links

| Kind | Allowed by CSP | Privacy note |
|---|---|---|
| YouTube embeds | `frame-src https://www.youtube-nocookie.com` | The no-cookie domain is used deliberately |
| Vimeo embeds | `frame-src https://player.vimeo.com` | — |
| Razorpay frames | `frame-src https://*.razorpay.com` | — |
| Outbound links (Forms, Maps, Calendar, social) | not subject to CSP | Navigation only; no data is sent other than what is in the URL |

## 8. Libraries with integration behaviour

| Library | Behaviour worth knowing |
|---|---|
| `@supabase/supabase-js` | Persists the session in `localStorage` (`persistSession: true`) and refreshes tokens automatically; this is the only automatic retry in the app |
| `html5-qrcode` | ~369 kB chunk, loaded only on `/check-in` |
| `qrcode` | Payload is the opaque `TANGY:BOOKING:<group_token>`, never personal data |

## 9. CSP coverage

The CSP in `deploy/security-headers.mjs` allow-lists exactly these integrations: `script-src https://checkout.razorpay.com`; `style-src`/`font-src` Google Fonts; `connect-src` Supabase (`https` + `wss`), `*.razorpay.com`, Sentry ingest (3 regions), RUM dataplane, Cognito and STS in `ap-south-1`; `frame-src` Razorpay, youtube-nocookie and Vimeo. `scripts/test-security-headers.mjs` checks that the CSP matches what the app uses. The CSP is **not live**: the deployed `main` `vercel.json` has only the SPA rewrite. See [Security](07-authentication-and-security.md).

## 10. Risks and gaps

| Risk | Impact | Suggested action |
|---|---|---|
| Edge Functions, Razorpay, Resend and the email cron are not deployed | Paid booking and all transactional email are unavailable | Follow `docs/RECOVERY.md`: deploy functions from a branch containing 0037+, using test keys first, then run the Razorpay scenarios |
| `esm.sh/@supabase/supabase-js@2` is unpinned | Cold-start dependency drift or CDN outage breaks every function | Pin exact versions (or use `npm:` specifiers / an import map) |
| No `supabase/config.toml` | A redeploy without `--no-verify-jwt` breaks the webhook and cron with gateway 401s | Commit a `config.toml` with `verify_jwt = false` for those two functions |
| `send-notification-emails` compares the cron secret with `===` | Low; not constant-time | Use `timingSafeEqual` from `_shared/crypto.ts` |
| Webhook payload shapes unverified | Possible mis-handling of live `payment.failed` / refund events | Test with Razorpay test-mode webhooks before going live |
| Approval emails are triggered only from the admin's browser | Email is not sent if the browser fails after the RPC | Move to the outbox (DB trigger or `notify()`) |
| No rate limiting on Edge Functions | Owner can trigger repeated ticket-email resends (audit M-04) | Add per-booking throttling |
