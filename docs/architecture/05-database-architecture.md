# 05 — Database Architecture

The Tangy World database is a Supabase-hosted PostgreSQL schema built from 49 hand-applied migrations (`supabase/migrations/0001_schema.sql` … `0049_person_notes.sql`). It is the system's backend: **63 tables** (RLS enabled on all), **5 views**, **237 functions** (205 `SECURITY DEFINER`, every one with a fixed `search_path`), **125 triggers**, **198 RLS policies**, **7 storage buckets**, **2 pg_cron jobs** and **4 realtime-published tables**. Sensitive state transitions (holds, settlement, ticket issuance, check-in, waitlist, approvals, roles) happen only inside SECURITY DEFINER RPCs protected by permission checks, row locks and unique-index backstops. This document is the complete reference: every table, view, function group, trigger group, the RBAC matrix, storage, scheduling, the critical transaction flows and the migration process.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

**Contents**
1. [Status and method](#1-status-and-method)
2. [Counts](#2-counts)
3. [Database access architecture](#3-database-access-architecture)
4. [Enums](#4-enums)
5. [Tables (all 63)](#5-tables-all-63)
6. [Functions and RPCs](#6-functions-and-rpcs)
7. [Views](#7-views)
8. [RBAC model](#8-rbac-model)
9. [Triggers](#9-triggers)
10. [Storage buckets](#10-storage-buckets)
11. [pg_cron, queues and realtime](#11-pg_cron-queues-and-realtime)
12. [Critical transaction flows](#12-critical-transaction-flows)
13. [Entity-relationship diagrams](#13-entity-relationship-diagrams)
14. [Migration management](#14-migration-management)
15. [Database findings](#15-database-findings)

Related: [Backend](04-backend-architecture.md) · [Authentication and security](07-authentication-and-security.md)

---

## 1. Status and method

* **Production state:** the user reports (2026-12-10) that migrations **0046–0049 have now been applied** to the production Supabase project by hand using `supabase/preflight/*_preflight.sql` / `*_postcheck.sql`, so production is at **0049**. Before that, production was recorded at 0045 (0037–0045 applied by hand on 2026-10-06; `0004_seed_events.sql` never applied). The 12 preflight/postcheck/rollback files for 0046–0049 and the 0047 storage fix are **uncommitted** in the working tree at the time of writing.
* **Method:** the counts and inventories come from replaying 0001→0049 in order (objects tracked by signature/name through create, replace and drop; EXECUTE ACLs replayed including the dynamic loop in 0035 §7) and hand reading of function bodies. Citations use the migration number, e.g. `0017` = `0017_admin_system.sql`. When a function was redefined, the **latest** definition is authoritative.
* **ACL assumption:** hosted Supabase (and `supabase/tests/local/supabase_shim.sql` ~lines 104–108) grants `ALL` on tables and `EXECUTE` on functions in `public` to `anon`, `authenticated`, `service_role` by default privileges. Therefore RLS is the only table gate, and a function is callable by `anon` unless a migration revokes it from both `public` and `anon`.

---

## 2. Counts

| Object | Count | Notes |
|---|---|---|
| Tables (`public`) | **63** | 62 application tables + `_security_0035_function_acl` (ops). None dropped in 0001–0049. RLS enabled on all 63; 3 have RLS but no policies (`account_invitations`, `event_reminders_sent`, `_security_0035_function_acl`). |
| Views | **5** | `public_artists`, `public_artist_media`, `public_partners`, `attendee_tickets`, `applications_overview` |
| Functions | **237** | 205 SECURITY DEFINER / 32 SECURITY INVOKER; 64 trigger functions (2 orphaned); 253 signatures ever defined, 16 superseded overloads dropped; no overloads remain |
| Function EXECUTE reach | anon 113 (99 SD + 14 invoker) · authenticated-only 27 · service_role/owner-only 97 | Under the ACL assumption above |
| Triggers | **125** | 123 on `public` tables + 2 on `auth.users` |
| RLS policies | **198** | 165 on `public` tables + 33 on `storage.objects` |
| Named indexes | **92** | Plus implicit PK/unique indexes |
| Enums | **8** | |
| Storage buckets | **7** | 2 public (`artist-avatars`, `partner-avatars`) |
| pg_cron jobs | **2** | Conditional on the extension |
| Realtime tables | **4** | `conversations`, `messages`, `notifications`, `event_availability_signal` |
| Migrations | **49** | 0001–0049; 22 preflight/postcheck files; 33 rollback files (0017–0049) |
| SQL test suites | **34** files | `supabase/tests/*.test.sql` |

---

## 3. Database access architecture

```mermaid
flowchart TD
  subgraph Roles["Postgres roles via PostgREST"]
    ANON["anon - no session"]
    AUTHD["authenticated - user JWT"]
    SVC["service_role - Edge Functions only"]
  end

  subgraph Surface["Access surface"]
    PV["Public views: public_artists, public_artist_media, public_partners"]
    PT["Tables under RLS"]
    AV["attendee_tickets view - row filter and masking"]
    RPCA["Public RPCs: booking_quote, event_availability, invitation_preview"]
    RPCU["User and console RPCs - SECURITY DEFINER with has_permission or auth.uid checks"]
    RPCS["service_role-only RPCs: create_pending_booking, settle_payment, confirm_booking_and_issue_tickets, claim_email_batch, complete_email, run_platform_jobs"]
    STO["storage.objects under 33 policies"]
  end

  subgraph Data["Base tables"]
    BT[("63 tables, RLS on all")]
  end

  ANON --> PV
  ANON --> PT
  ANON --> RPCA
  AUTHD --> PV
  AUTHD --> PT
  AUTHD --> AV
  AUTHD --> RPCA
  AUTHD --> RPCU
  AUTHD --> STO
  SVC --> RPCS
  SVC -->|"bypasses RLS"| BT
  PV -->|"owner rights, fixed column list"| BT
  AV -->|"can_view_event_attendees"| BT
  PT -->|"RLS policies"| BT
  RPCU -->|"definer rights after checks"| BT
  RPCS --> BT
  RPCA --> BT
  CRON["pg_cron"] --> RPCS
```

Rules of thumb:
* Reads of the caller's own data and of published content → tables under RLS or public views.
* Any state transition with invariants → SECURITY DEFINER RPC (`bookings`, `tickets`, `checkins`, `waitlist` have **no** client write policies).
* Money and queue processing → `service_role`-only RPCs, reachable only from Edge Functions or pg_cron.

---

## 4. Enums

| Enum | Values | Created / extended |
|---|---|---|
| `user_role` | `user`, `artist`, `staff`, `admin`, `super_admin`, `vendor`, `sponsor`, `volunteer`, `crew`, `venue` | 0001; +4 in 0005; `venue` in 0010 |
| `application_status` | `pending`, `approved`, `rejected` | 0001 |
| `booking_status` | `pending`, `confirmed`, `cancelled`, `refunded`, `failed`, `expired` | 0001; `failed` 0016; `expired` 0019 |
| `collaboration_type` | `vendor`, `sponsor`, `venue_host` | 0001 |
| `enquiry_type` | `private_gathering`, `corporate_event`, `wedding`, `heritage_experience`, `general` | 0001 |
| `conversation_status` | `open`, `pending`, `resolved`, `closed` | 0008 |
| `assignment_status` | `pending`, `accepted`, `declined`, `cancelled`, `expired`, `draft`, `confirmed`, `completed` | 0008; `expired` 0019; `draft`/`confirmed`/`completed` 0032 |
| `event_assignment_status` | `assigned`, `confirmed`, `declined`, `completed` | 0011 |

Many status fields are `text` + CHECK instead of enums (easier to extend without the "enum values cannot be dropped" rollback problem — see 0019's no-op rollback):

| Column | Values |
|---|---|
| `events.status` | draft / on-sale / sold-out / past / cancelled |
| `bookings.payment_status` | created / authorized / captured / failed / refunded / partially_refunded / not_required / needs_review |
| `bookings.source` | online / complimentary |
| `tickets.status` | valid / checked_in / cancelled |
| `waitlist.status` | waiting / offered / converted / expired / cancelled / skipped |
| `artist_applications.status` | draft / submitted / under_review / needs_information / approved / rejected / withdrawn |
| `artist_media.status` | uploaded / under_review / approved / rejected / archived |
| `email_outbox.status` | queued / sending / sent / failed / skipped |
| `programmes.status`, CMS `status` | draft / published / archived |
| `sponsor_assets.status` | submitted / approved / changes_requested / archived |
| `partner_invoices.status` | draft / issued / paid / void |
| `event_requirements.status` | requested / submitted / accepted / changes_requested / closed |
| `event_tasks.status` | pending / in_progress / blocked / done |
| `access_requests.status` | pending / granted / declined / cancelled |
| `account_invitations.email_status` | pending / sent / failed / not_configured |

---

## 5. Tables (all 63)

Legend — **Status**: *active* (used by current RPCs/UI) · *active (legacy path)* (still used but superseded by a newer design) · *ops* (operational only). **Policies**: "self" = row owner via `auth.uid()`; "admin" = legacy `is_admin()` (admin, super_admin); `perm(x)` = `has_permission('x')`. FKs to `auth.users` are written `→ auth.users`. Every table has RLS enabled.

### 5.1 Identity, roles, accounts and platform (13 tables)

| # | Table | Status | Purpose | PK | FKs | Key columns / constraints | Indexes | RLS policies | Triggers |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `profiles` | active | One row per auth user: role, active flag, contact | `id` (0001) | `id` → auth.users (cascade); `deactivated_by` → auth.users | `full_name`, `email`, `phone`, `role user_role` default `user`, `passport_id` unique (`TS-xxxxxxxx`), `member_since`; `avatar_url`, `bio`, `organization_name`, `updated_at` (0005); `is_active`, `deactivated_at` (0017) | `profiles_role_idx` | self read; self update; admin read all; admin update all (0002) | `guard_profile_role_change` → `prevent_role_self_escalation` (0003, fn latest 0030); `guard_profile_identity_change` → `guard_profile_identity` (0035); `profiles_set_updated_at`. On `auth.users`: `on_auth_user_created` → `handle_new_user` (0001), `on_auth_user_email_changed` → `sync_profile_email` (0035) |
| 2 | `role_permissions` | active | RBAC matrix | (`role`, `permission`) (0017) | — | `permission text` | PK | select when `current_role_name()` in staff/admin/super_admin; no write policy (writes via `set_role_permission`) | — |
| 3 | `vendor_profiles` | active | Vendor partner profile, provisioned on approval | `id` → profiles (0006) | `id` → profiles (cascade) | `business_name`, `category`, `gstin`, `phone`, `description`, `website`; 0047 common partner fields (`avatar_url`, `tagline`, `city`, `instagram`, `description` with https/length CHECKs) | PK | self read; self update; admin full; no self insert | `set_updated_at` |
| 4 | `sponsor_profiles` | active | Sponsor profile + public page | `id` → profiles (0006) | `id` → profiles | `organization_name`, `sponsorship_tier`, `website`, `contact_designation`; 0047 `is_public`, `slug`, `cover_url` + common fields | `sponsor_profiles_slug_key` (unique) | self read; self update; admin full | `set_updated_at`; `sponsor_profiles_slug` → `partner_assign_slug('organization_name')`; `sponsor_profiles_tier_guard` → `guard_sponsor_tier` (only admin changes tier) (0047) |
| 5 | `venue_profiles` | active | Venue-host profile + public page | `id` → profiles (0011) | `id` → profiles | `property_name`, `location`, `capacity`, `description`; 0047 `website`, `is_public`, `slug`, `cover_url` + common fields | slug unique | self read; self update; admin full | `set_updated_at`; `venue_profiles_slug` → `partner_assign_slug('property_name')` |
| 6 | `volunteer_profiles` | active | Volunteer profile | `id` → profiles (0006) | `id` → profiles | `availability`, `skills`, `emergency_contact`; 0047 common fields | PK | self read; self update; admin full | `set_updated_at` |
| 7 | `crew_profiles` | active | Crew profile | `id` → profiles (0006) | `id` → profiles | `department`, `shift_preference`, `certifications`; 0047 common fields | PK | self read; self update; admin full | `set_updated_at` |
| 8 | `account_invitations` | active | Single-use, 72 h invitations to console roles | `id` (0030) | `invited_by`, `accepted_by`, `revoked_by` → auth.users | `email` (lower-case, format CHECK), `role` ∈ super_admin/admin/staff, `token_hash` unique (sha-256 hex), `expires_at > created_at`, not both accepted and revoked, `email_status` | `account_invitations_one_open` (unique partial, 0030:65), `account_invitations_created_idx` | **no policies**; all revoked from anon/authenticated (0030:72); RPC-only | — |
| 9 | `person_notes` | active (0049) | Private team notes about a person | `id` | `subject_id` → profiles (cascade); `author_id` → auth.users (set null) | `body` 1–4000, `pinned`, `author_id` default `auth.uid()` | `person_notes_subject_idx` (subject_id, pinned desc, created_at desc) | read: `perm(users.manage)` or `perm(entities.manage)`; insert: same, subject ≠ caller; update/delete: author still holding a perm, or `perm(users.manage)`; anon revoked | `person_notes_guard` (author forced, author/subject immutable); `person_notes_audit` → `audit_row_change('person_notes')`; `set_updated_at` |
| 10 | `saved_artists` | active (0046) | Patron bookmarks | (`user_id`, `artist_id`) | `user_id` → auth.users (cascade); `artist_id` → artists (cascade) | — | `saved_artists_artist_idx` | own read/remove; own add only if artist is in `public_artists`; `perm(users.manage)` read (0048); anon revoked | — |
| 11 | `audit_logs` | active | Append-only audit trail | `id bigint identity` (0017) | **none by design** (rows outlive users/events) | `actor_id`, `actor_email`, `actor_role`, `action`, `resource_type`, `resource_id`, `event_id`, `metadata jsonb` | created_at desc; actor_id; action; (resource_type, resource_id) | select `perm(audit.view)` (super_admin only) | `audit_logs_append_only` → `audit_logs_block_mutation` (blocks UPDATE/DELETE) |
| 12 | `system_settings` | active | Typed runtime configuration | `key` (format `^[a-z_]+\.[a-z_]+$`) (0017) | `updated_by` → auth.users | `value jsonb`, `value_type`, `category`, `label`, `description`, `exposed` | PK | select `perm(settings.manage)`; reads via `get_runtime_settings()` / `setting_number()`; writes via `update_system_setting()` | — |
| 13 | `_security_0035_function_acl` | ops | Snapshot of function ACLs so 0035's rollback can restore them | `signature` | — | ACL text | PK | **no policies**; revoked from public/anon/authenticated | — |

Known `system_settings` keys: `bookings.pending_timeout_minutes`, `bookings.tax_percent`, `bookings.hold_rate_limit`, `bookings.hold_rate_window_minutes`, `checkin.allow_manual`, `waitlist.offer_hold_minutes`, `waitlist.allocation`, `events.default_capacity`, `events.default_price`, `general.organization_name`, `general.support_email`, `notifications.*`, `auth.admin_idle_timeout_minutes`, `artists.request_default_days`.

### 5.2 Applications and enquiries (8 tables)

| # | Table | Status | Purpose | PK | FKs | Key columns / constraints | Indexes | RLS policies | Triggers |
|---|---|---|---|---|---|---|---|---|---|
| 14 | `artists` | active (dual role; legacy application path) | Approved artist directory record **and** legacy artist "application" (`status`) | `id` (0001) | `user_id` → auth.users (set null); `reviewed_by` → auth.users | `name`, `email`, `genre`, `city`, `bio`, socials, `avatar_url`, `status application_status`; `spotify` (0014); review cols (0017); `stage_name`, `subgenre`, `youtube`, `performance_type` (0020); `slug` (0028); rich profile cols incl. `long_bio`, `genres[]`, `audience_metrics` (0033) | `artists_status_idx`; `artists_slug_key` unique (0028); `artists_user_id_unique` partial (0035, one artist row per account) | admin full (0002); self read/update (0002, restricted by trigger); self apply insert (0025); `perm(entities.manage)` or `perm(events.view_all)` read (0020). Public reads only via `public_artists` | 10: `guard_artist_status_change` (0003); `artists_application_notify`, `artists_decision_notify` (0018); `artists_guard_duplicate`, `artists_receipt` (0025); `artists_slug` (0028); `artists_private_notes` → `move_review_notes`, `artists_sync_application` → `sync_artist_application_status` (0033/0043); `artists_guard_start` (0035); `artists_guard_self_edit` (0040, whitelisted columns only) |
| 15 | `artist_applications` | active (0033) | Multi-step artist application, one per account | `id` | `user_id` → auth.users (cascade); `artist_id` → artists (set null) | `user_id` unique default `auth.uid()`; `status`; `data jsonb` < 200 kB; `current_step` 1–8; `video_url` YouTube/Vimeo regex; consents; `info_request`, `public_message` | `artist_applications_status_idx` | applicant read; applicant start; applicant edit only while draft/needs_information; `perm(applications.view)` read | `artist_applications_guard` → `guard_artist_application` (status/review fields only when GUC `tangy.application_rpc=on`, set by SD RPCs); `set_updated_at` |
| 16 | `collaborations` | active | Vendor / sponsor / venue-host applications | `id` (0001) | `user_id`, `reviewed_by` → auth.users | `type collaboration_type`, business/contact fields, `status application_status`, review cols (0017) | user_id; status | admin manage (0002); self read (0006); authenticated self apply (0015) | guard_start (0035); guard_duplicate, receipt (0025); notify, decision_notify (0018); private_notes (0033) |
| 17 | `crew_applications` | active | Crew and volunteer applications (volunteer may name an event) | `id` | `user_id`, `reviewed_by` → auth.users; `event_id` → events (set null, 0030) | `category` crew/volunteer (0011); review cols | user_id; category; status; event_id | admin manage; self read; authenticated self apply | `crew_applications_guard_insert` (0030: force pending, require session, event open); guard_duplicate; notify; decision_notify; receipt; private_notes |
| 18 | `private_enquiries` | active | Private event / wedding / corporate enquiries | `id` | `user_id` → auth.users | `type enquiry_type`, `preferred_date`, `guest_count`, `status application_status` | PK | admin manage; self read (0006); authenticated self submit (0025 removed anonymous insert) | guard_start; guard_duplicate; receipt |
| 19 | `contact_enquiries` | active | General contact form | `id` | `user_id` → auth.users (0025) | `subject`, `inquiry_type`, `message`, `status` new/read/replied | PK | admin manage; authenticated self submit; self read (0025) | guard_start (status forced `new`); guard_duplicate (24 h window); receipt |
| 20 | `application_reviews` | active (0033) | Private reviewer notes/tags/assessment for any application | (`source_table`, `source_id`) — polymorphic, no FK | `updated_by` → auth.users | `source_table` CHECK ∈ artists/collaborations/crew_applications/artist_applications; `notes`, `tags[]`, `assessment jsonb` | PK | `perm(applications.view)` read; `perm(applications.review)` insert/update | populated by `move_review_notes` trigger on source tables |
| 21 | `application_notifications` | active (legacy queue) | Idempotent approval/rejection email rows for `send-approval-email` | `id` (0015) | — | `source_table`, `source_id`, `notification_type`, `status`, `error`, `sent_at`; unique (source_table, source_id, notification_type) | unique key | admin all | `set_updated_at` |

### 5.3 Events, booking, tickets, check-in, payments and waitlist (14 tables)

| # | Table | Status | Purpose | PK | FKs | Key columns / constraints | Indexes | RLS policies | Triggers |
|---|---|---|---|---|---|---|---|---|---|
| 22 | `events` | active | A session/event | `id` (0001) | `venue_partner_id` → profiles (0011, **legacy**); `venue_id` → venues; `created_by` → auth.users (0017) | `slug` unique, `event_date date`, `event_time text`, `capacity`, `price` (synced to min active ticket-type price), `status` CHECK (0017, NOT VALID), `timezone` default Asia/Kolkata, `doors_at` (0020), `booking_min/max_quantity` 1–50 + `valid_booking_questions(booking_questions)` (0024), `attendance_recorded` (0031), `category`, `page_background` (0034) | status; event_date; venue_id; venue_partner_id | public read `status <> 'draft'`; admin full (0002); assigned staff read `is_assigned_to_event(id)` (0017); members read `event_member_kind(id) is not null` (0018) | 9: audit; availability_signal; capacity_to_waitlist; notify_change; notify_publish; prevent_delete_with_bookings; seed_ticket_type; set_updated_at; validate_timezone |
| 23 | `venues` | active (0017) | Venue master data | `id` | `partner_profile_id` → profiles | `name` unique, address/contact, `is_active`, access/parking/loading/setup/map fields (0020) | PK, name | manage `perm(entities.manage)`; console read `events.view_all` or `events.view_assigned`; hosts read own (0020) | audit; set_updated_at |
| 24 | `event_ticket_types` | active (0026) | Priced ticket tiers | `id` | `event_id` → events (cascade) | `code` regex, `price` 0–1,000,000 + ≥ ₹1 trigger (0039), `currency`=INR, `capacity` nullable, `active`; unique (event_id, code) | (event_id, sort_order) | public read if active and event not draft; `perm(events.manage)` manage | `event_ticket_types_price_min` → `enforce_ticket_type_price`; `sync_price` → `sync_event_from_price`; `touch`; `ticket_types_availability_signal` |
| 25 | `bookings` | active | One ticket order (hold, confirmed, comp) | `id` (0001) | `user_id` → auth.users (set null); `event_id` → events (cascade); `cancelled_by` → auth.users; `waitlist_entry_id` → waitlist (set null, 0027) | `registration_code` unique; attendee fields; `quantity > 0`; `amount int`; `status booking_status`; Razorpay cols (0007); `tier`, ticket-email cols (0016); `source`, cancel/refund cols (0017); `payment_status`, `refunded_amount`, `expired_at` (0020); `attendee_names[]`, `group_token` unique (0023); answers/instagram/notes/collab cols with CHECKs (0024) | user_id; event_id; status; created_at desc; `bookings_razorpay_order_id_idx` (**not unique**, 0007:16); `bookings_pending_created_idx` partial; `bookings_group_token_key`; **`bookings_one_active_hold`** unique (user_id, event_id) where pending (0037) | self read (0002); `perm(bookings.view_all)` read (0017). **No insert/update/delete policies** | `bookings_availability_signal`; `bookings_release_to_waitlist` → `waitlist_on_booking_release`; `bookings_system_audit` → `audit_booking_system_change`; `bookings_touch_payment`. (`bookings_flag_late_payment` dropped 0026) |
| 26 | `tickets` | active (0016) | One admission per person | `id` | `booking_id` → bookings (cascade); `event_id` → events (cascade); `user_id` → auth.users (set null) | `ticket_number` unique (`<reg code>-NN`), `token` unique (20 random bytes hex), `tier`, `status`, `attendee_name` (0023) | booking_id; event_id; user_id; token; status | self read (0016); `perm(bookings.view_all)` read (0017). No write policies | — |
| 27 | `checkins` | active | One row per checked-in ticket | `id` (0001) | `booking_id`, `event_id`, `ticket_id` (0016) → cascade; `checked_in_by` → auth.users | `method` qr/manual, `notes` (0017), `batch_id` not null (0023, party grouping) | **`checkins_ticket_id_key` unique** (0016); event_id; checked_in_by; checked_in_at; batch_id | `perm(bookings.view_all)` read; self read via own booking. Writes only in `check_in_ticket` | — |
| 28 | `waitlist` | active | FCFS waitlist with time-boxed offers | `id` (0001) | `event_id` → events (cascade); `user_id` → auth.users (cascade); `booking_id` → bookings (set null) | 0027: `user_id`, `quantity` 1–50, `status`, `offered_at`, `offer_expires_at`, `queue_no bigserial`; `waitlist_status_check`, `waitlist_offer_check`; **`unique (event_id, email)` from 0001:124 still present** | `waitlist_one_active_per_user` unique partial (0027:55); `waitlist_queue_idx` | admin read (0017); self read by user_id (0027); `perm(bookings.view_all)` read; self read by **verified JWT email** (0035). No write policies | `waitlist_availability_signal` |
| 29 | `payment_webhook_events` | active | Razorpay webhook idempotency log | `id` (0007) | — | `event_id text` **unique**, `event_type`, `payload jsonb`, `processed`, `processing_error`, `processed_at` (0020) | unique event_id | admin read; writes from Edge Function (service_role) | — |
| 30 | `event_availability_signal` | active (0029) | Realtime "availability changed" counter (no counts/PII) | `event_id` → events | `event_id` → events | `version`, `changed_at` | PK | public select when event not draft; insert/update/delete revoked | — (bumped by `availability_signal_trigger` on other tables) |
| 31 | `event_reminders_sent` | active (0020) | Reminder dedupe | (`event_id`, `user_id`) | events; profiles | — | PK | **no policies** (internal) | — |
| 32 | `temporary_access` | active (0018) | ≤ 24 h check-in rights for a volunteer at one event | `id` | `user_id` → profiles; `event_id` → events; `granted_by`, `revoked_by` → auth.users | `permission`='checkin', `expires_at > granted_at`, ≤ 24 h, revoke pair consistent; `expiry_logged_at`, `expiring_notified_at` (0020) | lookup; event; open (partial) | own read; `perm(volunteers.manage)` read | `temporary_access_guard` |
| 33 | `access_requests` | active (0018) | Volunteer's request for temporary access | `id` | `user_id` → profiles; `event_id` → events; `decided_by` → auth.users; `grant_id` → temporary_access | `status`, `message`, `decision_note` | `access_requests_one_pending_idx` unique partial; status | own read; `perm(volunteers.manage)` read | — |
| 34 | `programmes` | active (0031) | Seasonal programme pages | `id` | `created_by`, `updated_by` → auth.users | `slug` unique, `title`, `year`, `season`, `status`, `published_at`, `sort_order` | slug | public read published; console read `content_can('view','sessions')`; create/edit/delete via `content_can` | `programmes_guard` → `content_guard_publish`; audit |
| 35 | `programme_events` | active (0031) | Ordered sessions in a programme | (`programme_id`, `event_id`) | programmes (cascade); events (cascade) | `position` | PK | public read when programme published; `content_can` writes; replaced atomically by `set_programme_sessions` (0043, invoker) | — |

### 5.4 Artists, line-up and artist portal (8 tables)

| # | Table | Status | Purpose | PK | FKs | Key columns / constraints | Indexes | RLS policies | Triggers |
|---|---|---|---|---|---|---|---|---|---|
| 36 | `event_artists` | active | Public line-up (event ↔ artist) | (`event_id`, `artist_id`) (0001) | both cascade | — | PK | public read `using (true)` (includes draft events — ids only); admin write (0002) | audit; notify (insert); notify_removed (delete, 0034) |
| 37 | `event_artist_details` | active (0018) | Private per-artist logistics and fee | (`event_id`, `artist_id`), composite FK → event_artists (cascade) | event_artists | call/soundcheck/performance times, `fee_amount`, `fee_status`; hospitality/travel fields (0020); `performance_order`, `set_minutes` (0034) | PK | own artist read; `perm(events.manage)` all | audit; notify → `notify_on_artist_schedule`; set_updated_at |
| 38 | `assignment_requests` | active (repurposed) | Artist booking request (draft → pending → accepted/declined → confirmed/completed, or expired/cancelled); began in 0008 as "assign artist to session" | `id` | `session_id` → events (cascade); `artist_id` → artists (cascade); `requested_by` → auth.users; `conversation_id` → conversations (set null) | `status assignment_status`; proposal fields (0020); performance/technical fields, `viewed_at`, `confirmed_at` (0033) | `assignment_requests_active_unique` partial (0033:464); session; artist; status | admin full (`is_staff_or_admin`); artist reads own non-draft (0033) | `guard_artist` (0035, approved artists only); notify → `notify_on_booking_request`; set_updated_at |
| 39 | `artist_availability` | active (0012) | Artist's self-declared day status | `id` | `artist_id` → artists | `date`, `status` available/tentative/unavailable; `note`, `start_time`, `end_time` (0033); unique (artist_id, date); valid time window | unique key | self read/insert/update/delete; admin manage; team read (`events.manage` or `entities.manage`); public read removed (0033) | `artist_availability_guard` (no change on a day with a confirmed performance); set_updated_at |
| 40 | `artist_media` | active (0013) | Metadata for `artist-media` files | `id` | `artist_id` → artists; `reviewed_by` → auth.users; `event_id` → events | `storage_path` unique, `status` default uploaded, `media_type`, `mime_type`, review cols; descriptive cols (0033); `show_on_profile`, `profile_order` (0046) | artist_id; `artist_media_public_idx` partial | self manage; admin manage; `perm(entities.manage)` curators | `artist_media_guard` → `guard_artist_media` (no self-approval); `artist_media_review_notify` |
| 41 | `artist_documents` | active (0033) | Private rider / EPK / tax / payment / identity docs | `id` | `artist_id` → artists (cascade) | `kind`, `title`, `storage_path`, `file_size_bytes` ≤ 25 MB | PK | own all; `perm(entities.manage)` read | — |
| 42 | `artist_private_profiles` | active (0020) | Private contact, rider, hospitality | `artist_id` → artists | artists | phone, rider, dietary, travel; legal name, manager, `payment_details_status` (0033) | PK | own all; `entities.manage` or `events.manage` read | set_updated_at |
| 43 | `artist_admin_notes` | active (0020) | Team-only notes, default fee, contract status | `artist_id` → artists | artists; `updated_by` | `internal_notes`, `default_fee`, `contract_status` | PK | `perm(entities.manage)` all | audit; set_updated_at |

### 5.5 Content CMS (4 tables, 0028)

| # | Table | Status | Purpose | PK | FKs | Key columns / constraints | RLS policies | Triggers |
|---|---|---|---|---|---|---|---|---|
| 44 | `tv_videos` | active | Tangy TV entries | `id` | `event_id` → events (set null); `created_by`, `updated_by` → auth.users | `slug` unique regex, `status`, `published_at`, `video_url`, `thumbnail_url`, `duration_seconds`, `featured` | public read published and `published_at <= now()`; console via `content_can(action,'tv')` | `*_guard` → `content_guard_publish`; `*_audit` |
| 45 | `diary_posts` | active | Diary/blog posts | `id` | as above | `slug`, `excerpt`, `body` ≤ 50k, `cover_url`, `tags`, `seo_description` | as above with area `diary` | guard; audit |
| 46 | `gallery_albums` | active | Photo albums | `id` | as above | `slug`, `description`, `cover_url`, `taken_on`, `sort_order` | as above with area `media` | guard; audit |
| 47 | `gallery_photos` | active | Photos in an album | `id` | `album_id` → gallery_albums (cascade) | `image_url`, `caption`, `alt_text`, `credit`, `sort_order` | public read if parent album published; `content_can(...,'media')` | — |

Grants on CMS tables: select to anon/authenticated; insert/update/delete to authenticated (RLS decides).

### 5.6 Partners, operations, messaging and notifications (16 tables)

| # | Table | Status | Purpose | PK | FKs | Key columns / constraints | RLS policies | Triggers |
|---|---|---|---|---|---|---|---|---|
| 48 | `event_assignments` | active (0011) | Person on an event team | `id` | `event_id` → events (cascade); `assignee_id` → profiles (cascade); `assigned_by` → auth.users | `assignee_role` CHECK (incl. staff, sponsor), `status event_assignment_status`, schedule/fee (0018), package/access/team (0020) | self or admin read; admin write (`is_staff_or_admin`); assignee respond | `guard_event_assignment_response_trigger` (assigned → confirmed/declined only); validate; audit; notify; schedule_notify; set_updated_at |
| 49 | `event_tasks` | active (0011) | Tasks per assignment or event team | `id` | `assignment_id` → event_assignments (cascade, nullable 0020); `event_id` → events (cascade); `created_by`, `completed_by` → auth.users | `priority`, `due_at`, `status`, `team`, `overdue_notified_at` | assignee or admin read; assignee updates status; admin write; event staff read/update event tasks (`tasks.view_own` + assigned) | guard_status; validate; audit; notify; set_updated_at |
| 50 | `sponsor_deliverables` | active (0011) | What a sponsor receives | `id` | `sponsor_profile_id` → sponsor_profiles (cascade); `event_id` → events (set null) | `status` pending/delivered, `due_date`, `kind`, `proof_url` (0020) | sponsor or admin read; admin write | completion stamp; set_updated_at |
| 51 | `sponsor_assets` | active (0020) | Sponsor logos/guidelines in `sponsor-assets` | `id` | `sponsor_id` → profiles; `event_id` → events; `reviewed_by` → auth.users | `storage_path` unique, must start `<sponsor_id>/`; `status`; review cols | own read; own submit (status `submitted`, no review fields, active sponsor); own delete while unreviewed; `perm(entities.manage)` all | stamp; audit; notify |
| 52 | `partner_invoices` | active (0020) | Partner invoices | `id` | `event_id` → events; `partner_id` → profiles; `created_by` → auth.users | `invoice_number` unique, `direction`, `amount`, `status`; due ≥ issued; paid ⇔ paid_date | partner reads own non-draft; finance (`payments.view` and `bookings.manage`) all | audit; notify; set_updated_at |
| 53 | `event_requirements` | active (0018) | "What Tangy needs from you" | `id` | `event_id` → events; `user_id` → profiles; reviewer/creator/closer → auth.users | `status`, `response`, `priority`, `attachment_path` | own read; `perm(events.manage)` all; members answer via `submit_requirement` | validate (insert); audit; notify; set_updated_at |
| 54 | `event_documents` | active (0018) | Link- or storage-backed documents for an audience | `id` | `event_id` → events; `user_id` → profiles; `created_by` → auth.users | exactly one of `url` / `storage_path` (must start `events/<event_id>/`); `audience`; `user_id` iff audience = user; `expires_at` | members read by audience + `event_member_kind`, unexpired; `perm(events.manage)` all | audit; notify |
| 55 | `announcements` | active (0017) | Public and member announcements | `id` | `event_id` → events; `author_id` → auth.users | `audience` (all/guest/patron/artist/staff/…/members), `priority`, `status`, `publish_at`, `expire_at`, `target_team` (0020) | public read live rows for all/guest/patron (artist if not event-scoped); staff read relevant; members via `can_read_member_announcement`; `perm(content.manage)` all | audit; notify; set_updated_at |
| 56 | `conversations` | active (0008) | Support / partner / private artist threads | `id` | `created_by`, `assigned_admin_id`, `external_user_id` → auth.users; `related_session_id` → events; `related_artist_id` → artists | `status conversation_status`, `conversation_type` (general/artist_support/sponsor_support/vendor_support/venue_support/artist_private), `priority` | read: participant, or admin for non-private; insert: creator for `general`, admin for non-private; update: admin (private only if participant) (0034) | set_updated_at |
| 57 | `conversation_participants` | active | Thread membership | (`conversation_id`, `user_id`) | conversations, auth.users (cascade) | `role` owner/admin/member | self read or admin when not private; admin manage when not private | `guard_admin` (0035: only console roles may be `admin` participant) |
| 58 | `messages` | active | Messages | `id` | `conversation_id` → conversations (cascade); `sender_id` → auth.users | `content` 1–4000, `message_type` text/system | participant read/insert, or admin when not private (0034) | `messages_after_insert` → `on_message_created` |
| 59 | `message_read_states` | active | Per-user read marker | (`conversation_id`, `user_id`) | conversations, auth.users | `last_read_at` | self manage; admin read | — |
| 60 | `notifications` | active (0018) | In-app notifications | `id` | `user_id` → profiles (cascade); `event_id` | `type` (`x.y`), `link` must start with `/`, `read_at`, `category`, `priority` | own read only; writes via `notify()`; read-marking via `mark_notifications_read` | — |
| 61 | `notification_preferences` | active (0020) | Per-user prefs | `user_id` → profiles | profiles | `prefs jsonb`, `email_enabled` | own all | — |
| 62 | `email_outbox` | active (0020) | Notification email queue | `id` | `user_id` → profiles | `to_email`, `notification_type`, `subject`, `body`, `link`, `status`, `attempts`, `last_error`, `dedupe_key` unique, `locked_at`, `sent_at` | `perm(settings.manage)` read | — |
| 63 | `platform_job_runs` | active (0029) | Run log for `run_platform_jobs` | identity | — | `started_at`, `finished_at`, `source`, `skipped`, `result` | `perm(operations.manage)` read | — |

Indexes on group 5.6: `conversations` (assigned_admin, status, created_by, (type, last_message_at), external_user, related_session); `notifications` ((user, created), unread partial, (user, category)); `email_outbox` partial queue index (status in queued/sending).

**Legacy and superseded elements (no table is dropped in 0001–0049):**
* `events.venue_partner_id` — superseded by `venues.partner_profile_id`, still read by `event_member_kind`.
* `artists.status` as an application — superseded by `artist_applications`, but `approve_artist_application` still drives the final state.
* `application_notifications` — the older email queue; general notifications use `email_outbox`.
* Pre-0027 anonymous `waitlist` rows (no `user_id`).
* `assignment_requests` — the 0008 assignment path RPCs (`create_assignment_request`, `cancel_assignment_request`, `respond_to_assignment_request`) remain alongside the 0033 booking-request lifecycle.

---

## 6. Functions and RPCs

Notation — **Sec**: `SD` = SECURITY DEFINER, `inv` = SECURITY INVOKER. **Exec**: `ANON` = callable by anon (and authenticated); `auth` = authenticated (+ service_role); `svc` = service_role/owner only. Every one of the 205 SD functions declares `set search_path` (verified: 0 missing). "guard" = the internal caller check performed before any write.

### 6.1 Booking and payments

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `create_pending_booking(uuid,uuid,text,text,text,text,int,int,text,text,text[],jsonb)` | SD | svc | Capacity-checked checkout hold (flow §12.1). 7 versions, latest 0038. |
| `settle_payment(text,text,bigint,text)` | SD | svc | Single settlement path for `webhook` and `verify`; idempotent; anomalies → `needs_review` (0027). |
| `confirm_booking_and_issue_tickets(uuid)` | SD | svc | Confirm + issue one named ticket per seat if none exist (0023). |
| `booking_quote(uuid,text,int)` | SD | ANON (intentional) | Authoritative price: unit × qty + `bookings.tax_percent`. |
| `event_availability(uuid)` | SD | ANON (intentional) | Capacity, taken + held, remaining, sold_out, waitlist length, ticket types; non-draft only. |
| `event_booking_closed(date,text,text,timestamptz)` | inv | svc | True if past in the event's local timezone (0038). |
| `expire_stale_bookings()` | SD | svc | Expire unpaid holds past `bookings.pending_timeout_minutes`; audit + notify. |
| `record_webhook_failure(text,text)` | SD | svc | Store webhook error; alert `payments.view` holders. |
| `admin_cancel_booking(uuid,text)` | SD | ANON (guard `bookings.manage`) | Cancel booking + valid tickets; refused if any checked in; audited. |
| `admin_cancel_ticket(uuid,text)` | SD | ANON (guard `bookings.manage`) | Cancel one ticket; audited. |
| `admin_record_refund(uuid,text,text)` | SD | ANON (guard `bookings.manage` + `payments.view`) | Mark paid online booking refunded with Razorpay reference (no money moves). |
| `admin_create_comp_booking(uuid,text,text,text,int,text,text)` | SD | ANON (guard `bookings.manage`) | Complimentary booking under event row lock. |
| `bump_availability(uuid)` | SD | svc | Upsert `event_availability_signal.version`. |
| `valid_attendee_names`, `valid_booking_questions`, `booking_answers_error`, `event_starts_at` | inv | ANON | Pure validators/helpers. |

### 6.2 Check-in and temporary access

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `check_in_ticket(text,uuid,text,text,uuid[],boolean)` | SD | auth | Single and group check-in (§12.4). |
| `can_checkin_event(uuid)` | SD | ANON | `checkin.perform` and (`events.view_all` or assigned), or active grant. |
| `can_view_event_attendees(uuid)` | SD | ANON | `attendees.view_all`, or `attendees.view_assigned` + assigned, or grant. |
| `booking_attendees_state(uuid)` | SD | svc | Internal per-attendee state. |
| `booking_checkin_history(uuid)` | SD | auth | Guarded history for a booking. |
| `get_checkin_history(uuid,bool,int,int)` | SD | ANON (guard) | Paginated history. |
| `event_checkin_stats(uuid)` | SD | ANON (guard `can_view_event_attendees`) | Issued / checked-in / remaining / cancelled / manual counts. |
| `my_checkin_events()`, `my_checkin_access()` | SD | ANON (`auth.uid` scoped) | Caller's own check-in events and grants. |
| `request_checkin_access(uuid,text)` | SD | ANON (`auth.uid`) | Volunteer requests access. |
| `grant_temporary_access(uuid,uuid,int,uuid)` | SD | ANON (guard `access.grant`) | 30 min–12 h grant to an active volunteer; advisory lock per user+event. |
| `revoke_temporary_access(uuid,text)`, `decline_access_request(uuid,text)` | SD | ANON (guard) | Revoke / decline. |
| `has_active_access(uuid,text,uuid)` | SD | svc (0035 §7b) | Is a grant live. |
| `log_expired_access()`, `notify_expiring_access()` | SD | svc | Jobs. |
| `access_state(temporary_access)` | inv | ANON | Derived state. |
| `volunteers_overview(...)`, `volunteer_access_activity(uuid)` | SD | ANON (guard `volunteers.manage`) | Admin views. |

### 6.3 Waitlist (0027, updated 0044)

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `join_waitlist(uuid,int)` | SD | auth | Join under event row lock only if seats don't fit or others wait. |
| `leave_waitlist(uuid)` | SD | auth | Cancel own entry; re-run offers if it was offered. |
| `my_waitlist()` | SD | auth | Own entries with position/offer. |
| `admin_offer_waitlist(uuid)`, `admin_remove_waitlist_entry(uuid,text)` | SD | auth (guard `bookings.manage`) | Manual offer run / removal. |
| `offer_waitlist_seats(uuid)` | SD | svc | Offer engine (§12.5). |
| `expire_waitlist_offers()` | SD | svc | Expire lapsed offers (`SKIP LOCKED`), re-offer. |
| `waitlist_held_seats(uuid,uuid)` | SD | svc | Seats held by live offers. |

### 6.4 Applications and approval

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `approve_artist_application(uuid,text)` / `reject_artist_application(uuid,text)` | SD | ANON (guard `applications.review`) | Legacy `artists` row pending → approved/rejected; approve sets role user→artist, inserts `application_notifications`, notifies, audits. |
| `approve_collaboration(uuid,text)` / `reject_collaboration(uuid,text)` | SD | ANON (guard) | Provision `vendor/sponsor/venue_profiles` and role (only from `user`). |
| `approve_crew_application(uuid,text)` / `reject_crew_application(uuid,text)` | SD | ANON (guard) | Crew/volunteer; volunteers with `event_id` placed on the event team (0030). |
| `submit_artist_application()` | SD | auth | Validate, create/update linked `artists` row (pending), status submitted. |
| `withdraw_artist_application()` | SD | auth | Withdraw. |
| `review_artist_application(uuid,text,text[],text,text)` | SD | auth (guard `applications.review`) | start_review / request_info / approve / reject (delegates to legacy approve/reject). |
| `has_open_artist_application()` | SD | auth | Used by storage policies. |

### 6.5 Admin, RBAC, accounts and settings

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `current_role_name()` | SD | ANON | Role of `auth.uid()` **only if `is_active`** (0017). |
| `is_admin()` | SD | ANON | role ∈ admin, super_admin (0002). |
| `is_staff_or_admin()` | SD | ANON | **Equals `is_admin()` since 0017** (staff lost global access). |
| `is_super_admin()` | SD | ANON | role = super_admin. |
| `has_permission(text)` | SD | ANON | Row exists in `role_permissions` for `current_role_name()`. |
| `my_permissions()` | SD | ANON | Own permission list, + `checkin.perform` with an active grant (0018). |
| `set_role_permission(user_role,text,bool)` | SD | ANON (guard `roles.manage`) | Edit admin/staff rows only; `roles.manage` not delegable. |
| `admin_set_user_role(uuid,user_role,text)` | SD | ANON (guard `roles.manage`) | Not self; only super_admin grants/revokes super_admin; last super_admin protected; audited. |
| `admin_set_user_active(uuid,bool,text)` | SD | ANON (guard) | Activate/deactivate; last-super-admin protection. |
| `create_account_invitation`, `list_account_invitations`, `revoke_account_invitation`, `set_invitation_email_status`, `can_invite_role` | SD | auth | Invitation lifecycle (`staff.invite` / `roles.manage`); token hashes never returned. |
| `invitation_preview(text)` | SD | ANON (intentional) | 256-bit token proves receipt; returns state, email, role, inviter, expiry. |
| `accept_account_invitation(text)` | SD | auth | Email must match; rank must increase; sets `profiles.role`. |
| `invitation_state`, `console_role_rank`, `role_label`, `portal_path` | inv | ANON | Pure helpers. |
| `log_auth_event(text)`, `log_user_invited(...)` | SD | ANON (guarded) | Audit hooks. |
| `get_runtime_settings()` | SD | ANON (guard `dashboard.view`) | Exposed settings. |
| `update_system_setting(text,jsonb)` | SD | ANON (guard `settings.manage`) | Typed update; audited. |
| `setting_number(text,numeric)` | SD | **ANON, no guard** | Reads any numeric setting (see §15). |
| `is_assigned_to_event(uuid)`, `is_own_assignment(uuid)` | SD | ANON | RLS helpers (`auth.uid` scoped). |
| `audit_write(text,text,text,jsonb,uuid)` | SD | svc | Insert audit row with actor email/role. |

### 6.6 Reports and dashboards

All SD, ANON-executable, guarded by `reports.view`, `dashboard.view`, `operations.manage`, `events.*` or a role check: `admin_dashboard_summary()`, `staff_dashboard()`, `admin_operations_overview()`, `event_command_center(uuid)`, `event_health(uuid)`, `report_applications(date,date)`, `report_event_performance(date,date)`, `report_revenue_by_month(date,date)`, `report_staff_activity(date,date)`, `report_platform_activity(date,date)`, `admin_search(text,int)` (0048: empty unless staff/admin/super_admin; each source gated by its own permission), `admin_calendar(date,date)`, `artist_day_summary(date)`.

### 6.7 Notifications, email outbox and jobs

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `notify(uuid,text,text,text,text,uuid,text)` | SD | svc | Central fan-out: `notifications` row (prefs unless critical) + `email_outbox` row (dedupe per hour; chat per 15 min). |
| `notify_permission_holders(text,…)` | SD | svc | `notify()` every holder of a permission. |
| `notification_allowed(uuid,text,text)` | SD | svc | Preference check. |
| `notification_meta(text)`, `notification_pref_keys()`, `canonical_console_link(text)` | inv | ANON | Static metadata, link canonicaliser. |
| `my_notifications(...)`, `notification_unread_count()`, `mark_notifications_read(uuid[])`, `my_notification_preferences()`, `set_notification_preference(text,bool,bool)` | SD | ANON (`auth.uid`) | Own inbox. |
| `portal_announcements(int)`, `can_read_member_announcement(text,uuid,text)` | SD | ANON | Member announcements. |
| `send_custom_notification(uuid,text,text,text)` | SD | ANON (guard super_admin) | Super Admin → one person. |
| `claim_email_batch(int)` / `complete_email(uuid,bool,text)` | SD | svc | Outbox claim (`FOR UPDATE SKIP LOCKED`, ≤ 5 attempts) / completion. |
| `run_platform_jobs(text)` | SD | svc | Scheduler entry (§11). |
| `send_event_reminders()`, `notify_overdue_tasks()`, `send_availability_reminders()`, `expire_booking_requests()` | SD | svc | Jobs. |
| `event_member_ids(uuid)`, `member_link(uuid,text)` | SD | svc (0035 §7b) | Internal helpers. |

### 6.8 Messaging

All SD, ANON-executable, guarded by `auth.uid()` / participant / `messages.manage`: `get_or_create_support_conversation(text)`, `my_conversations()`, `conversation_messages(uuid,int,timestamptz)`, `send_message(uuid,text)`, `mark_conversation_read(uuid)`, `reopen_conversation(uuid)`, `set_conversation_status(uuid,conversation_status)`, `set_conversation_meta(uuid,text,bool)`, `assign_conversation(uuid,uuid)`, `admin_conversations(…)`, `start_partner_conversation(text,text,uuid)`, `admin_start_partner_conversation(uuid,text,text,uuid)`, `start_private_artist_conversation(uuid,text,text)` (0034). RLS helpers (ANON): `is_participant(uuid)`, `is_private_conversation(uuid)` (**no guard**), `can_manage_conversation(uuid)`. Internal: `partner_kind(uuid)` (svc).

### 6.9 Content CMS

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `content_can(text,text)` | SD | ANON | `content.<action>` and `content.manage_<area>`. |
| `update_session_content(uuid,jsonb)` | SD | auth | Edit event copy only (`content.manage_sessions`). |
| `set_programme_sessions(uuid,uuid[])` | **inv** | auth | Atomic replace of a programme's sessions (0043). |
| `content_media_is_public(text)` | SD | ANON (intentional) | Is a `content-media` object referenced by published content. |
| `is_public_artist_media(text)` | SD | ANON (intentional, 0046) | Storage read gate for public artist media. |
| `content_slugify(text)` | inv | ANON | Slug helper. |

### 6.10 Artist portal and line-up

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `set_artist_availability(date,date,text,text,time,time)` | SD | auth | Set status for a date range. |
| `artist_schedule_check(uuid,date)` | SD | auth | Availability and clashes before a request. |
| `artist_calendar(uuid,date,date)`, `artist_availability_summary(uuid)` | SD | ANON (guard self or `can_see_artist_schedule`) | Calendars. |
| `artist_profile_completion(uuid)` | SD | ANON (guard) | Completion checklist. |
| `find_available_artists(date,time,time,text,text,text,uuid)` | SD | ANON (guard) | Availability search. |
| `can_see_artist_schedule()` | SD | ANON | Permission helper. |
| `artist_day_status`, `assert_artist_bookable`, `assert_no_slot_overlap`, `notify_lineup_artist(uuid,uuid)` | SD | svc | Internal gates. |
| `lock_artist_day(uuid,date)` | inv | svc | `pg_advisory_xact_lock` per artist-day. |
| `save_event_lineup(uuid,jsonb)`, `update_event_artist(uuid,uuid,jsonb)`, `remove_event_artist(uuid,uuid,text)` | SD | ANON (guard `events.manage`) | Line-up edits serialised per artist-day. |
| `create_artist_request`, `manage_artist_request`, `mark_artist_request_viewed`, `my_booking_requests` | SD | auth | Booking-request lifecycle (0033). |
| `create_booking_request(…)` | SD | ANON (guard) | 0020 request creator. |
| `respond_to_booking_request(uuid,bool,text)`, `respond_to_assignment_request(uuid,bool)` | SD | ANON (guard: artist owns request) | Artist response. |
| `create_assignment_request(uuid,uuid,text)`, `cancel_assignment_request(uuid)` | SD | ANON (guard admin) | Legacy 0008 path. |

### 6.11 Partners and operations

| Function | Sec | Exec | Purpose |
|---|---|---|---|
| `event_member_kind(uuid, uuid default auth.uid())` | SD | **ANON, no guard on `p_uid`** | Membership kind of any user for an event (see §15). |
| `my_portal_events(bool)` | SD | ANON (`auth.uid`) | Partner's events. |
| `submit_requirement(uuid,text,text)`, `close_requirement(uuid)`, `review_requirement(uuid,bool,text)` | SD | ANON (guarded) | Requirement workflow. |
| `can_read_event_file(text)`, `can_write_event_file(text)` | SD | auth (anon revoked 0020) | `event-documents` gates. |
| `invoice_state(partner_invoices)` | inv | ANON | Derives OVERDUE. |

### 6.12 Callable-by-anon summary

113 functions are executable by `anon` (99 SD + 14 pure invoker helpers). Of the 99 SD: most return nothing or raise for anon because they check `auth.uid()` / `has_permission()`; intentionally public are `booking_quote`, `event_availability`, `invitation_preview`, `content_media_is_public`, `is_public_artist_media` plus the RLS helpers; **unguarded and not intended for anon** are `event_member_kind(uuid,uuid)`, `setting_number(text,numeric)`, `is_private_conversation(uuid)`. 0035 §7c (lines 267–283) removed the `PUBLIC` grant from every SD function but deliberately kept direct `anon`/`authenticated` grants.

---

## 7. Views

| View | Last defined | Purpose | Who can read | Privacy: excluded or masked |
|---|---|---|---|---|
| `public_artists` | 0042 (writes revoked 0045:40) | Public directory of approved `artists`; `name` = stage name fallback name | select to anon, authenticated; insert/update/delete/truncate/references/trigger revoked. Owner-rights view | email, user_id, status, all review fields, experience_level, performance_count, notable_venues, audience_metrics |
| `public_artist_media` | 0046 | Approved media flagged `show_on_profile` for approved artists | revoke all, then select to anon, authenticated | review_note, reviewed_by, file_name, file_size, tags, event_id, status |
| `public_partners` | 0047 | Public sponsor and venue pages: `is_public`, slug set, **and** an approved `collaborations` row | revoke all, then select to anon, authenticated | profile id, gstin, contact designation, sponsorship_tier, location, emails, phones |
| `attendee_tickets` | 0024 (earlier 0017/0018/0023) | Attendee export and check-in list (tickets ⋈ bookings ⋈ events ⋈ checkins + group counters) | revoked from anon; select to authenticated; rows filtered by `can_view_event_attendees(event_id)`. Owner-rights, so it bypasses base RLS and relies on the WHERE clause | `attendee_email`, `attendee_phone` NULL unless `attendees.view_all`; ticket `token` and `group_token` only when `can_checkin_event` (and ticket valid or party has seats remaining) |
| `applications_overview` | 0033 (`security_invoker = true`) | Union of artists, collaborations, crew applications for the review UI | revoked from anon; select to authenticated; respects caller's RLS | `review_notes` now read from `application_reviews`, so applicants get null |

Design note: owner-rights views are used deliberately as **column-level projections** for public data (Postgres RLS is row-level only). Each defines an explicit column list, so adding a sensitive column to the base table does not leak it.

---

## 8. RBAC model

* **Roles (`user_role`)**: user, artist, staff, admin, super_admin, vendor, sponsor, volunteer, crew, venue. Console ranking `console_role_rank` (0030): super_admin > admin ("Admin / Manager") > staff.
* **`current_role_name()`** (0017) returns NULL for a deactivated profile, so every permission check fails for deactivated accounts.
* **`has_permission(p)`** (0017): a row (`current_role_name()`, p) exists in `role_permissions`. Non-console roles have no rows and therefore no permissions; their access comes from ownership RLS and membership helpers (`event_member_kind`, `is_assigned_to_event`, temporary grants).
* **`my_permissions()`** (0018) feeds the UI (`src/admin/rbac.js` `allowed()`); it adds `checkin.perform` for active temporary grants (navigation only; RPCs re-check).
* **Editing**: `set_role_permission` (guard `roles.manage`, super_admin only) may change **admin and staff** rows only; `roles.manage` is never delegable.

### Role-permission matrix (seeded in 0017, 0018, 0028, 0030)

| Permission | super_admin | admin | staff |
|---|:-:|:-:|:-:|
| dashboard.view | ✓ | ✓ | ✓ |
| applications.view, applications.review | ✓ | ✓ | |
| events.view_all, events.manage | ✓ | ✓ | |
| events.view_assigned | ✓ | | ✓ |
| bookings.view_all, bookings.manage, payments.view | ✓ | ✓ | |
| attendees.view_all | ✓ | ✓ | |
| attendees.view_assigned | ✓ | | ✓ |
| checkin.perform, checkin.history | ✓ | ✓ | ✓ |
| content.manage | ✓ | ✓ | |
| announcements.view | ✓ | ✓ | ✓ |
| team.manage, entities.manage | ✓ | ✓ | |
| tasks.view_own | ✓ | | ✓ |
| users.view | ✓ | ✓ | |
| users.manage, roles.manage, audit.view, settings.manage, ai.use | ✓ | | |
| reports.view, operations.manage | ✓ | ✓ | |
| messages.manage, volunteers.manage, access.grant (0018) | ✓ | ✓ | |
| content.view/create/edit/publish/delete, content.manage_tv/diary/media/sessions (0028) | ✓ | ✓ | |
| staff.invite (0030) | ✓ | ✓ | |
| **Total** | **39** | **31** | **7** |

Staff's 7: `dashboard.view`, `events.view_assigned`, `attendees.view_assigned`, `checkin.perform`, `checkin.history`, `announcements.view`, `tasks.view_own`. `ai.use` and `team.manage` are granted but never checked in SQL; `users.view`, `events.view_assigned`, `audit.view`, `operations.manage` are each checked once.

### Dual authorisation layer

```mermaid
flowchart LR
  REQ["Request with JWT"] --> CRN["current_role_name - null if inactive"]
  CRN --> L1["Legacy layer 0002: is_admin, is_staff_or_admin = is_admin"]
  CRN --> L2["Permission layer 0017: has_permission over role_permissions"]
  L1 --> P38["38 policies: 34 table + 4 storage"]
  L2 --> PNEW["Newer policies and all guarded RPCs"]
  EDIT["set_role_permission"] -->|"changes only"| L2
```

38 policies (34 on tables, 4 on `storage.objects`) still use `is_admin()` / `is_staff_or_admin()`: `profiles` admin read/update all; `artists`, `events` admin full; `event_artists` admin write; `collaborations`, `crew_applications`, `private_enquiries`, `contact_enquiries` admin manage; all five `*_profiles` admin full; `artist_media`, `artist_availability` admin manage; `assignment_requests`, `event_assignments`, `event_tasks`, `sponsor_deliverables`; `waitlist` admin read; `payment_webhook_events`, `application_notifications`; storage "admin manage" on several buckets. **Consequence:** removing e.g. `events.manage` from `admin` via `set_role_permission` does not remove the matching table power; the permission editor overstates its control over the admin role.

### Role provisioning paths

1. Approval RPCs — `user` → artist/vendor/sponsor/venue/crew/volunteer only.
2. `admin_set_user_role` (`roles.manage`).
3. `accept_account_invitation` — console roles fixed by the invitation.
4. Bootstrap by direct SQL / Table Editor (`supabase/README.md` §2) — the guard lets non-API (no JWT) writes through.

---

## 9. Triggers

125 triggers (123 on public tables + 2 on `auth.users`) using 64 trigger functions (62 attached, 2 orphaned). Since 0035 §7a every trigger function is revoked from public, anon and authenticated; later ones (0039/0040/0047/0049) revoke explicitly.

| Group | Trigger functions | Effect |
|---|---|---|
| Identity | `handle_new_user` (auth.users insert), `sync_profile_email` (auth.users email update) | Create profile with `TS-xxxxxxxx` passport; mirror auth email |
| Role escalation | `prevent_role_self_escalation` (profiles) | API callers cannot change own role/active (except accepting own invitation); `user` → partner roles needs `applications.review`; anything else needs `roles.manage` |
| Profile identity | `guard_profile_identity` | id, email, passport_id, member_since, created_at immutable via API |
| Applications | `guard_artist_self_edit` (0040), `prevent_artist_status_self_escalation` (0003), `guard_application_start` (0035), `guard_duplicate_application` (advisory lock per user), `guard_crew_application_insert`, `guard_artist_application`, `move_review_notes`, `sync_artist_application_status`, `artists_assign_slug` | Application integrity |
| Media and assets | `guard_artist_media`, `guard_artist_availability`, `stamp_asset_review`, `stamp_deliverable_completion`, `guard_sponsor_tier`, `partner_assign_slug` | No self-approval; immutable reviewed fields; slug uniqueness |
| Ops validation | `guard_event_assignment_response`, `guard_event_task_status`, `validate_event_assignment`, `validate_event_task`, `validate_event_requirement`, `validate_event_timezone`, `guard_temporary_access`, `guard_assignment_request_artist`, `guard_conversation_admin_participant`, `person_notes_guard`, `prevent_event_delete_with_bookings` | Field-level write guards |
| Content | `content_guard_publish` | Publishing needs `content.publish`; stamps `published_at`, `updated_by` |
| Pricing | `enforce_ticket_type_price` (≥ ₹1), `seed_event_ticket_type` (GA tier on event insert), `sync_event_from_price`, `touch_ticket_type`, `touch_payment_updated_at` | |
| Availability and waitlist | `availability_signal_trigger` (events, bookings, ticket types, waitlist), `waitlist_on_booking_release`, `waitlist_on_capacity_change` | Realtime bump; offer engine on seat release |
| Audit | `audit_row_change(tag)` on 17 tables, `audit_booking_system_change`, `audit_logs_block_mutation` | Append-only audit |
| Notifications | `notify_on_*` (application, application_decision, enquiry_received, announcement, assignment, assignment_schedule, artist_schedule, booking_request, document, event_artist, event_artist_removed, event_change, event_publish, invoice, media_review, requirement, sponsor_asset, task), `on_message_created` | Fan-out via `notify()` |
| Timestamps | `set_updated_at` | On 24 tables |
| **Orphaned** | `flag_late_payment` (trigger dropped 0026:348), `prevent_artist_media_self_approval` (replaced 0020) | Dead code |

---

## 10. Storage buckets

| Bucket | Public | Limits | Insert | Read | Update / delete | Path convention |
|---|---|---|---|---|---|---|
| `artist-avatars` (0013) | **public** | 5 MB, images (0029) | authenticated owner of `artists.id` = first folder (0022) | public URL; owner | owner update/delete; admin all | `<artist_id>/…` |
| `artist-media` (0013) | private | 50 MB; audio/video/image/pdf (0029) | owner of `<artist_id>/…`; applicant into `applications/<uid>/…` while an application is open (0041) | owner, admin, `entities.manage`; `applications.view` for `applications/`; anon+authenticated if `is_public_artist_media(name)` (0046) | owner delete; applicant delete while open; admin all | `<artist_id>/…`, `applications/<user_id>/…` |
| `artist-documents` (0033) | private | 25 MB; pdf, images, docx | owner of `<artist_id>/…` (0036) | owner; `entities.manage` | owner delete | `<artist_id>/…` |
| `content-media` (0028; private since 0029) | private | 50 MB; image/video | `content_can(create/edit, media/tv/diary)` or `content.manage_sessions` + `content.edit` | anon+authenticated if `content_media_is_public(name)`; console content perms or `events.manage` | `content_can(edit/delete …)` | free-form |
| `event-documents` (0020) | private | 25 MB; office/pdf/image/zip | `can_write_event_file(name)` | `can_read_event_file(name)` | delete `events.manage` | `events/<event_id>/…` |
| `sponsor-assets` (0020) | private | 25 MB; image/svg/pdf/ai/eps/zip | active sponsor, folder = own uid | own folder or `entities.manage` | delete `entities.manage` or own unreviewed (0041) | `<sponsor_uid>/…` |
| `partner-avatars` (0047) | **public** | **5 MB; jpeg/png/webp/gif/avif — no SVG** | any authenticated user, folder = own uid | public URL | self update/delete; admin all (`is_admin`) | `<uid>/…` |

`partner-avatars` originally had no size or MIME limit; the audit flagged it and **0047 was fixed before production apply** (`0047_partner_profiles.sql:143–146`, `on conflict … do update` so a re-run also corrects an existing bucket). Residual: upload is still open to any signed-in account, not only approved partners (LOW, see [07](07-authentication-and-security.md#vulnerability-register)). Private buckets are read through signed URLs (`createSignedUrls(…, 3600)` in `src/lib/contentService.js`; `src/lib/storage.js`).

---

## 11. pg_cron, queues and realtime

| Item | Definition | Notes |
|---|---|---|
| `tangy-platform-jobs` | `*/5 * * * *` → `select public.run_platform_jobs()` (0020:2020–2027) | Created if pg_cron is available; otherwise a NOTICE asks for an external scheduler. Resolves to `run_platform_jobs(p_source text default 'scheduler')` since 0029 (zero-arg version dropped). |
| `tangy-log-expired-access` | `*/5 * * * *` → `select public.log_expired_access()` (0018:1055–1060) | Only if pg_cron is already installed. |
| `run_platform_jobs(text)` | latest 0034:1174 | Single-flight `pg_try_advisory_xact_lock(hashtext('tangy.run_platform_jobs'))`; runs 8 jobs: `expire_stale_bookings`, `expire_waitlist_offers`, `expire_booking_requests`, `send_event_reminders`, `notify_overdue_tasks`, `notify_expiring_access`, `log_expired_access`, `send_availability_reminders`; logs to `platform_job_runs`. |
| `email_outbox` | 0020 | `notify()` inserts with `dedupe_key` (`on conflict do nothing`) → `send-notification-emails` calls `claim_email_batch(n)` (queued → sending, reclaim after 10 min, attempts+1, `FOR UPDATE SKIP LOCKED`) → Resend → `complete_email` (sent / requeue / failed at 5). |
| `application_notifications` | 0015 | Drained by `send-approval-email`. |
| Realtime `supabase_realtime` | `conversations`, `messages` (0008), `notifications` (0018), `event_availability_signal` (0029) | Realtime respects RLS; the availability signal carries only a version. |
| Read-only ops checks | `supabase/ops/scheduled_jobs_and_email.readonly.sql`, `payments_and_webhooks.readonly.sql`, `schema_fingerprint.readonly.sql` | Single SELECTs; no PII or cron command text. |

Pipeline diagram: [04 §10](04-backend-architecture.md#10-background-work-pg_cron-jobs-and-the-email-outbox).

---

## 12. Critical transaction flows

### 12.1 Pending hold — `create_pending_booking` (0038; service_role via `razorpay-create-order`, `p_user_id` from the verified JWT)

1. Validate attendee names (`valid_attendee_names`).
2. **`pg_advisory_xact_lock(hashtext('tangy.booking_hold'), hashtext(user_id))`** — serialise checkouts per account.
3. `expire_stale_bookings()` — release lapsed holds first.
4. **`SELECT … FROM events … FOR UPDATE`** — serialise capacity decisions per event.
5. Refuse if closed (`event_booking_closed`: past in local time or `status='past'`) → `EVENT_CLOSED`.
6. If the account's pending hold has a payment in progress (payment id set, or payment_status not created/failed) → `HOLD_IN_PROGRESS`; otherwise lock that hold `FOR UPDATE`.
7. With `p_details`: quantity bounds; active ticket type; per-type capacity (excluding own hold); **server price via `booking_quote`** (ignores `p_amount`); validate answers, instagram, notes, collab interests.
8. Idempotent refresh: identical existing hold with an order id → return it unchanged.
9. Rate limit: bookings in the last `bookings.hold_rate_window_minutes` vs `bookings.hold_rate_limit` → `RATE_LIMITED`.
10. Supersede: existing hold → `expired`, audit `booking.superseded` (0037:192).
11. Lock the caller's live waitlist offer `FOR UPDATE`; offered seats are reserved for the holder.
12. Capacity: `sum(pending+confirmed) + held offers (excluding own) + qty ≤ capacity`, else `SOLD_OUT`.
13. Insert booking (pending); offer → `converted`, `waitlist_entry_id` linked (audited).
14. Backstops: `bookings_one_active_hold`, `registration_code` unique, CHECKs; availability signal bumped by trigger.

### 12.2 Settlement — `settle_payment(order_id, payment_id, amount_paise, source)` (0027:440+; service_role from verify and webhook)

```mermaid
flowchart TD
  S["settle_payment called"] --> F["find booking by razorpay_order_id"]
  F -->|"none"| NF["return not_found"]
  F --> L["lock event FOR UPDATE then booking FOR UPDATE"]
  L --> C{"booking confirmed?"}
  C -->|"yes"| AC["return already_confirmed"]
  C -->|"no"| R{"anomaly?"}
  R -->|"amount mismatch, cancelled or refunded, late without seats, unexpected state"| NR["payment_status needs_review, audit, notify payments.view"]
  NR --> RNR["return needs_review"]
  R -->|"pending, or expired or failed with seats free"| OK["status confirmed, captured, signature verified"]
  OK --> T["confirm_booking_and_issue_tickets"]
  T --> LATE{"was late?"}
  LATE -->|"yes"| AUD["audit payment.late_accepted"]
  LATE -->|"no"| RC["return confirmed"]
  AUD --> RC
```

Lock order (event → booking) matches checkout, preventing deadlocks. Webhook idempotency is additionally enforced by `payment_webhook_events.event_id UNIQUE`. Known gap: a late payment on a hold that was **superseded** by a newer checkout of the same account is accepted if seats are free (H-01 in [07](07-authentication-and-security.md#vulnerability-register)).

### 12.3 Ticket issuance — `confirm_booking_and_issue_tickets(booking_id)` (0023; service_role)

1. Lock booking `FOR UPDATE`; set confirmed if not already.
2. Only if no tickets exist, insert `quantity` tickets: `ticket_number = <registration_code>-NN` (unique), `token = encode(gen_random_bytes(20),'hex')` (unique), `attendee_name = attendee_names[i]`.
3. Return tickets (idempotent). `bookings.group_token` is the party credential for group check-in.

### 12.4 Check-in — `check_in_ticket(token, event_id, method, notes, attendee_ids[], preview)` (0023; authenticated)

1. Authorise: `checkin.perform` or `has_active_access(event,'checkin')`; expired grant → `access_expired` (logged).
2. Method qr/manual (`checkin.allow_manual` can disable manual); `can_checkin_event(event)` else `not_assigned`.
3. **Ticket by token `FOR UPDATE`** → wrong event / cancelled / booking not confirmed / already checked in (returns who and when) → insert `checkins`, ticket `checked_in`.
4. Else **booking by `group_token` `FOR UPDATE`** (group): `preview=true` returns attendees; otherwise selected `attendee_ids` must be distinct, belong to the booking and be locked `FOR UPDATE` while `valid` → one `checkins` row each with a shared `batch_id`.
5. `audit_write('checkin.scan' | 'checkin.manual', …)`.
6. Backstop: `checkins_ticket_id_key` UNIQUE — a ticket can never be checked in twice.

### 12.5 Waitlist offers (0027/0044)

1. **Join** (`join_waitlist`): active profile; event `FOR UPDATE`; refuse closed/draft/cancelled; quantity bounds; `SEATS_AVAILABLE` if seats free and nobody waits; insert `waiting` (`queue_no` order, `waitlist_one_active_per_user`); notify position.
2. **Offer engine** (`offer_waitlist_seats`): event `FOR UPDATE`; expire lapsed offers; `free = capacity − (pending+confirmed) − held offers`; iterate waiting by `queue_no` `FOR UPDATE` — `strict_order` stops at the first party that does not fit, `first_fit` skips it; each offer → `offered`, `offer_expires_at = now + waitlist.offer_hold_minutes` (default 120); notify + audit.
3. **Engine triggers:** booking leaves pending/confirmed (`bookings_release_to_waitlist`); capacity increase (`events_capacity_to_waitlist`); `leave_waitlist` of an offer; `admin_remove_waitlist_entry`, `admin_offer_waitlist`; `expire_waitlist_offers` job (`SKIP LOCKED`).
4. **Conversion:** holder's checkout (§12.1 steps 11/13) sets `converted`.

### 12.6 Approval and role provisioning

* **Legacy forms** (`artists`, `collaborations`, `crew_applications`): insert under RLS (`user_id = auth.uid()`) → triggers force `pending`, block duplicates (advisory lock), send receipt, alert reviewers → `approve_*` (guard `applications.review`) locks the row `FOR UPDATE`, allows only pending → approved → upserts the role profile (`ON CONFLICT DO NOTHING`) and `update profiles set role=… where role='user'` (never downgrades or touches console roles) → volunteers with `event_id` get a confirmed `event_assignments` row → `application_notifications` row (unique), notify, audit.
* **New artist application:** `artist_applications` draft (guarded) → `submit_artist_application` sets GUC `tangy.application_rpc=on`, creates/updates the linked `artists` row (pending) → `review_artist_application` → approve/reject delegate to the legacy functions → `artists_sync_application` keeps statuses aligned.
* **Console roles:** invitation only (`create_account_invitation` → `accept_account_invitation`: email match, sha-256 hashed single-use token, rank must increase) or `admin_set_user_role`.

### 12.7 Refunds and cancellations

* `admin_cancel_booking`: `bookings.manage` + reason → booking `FOR UPDATE`, pending/confirmed only, refused if any ticket checked in → booking cancelled (who/when/reason), valid tickets cancelled, audit → `bookings_release_to_waitlist` offers freed seats.
* `admin_record_refund`: `bookings.manage` + `payments.view`, reason + Razorpay refund reference → only paid online bookings → `refunded`, tickets cancelled, audit. **Money is refunded in the Razorpay dashboard; the DB only records it.** The webhook mirrors `refund.processed` into `refunded_amount`.
* `admin_cancel_ticket`: one valid ticket → cancelled, audit.
* `expire_stale_bookings`: unpaid non-comp holds past timeout → `expired`, audit, notify.
* `admin_create_comp_booking`: capacity-checked under event lock.
* Event deletion blocked when bookings exist (`prevent_event_delete_with_bookings`).

### Concurrency controls summary

| Control | Instances |
|---|---|
| Advisory locks | per-account booking hold; per-user application insert; per artist-day line-up (`lock_artist_day`); per user+event temporary grant; single-flight job runner |
| Row locks | event `FOR UPDATE` on every capacity decision (checkout, settlement, waitlist, comp); booking/ticket `FOR UPDATE` in settlement, issuance, check-in |
| `SKIP LOCKED` | outbox claim; offer expiry |
| Unique backstops | `bookings_one_active_hold`; `bookings.registration_code`, `bookings.group_token`; `tickets.token`, `tickets.ticket_number`; `checkins.ticket_id`; `waitlist_one_active_per_user`; `payment_webhook_events.event_id`; `email_outbox.dedupe_key`; `application_notifications(source_table, source_id, notification_type)`; `assignment_requests_active_unique`; `artists_user_id_unique`; `artist_applications.user_id`; `access_requests_one_pending_idx`; `account_invitations_one_open` |

---

## 13. Entity-relationship diagrams

`auth_users` stands for Supabase's `auth.users`. Attributes shown are the keys and the most important columns only; see §5 for full detail.

### 13.1 Identity, roles and applications

```mermaid
erDiagram
  auth_users ||--|| profiles : "has profile"
  profiles ||--o| vendor_profiles : "vendor"
  profiles ||--o| sponsor_profiles : "sponsor"
  profiles ||--o| venue_profiles : "venue host"
  profiles ||--o| volunteer_profiles : "volunteer"
  profiles ||--o| crew_profiles : "crew"
  profiles }o--o{ role_permissions : "role grants"
  auth_users ||--o{ account_invitations : "invites or accepts"
  auth_users ||--o| artists : "owns artist row"
  auth_users ||--o| artist_applications : "applies"
  artists |o--o| artist_applications : "linked"
  auth_users ||--o{ collaborations : "applies"
  auth_users ||--o{ crew_applications : "applies"
  auth_users ||--o{ private_enquiries : "submits"
  auth_users ||--o{ contact_enquiries : "submits"
  profiles ||--o{ person_notes : "is subject of"
  auth_users ||--o{ saved_artists : "saves"
  artists ||--o{ saved_artists : "saved"
  profiles ||--o| notification_preferences : "prefs"

  profiles {
    uuid id PK
    user_role role
    boolean is_active
    text email
  }
  role_permissions {
    user_role role PK
    text permission PK
  }
  account_invitations {
    uuid id PK
    text email
    user_role role
    text token_hash
  }
  artists {
    uuid id PK
    uuid user_id FK
    application_status status
    text slug
  }
  artist_applications {
    uuid id PK
    uuid user_id FK
    uuid artist_id FK
    text status
  }
  collaborations {
    uuid id PK
    uuid user_id FK
    collaboration_type type
    application_status status
  }
  crew_applications {
    uuid id PK
    uuid user_id FK
    uuid event_id FK
    text category
  }
  person_notes {
    uuid id PK
    uuid subject_id FK
    uuid author_id FK
    text body
  }
  saved_artists {
    uuid user_id PK
    uuid artist_id PK
  }
```

### 13.2 Events, booking, tickets, check-in, payments and waitlist

```mermaid
erDiagram
  venues ||--o{ events : "hosts"
  events ||--o{ event_ticket_types : "priced as"
  events ||--o{ bookings : "booked in"
  auth_users ||--o{ bookings : "makes"
  bookings ||--o{ tickets : "issues"
  events ||--o{ tickets : "admits to"
  tickets ||--o| checkins : "checked in by"
  bookings ||--o{ checkins : "party"
  events ||--o{ waitlist : "queues"
  waitlist |o--o| bookings : "converts to"
  events ||--o| event_availability_signal : "signals"
  events ||--o{ temporary_access : "grants"
  profiles ||--o{ temporary_access : "volunteer"
  access_requests |o--o| temporary_access : "fulfilled by"
  programmes ||--o{ programme_events : "lists"
  events ||--o{ programme_events : "listed in"
  events ||--o{ event_reminders_sent : "reminded"

  events {
    uuid id PK
    uuid venue_id FK
    date event_date
    int capacity
    text status
  }
  event_ticket_types {
    uuid id PK
    uuid event_id FK
    text code
    int price
  }
  bookings {
    uuid id PK
    uuid user_id FK
    uuid event_id FK
    booking_status status
    text razorpay_order_id
    text group_token
  }
  tickets {
    uuid id PK
    uuid booking_id FK
    uuid event_id FK
    text token
    text status
  }
  checkins {
    uuid id PK
    uuid ticket_id FK
    uuid booking_id FK
    uuid batch_id
  }
  waitlist {
    uuid id PK
    uuid event_id FK
    uuid user_id FK
    text status
    bigint queue_no
  }
  payment_webhook_events {
    uuid id PK
    text event_id
    boolean processed
  }
  temporary_access {
    uuid id PK
    uuid user_id FK
    uuid event_id FK
    timestamptz expires_at
  }
  access_requests {
    uuid id PK
    uuid user_id FK
    uuid grant_id FK
    text status
  }
```

`payment_webhook_events` has no FK; it links to `bookings` logically through the Razorpay order id in its payload.

### 13.3 Artists, line-up and content CMS

```mermaid
erDiagram
  events ||--o{ event_artists : "line-up"
  artists ||--o{ event_artists : "performs"
  event_artists ||--o| event_artist_details : "logistics"
  events ||--o{ assignment_requests : "requests"
  artists ||--o{ assignment_requests : "receives"
  conversations |o--o{ assignment_requests : "discussed in"
  artists ||--o{ artist_availability : "declares"
  artists ||--o{ artist_media : "uploads"
  artists ||--o{ artist_documents : "files"
  artists ||--o| artist_private_profiles : "private"
  artists ||--o| artist_admin_notes : "team notes"
  gallery_albums ||--o{ gallery_photos : "contains"
  events |o--o{ tv_videos : "recorded"
  events |o--o{ diary_posts : "written about"
  events |o--o{ gallery_albums : "photographed"

  event_artists {
    uuid event_id PK
    uuid artist_id PK
  }
  event_artist_details {
    uuid event_id PK
    uuid artist_id PK
    timestamptz performance_start
    int fee_amount
  }
  assignment_requests {
    uuid id PK
    uuid session_id FK
    uuid artist_id FK
    assignment_status status
  }
  artist_availability {
    uuid id PK
    uuid artist_id FK
    date date
    text status
  }
  artist_media {
    uuid id PK
    uuid artist_id FK
    text storage_path
    text status
    boolean show_on_profile
  }
  artist_documents {
    uuid id PK
    uuid artist_id FK
    text kind
  }
  tv_videos {
    uuid id PK
    text slug
    text status
  }
  diary_posts {
    uuid id PK
    text slug
    text status
  }
  gallery_albums {
    uuid id PK
    text slug
    text status
  }
  gallery_photos {
    uuid id PK
    uuid album_id FK
    text image_url
  }
```

### 13.4 Partners, operations, messaging, notifications and audit

```mermaid
erDiagram
  events ||--o{ event_assignments : "team"
  profiles ||--o{ event_assignments : "assigned"
  event_assignments |o--o{ event_tasks : "tasks"
  events ||--o{ event_tasks : "event tasks"
  sponsor_profiles ||--o{ sponsor_deliverables : "owes"
  profiles ||--o{ sponsor_assets : "submits"
  profiles ||--o{ partner_invoices : "billed"
  events ||--o{ event_requirements : "needs"
  profiles ||--o{ event_requirements : "asked of"
  events ||--o{ event_documents : "shares"
  events |o--o{ announcements : "scoped"
  conversations ||--o{ conversation_participants : "members"
  conversations ||--o{ messages : "contains"
  conversations ||--o{ message_read_states : "read marks"
  profiles ||--o{ notifications : "receives"
  profiles ||--o{ email_outbox : "emailed"

  event_assignments {
    uuid id PK
    uuid event_id FK
    uuid assignee_id FK
    text assignee_role
  }
  event_tasks {
    uuid id PK
    uuid event_id FK
    uuid assignment_id FK
    text status
  }
  sponsor_assets {
    uuid id PK
    uuid sponsor_id FK
    text storage_path
    text status
  }
  partner_invoices {
    uuid id PK
    uuid partner_id FK
    text invoice_number
    text status
  }
  conversations {
    uuid id PK
    uuid created_by FK
    uuid external_user_id FK
    text conversation_type
  }
  messages {
    uuid id PK
    uuid conversation_id FK
    uuid sender_id FK
    text content
  }
  notifications {
    uuid id PK
    uuid user_id FK
    text type
    timestamptz read_at
  }
  email_outbox {
    uuid id PK
    uuid user_id FK
    text status
    text dedupe_key
  }
  audit_logs {
    bigint id PK
    uuid actor_id
    text action
  }
  system_settings {
    text key PK
    jsonb value
  }
  platform_job_runs {
    bigint id PK
    text source
    boolean skipped
  }
```

`audit_logs`, `system_settings`, `platform_job_runs` and `_security_0035_function_acl` deliberately have no FKs.

---

## 14. Migration management

| Aspect | Practice | Location |
|---|---|---|
| Source of truth | 49 ordered SQL files, each wrapped in `begin; … commit;` | `supabase/migrations/0001_schema.sql` … `0049_person_notes.sql` |
| Application | **By hand** in the Supabase SQL editor, one file per run, in order. No `supabase db push`, no migration history table. | `supabase/README.md`, `docs/OPERATIONS.md` |
| Production state | 0049 (user-reported 2026-12-10); 0004 seed never applied; 0037–0045 applied by hand 2026-10-06 | `docs/OPERATIONS.md`, `PRODUCTION_STATUS.md` |
| Preflight / postcheck | Read-only preflight must end `SAFE TO APPLY`; apply; postcheck must end `APPLIED CORRECTLY`. 22 files (0035, 0037–0049, plus `0037-0044_production_preflight.readonly.sql`) | `supabase/preflight/` |
| Rollbacks | 33 hand-written `*.down.sql` (0017–0049), run in reverse order; 0019 is a no-op (enum values cannot be dropped); several drop data (0020, 0023, 0024) — export first | `supabase/rollbacks/` |
| Rehearsal | 0046–0049: preflight → apply → postcheck → full rollback → re-apply → DB suites pass with `PGTZ=Asia/Kolkata` | brief / `supabase/README.md` |
| Uncommitted | `supabase/preflight/0046–0049_*`, `supabase/rollbacks/0046–0049_*.down.sql` and the 0047 storage-limit change are not yet committed | `git status` |
| Production bootstrap | Seedless copies for an empty production DB: 42 byte-identical files + `0017_admin_system.production.sql`, `0028_content_cms.production.sql` (seed rows stripped); 0004 excluded; `SHA256SUMS`; `checks/production_inventory.readonly.sql`; validated by `scripts/test-production-bootstrap.sh`. Covers 0001–0045. | `supabase/production-bootstrap/` |
| Schema equality | `supabase/ops/schema_fingerprint.readonly.sql` (prod) vs `scripts/schema-fingerprint.sh` (expected) compared by `scripts/compare-schema-fingerprint.mjs` → `SCHEMA MATCHES` or a diff | `supabase/ops/`, `scripts/` |
| Demo seeds | Local-only fictional data (ids `de300000-…`, `@demo.tangy.local`): `demo_seed.sql`, `demo_seed_artist_portal.sql`, `demo_seed_history.sql`, `demo_seed_workflow.sql`, `demo_remove.sql`. Not part of the schema; `scripts/demo-data.sh` | `supabase/demo/` |
| Tests | 35 `*.test.sql` suites (RLS, pricing, holds, settlement, waitlist, check-in, storage, CMS, invitations, person notes…) run by `scripts/test-db.sh` (Docker Supabase) or `scripts/test-db-local.sh` (plain PG16 + `tests/local/supabase_shim.sql`); also `scripts/test-concurrency.sh`, `test-pending-holds-concurrency.sh`, `test-fresh-db.sh`, `test-migration-safety-0035.sh`. **Not run in CI** (no CI exists). | `supabase/tests/`, `scripts/` |
| Known test flake | `admin_system`, `named_group_checkin`, `operations_platform` fail between 18:30–24:00 UTC (events seeded at UTC `current_date` vs 0038 Asia/Kolkata cutoff). Run with `PGTZ=Asia/Kolkata`; no script sets it. | `supabase/tests/*.test.sql`, 0038:37 |
| Shim warning | `tests/local/supabase_shim.sql` emulates Supabase roles/default privileges and must never run against hosted Supabase | `supabase/tests/local/` |

---

## 15. Database findings

Consolidated with application findings in the [vulnerability register](07-authentication-and-security.md#vulnerability-register). No CRITICAL database issue was found; earlier criticals (self-confirming bookings, self role escalation, anonymous inserts, staff global access) were fixed in 0016, 0017, 0025, 0035.

| Sev | Finding | Evidence |
|---|---|---|
| HIGH | Late payment of a superseded hold is confirmed if seats are free → second confirmed booking | 0037:192; 0027:470–474 |
| MEDIUM | Dual authorisation layer (38 legacy policies ignore the permission matrix) | 0002:30–94, 0006, 0011, 0012, 0013, 0015, 0017:75 |
| ~~MEDIUM~~ Fixed | `partner-avatars` unrestricted — fixed in 0047 before production apply (5 MB, images, no SVG) | 0047:143–146 |
| LOW | `partner-avatars` upload open to any authenticated account (not just partners) | 0047:149–150 |
| LOW | `event_member_kind(p_event_id, p_uid)` anon-executable with no check on `p_uid` | 0018:125, 0018:1740, 0035:252–283 |
| LOW | `setting_number` and `is_private_conversation` unguarded, anon-executable | 0020:44; 0034:963 |
| LOW | 99 SD RPCs (incl. admin writes) executable by anon; safe only because each checks internally | 0035:267–283 |
| LOW | Role/active changes via direct `profiles` PATCH bypass `admin_set_user_role` auditing (no audit trigger on `profiles`) | 0002:31; 0030:294–330 |
| LOW | `bookings.razorpay_order_id` not unique | 0007:16 |
| LOW | `event_artists` public `using (true)` exposes line-up ids of draft events | 0002:51 |
| INFO | Re-joining a waitlist fails: 0001 `unique (event_id, email)` never dropped | 0001:124; 0044:47 |
| INFO | 32 invoker functions lack `search_path` (caller rights, low risk) | parser |
| INFO | Owner-rights views bypass base RLS by design; projections/masking verified | 0024:246–286, 0042, 0045:40, 0046, 0047 |
| INFO | PII concentration in `payment_webhook_events.payload`, `email_outbox`, `audit_logs.metadata` (incl. full `person_notes` bodies) | 0007:34, 0020, 0049 |
| INFO | Artist-application guard trusts GUC `tangy.application_rpc` (PostgREST cannot set it) | 0033:216 |
| INFO | Orphaned trigger functions `flag_late_payment`, `prevent_artist_media_self_approval` | 0026:348, 0020 |
