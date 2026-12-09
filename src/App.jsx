/* global __TANGY_DEV_TOOLS__ */
import { useState, useCallback, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import { LEGACY_TAB as ARTIST_LEGACY_TAB, isArtistWorkspace } from './artist/portal/portalNav';
import { ScrollToTop } from './components/layout/ScrollToTop';
import { LenisProvider } from './components/layout/LenisProvider';
import { CursorProvider } from './hooks/useCursor';
import { AudioProvider } from './audio/AudioContext';
import { UserAuthProvider, useUserAuth } from './context/UserAuthContext';
import { TEAM_REVIEW_MODE } from './config/teamReview';
import { DemoAdminProvider } from './context/DemoAdminContext';
import { DevPortalStrip } from './admin/dev/DevRoleSelector';
import { CustomCursor } from './components/ui/CustomCursor';
import { Navbar } from './components/layout/Navbar';
import { Menu } from './components/sections/Menu';
import { CurtainOverlay } from './components/ui/CurtainOverlay';
import { MicNavRail } from './components/ui/MicNavRail';

// Museum Interactive Modals & Dock
import { CassetteSoundArchiveModal } from './components/museum/CassetteSoundArchiveModal';
import { VinylRecordPlayerModal } from './components/museum/VinylRecordPlayerModal';
import { ProgrammeBoardModal } from './components/museum/ProgrammeBoardModal';
import { ArchiveSpreadModal } from './components/museum/ArchiveSpreadModal';
import { GlobalDock } from './components/museum/GlobalDock';

// Temporary public launch (src/config/launch.js, docs/LAUNCH.md): routes for
// features that aren't open yet render "Coming soon" instead.
import { LAUNCH_MODE } from './config/launch';
import { ComingSoonPage } from './components/launch/ComingSoon';
const ACCOUNTS_SOON = { title: 'Accounts coming soon', text: 'Tangy accounts, the Passport and sign-in aren’t open yet. You can still explore the site and register for our next session.' };
const ARTIST_SOON = { title: 'Artist portal coming soon', text: 'Artist sign-in and online artist applications open soon.', back: { to: '/artist', label: 'Artists directory' } };
const held = (element, soon) => (LAUNCH_MODE ? <ComingSoonPage {...soon} /> : element);

// Dedicated Standalone Pages
const CollaboratePage = lazy(() => import('./pages/CollaboratePage').then((m) => ({ default: m.CollaboratePage })));
const BookingPage = lazy(() => import('./pages/BookingPage').then((m) => ({ default: m.BookingPage })));
const CrewPage = lazy(() => import('./pages/CrewPage').then((m) => ({ default: m.CrewPage })));
const PrivateSessionsPage = lazy(() => import('./pages/PrivateSessionsPage').then((m) => ({ default: m.PrivateSessionsPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })));
const SessionsPage = lazy(() => import('./pages/SessionsPage').then((m) => ({ default: m.SessionsPage })));
const ArchivePage = lazy(() => import('./pages/ArchivePage').then((m) => ({ default: m.ArchivePage })));
const VendorApplyPage = lazy(() => import('./pages/VendorApplyPage').then((m) => ({ default: m.VendorApplyPage })));
const SponsorApplyPage = lazy(() => import('./pages/SponsorApplyPage').then((m) => ({ default: m.SponsorApplyPage })));
const VenueHostApplyPage = lazy(() => import('./pages/VenueHostApplyPage').then((m) => ({ default: m.VenueHostApplyPage })));
const BlogsPage = lazy(() => import('./pages/BlogsPage').then((m) => ({ default: m.BlogsPage })));
const DiaryPostPage = lazy(() => import('./pages/content/DiaryPostPage').then((m) => ({ default: m.DiaryPostPage })));
const TvPage = lazy(() => import('./pages/content/TvPage').then((m) => ({ default: m.TvPage })));
const TvVideoPage = lazy(() => import('./pages/content/TvPage').then((m) => ({ default: m.TvVideoPage })));
const GalleryPage = lazy(() => import('./pages/content/GalleryPage').then((m) => ({ default: m.GalleryPage })));
const GalleryAlbumPage = lazy(() => import('./pages/content/GalleryPage').then((m) => ({ default: m.GalleryAlbumPage })));
const ArtistPage = lazy(() => import('./pages/content/ArtistPage').then((m) => ({ default: m.ArtistPage })));
const PartnerPage = lazy(() => import('./pages/content/PartnerPage').then((m) => ({ default: m.PartnerPage })));
const PartnersPage = lazy(() => import('./pages/content/PartnersPage').then((m) => ({ default: m.PartnersPage })));
const FaqPage = lazy(() => import('./pages/content/FaqPage').then((m) => ({ default: m.FaqPage })));
const ArtistsIndexPage = lazy(() => import('./pages/content/ArtistsIndexPage').then((m) => ({ default: m.ArtistsIndexPage })));
const TermsPage = lazy(() => import('./pages/content/LegalPage').then((m) => ({ default: m.TermsPage })));
const PrivacyPage = lazy(() => import('./pages/content/LegalPage').then((m) => ({ default: m.PrivacyPage })));
const RefundPolicyPage = lazy(() => import('./pages/content/LegalPage').then((m) => ({ default: m.RefundPolicyPage })));
const NotFoundPage = lazy(() => import('./pages/content/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));
const InvitationPage = lazy(() => import('./pages/InvitationPage').then((m) => ({ default: m.InvitationPage })));
// Old /blogs/:slug links → the canonical /diary/:slug.
// Old tabbed-portal links (/artist/dashboard/<tab>) → that section's page.
// Old tabbed links; a conversation id in an old messages link is kept.
const LegacyArtistTab = () => {
  const { tab, sub } = useParams();
  const to = ARTIST_LEGACY_TAB[tab] || '/artist/dashboard';
  return <Navigate to={tab === 'messages' && sub ? `${to}/${sub}` : to} replace />;
};
const BlogPostRedirect = () => <Navigate to={`/diary/${useParams().slug}`} replace />;
const InnerCirclePage = lazy(() => import('./pages/InnerCirclePage').then((m) => ({ default: m.InnerCirclePage })));
const ContactPage = lazy(() => import('./pages/ContactPage').then((m) => ({ default: m.ContactPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const AdminEntitySelector = lazy(() => import('./pages/admin/AdminEntitySelector').then((m) => ({ default: m.AdminEntitySelector })));
const AdminPortalPreview = lazy(() => import('./pages/admin/AdminPortalPreview').then((m) => ({ default: m.AdminPortalPreview })));
const AdminArtistPreview = lazy(() => import('./pages/admin/AdminArtistPreview').then((m) => ({ default: m.AdminArtistPreview })));

// DEMO-ONLY CODE — see src/config/demoAdmin.js for the deletion note.
const DemoAdminLogin = lazy(() => import('./pages/demoAdmin/DemoAdminLogin').then((m) => ({ default: m.DemoAdminLogin })));
const DemoControlRoom = lazy(() => import('./pages/demoAdmin/DemoControlRoom').then((m) => ({ default: m.DemoControlRoom })));
const DemoRoleDashboard = lazy(() => import('./pages/demoAdmin/DemoRoleDashboard').then((m) => ({ default: m.DemoRoleDashboard })));
const DemoArtistDashboard = lazy(() => import('./pages/demoAdmin/DemoArtistDashboard').then((m) => ({ default: m.DemoArtistDashboard })));
const TangyWorldCheckInPage = lazy(() => import('./admin/TangyWorldCheckInPage').then((m) => ({ default: m.TangyWorldCheckInPage })));
const PassportProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));

// Artist Portal Migration Imports
const ArtistLayout = lazy(() => import('./artist/layouts/ArtistLayout').then((m) => ({ default: m.ArtistLayout })));
const LoginPage = lazy(() => import('./artist/pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const ArtistsDirectoryPage = lazy(() => import('./artist/pages/ArtistsDirectoryPage').then((m) => ({ default: m.ArtistsDirectoryPage })));
const ArtistDetailsPage = lazy(() => import('./artist/pages/ArtistDetailsPage').then((m) => ({ default: m.ArtistDetailsPage })));
// Artist portal (one dedicated shell) and the artist application (0033).
const ArtistPortalShell = lazy(() => import('./artist/portal/ArtistPortalShell').then((m) => ({ default: m.ArtistPortalShell })));
const PortalDashboardPage = lazy(() => import('./artist/portal/pages/PortalDashboardPage').then((m) => ({ default: m.PortalDashboardPage })));
const ArtistSessionsPage = lazy(() => import('./artist/portal/pages/SessionsPage').then((m) => ({ default: m.SessionsPage })));
const ArtistSessionDetailPage = lazy(() => import('./artist/portal/pages/SessionsPage').then((m) => ({ default: m.SessionDetailPage })));
const ArtistCalendarPage = lazy(() => import('./artist/portal/pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const ArtistRequestsPage = lazy(() => import('./artist/portal/pages/RequestsPage').then((m) => ({ default: m.RequestsPage })));
const ArtistRequestDetailPage = lazy(() => import('./artist/portal/pages/RequestsPage').then((m) => ({ default: m.RequestDetailPage })));
const ArtistAvailabilityPage = lazy(() => import('./artist/portal/pages/AvailabilityPage').then((m) => ({ default: m.AvailabilityPage })));
const MediaPage = lazy(() => import('./artist/pages/MediaPage').then((m) => ({ default: m.MediaPage })));
const MediaDetailPage = lazy(() => import('./artist/pages/MediaPage').then((m) => ({ default: m.MediaDetailPage })));
const ProfilePage = lazy(() => import('./artist/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const ArtistNotificationsPage = lazy(() => import('./artist/portal/pages/InboxPages').then((m) => ({ default: m.NotificationsPage })));
const ArtistMessagesPage = lazy(() => import('./artist/portal/pages/InboxPages').then((m) => ({ default: m.MessagesPage })));
const ArtistDocumentsPage = lazy(() => import('./artist/portal/pages/InboxPages').then((m) => ({ default: m.DocumentsPage })));
const ArtistSettingsPage = lazy(() => import('./artist/portal/pages/InboxPages').then((m) => ({ default: m.SettingsPage })));
const ArtistApplyPage = lazy(() => import('./artist/portal/pages/ApplyPage').then((m) => ({ default: m.ApplyPage })));
const ArtistApplicationStatusPage = lazy(() => import('./artist/portal/pages/ApplicationStatusPage').then((m) => ({ default: m.ApplicationStatusPage })));

// Real, role-based account dashboards — backed by Supabase Auth
// (UserAuthContext) + RLS, gated by ProtectedRoute (not the removed mock
// account system).
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { DashboardRedirect } from './components/auth/DashboardRedirect';
const JoinPage = lazy(() => import('./pages/join/JoinPage').then((m) => ({ default: m.JoinPage })));
const JoinLoginPage = lazy(() => import('./pages/join/JoinLoginPage').then((m) => ({ default: m.JoinLoginPage })));
const VendorDashboard = lazy(() => import('./pages/dashboards/VendorDashboard').then((m) => ({ default: m.VendorDashboard })));
const CrewDashboard = lazy(() => import('./pages/dashboards/CrewDashboard').then((m) => ({ default: m.CrewDashboard })));
const VolunteerDashboard = lazy(() => import('./pages/dashboards/VolunteerDashboard').then((m) => ({ default: m.VolunteerDashboard })));
const SponsorDashboard = lazy(() => import('./pages/dashboards/SponsorDashboard').then((m) => ({ default: m.SponsorDashboard })));
const VenueDashboard = lazy(() => import('./pages/dashboards/VenueDashboard').then((m) => ({ default: m.VenueDashboard })));
const PrivateDashboard = lazy(() => import('./pages/dashboards/PrivateDashboard').then((m) => ({ default: m.PrivateDashboard })));

// Public Tangy AI assistant
const AIAssistantPage = lazy(() => import('./pages/AIAssistantPage').then((m) => ({ default: m.AIAssistantPage })));
import { TangyAssistantLauncher } from './components/ai/TangyAssistantLauncher';

// Announcement character overlay (admin-authored, publicly triggered)
import { AnnouncementCharacterOverlay } from './components/announcements/AnnouncementCharacterOverlay';
import { useAnnouncementTrigger } from './hooks/useAnnouncementTrigger';
import { usePageMeta } from './hooks/usePageMeta';

// New dedicated subsection pages (reuse existing section components/content)
const WhyTangyPage = lazy(() => import('./pages/subsections/WhyTangyPage').then((m) => ({ default: m.WhyTangyPage })));
const ChronologyPage = lazy(() => import('./pages/subsections/ChronologyPage').then((m) => ({ default: m.ChronologyPage })));
const TeamPage = lazy(() => import('./pages/subsections/TeamPage').then((m) => ({ default: m.TeamPage })));
const FullStoryPage = lazy(() => import('./pages/subsections/FullStoryPage').then((m) => ({ default: m.FullStoryPage })));
const ConcertCulturePage = lazy(() => import('./pages/subsections/ConcertCulturePage').then((m) => ({ default: m.ConcertCulturePage })));
const WaitlistPage = lazy(() => import('./pages/subsections/WaitlistPage').then((m) => ({ default: m.WaitlistPage })));
const SessionCalendarPage = lazy(() => import('./pages/SessionCalendarPage').then((m) => ({ default: m.SessionCalendarPage })));
const PreviousSessionsPage = lazy(() => import('./pages/archive/PreviousSessionsPage').then((m) => ({ default: m.PreviousSessionsPage })));
const PastSessionPage = lazy(() => import('./pages/archive/PastSessionPage').then((m) => ({ default: m.PastSessionPage })));
const ProgrammesPage = lazy(() => import('./pages/archive/ProgrammesPage').then((m) => ({ default: m.ProgrammesPage })));
const ProgrammePage = lazy(() => import('./pages/archive/ProgrammesPage').then((m) => ({ default: m.ProgrammePage })));
const GalleryArchivePage = lazy(() => import('./pages/archive/GalleryArchivePage').then((m) => ({ default: m.GalleryArchivePage })));
const MuseumTimelinePage = lazy(() => import('./pages/subsections/MuseumTimelinePage').then((m) => ({ default: m.MuseumTimelinePage })));
const PastMemoriesPage = lazy(() => import('./pages/subsections/PastMemoriesPage').then((m) => ({ default: m.PastMemoriesPage })));
const ContactSheetsPage = lazy(() => import('./pages/subsections/ContactSheetsPage').then((m) => ({ default: m.ContactSheetsPage })));
const VolunteerOpportunitiesPage = lazy(() => import('./pages/subsections/VolunteerOpportunitiesPage').then((m) => ({ default: m.VolunteerOpportunitiesPage })));
const ProductionTeamPage = lazy(() => import('./pages/subsections/ProductionTeamPage').then((m) => ({ default: m.ProductionTeamPage })));
const StageOperationsPage = lazy(() => import('./pages/subsections/StageOperationsPage').then((m) => ({ default: m.StageOperationsPage })));
const CrewApplyPage = lazy(() => import('./pages/subsections/CrewApplyPage').then((m) => ({ default: m.CrewApplyPage })));
const VolunteerApplyPage = lazy(() => import('./pages/subsections/VolunteerApplyPage').then((m) => ({ default: m.VolunteerApplyPage })));
const CollaborateOpportunitiesPage = lazy(() => import('./pages/subsections/CollaborateOpportunitiesPage').then((m) => ({ default: m.CollaborateOpportunitiesPage })));
const PrivateGatheringsPage = lazy(() => import('./pages/subsections/PrivateOfferingPage').then((m) => ({ default: m.PrivateGatheringsPage })));
const CorporateEventsPage = lazy(() => import('./pages/subsections/PrivateOfferingPage').then((m) => ({ default: m.CorporateEventsPage })));
const WeddingsPage = lazy(() => import('./pages/subsections/PrivateOfferingPage').then((m) => ({ default: m.WeddingsPage })));
const HeritageExperiencesPage = lazy(() => import('./pages/subsections/PrivateOfferingPage').then((m) => ({ default: m.HeritageExperiencesPage })));
// TEAM REVIEW MODE only — compiled out unless the build sets VITE_TEAM_REVIEW_MODE=true.
const TeamDemoLoginPage = __TANGY_REVIEW_MODE__ && lazy(() => import('./pages/review/TeamDemoLoginPage').then((m) => ({ default: m.TeamDemoLoginPage })));
const TeamReviewStrip = __TANGY_REVIEW_MODE__ && lazy(() => import('./pages/review/TeamDemoLoginPage').then((m) => ({ default: m.TeamReviewStrip })));
const MuseumJournalPage = lazy(() => import('./pages/subsections/MuseumJournalPage').then((m) => ({ default: m.MuseumJournalPage })));
const RecentStoriesPage = lazy(() => import('./pages/subsections/RecentStoriesPage').then((m) => ({ default: m.RecentStoriesPage })));
const LocationPage = lazy(() => import('./pages/subsections/LocationPage').then((m) => ({ default: m.LocationPage })));
const EmailDispatchPage = lazy(() => import('./pages/subsections/EmailDispatchPage').then((m) => ({ default: m.EmailDispatchPage })));
const InstagramPage = lazy(() => import('./pages/subsections/InstagramPage').then((m) => ({ default: m.InstagramPage })));

// Homepage Sections
import { Hero } from './components/sections/Hero';
import { Manifesto } from './components/sections/Manifesto';
import { Archive } from './components/sections/Archive';
import { TangyDiary } from './components/sections/TangyDiary';
import { TangyCalendar } from './components/sections/TangyCalendar';
import { UpcomingEvents } from './components/sections/UpcomingEvents';
import { Volunteer } from './components/sections/Volunteer';
import { PrivateSessions } from './components/sections/PrivateSessions';
import { Newsletter } from './components/sections/Newsletter';
import { Closing } from './components/sections/Closing';
import { Footer } from './components/layout/Footer';

function MainWorld() {
  usePageMeta({});
  const navigate = useNavigate();
  const [isProgrammeOpen, setIsProgrammeOpen] = useState(false);
  const [showUiControls, setShowUiControls] = useState(false);

  // Museum Modals State
  const [isSoundArchiveOpen, setIsSoundArchiveOpen] = useState(false);
  const [isVinylOpen, setIsVinylOpen] = useState(false);
  const [isProgrammeBoardOpen, setIsProgrammeBoardOpen] = useState(false);
  const [isArchiveSpreadOpen, setIsArchiveSpreadOpen] = useState(false);

  // Stable reference — CurtainOverlay's effect depends on `onComplete`; a new
  // function identity per render would restart its GSAP timeline mid-flight.
  const handleCurtainComplete = useCallback(() => setShowUiControls(true), []);

  const handleNavigateBooking = (evt) => {
    navigate(`/sessions/${evt.slug || evt.id}`);
  };

  const handleNavigateArtist = () => {
    navigate('/artist');
  };

  const handleNavigateCrew = () => {
    navigate('/crew');
  };

  const handleNavigatePrivate = () => {
    navigate('/private-sessions');
  };

  return (
    <>
      {/* MUSEUM INTERACTIVE MODALS */}
      <CassetteSoundArchiveModal 
        isOpen={isSoundArchiveOpen} 
        onClose={() => setIsSoundArchiveOpen(false)} 
      />

      <VinylRecordPlayerModal 
        isOpen={isVinylOpen} 
        onClose={() => setIsVinylOpen(false)} 
      />

      <ProgrammeBoardModal 
        isOpen={isProgrammeBoardOpen} 
        onClose={() => setIsProgrammeBoardOpen(false)} 
      />

      <ArchiveSpreadModal 
        isOpen={isArchiveSpreadOpen} 
        onClose={() => setIsArchiveSpreadOpen(false)} 
      />

      {/* UNIFIED SINGLE MASTER SITE EXPERIENCE FOR ALL SCREEN SIZES */}
      <>
        {/* Temporary Theatre Curtain Opening Overlay */}
        <CurtainOverlay onComplete={handleCurtainComplete} />

        {/* Fixed 1970s Printed Navbar */}
        {showUiControls && (
          <Navbar onOpenProgramme={() => setIsProgrammeOpen(true)} />
        )}

        {/* Vintage Concert Programme Overlay */}
        <Menu isOpen={isProgrammeOpen} onClose={() => setIsProgrammeOpen(false)} />

        {/* Right-side chapter rail — the microphone lives here now, as one
            purposeful navigation control instead of a free-floating object. */}
        {showUiControls && <MicNavRail />}

        <div className="tangy-world pt-0 overflow-x-hidden">
          <main>
            {/* 01 — LANDING PAGE (HERO) */}
            <Hero />

            {/* 02 — WHY TANGY */}
            <Manifesto />

            {/* 03 — SESSIONS */}
            <UpcomingEvents onSelectBooking={handleNavigateBooking} />

            {/* TANGY CALENDAR — the same events as /sessions/calendar */}
            <TangyCalendar />

            {/* 04 — ARCHIVE */}
            <Archive />

            {/* 05 — JOIN THE CREW & 06 — LET'S BUILD THIS WORLD TOGETHER */}
            <Volunteer onApplyVolunteer={handleNavigateCrew} onApplyArtist={handleNavigateArtist} />

            {/* 07 — PRIVATE SESSIONS */}
            <PrivateSessions onRequestPrivate={handleNavigatePrivate} />

            {/* 08 — TANGY DIARY: the field journal (scroll turns its pages) */}
            <TangyDiary />

            {/* 09 — INNER CIRCLE */}
            <Newsletter />

            {/* 10 — COME FIND US */}
            <Closing />
          </main>
          
          {/* 11 — FOOTER */}
          <Footer />
        </div>
      </>
    </>
  );
}

// Shown while a route's code chunk downloads (every page except the homepage
// is split out, so the homepage doesn't ship the portals/admin/QR scanner).
function RouteFallback() {
  return (
    <div className="min-h-[100svh] bg-family-ink flex items-center justify-center">
      <span className="t-label text-[#EFE2C0]/60">Loading…</span>
    </div>
  );
}

// Operational tools (admin console, check-in terminal, demo admin) never get
// the public assistant or announcement overlay.
const OPERATIONAL_PREFIXES = ['/admin-portal', '/admin', '/check-in', '/demo-admin'];
const PORTAL_PREFIXES = [
  '/sponsor/dashboard', '/vendor/dashboard', '/venue/dashboard', '/volunteer/dashboard', '/crew/dashboard', '/dashboard',
];
// The artist workspace is handled by isArtistWorkspace() (portalNav.js).
const PORTAL_PAGES = [];
// A session's own page is also its checkout: no marketing pop-up over the
// booking form (the /sessions/<section> pages keep it).
const SESSION_SECTIONS = new Set(['upcoming', 'concert-culture', 'calendar', 'waitlist', 'archive']);
const isSessionBookingPage = (pathname) => {
  const m = pathname.match(/^\/sessions\/([^/]+)\/?$/);
  return Boolean(m && !SESSION_SECTIONS.has(m[1]));
};

// /admin/<anything>?q#h → /admin-portal/<anything>?q#h (the /admin/preview/*
// inspectors are declared as their own, more specific routes).
// Old /book/:id links → the session's own page.
function LegacyBookRedirect() {
  const { sessionId } = useParams();
  return <Navigate to={`/sessions/${sessionId}`} replace />;
}

function LegacyAdminRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`/admin-portal${pathname.replace(/^\/admin/, '')}${search}${hash}`} replace />;
}

// Review builds: show which demo account is signed in, with a way to switch.
function ReviewStripMount() {
  const { user } = useUserAuth();
  const { pathname } = useLocation();
  if (pathname === '/team-demo') return null;
  return <Suspense fallback={null}><TeamReviewStrip email={user?.email} /></Suspense>;
}

function GlobalOverlays() {
  const { pathname } = useLocation();
  const operational = OPERATIONAL_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const workspace = isArtistWorkspace(pathname);
  // Portals are working screens too: no marketing pop-up over their content.
  const portal = PORTAL_PAGES.includes(pathname) || PORTAL_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const booking = isSessionBookingPage(pathname);
  const { announcement, show, dismiss } = useAnnouncementTrigger({ suppressed: operational || portal || workspace || booking });
  const devStrip = (import.meta.env.DEV && __TANGY_DEV_TOOLS__) ? <DevPortalStrip /> : null;
  if (operational) return <GlobalDock />;
  // The artist workspace keeps the local dev strip, but no assistant or pop-ups.
  if (workspace) return <>{devStrip}</>;
  return (
    <>
      <GlobalDock />
      {devStrip}
      <TangyAssistantLauncher />
      <AnnouncementCharacterOverlay
        announcement={announcement}
        character={announcement?.character}
        position="bottom-left"
        duration={6000}
        // Suppression only prevents a new pick; one already open (e.g. from a
        // public sign-in page) must not follow the user into their portal.
        isOpen={show && !portal && !booking}
        onClose={dismiss}
      />
    </>
  );
}

export default function App() {
  return (
    <AudioProvider>
      <UserAuthProvider>
        {/* DEMO-ONLY CODE — see src/config/demoAdmin.js for the deletion note. */}
        <DemoAdminProvider>
        <LenisProvider>
          <CursorProvider>
            <CustomCursor />
            <BrowserRouter>
              <ScrollToTop />
              <GlobalOverlays />
              {TEAM_REVIEW_MODE && <ReviewStripMount />}
              <Suspense fallback={<RouteFallback />}>
              <Routes>
                {/* PUBLIC WEBSITE HOMEPAGE */}
                <Route path="/" element={<MainWorld />} />

                {/* DEDICATED STANDALONE PAGES */}
                <Route path="/about" element={<AboutPage />} />
                <Route path="/sessions" element={<SessionsPage />} />
                {/* One page per session; /book/:id is the older alias. */}
                <Route path="/sessions/:sessionId" element={held(<BookingPage />, { title: 'Booking opens soon', text: 'Online booking isn’t open yet. Register for our next session from the Sessions page.', back: { to: '/sessions', label: 'See our next session' } })} />
                <Route path="/archive" element={<ArchivePage />} />
                <Route path="/crew" element={<CrewPage />} />
                <Route path="/apply/crew" element={<Navigate to="/crew/apply" replace />} />
                <Route path="/volunteer" element={<Navigate to="/crew/volunteer" replace />} />
                <Route path="/collaborate" element={<CollaboratePage />} />
                <Route path="/apply/vendors" element={<VendorApplyPage />} />
                <Route path="/apply/sponsors" element={<SponsorApplyPage />} />
                <Route path="/apply/venue-host" element={<VenueHostApplyPage />} />
                <Route path="/apply/host" element={<VenueHostApplyPage />} />
                <Route path="/private-sessions" element={<PrivateSessionsPage />} />
                {/* /diary is canonical; the old /blogs URLs redirect. */}
                <Route path="/blogs" element={<Navigate to="/diary" replace />} />
                <Route path="/blogs/:slug" element={<BlogPostRedirect />} />
                <Route path="/diary" element={<BlogsPage />} />
                <Route path="/diary/:slug" element={<DiaryPostPage />} />
                <Route path="/tv" element={<TvPage />} />
                <Route path="/tv/:slug" element={<TvVideoPage />} />
                <Route path="/gallery" element={<GalleryPage />} />
                <Route path="/gallery/archive" element={<GalleryArchivePage />} />
                <Route path="/gallery/:album" element={<GalleryAlbumPage />} />
                <Route path="/artists/:slug" element={<ArtistPage />} />
                <Route path="/partners" element={<PartnersPage />} />
                <Route path="/partners/:kind/:slug" element={<PartnerPage />} />
                <Route path="/faq" element={<FaqPage />} />
                <Route path="/artists" element={<ArtistsIndexPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/refund-policy" element={<RefundPolicyPage />} />
                <Route path="/invitation" element={<InvitationPage />} />
                {TEAM_REVIEW_MODE && <Route path="/team-demo" element={<TeamDemoLoginPage />} />}
                <Route path="/404" element={<NotFoundPage />} />
                <Route path="/inner-circle" element={<InnerCirclePage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/book/:sessionId" element={<LegacyBookRedirect />} />

                {/* ADMIN DASHBOARD DEDICATED ROUTE */}
                {/* Tangy Admin Portal — canonical home of the console. */}
                <Route path="/admin-portal/*" element={<AdminPage />} />
                {/* Old /admin/* links (bookmarks, emails, notifications) keep working. */}
                <Route path="/admin/*" element={<LegacyAdminRedirect />} />
                <Route path="/admin/preview/artist/:id" element={<AdminArtistPreview />} />
                <Route path="/admin/preview/:role/:id" element={<AdminPortalPreview />} />
                <Route path="/admin/preview/:role" element={<AdminEntitySelector />} />

                {/* DEMO-ONLY CODE — see src/config/demoAdmin.js for the deletion note. */}
                {/* In dev mode the role selector at /admin-portal replaces the legacy demo admin. */}
                <Route path="/demo-admin" element={(import.meta.env.DEV && __TANGY_DEV_TOOLS__) ? <Navigate to="/admin-portal" replace /> : <DemoAdminLogin />} />
                <Route path="/demo-admin/control-room" element={(import.meta.env.DEV && __TANGY_DEV_TOOLS__) ? <Navigate to="/admin-portal" replace /> : <DemoControlRoom />} />
                {/* One click from any login page's "TEAM DEMO" link — straight into that
                    role's own demo dashboard, no admin detour. Also what the Control
                    Room's "VIEW PORTALS" grid links to in demo mode (see DemoControlRoom.jsx). */}
                <Route path="/demo/artist" element={<DemoArtistDashboard />} />
                <Route path="/demo/:role" element={<DemoRoleDashboard />} />

                {/* TANGY WORLD / EVENT CHECK-IN (STAFF ONLY) */}
                {/* Note: intentionally not "/tangy-world" — that collides with the
                    legacy static tangy-world.html at the project root, which Vite's
                    dev server resolves in preference to the SPA route. */}
                <Route path="/check-in" element={<TangyWorldCheckInPage />} />

                {/* ARTIST PORTAL ROUTE GROUP (/artist/*) */}
                {/* Public artist pages (artist navbar). */}
                <Route path="/artist" element={<ArtistLayout />}>
                  <Route index element={<ArtistsDirectoryPage />} />
                  <Route path="login" element={held(<LoginPage />, { ...ARTIST_SOON, bare: true })} />
                  <Route path="profile/:id" element={<ArtistDetailsPage />} />
                </Route>
                {/* The application (any signed-in person) and its status. */}
                <Route path="/artist/apply" element={held(<ArtistApplyPage />, ARTIST_SOON)} />
                <Route path="/artist/register" element={<Navigate to="/artist/apply" replace />} />
                <Route path="/artist/application" element={held(<ArtistApplicationStatusPage />, ARTIST_SOON)} />
                {/* The Artist Portal: one shell, every section its own route. */}
                <Route element={held(<ArtistPortalShell />, ARTIST_SOON)}>
                  <Route path="/artist/dashboard" element={<PortalDashboardPage />} />
                  <Route path="/artist/dashboard/:tab" element={<LegacyArtistTab />} />
                  <Route path="/artist/dashboard/:tab/:sub" element={<LegacyArtistTab />} />
                  <Route path="/artist/sessions" element={<ArtistSessionsPage />} />
                  <Route path="/artist/sessions/:sessionId" element={<ArtistSessionDetailPage />} />
                  <Route path="/artist/calendar" element={<ArtistCalendarPage />} />
                  <Route path="/artist/requests" element={<ArtistRequestsPage />} />
                  <Route path="/artist/requests/:requestId" element={<ArtistRequestDetailPage />} />
                  <Route path="/artist/availability" element={<ArtistAvailabilityPage />} />
                  <Route path="/artist/media" element={<MediaPage />} />
                  <Route path="/artist/media/:mediaId" element={<MediaDetailPage />} />
                  <Route path="/artist/messages" element={<ArtistMessagesPage />} />
                  <Route path="/artist/messages/:conversationId" element={<ArtistMessagesPage />} />
                  <Route path="/artist/notifications" element={<ArtistNotificationsPage />} />
                  <Route path="/artist/profile" element={<ProfilePage />} />
                  <Route path="/artist/documents" element={<ArtistDocumentsPage />} />
                  <Route path="/artist/settings" element={<ArtistSettingsPage />} />
                </Route>


                {/* ===================== REAL ROLE-BASED ACCOUNT DASHBOARDS ===================== */}
                {/* Supabase Auth (UserAuthContext) + RLS — see src/config/auth.js (AUTH_MODE). */}
                <Route path="/join" element={held(<JoinPage />, ACCOUNTS_SOON)} />
                <Route path="/join/login" element={held(<JoinLoginPage />, ACCOUNTS_SOON)} />

                {/* "/dashboard" is the universal post-login landing point — every
                    login/signup flow sends every role here, and DashboardRedirect
                    reads the authoritative profiles.role to send each role on to
                    its own dashboard (or render Patron's directly for role='user'). */}
                <Route path="/profile" element={held(<ProtectedRoute><PassportProfilePage /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/dashboard" element={held(<ProtectedRoute><DashboardRedirect /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/dashboard/:tab" element={held(<ProtectedRoute><DashboardRedirect /></ProtectedRoute>, ACCOUNTS_SOON)} />
                {/* No `allowedRoles` here, deliberately — these must stay reachable by a
                    still-role='user' PENDING applicant so they can see their own
                    application status (each dashboard's own isApproved gate handles
                    that; see e.g. VendorDashboard.jsx). Restricting by profiles.role
                    at the route level would bounce a pending applicant back to
                    /dashboard before ever showing their status. RLS (self-row only)
                    is the real security boundary — see ProtectedRoute.jsx's own note. */}
                <Route path="/vendor/dashboard" element={held(<ProtectedRoute><VendorDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/vendor/dashboard/:tab" element={held(<ProtectedRoute><VendorDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/vendor/dashboard/:tab/:sub" element={held(<ProtectedRoute><VendorDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/crew/dashboard" element={held(<ProtectedRoute><CrewDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/crew/dashboard/:tab" element={held(<ProtectedRoute><CrewDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/volunteer/dashboard" element={held(<ProtectedRoute><VolunteerDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/volunteer/dashboard/:tab" element={held(<ProtectedRoute><VolunteerDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/sponsor/dashboard" element={held(<ProtectedRoute><SponsorDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/sponsor/dashboard/:tab" element={held(<ProtectedRoute><SponsorDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/sponsor/dashboard/:tab/:sub" element={held(<ProtectedRoute><SponsorDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/venue/dashboard" element={held(<ProtectedRoute><VenueDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/venue/dashboard/:tab" element={held(<ProtectedRoute><VenueDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/venue/dashboard/:tab/:sub" element={held(<ProtectedRoute><VenueDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/private/dashboard" element={held(<ProtectedRoute><PrivateDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />
                <Route path="/private/dashboard/:tab" element={held(<ProtectedRoute><PrivateDashboard /></ProtectedRoute>, ACCOUNTS_SOON)} />

                {/* Legacy/documented aliases from the removed mock account system. */}
                <Route path="/admin-mock" element={<Navigate to="/admin-portal" replace />} />
                <Route path="/artist-mock/portal" element={<Navigate to="/artist/dashboard" replace />} />
                <Route path="/artist/portal" element={<Navigate to="/artist/dashboard" replace />} />
                <Route path="/crew-mock/dashboard" element={<Navigate to="/crew/dashboard" replace />} />

                {/* ===================== PUBLIC TANGY AI ASSISTANT ===================== */}
                <Route path="/ai" element={<AIAssistantPage />} />

                {/* ===================== DEDICATED SUBSECTION ROUTES ===================== */}
                {/* About */}
                <Route path="/about/why-tangy" element={<WhyTangyPage />} />
                <Route path="/about/chronology" element={<ChronologyPage />} />
                <Route path="/about/team" element={<TeamPage />} />
                <Route path="/about/full-story" element={<FullStoryPage />} />

                {/* Sessions */}
                {/* Upcoming Sessions is /sessions itself. */}
                <Route path="/sessions/upcoming" element={<Navigate to="/sessions" replace />} />
                <Route path="/sessions/concert-culture" element={<ConcertCulturePage />} />
                <Route path="/sessions/calendar" element={<SessionCalendarPage />} />
                <Route path="/sessions/waitlist" element={held(<WaitlistPage />, { title: 'Waitlist coming soon', back: { to: '/sessions', label: 'See our next session' } })} />

                {/* Archive */}
                {/* Previous sessions live under Sessions; the old archive URL redirects. */}
                <Route path="/archive/session-archive" element={<Navigate to="/sessions/archive" replace />} />
                <Route path="/sessions/archive" element={<PreviousSessionsPage />} />
                <Route path="/sessions/archive/:slug" element={<PastSessionPage />} />
                <Route path="/archive/programmes" element={<ProgrammesPage />} />
                <Route path="/archive/programmes/:slug" element={<ProgrammePage />} />
                <Route path="/archive/museum-timeline" element={<MuseumTimelinePage />} />
                <Route path="/archive/past-memories" element={<PastMemoriesPage />} />
                <Route path="/archive/contact-sheets" element={<ContactSheetsPage />} />

                {/* Artists (plural) — real system lives at /artist/*, these are just aliases */}
                <Route path="/artists/apply" element={<Navigate to="/artist/apply" replace />} />
                <Route path="/artists/login" element={<Navigate to="/artist/login" replace />} />
                <Route path="/artists/portal" element={<Navigate to="/artist/dashboard" replace />} />

                {/* Crew */}
                <Route path="/crew/volunteer" element={<VolunteerOpportunitiesPage />} />
                <Route path="/crew/production" element={<ProductionTeamPage />} />
                <Route path="/crew/stage-operations" element={<StageOperationsPage />} />
                <Route path="/crew/apply" element={<CrewApplyPage />} />
                <Route path="/volunteer/apply" element={<VolunteerApplyPage />} />

                {/* Collaborate */}
                <Route path="/collaborate/vendors" element={<Navigate to="/apply/vendors" replace />} />
                <Route path="/collaborate/sponsors" element={<Navigate to="/apply/sponsors" replace />} />
                <Route path="/collaborate/venue-host" element={<Navigate to="/apply/venue-host" replace />} />
                <Route path="/collaborate/opportunities" element={<CollaborateOpportunitiesPage />} />

                {/* Private */}
                <Route path="/private/gatherings" element={<PrivateGatheringsPage />} />
                <Route path="/private/corporate" element={<CorporateEventsPage />} />
                <Route path="/private/weddings" element={<WeddingsPage />} />
                <Route path="/private/heritage" element={<HeritageExperiencesPage />} />

                {/* Diary */}
                <Route path="/diary/journal" element={<MuseumJournalPage />} />
                <Route path="/diary/stories" element={<RecentStoriesPage />} />
                <Route path="/diary/behind-the-scenes" element={<Navigate to="/diary" replace />} />

                {/* Contact */}
                <Route path="/contact/location" element={<LocationPage />} />
                <Route path="/contact/email" element={<EmailDispatchPage />} />
                <Route path="/contact/instagram" element={<InstagramPage />} />

                {/* Unknown URLs get a real 404 (not a silent redirect home). */}
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
              </Suspense>
            </BrowserRouter>
          </CursorProvider>
        </LenisProvider>
        </DemoAdminProvider>
      </UserAuthProvider>
    </AudioProvider>
  );
}
