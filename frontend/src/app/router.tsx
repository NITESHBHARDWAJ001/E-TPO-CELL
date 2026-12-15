import { PrivacyRequestsPage } from '@/modules/super-admin/PrivacyRequestsPage';
import { InterviewsPage as CompanyInterviewsPage } from '@/modules/company-drive/InterviewsPage';
import { OffersPage as CompanyOffersPage } from '@/modules/company-drive/OffersPage';
import { CompanyNetworkPage } from '@/modules/company-drive/network';
import { CompanyVisitsPage, OfficeVisitsPage } from '@/modules/company-drive/visits';
import { InterviewerPage } from '@/modules/company-drive/InterviewerPage';
import { TestEditorPage } from '@/modules/company-drive/TestEditorPage';
import { CompanyTestPage } from '@/modules/company-drive/StudentTest';
import { ShortlistPage } from '@/modules/company-drive/ShortlistPage';
import { CompanyConsolePage } from '@/modules/company-drive/CompanyPages';
import { Navigate, Outlet, createBrowserRouter, useLocation, useParams } from 'react-router-dom';
import { LuLoaderCircle } from 'react-icons/lu';
import { useAuth } from '@/lib/auth';
import { PublicLayout } from '@/components/layouts/PublicLayout';
import { AppLayout } from '@/components/layouts/AppLayout';
import { EmptyState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { HomePage } from '@/modules/public/HomePage';
import { AboutPage, AIPage, AlumniPage, CollegesPage, FaqPage, FeaturesPage, RecruitersPage, StudentsPage } from '@/modules/public/MarketingPages';
import { AccessibilityPage, CookiesPage, GrievancePage, PrivacyPage, TermsPage } from '@/modules/public/LegalPages';
import { ContactPage } from '@/modules/public/ContactPage';
import { AcceptInvitationPage, ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from '@/modules/auth/AuthPages';
import { RegisterOrganizationPage } from '@/modules/auth/RegisterOrganizationPage';
import { AccountPage, JoinOrganizationPage, NotificationsPage, WorkspacesPage } from '@/modules/account/AccountPages';
import { OrganizationDetailPage, OrganizationsPage, PlatformAuditPage, PlatformDashboard, RequestDetailPage, RequestsPage, UsersPage } from '@/modules/super-admin/PlatformPages';
import { OrgGate } from '@/modules/organization/shared';
import { OrgOverviewPage } from '@/modules/organization/OverviewPage';
import { InvitationsPage, MemberDetailPage, MembersPage, RoleHistoryPage } from '@/modules/organization/MembersPages';
import { RoleEditorPage, RolesPage } from '@/modules/organization/RolesPages';
import { AcademicsPage, OrgAuditPage, SettingsPage } from '@/modules/organization/InstitutionPages';
import { Link } from 'react-router-dom';
import { ImportStudentsPage, MyProfilePage, StudentDetailPage, StudentsPage as StudentsListPage } from '@/modules/students/StudentsPages';
import { AlumniDirectoryPage, AlumniProfilePage, EventsPage, MentorshipPage, ReferralDetailPage, ReferralsPage } from '@/modules/alumni/AlumniPages';
import { SharedProfilePage } from '@/modules/public/SharedProfilePage';
import { AnnouncementsPage } from '@/modules/announcements/AnnouncementsPage';
import { AnalyticsPage } from '@/modules/analytics/AnalyticsPage';
import { DiscoveryPage } from '@/modules/companies/DiscoveryPage';
import { CompaniesPage, CompanyDetailPage, FollowUpsPage } from '@/modules/companies/CompaniesPages';
import { DriveEditorPage, DrivesPage, OffersPage, PlacementPolicyPage, PlacementsOverviewPage } from '@/modules/placements/DrivesPages';
import { DriveDetailPage } from '@/modules/placements/DriveDetailPage';
import { AttendPage, MyOffersPage, OpportunitiesPage, OpportunityDetailPage } from '@/modules/placements/StudentPlacementPages';
import { RecruiterDrivePage, RecruiterHomePage, RecruiterInvitePage, RecruiterOffersPage, RecruiterOverviewPage, RecruiterProposeDrivePage } from '@/modules/recruiter/RecruiterPages';
import { PreparationDashboardPage, ProgrammeDetailPage, ProgrammesPage } from '@/modules/learning/LearningPages';
import { GroupsPage, MyTaskPage, MyTasksPage, ReviewsPage, TaskDetailPage, TasksPage } from '@/modules/learning/TasksPages';
import { InterviewSessionPage, InterviewsPage } from '@/modules/interviews/InterviewPages';
import { AssessmentDetailPage, AssessmentsPage, AttemptPage, QuestionBankPage, StaffAttemptPage } from '@/modules/assessments/AssessmentPages';

function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LuLoaderCircle className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />
    </div>
  );
}

