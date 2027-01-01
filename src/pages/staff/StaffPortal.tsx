import { rtoZone } from "@/lib/brandText";
import { inVictoria, rto } from "@/lib/rto";
import { MyFormsGate } from "@/components/portal/MyForms";
import { RecordDrawer } from "@/router/recordDrawer";
import PasswordSection from "@/components/account/PasswordSection";
import StaffMfaGate from "@/components/StaffMfaGate";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { routeOn } from "@/lib/modules";
import PartOutlet from "@/components/ui/PartOutlet";
import { supabase } from "@/pages/admin/lib/supabase";
import LoadingState from "@/components/ui/LoadingState";
import { Button } from "@/pages/admin/components/ui";
import WorkspaceShell, { type NavEntry } from "@/pages/agency/components/WorkspaceShell";
import { claimStaffAccount, getMyStaff, staffDocumentUrl, type MyStaff, type StaffDocument } from "@/lib/staffApi";
import { STAFF_STATUS_LABEL } from "@/lib/staffStatus";
import { ALERT, Badge, LINK } from "@/components/hr/HrUi";
import { showName } from "@/lib/personName";
import { fmtDate, fmtDay } from "@/lib/hrTime";
import { hrNumber } from "@/lib/hrRules";
import { myTeam, type MyTeam } from "@/lib/hrmsApi";
import { myAttendance } from "@/lib/attendance";
import { JOB_TYPE_LABEL, PAY_TYPE_LABEL } from "../../../supabase/functions/_shared/hr-template";
import { formatPhone } from "../../../supabase/functions/_shared/validation/phone";
import MySigningDocuments from "@/components/signing/MySigningDocuments";
import TodayClasses from "@/components/timetable/TodayClasses";
import TrainerDeliveryDay from "@/components/timetable/TrainerDeliveryDay";
import BookingsHub from "@/pages/bookings/BookingsHub";
import HoursDeliveredPage from "@/pages/admin/lms/HoursDeliveredPage";
import RescheduleClassesPage from "@/pages/admin/lms/RescheduleClassesPage";
import TrainerMyUnits from "@/pages/admin/lms/TrainerMyUnits";
import PunchCard from "./components/PunchCard";
import MyHoursSummary from "./components/MyHoursSummary";
import MyLeave from "./components/MyLeave";
import HolidaysList from "./components/HolidaysList";
import StaffHomePage from "./StaffHomePage";
import MyAttendance from "@/components/attendance/MyAttendance";
import PunchPanel from "@/components/attendance/PunchPanel";
import ApprovalsCard from "@/components/approvals/ApprovalsCard";
import { useMyAttendance } from "@/components/attendance/useMyAttendance";
import MonitoringDisclosure from "@/components/attendance/MonitoringDisclosure";

/**
 * STAFF-PORTAL (owner 2026-12-02: "a proper menu like student and agent for staff / trainer, and screens for them"): an ACTIVE staff
 * member's pages sit in the same sidebar workspace as the Student and Agency portals (WorkspaceShell). The old one-page My HR is split
 * into Home, Timesheet, Leave, Documents and My profile; My workspace, My classes, Assessments, Bookings and (for managers) the
 * team pages keep their own screens inside the menu. Anyone not yet active (offer sent / signed, or no staff record) still sees only
 * the pre-active page (StaffHomePage), with no menu.
 */

interface StaffPortalState { me: MyStaff; team: MyTeam | null }
const StaffContext = createContext<StaffPortalState | null>(null);
function useStaff(): StaffPortalState {
  const value = useContext(StaffContext);
  if (!value) throw new Error("Staff pages are used inside the Staff Portal.");
  return value;
}

const ROLE_LABEL: Record<string, string> = { admin: "Admin", trainer: "Trainer" };
const DAY = 86_400_000;
const TONE = { ok: "success", soon: "warn", expired: "primary", none: "muted" } as const;
const CRUMBS: Record<string, string> = {
  // rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  workspace: "Trainer workspace", units: "My units", timetable: "My schedule", cohorts: "Intake / Batches", reschedule: "Reschedule classes", assessments: "Assessments", timesheet: "Punch in / out", leave: "Leave", documents: "Documents",
  profile: "My profile", "my-id": "My ID", bookings: "Bookings", team: "My team", timesheets: "Team timesheets", attendance: "Attendance",
};

