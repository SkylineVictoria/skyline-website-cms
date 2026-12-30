import { brandText } from "@/lib/brandText";
import { RecordDrawer } from "@/router/recordDrawer";
import StaffMfaGate from "@/components/StaffMfaGate";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { moduleOn, routeOn } from "@/lib/modules";
import PartOutlet from "@/components/ui/PartOutlet";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { discardDrafts, unsavedDraftKeys } from "@/lib/assessment/autosave";
import { ROLE_LABELS } from "@/pages/agency/lib/portalData";
import WorkspaceShell, { type NavEntry } from "@/pages/agency/components/WorkspaceShell";
import { PaymentNoticeBanner } from "@/components/finance/PaymentNotices";
import { PrivacyNoticeGate } from "@/components/portal/PrivacyNoticeGate";
import { MyFormsGate } from "@/components/portal/MyForms";
import AgencyAssistant from "@/pages/agency/components/AgencyAssistant";
import StudentAssistant from "@/components/assistant/StudentAssistant";
import { useBoardState } from "@/lib/board";
import { useFriendState } from "@/lib/friends";

// Agency roles get a short list: the workspace holds the business profile, agents and candidates.
// Profile, sign-out and notifications live in the header; "Add candidate" lives in the workspace (a consultant's; the Global Admin adds users).
const AGENCY_NAV: NavEntry[] = [
  { to: "/agency/workspace", label: "Workspace", icon: "ri-building-2-line" },
  { to: "/agency/applications", label: "Applications", icon: "ri-file-list-3-line", end: true },
  { to: "/agency/courses", label: "Courses", icon: "ri-graduation-cap-line" },
  { to: "/agency/documents", label: "Documents", icon: "ri-folder-3-line" },
  { to: "/agency/bookings", label: "Bookings", icon: "ri-calendar-check-line" },
  { to: "/agency/tickets", label: "Support tickets", icon: "ri-customer-service-2-line" },
];

// A student sees their own applications and documents only.
// PORTAL-MENU-SPLIT (owner, 2026-12-04): My record is My Qualification; its Profile, Fees and Progress & attendance tabs are menu entries
// (My Profile, My fees, My attendance); My study plan is no longer on the menu (its address opens My Qualification).
const STUDENT_NAV: NavEntry[] = [
  { to: "/agency/applications", label: "My applications", icon: "ri-file-list-3-line", end: true },
  { to: "/agency/qualification", label: "My Qualification", icon: "ri-graduation-cap-line" },
  // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): menu link to the student's own schedule; no configurable value.
  { to: "/agency/schedule", label: "My schedule", icon: "ri-calendar-2-line" },
  { to: "/agency/profile", label: "My Profile", icon: "ri-user-line" },
  // FEES-PAYMENTS-NAME (owner 2026-12-09): "My fees" is "Fees & payments".
  { to: "/agency/fees", label: "Fees & payments", icon: "ri-bill-line" },
  // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value.
  { to: "/agency/attendance", label: "My attendance", icon: "ri-user-follow-line" },
  // rule-policy: technical my-hours 2026-12-06 owner (MY-HOURS): menu link to the student's hours and classes; no configurable value.
  { to: "/agency/hours", label: "My hours & classes", icon: "ri-timer-line" },
  { to: "/agency/learning", label: "My learning", icon: "ri-book-open-line" },
  { to: "/agency/assessments", label: "My assessments", icon: "ri-edit-box-line" },
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): menu link to the student's certificates; no configurable value.
  { to: "/agency/certificates", label: "My certificates", icon: "ri-award-line" },
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): menu link to the student's photo ID; no configurable value.
  { to: "/agency/my-id", label: "My ID", icon: "ri-id-card-line" },
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): menu link to the student's letters; no configurable value.
  { to: "/agency/letters", label: "Letters", icon: "ri-mail-open-line" },
  // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): menu link to the student's career builder; no configurable value.
  { to: "/agency/career", label: "Career builder", icon: "ri-briefcase-4-line" },
  { to: "/agency/documents", label: "My documents", icon: "ri-folder-3-line" },
  { to: "/agency/messages", label: "Messages", icon: "ri-chat-3-line" },
  { to: "/agency/bookings", label: "Bookings", icon: "ri-calendar-check-line" },
  { to: "/agency/tickets", label: "Support tickets", icon: "ri-customer-service-2-line" },
];

