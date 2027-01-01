import LmsPage, { OldBatchRedirect } from "@/pages/admin/lms/LmsPage";
import BatchDrawerPage from "@/pages/admin/lms/BatchDrawer";
import StaffWorkspacePage from "@/pages/staff/WorkspacePage";
import CommunicationHubPage from "@/pages/admin/CommunicationHubPage";
import EmailManagementPage from "@/pages/admin/EmailManagementPage";
import IntegrationConnectionsPage from "@/pages/admin/integrations/ConnectionsPage";
import AxcelerateImportCentre from "@/pages/admin/integrations/AxcelerateImportCentre";
import TestingModePage from "@/pages/admin/integrations/TestingModePage";
import ApplicationStatusesPage from "@/pages/admin/ApplicationStatusesPage";
import { Navigate } from "react-router-dom";
import type { ReactElement } from "react";
import type { RouteObject } from "react-router-dom";
import { registerDrawerRoutes } from "@/router/recordDrawerCore";
import { registerAdminPages } from "@/router/adminOnly";
import { DrawerEscape, DrawerScreen } from "@/router/recordDrawer";
import { AgencyAssessmentInDrawer, AssessmentInDrawer, StudentInDrawer } from "@/router/drawerRecords";
import SiteLayout from "@/components/feature/SiteLayout";
import Home from "@/pages/home/page";
import ContentPageRoute from "@/pages/content/page";
import CmsPageRoute from "@/pages/content/CmsPageRoute";
import CoursesPage from "@/pages/courses/page";
import CourseDetailPage from "@/pages/course-detail/page";
import ContactPage from "@/pages/contact/page";
import EnrollPage from "@/pages/enroll/page";
import BecomeAnAgentPage from "@/pages/become-an-agent/page";
import AgentsPage from "@/pages/agents/page";
import FormsPoliciesPage from "@/pages/forms-policies/page";
import CareersPage from "@/pages/careers/page";
import CareerDetailPage from "@/pages/careers/detail/page";
import CareerApplyPage from "@/pages/careers/apply/page";
import CmsFormPage from "@/pages/form/page";
import { contentPages } from "@/data/pages";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import AcceptInvitePage from "@/pages/agency/accept-invite/page";
import ApplicationInvitePage from "@/pages/agency/application-invite/page";
import MyFeesPage from "@/pages/agency/fees/page";
import AgencyCoursesPage from "@/pages/agency/courses/page";
import MyAttendancePage from "@/pages/agency/attendance/page";
import MyHoursPage from "@/pages/agency/hours/page";
import ForgotPasswordPage from "@/pages/ForgotPasswordPage";

import PortalProviders from "@/pages/agency/components/PortalProviders";
import PortalLanding from "@/pages/agency/components/PortalLanding";
import RequirePortal from "@/pages/agency/components/RequirePortal";
import LoginPage from "@/pages/login/page";
import LoginRedirect from "@/pages/login/LoginRedirect";
import PortalDashboardPage from "@/pages/agency/dashboard/page";
import PortalApplicationsPage from "@/pages/agency/applications/page";
import NewApplicationPage from "@/pages/agency/applications/new/page";
import ApplicationDetailPage from "@/pages/agency/applications/detail/page";
import PortalDocumentsPage from "@/pages/agency/documents/page";
import PortalNotificationsPage from "@/pages/agency/notifications/page";
import AgencyProfilePage from "@/pages/agency/agency-profile/page";
import PortalProfilePage from "@/pages/agency/profile/page";
import AdminAgenciesPage from "@/pages/agency/agencies/page";
import AdminUsersPage from "@/pages/agency/users/page";
import AllApplicationsPage from "@/pages/agency/all-applications/page";
import AdminAuditLogPage from "@/pages/agency/audit-log/page";
import RegistrationWorkbenchPage from "@/pages/agency/registrations/page";
import AgencyWorkspacePage from "@/pages/agency/workspace/page";