function expiryState(date: string | null): { label: string; tone: keyof typeof TONE } {
  if (!date) return { label: "No expiry", tone: "none" };
  const days = Math.floor((new Date(`${date}T00:00:00`).getTime() - Date.now()) / DAY);
  const when = fmtDate(date);
  if (days < 0) return { label: `Expired ${when}`, tone: "expired" };
  if (days <= hrNumber("hrms.document_expiring_soon_days", 30)) return { label: `Expires ${when}`, tone: "soon" };
  return { label: `Expires ${when}`, tone: "ok" };
}

export function StaffPageTitle({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <div className="mb-[var(--page-head-gap)] flex flex-wrap items-end justify-between gap-3 border-b border-background-200 pb-[calc(var(--page-head-gap)*0.8)]">
      <div>
        <h1 className="font-heading text-[length:var(--page-title)] font-bold leading-tight text-foreground-950">{title}</h1>
        {intro ? <p className="mt-1.5 max-w-2xl text-sm text-foreground-600">{intro}</p> : null}
      </div>
      {actions}
    </div>
  );
}
function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="mb-5 rounded-card border border-background-200 bg-background-50 p-5" data-testid={testId}>
      <h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}
function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-1.5 sm:grid-cols-[180px_1fr]">
      <dt className="text-sm text-foreground-600">{label}</dt>
      <dd className="text-sm text-foreground-900">{value || "—"}</dd>
    </div>
  );
}
// TRAINER-PORTAL (owner 2026-12-07: "change name of staff to trainer and manage that workspace like trainer"): a trainer's portal is
// the Trainer Portal, its menu ordered around teaching (workspace, classes, units with their resources and assessments, marking,
// cohorts, rescheduling) before the HR pages. Other staff keep the Staff Portal name. The addresses stay /staff/... (links kept).
// rule-policy: technical trainer-portal 2026-12-07 owner (TRAINER-PORTAL): portal name by the staff role; no configurable value.
const portalName = (me: MyStaff) => (me.role === "trainer" ? "Trainer Portal" : "Staff Portal");
const fullName = (me: MyStaff) => showName([me.profile.first_name, me.profile.middle_name, me.profile.last_name].filter(Boolean).join(" "));

