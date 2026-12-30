// HR-PEOPLE-CLEAR (owner 2026-12-30: "as clear as Users & Permissions"): one list of the people who work here, with the look of Users & Permissions: who they are, what they do and teach,
// whether they can be paid, their documents and their status. It opens on Active, A to Z; the row opens the employee drawer and everything else is in its menu.
// rule-policy: technical hr-people-clear 2026-12-30 owner (HR-PEOPLE-CLEAR): columns, filters and words on the screen; the database decides every status, document and payroll answer; no configurable value.
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import AxcelerateImportButton from "@/components/axcelerate/AxcelerateImportButton";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { ConfirmDialog, Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, PageHeader, Saved } from "@/components/hr/HrUi";
import { EmailText } from "@/components/hr/InfoCard";
import PersonFace from "@/components/staff/PersonFace";
import LoadingState from "@/components/ui/LoadingState";
import { openPersonMessages } from "@/lib/commPopup";
import { xeroLinkState } from "@/lib/hrmsApi";
import { useDataChanged } from "@/lib/liveData";
import { peopleList, type People } from "@/lib/people";
import { showName } from "@/lib/personName";
import { adminDeleteStaff, adminEditStaff, adminListStaff, staffAdminActions, type StaffListRow } from "@/lib/staffApi";
import { linkActionFor, STAFF_STATUS_LABEL, STAFF_STATUS_TONE, type StaffStatus } from "@/lib/staffStatus";
import EmployeeFormDialog from "@/pages/admin/components/EmployeeFormDialog";
import { SearchBox } from "@/pages/admin/components/ListControls";
import { HrLink } from "@/pages/admin/components/Recruitment";
import ResendLinkButton from "@/pages/admin/components/ResendLinkButton";
import { StaffStatusChange } from "@/pages/admin/components/hrms/StaffStatusPick";
import { JobDrawer, JOB_TYPE_NEEDED } from "@/pages/admin/components/hrms/JobType";
import { MoreMenu, type MenuItem } from "@/pages/admin/components/rto/overlay";
import { Button, Card, DangerDialog, EmptyState, Field, SidePopups, TextInput } from "@/pages/admin/components/ui";
import { staffCoursesGet, type StaffCourse } from "@/pages/admin/lib/courseTrainers";
import { staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { thingsLeft } from "@/pages/admin/components/hrms/xeroText";
import { useRecordDrawerClosed } from "@/router/recordDrawerCore";

type Filter = "active" | "onboarding" | "inactive" | "all";
/** Everyone between application and activation (HR-02 statuses). */
const ONBOARDING: readonly StaffStatus[] = ["applied", "invited", "documents_submitted", "offer_sent", "offer_signed"];
/** Somebody whose application was rejected or withdrawn is under All, with that status; they can be reopened from their page. */
const FILTERS: { id: Filter; label: string; has: (s: StaffStatus) => boolean; none: string; hint: string }[] = [
  { id: "active", label: "Active", has: (s) => s === "active", none: "No active employees yet", hint: "Add your first employee with the button above." },
  { id: "onboarding", label: "Onboarding", has: (s) => ONBOARDING.includes(s), none: "Nobody in onboarding", hint: "Use Add employee > Start onboarding, or hire someone from Candidates." },
  { id: "inactive", label: "Inactive", has: (s) => s === "inactive", none: "Nobody is inactive", hint: "People who left stay here with their record and documents." },
  { id: "all", label: "All", has: () => true, none: "No staff yet", hint: "Add your first employee with the button above." },
];
const PAGE = 200, nameOf = (r: Pick<StaffListRow, "name" | "email">) => showName(r.name) || r.email, digits = (v: string) => v.replace(/\D/g, "").replace(/^(?:61|0)(?=4)/, "");
/** Name, email, or a mobile typed as 0412 345 678 or +61 412 345 678. */
const matches = (r: StaffListRow, q: string) => { const n = digits(q); return `${nameOf(r)} ${r.name} ${r.email}`.toLowerCase().includes(q.toLowerCase()) || (n.length > 2 && /^[\d\s+()-]+$/.test(q) && digits(r.phone ?? "").includes(n)); };
async function everyone(): Promise<StaffListRow[]> {
  const first = await adminListStaff([], "", PAGE), rows = [...first.rows];
  while (rows.length < first.total) { const next = await adminListStaff([], "", PAGE, rows.length); if (!next.rows.length) break; rows.push(...next.rows); }
  return [...new Map(rows.map((r) => [r.id, r])).values()];
}

/** The courses each person teaches (confirmed or suggested), read for the people on screen. */
function useTeaches(ids: readonly string[], again: number): Record<string, StaffCourse[]> {
  const [map, setMap] = useState<Record<string, StaffCourse[]>>({}), key = ids.join(",");
  useEffect(() => {
    let live = true;
    void Promise.all((key ? key.split(",") : []).map((id) => staffCoursesGet(id).then((c) => [id, c.filter((x) => x.status !== "removed")] as const, () => [id, [] as StaffCourse[]] as const)))
      .then((pairs) => { if (live) setMap((old) => ({ ...old, ...Object.fromEntries(pairs) })); });
    return () => { live = false; };
  }, [key, again]);
  return map;
}
const Wait = () => <span className="inline-block h-4 w-14 animate-pulse rounded bg-background-200 align-middle motion-reduce:animate-none" aria-label="Loading" />;
const quiet = (text: string) => <span className="text-foreground-500">{text}</span>;
function Teaches({ courses }: { courses?: StaffCourse[] }) {
  if (!courses) return <Wait />;
  if (!courses.length) return quiet("None");
  const shown = courses.slice(0, 2);
  return <span className="flex flex-wrap items-center gap-1" title={courses.map((c) => `${c.code} ${c.title}`).join(", ")}>
    {shown.map((c) => <span key={c.courseId} className="rounded bg-background-100 px-1.5 py-0.5 text-xs font-semibold text-foreground-800">{c.code}</span>)}
    {courses.length > shown.length ? <span className="text-xs text-foreground-500">+{courses.length - shown.length}</span> : null}</span>;
}

type Pay = { text: string; order: number; ready?: boolean; title?: string };
/** Whether each active person can be paid, in two or three words, counted as on their Pay tab; the database decides what is missing. */
function payrollOf(x: Awaited<ReturnType<typeof xeroLinkState>>): Record<string, Pay> {
  return Object.fromEntries([...x.staff.map((p): [string, Pay] => {
    const left = thingsLeft(p.ready), title = left.length ? `Still needed: ${left.map((m) => m.label).join(", ")}` : undefined;
    return [p.profileId, !p.xeroEmployeeId ? { text: "Not in Xero", order: 1, title } : !p.ready.ready ? { text: `${left.length} left`, order: 0, title } : { text: "Ready", order: 3, ready: true, title }];
  }), ...x.notInXero.map((p): [string, Pay] => [p.profileId, { text: "Not through Xero", order: 2 }])]);
}

// DRAWERS-ONLY (owner 2026-12-09: "in place of a popup can we only use a drawer"): every popup on this screen slides in from the right.
export default function StaffPage() { return <SidePopups><StaffPageScreen /></SidePopups>; }

type Sort = "name" | "job" | "payroll" | "documents" | "status";
type Asked = { row: StaffListRow; what: "edit" | "status" | "signin" | "documents" | "job" };
function StaffPageScreen() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<StaffListRow[] | null>(null), [people, setPeople] = useState<People | null>(null), [payroll, setPayroll] = useState<Record<string, Pay> | null>(null);
  const [filter, setFilter] = useState<Filter>("active"), [search, setSearch] = useState(""), [sort, setSort] = useState<{ key: Sort; down: boolean }>({ key: "name", down: false });
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [adding, setAdding] = useState(false), [asked, setAsked] = useState<Asked | null>(null), [again, setAgain] = useState(0);
  const [deleting, setDeleting] = useState<StaffListRow | null>(null), [deleteBusy, setDeleteBusy] = useState(false), [deleteError, setDeleteError] = useState("");
  const load = useCallback(async () => {
    // the photos, the count and the payroll answers may come later or not at all: the list never waits for them
    void peopleList().then(setPeople, () => undefined);
    void xeroLinkState().then((x) => setPayroll(payrollOf(x)), () => setPayroll((old) => old ?? {}));
    try { setRows(await everyone()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The list could not be loaded."); }
    setAgain((n) => n + 1);
  }, []);
  useEffect(() => { void load(); }, [load]);
  // STAY-ON-SCREEN: a record edited in the drawer over this list shows here once the drawer closes
  useRecordDrawerClosed(() => void load());
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const faces = useMemo(() => new Map((people?.people ?? []).filter((p) => p.staffId).map((p) => [p.staffId as string, p])), [people]);
  const twins = useMemo(() => new Set((people?.duplicates ?? []).flatMap((d) => [d.a, d.b])), [people]);
  const job = (r: StaffListRow) => r.jobTitle || faces.get(r.id)?.jobTitle || "";
  const pay = (r: StaffListRow): Pay | null => (r.status === "active" ? payroll && (payroll[r.id] ?? { text: "Not known", order: 2 }) : r.status === "inactive" ? { text: "Not paid", order: 5 } : { text: "Not yet", order: 4 });
  const chosen = FILTERS.find((f) => f.id === filter)!, q = search.trim();
  const value: Record<Sort, (r: StaffListRow) => string | number> = { name: nameOf, job, payroll: (r) => pay(r)?.order ?? 9, documents: (r) => r.docs.uploaded - r.docs.required, status: (r) => STAFF_STATUS_LABEL[r.status] };
  const shown = (rows ?? []).filter((r) => chosen.has(r.status) && (!q || matches(r, q))).sort((a, b) => {
    const x = value[sort.key](a), y = value[sort.key](b), n = typeof x === "number" && typeof y === "number" ? x - y : !x || !y ? (x ? -1 : y ? 1 : 0) : String(x).localeCompare(String(y), "en-AU", { sensitivity: "base", numeric: true });
    return (sort.down ? -n : n) || nameOf(a).localeCompare(nameOf(b), "en-AU", { sensitivity: "base" });
  });
  const teaches = useTeaches(shown.map((r) => r.id), again);

  const done = (message: string) => { setError(""); setNotice(message); void load(); };
  const open = (r: StaffListRow) => navigate(staffEmployeePath(r.id));
  const openRow = (r: StaffListRow) => (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("a, button, [role=menu]") && !window.getSelection()?.toString()) open(r); };
  const menu = (r: StaffListRow): MenuItem[] => {
    const login = faces.get(r.id)?.login, link = linkActionFor(r.status);
    return [{ label: "Open", icon: "ri-eye-line", onClick: () => open(r) },
      { label: "Message", icon: "ri-chat-3-line", testId: `staff-message-${r.id}`, onClick: () => void openPersonMessages("staff", r.id).then((problem) => { if (problem) setError(`Could not open messages with ${nameOf(r)}: ${problem}`); }) },
      { label: "Edit", icon: "ri-edit-line", testId: `staff-edit-${r.id}`, onClick: () => setAsked({ row: r, what: "edit" }) },
      // EMPLOYEE-SIGNIN (2026-11-24, owner): somebody active without a password gets one personal link to choose it
      ...(r.status === "active" && login && login !== "active" ? [{ label: login === "invited" ? "Resend sign-in link" : "Send sign-in link", icon: "ri-login-circle-line", testId: `employee-signin-send-${r.id}`, onClick: () => setAsked({ row: r, what: "signin" }) }] : []),
      ...(link ? [{ label: link === "send" ? "Send document link" : "Resend document link", icon: "ri-mail-send-line", testId: `resend-link-${r.id}`, onClick: () => setAsked({ row: r, what: "documents" }) }] : []),
      ...(r.status === "active" || r.status === "inactive" ? [{ label: r.status === "active" ? "Make inactive" : "Make active", icon: r.status === "active" ? "ri-user-unfollow-line" : "ri-user-follow-line", testId: `staff-status-${r.id}`, onClick: () => setAsked({ row: r, what: "status" }) }] : []),
      // Owner 2026-11-24: any staff record can be deleted with everything tied to it, after one confirmation (not your own).
      { label: "Delete", icon: "ri-delete-bin-line", danger: true, testId: `staff-delete-${r.id}`, onClick: () => { setDeleteError(""); setDeleting(r); } }];
  };
  const head = (label: string, width: string, key?: Sort, extra = "") => <th key={label} scope="col" className={`${width} ${extra} px-3 py-3 font-medium first:pl-4`} aria-sort={key && sort.key === key ? (sort.down ? "descending" : "ascending") : undefined}>
    {key ? <button type="button" onClick={() => setSort((s) => ({ key, down: s.key === key && !s.down }))} className="inline-flex max-w-full cursor-pointer items-center gap-0.5 uppercase hover:text-foreground-900">{label}{sort.key === key ? <i className={sort.down ? "ri-arrow-down-s-line" : "ri-arrow-up-s-line"} aria-hidden="true" /> : null}</button> : label}</th>;
  const cell = (label: string, children: ReactNode, more = "") => <td data-label={label} className={`px-3 py-3 ${more}`}>{children}</td>;

  return <div>
    <PageHeader title="Employees"
      actions={<><AxcelerateImportButton entities={["trainers"]} label="Import trainers from aXcelerate" /><Button onClick={() => setAdding(true)} icon="ri-user-add-line" data-testid="employee-add">Add employee</Button></>} />
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <div role="tablist" aria-label="Filter by status" className="inline-flex max-w-full overflow-x-auto rounded-md border border-background-300 p-0.5">{FILTERS.map((f) => <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)} data-testid={`employees-${f.id}`}
        className={`cursor-pointer whitespace-nowrap rounded px-3 py-1.5 text-sm ${filter === f.id ? "bg-primary-500 font-semibold text-background-50" : "text-foreground-700 hover:bg-background-100"}`}>{f.label}{rows ? ` ${rows.filter((r) => f.has(r.status)).length}` : ""}</button>)}</div>
      <div className="w-full sm:w-72"><SearchBox value={search} onSearch={setSearch} label="Search employees" placeholder="Search name, email or mobile" /></div>
      {/* STAFF-USERS (owner 2026-12-24): the same count as Users & Permissions, from the same function */}
      {people ? <p className="text-sm text-foreground-600" data-testid="people-count">{people.counts.staff} active staff. With Admins and Editors, {people.counts.people} people: <HrLink to="/admin/users">Users & Permissions</HrLink></p> : null}
    </div>
    <Saved text={notice} onDone={() => setNotice("")} testId="employees-notice" />
    {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error} {rows ? null : <button type="button" className="cursor-pointer font-semibold underline" onClick={() => void load()}>Try again</button>}</p> : null}
    {!rows ? error ? null : <LoadingState variant="table" columns={7} label="Loading employees" /> : <Card className="data-table-frame people-table fade-in">
      {shown.length ? <table className="data-table w-full text-left text-sm" data-testid="employees-table">
        <thead className="border-b border-background-200 text-xs uppercase text-foreground-500"><tr>{head("Name", "w-[24%]", "name")}{head("Email", "w-[21%]")}{head("Job title", "w-[15%]", "job")}{head("Teaches", "w-[12%]", undefined, "extra")}{head("Payroll", "w-[9%]", "payroll")}{head("Documents", "w-[10%]", "documents", "extra")}{head("Status", "w-[11%]", "status")}<th scope="col" className="w-12"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{shown.map((r) => { const p = pay(r), d = r.docs, title = job(r); return <tr key={r.id} onClick={openRow(r)} className="cursor-pointer border-b border-background-100 last:border-0 hover:bg-background-100/60" data-testid={`employee-row-${r.id}`}>
          <td data-label="" className="cell-main py-3 pl-4 pr-3"><Link to={staffEmployeePath(r.id)} className="flex items-center gap-2.5 text-left font-medium text-primary-700 hover:underline"><PersonFace name={nameOf(r)} photo={faces.get(r.id)?.photo ?? null} /><span className="min-w-0">{nameOf(r)}{twins.has(`s:${r.id}`) ? <span className="block text-xs font-semibold text-amber-800">Possible duplicate</span> : null}</span></Link></td>
          {cell("", <EmailText value={r.email} />, "cell-email")}
          {cell("Job title", <>{title || quiet("Not set")}{r.status === "active" && !r.employmentType ? <button type="button" onClick={() => setAsked({ row: r, what: "job" })} title="Choose their job type" className="mt-0.5 block cursor-pointer text-left text-xs font-semibold text-primary-700 hover:underline" data-testid={`job-type-needed-${r.id}`}>{JOB_TYPE_NEEDED}</button> : null}</>, "cell-job")}
          {cell("Teaches", <Teaches courses={teaches[r.id]} />, "extra")}
          {cell("Payroll", <span title={p?.title} data-testid={`employee-payroll-${r.id}`}>{!p ? <Wait /> : p.ready ? <span className="inline-flex items-center gap-1 text-foreground-900"><i className="ri-check-line" aria-hidden="true" />{p.text}</span> : p.order < 2 ? <span className="font-medium text-foreground-950">{p.text}</span> : quiet(p.text)}</span>)}
          {/* rule-policy: technical staff-docs-no-approval 2026-12-21 owner (STAFF-DOCS-NO-APPROVAL): display of the documents received; no configurable value. */}
          {cell("Documents", <span data-testid="staff-doc-files" title={`${d.files ?? d.uploaded} file${(d.files ?? d.uploaded) === 1 ? "" : "s"} in all`}>{d.uploaded} of {d.required}{d.rejected ? <span className="block text-xs text-foreground-600">{d.rejected} rejected</span> : null}</span>, "extra")}
          {cell("Status", <><Badge tone={STAFF_STATUS_TONE[r.status]}>{r.status === "rejected" ? "Rejected / Withdrawn" : STAFF_STATUS_LABEL[r.status]}</Badge>{r.emailFailed ? <span className="mt-1 block" data-testid="staff-email-failed-badge"><Badge tone="primary">Email failed</Badge></span> : null}</>, "cell-status")}
          <td data-label="" className="cell-menu py-2 pr-2 text-right"><MoreMenu label={`Actions for ${nameOf(r)}`} items={menu(r)} /></td></tr>; })}</tbody></table>
        : <EmptyState icon="ri-team-line" title={q ? "Nobody matches your search" : chosen.none} description={q ? (filter === "all" ? "Try another name, email or mobile." : "Try another search, or look under All.") : chosen.hint} />}</Card>}

    {asked?.what === "edit" ? <StaffEditDialog row={asked.row} onClose={() => setAsked(null)} onSaved={() => { setAsked(null); done("Details saved."); }} /> : null}
    {asked?.what === "signin" ? <SignInLink row={asked.row} again={faces.get(asked.row.id)?.login === "invited"} onClose={() => setAsked(null)} onDone={done} onError={setError} /> : null}
    {asked?.what === "documents" ? <ResendLinkButton asked row={asked.row} onClose={() => setAsked(null)} onDone={done} /> : null}
    {asked?.what === "job" ? <JobDrawer profileId={asked.row.id} onClose={() => setAsked(null)} onDone={(m) => { setAsked(null); done(m); }} /> : null}
    {asked?.what === "status" ? <StaffStatusChange id={asked.row.id} name={nameOf(asked.row)} status={asked.row.status} isTrainer={asked.row.role === "trainer"} onClose={() => setAsked(null)} onDone={(m) => { setAsked(null); done(m); }} onError={setError} /> : null}
    <DangerDialog open={!!deleting} title={`Delete ${deleting?.name || deleting?.email || "this person"}?`} intro="Deletes the person and everything tied to them."
      items={["Their staff record, onboarding, offers, documents and employment", "Their time, leave, timesheet and holiday records", "Every document they signed, their offer letters and Careers job applications (files included)",
        "Their sign-in account and staff workspace, unless they also use the CMS or the portal", "Student results they signed stay (without their name as signer)", `The email ${deleting?.email ?? ""} becomes free to use again`]}
      confirmLabel="Yes, delete everything"
      busy={deleteBusy} error={deleteError} onCancel={() => setDeleting(null)}
      onConfirm={() => {
        if (!deleting) return;
        setDeleteBusy(true); setDeleteError("");
        adminDeleteStaff(deleting.id).then((r) => { setDeleting(null); done(r.filesLeft ? `${r.email} deleted. ${r.filesLeft} file(s) could not be removed from storage.` : `${r.email} deleted. The email can be used again.`); },
          (e: Error) => setDeleteError(e.message)).finally(() => setDeleteBusy(false));
      }} />
    {adding ? <EmployeeFormDialog onClose={() => setAdding(false)} onSaved={(id, result) => { setAdding(false); navigate(staffEmployeePath(id), { state: { message: result?.message ?? "Employee added. Upload their documents below.", offerDetails: result?.mode === "onboard" } }); }} /> : null}
  </div>;
}

/** The personal link to choose a password (staff-admin invite_login), after one question. */
function SignInLink({ row, again, onClose, onDone, onError }: { row: StaffListRow; again: boolean; onClose: () => void; onDone: (message: string) => void; onError: (message: string) => void }) {
  const send = async () => {
    onClose();
    try {
      const result = await staffAdminActions.inviteLogin(row.id);
      onDone(result.link ? `Email sending is off. Open ${nameOf(row)}'s page to copy the link.` : `Sign-in link ${again ? "sent again" : "sent"} to ${row.email}. Once they choose a password they can sign in.`);
    } catch (e) { onError(e instanceof Error ? e.message : "The sign-in link could not be sent."); }
  };
  return <ConfirmDialog open tone="primary" title={`${again ? "Resend" : "Send"} the sign-in link?`} message={`It goes to ${row.email}. They choose their own password from it, then sign in to their workspace.`} confirmLabel={again ? "Resend" : "Send"} onCancel={onClose} onConfirm={() => void send()} />;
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