import AdminProviders from "@/pages/admin/components/AdminProviders";
import AdminLayout from "@/pages/admin/components/AdminLayout";
import RequireAdmin, { RequireStaff } from "@/pages/admin/components/RequireAdmin";
import AdminSetPasswordPage from "@/pages/admin/SetPasswordPage";
import DashboardPage from "@/pages/admin/DashboardPage";
import AdminCoursesPage from "@/pages/admin/CoursesPage";
import CourseEditorPage from "@/pages/admin/CourseEditorPage";
import AdminPagesPage from "@/pages/admin/PagesPage";
import NavigationPage from "@/pages/admin/NavigationPage";
import FooterPage from "@/pages/admin/FooterPage";
import SettingsPage from "@/pages/admin/SettingsPage";
import DocumentsPage from "@/pages/admin/DocumentsPage";
import AdminFormsPage from "@/pages/admin/FormsPage";
import FormBuilderPage from "@/pages/admin/FormBuilderPage";
import AdminContactPage from "@/pages/admin/ContactPage";
import AdminSeoPage from "@/pages/admin/SeoPage";
import UsersPage from "@/pages/admin/UsersPage";
import BackupsPage from "@/pages/admin/BackupsPage";
import BusinessRulesPage from "@/pages/admin/businessRules/BusinessRulesPage";
import InstitutionPage from "@/pages/admin/InstitutionPage";
import ActivityPage from "@/pages/admin/ActivityPage";
import MyAccountPage from "@/pages/admin/MyAccountPage";
import NotificationLogPage from "@/pages/admin/NotificationLogPage";
import AgencyNewPage from "@/pages/admin/AgencyNewPage";
import AgencyRedirect from "@/pages/admin/AgencyRedirect";
import BusinessesPage from "@/pages/admin/BusinessesPage";
import BusinessDetailPage from "@/pages/admin/BusinessDetailPage";
import AdminAgentsPage from "@/pages/admin/AgentsPage";
import AgentDetailPage from "@/pages/admin/AgentDetailPage";
import StudentsPage from "@/pages/admin/StudentsPage";
import InductionDrawer, { InductionsRedirect } from "@/pages/admin/inductions/InductionDrawer";
import InductionDocumentView from "@/pages/admin/inductions/InductionDocumentView";
import InductionsPage from "@/pages/admin/inductions/InductionsPage";
import QualificationsRedirect from "@/pages/admin/QualificationsPage";
import TicketsPage, { TicketDetailPage } from "@/pages/admin/TicketsPage";
import PortalTicketsPage, { PortalTicketDetailPage } from "@/pages/agency/tickets/page";
import StaffPage from "@/pages/admin/StaffPage";
import StaffDetailPage from "@/pages/admin/StaffDetailPage";
import TemplatesPage from "@/pages/admin/TemplatesPage";
import StudioPage from "@/pages/admin/studio/StudioPage";
import DocumentFoldersPage from "@/pages/admin/DocumentFoldersPage";
import AdminSigningPage from "@/pages/admin/SigningPage";
import FinancePaymentsPage from "@/pages/admin/finance/PaymentsPage";
import FinanceInvoicesPage from "@/pages/admin/finance/InvoicesPage";
import FinancePaymentPlansPage from "@/pages/admin/finance/PaymentPlansPage";
import FinanceCommissionsPage from "@/pages/admin/finance/CommissionsPage";
import AgencyCommissionsPage from "@/pages/agency/commissions/page";
import SigningPage from "@/pages/SigningPage";
import GoPage from "@/pages/go/GoPage";
import EnquirePage, { StopPage } from "@/pages/enquire/EnquirePage";
import TipPage from "@/pages/enquire/TipPage";
import PayLinkPage from "@/pages/pay/PayLinkPage";
import GuardianSignPage from "@/pages/guardian-sign/page";
import TextInvitePage from "@/pages/TextInvitePage";
import PlatformPage from "@/pages/platform/PlatformPage";
import PrivacyPolicyPage from "@/pages/privacy/page";
import QiSurveyPage from "@/pages/survey/QiSurveyPage";
import { LegacyCandidateRedirect, LegacyEmployeeRedirect, LegacyStaffDetailRedirect } from "@/pages/admin/staffRoutes";
import CandidatesPage, { CandidateDetailPage } from "@/pages/admin/CandidatesPage";
import StaffPortalLayout, { StaffBookingsPage, StaffCohortsPage, StaffReschedulePage, StaffDashboardPage, StaffDocumentsPage, StaffLeavePage, StaffMyAttendancePage, StaffProfilePage, StaffTimesheetPage, StaffUnitsPage } from "@/pages/staff/StaffPortal";
import StaffAssessmentsPage from "@/pages/staff/AssessmentsPage";
import MarkingPage from "@/pages/staff/MarkingPage";
import AssessmentsPage from "@/pages/admin/assessments/AssessmentsPage";
import StudentAssessmentsPage from "@/pages/agency/assessments/page";
import StudentAssessmentPage from "@/pages/agency/assessments/detail/page";
import StudentLearningPage from "@/pages/agency/learning/page";
import MyCertificatesPage from "@/pages/agency/certificates/page";
import SharedCertificatesPage from "@/pages/shared/SharedCertificatesPage";
import MyQualificationPage from "@/pages/agency/qualification/page";
import MySchedulePage from "@/pages/agency/schedule/page";
import { PracticeRedirect } from "@/pages/agency/practice/page";
import StudentMessagesPage from "@/pages/agency/messages/page";
import StaffTimetablePage from "@/pages/staff/TimetablePage";
import CertificatePage from "@/pages/CertificatePage";
import VerifyCertificatePage from "@/pages/VerifyCertificatePage";
import PunchScanPage from "@/pages/PunchScanPage";
import DigitalIdCheckPage from "@/pages/DigitalIdCheckPage";
import AuditPage from "@/pages/AuditPage";
import BusinessCardPage from "@/pages/BusinessCardPage";
import PolicyPublicPage from "@/pages/PolicyPublicPage";
import MyIdPage from "@/pages/agency/my-id/page";
import StaffDigitalIdPage from "@/pages/staff/StaffDigitalIdPage";
import CompliancePage from "@/pages/admin/compliance/CompliancePage";
import SocialPage from "@/pages/admin/social/SocialPage";
import BoardAdminPage from "@/pages/admin/board/BoardAdminPage";
import DigitalIdsPage from "@/pages/admin/DigitalIdsPage";
import AttendancePage from "@/pages/admin/AttendancePage";
import AttendanceSettingsPage from "@/pages/admin/AttendanceSettingsPage";
import { TeamAttendancePage } from "@/pages/staff/AttendancePages";
import LetterCheckPage from "@/pages/LetterCheckPage";
import MyLettersPage from "@/pages/agency/letters/page";
import CareerBuilderPage from "@/pages/agency/career/page";
import StudentBoardPage from "@/pages/agency/board/page";
import { FriendsAddress } from "@/pages/agency/friends/page";
import FriendsPage from "@/pages/admin/friends/FriendsPage";
import FriendPage from "@/pages/enquire/FriendPage";
import LetterRequestsPage from "@/pages/admin/LetterRequestsPage";
import StaffOnboardingPage from "@/pages/staff/StaffOnboardingPage";
import StaffOfferPage from "@/pages/staff/StaffOfferPage";
import StaffWelcomePage from "@/pages/staff/StaffWelcomePage";
import JobsPage from "@/pages/admin/JobsPage";
import CourseFeesPage from "@/pages/admin/CourseFeesPage";
import OldCoursePage from "@/pages/admin/OldCoursePage";
import { TimesheetsRedirect } from "@/pages/admin/AttendancePage";
import TrainerHoursPage from "@/pages/admin/TrainerHoursPage";
import LeaveAdminPage from "@/pages/admin/LeaveAdminPage";
import LocationsPage from "@/pages/admin/LocationsPage";
import PublicHolidaysPage from "@/pages/admin/PublicHolidaysPage";
import PayrollPage from "@/pages/admin/PayrollPage";
import { TeamLeavePage, TeamTimesheetsPage } from "@/pages/staff/TeamPage";
import ApplicationsArea from "@/pages/admin/ApplicationsArea";
import KnowledgePage from "@/pages/admin/KnowledgePage";
import BookingsPage from "@/pages/bookings/BookingsPage";
import BookingsHub from "@/pages/bookings/BookingsHub";
import PublicBookingPage from "@/pages/bookings/PublicBookingPage";
import ManageBookingPage from "@/pages/bookings/ManageBookingPage";