/** The layout of /staff: loads the signed-in person's staff record once; active staff get the menu, everyone else the pre-active page. */
export default function StaffPortalLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [me, setMe] = useState<MyStaff | null | undefined>(undefined);
  const [team, setTeam] = useState<MyTeam | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  const [attendance, setAttendance] = useState<{ on: boolean; manager: boolean }>({ on: false, manager: false });
  useEffect(() => {
    void supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) { setSignedOut(true); return; }
      try {
        let mine = await getMyStaff();
        if (mine?.status === "offer_signed") mine = await claimStaffAccount().catch(() => mine);
        setMe(mine);
        // STAFF-ATTENDANCE: its menu items show only while attendance is switched on
        if (mine?.status === "active") myAttendance().then((a) => setAttendance({ on: a.on, manager: !!a.isManager || !!a.isAdmin }), () => undefined);
        if (mine?.status === "active") myTeam().then(setTeam, () => setTeam(null));
      } catch (e) { setError(e instanceof Error ? e.message : "We could not load your staff record."); setMe(null); }
    });
  }, []);
  const signOut = useCallback(() => { void supabase.auth.signOut().then(() => navigate("/login", { replace: true })); }, [navigate]);

  if (signedOut) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (me === undefined && !error) return <div className="flex min-h-screen items-center justify-center bg-background-100 p-6"><LoadingState variant="spinner" label="Loading your workspace" /></div>;
  // Not active (or no record): the pre-active page only, wherever the link pointed.
  if (!me || me.status !== "active") return location.pathname === "/staff" ? <StaffHomePage /> : <Navigate to="/staff" replace />;

  const manager = !!team && (team.isManager || team.isAdmin);
  const pending = team ? team.pendingLeave + (team.pendingOptional ?? 0) : 0;
  const trainer = me.role === "trainer";
  const portal = portalName(me);
  const nav: NavEntry[] = [
    { to: "/staff", label: "Home", icon: "ri-home-5-line", end: true },
    { to: "/staff/workspace", label: "Trainer workspace", icon: "ri-briefcase-4-line" },
    // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value.
    { to: "/staff/timetable", label: "My schedule", icon: "ri-calendar-2-line" },
    // rule-policy: technical trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): My units (resources and assessments) for trainers; no configurable value.
    ...(trainer ? [{ to: "/staff/units", label: "My units", icon: "ri-folder-open-line" }] : []),
    { to: "/staff/assessments", label: "Assessments & marking", icon: "ri-edit-box-line" },
    { to: "/staff/cohorts", label: "Intake / Batches", icon: "ri-group-2-line" },
    // rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
    { to: "/staff/reschedule", label: "Reschedule classes", icon: "ri-calendar-event-line" },
    // rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): one Attendance while it is on (Settings › Attendance), the old Punch in / out while it is off (ONE-PUNCH).
    ...(attendance.on ? [{ to: "/staff/attendance", label: "Attendance", icon: "ri-user-follow-line" }, ...(attendance.manager ? [{ to: "/staff/team/attendance", label: "Team attendance", icon: "ri-group-line" }] : [])] : [{ to: "/staff/timesheet", label: "Punch in / out", icon: "ri-time-line" }]),
    { to: "/staff/leave", label: "Leave & holidays", icon: "ri-sun-line" },
    { to: "/staff/documents", label: "My documents", icon: "ri-folder-3-line" },
    { to: "/staff/bookings", label: "Bookings", icon: "ri-calendar-check-line" },
    ...(manager ? [
      { to: "/staff/team/timesheets", label: "Team timesheets", icon: "ri-team-line" },
      { to: "/staff/team/leave", label: pending ? `Leave approvals (${pending})` : "Leave approvals", icon: "ri-checkbox-circle-line" },
    ] : []),
    { to: "/staff/my-id", label: "My cards", icon: "ri-id-card-line" }, // DIGITAL-ID, BUSINESS-CARD
    { to: "/staff/profile", label: "My profile", icon: "ri-user-3-line" },
  ];
  const parts = location.pathname.replace(/^\/staff\/?/, "").split("/").filter(Boolean);
  const crumbs = [{ label: portal, to: "/staff" }, ...parts.map((part, i) => ({ label: CRUMBS[part] ?? part, to: `/staff/${parts.slice(0, i + 1).join("/")}` }))];
  const roleLabel = me.role ? ROLE_LABEL[me.role] ?? me.role : "Staff";
  return (
    <StaffMfaGate>
    <WorkspaceShell portalLabel={portal} workspaceName={me.employment?.jobTitle || portal} roleLabel={roleLabel}
      roleSuffix={me.employment?.department ? <span className="text-foreground-400">&middot; {me.employment.department}</span> : null}
      nav={nav.filter((entry) => routeOn(entry.to))} displayName={fullName(me) || me.profile.email} email={me.profile.email} profileTo="/staff/profile"
      notificationsTo="/staff/assessments?tab=notifications" crumbs={crumbs} onSignOut={signOut} staff>
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): forms published from Document Studio to this workspace (fixed rules UNIVERSAL-FORMS); display only, the server decides who sees a form. */}
      <MyFormsGate />
      <StaffContext.Provider value={{ me, team }}><PartOutlet /><RecordDrawer area="staff" /></StaffContext.Provider>
    </WorkspaceShell>
    </StaffMfaGate>
  );
}

