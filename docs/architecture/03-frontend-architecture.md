# 03 — Frontend Architecture

Tangy World's frontend is a single-page application. It uses React 19.2, Vite 8.1 (Rolldown), React Router 7.18 with declarative `<BrowserRouter>` and `<Routes>` (no data router), Tailwind 4, supabase-js 2.112 and GSAP with Lenis. There is no backend of our own between the browser and Supabase. Feature modules call Supabase directly (PostgREST tables and views, Postgres RPCs, Storage, Realtime and Edge Functions) with the user's JWT. Row Level Security and SECURITY DEFINER RPCs are the real security boundary; route guards in the browser only decide what to render. One bundle serves four products: the public site, account and partner portals, the artist portal, and the staff console with its QR check-in terminal. A build-time `LAUNCH_MODE` flag (on by default) currently replaces booking, accounts and portals with "Coming soon" pages.

Last verified: 2026-12-10 against branch feature/performance-seo-analytics

**Contents**
1. [Entry points and bootstrapping](#1-entry-points-and-bootstrapping)
2. [Frontend architecture diagram](#2-frontend-architecture-diagram)
3. [Complete route map](#3-complete-route-map)
4. [Layouts and page hierarchy](#4-layouts-and-page-hierarchy)
5. [Component organisation](#5-component-organisation)
6. [State management](#6-state-management)
7. [Client authentication](#7-client-authentication)
8. [API communication patterns](#8-api-communication-patterns)
9. [Error handling](#9-error-handling)
10. [Lazy loading and performance](#10-lazy-loading-and-performance)
11. [SEO and meta](#11-seo-and-meta)
12. [Accessibility status](#12-accessibility-status)
13. [Mock, demo and legacy inventory](#13-mock-demo-and-legacy-inventory)
14. [Notable findings](#14-notable-findings)

Related: [API documentation](06-api-documentation.md) · [Data flow and sequence diagrams](11-data-flow-and-sequence-diagrams.md) · [Database architecture](05-database-architecture.md)

> **Operational state on 2026-12-10, read first.**
> - **Hosting.** Vercel builds from GitHub `komalrubyjane/tangy-world`: `main` goes to production and other branches get previews. The 2026-10-04 production deploy of `main` HEAD `cbd1151` **failed**. The last successful production deploy is `e491d04` (2026-10-04). `docs/RECOVERY.md` and `PRODUCTION_STATUS.md` say the public domain may be serving the old prototype (`tangy-two.vercel.app`, repo `komalrubyjane/tangy`). That is **unverified**.
> - **This branch is not deployed.** It is pushed to `TangySessions/tangy-sessions` (PR #1), and that repo has no deploy and no CI. Everything described here, including the console features added in `aa86d50`, `55bba9d`, `cca1bc7` and `b5f55ca`, therefore lives only in this branch.
> - **AWS is planned.** A move to AWS (Amplify, or S3 + CloudFront) is planned "within days". `amplify.yml`, `customHttp.yml`, `deploy/aws/*` and `docs/AWS_DEPLOYMENT.md` exist on this branch.
> - **`LAUNCH_MODE` is ON by default** (`src/config/launch.js`: `VITE_TEMPORARY_LAUNCH !== 'false'`).
> - **Database.** The user reports that migrations 0046–0049 were applied to production Supabase on 2026-12-10. Production was at 0045 before that.
> - **Edge Functions.** None of the 7 is deployed (all returned 404 on 2026-11-11), and the Razorpay, Resend and cron secrets are not set.

---

## 1. Entry points and bootstrapping

### 1.1 `index.html`

- **Head.** It holds the default `<title>`, description, Open Graph and Twitter tags, the web manifest and the icons.
- **Fonts.** One Google Fonts request loads Anton, Caveat, Cormorant, DM Mono, DM Sans and Oswald.
- **Hero preload.** `<link rel="preload">` fetches the hero image `/media/opt/performer-6-main.webp` with `fetchpriority=high`.
- **Mount point.** It mounts `#root` and loads `/src/main.jsx` as a module.
- **Build-time rewrite.** The Vite plugin `seo-plugin.js` rewrites this head at build time (see §11).

### 1.2 `src/main.jsx`, in execution order

| # | Step | Why |
|---|---|---|
| 1 | `import './styles/globals.css'` | Global Tailwind 4 layer and design tokens. |
| 2 | `startMonitoring()` (`src/monitoring/index.js`) | It dynamically imports `sentry.js` and/or `rum.js`, but only when `VITE_SENTRY_DSN` / `VITE_AWS_RUM_*` pass validation in `src/monitoring/config.js`. Errors reported before those chunks arrive are queued (at most 20). A site without monitoring configured never downloads either SDK. |
| 3 | `window.addEventListener('vite:preloadError', …)` → `reloadOnceForNewVersion()` (`src/monitoring/chunkReload.js`) | A tab left open across a deployment asks for chunk hashes that no longer exist. The page reloads once to pick up the new build. |
| 4 | `createRoot(root, { onCaughtError })` | Errors caught by any boundary other than `AppErrorBoundary` are reported with a truncated component stack. `AppErrorBoundary` reports its own errors. |
| 5 | Render `<StrictMode><AppErrorBoundary><App/></AppErrorBoundary></StrictMode>` | One app-wide error boundary (see §9). |
| 6 | `setTimeout(clearChunkReloadFlag, 10000)` | Once the app has run for 10 s, a later chunk error means a new deployment, not a reload loop. |

### 1.3 Provider order in `src/App.jsx`, outermost first

```
AudioProvider            src/audio/AudioContext.jsx
 └ UserAuthProvider       src/context/UserAuthContext.jsx       (Supabase session + profiles row)
   └ DemoAdminProvider    src/context/DemoAdminContext.jsx      (demo-only, inert in production)
     └ LenisProvider      src/components/layout/LenisProvider.jsx (Lenis + GSAP ScrollTrigger)
       └ CursorProvider   src/hooks/useCursor.jsx  + <CustomCursor/>
         └ BrowserRouter
            ├ ScrollToTop
            ├ GlobalOverlays   (GlobalDock, DevPortalStrip, TangyAssistantLauncher, AnnouncementCharacterOverlay; suppressed by path)
            ├ {TEAM_REVIEW_MODE && <ReviewStripMount/>}
            └ Suspense(fallback = RouteFallback "Loading…") → <Routes>
```

- **Eager homepage.** The homepage component `MainWorld` is defined in `App.jsx` and loaded eagerly. It contains `CurtainOverlay`, `Navbar`, `Menu`, `MicNavRail`, four museum modals and ten home sections (`Hero` … `Closing`), followed by `Footer`.
- **Everything else is lazy.** Every other page is loaded with `lazy()`.
- **Admin sessions are scoped.** `AdminSessionProvider` is not at the root. It is mounted by each staff surface (`AdminApp`, `StaffAuthGate`), so permission loading only happens on staff pages.

---

## 2. Frontend architecture diagram

```mermaid
flowchart TB
  HTML["index.html"] --> MAIN["src/main.jsx"]
  MAIN --> MON["Monitoring: Sentry and RUM lazy chunks"]
  MAIN --> CR["chunkReload: vite preloadError"]
  MAIN --> EB["AppErrorBoundary"]
  EB --> APP["App.jsx"]
  subgraph PROV["Providers"]
    AUD["AudioProvider"] --> UA["UserAuthProvider"] --> DA["DemoAdminProvider"] --> LEN["LenisProvider"] --> CUR["CursorProvider"]
  end
  APP --> AUD
  CUR --> RT["BrowserRouter + Suspense + Routes"]
  RT --> OV["GlobalOverlays: dock, assistant, announcements"]
  RT --> PUB["Public site pages"]
  RT --> ACC["Accounts and partner dashboards: held + ProtectedRoute"]
  RT --> ART["Artist portal: held + ArtistPortalShell"]
  RT --> ADM["Admin console: AdminSession + AdminGate + Guard"]
  RT --> CHK["Check-in: StaffAuthGate"]
  PUB --> LIB["src/lib: contentService, archiveService, bookingService, savedArtists"]
  PUB --> MOCK["src/services mocks + src/data/mock"]
  ACC --> PAPI["src/portal/portalApi.js"]
  ART --> AAPI["artist/portal/api.js + workspaceApi.js + authService.js"]
  ADM --> ADAPI["admin/api.js: rpc, list, friendlyError"]
  CHK --> CKS["lib/checkinService.js"]
  LIB --> SB["lib/supabaseClient.js"]
  PAPI --> SB
  AAPI --> SB
  ADAPI --> SB
  CKS --> SB
  UA --> SB
  SB --> SUPA[("Supabase: Auth, PostgREST + RLS, RPC, Storage, Realtime, Edge Functions")]
```

---

## 3. Complete route map

**Legend**

| Guard | Meaning | Source |
|---|---|---|
| public | No guard | — |
| **held** | `held(el, soon)` renders `<ComingSoonPage>` while `LAUNCH_MODE` is true. It is ON by default, so these routes currently show "Coming soon" in production builds. | `src/App.jsx` (`held`), `src/config/launch.js` |
| **PR** | `ProtectedRoute` checks login only. With no session it redirects to `/join/login?next=…`. It does no role check. | `src/components/auth/ProtectedRoute.jsx` |
| **Guard(perm)** | Admin route guard. It renders `<Forbidden/>` unless `can()` passes. `requires=[a,b]` means all are needed; `anyOf` means at least one. | `src/admin/AdminApp.jsx`, `src/admin/rbac.js` |
| **SAG(perm)** | `StaffAuthGate` = `AdminSessionProvider` + `AdminGate`, with a permission check. `allowedRoles` that include `staff` map to `checkin.perform`; otherwise to `operations.manage`. | `src/admin/StaffAuthGate.jsx` |
| Lazy | `lazy()` chunk (Y) or eagerly bundled (N). | |

**Totals:**
- `App.jsx` declares 136 `<Route>` elements. That includes 2 layout wrappers and `/team-demo`, which exists only in review builds.
- `AdminApp.jsx` declares 54.
- 25 routes are wrapped in `held`, and 18 in `ProtectedRoute` (all 18 are also held).

### 3.1 Public site

| Path | Component (file under `src/`) | Guard | Lazy |
|---|---|---|---|
| `/` | `MainWorld` (`App.jsx`) | public | N |
| `/about` | `AboutPage` (`pages/AboutPage.jsx`) | public | Y |
| `/about/why-tangy` · `/about/chronology` · `/about/team` · `/about/full-story` | `WhyTangyPage`, `ChronologyPage`, `TeamPage`, `FullStoryPage` (`pages/subsections/`) | public | Y |
| `/archive` | `ArchivePage` (`pages/ArchivePage.jsx`), static mock archive data | public | Y |
| `/archive/programmes` · `/archive/programmes/:slug` | `ProgrammesPage`, `ProgrammePage` (`pages/archive/ProgrammesPage.jsx`) | public | Y |
| `/archive/museum-timeline` · `/archive/past-memories` · `/archive/contact-sheets` | `MuseumTimelinePage`, `PastMemoriesPage`, `ContactSheetsPage` (`pages/subsections/`), mock data | public | Y |
| `/crew` | `CrewPage` | public | Y |
| `/crew/volunteer` · `/crew/production` · `/crew/stage-operations` | `VolunteerOpportunitiesPage`, `ProductionTeamPage`, `StageOperationsPage` | public | Y |
| `/crew/apply` · `/volunteer/apply` | `CrewApplyPage`, `VolunteerApplyPage`. The form is wrapped in `RequireAuthToApply`, which shows a "coming soon" panel in launch mode. | public (form held internally) | Y |
| `/collaborate` · `/collaborate/opportunities` | `CollaboratePage`, `CollaborateOpportunitiesPage` | public | Y |
| `/apply/vendors` · `/apply/sponsors` · `/apply/venue-host` · `/apply/host` | `VendorApplyPage`, `SponsorApplyPage`, `VenueHostApplyPage` (used twice) | public (form held internally) | Y |
| `/private-sessions` | `PrivateSessionsPage` | public | Y |
| `/private/gatherings` · `/private/corporate` · `/private/weddings` · `/private/heritage` | `pages/subsections/PrivateOfferingPage.jsx` exports | public | Y |
| `/diary` · `/diary/:slug` | `BlogsPage`, `DiaryPostPage` (`pages/content/`) | public | Y |
| `/diary/journal` · `/diary/stories` | `MuseumJournalPage`, `RecentStoriesPage` | public | Y |
| `/tv` · `/tv/:slug` | `TvPage`, `TvVideoPage` (`pages/content/TvPage.jsx`) | public | Y |
| `/gallery` · `/gallery/archive` · `/gallery/:album` | `GalleryPage`, `GalleryArchivePage`, `GalleryAlbumPage` | public | Y |
| `/artists` · `/artists/:slug` | `ArtistsIndexPage`, `ArtistPage` (`pages/content/`). Uses `public_artists` and `public_artist_media` (0046). | public | Y |
| `/partners` · `/partners/:kind/:slug` | `PartnersPage`, `PartnerPage` (`pages/content/`). Uses `public_partners` (0047). | public | Y |
| `/faq` | `FaqPage` | public | Y |
| `/contact` · `/contact/location` · `/contact/email` · `/contact/instagram` | `ContactPage`, `LocationPage`, `EmailDispatchPage`, `InstagramPage` | public (contact form held internally) | Y |
| `/inner-circle` | `InnerCirclePage` (its form is replaced with "coming soon") | public | Y |
| `/ai` | `AIAssistantPage`, a rule-based assistant (see §13) | public | Y |
| `/invitation` | `InvitationPage` (`pages/InvitationPage.jsx`), which accepts a staff invitation | public; RPCs check the session | Y |

### 3.2 Sessions and booking

| Path | Component | Guard | Lazy |
|---|---|---|---|
| `/sessions` | `SessionsPage`. In launch mode it renders `TemporarySession` (`components/launch/TemporarySession.jsx`) with a Google Form link. | public | Y |
| `/sessions/:sessionId` | `BookingPage` (`pages/BookingPage.jsx`), which is both the session page and the checkout | **held** ("Booking opens soon") | Y |
| `/sessions/concert-culture` | `ConcertCulturePage` | public | Y |
| `/sessions/calendar` | `SessionCalendarPage` | public | Y |
| `/sessions/waitlist` | `WaitlistPage` (`pages/subsections/`) | **held** | Y |
| `/sessions/archive` · `/sessions/archive/:slug` | `PreviousSessionsPage`, `PastSessionPage` (`pages/archive/`) | public | Y |

### 3.3 Accounts and patron Passport

| Path | Component | Guard | Lazy |
|---|---|---|---|
| `/join` | `JoinPage` (`pages/join/`) | held | Y |
| `/join/login` | `JoinLoginPage` (`EmailOtpAuth`, honours `?next=`) | held | Y |
| `/profile` | `ProfilePage` exported as `PassportProfilePage` (`pages/ProfilePage.jsx`) | held + PR | Y |
| `/dashboard` · `/dashboard/:tab` | `DashboardRedirect` (`components/auth/`). It forwards by `profiles.role`; otherwise it renders `PatronDashboard`. | held + PR | N (redirect component) |

### 3.4 Partner dashboards

These routes deliberately have no role restriction: a pending applicant (still `role='user'`) must be able to see their own application status. Each dashboard checks approval itself, and RLS is the boundary.

| Path(s) | Component (`pages/dashboards/`) | Guard | Lazy |
|---|---|---|---|
| `/vendor/dashboard[/:tab[/:sub]]` | `VendorDashboard` | held + PR | Y |
| `/sponsor/dashboard[/:tab[/:sub]]` | `SponsorDashboard` | held + PR | Y |
| `/venue/dashboard[/:tab[/:sub]]` | `VenueDashboard` | held + PR | Y |
| `/volunteer/dashboard[/:tab]` | `VolunteerDashboard` | held + PR | Y |
| `/crew/dashboard[/:tab]` | `CrewDashboard` | held + PR | Y |
| `/private/dashboard[/:tab]` | `PrivateDashboard` | held + PR | Y |

### 3.5 Artist area

| Path | Component | Guard | Lazy |
|---|---|---|---|
| `/artist` (layout) | `ArtistLayout` (`artist/layouts/ArtistLayout.jsx`): artist `AuthProvider` + `ArtistNavbar` + `<Outlet>` | public | Y |
| ↳ index | `ArtistsDirectoryPage` (`artist/pages/`) | public | Y |
| ↳ `login` | artist `LoginPage` (`EmailOtpAuth`) | held (bare) | Y |
| ↳ `profile/:id` | `ArtistDetailsPage` | public | Y |
| `/artist/apply` | `ApplyPage` (`artist/portal/pages/ApplyPage.jsx`), the 0033 multi-step application | held | Y |
| `/artist/application` | `ApplicationStatusPage` | held | Y |
| *(pathless layout)* | `ArtistPortalShell` (`artist/portal/ArtistPortalShell.jsx`). With no user it navigates to `/artist/login?next=`; when the status is not approved it navigates to `/artist/application`. | **held** | Y |
| ↳ `/artist/dashboard` | `PortalDashboardPage` | shell | Y |
| ↳ `/artist/dashboard/:tab` · `/:tab/:sub` | `LegacyArtistTab`, which redirects through `LEGACY_TAB` (`artist/portal/portalNav.js`) | shell | N |
| ↳ `/artist/sessions` · `/artist/sessions/:sessionId` | `SessionsPage`, `SessionDetailPage` (`artist/portal/pages/SessionsPage.jsx`) | shell | Y |
| ↳ `/artist/calendar` | `CalendarPage` (`artist/portal/pages/`) | shell | Y |
| ↳ `/artist/requests` · `/artist/requests/:requestId` | `RequestsPage`, `RequestDetailPage` | shell | Y |
| ↳ `/artist/availability` | `AvailabilityPage` | shell | Y |
| ↳ `/artist/media` · `/artist/media/:mediaId` | `MediaPage`, `MediaDetailPage` (`artist/pages/MediaPage.jsx`) | shell | Y |
| ↳ `/artist/messages` · `/artist/messages/:conversationId` | `MessagesPage` (`artist/portal/pages/InboxPages.jsx`) | shell | Y |
| ↳ `/artist/notifications` · `/artist/documents` · `/artist/settings` | `InboxPages.jsx` exports | shell | Y |
| ↳ `/artist/profile` | artist `ProfilePage` (`artist/pages/ProfilePage.jsx`) | shell | Y |

`src/artist/components/ArtistProtectedRoute.jsx` is not used anywhere; the shell replaced it.

### 3.6 Admin console: `/admin-portal/*` (`src/admin/AdminApp.jsx`)

**Wrapping order.** `/admin-portal/*` → lazy `AdminPage` (`pages/AdminPage.jsx`, which re-exports `AdminApp`) → `AdminSessionProvider` → `AdminGate` (needs `dashboard.view`) → `ToastProvider` → `AdminShell` → `Suspense(Skeleton rows=8)` → `Routes`.

**Launch mode.** None of these routes is held, so the console works in launch mode.

**Code splitting.** All 37 page components are `lazy()`.

| Sub-path | Page (`src/admin/pages/`) | Guard |
|---|---|---|
| *(index)* | `DashboardIndex` → legacy `?tab=` redirect via `LEGACY_TAB_ROUTES`, else `DashboardPage` | Guard(`dashboard.view`) |
| `applications` · `applications/:id` | `ApplicationsPage`, `ApplicationDetailPage` (bulk approve/reject) | Guard(`applications.view`) |
| `artists` | → `/admin-portal/people/artists` | redirect |
| `artists/applications` · `artists/applications/:id` | `ArtistApplicationsPage`, `ArtistApplicationDetailPage` | Guard(`applications.view`) |
| `artists/:id/*` | `ArtistRedirect` → `people/artists/:id/*` | redirect |
| `events` · `calendar` · `events/:id` · `events/:id/:tab` | `EventsPage`, `CalendarPage`, `EventDetailPage` | Guard(`events.view_all`) |
| `events/new` | `EventCreatePage` | Guard(`events.manage`) |
| `my-events` · `my-events/:id` · `event-info` | `MyEventsPage`, `StaffEventPage`, `MyEventsPage infoMode` | Guard(`events.view_assigned`) |
| `bookings` · `bookings/:bookingId` · `waitlist` | `BookingsPage`, `BookingDetailPage`, `WaitlistPage` | Guard(`bookings.view_all`) |
| `payments` · `payments/webhooks` | `PaymentsPage` | Guard([`bookings.view_all`, `payments.view`]) |
| `invoices` | `InvoicesPage` | Guard([`payments.view`, `bookings.manage`]) |
| `check-in` | → `/check-in` | Guard(`checkin.perform`) |
| `attendees` | `AttendeesPage` | Guard anyOf(`attendees.view_all`, `attendees.view_assigned`) |
| `check-ins` | `CheckInHistoryPage` | Guard(`checkin.history`) |
| `tasks` | `TasksPage` | Guard anyOf(`tasks.view_own`, `team.manage`) |
| `people` · `people/:kind` · `people/:kind/:id` · `people/artists/new` | `PeoplePage` | Guard(`entities.manage`) |
| `people/artists/:id` · `people/artists/:id/:tab` | `ArtistDetailPage` | Guard(`entities.manage`) |
| `reviews` · `reviews/:tab` | `ReviewsPage` (media and sponsor-asset curation) | Guard(`entities.manage`) |
| `team` | `TeamPage` | Guard(`team.manage`) |
| `users` | `UsersPage` | Guard anyOf(`users.manage`, `staff.invite`) |
| `users/:id` | `UserDetailPage` (`PersonOverview` + `PersonNotes`) | Guard(`users.manage`) |
| `content` | `ContentPage` | Guard anyOf(`content.manage`, `content.view`, `content.manage_sessions`) |
| `content/:section` · `content/:section/:item` | `ContentPage` | Guard anyOf(the three above + `events.manage`, `entities.manage`) |
| `announcements` | `StaffAnnouncementsPage` | Guard(`announcements.view`) |
| `reports` | `ReportsPage` | Guard(`reports.view`) |
| `audit` | `AuditLogsPage` | Guard(`audit.view`) |
| `settings` | `SettingsPage` | Guard(`settings.manage`) |
| `ai` | `AiPage` (planned feature, input disabled) | Guard(`ai.use`) |
| `messages` · `messages/:conversationId` | `MessagesPage` | Guard(`messages.manage`) |
| `volunteers` · `volunteers/:userId` | `VolunteersPage`, `VolunteerDetailPage` | Guard(`volunteers.manage`) |
| `roles` | `RolesPage` | Guard(`roles.manage`) |
| `notifications` · `notifications/settings` | `NotificationsPage` | Guard(`dashboard.view`) |
| `ops/waitlist` | → `/admin-portal/waitlist` | redirect |
| `ops/:section` | `OperationsPage` | Guard(`operations.manage`) |
| `*` | `NotFound` (`admin/ui.jsx`) | — |

### 3.7 Staff tools outside `/admin-portal`

| Path | Component | Guard | Lazy |
|---|---|---|---|
| `/check-in` | `TangyWorldCheckInPage` (`admin/TangyWorldCheckInPage.jsx`, html5-qrcode) | SAG(`checkin.perform`); not held | Y |
| `/admin/preview/artist/:id` | `AdminArtistPreview` (`pages/admin/`) | self-wrapped SAG, `allowedRoles=['admin','super_admin']`, which maps to `operations.manage` | Y |
| `/admin/preview/:role/:id` | `AdminPortalPreview` | same | Y |
| `/admin/preview/:role` | `AdminEntitySelector` | same | Y |

### 3.8 Legal and fallback

| Path | Component | Guard | Lazy |
|---|---|---|---|
| `/terms` · `/privacy` · `/refund-policy` | `TermsPage`, `PrivacyPage`, `RefundPolicyPage` (`pages/content/LegalPage.jsx`; text in `src/content/legal.js`) | public | Y |
| `/404` · `*` | `NotFoundPage`, a real 404 page rather than a redirect home | public | Y |

### 3.9 Redirects (22 top-level)

| From | To | Mechanism |
|---|---|---|
| `/apply/crew` | `/crew/apply` | `<Navigate replace>` |
| `/volunteer` | `/crew/volunteer` | Navigate |
| `/blogs` | `/diary` | Navigate |
| `/blogs/:slug` | `/diary/:slug` | `BlogPostRedirect` |
| `/book/:sessionId` | `/sessions/:sessionId` | `LegacyBookRedirect` |
| `/admin/*` | `/admin-portal/*` (keeps search and hash) | `LegacyAdminRedirect`. The more specific `/admin/preview/*` routes win. |
| `/artist/register` | `/artist/apply` | Navigate |
| `/artist/portal` · `/artists/portal` · `/artist-mock/portal` | `/artist/dashboard` | Navigate |
| `/artists/apply` | `/artist/apply` | Navigate |
| `/artists/login` | `/artist/login` | Navigate |
| `/admin-mock` | `/admin-portal` | Navigate |
| `/crew-mock/dashboard` | `/crew/dashboard` | Navigate |
| `/sessions/upcoming` | `/sessions` | Navigate |
| `/archive/session-archive` | `/sessions/archive` | Navigate |
| `/collaborate/vendors` · `/collaborate/sponsors` · `/collaborate/venue-host` | `/apply/vendors` · `/apply/sponsors` · `/apply/venue-host` | Navigate |
| `/diary/behind-the-scenes` | `/diary` | Navigate |

Inside the shells there are further redirects:
- **Artist portal:** `/artist/dashboard/:tab[/:sub]`, through `LEGACY_TAB`.
- **Admin console (4):** `artists`, `artists/:id/*`, `check-in` and `ops/waitlist`, plus `DashboardIndex`'s `?tab=` redirect.

### 3.10 Dev, demo and review routes

| Path | Component | Production reachability |
|---|---|---|
| `/demo-admin` · `/demo-admin/control-room` | `DemoAdminLogin`, `DemoControlRoom` (`pages/demoAdmin/`). In dev-tools serve mode they redirect to `/admin-portal`. | The routes are mounted and the chunks ship. They cannot be activated, because `build-guards.js` `demoAdmin()` compiles `VITE_DEMO_ADMIN_ENABLED` to `'false'` for production builds. |
| `/demo/artist` · `/demo/:role` | `DemoArtistDashboard`, `DemoRoleDashboard` | Same. They show "DEMO MODE IS DISABLED". |
| `/team-demo` | `TeamDemoLoginPage` (`pages/review/`) | Exists only when `__TANGY_REVIEW_MODE__` is true. `reviewMode()` refuses this for production unless `TANGY_ALLOW_REVIEW_BUILD=1`. |
| `/__dev/mock-session` | Vite middleware `devMockSession` in `vite.config.js` (not a React route) | `apply: 'serve'` only, loopback requests only, and only against a localhost Supabase. |

### 3.11 Route map diagram

```mermaid
flowchart LR
  ROOT["/"] --> PUBLIC
  ROOT --> SESS
  ROOT --> ACCT
  ROOT --> PART
  ROOT --> ARTIST
  ROOT --> ADMIN
  ROOT --> OPS
  ROOT --> MISC
  subgraph PUBLIC["Public site: open"]
    P1["/about + 4 subpages"]
    P2["/archive + programmes, timeline, memories, contact-sheets"]
    P3["/crew + volunteer, production, stage-ops, apply"]
    P4["/collaborate + /apply/vendors, sponsors, venue-host, host"]
    P5["/private-sessions + 4 offerings"]
    P6["/diary, /tv, /gallery"]
    P7["/artists, /artists/:slug, /partners, /partners/:kind/:slug"]
    P8["/contact + 3 subpages, /faq, /inner-circle, /ai, /invitation"]
  end
  subgraph SESS["Sessions"]
    S1["/sessions: Google Form in launch mode"]
    S2["/sessions/calendar, concert-culture, archive"]
    S3["/sessions/:id: HELD"]
    S4["/sessions/waitlist: HELD"]
  end
  subgraph ACCT["Accounts: HELD"]
    A1["/join, /join/login"]
    A2["/profile, /dashboard: + ProtectedRoute"]
  end
  subgraph PART["Partner dashboards: HELD + ProtectedRoute"]
    D1["/vendor, /sponsor, /venue dashboards"]
    D2["/volunteer, /crew, /private dashboards"]
  end
  subgraph ARTIST["Artist"]
    R1["/artist layout: directory, profile/:id"]
    R2["/artist/login, apply, application: HELD"]
    R3["ArtistPortalShell: HELD, 15 portal routes"]
  end
  subgraph ADMIN["/admin-portal/*: AdminGate + Guard"]
    M1["dashboard, applications, events, calendar, my-events"]
    M2["bookings, payments, invoices, waitlist, attendees, check-ins"]
    M3["people, reviews, team, users, roles, volunteers"]
    M4["content, announcements, messages, notifications"]
    M5["reports, audit, settings, ai, ops/:section"]
  end
  subgraph OPS["Staff tools: StaffAuthGate"]
    C1["/check-in: checkin.perform"]
    C2["/admin/preview/*: operations.manage"]
  end
  subgraph MISC["Legal, redirects, demo"]
    L1["/terms, /privacy, /refund-policy, /404"]
    L2["22 redirects incl. /admin/* and /book/:id"]
    L3["/demo-admin, /demo/*: flag compiled off"]
  end
```

---

## 4. Layouts and page hierarchy

There is **no single site layout route**. Each public page renders its own chrome: `Navbar` and `Footer` are imported in about 62 files each, and section pages add `SectionNav` (`components/layout/SectionNav.jsx`). This was a deliberate choice for an art-directed site where many pages have bespoke headers. The cost is that site-wide chrome changes have to be made in many files.

**App-level chrome** sits outside `<Routes>` in `GlobalOverlays` (`App.jsx`):

| Element | File | Shown where |
|---|---|---|
| `GlobalDock` → `MuseumQuickDock` (PASSPORT · LOGIN · TV · KIRANA · POSTCARD) and its modals (MerchShop, DigitalPassport, Postcard, TangyTV, `UserLoginModal`) | `components/museum/GlobalDock.jsx` | Everywhere except the artist workspace. Operational paths get the dock only. |
| `TangyAssistantLauncher` | `components/ai/TangyAssistantLauncher.jsx` | Public pages only |
| `AnnouncementCharacterOverlay` + `useAnnouncementTrigger` | `components/announcements/` | Suppressed on operational pages (`/admin-portal`, `/admin`, `/check-in`, `/demo-admin`), portals, the artist workspace and session booking pages |
| `DevPortalStrip` | `admin/dev/DevRoleSelector.jsx` | `import.meta.env.DEV && __TANGY_DEV_TOOLS__` only |

**Area layouts**

| Layout | File | Responsibilities |
|---|---|---|
| `ArtistLayout` | `artist/layouts/ArtistLayout.jsx` | Artist `AuthProvider`, `ArtistNavbar`, `Outlet` (public artist directory and login) |
| `ArtistPortalShell` | `artist/portal/ArtistPortalShell.jsx` | Its own artist `AuthProvider`. Sidebar on desktop and a focus-trapped drawer on mobile. `ARTIST_NAV` with notification and request badges. Redirects users who are not artists or not approved. |
| `AdminShell` | `admin/AdminShell.jsx` | Sidebar built from permissions (`buildNav(NAV)` in `rbac.js`), badges (pending applications, awaiting messages), `NotificationBell`, breadcrumbs (`CrumbContext`), the ⌘K `CommandPalette`, an idle timeout from the `auth.admin_idle_timeout_minutes` setting, and `useConsoleSignOut` (audit-logged sign-out) |
| `PortalShell` | `pages/dashboards/portal/PortalUI.jsx` | Partner dashboard shell: tabs and `NotificationBell`. `src/portal/PartnerPortal.jsx` supplies the shared tabs: overview, events, schedule, requirements, messages, documents, payments, assets, tasks and check-in. |
| `AdminGate` / `StaffAuthGate` screens | `admin/AdminGate.jsx`, `admin/StaffAuthGate.jsx` | Full-screen sign-in, "Verifying access…", "No access" and "Account deactivated" cards |

### 4.1 Public site component hierarchy

```mermaid
flowchart TB
  App["App"] --> Ov["GlobalOverlays"]
  Ov --> GD["GlobalDock"]
  GD --> MQD["MuseumQuickDock"]
  GD --> MOD["Modals: Passport, Merch, Postcard, TangyTV"]
  GD --> UL["UserLoginModal"]
  UL --> OTP["EmailOtpAuth"]
  Ov --> TAL["TangyAssistantLauncher"]
  Ov --> ACO["AnnouncementCharacterOverlay"]
  App --> MW["MainWorld: route /"]
  MW --> CUR["CurtainOverlay"]
  MW --> NAV["Navbar + Menu + MicNavRail"]
  MW --> MM["Museum modals: Cassette, Vinyl, ProgrammeBoard, ArchiveSpread"]
  MW --> SEC["Sections: Hero, Manifesto, UpcomingEvents, TangyCalendar, Archive, Volunteer, PrivateSessions, TangyDiary, Newsletter, Closing"]
  MW --> FT["Footer"]
  App --> PG["Lazy page, e.g. ArtistPage"]
  PG --> NAV2["Navbar + SectionNav"]
  PG --> CS["ContentStates + Media + PosterEventCard"]
  PG --> FT2["Footer"]
```

### 4.2 Admin console component hierarchy

```mermaid
flowchart TB
  AP["AdminPage: lazy"] --> AA["AdminApp"]
  AA --> ASP["AdminSessionProvider: my_permissions + get_runtime_settings"]
  ASP --> AG["AdminGate"]
  AG -->|"no session"| ALP["AdminLoginPanel: EmailOtpAuth or password"]
  AG -->|"dev serve"| DRS["DevRoleSelector"]
  AG -->|"lacks dashboard.view"| NA["No access card"]
  AG -->|"ok"| TP["ToastProvider"]
  TP --> SH["AdminShell"]
  SH --> SB["Sidebar from buildNav"]
  SH --> CP["CommandPalette: admin_search"]
  SH --> NB["NotificationBell"]
  SH --> BC["Breadcrumbs: CrumbContext"]
  SH --> IT["Idle timeout + useConsoleSignOut"]
  SH --> SUS["Suspense Skeleton"]
  SUS --> GRD["Guard requires or anyOf"]
  GRD -->|"denied"| FB["Forbidden"]
  GRD -->|"allowed"| PGS["admin/pages: 30 pages"]
  PGS --> CMP["admin/components: Bookings, EventEditor, MediaLibrary, PersonOverview, PersonNotes"]
  PGS --> SECS["admin/sections: Enquiries, Inbox, Notifications, Portals, Waitlist"]
  PGS --> UIK["admin/ui.jsx kit"]
  PGS --> HK["hooks.js: useAsync, useServerTable"]
  HK --> API["admin/api.js"]
```

---

## 5. Component organisation

`src/` contains 355 JS/JSX files.

| Folder | Files | What it holds |
|---|---|---|
| `src/pages/` | 76 | 18 top-level pages; `subsections/` (21); `content/` (10, CMS-driven); `archive/` (4); `dashboards/` (9: Patron, Vendor, Sponsor, Venue, Volunteer, Crew, Private, the RoleApplicationDashboard helper, `portal/PortalUI.jsx`); `join/` (2); `admin/` (3 preview inspectors); `demoAdmin/` (10, demo only); `review/` (1). There are also **15 empty legacy folders** (`Artists`, `Contact`, `Crew`, `Diary`, `Founders`, `Gallery`, `Heritage`, `Home`, `Manifesto`, `PrivateSessions`, `Programme`, `Sessions`, `Vinyl`, `Volunteer`, `subpages`). |
| `src/components/` | 83 | `ai/` (3: assistant), `announcements/` (1), `apply/` (2: `RequireAuthToApply`, `ApplicationReceivedNotice`), `archive/` (2), `auth/` (3: `EmailOtpAuth`, `ProtectedRoute`, `DashboardRedirect`), `booking/` (3: `CheckoutSteps`, `WaitlistPanel`, `WaitlistDirectory`), `calendar/` (4), `chat/` (6: bubbles, composer, realtime and inbox hooks), `contact/`, `private/`, `crew/` (forms), `launch/` (2: `ComingSoon`, `TemporarySession`), `layout/` (5: `Navbar`, `Footer`, `LenisProvider`, `ScrollToTop`, `SectionNav`), `museum/` (11), `sections/` (14 home sections), `sessions/` (2), `tv/` (6: retro player; `playlist.js` uses `import.meta.glob`), `ui/` (12: `ContentStates`, `Media`, `CustomCursor`, `CurtainOverlay`, `MicNavRail`, `PosterEventCard`, …), `world/` (2) |
| `src/admin/` | 69 | Core files: `AdminApp`, `AdminSession`, `AdminGate`, `StaffAuthGate`, `AdminShell`, `rbac.js`, `api.js`, `hooks.js`, `useAdminList.js`, `csv.js`, `auditLabels.js`, `aiService.js`. `ui.jsx` is the main console kit (33 exports). `AdminUI.jsx` is an older kit still used by chat and the enquiry sections. Also `pages/` (30), `components/` (17), `sections/` (5), `dev/` (2, dev only) and `TangyWorldCheckInPage.jsx`. |
| `src/artist/` | 27 | `contexts/AuthContext.jsx`, `layouts/`, `components/` (`ArtistNavbar`, `ArtistEventDrawer`, `ProfileCompletionCard`, unused `ArtistProtectedRoute`), `pages/` (directory, details, login, media, profile), `portal/` (shell, `portalNav.js`, `kit.jsx` with 15 exports, `api.js`, `util.js`, 8 pages), `services/` (`authService.js`, `workspaceApi.js`) |
| `src/portal/` | 9 | Shared partner portal: `PartnerPortal`, `PortalSections`, `PartnerExtras`, `PartnerProfileEditor` (0047), `MessagesPanel`, `NotificationBell`, `NotificationPreferences`, `portalApi.js`, `useNotifications.js` |
| `src/lib/` | 15 | The real public data layer: `supabaseClient`, `contentService`, `bookingService`, `bookingForm`, `checkinService`, `archiveService`, `enquiries`, `savedArtists`, `storage`, `mutation`, `time`, `calendarDates`, `ics`, `qr`, `sessionBackground` |
| `src/services/` | 14 | **Real:** `announcementService`, `notificationService`, `chatService` (+ `conversationService` facade), `assignmentRequestService` (+ `assignmentService` facade). **Mock:** `eventService`, `bookingService`, `waitlistService`, `collaborationService`, `enquiryService`, `userService`, `messageService`, `aiSupportService`. See §13. |
| `src/hooks/` | 10 | `usePageMeta`, `useContent`, `useEvents`, `useSessionDetail`, `useAnnouncementTrigger`, `useFocusTrap`, `useReducedMotion`, `useReveal`, `useGSAPContext`, `useCursor` |
| `src/config/` | — | `launch.js` (`LAUNCH_MODE`, `TEMP_SESSION_FORM_URL`), `auth.js` (`AUTH_MODE='real'`), `site.js`, `seoRoutes.js`, `demoAdmin.js`, `teamReview.js` |
| `src/monitoring/` | — | `config.js`, `index.js`, `sentry.js`, `rum.js`, `chunkReload.js` |
| `src/data/` | ~24 | `mock/*` (19 collections + `store.js`), `demo/crewProfiles.js`, `mockData.js` |

**Duplication worth knowing about:**
- **UI kits:** there are three. `admin/ui.jsx` and `admin/AdminUI.jsx` serve the console; `artist/portal/kit.jsx` serves the artist portal.
- **Auth contexts:** there are two. `UserAuthContext` is the site-wide one; the artist `AuthContext` is mounted separately by `ArtistLayout` and by `ArtistPortalShell`.
- **Booking services:** `src/lib/bookingService.js` is the real one; `src/services/bookingService.js` is a mock.

---

## 6. State management

There is **no global store** (no Redux, Zustand or React Query). State lives in React Context, component state and the URL. Server state is fetched per screen and refreshed by hand (`reload()`) or through Realtime.

### 6.1 The 9 contexts

| Context | File | Holds | Scope |
|---|---|---|---|
| `UserAuthContext` | `src/context/UserAuthContext.jsx` | Supabase session plus the `profiles` row. Exposes `user`, `isLoggedIn`, `loading`, `signIn` (password), `signUp`, `logout`, `patchUser`, `authError`, `profileError`, login-modal state and `loginReason`. It re-reads `role` and `is_active` every 60 s and on `visibilitychange` and focus, so a deactivated account is signed out of the UI promptly. | App root |
| `DemoAdminContext` | `src/context/DemoAdminContext.jsx` | An in-memory `isDemoAdmin` flag (never persisted) | App root; inert in production |
| `AdminSessionContext` | `src/admin/AdminSession.jsx` | `perms` (a `Set` from `my_permissions()`), runtime `settings` (`get_runtime_settings()`), `can(requires, anyOf)`, `kind`, `reload`, `logout`, and a dev mock identity | Per staff surface |
| Artist `AuthContext` | `src/artist/contexts/AuthContext.jsx` | Maps the session plus the `artists` row to a portal user, which is `null` when the account has no artist row | `ArtistLayout` and `ArtistPortalShell` each mount one |
| `AudioContext` | `src/audio/AudioContext.jsx` (+ `AudioManager.js`, `audioManifest.js`) | Ambient audio and SFX (`playSFX`) | Root |
| `CursorContext` | `src/hooks/useCursor.jsx` | Custom cursor state | Root |
| `LenisContext` | `src/components/layout/LenisProvider.jsx` | Lenis instance synced to the GSAP ticker and ScrollTrigger. Skipped under `prefers-reduced-motion`. | Root |
| `ToastContext` | `src/admin/ui.jsx` | Console toasts | Inside `AdminApp` |
| `CrumbContext` | `src/admin/ui.jsx` | Console breadcrumbs | Inside `AdminShell` |

### 6.2 Hooks

| Hook | File | Purpose |
|---|---|---|
| `useAsync(loader, deps)` | `src/admin/hooks.js` | Loading, error and data state plus `reload`. Stale responses are dropped with a run-id counter. |
| `useServerTable({table, select, build, pageSize, deps})` | `src/admin/hooks.js` | Server-side paging over PostgREST with `.range()` and `count: 'exact'`. Changing a filter resets the page. |
| `useDebounced` | `src/admin/hooks.js` | Debounce, e.g. 220 ms in the ⌘K palette |
| `useAdminList(table, opts)` | `src/admin/useAdminList.js` | Generic searchable list with load-more (enquiries, waitlist, etc.) |
| `useNotifications` | `src/portal/useNotifications.js` | Inbox and unread count, plus a Realtime INSERT subscription on `notifications` |
| `useConversationRealtime` / `useConversationsInbox` | `src/components/chat/` | Live messages and inbox |
| `useSessionDetail`, `useEvents` | `src/hooks/` | Session page data: `booking_quote`, `event_availability`, and the Realtime `availability-<eventId>` channel. `useEvents` returns no events in `LAUNCH_MODE`. |
| `useContent` | `src/hooks/useContent.js` | Async loader for CMS pages |
| `usePageMeta` | `src/hooks/usePageMeta.js` | Client-side SEO tags |
| `useFocusTrap`, `useReducedMotion`, `useReveal`, `useGSAPContext` | `src/hooks/` | Accessibility and animation |

### 6.3 Browser storage

| Key | Store | Purpose |
|---|---|---|
| Supabase auth token | localStorage (supabase-js default; `persistSession: true`) | Session persistence and auto-refresh |
| `tangy:chunk-reload` | sessionStorage | Guard against a chunk-reload loop |
| `tangyCurtainPlayed` | sessionStorage | Play the curtain intro once per session |
| Announcement `SEEN_KEY` | sessionStorage | De-duplicate announcement pop-ups |
| TangyAssistant `SESSION_KEY` | sessionStorage | Assistant conversation id |
| `tangy_admin_signout_reason` | sessionStorage | Reason shown after an idle or forced sign-out |
| `tangy_admin_login_logged:<uid>` | sessionStorage | Log `auth.login` once per browser session |
| `data/mock/store.js` prefix | localStorage | Mock collections. Reachable in production through the assistant's mock `messageService` transcript. |
| Dev role key | localStorage | Dev role switcher (`admin/dev/devMock.js`), dev builds only |

### 6.4 URL state

- `useSearchParams` appears in 27 files, mostly admin filters and tabs.
- Tabs and sections are path params (`:tab`, `:sub`, `:section`).
- `?next=` drives the return after login. `safeNext` (`src/lib/enquiries.js`) blocks open redirects.

---

## 7. Client authentication

### 7.1 Mechanism

- **Supabase Auth only.** `src/config/auth.js` fixes `AUTH_MODE='real'` and `isMockAuth=false`. The old mock account system was removed, but about 14 `isMockAuth` branches remain as dead code.
- **Primary method: email OTP.** `src/components/auth/EmailOtpAuth.jsx` calls `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: allowSignup } })` and then `supabase.auth.verifyOtp({ email, token, type: 'email' })` with the 6-digit code.
- **Console sign-in cannot create accounts.** It passes `allowSignup={false}`.
- **Password fallback.** `AdminLoginPanel` in `src/admin/AdminGate.jsx` keeps a `signInWithPassword` toggle. `UserAuthContext` still has a password `signUp`.
- **No MFA.** There is no MFA anywhere (audit finding M-02).
- **Where OTP mail comes from.** OTP emails are sent by Supabase Auth's own mailer, not by our Edge Functions.

### 7.2 Where people sign in

| Entry | Held in launch mode? |
|---|---|
| `/join/login` (`JoinLoginPage`) | Yes |
| Global `UserLoginModal` (dock "LOGIN", "sign in to book") | The modal is mounted everywhere. The flows that open it (booking, applications, contact) are held. |
| `/artist/login` | Yes |
| `AdminGate` panel on `/admin-portal`, `/check-in` and `/admin/preview/*` | **No.** The console is live in launch mode. |

### 7.3 Authorization model in the browser

- **Role.** `profiles.role` (loaded by `UserAuthContext`) drives `DashboardRedirect` and what is displayed.
- **Console access is permission-based.** `my_permissions()` returns a list, which becomes a `Set`. `allowed()` / `can()` (`rbac.js`) check it, the sidebar is built with `buildNav(NAV)`, and each route is wrapped in a `Guard`.
- **Temporary check-in grants.** `my_permissions()` adds `checkin.perform` when the user has an active temporary check-in grant, so volunteers with a grant can open `/check-in`.
- **The database is the authority.** All of this only decides what to render. Every query is re-checked by RLS and the RPC guards. See [Database architecture](05-database-architecture.md).

### 7.4 Login, permission load and protected route

```mermaid
sequenceDiagram
  actor U as Staff user
  participant R as Router
  participant UA as UserAuthProvider
  participant AS as AdminSessionProvider
  participant G as AdminGate
  participant O as EmailOtpAuth
  participant SB as Supabase
  participant GD as Guard
  U->>R: open /admin-portal/bookings
  R->>AS: lazy AdminApp mounts
  UA->>SB: auth.getSession
  SB-->>UA: no session
  AS-->>G: isLoggedIn false
  G-->>U: AdminLoginPanel
  U->>O: enter email
  O->>SB: signInWithOtp, shouldCreateUser false
  SB-->>U: 6 digit code by email
  U->>O: enter code
  O->>SB: verifyOtp
  SB-->>UA: onAuthStateChange SIGNED_IN
  UA->>SB: select profiles where id = uid
  SB-->>UA: role, is_active
  UA-->>AS: user set
  AS->>SB: rpc my_permissions and get_runtime_settings
  SB-->>AS: permission list and settings
  AS-->>G: perms Set, loading false
  G->>G: can dashboard.view
  alt permitted
    G->>SB: rpc log_auth_event auth.login, once per session
    G-->>R: render AdminShell
    R->>GD: route bookings requires bookings.view_all
    alt allowed
      GD-->>U: BookingsPage
      U->>SB: list bookings via admin/api.js
      SB-->>U: rows filtered by RLS
    else denied
      GD-->>U: Forbidden
    end
  else no permission or inactive
    G-->>U: No access or Account deactivated card
  end
```

**Patron and partner path.** A visitor opens `/vendor/dashboard`:
1. `ProtectedRoute` sees no session and navigates to `/join/login?next=/vendor/dashboard`.
2. The visitor signs in with OTP.
3. `JoinLoginPage` navigates to `next`.
4. `/dashboard` → `DashboardRedirect` forwards by `profiles.role`.

In launch mode all of these routes render "Coming soon" first.

**Sign-out.** Either the idle timeout or an explicit sign-out calls `useConsoleSignOut`. It logs the audit event, stores the reason in sessionStorage and calls `supabase.auth.signOut()`.

### 7.5 Build-time protections for the auth surface

| Mode | Switch | Production status |
|---|---|---|
| Dev role switcher and mock identities | `import.meta.env.DEV && __TANGY_DEV_TOOLS__` (`vite.config.js`) | Folded to `false` and tree-shaken. `DevRoleSelector`, `devMock` and the dev identities do not appear in `dist/_app/*.js`. |
| Demo Admin | `VITE_DEMO_ADMIN_ENABLED`, forced to `'false'` by `build-guards.js` `demoAdmin()` | Chunks ship, but the feature cannot be activated |
| Team review mode | `VITE_TEAM_REVIEW_MODE` + `VITE_TEAM_REVIEW_PASSWORD` → `__TANGY_REVIEW_MODE__` | Refused for production unless `TANGY_ALLOW_REVIEW_BUILD=1`. Checked by `scripts/test-build-guards.mjs`. |
| Secret leak guard | `assertNoSecretInBrowserEnv` (`vite.config.js`) | Dev and build fail if any `VITE_*` variable holds an `sb_secret_` key or a service_role JWT |
| Backend guard | `assertBackendConfigured` | The build fails without a Supabase URL and key, and a production build pointing at localhost also fails |

---

## 8. API communication patterns

Full endpoint reference: [06 — API documentation](06-api-documentation.md).

### 8.1 One client, called directly from feature modules

`src/lib/supabaseClient.js` creates a single client:
- **Keys.** It uses `VITE_SUPABASE_URL` with `VITE_SUPABASE_PUBLISHABLE_KEY` (or the legacy `VITE_SUPABASE_ANON_KEY`).
- **Session options.** `persistSession: true` and `autoRefreshToken: true`.
- **Missing configuration.** When the env vars are missing, `supabase` is `null` and `isSupabaseConfigured` is `false`. Every caller checks this and shows an "unavailable" state instead of crashing.

| Area | Module | Pattern |
|---|---|---|
| Admin console | `src/admin/api.js` | `rpc()`, `list()` (range + exact count), `one()`, `insert()`, `update()`. Each throws an `AdminApiError` whose message comes from `friendlyError`. `update()` treats 0 affected rows as forbidden. `adminApi.*` holds the named calls, e.g. `search` → `admin_search`, `approveApplication` → `approve_*`, `inviteUser` → Edge Function `admin-invite-user`. |
| Admin pages | `admin/pages/*`, `admin/components/*` | Direct `supabase.from(...)` and `supabase.rpc(...)` for page-specific queries, e.g. `PersonOverview`, `PersonNotes`, `EventDetailPage` |
| Partner portals | `src/portal/portalApi.js` | Messaging, notification, requirement and check-in-access RPCs. `subscribeInserts()` Realtime helper. Re-exports `friendlyError`. |
| Artist portal | `src/artist/portal/api.js`, `src/artist/services/workspaceApi.js`, `authService.js` | `artists`, `artist_media`, `artist_availability`, `artist_applications` + artist RPCs |
| Public | `src/lib/contentService.js`, `archiveService.js`, `bookingService.js`, `checkinService.js`, `savedArtists.js`, `enquiries.js` | CMS reads, public views, Edge Function invokes |
| Chat | `src/services/chatService.js` (+ `conversationService.js`) | Support conversations + Realtime |

### 8.2 Error helpers

| Helper | File | Behaviour |
|---|---|---|
| `friendlyError(err)` | `src/admin/api.js` | Maps errors to safe text. 42501 or RLS → "You don't have permission"; network errors → "Network error"; 23505 → "That already exists". Messages with `hint === 'tangy:user'`, and P0001 messages matching a whitelist regex, pass through unchanged. Anything else gets a generic message. |
| `changeRows(query, label)` | `src/lib/mutation.js` | Requires at least one changed row. When RLS silently filters an UPDATE, that is a refusal, not a success. `loadFailed(error)` produces banner text. |
| `contentErrorMessage` | `src/lib/contentService.js` | Maps CMS constraint errors to messages for editors |
| `applicationErrorMessage` | application and contact forms | Maps trigger errors from the database (duplicate application, wrong state) to form text |

### 8.3 Private media and signed URLs

| Bucket | Visibility | How the frontend reads it |
|---|---|---|
| `content-media` | private (since 0029) | Stored as `/storage/content-media/<path>`. `resolveMedia(urls)` batch-signs with `createSignedUrls(…, 3600)` and caches each URL for about 58 minutes in a module-level `Map`. Media the caller may not see resolves to `null`. `withResolvedMedia(rows, fields)` signs a batch of rows in one request. |
| `artist-media` | private | Public profile: `contentService` reads `public_artist_media` (0046) and then `createSignedUrls(paths, 3600)`. The storage policy allows this only when `is_public_artist_media(name)`. Owners and curators use `signedUrl()` from `lib/storage.js`. |
| `artist-documents`, `event-documents`, `sponsor-assets` | private | Upload with `uploadWithProgress` (`lib/storage.js`: XHR to `/storage/v1/object/...` with the user's JWT, for progress events), then read back through signed URLs |
| `artist-avatars`, `partner-avatars` | public | `getPublicUrl`. `partner-avatars` (0047) is limited to 5 MB and jpeg/png/webp/gif/avif. Its missing limits were found in the audit and fixed in 0047 before the production apply. |

### 8.4 Realtime subscriptions

| Channel | Table / filter | Event | File |
|---|---|---|---|
| `notifications:<userId>` | `notifications`, `user_id=eq.<id>` | INSERT | `src/portal/useNotifications.js` via `portalApi.subscribeInserts` |
| `messages:<conversationId>` | `messages`, `conversation_id=eq.<id>` | INSERT | `src/portal/MessagesPanel.jsx`, `src/services/chatService.js` |
| `conversations:inbox` | `conversations` (scoped by RLS) | * | `src/services/chatService.js` |
| `availability-<eventId>` | `event_availability_signal`, `event_id=eq.<id>` | * | `src/hooks/useSessionDetail.js` (plus refresh on focus and an interval poll) |

On `CHANNEL_ERROR` or `TIMED_OUT`, the channel is removed and the caller's polling fallback carries on.

### 8.5 Frontend-to-backend communication flow

```mermaid
flowchart LR
  subgraph BR["Browser"]
    PG["Pages and portals"]
    SVC["Service modules: lib, portalApi, admin/api, artist api"]
    ERR["friendlyError + changeRows"]
    RZJS["Razorpay checkout.js"]
  end
  subgraph SUPA["Supabase"]
    AUTH["Auth: OTP, JWT refresh"]
    REST["PostgREST: tables and views"]
    RLS["RLS policies"]
    RPC["RPCs: SECURITY DEFINER"]
    STO["Storage: signed and public URLs"]
    RT["Realtime: postgres_changes"]
    EF["Edge Functions: 7, not deployed"]
  end
  RZP["Razorpay"]
  RS["Resend"]
  PG --> SVC
  SVC -->|"supabase.auth"| AUTH
  SVC -->|"from table, JWT"| REST
  REST --> RLS
  SVC -->|"rpc name"| RPC
  SVC -->|"upload, createSignedUrls"| STO
  RT -->|"INSERT events"| SVC
  SVC -->|"functions.invoke"| EF
  SVC --> ERR
  ERR --> PG
  PG --> RZJS
  RZJS <--> RZP
  EF --> RZP
  EF --> RS
```

### 8.6 Async state and retries

- **Async state.** Screens use `useAsync`, `useServerTable` or `useContent`, which return loading, error, data and `reload`.
- **Rendering states.** Public CMS pages render states with `components/ui/ContentStates.jsx`. The console uses `ErrorState(onRetry)`, `EmptyState` and `Skeleton` from `admin/ui.jsx`. The artist portal and partner portals use `Loading` and `Empty` from `kit.jsx` and `PortalUI`.
- **No automatic retry or backoff.** Retry is manual. The only automatic recovery is supabase-js token refresh and the single chunk reload.

---

## 9. Error handling

| Layer | Mechanism | File |
|---|---|---|
| Render errors | `AppErrorBoundary` is the **only** React error boundary; there is no `errorElement` and no per-route boundary. For a chunk-load error it calls `reloadOnceForNewVersion()` and shows "New version available". Anything else shows "This page didn't load" with Reload and Home buttons. All errors go to `reportError`. | `src/components/AppErrorBoundary.jsx` |
| Chunk reload | One reload per session (sessionStorage flag), cleared 10 s after a good start. The regex covers Chrome, Firefox and Safari wording. | `src/monitoring/chunkReload.js` |
| Route states | Admin: `<Forbidden/>`, `<NotFound/>`, `ErrorState`/`EmptyState`. Public: `ContentStates`. Held routes: `ComingSoonPage`. Unknown URLs: `NotFoundPage`. | various |
| Data errors | `friendlyError`, `changeRows`, `contentErrorMessage` (§8.2) | `admin/api.js`, `lib/mutation.js` |
| Feedback | Toasts in the console only (`ToastProvider`/`useToast`). Portals and public forms use inline `role="status"` / `role="alert"` messages. | `admin/ui.jsx` |
| Monitoring | Sentry (`@sentry/react`, `sendDefaultPii:false`, query strings stripped, `tracesSampleRate:0`) and AWS CloudWatch RUM (`aws-rum-web`, Cognito guest identity, pinned to `ap-south-1` by CSP). Each loads lazily in its own chunk, and only when configured. Events are tagged with `__TANGY_DEPLOY_TARGET__` and `__TANGY_RELEASE__` (git sha). | `src/monitoring/*` |

**Risk.** With only one boundary, a render error on any page replaces the whole app shell. Boundaries per area (console, portal, public outlet) would contain such failures.

---

## 10. Lazy loading and performance

- **137 `lazy()` components.** `App.jsx` has 100 (98 always, 2 only in review builds) and `AdminApp.jsx` has 37.
  - **Eager:** the homepage, its sections, `Navbar`, `Footer`, the museum modals, `GlobalDock` and `UserLoginModal`.
  - **Lazy:** all other pages, the portals, the console, the QR scanner (`import('html5-qrcode')` at runtime) and the monitoring SDKs.
- **Suspense fallbacks:** `RouteFallback` ("Loading…", full screen) for the app, `Skeleton rows=8` inside `AdminShell`, and `null` for the review strip.
- **Chunking:** `vite.config.js` has no `manualChunks` or `codeSplitting` configuration. Rolldown splits automatically, and `assetsDir` is `_app`.

**Build facts** (`npx vite build`, 3,246 modules, about 0.8 s):

| Item | Raw | Gzip | Note |
|---|---|---|---|
| Entry `index-*.js` | 638 kB | 190 kB | The chunk-size warning fires |
| `esm` (html5-qrcode) | 369 kB | 108 kB | Check-in only |
| `rum` | 278 kB | 85 kB | Lazy, only if configured |
| `supabaseClient` | 208 kB | 54 kB | |
| `sentry` | 92 kB | 32 kB | Lazy |
| `EventDetailPage` | 78 kB | 21 kB | |
| `Footer` (shared) | 77 kB | 28 kB | |
| `gsap` | 70 kB | 27 kB | |
| `BookingPage` | 47 kB | 14 kB | |
| CSS | 174 kB | 31 kB | |
| Total JS | about 3.1 MB | — | 197 chunks |

**Other build facts:**
- **Admin code on the homepage.** The entry preloads 19 modules, including the admin `ui`, `rbac` and `api` chunks, `portalApi`, `NotificationBell` and `useFocusTrap`. That is about 55 kB raw of admin and portal code on the public homepage. The likely causes are the static `DevPortalStrip` / `admin/*` imports in `App.jsx`, or Rolldown hoisting shared chunks (audit M-08).
- **Media.** About 10 bundled `.mp4` files (0.5–6.7 MB each) are emitted from `src/assets/videos`. `public/media/background-video/*.mp4` is discovered with `import.meta.glob` (`components/tv/playlist.js`). WebP images live under `public/media/opt/`. `dist/media` is about 54 MB.
- **Motion.** Lenis smooth scrolling is synced to GSAP ScrollTrigger and disabled under `prefers-reduced-motion`. GSAP is used in 11 modules, with `useGSAPContext` for cleanup. Console screens set `data-lenis-prevent`. framer-motion is also a dependency.
- **Unused dependencies.** The FullCalendar packages appear unused: there is no JS import in `src/` (audit L-06).

---

## 11. SEO and meta

| Mechanism | File | What it does |
|---|---|---|
| `usePageMeta` | `src/hooks/usePageMeta.js` (about 66 call sites) | On the client, sets `<title>`, description, canonical, Open Graph and Twitter tags, and robots noindex. Values come from `config/site.js` or `routeMeta(path)`. |
| `seo-plugin.js` | Vite plugin, build only | Rewrites `index.html` with an absolute `og:image` from `VITE_SITE_URL`; adds noindex on non-production builds; writes `dist/<path>/index.html` with a per-route head for every `SEO_ROUTES` entry; writes `sitemap.xml` and `robots.txt`. The last build produced 49 page heads and 44 sitemap URLs. `VITE_SITE_URL` was unset, so it defaulted to `https://tangysessions.com` with a warning. |
| `SEO_ROUTES` | `src/config/seoRoutes.js` | 43 static public routes. `launchHeld` routes get noindex and are left out of the sitemap in launch mode; draft legal pages get noindex. `ROBOTS_DISALLOW` covers admin, demo, check-in, join, dashboards, artist, `/book/` and `/404`. |
| Dynamic pages | `ArtistPage`, `DiaryPostPage`, `GalleryAlbumPage`, `TvVideoPage`, `PartnerPage` | Tags are set at runtime only, with no pre-rendered head |

---

## 12. Accessibility status

Source: `docs/ACCESSIBILITY.md`.

| Status | Item |
|---|---|
| Implemented (automated E2E checks) | No horizontal scroll at 5 widths; one `<h1>` per page; `alt` on every image; accessible names on all controls; unique page titles; console skip link; dialogs trap focus (`useFocusTrap`), close on Escape and restore focus; touch targets of at least 44 px at checkout |
| Implemented (fixed in that pass) | Contrast fixes across 79 files; `aria-current` navigation; breadcrumbs; `role="status"` / `role="alert"` messages |
| Open | Rust `#B94717` small text is at about 3.4–4.1:1, below AA; no real screen-reader pass yet; reduced motion on the home animations not re-audited (Lenis does honour `prefers-reduced-motion`) |

---

## 13. Mock, demo and legacy inventory

| Code | Location | Reachable in production? | Status |
|---|---|---|---|
| Public "Tangy Assistant" | `pages/AIAssistantPage.jsx`, `components/ai/TangyAssistant*.jsx`, `services/aiSupportService.js`, `data/mock/aiKnowledge.js` | **Yes.** It is a rule-based keyword matcher over about 26 canned answers. **There is no LLM or model call anywhere.** The UI says it is "not a trained AI". The transcript is kept by the mock `messageService` in localStorage. | Implemented (rule-based) |
| "Request an agent" | `components/ai/AgentRequestForm.jsx` → `chatService` (`get_or_create_support_conversation`, `messages`, Realtime) | Yes, but it needs sign-in. It opens a real human support conversation. | Implemented |
| Admin "Tangy AI" | `admin/pages/AiPage.jsx`, `admin/aiService.js` (`isConfigured=false`) | The route exists behind `ai.use`; the input is disabled. There is no `admin-ai` function. | Planned |
| Static archive data | `data/mock/archive*`, `data/mockData.js` → `ArchivePage`, `PastMemoriesPage`, `ContactSheetsPage`, `MuseumTimelinePage`, museum modals, `Volunteer` section | Yes, shown as public static content | Implemented (static) |
| Demo crew profiles | `data/demo/crewProfiles.js` → `components/crew/CrewProfiles` | Yes, on the public crew pages | Implemented (static) |
| Mock services | `services/{collaborationService,enquiryService,userService}.js` | Imported, but only called in dead `isMockAuth` branches | Unused-legacy |
| Mock services | `services/{eventService,bookingService,waitlistService}.js` | Not imported | Unused-legacy |
| Unimported real services | `services/{chatService,assignmentService,assignmentRequestService}.js` have no importers outside `services/` | Through facades only | — |
| Demo Admin | `pages/demoAdmin/*`, `config/demoAdmin.js`, `context/DemoAdminContext.jsx` | Routes are mounted and chunks ship, but it cannot be activated (flag compiled to `'false'`) | Unused-legacy (safe to delete, as the code comments say) |
| Dev role switcher and mock session | `admin/dev/*`, `vite.config.js` `DEV_IDENTITIES`, `/__dev/mock-session` | No. Compiled out, verified against `dist`. | Dev only |
| Team review login | `pages/review/TeamDemoLoginPage.jsx`, `config/teamReview.js` | Only in deliberate review builds | Dev or review only |
| Legacy URL aliases | `/admin-mock`, `/artist-mock/portal`, `/crew-mock/dashboard`, `/artist/portal`, `/admin/*`, `/blogs/*`, `/book/:id` | Yes, as redirects only | Implemented |
| Dead components and files | `artist/components/ArtistProtectedRoute.jsx`; `admin/AdminUI.jsx` (partly superseded); 15 empty `src/pages/*` folders; root `tangy-world.html` (46 KB, unreferenced) | Not routed | Unused-legacy |
| `AUTH_MODE` / `isMockAuth` | `config/auth.js` + about 14 call sites | Constant `false`, so the branches are dead | Unused-legacy |

---

## 14. Notable findings

1. **Launch mode is the main switch on product scope.** 25 held routes cover booking, the waitlist, accounts, partner dashboards and the artist portal. `RequireAuthToApply` also holds the contact, crew and partner application forms. The console and `/check-in` stay live.
2. **Guards in the UI are cosmetic by design.** RLS and the RPC guards are the boundary. `ProtectedRoute` checks login only, and partner dashboards check approval in the page.
3. **Only one error boundary**, so a page crash takes down the whole shell.
4. **Large entry chunk** (638 kB / 190 kB gzip) that also preloads admin and portal modules on the homepage.
5. **No automatic retry or backoff** for data calls.
6. **Mock code in production paths** is limited to the rule-based assistant and static archive content. Everything else that is mock is dead or compiled out.
7. **Duplication:** three UI kits, two auth contexts and two booking services, plus dead modules (audit L-07).
