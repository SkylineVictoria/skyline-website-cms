import { useDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { ConfirmDialog, Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, Saved } from "@/components/hr/HrUi";
import AxcelerateBadge from "@/components/axcelerate/AxcelerateBadge";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useState } from "react";
import { hrNumber } from "@/lib/hrRules";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import { Avatar } from "@/pages/admin/components/cohorts-simple/batchKit";
import { MoreMenu, type MenuItem } from "@/pages/admin/components/rto/overlay";
import { openPersonMessages } from "@/lib/commPopup";
import PersonDetails from "@/pages/admin/components/hrms/PersonDetails";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import SubjectSigningPanel from "./components/signing/SubjectSigningPanel";
import { Button, Card, SidePopups } from "@/pages/admin/components/ui";
import EmployeeFormDialog from "@/pages/admin/components/EmployeeFormDialog";
import LeaveBalancesCard from "@/pages/admin/components/hrms/LeaveBalancesCard";
import PayrollCard, { PayrollNote } from "@/pages/admin/components/hrms/PayrollCard";
import EmployeeMessages from "@/pages/admin/components/hrms/EmployeeMessages";
import StaffOnboardingDetail from "@/pages/admin/StaffOnboardingDetail";
import EmployeeDocumentsUpload from "@/pages/admin/components/EmployeeDocumentsUpload";
import StaffCoursesCard from "@/pages/admin/components/hrms/StaffCoursesCard";
import TrainerDevelopmentCard from "@/pages/admin/components/hrms/TrainerDevelopmentCard";
import { staffAdminActions } from "@/lib/staffApi";
import {
  EMPLOYEE_STATUS_LABEL, employeeDocumentUrl, getEmployee, removeEmployeeDocument, setEmployeeStatus, type EmployeeDetail,
} from "@/lib/employeesApi";
import { STAFF_EMPLOYEES_PATH } from "@/pages/admin/lib/staffRoutes";
import DeactivateStaff from "@/components/staff/DeactivateStaff";

const fullName = (e: EmployeeDetail) => showName([e.firstName, e.lastName].filter(Boolean).join(" ")) || e.email;
const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const date = (value: string) => new Date(value).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/**
 * HRMS > Employees > one person. Someone still in onboarding (applied, document link sent, documents submitted, offer sent or signed)
 * gets the onboarding page: document link, document review, offer letter, activation. Active / Inactive employees get this page
 * (details, documents, bank, pay); "Onboarding and offer" opens their onboarding page too (?view=onboarding).
 */
// DRAWERS-ONLY (owner 2026-12-09: "in place of a popup can we only use a drawer"): every popup on this screen slides in from the right.
export default function StaffDetailPage() {
  return <SidePopups><StaffDetailPageScreen /></SidePopups>;
}
function StaffDetailPageScreen() {
  const [params] = useSearchParams();
  const [status, setStatus] = useState<string | null>(null);
  if (params.get("view") === "onboarding" || (status !== null && status !== "active" && status !== "inactive")) return <StaffOnboardingDetail />;
  return <SimpleEmployeePage onStatus={setStatus} />;
}