/** Home: today's classes, the day's delivery (punch in), the punch card and shortcuts. */
export function StaffDashboardPage() {
  const { me, team } = useStaff();
  const attendance = useMyAttendance();
  const cards = [
    { to: "/staff/workspace", icon: "ri-briefcase-4-line", title: "Trainer workspace", text: "Your classes, attendance, marking to do and students' units." },
    ...(me.role === "trainer" ? [{ to: "/staff/units", icon: "ri-folder-open-line", title: "My units", text: "Upload and manage resources and assessment files for the units you teach." }] : []),
    { to: "/staff/assessments", icon: "ri-edit-box-line", title: "Assessments", text: "Pending marking, your assessments, unit resources and students." },
    // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value.
    { to: "/staff/cohorts", icon: "ri-group-2-line", title: "Intake / Batches", text: "Your batches: class days and hours delivered." },
    { to: "/staff/reschedule", icon: "ri-calendar-event-line", title: "Reschedule classes", text: "Give any of your classes a new time; classes are never cancelled." },
    { to: "/staff/leave", icon: "ri-sun-line", title: "Leave & holidays", text: "Apply for leave and see the holidays." },
  ];
  return (
    <div className="mx-auto max-w-6xl max-sm:flex max-sm:flex-col" data-testid="staff-dashboard">
      <StaffPageTitle title={`Welcome, ${showName(me.profile.first_name) || fullName(me)}`} intro={new Date().toLocaleDateString("en-AU", { timeZone: rtoZone(), weekday: "long", day: "numeric", month: "long", year: "numeric" })} />
      {/* ATTENDANCE-APPROVALS: a manager's own team only */}
      {attendance.me?.isManager || team?.isManager ? <ApprovalsCard team className="mb-5" /> : null}
      {/* PHONE-APP (2026-12-19): on a phone the punch card and today's classes come first, the shortcuts after them */}
      <div className="mb-5 grid gap-3 max-sm:order-2 sm:grid-cols-2 lg:grid-cols-4">
        {cards.filter((c) => routeOn(c.to)).map((c) => (
          <Link key={c.to} to={c.to} className="rounded-card border border-background-200 bg-background-50 p-4 transition-colors hover:border-primary-300 hover:bg-primary-50/40">
            <i className={`${c.icon} text-2xl text-primary-600`} aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold text-foreground-950">{c.title}</p>
            <p className="mt-0.5 text-xs text-foreground-600">{c.text}</p>
          </Link>
        ))}
      </div>
      <div className="grid gap-5 max-sm:order-1 max-sm:mb-5 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 empty:hidden">
          <TodayClasses />
          {/* TRAINER-DELIVERY-DAY (owner, 2026-12-02): the trainer's classes day by day with Punch in */}
          <TrainerDeliveryDay className="mt-5" />
        </div>
        <div className="max-sm:order-first max-sm:[&>section]:mb-0">{attendance.me?.on ? <div className="mb-5"><PunchPanel me={attendance.me} load={attendance.load} /></div> : attendance.me || attendance.error ? <Section title="Punch card"><PunchCard /></Section> : null}</div>
      </div>
    </div>
  );
}

/** STAFF-ATTENDANCE (owner 2026-12-24): a staff member's own attendance. */
export function StaffMyAttendancePage() {
  const { me } = useStaff();
  return <div className="mx-auto max-w-5xl"><StaffPageTitle title="Attendance" /><MyAttendance trainer={me.role === "trainer"} /></div>;
}

export function StaffTimesheetPage() {
  const [punches, setPunches] = useState(0); // bumped after each punch so the summary re-reads
  const attendance = useMyAttendance();
  // ONE-PUNCH: while attendance is on this old address opens the one Attendance page
  if (attendance.me?.on) return <Navigate to="/staff/attendance" replace />;
  if (!attendance.me && !attendance.error) return <LoadingState variant="page" />;
  return (
    <div className="mx-auto max-w-5xl">
      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      <StaffPageTitle title="Punch in / out" intro="Your days worked come from your punches; your hours from the classes you delivered." />
      <Section title="Punch card"><PunchCard onChange={() => setPunches((n) => n + 1)} /></Section>
      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      <Section title="My days and hours"><MyHoursSummary refreshKey={punches} /></Section>
    </div>
  );
}

