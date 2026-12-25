import { useRecordDrawerClosed } from "@/router/recordDrawerCore";
import { ConfirmDialog, Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, Saved, Toolbar } from "@/components/hr/HrUi";
import HrTable from "@/components/hr/HrTable";
import { SearchBox, StatusTabs } from "@/pages/admin/components/ListControls";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import { showName } from "@/lib/personName";
import { useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import AxcelerateImportButton from "@/components/axcelerate/AxcelerateImportButton";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import { useNavigate } from "react-router-dom";
import { Button, DangerDialog, EmptyState, Field, PageHeader, TextInput, SidePopups } from "@/pages/admin/components/ui";
import { HrLink } from "@/pages/admin/components/Recruitment";
import EmployeeFormDialog from "@/pages/admin/components/EmployeeFormDialog";
import ResendLinkButton from "@/pages/admin/components/ResendLinkButton";
import StaffStatusPick from "@/pages/admin/components/hrms/StaffStatusPick";
import { EMPLOYEE_STATUS_LABEL, listEmployees, type Employee, type EmployeeStatus } from "@/lib/employeesApi";
import { adminDeactivateStaff, adminDeleteStaff, adminEditStaff, adminListStaff, adminReactivateStaff, staffAdminActions, type StaffListRow } from "@/lib/staffApi";
import { staffCoursesGet, type StaffCourse } from "@/pages/admin/lib/courseTrainers";
import { STAFF_STATUS_LABEL, STAFF_STATUS_TONE, type StaffStatus } from "@/lib/staffStatus";
import { staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { peopleCounts, type PeopleCounts } from "@/lib/people";
import { formatPhone } from "../../../supabase/functions/_shared/validation/phone";
import { PhoneInput } from "@/components/feature/applicationInputs";

type Filter = EmployeeStatus | "" | "onboarding" | "closed";
const FILTERS: { id: Filter; label: string }[] = [{ id: "", label: "All" }, { id: "onboarding", label: "Onboarding" }, { id: "active", label: "Active" }, { id: "inactive", label: "Inactive" },
  { id: "closed", label: "Rejected / Withdrawn" }];
/** Everyone between application and activation (HR-02 statuses). */
const ONBOARDING: readonly StaffStatus[] = ["applied", "invited", "documents_submitted", "offer_sent", "offer_signed"];
/** Applications that were rejected or withdrawn before the person became an employee (they can be reopened from their page). */
const CLOSED: readonly StaffStatus[] = ["rejected"];

// EMPLOYEES-TEACHES-STATUS (owner 2026-12-09: "remove the Job column and show the subjects he is teaching; allow changing the status from
// Active with a drop-down"): a Teaches column (the courses linked to the person, confirmed or suggested) and an Active / Inactive drop-down
// (the same hr_admin_staff_deactivate / _activate as the employee page).
// rule-policy: technical employees-teaches-status 2026-12-09 owner (EMPLOYEES-TEACHES-STATUS): list columns and the status drop-down; the database decides. No configurable value.
function useTeaches(ids: readonly string[]): Record<string, StaffCourse[]> {
  const [map, setMap] = useState<Record<string, StaffCourse[]>>({});
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    const todo = key ? key.split(",") : [];
    void Promise.all(todo.map((id) => staffCoursesGet(id).then((c) => [id, c.filter((x) => x.status !== "removed")] as const, () => [id, [] as StaffCourse[]] as const)))
      .then((pairs) => { if (live) setMap(Object.fromEntries(pairs)); });
    return () => { live = false; };
  }, [key]);
  return map;
}
function Teaches({ courses }: { courses?: StaffCourse[] }) {
  if (!courses) return <span className="text-foreground-400">…</span>;
  if (!courses.length) return <span className="text-foreground-500">—</span>;
  const shown = courses.slice(0, 3);
  return <span className="flex flex-wrap gap-1" title={courses.map((c) => `${c.code} ${c.title}`).join(", ")}>
    {shown.map((c) => <span key={c.courseId} className="rounded bg-background-100 px-1.5 py-0.5 text-xs font-semibold text-foreground-800">{c.code}</span>)}
    {courses.length > shown.length ? <span className="text-xs text-foreground-500">+{courses.length - shown.length}</span> : null}
  </span>;
}
const fullName = (r: Pick<Employee, "firstName" | "lastName">) => [r.firstName, r.lastName].filter(Boolean).join(" ");
/** HR › Employees: everyone Active or Inactive. Add an employee, then open them to upload documents or change their status. */
// DRAWERS-ONLY (owner 2026-12-09: "in place of a popup can we only use a drawer"): every popup on this screen slides in from the right.
export default function StaffPage() {
  return <SidePopups><StaffPageScreen /></SidePopups>;
}
function StaffPageScreen() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Filter>("");
  const [onboarding, setOnboarding] = useState<StaffListRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<Employee[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  // STAY-ON-SCREEN: a record edited in the drawer over this list shows here once the drawer closes
  useRecordDrawerClosed(() => setReload((n) => n + 1));
  useDataChanged(() => setReload((n) => n + 1));
  const [editing, setEditing] = useState<StaffListRow | null>(null);
  const [deleting, setDeleting] = useState<Pick<StaffListRow, "id" | "name" | "email"> | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  // STAFF-USERS (owner 2026-12-24): the same count as Users & Permissions, from the same function
  const [counts, setCounts] = useState<PeopleCounts | null>(null);
  useEffect(() => { let live = true; peopleCounts().then((c) => { if (live) setCounts(c); }, () => undefined); return () => { live = false; }; }, [reload]);
  const teaches = useTeaches([...(onboarding ?? []).map((r) => r.id), ...(rows ?? []).map((r) => r.id)]);
  const statusDone = (m: string) => { setError(""); setNotice(m); setReload((n) => n + 1); };

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      setError("");
      // rule-policy: technical list-filter Which server list each filter tab reads.
      if (status === "" || status === "onboarding" || status === "closed") {
        setRows([]);
        // rule-policy: technical list-filter All lists every staff record whatever its status, so nobody is hidden.
        void adminListStaff(status === "closed" ? CLOSED : status === "onboarding" ? ONBOARDING : [], search.trim(), 200).then((r) => { if (current) setOnboarding(r.rows); }, (e: Error) => { if (current) { setOnboarding([]); setError(e.message); } });
      } else {
        setOnboarding(null);
        void listEmployees(status, search).then((r) => { if (current) setRows(r); }, (e: Error) => { if (current) { setRows([]); setError(e.message); } });
      }
    }, 150);
    return () => { current = false; window.clearTimeout(timer); };
  }, [status, search, reload]);

  return (
    <div>
      <PageHeader breadcrumb="HR" title="Employees" description="Everyone on staff: from their first document to active, and those who left."
        actions={<><AxcelerateImportButton entities={["trainers"]} label="Import trainers from aXcelerate" /><Button onClick={() => setAdding(true)} icon="ri-user-add-line" data-testid="employee-add">Add employee</Button></>} />
      <Toolbar>
        {/* // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): fits a phone screen; layout only, no configurable value. */}
        <StatusTabs<Filter> label="Filter by status" value={status} onChange={setStatus} tabs={FILTERS} />
        <div className="w-full sm:ml-auto sm:w-72"><SearchBox value={search} onSearch={setSearch} label="Search employees" placeholder="Search name, email or mobile" /></div>
      </Toolbar>
      {counts ? <p className="mb-3 text-sm text-foreground-600" data-testid="people-count">{counts.staff} active staff. With the {counts.admins - counts.both} Admins and Editors who are not staff, {counts.people} people: <HrLink to="/admin/users">Users & Permissions</HrLink></p> : null}
      <Saved text={notice} onDone={() => setNotice("")} testId="employees-notice" />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      {/* // rule-policy: technical loading-state Loading text until the list arrives. */}
      {(onboarding === null && !rows) && !error ? <LoadingState variant="table" columns={6} label="Loading employees" /> : null}
      {onboarding ? (onboarding.length ? (
        <HrTable testId={status === "closed" ? "closed-table" : status === "" ? "all-staff-table" : "onboarding-table"} rows={onboarding} rowKey={(r) => r.id} rowTestId={(r) => `onboarding-row-${r.id}`} onOpen={(r) => navigate(staffEmployeePath(r.id))}
          columns={[
            { key: "name", label: "Name", width: "w-[24%]", sort: (r) => showName(r.name) || r.email, cell: (r) => <><HrLink to={staffEmployeePath(r.id)}>{showName(r.name) || r.email}</HrLink><PersonMessageIcon phone={r.phone} name={r.name} email={r.email} /><span className="block break-all text-xs text-foreground-600">{r.email}</span></> },
            { key: "teaches", label: "Teaches", cell: (r) => <Teaches courses={teaches[r.id]} /> },
            {/* // rule-policy: technical staff-docs-no-approval 2026-12-21 owner (STAFF-DOCS-NO-APPROVAL): display of the documents received; no configurable value. */
              key: "documents", label: "Documents", sort: (r) => r.docs.uploaded, cell: (r) => <><span data-testid="staff-doc-files">{r.docs.files ?? r.docs.uploaded} file{(r.docs.files ?? r.docs.uploaded) === 1 ? "" : "s"}</span><span className="block text-xs text-foreground-600">{r.docs.uploaded} of {r.docs.required} required{r.docs.rejected ? ` · ${r.docs.rejected} rejected` : ""}</span></> },
            // rule-policy: technical status-label Shows each record's stored status; the document link column only on Onboarding.
            { key: "status", label: status === "onboarding" ? "Stage" : "Status", sort: (r) => STAFF_STATUS_LABEL[r.status], cell: (r) => <>{r.status === "active" || r.status === "inactive" ? <StaffStatusPick id={r.id} name={r.name} status={r.status} isTrainer={r.role === "trainer"} onDone={statusDone} onError={setError} /> : <Badge tone={STAFF_STATUS_TONE[r.status]}>{r.status === "rejected" ? "Rejected / Withdrawn" : STAFF_STATUS_LABEL[r.status]}</Badge>}{r.emailFailed ? <span className="ml-1.5" data-testid="staff-email-failed-badge"><Badge tone="primary">Email failed</Badge></span> : null}</> },
            ...(status === "onboarding" ? [{ key: "link", label: "Document link", cell: (r: StaffListRow) => <ResendLinkButton row={r} onDone={(m) => { setNotice(m); setReload((n) => n + 1); }} /> }] : []),
            // Owner 2026-11-24: any staff record can be deleted with everything tied to it, after one confirmation (not your own).
            { key: "actions", label: "Actions", quiet: true, width: "w-14", cell: (r) => <MoreMenu label={`Actions for ${showName(r.name) || r.email}`} items={[{ label: "Open", icon: "ri-eye-line", onClick: () => navigate(staffEmployeePath(r.id)) }, { label: "Edit", icon: "ri-edit-line", onClick: () => setEditing(r), testId: `staff-edit-${r.id}` },
              { label: "Delete", icon: "ri-delete-bin-line", danger: true, onClick: () => { setDeleteError(""); setDeleting(r); }, testId: `staff-delete-${r.id}` }]} /> },
          ]} />
      ) : !error ? (status === "closed"
        ? <EmptyState icon="ri-user-unfollow-line" title={search ? "No matching rejected or withdrawn applications" : "No rejected or withdrawn applications"} description="Applications you withdraw or reject are kept here. Open one to see its history or reopen it." />
        // rule-policy: technical empty-state Empty message for the All filter.
        : status === "" ? <EmptyState icon="ri-team-line" title={search ? "No matching staff" : "No staff yet"} description={search ? "Try another search." : "Add your first employee with the button above."} />
        : <EmptyState icon="ri-user-follow-line" title="Nobody in onboarding" description="Use Add employee > Start onboarding, or hire someone from Candidates." />) : null) : null}
      {/* // rule-policy: technical empty-state Empty message for the Active / Inactive filters only. */}
      {rows && !rows.length && !error && status !== "" && status !== "onboarding" && status !== "closed" ?<EmptyState icon="ri-team-line" title={search || status ? "No matching employees" : "No employees yet"} description={search || status ? "Try another search or filter." : "Add your first employee with the button above."} /> : null}
      {rows?.length ? (
        <HrTable testId="employees-table" rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `employee-row-${r.id}`} onOpen={(r) => navigate(staffEmployeePath(r.id))}
          columns={[
            { key: "name", label: "Name", width: "w-[24%]", sort: (r) => fullName(r) || r.email, cell: (r) => <><HrLink to={staffEmployeePath(r.id)}>{showName(fullName(r)) || r.email}</HrLink><PersonMessageIcon phone={r.phone} name={fullName(r)} email={r.email} /><span className="block break-all text-xs text-foreground-600">{r.email}</span></> },
            { key: "teaches", label: "Teaches", cell: (r) => <Teaches courses={teaches[r.id]} /> },
            { key: "documents", label: "Documents", num: true, width: "w-28", sort: (r) => r.documents, cell: (r) => r.documents },
            { key: "status", label: "Status", cell: (r) => <StaffStatusPick id={r.id} name={fullName(r) || undefined} status={r.status} onDone={statusDone} onError={setError} /> },
            { key: "signin", label: "Sign-in", cell: (r) => <EmployeeSignIn row={r} onDone={(m) => { setNotice(m); setReload((n) => n + 1); }} onError={setError} /> },
            // Owner 2026-11-24: Active / Inactive employees can be deleted too (same confirmation and rules; never your own record).
            { key: "actions", label: "Actions", quiet: true, width: "w-14", cell: (r) => <MoreMenu label={`Actions for ${showName(fullName(r)) || r.email}`} items={[{ label: "Open", icon: "ri-eye-line", onClick: () => navigate(staffEmployeePath(r.id)) },
              { label: "Delete", icon: "ri-delete-bin-line", danger: true, testId: `employee-delete-${r.id}`, onClick: () => { setDeleteError(""); setDeleting({ id: r.id, name: fullName(r), email: r.email }); } }]} /> },
          ]} />
      ) : null}
      {editing ? <StaffEditDialog row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setNotice("Details saved."); setReload((n) => n + 1); }} /> : null}
      <DangerDialog open={!!deleting} title={`Delete ${deleting?.name || deleting?.email || "this person"}?`} intro="Deletes the person and everything tied to them."
        items={["Their staff record, onboarding, offers, documents and employment", "Their time, leave, timesheet and holiday records", "Every document they signed, their offer letters and Careers job applications (files included)",
          "Their sign-in account and staff workspace, unless they also use the CMS or the portal", "Student results they signed stay (without their name as signer)", `The email ${deleting?.email ?? ""} becomes free to use again`]}
        confirmLabel="Yes, delete everything"
        busy={deleteBusy} error={deleteError} onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          setDeleteBusy(true); setDeleteError("");
          adminDeleteStaff(deleting.id).then((r) => {
            setDeleting(null);
            setNotice(r.filesLeft ? `${r.email} deleted. ${r.filesLeft} file(s) could not be removed from storage.` : `${r.email} deleted. The email can be used again.`);
            setReload((n) => n + 1);
          }, (e: Error) => setDeleteError(e.message)).finally(() => setDeleteBusy(false));
        }} />
      {adding ? <EmployeeFormDialog onClose={() => setAdding(false)} onSaved={(id, result) => { setAdding(false); navigate(staffEmployeePath(id), { state: { message: result?.message ?? "Employee added. Upload their documents below.", offerDetails: result?.mode === "onboard" } }); }} /> : null}
    </div>
  );
}