function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'anonymous') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <Outlet />;
}

function GuestOnly() {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'authenticated') {
    const next = new URLSearchParams(location.search).get('next');
    return <Navigate to={next && next.startsWith('/') && !next.startsWith('//') ? next : user?.isPlatformAdmin ? '/app/platform' : '/app'} replace />;
  }
  return <Outlet />;
}

function RequirePlatformAdmin() {
  const { user } = useAuth();
  if (!user?.isPlatformAdmin) return <Navigate to="/app" replace />;
  return <Outlet />;
}

function InvitationRoute() {
  const { token = '' } = useParams();
  const { status } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  return <AcceptInvitationPage token={token} />;
}

function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <EmptyState title="Page not found" description="The page you’re looking for doesn’t exist or has moved." action={<Button asChild><Link to="/">Go home</Link></Button>} />
    </div>
  );
}

export const router = createBrowserRouter([
  {
    element: <PublicLayout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/features', element: <FeaturesPage /> },
      { path: '/for-colleges', element: <CollegesPage /> },
      { path: '/for-students', element: <StudentsPage /> },
      { path: '/for-recruiters', element: <RecruitersPage /> },
      { path: '/alumni-network', element: <AlumniPage /> },
      { path: '/ai', element: <AIPage /> },
      { path: '/about', element: <AboutPage /> },
      { path: '/contact', element: <ContactPage /> },
      { path: '/faq', element: <FaqPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/terms', element: <TermsPage /> },
      { path: '/cookies', element: <CookiesPage /> },
      { path: '/grievance', element: <GrievancePage /> },
      { path: '/accessibility', element: <AccessibilityPage /> },
      { path: '/register-organization', element: <RegisterOrganizationPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
  {
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
    ],
  },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/invitations/:token', element: <InvitationRoute /> },
  { path: '/p/:token', element: <SharedProfilePage /> },
  { path: '/interview', element: <InterviewerPage /> },
  { path: '/recruiter-invite/:token', element: <RecruiterInvitePage /> },
  {
    path: '/app',
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <WorkspacesPage /> },
          { path: 'join', element: <JoinOrganizationPage /> },
          { path: 'notifications', element: <NotificationsPage /> },
          { path: 'account', element: <AccountPage /> },
          { path: 'recruiter', element: <RecruiterHomePage /> },
          { path: 'company-network', element: <CompanyNetworkPage /> },
          { path: 'recruiter/:rid', element: <RecruiterOverviewPage /> },
          { path: 'recruiter/:rid/drives/new', element: <RecruiterProposeDrivePage /> },
          { path: 'recruiter/:rid/drives/:driveId', element: <RecruiterDrivePage /> },
          { path: 'recruiter/:rid/offers', element: <RecruiterOffersPage /> },
          { path: 'recruiter/:rid/console', element: <CompanyConsolePage /> },
          { path: 'recruiter/:rid/visits', element: <CompanyVisitsPage /> },
          { path: 'recruiter/:rid/drives/:driveId/interviews', element: <CompanyInterviewsPage /> },
          { path: 'recruiter/:rid/drives/:driveId/offers', element: <CompanyOffersPage /> },
          { path: 'recruiter/:rid/drives/:driveId/shortlist', element: <ShortlistPage /> },
          { path: 'recruiter/:rid/drives/:driveId/rounds/:stageId/test', element: <TestEditorPage /> },
          {
            path: 'platform',
            element: <RequirePlatformAdmin />,
            children: [
              { index: true, element: <PlatformDashboard /> },
              { path: 'requests', element: <RequestsPage /> },
              { path: 'requests/:id', element: <RequestDetailPage /> },
              { path: 'organizations', element: <OrganizationsPage /> },
              { path: 'organizations/:id', element: <OrganizationDetailPage /> },
              { path: 'users', element: <UsersPage /> },
              { path: 'audit', element: <PlatformAuditPage /> },
              { path: 'privacy', element: <PrivacyRequestsPage /> },
            ],
          },
          {
            path: 'org/:orgId',
            element: <OrgGate />,
            children: [
              { index: true, element: <OrgOverviewPage /> },
              { path: 'company-test/:testId', element: <CompanyTestPage /> },
              { path: 'members', element: <MembersPage /> },
              { path: 'members/:membershipId', element: <MemberDetailPage /> },
              { path: 'invitations', element: <InvitationsPage /> },
              { path: 'roles', element: <RolesPage /> },
              { path: 'roles/new', element: <RoleEditorPage /> },
              { path: 'roles/:roleId', element: <RoleEditorPage /> },
              { path: 'role-history', element: <RoleHistoryPage /> },
              { path: 'academics', element: <AcademicsPage /> },
              { path: 'settings', element: <SettingsPage /> },
              { path: 'audit', element: <OrgAuditPage /> },
              { path: 'profile', element: <MyProfilePage /> },
              { path: 'students', element: <StudentsListPage /> },
              { path: 'students/import', element: <ImportStudentsPage /> },
              { path: 'students/:membershipId', element: <StudentDetailPage /> },
              { path: 'alumni', element: <Navigate to="directory" replace /> },
              { path: 'alumni/me', element: <AlumniProfilePage /> },
              { path: 'alumni/directory', element: <AlumniDirectoryPage /> },
              { path: 'alumni/mentorship', element: <MentorshipPage /> },
              { path: 'alumni/referrals', element: <ReferralsPage /> },
              { path: 'alumni/referrals/:referralId', element: <ReferralDetailPage /> },
              { path: 'alumni/events', element: <EventsPage /> },
              { path: 'companies', element: <CompaniesPage /> },
              { path: 'analytics', element: <AnalyticsPage /> },
              { path: 'announcements', element: <AnnouncementsPage /> },
              { path: 'companies/discover', element: <DiscoveryPage /> },
              { path: 'companies/:companyId', element: <CompanyDetailPage /> },
              { path: 'follow-ups', element: <FollowUpsPage /> },
              { path: 'placements', element: <PlacementsOverviewPage /> },
              { path: 'placements/policy', element: <PlacementPolicyPage /> },
              { path: 'drives', element: <DrivesPage /> },
              { path: 'campus-visits', element: <OfficeVisitsPage /> },
              { path: 'drives/new', element: <DriveEditorPage /> },
              { path: 'drives/:driveId', element: <DriveDetailPage /> },
              { path: 'drives/:driveId/edit', element: <DriveEditorPage /> },
              { path: 'offers', element: <OffersPage /> },
              { path: 'opportunities', element: <OpportunitiesPage /> },
              { path: 'opportunities/:driveId', element: <OpportunityDetailPage /> },
              { path: 'my-offers', element: <MyOffersPage /> },
              { path: 'attend/:code', element: <AttendPage /> },
              { path: 'preparation', element: <PreparationDashboardPage /> },
              { path: 'learning', element: <ProgrammesPage /> },
              { path: 'learning/tasks', element: <TasksPage /> },
              { path: 'learning/tasks/mine', element: <MyTasksPage /> },
              { path: 'learning/tasks/mine/:assigneeId', element: <MyTaskPage /> },
              { path: 'learning/tasks/:taskId', element: <TaskDetailPage /> },
              { path: 'learning/reviews', element: <ReviewsPage /> },
              { path: 'learning/groups', element: <GroupsPage /> },
              { path: 'learning/:pathId', element: <ProgrammeDetailPage /> },
              { path: 'questions', element: <QuestionBankPage /> },
              { path: 'interviews', element: <InterviewsPage /> },
              { path: 'interviews/:sessionId', element: <InterviewSessionPage /> },
              { path: 'assessments', element: <AssessmentsPage /> },
              { path: 'assessments/:assessmentId', element: <AssessmentDetailPage /> },
              { path: 'assessments/:assessmentId/attempts/:attemptId', element: <AttemptPage /> },
              { path: 'assessments/:assessmentId/results/:attemptId', element: <StaffAttemptPage /> },
            ],
          },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]);
