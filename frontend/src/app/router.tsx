import { Navigate, Outlet, createBrowserRouter, useLocation, useParams } from 'react-router-dom';
import { LuLoaderCircle } from 'react-icons/lu';
import { useAuth } from '@/lib/auth';
import { PublicLayout } from '@/components/layouts/PublicLayout';
import { AppLayout } from '@/components/layouts/AppLayout';
import { EmptyState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { HomePage } from '@/modules/public/HomePage';
import { AcceptInvitationPage, ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from '@/modules/auth/AuthPages';
import { ConsentGate } from '@/modules/account/ConsentGate';
import { OrgGate } from '@/modules/organization/shared';
import { CrashPage } from '@/lib/report-error';
import { Link } from 'react-router-dom';
import { Suspense, lazy, useRef, type ComponentType } from 'react';

/** Each screen's code is fetched when first visited, so the first page load stays small. */
function lazyPage(load: () => Promise<ComponentType>) {
  const Inner = lazy(async () => ({ default: await load() }));
  return function LazyPage() {
    return (
      <Suspense fallback={<div className="grid min-h-[40vh] place-items-center" role="status" aria-label="Loading"><LuLoaderCircle className="size-6 animate-spin text-muted-foreground" /></div>}>
        <Inner />
      </Suspense>
    );
  };
}

const SeasonsPage = lazyPage(() => import('@/modules/placements/SeasonsPage').then((m) => m.SeasonsPage));
const AtRiskPage = lazyPage(() => import('@/modules/placements/AtRiskPage').then((m) => m.AtRiskPage));
const DriveDayPage = lazyPage(() => import('@/modules/placements/DriveDayPage').then((m) => m.DriveDayPage));
const PlanPage = lazyPage(() => import('@/modules/placements/PlanPage').then((m) => m.PlanPage));
const ExperiencesPage = lazyPage(() => import('@/modules/experiences/ExperiencePages').then((m) => m.ExperiencesPage));
const CompanyBriefPage = lazyPage(() => import('@/modules/experiences/ExperiencePages').then((m) => m.CompanyBriefPage));
const AskPage = lazyPage(() => import('@/modules/ask/AskPages').then((m) => m.AskPage));
const QuestionPage = lazyPage(() => import('@/modules/ask/AskPages').then((m) => m.QuestionPage));
const VerifyOfferPage = lazyPage(() => import('@/modules/public/VerifyOfferPage').then((m) => m.VerifyOfferPage));
const ErrorsPage = lazyPage(() => import('@/modules/super-admin/ErrorsPage').then((m) => m.ErrorsPage));
const MarksImportPage = lazyPage(() => import('@/modules/students/MarksImportPage').then((m) => m.MarksImportPage));
const PrivacyRequestsPage = lazyPage(() => import('@/modules/super-admin/PrivacyRequestsPage').then((m) => m.PrivacyRequestsPage));
const CompanyInterviewsPage = lazyPage(() => import('@/modules/company-drive/InterviewsPage').then((m) => m.InterviewsPage));
const CompanyOffersPage = lazyPage(() => import('@/modules/company-drive/OffersPage').then((m) => m.OffersPage));
const CompanyNetworkPage = lazyPage(() => import('@/modules/company-drive/network').then((m) => m.CompanyNetworkPage));
const CompanyVisitsPage = lazyPage(() => import('@/modules/company-drive/visits').then((m) => m.CompanyVisitsPage));
const OfficeVisitsPage = lazyPage(() => import('@/modules/company-drive/visits').then((m) => m.OfficeVisitsPage));
const InterviewerPage = lazyPage(() => import('@/modules/company-drive/InterviewerPage').then((m) => m.InterviewerPage));
const TestEditorPage = lazyPage(() => import('@/modules/company-drive/TestEditorPage').then((m) => m.TestEditorPage));
const CompanyTestPage = lazyPage(() => import('@/modules/company-drive/StudentTest').then((m) => m.CompanyTestPage));
const ShortlistPage = lazyPage(() => import('@/modules/company-drive/ShortlistPage').then((m) => m.ShortlistPage));
const CompanyConsolePage = lazyPage(() => import('@/modules/company-drive/CompanyPages').then((m) => m.CompanyConsolePage));
const AboutPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.AboutPage));
const AIPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.AIPage));
const AlumniPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.AlumniPage));
const CollegesPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.CollegesPage));
const FaqPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.FaqPage));
const FeaturesPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.FeaturesPage));
const RecruitersPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.RecruitersPage));
const StudentsPage = lazyPage(() => import('@/modules/public/MarketingPages').then((m) => m.StudentsPage));
const AccessibilityPage = lazyPage(() => import('@/modules/public/LegalPages').then((m) => m.AccessibilityPage));
const CookiesPage = lazyPage(() => import('@/modules/public/LegalPages').then((m) => m.CookiesPage));
const GrievancePage = lazyPage(() => import('@/modules/public/LegalPages').then((m) => m.GrievancePage));
const PrivacyPage = lazyPage(() => import('@/modules/public/LegalPages').then((m) => m.PrivacyPage));
const TermsPage = lazyPage(() => import('@/modules/public/LegalPages').then((m) => m.TermsPage));
const ContactPage = lazyPage(() => import('@/modules/public/ContactPage').then((m) => m.ContactPage));
const RegisterOrganizationPage = lazyPage(() => import('@/modules/auth/RegisterOrganizationPage').then((m) => m.RegisterOrganizationPage));
const AccountPage = lazyPage(() => import('@/modules/account/AccountPages').then((m) => m.AccountPage));
const JoinOrganizationPage = lazyPage(() => import('@/modules/account/AccountPages').then((m) => m.JoinOrganizationPage));
const NotificationsPage = lazyPage(() => import('@/modules/account/AccountPages').then((m) => m.NotificationsPage));
const WorkspacesPage = lazyPage(() => import('@/modules/account/AccountPages').then((m) => m.WorkspacesPage));
const OrganizationDetailPage = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.OrganizationDetailPage));
const OrganizationsPage = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.OrganizationsPage));
const PlatformAuditPage = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.PlatformAuditPage));
const PlatformDashboard = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.PlatformDashboard));
const RequestDetailPage = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.RequestDetailPage));
const RequestsPage = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.RequestsPage));
const UsersPage = lazyPage(() => import('@/modules/super-admin/PlatformPages').then((m) => m.UsersPage));
const OrgOverviewPage = lazyPage(() => import('@/modules/organization/OverviewPage').then((m) => m.OrgOverviewPage));
const InvitationsPage = lazyPage(() => import('@/modules/organization/MembersPages').then((m) => m.InvitationsPage));
const MemberDetailPage = lazyPage(() => import('@/modules/organization/MembersPages').then((m) => m.MemberDetailPage));
const MembersPage = lazyPage(() => import('@/modules/organization/MembersPages').then((m) => m.MembersPage));
const RoleHistoryPage = lazyPage(() => import('@/modules/organization/MembersPages').then((m) => m.RoleHistoryPage));
const RoleEditorPage = lazyPage(() => import('@/modules/organization/RolesPages').then((m) => m.RoleEditorPage));
const RolesPage = lazyPage(() => import('@/modules/organization/RolesPages').then((m) => m.RolesPage));
const AcademicsPage = lazyPage(() => import('@/modules/organization/InstitutionPages').then((m) => m.AcademicsPage));
const OrgAuditPage = lazyPage(() => import('@/modules/organization/InstitutionPages').then((m) => m.OrgAuditPage));
const SettingsPage = lazyPage(() => import('@/modules/organization/InstitutionPages').then((m) => m.SettingsPage));
const ImportStudentsPage = lazyPage(() => import('@/modules/students/StudentsPages').then((m) => m.ImportStudentsPage));
const MyProfilePage = lazyPage(() => import('@/modules/students/StudentsPages').then((m) => m.MyProfilePage));
const StudentDetailPage = lazyPage(() => import('@/modules/students/StudentsPages').then((m) => m.StudentDetailPage));
const StudentsListPage = lazyPage(() => import('@/modules/students/StudentsPages').then((m) => m.StudentsPage));
const AlumniDirectoryPage = lazyPage(() => import('@/modules/alumni/AlumniPages').then((m) => m.AlumniDirectoryPage));
const AlumniProfilePage = lazyPage(() => import('@/modules/alumni/AlumniPages').then((m) => m.AlumniProfilePage));
const EventsPage = lazyPage(() => import('@/modules/alumni/AlumniPages').then((m) => m.EventsPage));
const MentorshipPage = lazyPage(() => import('@/modules/alumni/AlumniPages').then((m) => m.MentorshipPage));
const ReferralDetailPage = lazyPage(() => import('@/modules/alumni/AlumniPages').then((m) => m.ReferralDetailPage));
const ReferralsPage = lazyPage(() => import('@/modules/alumni/AlumniPages').then((m) => m.ReferralsPage));
const SharedProfilePage = lazyPage(() => import('@/modules/public/SharedProfilePage').then((m) => m.SharedProfilePage));
const AnnouncementsPage = lazyPage(() => import('@/modules/announcements/AnnouncementsPage').then((m) => m.AnnouncementsPage));
const AnalyticsPage = lazyPage(() => import('@/modules/analytics/AnalyticsPage').then((m) => m.AnalyticsPage));
const DiscoveryPage = lazyPage(() => import('@/modules/companies/DiscoveryPage').then((m) => m.DiscoveryPage));
const CompaniesPage = lazyPage(() => import('@/modules/companies/CompaniesPages').then((m) => m.CompaniesPage));
const CompanyDetailPage = lazyPage(() => import('@/modules/companies/CompaniesPages').then((m) => m.CompanyDetailPage));
const FollowUpsPage = lazyPage(() => import('@/modules/companies/CompaniesPages').then((m) => m.FollowUpsPage));
const DriveEditorPage = lazyPage(() => import('@/modules/placements/DrivesPages').then((m) => m.DriveEditorPage));
const DrivesPage = lazyPage(() => import('@/modules/placements/DrivesPages').then((m) => m.DrivesPage));
const OffersPage = lazyPage(() => import('@/modules/placements/DrivesPages').then((m) => m.OffersPage));
const PlacementPolicyPage = lazyPage(() => import('@/modules/placements/DrivesPages').then((m) => m.PlacementPolicyPage));
const PlacementsOverviewPage = lazyPage(() => import('@/modules/placements/DrivesPages').then((m) => m.PlacementsOverviewPage));
const DriveDetailPage = lazyPage(() => import('@/modules/placements/DriveDetailPage').then((m) => m.DriveDetailPage));
const AttendPage = lazyPage(() => import('@/modules/placements/StudentPlacementPages').then((m) => m.AttendPage));
const MyOffersPage = lazyPage(() => import('@/modules/placements/StudentPlacementPages').then((m) => m.MyOffersPage));
const OpportunitiesPage = lazyPage(() => import('@/modules/placements/StudentPlacementPages').then((m) => m.OpportunitiesPage));
const OpportunityDetailPage = lazyPage(() => import('@/modules/placements/StudentPlacementPages').then((m) => m.OpportunityDetailPage));
const RecruiterDrivePage = lazyPage(() => import('@/modules/recruiter/RecruiterPages').then((m) => m.RecruiterDrivePage));
const RecruiterHomePage = lazyPage(() => import('@/modules/recruiter/RecruiterPages').then((m) => m.RecruiterHomePage));
const RecruiterInvitePage = lazyPage(() => import('@/modules/recruiter/RecruiterPages').then((m) => m.RecruiterInvitePage));
const RecruiterOffersPage = lazyPage(() => import('@/modules/recruiter/RecruiterPages').then((m) => m.RecruiterOffersPage));
const RecruiterOverviewPage = lazyPage(() => import('@/modules/recruiter/RecruiterPages').then((m) => m.RecruiterOverviewPage));
const RecruiterProposeDrivePage = lazyPage(() => import('@/modules/recruiter/RecruiterPages').then((m) => m.RecruiterProposeDrivePage));
const PreparationDashboardPage = lazyPage(() => import('@/modules/learning/LearningPages').then((m) => m.PreparationDashboardPage));
const ProgrammeDetailPage = lazyPage(() => import('@/modules/learning/LearningPages').then((m) => m.ProgrammeDetailPage));
const ProgrammesPage = lazyPage(() => import('@/modules/learning/LearningPages').then((m) => m.ProgrammesPage));
const GroupsPage = lazyPage(() => import('@/modules/learning/TasksPages').then((m) => m.GroupsPage));
const MyTaskPage = lazyPage(() => import('@/modules/learning/TasksPages').then((m) => m.MyTaskPage));
const MyTasksPage = lazyPage(() => import('@/modules/learning/TasksPages').then((m) => m.MyTasksPage));
const ReviewsPage = lazyPage(() => import('@/modules/learning/TasksPages').then((m) => m.ReviewsPage));
const TaskDetailPage = lazyPage(() => import('@/modules/learning/TasksPages').then((m) => m.TaskDetailPage));
const TasksPage = lazyPage(() => import('@/modules/learning/TasksPages').then((m) => m.TasksPage));
const InterviewSessionPage = lazyPage(() => import('@/modules/interviews/InterviewPages').then((m) => m.InterviewSessionPage));
const InterviewsPage = lazyPage(() => import('@/modules/interviews/InterviewPages').then((m) => m.InterviewsPage));
const AssessmentDetailPage = lazyPage(() => import('@/modules/assessments/AssessmentPages').then((m) => m.AssessmentDetailPage));
const AssessmentsPage = lazyPage(() => import('@/modules/assessments/AssessmentPages').then((m) => m.AssessmentsPage));
const AttemptPage = lazyPage(() => import('@/modules/assessments/AssessmentPages').then((m) => m.AttemptPage));
const QuestionBankPage = lazyPage(() => import('@/modules/assessments/AssessmentPages').then((m) => m.QuestionBankPage));
const StaffAttemptPage = lazyPage(() => import('@/modules/assessments/AssessmentPages').then((m) => m.StaffAttemptPage));