function StaffEditDialog({ row, onClose, onSaved }: { row: StaffListRow; onClose: () => void; onSaved: () => void }) {
  const [first, ...rest] = (row.name || "").trim().split(/\s+/);
  const [firstName, setFirstName] = useState(first ?? "");
  const [lastName, setLastName] = useState(rest.join(" "));
  const [email, setEmail] = useState(row.email);
  const [phone, setPhone] = useState(row.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = () => {
    setBusy(true); setError("");
    // rule-policy: technical form-submit Trims the typed values; the server checks them.
    adminEditStaff(row.id, firstName.trim(), lastName.trim(), email.trim(), phone.trim()).then(onSaved, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <Modal open title="Edit staff details" onClose={onClose} footer={<>
      <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button onClick={save} disabled={busy || !firstName.trim() || !lastName.trim() || !email.trim()} data-testid="staff-edit-save">{busy ? "Saving…" : "Save"}</Button>
    </>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {/* // rule-policy: technical form-field Name fields of the edit form. */}
          <Field label="First name" required><TextInput value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="off" /></Field>
          <Field label="Last name" required><TextInput value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="off" /></Field>
        </div>
        {/* // rule-policy: technical form-field Email field; the server refuses a change once the person has a login. */}
        <Field label="Email" required hint="Cannot be changed once the person has signed in."><TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></Field>
        <Field label="Mobile" hint="Optional."><PhoneInput id="staff-edit-phone" name="staff_edit_phone" kind="mobile" value={phone} onChange={setPhone} /></Field>
        {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      </div>
    </Modal>
  );
}

/**
 * EMPLOYEE-SIGNIN (2026-11-24, owner): the Employees list shows each person's sign-in. "Can sign in" only once they have chosen their
 * password; "Link sent, no password yet" while the one-time link waits; "Not invited" otherwise. An active employee without a password
 * gets Send / Resend sign-in link (staff-admin invite_login: one personal link to /staff/welcome where they choose their password).
 */
function employeeSignInState(r: Pick<Employee, "hasLogin" | "passwordSet">): { label: string; tone: "success" | "warn" | "muted" } {
  if (r.hasLogin && r.passwordSet) return { label: "Can sign in", tone: "success" };
  if (r.hasLogin) return { label: "Link sent, no password yet", tone: "warn" };
  return { label: "Not invited", tone: "muted" };
}

function EmployeeSignIn({ row, onDone, onError }: { row: Employee; onDone: (message: string) => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const state = employeeSignInState(row);
  const canSend = row.status === "active" && !(row.hasLogin && row.passwordSet);
  const send = async () => {
    setAsking(false);
    setBusy(true);
    try {
      const result = await staffAdminActions.inviteLogin(row.id);
      onDone(result.link ? `Email sending is off. Open ${[row.firstName, row.lastName].filter(Boolean).join(" ") || row.email}'s page to copy the link.`
        : `Sign-in link ${row.hasLogin ? "sent again" : "sent"} to ${row.email}. Once they choose a password they can sign in.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "The sign-in link could not be sent.");
    } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={`employee-signin-${row.id}`}>
      <Badge tone={state.tone}>{state.label}</Badge>
      {canSend ? <Button size="sm" variant="outline" icon="ri-login-circle-line" disabled={busy || !row.email} onClick={() => setAsking(true)} data-testid={`employee-signin-send-${row.id}`}>
        {busy ? "Sending…" : row.hasLogin ? "Resend sign-in link" : "Send sign-in link"}</Button> : null}
      <ConfirmDialog open={asking} tone="primary" title={`${row.hasLogin ? "Resend" : "Send"} the sign-in link?`} message={`It goes to ${row.email}. They choose their own password from it, then sign in to their workspace.`} confirmLabel={row.hasLogin ? "Resend" : "Send"} onCancel={() => setAsking(false)} onConfirm={() => void send()} />
    </div>
  );
}
