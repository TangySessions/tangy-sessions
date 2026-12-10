# 11 — Data Flow and Sequence Diagrams

This document follows ten major user journeys through the code: from the click, through the React component, the service module, Supabase (Auth, PostgREST, RPCs, Storage, Realtime, Edge Functions) and Postgres, to any external service such as Razorpay, Resend or Google Forms, and back. Each journey is described with the same nine points and one or more Mermaid sequence diagrams. Each journey is also labelled with what is **built** and what is **live in production today**. The two differ a lot at the moment, because launch mode is on, the Edge Functions are not deployed and this branch has not been deployed.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

**Contents**
1. [Production status of each flow](#production-status-of-each-flow)
2. [Flow 1: Email OTP sign-in and profile and permission load](#flow-1-email-otp-sign-in-and-profile-and-permission-load)
3. [Flow 2: Ticket booking and payment](#flow-2-ticket-booking-and-payment)
4. [Flow 3: Temporary launch-mode booking via Google Form](#flow-3-temporary-launch-mode-booking-via-google-form)
5. [Flow 4: QR check-in at the door](#flow-4-qr-check-in-at-the-door)
6. [Flow 5: Waitlist join, offer and accept](#flow-5-waitlist-join-offer-and-accept)
7. [Flow 6: Artist or partner application, review and approval](#flow-6-artist-or-partner-application-review-and-approval)
8. [Flow 7: Artist profile, media upload, curator review and public profile](#flow-7-artist-profile-media-upload-curator-review-and-public-profile)
9. [Flow 8: Partner profile and public partner page](#flow-8-partner-profile-and-public-partner-page)
10. [Flow 9: Admin search, person overview and team notes](#flow-9-admin-search-person-overview-and-team-notes)
11. [Flow 10: Contact enquiry, admin inbox and realtime messages](#flow-10-contact-enquiry-admin-inbox-and-realtime-messages)

Related: [Frontend architecture](03-frontend-architecture.md) · [API documentation](06-api-documentation.md) · [Database architecture](05-database-architecture.md)

---

## Production status of each flow

The baseline facts on 2026-12-10:

- **Launch mode.** `LAUNCH_MODE` is **ON** by default (`src/config/launch.js`). 25 routes render "Coming soon", and `RequireAuthToApply` replaces the application and contact forms with a "coming soon" panel.
- **Edge Functions.** **None of the 7 is deployed** (404 on 2026-11-11), and the Razorpay, Resend and `CRON_SECRET` secrets are unset.
- **Migrations.** **0046–0049 were applied to production on 2026-12-10** (user report). Production was at 0045 before that.
- **Frontend.** This branch, which carries the UI for 0046–0049, is **not deployed**. Vercel production last deployed `e491d04` successfully; the `cbd1151` deploy failed. Whether the public domain currently serves the old prototype is unverified.

| # | Flow | Built | Live in production today |
|---|---|---|---|
| 1 | OTP sign-in + permissions | Implemented | Console sign-in is not held by launch mode. Public `/join/login` and `/artist/login` are held. |
| 2 | Online booking + Razorpay + emails | Implemented | **Not live**: `/sessions/:id` is held, the functions are not deployed and the secrets are unset |
| 3 | Google Form registration | Implemented (temporary) | **Live behaviour of launch builds.** It needs `VITE_TEMP_SESSION_FORM_URL`, otherwise the page shows "Registration opens soon". |
| 4 | QR check-in | Implemented | `/check-in` is not held. Without online bookings, the only tickets are complimentary bookings created in the console. |
| 5 | Waitlist | Implemented | **Not live**: `/sessions/waitlist` and the booking page are held |
| 6 | Applications and approval | Implemented | Public forms are held. Console review works, but approval emails fail until `send-approval-email` is deployed. |
| 7 | Artist media to public profile | Implemented (0046) | DB applied. The artist portal is held, and the frontend for 0046 is not deployed. |
| 8 | Partner profile and public page | Implemented (0047) | DB applied. Partner dashboards are held, and the frontend is not deployed. |
| 9 | ⌘K search, person overview, notes | Implemented (0048/0049) | DB applied. The console is not held, but the frontend on this branch is not deployed. |
| 10 | Contact enquiry to inbox | Implemented | The contact form is held. The console enquiry inbox and messaging work. |

---

## Flow 1: Email OTP sign-in and profile and permission load

**Status:** Implemented. The console path is live in launch mode; the public paths are held.

| Point | Detail |
|---|---|
| 1. User action | The user enters an email and then a 6-digit code. Entry points are `/join/login`, the global `UserLoginModal` (dock "LOGIN"), `/artist/login`, and the `AdminGate` panel on `/admin-portal`, `/check-in` and `/admin/preview/*`. |
| 2. Frontend component | `src/components/auth/EmailOtpAuth.jsx`; `UserAuthProvider` (`src/context/UserAuthContext.jsx`); `AdminSessionProvider` (`src/admin/AdminSession.jsx`); `AdminGate` (`src/admin/AdminGate.jsx`) |
| 3. API / service | `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser } })` → `supabase.auth.verifyOtp({ type: 'email' })` → `from('profiles').select().eq('id', uid)` → `rpc('my_permissions')` + `rpc('get_runtime_settings')` → `rpc('log_auth_event', 'auth.login')` |
| 4. Auth checks | Console sign-in uses `shouldCreateUser: false`, so it cannot create accounts. `my_permissions()` resolves through `current_role_name()`, which is null for inactive profiles. `AdminGate` needs `dashboard.view`, and each route's `Guard` checks its own permission. |
| 5. Business logic | `handle_new_user` (an `auth.users` trigger) creates the `profiles` row on first sign-up. The role is re-read every 60 s and on `visibilitychange`, so a deactivated user loses the UI promptly. Sign-in is logged once per browser session (sessionStorage `tangy_admin_login_logged:<uid>`). |
| 6. DB operations | `auth.users` (Supabase), `profiles` SELECT, `role_permissions` (via `my_permissions`), `system_settings` (via `get_runtime_settings`), `audit_logs` INSERT |
| 7. External services | The Supabase Auth mailer sends the OTP email. It is configured in Supabase, not through Resend. |
| 8. Response | The session (access and refresh JWT) is stored in localStorage. `user` holds `role` and `is_active`; `perms` is a `Set`; the sidebar is generated from `perms`. `?next=` returns the user to where they started, and `safeNext` blocks open redirects. |
| 9. Failure scenarios | A wrong or expired code gives a Supabase error shown inline. A console email with no account is refused because `shouldCreateUser` is false. With no profile row, `profileError` is set. Without `dashboard.view` the user sees the "No access" card with a link to their own portal; an inactive account sees "Account deactivated". With Supabase not configured, `supabase` is null and the UI shows an unavailable state. The idle timeout signs the user out and records why in sessionStorage. There is no MFA, and a password fallback exists in the console (audit M-02). |

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant OTP as EmailOtpAuth
  participant UA as UserAuthProvider
  participant AUTH as Supabase Auth
  participant PR as PostgREST
  participant AS as AdminSessionProvider
  participant AG as AdminGate
  U->>OTP: enter email
  OTP->>AUTH: signInWithOtp email, shouldCreateUser
  AUTH-->>U: email with 6 digit code
  U->>OTP: enter code
  OTP->>AUTH: verifyOtp email, token
  alt code invalid or expired
    AUTH-->>OTP: error
    OTP-->>U: inline error, try again
  else code valid
    AUTH-->>UA: onAuthStateChange SIGNED_IN with JWT
    UA->>PR: select profiles where id = auth.uid
    PR-->>UA: role, is_active, full_name
    opt staff surface such as admin-portal or check-in
      AS->>PR: rpc my_permissions
      AS->>PR: rpc get_runtime_settings
      PR-->>AS: permission list and settings
      AS-->>AG: perms Set
      alt has dashboard.view and active
        AG->>PR: rpc log_auth_event auth.login
        AG-->>U: AdminShell with nav built from perms
      else no permission or inactive
        AG-->>U: No access or Account deactivated card
      end
    end
    UA-->>U: redirect to next or dashboard
  end
  Note over UA,PR: role and is_active re-read every 60 s and on tab focus
```

---

## Flow 2: Ticket booking and payment

**Status:** Implemented. **Not live**: the route is held by launch mode, none of the 7 Edge Functions is deployed, and the Razorpay and Resend secrets are unset.

| Point | Detail |
|---|---|
| 1. User action | On `/sessions/:sessionId` the user picks a ticket tier and quantity, fills in attendee names and booking questions, and presses Pay. Razorpay Checkout opens and the user pays. |
| 2. Frontend component | `src/pages/BookingPage.jsx` (`handlePay`, the Razorpay `handler`), `components/booking/CheckoutSteps.jsx`, `src/hooks/useSessionDetail.js` |
| 3. API / service | `rpc('booking_quote')` and `rpc('event_availability')` for display. Then `src/lib/bookingService.js`: `functions.invoke('razorpay-create-order')` → Razorpay `checkout.js` → `functions.invoke('razorpay-verify-payment')` → `functions.invoke('send-ticket-email')` (best effort). |
| 4. Auth checks | `create-order` and `verify-payment` call `auth.getUser()` on the caller's JWT (401 otherwise). `verify-payment` also checks that the booking belongs to the user (403) and that the order matches (400). Both compare HMACs in constant time. `create_pending_booking`, `settle_payment` and `confirm_booking_and_issue_tickets` are executable by **service_role only**. |
| 5. Business logic | **Price** comes only from `booking_quote` (`event_ticket_types.price × qty + bookings.tax_percent`); the client never sends an amount. **Hold:** an advisory lock per account (`hashtext('tangy.booking_hold')`, user), then `expire_stale_bookings()`, then the event row `FOR UPDATE`, then the closed-event cutoff (`event_booking_closed`, Asia/Kolkata local date, 0038), then `HOLD_IN_PROGRESS` if a payment is already under way, then per-type capacity, the rate limit (`bookings.hold_rate_limit`), and finally the earlier hold is superseded (`expired`). **Capacity:** pending + confirmed + held waitlist seats + qty ≤ capacity. **Settlement:** lock the event, then the booking; `already_confirmed` is a no-op; mismatches go to `needs_review`; late payments are accepted if seats are free. |
| 6. DB operations | `bookings` INSERT (pending) and UPDATE (`razorpay_order_id`, then confirmed and `payment_status='captured'`, `razorpay_signature_verified`); `tickets` INSERT (one per seat, `token` = 20 random bytes); `audit_logs`; `email_outbox` INSERT (`dedupe_key = 'ticket.confirmed:<booking_id>'`); `event_availability_signal` bump (Realtime); `payment_webhook_events` on the webhook path |
| 7. External services | Razorpay Orders API (`POST /v1/orders`, Basic auth); Razorpay Checkout.js in the browser; Razorpay webhooks; Resend (`POST /emails` with a QR PNG attachment) |
| 8. Response | `create-order` returns `{ order_id, amount, currency, key_id, booking_id, resumed? }`. `verify-payment` returns `{ success, booking, tickets }`. The UI shows the tickets and QR codes (`src/lib/qr.js`, `TANGY:BOOKING:<group_token>` / `TANGY:TICKET:<token>`), and the email follows. |
| 9. Failure scenarios | See the table after the diagrams. It includes **H-01, the known double charge**. |

### 2a. Quote, hold, order, checkout and verify

```mermaid
sequenceDiagram
  autonumber
  actor U as Patron
  participant BP as BookingPage
  participant BS as bookingService
  participant CO as razorpay-create-order
  participant DB as Postgres RPCs
  participant RZ as Razorpay
  participant VP as razorpay-verify-payment
  participant OB as email_outbox
  U->>BP: choose tier and quantity
  BP->>DB: rpc booking_quote and event_availability
  DB-->>BP: price incl. tax, seats left
  U->>BP: Pay
  BP->>BP: payload fingerprint equals last order?
  alt same payload as last attempt
    BP->>RZ: reopen checkout with cached order
  else new or changed payload
    BP->>BS: createOrder payload without amount
    BS->>CO: functions.invoke with user JWT
    CO->>CO: auth.getUser and validate body
    CO->>DB: create_pending_booking p_user_id from JWT
    Note over DB: advisory lock per account, event FOR UPDATE, capacity, booking_quote, one hold per account
    alt sold out, closed, rate limited or hold in progress
      DB-->>CO: raise SOLD_OUT or EVENT_CLOSED or RATE_LIMITED or HOLD_IN_PROGRESS
      CO-->>BP: 409 or 429 with safe message
    else hold created or identical hold reused
      DB-->>CO: pending booking with amount
      alt identical hold already has an order
        CO-->>BS: same order_id, resumed true
        BS-->>BP: order
      else hold needs an order
        CO->>RZ: POST v1/orders amount in paise
        alt Razorpay error or keys missing
          CO->>DB: release hold to failed
          CO-->>BP: 502 or 503
        else order created
          RZ-->>CO: order id
          CO->>DB: attach order id where still pending and order id null
          CO-->>BS: order_id, amount, key_id, booking_id
          BS-->>BP: order
        end
      end
    end
  end
  BP->>RZ: load checkout.js and open modal
  U->>RZ: pay
  RZ-->>BP: handler payment_id, order_id, signature
  BP->>VP: verifyPayment
  VP->>VP: owner check, HMAC of order pipe payment with key secret
  VP->>DB: settle_payment source verify
  DB->>DB: lock event then booking, confirm, confirm_booking_and_issue_tickets
  alt needs_review
    DB-->>VP: needs_review, finance notified
    VP-->>BP: 409 review true
  else confirmed or already_confirmed
    DB-->>VP: confirmed with tickets
    VP->>OB: enqueueTicketEmail, dedupe key ticket.confirmed
    VP-->>BP: success, booking, tickets
    BP->>BS: sendTicketEmail best effort
  end
  BP-->>U: tickets and QR codes
```

### 2b. Webhook path and email drain

The webhook is the safety net. If the browser closes after paying, `payment.captured` or `order.paid` still confirms the booking. Both paths go through `settle_payment`, so the second one to arrive gets `already_confirmed`.

```mermaid
sequenceDiagram
  autonumber
  participant RZ as Razorpay
  participant WH as razorpay-webhook
  participant DB as Postgres
  participant OB as email_outbox
  participant CR as HTTP scheduler
  participant SN as send-notification-emails
  participant RS as Resend
  RZ->>WH: POST payment.captured with X-Razorpay-Signature
  WH->>WH: HMAC SHA256 of raw body, timing safe
  alt bad signature
    WH-->>RZ: 400
  else secret missing
    WH-->>RZ: 503
  else valid
    WH->>DB: insert payment_webhook_events event_id
    alt duplicate and processed
      WH-->>RZ: 200 duplicate
    else new or unprocessed
      WH->>DB: settle_payment source webhook with amount_paise
      alt confirmed or already_confirmed
        WH->>OB: enqueueTicketEmail, no-op if key exists
        WH->>DB: mark event processed
        WH-->>RZ: 200
      else needs_review
        WH->>DB: mark processed, finance alerted
        WH-->>RZ: 200
      else transient error
        WH->>DB: record_webhook_failure
        WH-->>RZ: 500 so Razorpay retries
      end
    end
  end
  CR->>SN: POST every 1 to 2 min with x-cron-secret
  SN->>DB: claim_email_batch 25, FOR UPDATE SKIP LOCKED
  SN->>DB: load booking, tickets, owner email
  SN->>RS: POST emails with QR PNG
  RS-->>SN: ok or error
  SN->>DB: complete_email sent, requeue, or failed at 5 attempts
```

### 2c. Failure scenarios

| Scenario | What happens | Where |
|---|---|---|
| Card fails in the modal | `payment.failed` event in the browser shows a message. The webhook sets `payment_status='failed'` but **keeps the hold**, so the user can retry the same order. The hold expires after `bookings.pending_timeout_minutes` via `expire_stale_bookings` in `run_platform_jobs` (pg_cron every 5 minutes). | `BookingPage.jsx`, `razorpay-webhook`, 0037 |
| User closes the modal | `ondismiss` → status `dismissed`. Pressing Pay again with the same payload reuses the order. | `BookingPage.jsx` |
| Browser dies after paying | The webhook confirms the booking and the email is queued | 2b |
| Verify and webhook race | Both call `settle_payment`, which locks the event and then the booking. The second gets `already_confirmed`. The email dedupe key prevents a second email. | `0027_waitlist.sql` |
| Paid after the hold expired | If seats are still free, the payment is accepted as late (`payment.late_accepted` audit). Otherwise it goes to `needs_review`, holders of `payments.view` are notified, and verify returns 409 "these seats are no longer available". The refund is made in the Razorpay dashboard and recorded with `admin_record_refund`. | `settle_payment` |
| Amount mismatch (webhook only) | `needs_review` | `settle_payment` |
| **H-01: double charge after a superseded checkout** | The user starts checkout A (order A), then changes the details and starts checkout B. `create_pending_booking` sets hold A to `expired` (`0037_one_pending_hold_per_account.sql`, the `update bookings set status = 'expired'` in the supersede branch), but **order A stays payable at Razorpay**. If the user pays both (two tabs or a stale modal), `settle_payment` treats A as a late payment (`0027_waitlist.sql`, the `elsif v_booking.status in ('expired','failed') then v_late := true` branch). If seats are free it **confirms A as well**. It never checks for another pending or confirmed booking by the same user for the same event. The result is two confirmed bookings, two sets of tickets, double-counted seats, and a manual refund. Also recorded in `PRODUCTION_STATUS.md` as a known payment edge case. **Open (HIGH).** The audit recommends routing to `needs_review` when the user already has a live booking for the event, or cancelling the superseded Razorpay order. | `0037`, `0027`, both payment functions |
| Webhook payload shape differs from the assumptions | The code itself says this is unverified (`razorpay-webhook/index.ts:25-33`, audit M-05) | |
| Email provider not configured | `send-notification-emails` returns `{ configured: false }`. The outbox stays queued, and the booking is unaffected. | `_shared/email.ts` |

---

## Flow 3: Temporary launch-mode booking via Google Form

**Status:** Implemented as a temporary measure. **This is what production builds do today** (`LAUNCH_MODE` on).

| Point | Detail |
|---|---|
| 1. User action | The visitor opens `/sessions` (or a home "Sessions" link) and clicks the registration button |
| 2. Frontend component | `src/pages/SessionsPage.jsx` renders `src/components/launch/TemporarySession.jsx` in launch mode. `held()` in `src/App.jsx` turns `/sessions/:id` and `/sessions/waitlist` into `ComingSoonPage`. `useEvents` returns no events in launch mode. |
| 3. API / service | **None.** The page makes no Supabase call. The card content comes from the `TEMPORARY_SESSION` constant (`src/config/launch.js`); fields left null are not shown, so the page never guesses a date, venue or price. |
| 4. Auth checks | None. No account is needed. |
| 5. Business logic | `toGoogleFormUrl(VITE_TEMP_SESSION_FORM_URL)` accepts only `https://docs.google.com/forms/...` or `https://forms.gle/<id>` (no credentials and no port). The URL comes from the build environment, not the visitor, so it is not an open redirect. Held routes get `noindex` and are left out of the sitemap (`src/config/seoRoutes.js`). |
| 6. DB operations | None. Registrations live in the Google Form's response sheet, outside Tangy's database. |
| 7. External services | Google Forms (opened in a new tab with `target="_blank"`) |
| 8. Response | The Google Form opens. Confirmation, if any, comes from Google. |
| 9. Failure scenarios | URL missing or not a Google Forms link → the button becomes "Registration opens soon". There is no capacity control, no payment, no tickets or QR codes, and no de-duplication. Check-in for these attendees cannot use `check_in_ticket`; staff would need complimentary bookings or a manual list. Registrations are not in Supabase, so reports and the person overview do not include them. |

```mermaid
sequenceDiagram
  autonumber
  actor V as Visitor
  participant SP as SessionsPage
  participant TS as TemporarySession
  participant CFG as config/launch.js
  participant GF as Google Forms
  V->>SP: open /sessions
  SP->>CFG: LAUNCH_MODE
  CFG-->>SP: true, VITE_TEMPORARY_LAUNCH not false
  SP->>TS: render temporary session card
  TS->>CFG: TEMPORARY_SESSION and TEMP_SESSION_FORM_URL
  alt valid Google Forms URL
    TS-->>V: card with Register button
    V->>GF: open form in new tab
    GF-->>V: form submitted, confirmation from Google
  else missing or invalid URL
    TS-->>V: Registration opens soon
  end
  opt visitor tries /sessions/:id
    V->>SP: open /sessions/abc
    SP-->>V: ComingSoonPage Booking opens soon
  end
  Note over V,GF: no Supabase call, no capacity check, no ticket
```

---

## Flow 4: QR check-in at the door

**Status:** Implemented. `/check-in` is not held by launch mode.

| Point | Detail |
|---|---|
| 1. User action | A staff member or volunteer opens `/check-in`, picks the event, and scans an attendee's QR code (or types the code for a manual check-in). For a group QR code they tick which attendees arrived and confirm. |
| 2. Frontend component | `src/admin/TangyWorldCheckInPage.jsx` wrapped in `StaffAuthGate` (`src/admin/StaffAuthGate.jsx` → `AdminSessionProvider` + `AdminGate` with `checkin.perform`). The camera uses a lazy `import('html5-qrcode')` with `facingMode: environment`. |
| 3. API / service | `src/lib/checkinService.js`: `rpc('my_checkin_events')`, `from('attendee_tickets')` (list), `rpc('check_in_ticket', { p_token, p_event_id, p_method, p_notes, p_attendee_ids, p_preview })`, `rpc('event_checkin_stats')`, `rpc('booking_checkin_history')` |
| 4. Auth checks | The gate needs `checkin.perform`, which `my_permissions()` also returns during an active temporary grant. Inside the RPC: `checkin.perform` or `has_active_access(event,'checkin')`, plus `can_checkin_event(event)` (assigned staff, admin or a grant). An expired grant returns `access_expired` and is audited. Manual check-in can be disabled with `checkin.allow_manual`. |
| 5. Business logic | The scanned text is parsed by prefix: `TANGY:TICKET:<token>` is a single ticket and `TANGY:BOOKING:<group_token>` is a party. **Single:** the ticket is locked `FOR UPDATE` and checked for wrong event, cancelled, unconfirmed booking or already checked in (the response says who and when). **Group:** first `preview: true` returns the attendee list without writing; then the selected `attendee_ids` must be distinct, belong to the booking and still be `valid`, and they are locked `FOR UPDATE`. One `checkins` row is written per ticket with a shared `batch_id`. |
| 6. DB operations | `tickets` and `bookings` SELECT `FOR UPDATE`; `checkins` INSERT (`checkins.ticket_id` is unique, so double check-in is impossible); `tickets.status` → `checked_in`; `audit_write('checkin.scan' or 'checkin.manual')` |
| 7. External services | None. The camera stays in the browser. |
| 8. Response | `{ result: valid, ready, already_checked_in, attendee_already_checked_in, wrong_event, not_assigned, access_expired, … }` with attendee name, ticket number, tier and party counters. The UI shows a coloured result card and updates the stats. |
| 9. Failure scenarios | Camera denied or unavailable → a manual-entry message. A wrong event's QR code → "This ticket is for X. Nobody was checked in." Already checked in → the previous time and staff member are shown. A grant expiring mid-shift → `access_expired`. Concurrent scans of the same code → row locks and the unique constraint let exactly one through. Offline → the RPC fails; there is no offline queue. |

```mermaid
sequenceDiagram
  autonumber
  actor S as Staff or volunteer
  participant GATE as StaffAuthGate
  participant PAGE as TangyWorldCheckInPage
  participant CAM as html5-qrcode
  participant CS as checkinService
  participant DB as check_in_ticket RPC
  S->>GATE: open /check-in
  GATE->>GATE: session and can checkin.perform
  alt not permitted
    GATE-->>S: sign in or No access
  else permitted
    GATE->>PAGE: render
    PAGE->>CS: getEvents
    CS->>DB: rpc my_checkin_events
    DB-->>PAGE: assigned or granted events
    S->>PAGE: pick event and start camera
    PAGE->>CAM: lazy import, facingMode environment
    CAM-->>PAGE: decoded text
    alt TANGY:TICKET token
      PAGE->>CS: checkInByToken qr
      CS->>DB: check_in_ticket token, event, qr
      DB->>DB: authorise, ticket FOR UPDATE, insert checkins, audit
      DB-->>PAGE: valid or already_checked_in or wrong_event
    else TANGY:BOOKING group token
      PAGE->>CS: checkInByToken preview true
      CS->>DB: check_in_ticket preview
      DB-->>PAGE: ready, party list and remaining
      S->>PAGE: select arriving attendees
      PAGE->>CS: checkInByToken attendeeIds
      CS->>DB: check_in_ticket attendee_ids
      DB->>DB: lock booking and tickets, one checkins row each, shared batch_id
      DB-->>PAGE: valid with checked_in of party_size
    end
    PAGE->>CS: event_checkin_stats
    PAGE-->>S: result card and updated counts
  end
```

---

## Flow 5: Waitlist join, offer and accept

**Status:** Implemented (0027, updated 0044). **Not live**: the waitlist and booking routes are held, and accepting an offer needs the payment functions.

| Point | Detail |
|---|---|
| 1. User action | On a sold-out session the patron joins the waitlist with a quantity. Later they receive an offer notification or email, return to the session page within the hold window, and complete the checkout. |
| 2. Frontend component | `src/components/booking/WaitlistPanel.jsx`, `WaitlistDirectory.jsx`, `src/pages/subsections/WaitlistPage.jsx`, `BookingPage.jsx` (`WaitlistOfferBanner`; `maxAvailable = offer.quantity + remaining`), `pages/dashboards/PatronDashboard.jsx` |
| 3. API / service | `rpc('join_waitlist', { p_event_id, p_quantity })`, `rpc('leave_waitlist')`, `rpc('my_waitlist')`, then Flow 2 (`razorpay-create-order` → `create_pending_booking`) |
| 4. Auth checks | `join_waitlist`, `leave_waitlist` and `my_waitlist` require an authenticated, active profile. `create-order` allows a `sold-out` event only if the user has a live offer. Admin tools (`admin_offer_waitlist`, `admin_remove_waitlist_entry`) need `bookings.manage`. |
| 5. Business logic | **Join:** the event is locked `FOR UPDATE`; closed, draft or cancelled events are refused; `SEATS_AVAILABLE` is raised if seats fit and nobody is waiting; the entry is `waiting` with a strict `queue_no`. **Offer engine** (`offer_waitlist_seats`): it runs when a booking leaves pending or confirmed (`bookings_release_to_waitlist` trigger), when capacity increases, when someone leaves while holding an offer, on the admin action, and in the `expire_waitlist_offers` job. It computes free = capacity − (pending + confirmed) − held offers, then walks the queue in `queue_no` order (`strict_order` stops at the first party that does not fit; `first_fit` skips it). The entry becomes `offered` with `offer_expires_at = now + waitlist.offer_hold_minutes` (default 120). **Accept:** `create_pending_booking` locks the user's live offer; the offer's seats are reserved, so the user can buy up to the offer quantity plus any free seats. The entry becomes `converted` and `bookings.waitlist_entry_id` is set. |
| 6. DB operations | `waitlist` INSERT/UPDATE; `notifications` + `email_outbox` via `notify()`; `audit_logs`; `event_availability_signal` bump; `bookings` INSERT on accept |
| 7. External services | Resend for the offer email (through the outbox, once deployed). Razorpay on accept. |
| 8. Response | Join returns the position. The session page shows "We're holding N seats for you until HH:MM" and the checkout. |
| 9. Failure scenarios | Already waiting → `waitlist_one_active_per_user` violation. Seats are actually free → `SEATS_AVAILABLE`, so the user should book directly. The offer lapses → `expire_waitlist_offers` (SKIP LOCKED) marks it expired and offers the next party. The user leaves while holding an offer → the seats are re-offered. Event closed (Asia/Kolkata date, 0044) → refused. Payment failure → as in Flow 2. |

```mermaid
sequenceDiagram
  autonumber
  actor P as Patron
  participant WP as WaitlistPanel
  participant DB as Postgres
  participant ENG as offer_waitlist_seats
  participant N as notify and email_outbox
  participant BP as BookingPage
  participant CO as razorpay-create-order
  P->>WP: Join waitlist, quantity 2
  WP->>DB: rpc join_waitlist
  DB->>DB: event FOR UPDATE, sold out or queue exists?
  alt seats free and nobody waiting
    DB-->>WP: SEATS_AVAILABLE
    WP-->>P: book directly
  else join allowed
    DB->>DB: insert waitlist waiting with queue_no
    DB->>N: position notification
    DB-->>WP: position
  end
  Note over DB: later, another booking is cancelled or expires
  DB->>ENG: trigger bookings_release_to_waitlist
  ENG->>ENG: event FOR UPDATE, free seats, walk queue by queue_no
  ENG->>DB: entry offered, offer_expires_at now plus hold minutes
  ENG->>N: offer notification and email
  N-->>P: you have seats held until time
  P->>BP: open session page
  BP->>DB: rpc my_waitlist
  DB-->>BP: live offer
  BP-->>P: offer banner, checkout enabled despite sold out
  P->>BP: Pay
  BP->>CO: create order
  CO->>DB: create_pending_booking locks the offer
  DB->>DB: insert booking, waitlist converted, waitlist_entry_id set
  Note over BP,CO: continues as Flow 2
  opt offer not used in time
    DB->>ENG: expire_waitlist_offers job, SKIP LOCKED
    ENG->>DB: entry expired, offer next party
  end
```

---

## Flow 6: Artist or partner application, review and approval

**Status:** Implemented. The public forms are held in launch mode. The console review is live. **Approval emails fail until `send-approval-email` is deployed and Resend is configured**; the admin then sees "Approved, but the email failed".

| Point | Detail |
|---|---|
| 1. User action | **Applicant:** signs in and submits a vendor, sponsor or venue-host application (`/apply/*`), a crew or volunteer application (`/crew/apply`, `/volunteer/apply`), or the multi-step artist application (`/artist/apply`). **Reviewer:** opens `/admin-portal/applications` (or `artists/applications`) and approves or rejects one application in the drawer, or selects several pending rows and uses bulk Approve or Reject. |
| 2. Frontend component | Applicant: `pages/{Vendor,Sponsor,VenueHost}ApplyPage.jsx`, `components/crew/CrewApplicationForm.jsx`, `pages/subsections/VolunteerApplyPage.jsx`, `artist/portal/pages/ApplyPage.jsx`, all behind `RequireAuthToApply`. Reviewer: `src/admin/pages/ApplicationsPage.jsx` (drawer `approve`/`reject`, `runBulk`), `ArtistApplicationsPage.jsx`. |
| 3. API / service | Applicant: `from('collaborations' or 'crew_applications').insert(...)`; artist: `artist_applications` draft + `rpc('submit_artist_application')`. Reviewer: `from('applications_overview')` (list), `adminApi.approveApplication(source_table, id, notes)` → `rpc('approve_collaboration' or 'approve_crew_application' or 'approve_artist_application', { p_id, p_notes })`, `adminApi.rejectApplication` → `reject_*` (`p_reason`), `rpc('review_artist_application')` for the 0033 artist flow, then `notificationService.sendApprovalEmail` → `functions.invoke('send-approval-email')`. |
| 4. Auth checks | The insert policy requires `user_id = auth.uid()`. The `approve_*` and `reject_*` RPCs are guarded by `applications.review`. The UI checks `can(P.APPLICATIONS_REVIEW)` and only pending rows are selectable. `send-approval-email` requires an active `admin` or `super_admin` role. `prevent_role_self_escalation` allows `user` → partner roles only for a caller with `applications.review`. |
| 5. Business logic | Insert triggers force `pending`, block duplicates (advisory lock per user), send a receipt to the applicant (`notify_on_enquiry_received`) and alert reviewers (`notify_permission_holders('applications.review', 'enquiry.new')`). **Approve:** lock the row `FOR UPDATE`, allow only `pending → approved`, and stamp reviewer, time and notes. If `user_id` is set, upsert the role profile (`vendor_profiles`, `sponsor_profiles`, `venue_profiles`, `crew_profiles` or `volunteer_profiles`, ON CONFLICT DO NOTHING) and run `update profiles set role = … where role = 'user'`, which never downgrades a console role. A volunteer with an `event_id` gets a confirmed `event_assignments` row. An `application_notifications` approval row is inserted, plus notify and audit. **Bulk:** the browser loops over the selection, making one RPC call per row. Failures stay selected for a retry, and the email follows each successful approval when the `notifications.send_approval_emails` setting is on. |
| 6. DB operations | `collaborations`, `crew_applications`, `artists` or `artist_applications` UPDATE; `*_profiles` INSERT; `profiles.role` UPDATE; `event_assignments` INSERT; `application_notifications` INSERT/UPDATE; `notifications`, `email_outbox`, `audit_logs` |
| 7. External services | Resend, through `send-approval-email` |
| 8. Response | A toast such as "N applications approved". The applicant's next profile reload (within 60 s, or on focus) sees the new role, and `DashboardRedirect` sends them to their portal. |
| 9. Failure scenarios | Not pending (already decided) → the RPC raises an error; in bulk the row stays selected. Lacking `applications.review` → 42501 "You don't have permission". The email function is not deployed or the provider is missing → approval stands, the email row stays `pending` or `failed`, and there is a toast plus a manual "Resend" button. If the browser closes between the RPC and the invoke, the email is never sent until resent. There is no rejection email (the schema allows one, but no sender exists). |

```mermaid
sequenceDiagram
  autonumber
  actor A as Applicant
  participant F as Apply form
  participant DB as Postgres
  actor R as Reviewer
  participant AP as ApplicationsPage
  participant API as admin/api.js
  participant NS as notificationService
  participant SAE as send-approval-email
  participant RS as Resend
  A->>F: submit application
  F->>DB: insert collaborations, user_id = auth.uid
  DB->>DB: triggers force pending, block duplicates
  DB->>DB: notify applicant receipt and applications.review holders
  DB-->>F: ok
  R->>AP: select pending rows, Approve
  loop each selected application
    AP->>API: approveApplication source_table, id, notes
    API->>DB: rpc approve_collaboration p_id, p_notes
    DB->>DB: guard applications.review, row FOR UPDATE, pending to approved
    DB->>DB: upsert sponsor_profiles, role user to sponsor
    DB->>DB: insert application_notifications, notify, audit
    alt RPC error
      DB-->>AP: error, row stays selected
    else approved
      DB-->>AP: ok
      opt applicant has account and approval emails enabled
        AP->>NS: sendApprovalEmail
        NS->>SAE: invoke with admin JWT
        SAE->>SAE: getUser, activeRole admin or super_admin
        SAE->>RS: POST email
        alt sent
          SAE->>DB: application_notifications sent
        else failed or function missing
          SAE-->>AP: error, counted in email failures
        end
      end
    end
  end
  AP-->>R: toast with approved count and email failures
```

---

## Flow 7: Artist profile, media upload, curator review and public profile

**Status:** Implemented (media pipeline 0013/0020; public display 0046). **0046 applied to production on 2026-12-10.** The artist portal is held by launch mode, and the frontend for 0046 is not deployed.

| Point | Detail |
|---|---|
| 1. User action | **Artist:** edits their profile (bio, genres, links, avatar), uploads media, and ticks "Show on my public profile" on approved items. **Curator:** opens `/admin-portal/reviews` and approves or rejects media. **Visitor:** opens `/artists/:slug`. |
| 2. Frontend component | `src/artist/pages/ProfilePage.jsx`, `src/artist/pages/MediaPage.jsx` (`upload`, `toggleProfile`), `src/admin/pages/ReviewsPage.jsx`, `src/pages/content/ArtistPage.jsx` |
| 3. API / service | `artist/services/workspaceApi.js` (`addMedia`, `updateMedia`, `artists` update), `lib/storage.js` `uploadWithProgress('artist-media', '<artist_id>/…')`; the curator runs `from('artist_media').update({ status, review_note })`; public reads use `lib/contentService.js` → `from('public_artists')`, `from('public_artist_media')` and `storage.from('artist-media').createSignedUrls(paths, 3600)` |
| 4. Auth checks | Storage insert is allowed only into the artist's own `<artist_id>/` folder. `guard_artist_self_edit` restricts the artist to whitelisted profile columns. `guard_artist_media` stops an artist approving their own media while letting them change `show_on_profile`. Curators need `entities.manage`. The public signed URL is allowed only when `is_public_artist_media(name)` (SECURITY DEFINER, anon-executable): the media is approved, shown, and belongs to an approved artist. |
| 5. Business logic | Status pipeline: uploaded → under_review → approved or rejected (or archived). Approval is Tangy's booking review, not consent to publish. **Both** `status='approved'` and the artist's `show_on_profile` are required (0046). `profile_order` sets the order. `notify_on_media_review` tells the artist the result. |
| 6. DB operations | `storage.objects` INSERT; `artist_media` INSERT/UPDATE; `artists` UPDATE; `notifications`; SELECT on the `public_artist_media` view, which exposes no review note, reviewer, file size or event link |
| 7. External services | None. Signed URLs are served by Supabase Storage. |
| 8. Response | The public profile shows the approved, shown media through 1-hour signed URLs. The artist sees the status badges. |
| 9. Failure scenarios | Over the size limit (50 MB) or a wrong MIME type → rejected by the upload. The artist tries to set `status` → the trigger refuses. Media approved but not shown, or shown but not approved → not public. The artist becomes unapproved → `public_artists` and `public_artist_media` drop them and the signed-URL policy denies access. A signed URL expires after 1 hour, so it is regenerated on page load. |

```mermaid
sequenceDiagram
  autonumber
  actor AR as Artist
  participant MP as MediaPage
  participant ST as Storage artist-media
  participant DB as Postgres
  actor CU as Curator
  participant RV as ReviewsPage
  actor V as Visitor
  participant APG as ArtistPage
  AR->>MP: choose file
  MP->>ST: uploadWithProgress artist_id path with JWT
  ST->>ST: policy owner folder, 50 MB limit
  MP->>DB: insert artist_media status uploaded
  DB-->>MP: row
  CU->>RV: open reviews queue
  RV->>DB: select artist_media under review
  RV->>ST: signed URL for preview
  CU->>RV: Approve with note
  RV->>DB: update artist_media status approved
  DB->>DB: guard_artist_media requires entities.manage
  DB->>DB: notify_on_media_review to artist
  AR->>MP: tick Show on my public profile
  MP->>DB: update show_on_profile true
  DB->>DB: guard allows this column for the owner
  V->>APG: open /artists/slug
  APG->>DB: select public_artists and public_artist_media
  DB-->>APG: approved and shown media only
  APG->>ST: createSignedUrls paths, 3600
  ST->>DB: is_public_artist_media name
  DB-->>ST: true
  ST-->>APG: signed URLs
  APG-->>V: profile with media
```

---

## Flow 8: Partner profile and public partner page

**Status:** Implemented (0047). **Applied to production on 2026-12-10.** Partner dashboards are held by launch mode, and the frontend is not deployed. The `partner-avatars` bucket problem (no size or MIME limit) was found in the audit and **fixed in 0047 before the production apply**: 5 MB, jpeg/png/webp/gif/avif, no SVG.

| Point | Detail |
|---|---|
| 1. User action | An approved sponsor or venue host edits their public profile in their dashboard (tagline, description, city, website, Instagram, photo and cover), sets it public, and saves. A visitor browses `/partners` and opens `/partners/:kind/:slug`. |
| 2. Frontend component | `src/portal/PartnerProfileEditor.jsx` (in the Sponsor and Venue dashboards), `src/pages/content/PartnersPage.jsx`, `PartnerPage.jsx` |
| 3. API / service | `from(cfg.table).select('*').eq('id', userId)`; `storage.from('partner-avatars').upload('<uid>/…', file, { upsert, contentType })` + `getPublicUrl`; `from(cfg.table).update(payload).eq('id', userId).select()`; public reads use `contentService` → `from('public_partners')` |
| 4. Auth checks | `*_profiles` policies allow self read and update (`id = auth.uid()`); admins have full access. Storage insert, update and delete are limited to the user's own `<uid>/` folder. `guard_sponsor_tier` blocks the partner from changing `sponsorship_tier`. |
| 5. Business logic | `partner_assign_slug` gives each profile a unique slug from the business name. `public_partners` lists a partner only when `is_public`, the slug is set **and** an approved `collaborations` row exists. A pending or rejected partner therefore cannot publish a page. The view leaves out GSTIN, contact designation, tier, emails and phones. |
| 6. DB operations | `storage.objects` INSERT; `sponsor_profiles` or `venue_profiles` UPDATE; SELECT on the `public_partners` view |
| 7. External services | None |
| 8. Response | "Saved" in the editor. The public page shows the partner card. Images are served by public URL. |
| 9. Failure scenarios | An image over 5 MB or a non-image type → rejected by the bucket. An update that RLS filters returns 0 rows, so `.select()` is empty and the save is reported as failed. Not approved → the page is absent from `public_partners` (404-style empty state). A slug collision is resolved by the trigger. |

```mermaid
sequenceDiagram
  autonumber
  actor PT as Sponsor or venue host
  participant ED as PartnerProfileEditor
  participant ST as Storage partner-avatars
  participant DB as Postgres
  actor V as Visitor
  participant PP as PartnerPage
  PT->>ED: open profile tab
  ED->>DB: select sponsor_profiles where id = uid
  DB-->>ED: profile
  PT->>ED: add photo
  ED->>ST: upload uid path, contentType image
  alt over 5 MB or not an allowed image type
    ST-->>ED: rejected
  else accepted
    ST-->>ED: stored
    ED->>ST: getPublicUrl
    ED->>DB: update avatar_url
  end
  PT->>ED: set public, Save
  ED->>DB: update profile fields, is_public true, select
  DB->>DB: partner_assign_slug, guard_sponsor_tier
  DB-->>ED: updated row
  V->>PP: open /partners/sponsor/slug
  PP->>DB: select public_partners where kind and slug
  DB->>DB: view requires is_public, slug and approved collaboration
  alt listed
    DB-->>PP: public fields only
    PP-->>V: partner page
  else not approved or private
    DB-->>PP: no row
    PP-->>V: not found state
  end
```

---

## Flow 9: Admin search, person overview and team notes

**Status:** Implemented (0048 search groups, 0049 `person_notes`). **Both applied to production on 2026-12-10.** The console is not held, but the UI that uses them (commits `55bba9d`, `aa86d50`) is on this branch and not deployed.

| Point | Detail |
|---|---|
| 1. User action | A staff member presses ⌘K (or Ctrl+K) in the console and types at least 2 characters, then picks a person. On `/admin-portal/users/:id` they review the overview and add, pin, edit or delete a private team note. |
| 2. Frontend component | `src/admin/AdminShell.jsx` `CommandPalette` (keyboard listener, `useDebounced(q, 220)`, merges nav sections and `QUICK_ACTIONS`); `src/admin/pages/UsersPage.jsx` `UserDetailPage`; `src/admin/components/PersonOverview.jsx`; `src/admin/components/PersonNotes.jsx` |
| 3. API / service | `adminApi.search(q)` → `rpc('admin_search', { p_query, p_limit: 6 })`. The overview runs 8 parallel queries: `bookings`, `tickets`, `collaborations`, `crew_applications`, `artists`, `event_assignments`, `saved_artists`, and the role profile table. Notes use `from('person_notes')` select, insert, update and delete, plus `profiles` for author names. |
| 4. Auth checks | `admin_search` returns nothing unless the role is staff, admin or super_admin. Each result group has its own gate: events need `events.view_all` or an assignment; artists and partners need `entities.manage`; volunteers need `volunteers.manage`; **accounts by name, email, passport ID or phone need `users.manage` (0048)**. The route `users/:id` needs `users.manage`. Every overview query runs under the viewer's RLS; `saved_artists` is readable with `users.manage` (0048). `person_notes` RLS allows `users.manage` or `entities.manage`, refuses notes about yourself, lets authors edit their own notes and lets `users.manage` edit any. |
| 5. Business logic | The search escapes `%` and `_` and caps the limit at 20. Result links point to the right console page for the viewer's permissions (for example `/admin-portal/my-events/<id>` for assigned staff). The overview counts only confirmed bookings for spend and attendance. Any section that errors shows "Not available for your role" instead of failing the page. `person_notes_guard` forces `author_id = auth.uid()` and keeps author and subject immutable. Changes are audited by `audit_row_change('person_notes')`. |
| 6. DB operations | SELECTs across `events`, `artists`, `profiles`, `*_profiles`, `bookings`, `tickets`, `waitlist`, …; `person_notes` INSERT/UPDATE/DELETE; `audit_logs` INSERT |
| 7. External services | None |
| 8. Response | The palette lists DB results first, then sections and actions. Enter navigates. The overview shows engagement stats, applications, partnerships, the role profile, saved artists and pinned-first notes. |
| 9. Failure scenarios | Fewer than 2 characters, or a mock session → no RPC is made. An RPC error → results are cleared silently and nav items are still shown. A note longer than 4000 characters → check violation. A note about yourself → RLS refusal shown via `friendlyError`. Not author and not `users.manage` → the update affects 0 rows and is reported as refused. |

```mermaid
sequenceDiagram
  autonumber
  actor S as Staff member
  participant SH as AdminShell CommandPalette
  participant API as admin/api.js
  participant DB as Postgres
  participant UD as UserDetailPage
  participant PO as PersonOverview
  participant PN as PersonNotes
  S->>SH: Cmd K, type name
  SH->>SH: debounce 220 ms, at least 2 chars
  SH->>API: search q
  API->>DB: rpc admin_search p_query, p_limit 6
  DB->>DB: role is staff, admin or super_admin?
  DB->>DB: union of groups, each gated by has_permission
  DB-->>SH: kind, id, title, subtitle, link
  SH-->>S: results, then sections and quick actions
  S->>SH: Enter on a person
  SH->>UD: navigate /admin-portal/users/id
  UD->>PO: render with profile
  par overview queries under RLS
    PO->>DB: bookings and tickets for user
  and
    PO->>DB: collaborations, crew_applications, artists
  and
    PO->>DB: event_assignments, saved_artists, role profile
  end
  DB-->>PO: rows, or error for sections the viewer cannot read
  PO-->>S: stats, applications, saved artists or Not available for your role
  UD->>PN: load notes
  PN->>DB: select person_notes where subject_id, pinned first
  DB-->>PN: notes
  S->>PN: add note
  PN->>DB: insert person_notes subject_id, body
  DB->>DB: RLS users.manage or entities.manage, not self
  DB->>DB: person_notes_guard sets author, audit_row_change
  alt allowed
    DB-->>PN: ok, reload
  else refused
    DB-->>PN: 42501, shown via friendlyError
  end
```

---

## Flow 10: Contact enquiry, admin inbox and realtime messages

**Status:** Implemented. The public contact form is held by launch mode (`RequireAuthToApply` shows "Online messages open soon"). The console enquiry inbox and messaging work. The emails that go with this flow need `send-notification-emails` and Resend.

| Point | Detail |
|---|---|
| 1. User action | **Visitor:** signs in and sends the contact form (or the private-event enquiry form), or uses "Request an agent" in the Tangy Assistant. **Staff:** sees the notification, opens the enquiry inbox, marks it read or replied, and handles support conversations in Messages. |
| 2. Frontend component | `src/components/contact/ContactEnquiryForm.jsx`, `src/components/private/PrivateEnquiryForm.jsx`, `src/components/ai/AgentRequestForm.jsx`; console: `src/admin/sections/EnquiriesSection.jsx` (`ContactEnquiriesSection`, private enquiries), `src/admin/pages/MessagesPage.jsx`, `NotificationBell` (`src/portal/NotificationBell.jsx` + `useNotifications.js`) |
| 3. API / service | `from('contact_enquiries').insert({ user_id, name, email, subject, message, inquiry_type })`. Console list: `useAdminList('contact_enquiries')`; status changes go through `changeRows(from('contact_enquiries').update({ status }))`. Support chat: `chatService` → `rpc('get_or_create_support_conversation')`, `messages` insert, `rpc('assign_conversation')`, and `portalApi` (`admin_conversations`, `conversation_messages`, `send_message`, `mark_conversation_read`). Realtime: `notifications:<userId>`, `messages:<conversationId>`, `conversations:inbox`. |
| 4. Auth checks | Insert requires authentication with `user_id = auth.uid()` (0025 removed the anonymous insert). Admins manage enquiries through `is_admin()` policies. Messaging RPCs check participation or `messages.manage`. Realtime events are delivered only for rows the subscriber may read under RLS. |
| 5. Business logic | The `contact_enquiries_receipt` trigger (`notify_on_enquiry_received`, 0025) forces status `new`, sends the sender a receipt and alerts holders of `applications.review` (`enquiry.new`). `notify()` writes a `notifications` row (delivered by Realtime to the bell) and an `email_outbox` row (deduplicated per hour). `on_message_created` notifies conversation participants, with email deduplicated per thread per 15 minutes. |
| 6. DB operations | `contact_enquiries` / `private_enquiries` INSERT and UPDATE status; `notifications`, `email_outbox` INSERT; `conversations`, `messages`, `message_read_states` |
| 7. External services | Resend via the outbox drain (not deployed) |
| 8. Response | The visitor sees "DISPATCH TRANSMITTED". Staff see the bell badge update live and the enquiry in the inbox. Chat messages appear live on both sides. |
| 9. Failure scenarios | Not signed in → the form asks for OTP sign-in (held in launch mode). A duplicate submission inside the guard window → the trigger refuses with a mapped message. Supabase not configured → `FORMS_OFFLINE_MESSAGE`. A status update filtered by RLS → `changeRows` reports a refusal, not success. A Realtime `CHANNEL_ERROR` or `TIMED_OUT` → the channel is removed and the list relies on reload or polling. The enquiry list itself is not realtime, only the notification is. |

```mermaid
sequenceDiagram
  autonumber
  actor V as Visitor
  participant CF as ContactEnquiryForm
  participant DB as Postgres
  participant RT as Supabase Realtime
  participant NB as NotificationBell
  actor S as Staff
  participant EQ as EnquiriesSection
  participant MSG as MessagesPage
  V->>CF: fill form, Send
  CF->>CF: RequireAuthToApply, held in launch mode
  CF->>DB: insert contact_enquiries user_id = auth.uid
  DB->>DB: trigger forces status new, duplicate guard
  DB->>DB: notify sender receipt and applications.review holders
  DB->>DB: insert notifications and email_outbox
  DB-->>CF: ok
  CF-->>V: DISPATCH TRANSMITTED
  RT-->>NB: INSERT on notifications for staff user_id
  NB-->>S: badge count increases
  S->>EQ: open enquiries
  EQ->>DB: useAdminList contact_enquiries
  DB-->>EQ: rows
  S->>EQ: mark replied
  EQ->>DB: changeRows update status
  alt one row changed
    DB-->>EQ: ok
  else zero rows, refused by RLS
    DB-->>EQ: refusal shown
  end
  opt visitor requests a human agent from the assistant
    V->>DB: rpc get_or_create_support_conversation, insert messages
    RT-->>MSG: conversations inbox change
    S->>MSG: open conversation, send reply
    MSG->>DB: rpc send_message
    RT-->>V: INSERT on messages for conversation
  end
```