function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LuLoaderCircle className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />
    </div>
  );
}

function RequireAuth() {
  const { status, user } = useAuth();
  // Nothing loads until the terms are accepted. If they change while a page is open, it stays put so typed work isn't lost.
  const opened = useRef(false);
  if (user && !user.consentRequired) opened.current = true;
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'anonymous') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <>{opened.current && <Outlet />}<ConsentGate /></>;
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

export const router = createBrowserRouter([{ errorElement: <CrashPage />, children: [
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
  { path: '/invitations/:token', element: <><InvitationRoute /><ConsentGate /></> },
  { path: '/p/:token', element: <SharedProfilePage /> },
  { path: '/verify-offer/:code', element: <VerifyOfferPage /> },
  { path: '/interview', element: <InterviewerPage /> },
  { path: '/recruiter-invite/:token', element: <><RecruiterInvitePage /><ConsentGate /></> },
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
              { path: 'errors', element: <ErrorsPage /> },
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
              { path: 'students/marks', element: <MarksImportPage /> },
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
              { path: 'placements/seasons', element: <SeasonsPage /> },
              { path: 'placements/check-on', element: <AtRiskPage /> },
              { path: 'plan', element: <PlanPage /> },
              { path: 'ask', element: <AskPage /> },
              { path: 'ask/:questionId', element: <QuestionPage /> },
              { path: 'experiences', element: <ExperiencesPage /> },
              { path: 'experiences/:companyId', element: <CompanyBriefPage /> },
              { path: 'placements/policy', element: <PlacementPolicyPage /> },
              { path: 'drives', element: <DrivesPage /> },
              { path: 'campus-visits', element: <OfficeVisitsPage /> },
              { path: 'drives/new', element: <DriveEditorPage /> },
              { path: 'drives/:driveId', element: <DriveDetailPage /> },
              { path: 'drives/:driveId/day', element: <DriveDayPage /> },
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
] }]);