const BOARD_NAV: NavEntry = { to: "/agency/board", label: "Student board", icon: "ri-layout-grid-line" };
const FRIEND_NAV: NavEntry = { to: "/agency/friends", label: "Bring a friend", icon: "ri-user-add-line" };

// MY-UNITS-WITH-CLASSES (owner, 2026-12-04: "my application seems clutter fix ui"): the header names the page the student is on.
const studentPageName = (pathname: string) =>
  [...STUDENT_NAV, BOARD_NAV, FRIEND_NAV].filter((n) => pathname === n.to || pathname.startsWith(`${n.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]?.label ?? "Student Portal";

const SLIT_NAV: NavEntry[] = [
  { to: "/agency/dashboard", label: "Dashboard", icon: "ri-dashboard-3-line" },
  { to: "/agency/agencies", label: "Agencies", icon: "ri-building-2-line" },
  { to: "/agency/all-applications", label: "All Applications", icon: "ri-file-list-3-line" },
  { to: "/agency/notifications", label: "Notifications", icon: "ri-notification-3-line" },
  { to: "/agency/audit-log", label: "Audit Log", icon: "ri-history-line" },
];

const CRUMB_LABELS: Record<string, string> = {
  friends: "Bring a friend",
  tickets: "Support tickets",
  bookings: "Bookings",
  dashboard: "Dashboard",
  applications: "Applications",
  students: "Students",
  new: "New application",
  workspace: "Workspace",
  documents: "Documents",
  assessments: "Assessments",
  learning: "My learning",
  certificates: "My certificates",
  "my-id": "My ID",
  letters: "Letters",
  career: "Career builder",
  qualification: "My Qualification",
  fees: "Fees & payments",
  // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value.
  attendance: "My attendance",
  timetable: "My timetable",
  // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value.
  schedule: "My schedule",
  messages: "Messages",
  notifications: "Notifications",
  "agency-profile": "Agency Profile",
  profile: "My Profile",
  agencies: "Agencies",
  users: "Users",
  "all-applications": "All Applications",
  "audit-log": "Audit Log",
  registrations: "Registrations",
};

function buildCrumbs(pathname: string): { label: string; to?: string }[] {
  const parts = pathname.replace(/^\/agency\/?/, "").split("/").filter(Boolean);
  const crumbs: { label: string; to?: string }[] = [{ label: "Agency Portal", to: "/agency" }];
  let acc = "/agency";
  parts.forEach((part, index) => {
    acc += `/${part}`;
    const label = CRUMB_LABELS[part] ?? (index > 0 && parts[index - 1] === "applications" ? "Application" : index > 0 && parts[index - 1] === "tickets" ? "Ticket" : part);
    crumbs.push({ label, to: acc });
  });
  return crumbs;
}

const FOOTER_LINK = "flex items-center gap-2.5 rounded-md px-3 py-2 text-label font-medium text-foreground-700 transition-colors hover:bg-background-100";

export default function PortalLayout() {
  const { authUser, role, profile, agency, signOut, adminBranch } = usePortalAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const displayName = profile?.fullName?.trim() || authUser?.name || "User";
  const isSlit = role === "slit_admin";
  const isStudent = role === "student";
  // PORTAL-MY-STUDENTS (owner 2026-11-27): the business admin agent sees "Our <business> Students / Applications" (the whole
  // business); an agent sees "My students / My applications" (only their own).
  const ours = agency?.name ?? "";
  // STUDENTS-APPLICATIONS-MERGED (owner 2026-12-18): one entry, the applications list (one row per student's application).
  // STUDENTS-APPLICATIONS-PLAIN (owner 2026-12-18: "only show student and applications dont show company name"): no business name.
  const agencyNav: NavEntry[] = AGENCY_NAV.map((entry) => entry.to === "/agency/applications" ? { ...entry, label: "Students & Applications" } : entry);
  // STUDENT-APPLICATION-ONLY (owner 2026-12-08: "student must see only application"): until the student has a Qualification
  // (enrolled), the portal is My applications only; the other student pages open once they are enrolled.
  // rule-policy: technical student-application-only 2026-12-08 owner (STUDENT-APPLICATION-ONLY): applicants see My applications only; no configurable value.
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isStudent) return undefined;
    let live = true;
    void supabase.rpc("portal_my_qualifications").then(({ data, error }) => {
      // A failed read never locks an enrolled student out: the full menu shows.
      // rule-policy: technical student-application-only 2026-12-08 owner (STUDENT-APPLICATION-ONLY): applicants see My applications only; no configurable value.
      if (live) setEnrolled(error ? true : Array.isArray(data) && data.length > 0);
    });
    return () => { live = false; };
  }, [isStudent]);
  // rule-policy: technical student-application-only 2026-12-08 owner (STUDENT-APPLICATION-ONLY): applicants see My applications only; no configurable value.
  const applicantOnly = isStudent && enrolled !== true;
  const applicantPath = (path: string) => path.startsWith("/agency/applications") || path.startsWith("/agency/notifications")
    || path === "/agency/profile"; // CHANGE-PASSWORD: My profile holds only their password and sign-in until they are enrolled
  useEffect(() => {
    // rule-policy: technical student-application-only 2026-12-08 owner (STUDENT-APPLICATION-ONLY): applicants see My applications only; no configurable value.
    if (isStudent && enrolled === false && !applicantPath(location.pathname)) navigate("/agency/applications", { replace: true });
  }, [isStudent, enrolled, location.pathname, navigate]);
  // ACM-004 (client 2026-12-10): the agency accountant is financial-only (Commissions, support tickets, profile, notifications); every
  // agency user has Commissions (consultants see their dashboard, reports, library and announcements there, never batches).
  // rule-policy: technical acm-portal 2026-12-10 client (ACM-004): the accountant's pages; no configurable value.
  const isAccountant = role === "agency_accountant";
  const accountantPath = (path: string) => ["/agency/commissions", "/agency/tickets", "/agency/profile", "/agency/notifications"].some((p) => path.startsWith(p));
  useEffect(() => {
    if (isAccountant && !accountantPath(location.pathname)) navigate("/agency/commissions", { replace: true });
  }, [isAccountant, location.pathname, navigate]);
  const commissions: NavEntry = { to: "/agency/commissions", label: role === "agent" ? "Agency hub" : "Commissions", icon: "ri-hand-coin-line" };
  // STUDENT-BOARD (owner 2026-12-23): the Student board shows in the menu only while it is on and this student may use it.
  // rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
  const boardState = useBoardState(isStudent && enrolled === true && moduleOn("board"));
  const friendState = useFriendState(isStudent && enrolled === true && moduleOn("board")); // BRING-A-FRIEND: a tab of the Student board; its own link only for a student without the board
  const studentNav = [...STUDENT_NAV.slice(0, 1), ...(boardState?.on && boardState.role === "student" ? [BOARD_NAV] : boardState && friendState?.on && friendState.role === "student" ? [FRIEND_NAV] : []), ...STUDENT_NAV.slice(1)];
  const nav = (isSlit ? SLIT_NAV : isStudent ? (applicantOnly ? STUDENT_NAV.filter((entry) => entry.to === "/agency/applications") : studentNav)
    : isAccountant ? [commissions, { to: "/agency/tickets", label: "Support tickets", icon: "ri-customer-service-2-line" }]
    // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
    : role === "agency_admin" ? [...agencyNav, commissions, { to: "/agency/users", label: "Users", icon: "ri-group-line" }]
    // BRANCH-ADMIN (owner 2026-12-21): a Branch Admin also manages their branch (its consultants and details)
    // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): the Branch Admin's page; no configurable value.
    : role === "agent" && adminBranch ? [...agencyNav, commissions, { to: "/agency/users", label: "My branch", icon: "ri-store-2-line" }] : [...agencyNav, commissions]).filter((entry) => routeOn(entry.to));
  const crumbs = buildCrumbs(location.pathname).map((crumb, index) => (index === 0 && isStudent ? { ...crumb, label: "Student Portal" } : crumb));
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  const workspaceName = isSlit ? brandText("SLIT Administration") : isStudent ? studentPageName(location.pathname) : agency?.name || "Agency";

  // assessment answers still waiting to be saved (kept in this browser): the student is asked before signing out (owner 2026-11-26)
  const [unsavedAsk, setUnsavedAsk] = useState(false);
  const handleSignOut = async (discard = false) => {
    if (!discard && authUser?.id && unsavedDraftKeys(authUser.id).length) { setUnsavedAsk(true); return; }
    if (discard && authUser?.id) discardDrafts(authUser.id);
    setUnsavedAsk(false);
    try { await signOut(); navigate("/login"); }
    catch { /* The active editor displays its save error and retains values. */ }
  };

  return (
    <StaffMfaGate portal>
    <WorkspaceShell
      portalLabel={isStudent ? "Student Portal" : isSlit ? "Admin · Applications" : "Agency Portal"}
      workspaceName={workspaceName}
      /* // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value. */
      roleLabel={role === "agent" && adminBranch ? `Branch Admin, ${adminBranch.name}` : role ? ROLE_LABELS[role] : ""}
      roleSuffix={!isSlit && agency?.code ? <span className="text-foreground-400">&middot; {agency.code}</span> : null}
      nav={nav}
      sidebarFooter={isSlit ? (
        <>
          <Link to="/admin" className={`mb-0.5 ${FOOTER_LINK}`}>
            <i className="ri-shield-keyhole-line text-lg" aria-hidden="true" />
            Back to Admin CMS
          </Link>
          <Link to="/" className={FOOTER_LINK}>
            <i className="ri-external-link-line text-lg" aria-hidden="true" />
            View public website
          </Link>
        </>
      ) : null}
      displayName={displayName}
      email={authUser?.email}
      profileTo="/agency/profile"
      notificationsTo="/agency/notifications"
      crumbs={crumbs}
      onSignOut={() => void handleSignOut()}
    >
      {/* PAYMENT-PLANS (owner 2026-12-07): payment notices on the portal instead of emails. */}
      {isStudent ? <PaymentNoticeBanner /> : null}
      {/* AVETMISS-81-READINESS (owner 2026-12-09): the NCVER privacy notice until the student has acknowledged it. */}
      {isStudent ? <PrivacyNoticeGate /> : null}
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): forms published from Document Studio to this workspace (fixed rules UNIVERSAL-FORMS); display only, the server decides who sees a form. */}
      {isSlit ? null : <MyFormsGate />}
      <PartOutlet />
      <RecordDrawer area="agency" />
      {/* AGENCY-ASSISTANT (owner 2026-12-11): the agents' chat assistant, a drawer over any agency screen. */}
      {role === "agency_admin" || role === "agent" ? <AgencyAssistant role={role} /> : null}
      {/* ASSISTANT-EVERYWHERE (owner 2026-12-11): the student's assistant; an applicant gets their application and tickets only */}
      {isStudent && enrolled !== null ? <StudentAssistant applicantOnly={applicantOnly} /> : null}
      {unsavedAsk ? <div className="popup-drawer fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="signout-unsaved-title" data-testid="signout-unsaved">
        <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
          <h2 id="signout-unsaved-title" className="text-base font-semibold text-foreground-900">You have unsaved answers</h2>
          <p className="mt-2 text-sm text-foreground-700">You have unsaved answers. Reconnect to save them, or they'll be lost when you sign out.</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className="min-h-[44px] rounded-lg border border-red-300 px-4 text-sm font-semibold text-red-700" onClick={() => void handleSignOut(true)} data-testid="signout-discard">Discard them and sign out</button>
            <button type="button" className="min-h-[44px] rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white" onClick={() => setUnsavedAsk(false)} data-testid="signout-cancel" autoFocus>Cancel</button>
          </div>
        </div>
      </div> : null}
    </WorkspaceShell>
    </StaffMfaGate>
  );
}