/** Staff > Employees > one employee: their details, Active / Inactive, and the documents an Admin uploads for them. */
function SimpleEmployeePage({ onStatus }: { onStatus: (status: string) => void }) {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [employee, setEmployee] = useState<EmployeeDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState((location.state as { message?: string } | null)?.message ?? "");
  const [editing, setEditing] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmLink, setConfirmLink] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; category: string; filename: string } | null>(null);
  const [shownLink, setShownLink] = useState<{ link: string; expiresAt?: string } | null>(null);

  const load = useCallback(async () => {
    try { const next = await getEmployee(id); onStatus(next.status); setEmployee(next); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The employee could not be loaded."); }
  }, [id, onStatus]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const act = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(done); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); }
    finally { setBusy(false); }
  };

  const view = async (path: string) => {
    try { window.open(await employeeDocumentUrl(path), "_blank", "noopener,noreferrer"); }
    catch (e) { setError(e instanceof Error ? e.message : "The document could not be opened."); }
  };

  if (!employee) {
    return <div>
      {error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="person" rows={4} label="Loading employee" />}
      <p className="mt-4"><Link to={STAFF_EMPLOYEES_PATH} className="text-sm font-medium text-foreground-950 hover:underline">Back to Employees</Link></p>
    </div>;
  }

  const active = employee.status === "active";
  // HR-SCREENS-COMPACT (owner 2026-12-29): one slim header (who, what they do, status, start date) with one main button and the rest in the menu; then the tabs, opening on Details.
  const tab = (["details", "documents", "pay", "signing", "messages"] as const).find((t) => t === params.get("tab")) ?? "details";
  const goTab = (next: string) => setParams(next === "details" ? {} : { tab: next });
  const canSignIn = employee.hasLogin && !!employee.passwordSet, asks = active && !canSignIn, name = fullName(employee), start = employee.employment?.joiningDate;
  const menu: MenuItem[] = [
    ...(asks ? [{ label: "Message", icon: "ri-chat-3-line", onClick: () => { void openPersonMessages("staff", employee.id).then((problem) => { if (problem) setError(`Could not open messages with ${name}: ${problem}`); }); }, testId: "employee-message" }] : []),
    { label: "Edit employee", icon: "ri-pencil-line", onClick: () => setEditing(true), testId: "employee-edit" },
    { label: "Onboarding and offer", icon: "ri-file-paper-2-line", onClick: () => setParams({ view: "onboarding" }), testId: "employee-onboarding" },
    { label: active ? "Make inactive" : "Make active", icon: active ? "ri-user-unfollow-line" : "ri-user-follow-line", onClick: () => setConfirmStatus(true), testId: "employee-status" },
  ];
  const tabs: Array<{ id: string; label: string; count?: number }> = [
    { id: "details", label: "Details" },
    { id: "documents", label: "Documents", count: employee.documentList.length },
    { id: "pay", label: "Pay and bank" },
    { id: "signing", label: "Signing" },
    { id: "messages", label: "Messages" },
  ];
  return (
    <div>
      <Link to={STAFF_EMPLOYEES_PATH} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-foreground-600 hover:text-foreground-900">
        <i className="ri-arrow-left-line" aria-hidden="true" /> Employees
      </Link>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3" data-testid="employee-header">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3"><Avatar name={name} />
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><h1 className="min-w-0 break-words font-heading text-[length:var(--page-title)] font-bold leading-tight text-foreground-950">{name}</h1><Badge tone={active ? "success" : "muted"}>{EMPLOYEE_STATUS_LABEL[employee.status]}</Badge><AxcelerateBadge table="hr.staff_profiles" id={employee.id} /></div>
            <p className="mt-0.5 break-words text-sm text-foreground-600">{employee.employment?.jobTitle || "No job title yet"} · {start ? `Started ${date(`${start}T00:00:00`)}` : "No start date yet"}</p></div></div>
        <div className="flex items-center gap-1">{asks ? <Button onClick={() => setConfirmLink(true)} icon="ri-login-circle-line" data-testid="employee-login-link">{employee.hasLogin ? "Resend sign-in link" : "Send sign-in link"}</Button> : <MessagePersonButton kind="staff" refId={employee.id} name={name} />}
          <MoreMenu size="md" label={`More for ${name}`} items={menu} /></div>
      </header>
      <Saved text={notice} onDone={() => setNotice("")} />
      <ConfirmDialog open={!!removing} title="Remove this document?" message={removing ? `${removing.category} (${removing.filename}) is taken off this employee.` : ""} confirmLabel="Remove" onCancel={() => setRemoving(null)}
        onConfirm={() => { const d = removing; setRemoving(null); if (d) void act(() => removeEmployeeDocument(d.id), `${d.category} removed.`); }} />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}

      {active && tab !== "pay" ? <PayrollNote profileId={employee.id} onDone={setNotice} /> : null}
      <nav className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-background-200 [scrollbar-width:none]" aria-label="Employee sections">
        {tabs.map((item) => (
          <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => goTab(item.id)} data-testid={`employee-tab-${item.id}`}
            className={`-mb-px shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium sm:px-4 ${tab === item.id ? "border-primary-500 text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>
            {item.label}
            {item.count !== undefined ? <span className="ml-1.5 rounded-full bg-background-200 px-1.5 py-0.5 text-2xs tabular-nums text-foreground-700">{item.count}</span> : null}
          </button>
        ))}
      </nav>

      {tab === "details" ? (
        <div className="space-y-4">
          <PersonDetails employee={employee} onSaved={(m) => { setNotice(m); setError(""); void load(); }} />
          <StaffCoursesCard profileId={employee.id} onSaved={(m) => { setNotice(m); setError(""); }} />
          <TrainerDevelopmentCard profileId={employee.id} />
        </div>
      ) : null}

      {tab === "documents" ? (
        <Card className="p-4"><EmployeeDocumentsUpload employeeId={employee.id} onUploaded={(message) => { setNotice(message); setError(""); void load(); }}>
          {employee.documentList.length ? <>
            <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="employee-documents">
              {employee.documentList.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <i className="ri-file-text-line text-foreground-500" aria-hidden="true" />
                  <span className="min-w-0 flex-1 basis-48"><span className="font-medium text-foreground-950">{d.category}</span>
                    <span className="block break-all text-xs text-foreground-600">{d.filename} · {size(d.size)} · {date(d.uploadedAt)}</span></span>
                  <Button size="sm" variant="ghost" aria-label={`View ${d.category}`} onClick={() => void view(d.storagePath)}>View</Button>
                  {d.removable ? <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${d.category}`}
                    onClick={() => setRemoving({ id: d.id, category: d.category, filename: d.filename })}>Remove</Button> : null}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-foreground-500">A new file of the same type replaces the current one.</p>
          </> : <p className="py-6 text-center text-sm text-foreground-600" data-testid="employee-no-documents">No documents yet. Press Upload, or drop files here.</p>}
        </EmployeeDocumentsUpload></Card>
      ) : null}

      {tab === "pay" ? (
        <div className="space-y-4">
          <PayrollCard key={employee.id} profileId={employee.id} />
          <LeaveBalancesCard profileId={employee.id} />
        </div>
      ) : null}

      {tab === "signing" ? <SubjectSigningPanel type="employee" id={employee.id} name={fullName(employee)} /> : null}
      {tab === "messages" ? <EmployeeMessages profileId={employee.id} /> : null}

      {confirmLink ? (
        <Modal closable={!busy} open title={employee.hasLogin ? "Resend sign-in link" : "Send sign-in link"} onClose={() => { if (!busy) setConfirmLink(false); }}
          footer={<><Button variant="outline" disabled={busy} onClick={() => setConfirmLink(false)}>Cancel</Button>
            <Button disabled={busy} data-testid="employee-login-link-confirm" onClick={() => { setConfirmLink(false); void act(async () => {
              const result = await staffAdminActions.inviteLogin(employee.id);
              if (result.link) setShownLink({ link: result.link, expiresAt: result.expiresAt });
              return result;
            }, "The sign-in link was emailed. Once they choose a password they can punch in and out and see their timesheet."); }}>{busy ? "Sending…" : "Send the email"}</Button></>}>
          <div className="space-y-2 text-sm text-foreground-800">
            <p>This emails <strong>{employee.email}</strong> one personal link to choose a password for My HR (punch in / out, timesheet, leave).</p>
            <ul className="list-disc space-y-1 pl-5 text-foreground-700">
              <li>A login is created for them if they do not have one. The link works once, for {hrNumber("hrms.staff_account_link_days", 7)} days. No password is emailed.</li>
              <li>If they already sign in to Skyline (as an administrator, consultant or student) that same login is linked and they use their existing password.</li>
              <li>If the email cannot be sent, the link is cancelled and you can send it again.</li>
            </ul>
          </div>
        </Modal>
      ) : null}
      {shownLink ? (
        <Modal open title="Sign-in link (shown once)" onClose={() => setShownLink(null)} footer={<Button onClick={() => setShownLink(null)}>Done</Button>}>
          <p className="mb-2 text-sm text-foreground-800">Email sending is switched off. Pass this link to {fullName(employee)} yourself{shownLink.expiresAt ? `; it works until ${date(shownLink.expiresAt)}` : ""}.</p>
          <code className="block break-all rounded-md border border-background-300 bg-background-50 p-3 text-xs" data-testid="employee-login-link-value">{shownLink.link}</code>
        </Modal>
      ) : null}
      {editing ? <EmployeeFormDialog id={employee.id} initial={{ firstName: employee.firstName, lastName: employee.lastName, email: employee.email, phone: employee.phone }}
        onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setNotice("Details saved."); void load(); }} /> : null}
      {confirmStatus && active ? <DeactivateStaff id={employee.id} name={fullName(employee)} onClose={() => setConfirmStatus(false)} onDone={(m) => { setConfirmStatus(false); setNotice(m); void load(); }} /> : null}
      {confirmStatus && !active ? (
        <Modal closable={!busy} open title={active ? "Make inactive" : "Make active"} onClose={() => { if (!busy) setConfirmStatus(false); }}
          footer={<><Button variant="outline" disabled={busy} onClick={() => setConfirmStatus(false)}>Cancel</Button>
            <Button disabled={busy} data-testid="employee-status-confirm" onClick={() => { setConfirmStatus(false); void act(() => setEmployeeStatus(employee.id, active ? "inactive" : "active"), active ? "Marked inactive." : "Marked active."); }}>{active ? "Make inactive" : "Make active"}</Button></>}>
          <p className="text-sm">{active ? `Mark ${fullName(employee)} as inactive? Their record and documents are kept; you can make them active again at any time.` : `Mark ${fullName(employee)} as active again?`}</p>
        </Modal>
      ) : null}
    </div>
  );
}