export function StaffLeavePage() {
  return (
    <div className="mx-auto max-w-5xl">
      <StaffPageTitle title="Leave & holidays" />
      <Section title="Leave"><MyLeave /></Section>
      <Section title={`Public holidays (${inVictoria() ? "Victoria" : rto().state})`}><HolidaysList /></Section>
      {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
      {/* LEAVE-AU (owner 2026-12-06): optional holidays (Diwali, Eid ...) are not used in Australia; hidden, data kept. */}
    </div>
  );
}

export function StaffDocumentsPage() {
  const { me } = useStaff();
  const [error, setError] = useState("");
  // Opens the window first (so the browser does not block it), then sends it to the short-lived link.
  const open = async (path: string) => {
    const win = window.open("", "_blank");
    try {
      const url = await staffDocumentUrl(path, 300);
      if (win) { win.opener = null; win.location.href = url; } else window.location.href = url;
    } catch (e) { win?.close(); setError(e instanceof Error ? e.message : "The file could not be opened."); }
  };
  return (
    <div className="mx-auto max-w-5xl">
      <StaffPageTitle title="My documents" />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      <Section title="Your documents" testId="my-hr-documents">
        {me.documents.length ? (
          <ul className="divide-y divide-background-200">
            {me.documents.map((d: StaffDocument) => {
              const expiry = expiryState(d.expiryDate);
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-testid="my-hr-document">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground-900">{d.category}</p>
                    <p className="truncate text-xs text-foreground-600">{d.filename}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span data-testid="my-hr-expiry"><Badge tone={TONE[expiry.tone]}>{expiry.label}</Badge></span>
                    <button type="button" onClick={() => void open(d.storagePath)} className={`text-sm ${LINK}`}>View</button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <p className="text-sm text-foreground-600">No documents.</p>}
      </Section>
      <MySigningDocuments className="mb-5" />
      <Section title="Signed offer" testId="my-hr-offer">
        {me.signedOffer ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-foreground-800">Signed on {fmtDay(me.signedOffer.signedAt)}</p>
            <Button variant="outline" icon="ri-file-text-line" onClick={() => void open(me.signedOffer!.signedPath)}>Open the signed offer</Button>
          </div>
        ) : <p className="text-sm text-foreground-600">No signed offer on file.</p>}
      </Section>
    </div>
  );
}

export function StaffProfilePage() {
  const { me } = useStaff();
  const p = me.profile;
  const address = [p.address_line2, p.address_street, p.address_suburb, p.address_state, p.address_postcode, p.address_country].filter(Boolean).join(", ");
  return (
    <div className="mx-auto max-w-5xl">
      <StaffPageTitle title="My profile" intro="To change your details, contact HR." />
      <Section title="Your role" testId="my-hr-role">
        <dl>
          <Row label="Name" value={fullName(me)} />
          <Row label="Role" value={me.role ? ROLE_LABEL[me.role] ?? me.role : ""} />
          <Row label="Joining date" value={me.joiningDate ? fmtDate(me.joiningDate) : ""} />
          <Row label="Status" value={STAFF_STATUS_LABEL[me.status]} />
        </dl>
      </Section>
      {me.employment ? (
        <Section title="Your employment" testId="my-hr-employment">
          <dl>
            <Row label="Job title" value={me.employment.jobTitle} />
            <Row label="Department" value={me.employment.department} />
            <Row label="Job type" value={me.employment.employmentType ? JOB_TYPE_LABEL[me.employment.employmentType] ?? "" : ""} />
            <Row label="Work location" value={me.employment.workLocation} />
            <Row label="Pay type" value={me.employment.payType ? PAY_TYPE_LABEL[me.employment.payType] : ""} />
            <Row label="Manager" value={me.employment.managerName ?? ""} />
          </dl>
        </Section>
      ) : null}
      <Section title="Your details" testId="my-hr-profile">
        <dl>
          <Row label="Email" value={p.email} />
          <Row label="Mobile" value={formatPhone(p.phone_e164)} />
          <Row label="Date of birth" value={p.date_of_birth ? fmtDate(p.date_of_birth, { day: "numeric", month: "short", year: "numeric" }) : ""} />
          <Row label="Address" value={address} />
          <Row label="Emergency contact" value={[p.emergency_name, p.emergency_relationship, p.emergency_phone_e164].filter(Boolean).join(" · ")} />
        </dl>
      </Section>
      <MonitoringDisclosure />
      <PasswordSection className="mb-5" />
    </div>
  );
}

/** Reschedule classes (RESCHEDULE-BOARD): the trainer's own classes, scoped in the database. */
export function StaffReschedulePage() {
  // rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  const { me } = useStaff();
  return <RescheduleClassesPage title="Reschedule classes" eyebrow={portalName(me)} />;
}

/** My units (TRAINER-UNIT-RESOURCES): the units this trainer teaches; each opens in a drawer to upload, move, show / hide and delete
 *  its resources and assessment files, as in the Admin view. */
export function StaffUnitsPage() {
  return <div className="mx-auto max-w-6xl">
    <StaffPageTitle title="My units" intro="The units you teach. Open a unit to add files into the right folder (Learning Materials, Assessments, Self-Assessment, Assessor Resources), show them to students, move or delete them." />
    <TrainerMyUnits title="Units you teach" />
  </div>;
}

export function StaffBookingsPage() {
  return <div className="mx-auto max-w-6xl"><BookingsHub /></div>;
}

/** Cohort / Intake for a trainer: only the batches they teach (scoped in the database); each unit's class days with Reschedule. */
export function StaffCohortsPage() {
  // rule-policy: technical staff-portal 2026-12-02 owner (STAFF-PORTAL): Cohort / Intake for trainers, their own batches only (scoped in the database); text shown only, no configurable value.
  const { me } = useStaff();
  return <HoursDeliveredPage view={{ title: "Intake / Batches", eyebrow: portalName(me),
    intro: "Your batches only. Pick a batch and a unit to see its class days; every class counts as delivered once it ends, the hours come from the timetable. A unit completes when its RTO hours are delivered and the assessment and office use are done." }} />;
}