const routes: RouteObject[] = [
  {
    path: "/",
    element: <SiteLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: "about-us", element: <ContentPageRoute data={contentPages["about-us"]} /> },
      { path: "our-courses", element: <CoursesPage /> },
      { path: "courses/:slug", element: <CourseDetailPage /> },
      { path: "information", element: <ContentPageRoute data={contentPages.information} /> },
      { path: "student-visa", element: <ContentPageRoute data={contentPages["student-visa"]} /> },
      { path: "oshc", element: <ContentPageRoute data={contentPages.oshc} /> },
      { path: "forms-policies", element: <FormsPoliciesPage /> },
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): link to or display of the privacy policy; no configurable value.
      { path: "privacy-policy", element: <PrivacyPolicyPage /> },
      { path: "forms/:id", element: <CmsFormPage /> },
      { path: "agents", element: <AgentsPage /> },
      { path: "become-an-agent", element: <BecomeAnAgentPage /> },
      { path: "careers", element: <CareersPage /> },
      { path: "careers/:id", element: <CareerDetailPage /> },
      { path: "careers/:id/apply", element: <CareerApplyPage /> },
      { path: "contact", element: <ContactPage /> },
      { path: "enroll-now", element: <EnrollPage /> },
      { path: "*", element: <CmsPageRoute /> },
    ],
  },
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/forgot-password",
    element: <ForgotPasswordPage />,
  },
  {
    path: "/reset-password",
    element: <ResetPasswordPage />,
  },
  // The password sign-up page is gone (HR-02b): old confirmation links land on Enroll now > Staff.
  { path: "/staff/apply", element: <Navigate to="/login?mode=enroll&as=staff" replace /> },
  { path: "/staff/onboard", element: <StaffOnboardingPage /> },
  { path: "/staff/offer", element: <StaffOfferPage /> },
  { path: "/sign", element: <SigningPage /> },
  // PAYMENT-CHARTS (2026-12-09): a Qualification's permanent pay link (no account): what is overdue now, paid by card.
  { path: "/go/:code", element: <GoPage /> }, // SOCIAL: a tracked link in a post
  { path: "/friend/:code", element: <FriendPage /> }, // BRING-A-FRIEND: a student's invite page
  { path: "/enquire", element: <EnquirePage /> }, // SOCIAL: the public enquiry page, one address per campaign
  { path: "/enquire/:code", element: <EnquirePage /> },
  { path: "/check-tip/:token", element: <TipPage /> }, // SOCIAL: a trainer checks one car tip
  { path: "/stop/:code", element: <StopPage /> }, // SOCIAL: the stop link in every message to a lead
  { path: "/pay/:token", element: <PayLinkPage /> },
  { path: "/platform", element: <PlatformPage /> }, // MULTI-TENANT: platform administrators only
  // QI-SURVEYS: a learner / employer Quality Indicator survey opened from its link (no account).
  { path: "/survey/:token", element: <QiSurveyPage /> },
  // APPLICATION-STUDENT-SIGNS: a parent / guardian signs a minor's application from the emailed link (no account; one-time code).
  { path: "/guardian-sign", element: <GuardianSignPage /> },
  // CONTACT-VERIFY: a CMS invitation opened from the text message (email confirmed with a code, then the password).
  { path: "/admin/text-invite", element: <TextInvitePage /> },
  { path: "/agency/text-invite", element: <TextInvitePage fn="portal-admin-users" /> },
  // BOOK-01: the booking module. /book/... and /booking work signed out (the emailed token is in the URL fragment).
  { path: "/bookings", element: <BookingsPage /> },
  { path: "/book/:handle", element: <PublicBookingPage /> },
  { path: "/book/:handle/:type", element: <PublicBookingPage /> },
  { path: "/booking", element: <ManageBookingPage /> },
  { path: "/staff/welcome", element: <StaffWelcomePage /> },
  // STAFF-PORTAL (owner 2026-12-02): an active staff member's pages in the sidebar workspace (like the Student / Agency portals);
  // anyone not active yet sees the pre-active page at /staff (StaffHomePage) and nothing else.
  {
    path: "/staff",
    element: <StaffPortalLayout />,
    children: [
      { index: true, element: <StaffDashboardPage /> },
      // Assessment Management for trainers / assessors (ASM-01): pending marking, assigned assessments, students, calendar.
      { path: "assessments", element: <StaffAssessmentsPage /> },
      { path: "timetable", element: <StaffTimetablePage /> },
      { path: "workspace", element: <StaffWorkspacePage /> },
      { path: "units", element: <StaffUnitsPage /> },
      { path: "cohorts", element: <StaffCohortsPage /> },
      // rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
      { path: "reschedule", element: <StaffReschedulePage /> },
      { path: "timesheet", element: <StaffTimesheetPage /> },
      { path: "leave", element: <StaffLeavePage /> },
      { path: "documents", element: <StaffDocumentsPage /> },
      { path: "profile", element: <StaffProfilePage /> },
      // DIGITAL-ID: a staff member's photo ID.
      { path: "my-id", element: <StaffDigitalIdPage /> },
      { path: "bookings", element: <StaffBookingsPage /> },
      // HRMS: a manager's view of their reports (outside the admin shell).
      { path: "team/timesheets", element: <TeamTimesheetsPage /> },
      { path: "team/leave", element: <TeamLeavePage /> },
      // STAFF-ATTENDANCE (owner 2026-12-24)
      { path: "attendance", element: <StaffMyAttendancePage /> },
      { path: "team/attendance", element: <TeamAttendancePage /> },
      { path: "team", element: <Navigate to="/staff/team/timesheets" replace /> },
    ],
  },
  { path: "/certificate/:id", element: <CertificatePage /> },
  // CERT-VERIFY: the public certificate check (no account).
  { path: "/verify", element: <VerifyCertificatePage /> },
  { path: "/verify/:code", element: <VerifyCertificatePage /> },
  // DIGITAL-ID (owner 2026-12-23): the page an ID's QR opens (no sign-in).
  { path: "/check-id/:code", element: <DigitalIdCheckPage /> },
  { path: "/punch/:code?", element: <PunchScanPage /> }, // OFFICE-QR: the code on the office wall
  // COMPLIANCE-MODULE section 7 (owner 2026-12-23): an auditor's read-only page (no sign-in; a code by email on first open).
  { path: "/audit/:token", element: <AuditPage /> },
  // BUSINESS-CARD (owner 2026-12-23): the public business card a QR or shared link opens (no sign-in).
  { path: "/card/:slug", element: <BusinessCardPage /> },
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen wording or display; no configurable value.
  { path: "/policies/:slug", element: <PolicyPublicPage /> }, // COMPLIANCE-MODULE: the current version of a policy
  // STUDENT-LETTERS (owner 2026-12-23): the page a letter's QR opens (no sign-in).
  { path: "/check-letter/:code", element: <LetterCheckPage /> },
  // CERT-SHARE: the documents behind a student's private link (no account; the token is after the #).
  { path: "/shared", element: <SharedCertificatesPage /> },
  // Marking keeps the whole screen for the workbook (no menu).
  { path: "/staff/assessments/attempts/:id", element: <MarkingPage /> },
  {
    path: "/agency",
    element: <PortalProviders />,
    children: [
      { path: "login", element: <LoginRedirect /> },
      { path: "accept-invite", element: <AcceptInvitePage /> },
      { path: "application-invite", element: <ApplicationInvitePage /> },
      {
        element: <RequirePortal />,
        children: [
          { index: true, element: <PortalLanding /> },
          { path: "dashboard", element: <PortalDashboardPage /> },
          { path: "workspace", element: <AgencyWorkspacePage /> },
          { path: "applications", element: <PortalApplicationsPage /> },
          { path: "applications/new", element: <NewApplicationPage /> },
          { path: "applications/:id", element: <ApplicationDetailPage /> },
          // STUDENTS-APPLICATIONS-MERGED (owner 2026-12-18): Students is part of the applications list.
          { path: "students", element: <Navigate to="/agency/applications" replace /> },
          { path: "documents", element: <PortalDocumentsPage /> },
          // MULTI-COURSE (MC-2): the courses of my business (an agency sees only its own courses of a student).
          { path: "courses", element: <AgencyCoursesPage /> },
          // Assessment Management for students (ASM-01): my assessments, the form, results, calendar.
          { path: "assessments", element: <StudentAssessmentsPage /> },
          { path: "assessments/:id", element: <StudentAssessmentPage /> },
          { path: "learning", element: <StudentLearningPage /> },
          // CERT-SHARE (owner 2026-12-22): the student's certificates and the links they share them with.
          { path: "certificates", element: <MyCertificatesPage /> },
          // DIGITAL-ID: the student's photo ID.
          { path: "my-id", element: <MyIdPage /> },
          // STUDENT-LETTERS: the student asks for letters.
          { path: "letters", element: <MyLettersPage /> },
          // CAREER-BUILDER: the student's career profile, resumes, cover letters and LinkedIn.
          { path: "career", element: <CareerBuilderPage /> },
          // STUDENT-BOARD: the Student board (the page itself shows nothing while the board is off or the person has no access).
          { path: "board", element: <StudentBoardPage /> },
          { path: "friends", element: <FriendsAddress /> }, // BRING-A-FRIEND: opens in the Student board; closed while the switch is off
          { path: "qualification", element: <MyQualificationPage /> },
          // MY-SCHEDULE-BOXES (owner 2026-12-10): the student's own schedule (week / month boxes, attendance, units).
          // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value.
          { path: "schedule", element: <MySchedulePage /> },
          // PORTAL-MENU-SPLIT (owner, 2026-12-04): My fees and My attendance are their own pages; My study plan is off the menu and its
          // address opens My Qualification.
          { path: "fees", element: <MyFeesPage /> },
          // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value.
          { path: "attendance", element: <MyAttendancePage /> },
          { path: "hours", element: <MyHoursPage /> },
          { path: "study-plan", element: <Navigate to="/agency/qualification" replace /> },
          // Practice is a tab of My learning now; old links keep working.
          { path: "practice", element: <PracticeRedirect /> },
          // MY-SCHEDULE-BOXES (owner 2026-12-10): the old timetable address opens My schedule.
          // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value.
          { path: "timetable", element: <Navigate to="/agency/schedule" replace /> },
          { path: "messages", element: <StudentMessagesPage /> },
          { path: "notifications", element: <PortalNotificationsPage /> },
          { path: "bookings", element: <BookingsHub /> },
          // ACM (client 2026-12-10): Commissions for every agency user (the agency accountant works only here)
          { path: "commissions", element: <AgencyCommissionsPage /> },
          { path: "tickets", element: <PortalTicketsPage /> },
          { path: "tickets/:id", element: <PortalTicketDetailPage /> },
          { path: "agency-profile", element: <AgencyProfilePage /> },
          { path: "profile", element: <PortalProfilePage /> },
          { path: "agencies", element: <AdminAgenciesPage /> },
          { path: "users", element: <AdminUsersPage /> },
          { path: "all-applications", element: <AllApplicationsPage /> },
          { path: "audit-log", element: <AdminAuditLogPage /> },
          { path: "registrations", element: <RegistrationWorkbenchPage /> },
        ],
      },
    ],
  },
  {
    path: "/admin",
    element: <AdminProviders />,
    children: [
      { path: "login", element: <LoginRedirect /> },
      { path: "set-password", element: <AdminSetPasswordPage /> },
      {
        element: <AdminLayout />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: "lms", element: <RequireAdmin><LmsPage /></RequireAdmin> },
          { path: "communication", element: <RequireAdmin><CommunicationHubPage /></RequireAdmin> },
          { path: "email-management", element: <RequireAdmin><EmailManagementPage /></RequireAdmin> },
          // INDUCTIONS-PAGE (owner 2026-12-18): LMS › Inductions, the sessions list (a session opens in a drawer)
          { path: "lms/inductions", element: <RequireAdmin><InductionsPage /></RequireAdmin> },
          { path: "lms/:area", element: <RequireAdmin><LmsPage /></RequireAdmin> },
          { path: "lms/batch/:id", element: <RequireAdmin><BatchDrawerPage /></RequireAdmin> },
          { path: "courses", element: <AdminCoursesPage /> },
          { path: "courses/:slug", element: <CourseEditorPage /> },
          { path: "pages", element: <AdminPagesPage /> },
          { path: "navigation", element: <NavigationPage /> },
          { path: "footer", element: <FooterPage /> },
          { path: "settings", element: <SettingsPage /> },
          { path: "documents", element: <DocumentsPage /> },
          { path: "forms", element: <AdminFormsPage /> },
          { path: "forms/:id", element: <FormBuilderPage /> },
          { path: "contact", element: <AdminContactPage /> },
          { path: "seo", element: <AdminSeoPage /> },
          {
            path: "applications",
            element: <RequireAdmin><ApplicationsArea /></RequireAdmin>,
            children: [
              { index: true, element: <AllApplicationsPage /> },
              { path: "new", element: <NewApplicationPage /> },
              { path: ":id", element: <ApplicationDetailPage /> },
            ],
          },
          { path: "agencies/new", element: <RequireAdmin><ApplicationsArea /></RequireAdmin>, children: [{ index: true, element: <AgencyNewPage /> }] },
          // Admin pages that used to open only inside the agency portal; administrators now never leave the CMS.
          { path: "audit-log", element: <RequireAdmin><ApplicationsArea /></RequireAdmin>, children: [{ index: true, element: <AdminAuditLogPage /> }] },
          { path: "registrations", element: <RequireAdmin><ApplicationsArea /></RequireAdmin>, children: [{ index: true, element: <RegistrationWorkbenchPage /> }] },
          { path: "portal-users", element: <RequireAdmin><ApplicationsArea /></RequireAdmin>, children: [{ index: true, element: <AdminUsersPage /> }] },
          // AGENCY-RENAME (owner 2026-12-18): Agencies and Consultants; the old Businesses / Agents addresses open them
          { path: "agencies", element: <RequireAdmin><BusinessesPage /></RequireAdmin> },
          { path: "agencies/:id", element: <RequireAdmin><BusinessDetailPage /></RequireAdmin> },
          { path: "consultants", element: <RequireAdmin><AdminAgentsPage /></RequireAdmin> },
          { path: "consultants/:id", element: <RequireAdmin><AgentDetailPage /></RequireAdmin> },
          { path: "businesses", element: <AgencyRedirect base="/admin/agencies" /> },
          { path: "businesses/:id", element: <AgencyRedirect base="/admin/agencies" /> },
          { path: "agents", element: <AgencyRedirect base="/admin/consultants" /> },
          { path: "agents/:id", element: <AgencyRedirect base="/admin/consultants" /> },
          { path: "students", element: <RequireAdmin><StudentsPage /></RequireAdmin> },
          { path: "students/:id", element: <RequireAdmin><StudentsPage /></RequireAdmin> },
          // INDUCTION-SESSIONS (owner 2026-12-09): Students › Inductions; a stored form opens in the record drawer
          // INDUCTION-DRAWER (owner 2026-12-15): the page is retired; its addresses open the Induction drawer over Students
          { path: "inductions", element: <RequireAdmin><InductionsRedirect /></RequireAdmin> },
          { path: "inductions/document/:id", element: <RequireAdmin><InductionsRedirect /></RequireAdmin> },
          { path: "qualifications", element: <RequireAdmin><QualificationsRedirect /></RequireAdmin> },
          { path: "qualifications/:id", element: <RequireAdmin><QualificationsRedirect /></RequireAdmin> },
          { path: "bookings", element: <BookingsHub /> },
          { path: "tickets", element: <RequireAdmin><TicketsPage /></RequireAdmin> },
          { path: "tickets/:id", element: <RequireAdmin><TicketDetailPage /></RequireAdmin> },
          // Staff group (HR-02j): Candidates, Employees, Jobs. The old Agencies > Staff addresses and the Master Data addresses of
          // 20261109153953 (/admin/candidates, /admin/employees) redirect here.
          { path: "staff", element: <Navigate to="/admin/staff/employees" replace /> },
          { path: "staff/employees", element: <RequireAdmin><StaffPage /></RequireAdmin> },
          { path: "staff/employees/org-chart", element: <Navigate to="/admin/staff/employees" replace /> }, // the org chart was removed
          { path: "staff/employees/:id", element: <RequireAdmin><StaffDetailPage /></RequireAdmin> },
          { path: "staff/candidates", element: <RequireAdmin><CandidatesPage /></RequireAdmin> },
          { path: "staff/candidates/:id", element: <RequireAdmin><CandidateDetailPage /></RequireAdmin> },
          { path: "jobs", element: <RequireAdmin><JobsPage /></RequireAdmin> },
          { path: "course-fees", element: <RequireAdmin><CourseFeesPage /></RequireAdmin> },
          // The old guided course page is gone: its addresses open the course on Courses (LMS › Setup › Courses).
          { path: "course-fees/:id", element: <OldCoursePage /> },
          { path: "courses/:id/:step", element: <OldCoursePage /> },
          // CONTINUOUS-ENROLMENT 6 F1 (owner 2026-11-29: "hide completely now"): the old intake screens open Unit batches.
          { path: "intakes", element: <Navigate to="/admin/lms/unit-batches" replace /> },
          { path: "intakes/:id", element: <Navigate to="/admin/lms/unit-batches" replace /> },
          // Rooms live in LMS › Locations & rooms (one place for rooms and their seats).
          { path: "classrooms", element: <Navigate to="/admin/lms/rooms" replace /> },
          // The old batch page: a batch is its intake (same id), so the address opens that intake.
          { path: "batches/:id", element: <OldBatchRedirect /> },
          // Assessment Management (ASM-01): library, builder, mapping, assignments, submissions, outcomes, reports, settings, audit.
          { path: "assessments", element: <RequireAdmin><AssessmentsPage /></RequireAdmin> },
          // ASSESSMENT-PANEL (owner 2026-12-04): a direct link opens the list with the assessment drawer on top
          { path: "assessments/:id", element: <RequireAdmin><AssessmentsPage /></RequireAdmin> },
          // HRMS (time & attendance, leave, pay schedules, public holidays, Payroll).
          { path: "staff/timesheets", element: <RequireAdmin><TimesheetsRedirect /></RequireAdmin> },
          // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
          { path: "staff/trainer-hours", element: <RequireAdmin><TrainerHoursPage /></RequireAdmin> },
          // LEAVE-AU (owner 2026-12-06: "allow all to insert and approve leaves"): every CMS user; the database decides what each may do.
          // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
          { path: "staff/leave", element: <LeaveAdminPage /> },
          { path: "staff/pay-schedules", element: <Navigate to="/admin/settings/attendance?tab=pay" replace /> },
          { path: "staff/locations", element: <RequireAdmin><LocationsPage /></RequireAdmin> },
          { path: "staff/holidays", element: <RequireAdmin><PublicHolidaysPage /></RequireAdmin> },
          { path: "staff/payroll", element: <RequireAdmin><PayrollPage /></RequireAdmin> },
          { path: "staff/xero-export", element: <Navigate to="/admin/staff/payroll" replace /> },
          { path: "staff/templates", element: <RequireAdmin><TemplatesPage /></RequireAdmin> },
          // rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): Documents › Folders, Admins only as the document library; no configurable value.
          { path: "staff/templates/folders", element: <RequireAdmin><DocumentFoldersPage /></RequireAdmin> },
          // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Menu › Document Studio, Admins only; no configurable value.
          { path: "studio", element: <RequireAdmin><StudioPage /></RequireAdmin> },
          { path: "finance/payments", element: <FinancePaymentsPage /> },
          { path: "finance/invoices", element: <RequireAdmin><FinanceInvoicesPage /></RequireAdmin> },
          // ACM (client 2026-12-10): Finance › Commissions (like Payments: any CMS user opens it, the finance roles act; the database checks every action).
          { path: "finance/commissions", element: <FinanceCommissionsPage /> },
          // PAYMENT-PLANS (owner 2026-12-07): Finance › Payment plans (admins).
          { path: "finance/payment-plans", element: <RequireAdmin><FinancePaymentPlansPage /></RequireAdmin> },
          { path: "signing", element: <RequireAdmin><AdminSigningPage /></RequireAdmin> },
          { path: "signing/:view", element: <RequireAdmin><AdminSigningPage /></RequireAdmin> },
          { path: "staff/jobs", element: <Navigate to="/admin/jobs" replace /> },
          { path: "candidates", element: <Navigate to="/admin/staff/candidates" replace /> },
          { path: "candidates/:id", element: <LegacyCandidateRedirect /> },
          { path: "employees", element: <Navigate to="/admin/staff/employees" replace /> },
          { path: "employees/:id", element: <LegacyEmployeeRedirect /> },
          { path: "employees/:id/onboarding", element: <LegacyEmployeeRedirect /> },
          { path: "staff/:id", element: <LegacyStaffDetailRedirect /> },
          { path: "notifications", element: <RequireAdmin><NotificationLogPage /></RequireAdmin> },
          { path: "users", element: <RequireAdmin><UsersPage /></RequireAdmin> },
          { path: "backups", element: <RequireAdmin><BackupsPage /></RequireAdmin> }, // SHAREPOINT-BACKUP
          // rule-policy: security social 2026-12-23 owner (SOCIAL): every staff member may open the address; the database decides what they see; no configurable value.
          { path: "social", element: <RequireStaff><SocialPage /></RequireStaff> },
          // rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): every staff member may open the address; the database decides what they see; no configurable value.
          { path: "board", element: <RequireStaff><BoardAdminPage /></RequireStaff> },
          { path: "friends", element: <RequireStaff><FriendsPage /></RequireStaff> }, // BRING-A-FRIEND: Admin and RTO Manager (the database decides)
          { path: "id-cards", element: <RequireAdmin><DigitalIdsPage /></RequireAdmin> }, // DIGITAL-ID
          // rule-policy: security staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): admins only here; managers use the Staff Portal; no configurable value.
          { path: "staff/attendance", element: <RequireAdmin><AttendancePage /></RequireAdmin> },
          { path: "settings/attendance", element: <RequireAdmin><AttendanceSettingsPage /></RequireAdmin> },
          // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen wording or display; no configurable value.
          { path: "compliance", element: <RequireStaff><CompliancePage /></RequireStaff> }, // COMPLIANCE-MODULE: the database decides (Admin, RTO Manager, CEO)
          // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
          { path: "letter-requests", element: <RequireStaff><LetterRequestsPage /></RequireStaff> }, // STUDENT-LETTERS
          { path: "business-rules", element: <RequireAdmin><BusinessRulesPage /></RequireAdmin> },
          { path: "institution", element: <RequireAdmin><InstitutionPage /></RequireAdmin> },
          { path: "my-account", element: <MyAccountPage /> },
          { path: "activity", element: <ActivityPage /> },
          { path: "integrations", element: <IntegrationConnectionsPage /> },
          { path: "integrations/overview", element: <Navigate to="/admin/integrations" replace /> },
          { path: "integrations/applications", element: <IntegrationConnectionsPage /> },
          { path: "integrations/add", element: <IntegrationConnectionsPage /> },
          { path: "integrations/credentials", element: <IntegrationConnectionsPage /> },
          { path: "integrations/webhooks", element: <IntegrationConnectionsPage /> },
          { path: "integrations/sync-history", element: <IntegrationConnectionsPage /> },
          { path: "integrations/logs", element: <IntegrationConnectionsPage /> },
          { path: "integrations/settings", element: <RequireAdmin><IntegrationConnectionsPage /></RequireAdmin> },
          { path: "integrations/axcelerate", element: <RequireAdmin><AxcelerateImportCentre /></RequireAdmin> },
          { path: "integrations/testing-mode", element: <RequireAdmin><TestingModePage /></RequireAdmin> },
          { path: "knowledge", element: <RequireAdmin><KnowledgePage /></RequireAdmin> },
          { path: "settings/application-statuses", element: <RequireAdmin><ApplicationStatusesPage /></RequireAdmin> },
          // The Document Extraction page was removed; old links land on the dashboard.
          { path: "knowledge/documents", element: <Navigate to="/admin" replace /> },
        ],
      },
    ],
  },
];

// STAY-ON-SCREEN (owner, 2026-12-04: "Take whole application no jumps in application only drawers"): the records each area opens in a
// drawer over the screen (src/router/recordDrawer.tsx); the drawer's own addresses, the same pages as above without their screen layout.
// rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
const markingRoute: RouteObject = { path: "/staff/assessments/attempts/:id", element: <MarkingPage /> };
registerDrawerRoutes("admin", [
  {
    path: "/admin/applications",
    element: <RequireAdmin><ApplicationsArea /></RequireAdmin>,
    // DRAWER-CLOSE-ON-FINISH (owner 2026-12-08: "when the application is finished, close the drawer"): finishing, submitting, cancelling or
    // deleting goes to the applications list; in the drawer that address closes it (it showed an empty drawer).
    children: [{ index: true, element: <DrawerEscape /> }, { path: "new", element: <NewApplicationPage /> }, { path: ":id", element: <ApplicationDetailPage /> }],
  },
  { path: "/admin/agencies/:id", element: <RequireAdmin><BusinessDetailPage /></RequireAdmin> },
  { path: "/admin/businesses/:id", element: <RequireAdmin><BusinessDetailPage /></RequireAdmin> },
  { path: "/admin/consultants/:id", element: <RequireAdmin><AgentDetailPage /></RequireAdmin> },
  { path: "/admin/agents/:id", element: <RequireAdmin><AgentDetailPage /></RequireAdmin> },
  { path: "/admin/students/:id", element: <RequireAdmin><StudentInDrawer /></RequireAdmin> },
  { path: "/admin/assessments/:id", element: <RequireAdmin><AssessmentInDrawer /></RequireAdmin> },
  { path: "/admin/tickets/:id", element: <RequireAdmin><TicketDetailPage /></RequireAdmin> },
  { path: "/admin/staff/employees/:id", element: <RequireAdmin><StaffDetailPage /></RequireAdmin> },
  { path: "/admin/staff/candidates/:id", element: <RequireAdmin><CandidateDetailPage /></RequireAdmin> },
  { path: "/admin/forms/:id", element: <FormBuilderPage /> },
  { path: "/admin/courses/:slug", element: <CourseEditorPage /> },
  { path: "/admin/courses/:id/:step", element: <OldCoursePage /> },
  // a tool screen opened for one item (a course's setup or calendars, an enrolment, an old intake, office use)
  { path: "/admin/lms/batch/:id", element: <RequireAdmin><BatchDrawerPage /></RequireAdmin> },
  { path: "/admin/lms/:area", element: <RequireAdmin><DrawerScreen area="admin"><LmsPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/assessments", element: <RequireAdmin><DrawerScreen area="admin"><AssessmentsPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/users", element: <RequireAdmin><DrawerScreen area="admin"><UsersPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/inductions/document/:id", element: <RequireAdmin><InductionDocumentView /></RequireAdmin> },
  // INDUCTION-DRAWER (owner 2026-12-15): Students › Induction
  { path: "/admin/inductions", element: <RequireAdmin><InductionDrawer /></RequireAdmin> },
  // ALL-DRAWERS (owner 2026-12-09)
  { path: "/admin/agencies/new", element: <RequireAdmin><AgencyNewPage /></RequireAdmin> },
  { path: "/admin/finance/payments", element: <RequireAdmin><DrawerScreen area="admin"><FinancePaymentsPage /></DrawerScreen></RequireAdmin> },
  // ACM-004 (owner 2026-12-10): RTO Managers who are CMS Editors open commission records too; the database checks every read and action.
  { path: "/admin/finance/commissions", element: <RequireStaff><DrawerScreen area="admin"><FinanceCommissionsPage /></DrawerScreen></RequireStaff> },
  { path: "/admin/signing/:view", element: <RequireAdmin><DrawerScreen area="admin"><AdminSigningPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/qualifications/:id", element: <RequireAdmin><QualificationsRedirect /></RequireAdmin> },
  // COMPLIANCE-MODULE (owner 2026-12-23): a compliance check's screen opens in the drawer over Compliance (?from=compliance)
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): drawer routes for screens opened from Compliance; no configurable value.
  { path: "/admin/agencies", element: <RequireAdmin><DrawerScreen area="admin"><BusinessesPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/business-rules", element: <RequireAdmin><DrawerScreen area="admin"><BusinessRulesPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/communication", element: <RequireAdmin><DrawerScreen area="admin"><CommunicationHubPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/documents", element: <RequireAdmin><DrawerScreen area="admin"><DocumentsPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/integrations", element: <RequireAdmin><DrawerScreen area="admin"><IntegrationConnectionsPage /></DrawerScreen></RequireAdmin> },
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): drawer route opened from Compliance; no configurable value.
  { path: "/admin/pages", element: <RequireAdmin><DrawerScreen area="admin"><AdminPagesPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/settings", element: <RequireAdmin><DrawerScreen area="admin"><SettingsPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/staff/employees", element: <RequireAdmin><DrawerScreen area="admin"><StaffPage /></DrawerScreen></RequireAdmin> },
  { path: "/admin/students", element: <RequireAdmin><DrawerScreen area="admin"><StudentsPage /></DrawerScreen></RequireAdmin> },
  markingRoute,
]);
registerDrawerRoutes("agency", [
  { path: "/agency/applications/new", element: <NewApplicationPage /> },
  { path: "/agency/applications/:id", element: <ApplicationDetailPage /> },
  { path: "/agency/tickets/:id", element: <PortalTicketDetailPage /> },
  { path: "/agency/assessments/:id", element: <AgencyAssessmentInDrawer /> },
  { path: "/agency/users", element: <DrawerScreen area="agency"><AdminUsersPage /></DrawerScreen> },
]);
registerDrawerRoutes("staff", [markingRoute]);

// the menu asks this list, so it never offers a page the person cannot open
const guarded = (route: RouteObject): boolean => (route.element as ReactElement | null | undefined)?.type === RequireAdmin;
const cmsPages = (list: RouteObject[], base: string, inside: boolean): { path: string; admin: boolean }[] => list.flatMap((route) => {
  const path = route.path ? (route.path.startsWith("/") ? route.path : `${base}/${route.path}`) : base, admin = inside || guarded(route);
  return [...(route.element && (route.path || route.index) ? [{ path, admin }] : []), ...cmsPages(route.children ?? [], path, admin)];
});
registerAdminPages(cmsPages(routes.filter((route) => route.path === "/admin"), "", false));

export default routes;
