import ResponsiveTable from "@/components/ui/ResponsiveTable";
import LoadingState from "@/components/ui/LoadingState";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, Card, ConfirmDialog, DangerDialog } from "@/pages/admin/components/ui";
import { ApplicationStatusPills } from "@/pages/admin/components/AgencyStatus";
import { ListMessage, Pager, SearchBox, StatusTabs } from "@/pages/admin/components/ListControls";
import { useToast } from "@/pages/admin/components/toastContext";
import { supabase } from "@/pages/admin/lib/supabase";
import { deleteStudentEverything, studentDeletePreview, studentLinks, ENROLMENT_LABEL, ENROLMENT_ORDER, listStudents, PORTAL_ACCESS_LABEL, sendStudentInvitation, setStudentStatus, type EnrolmentStage, type PortalAccess, type StudentCounts, type StudentRow } from "@/pages/admin/lib/businessData";
import EditStudentDialog from "@/pages/admin/components/EditStudentDialog";
import { StatusBadge } from "@/pages/agency/components/PortalUI";
import TakeActionMenu from "@/components/shared/application-status/TakeActionMenu";
import ActivateInIntakeDialog from "@/components/shared/application-status/ActivateInIntakeDialog";
import { isDialogAction, moveKey, statusInfo, statusMoves, useApplicationStatuses, type StatusAction } from "@/lib/applicationStatuses";
import { StatusActionDialog } from "@/components/shared/application-status/StatusDialogs";
import { changeApplicationStatus } from "@/pages/agency/lib/portalApplications";
import { formatPhone } from "../../../../supabase/functions/_shared/validation/identifiers";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { deleteAxcelerateLines } from "@/pages/admin/lib/deleteImpact";

// Up to 100 students load per page and are sorted on this device (like the Agents list).
const PAGE_SIZE = 100;
type SortKey = "student" | "business" | "agent" | "applications" | "studentStatus";
const text = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
const studentStatusOf = (row: StudentRow) => row.status ?? "Active";
const inactiveBusiness = (row: StudentRow) => Boolean(row.businessStatus) && row.businessStatus !== "Active";
/** Plain names for the tables a student can be linked to (delete confirmation). */
const LINK_LABELS: Record<string, string> = {
  intake_enrolments: "Qualifications", lms_intake_students: "intake places", lms_unit_students: "unit enrolments and results",
  lms_attendance_marks: "attendance marks", batch_students: "class batch places", course_completions: "certificates",
  enrollment_student_disabilities: "disability records", enrollment_student_prior_education: "prior education records",
  student_office365_accounts: "Microsoft 365 mailbox records", comm_conversations: "conversations", sign_requests: "signing requests",
  rto_placement_overrides: "placement changes", asm_attempts: "assessment attempts", portal_invitations: "portal invitations",
};
const linkLabel = (table: string) => LINK_LABELS[table] ?? table.replace(/_/g, " ");
const ENROLMENT_TONE: Record<string, string> = {
  enrolled: "border-emerald-200 bg-emerald-50 text-emerald-800", deposit_paid: "border-teal-200 bg-teal-50 text-teal-800", offer_accepted: "border-sky-200 bg-sky-50 text-sky-800",
  offer_issued: "border-violet-200 bg-violet-50 text-violet-800", applicant: "border-amber-200 bg-amber-50 text-amber-900", withdrawn: "border-background-300 bg-background-100 text-foreground-600",
  none: "border-background-300 bg-background-100 text-foreground-600",
};

function compareStudents(a: StudentRow, b: StudentRow, key: SortKey): number {
  // Students without a name yet sort after named ones.
  const byName = text(a.name || "￿").localeCompare(text(b.name || "￿")) || text(a.email).localeCompare(text(b.email));
  switch (key) {
    case "student": return byName;
    case "business": return text(a.businessName).localeCompare(text(b.businessName)) || byName;
    case "agent": return text(a.agentName || "￿").localeCompare(text(b.agentName || "￿")) || byName;
    case "applications": return a.applications - b.applications || byName;
    case "studentStatus": return studentStatusOf(a).localeCompare(studentStatusOf(b)) || byName;
  }
}

/**
 * Students: who they are, their business and agent, the student's own status, and each application's status (shown
 * only). Disabling a student locks all of their applications until they are enabled again. With `businessId`, only
 * that business's students and no business column; with `agentId`, one agent's.
 */
export default function StudentsTable({ businessId, agentId, emptyText, refreshKey = 0 }: { businessId?: string; agentId?: string; emptyText?: string; refreshKey?: number }) {
  const { push } = useToast();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  // 2026-11-21: the tabs are about portal access (never enrolment); "" is All. Enrolment is its own filter, derived from the applications.
  const [access, setAccess] = useState<PortalAccess | "">("");
  const [enrolment, setEnrolment] = useState<EnrolmentStage | "">("");
  const [counts, setCounts] = useState<StudentCounts | null>(null);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [confirmDisable, setConfirmDisable] = useState<StudentRow | null>(null);
  const [editing, setEditing] = useState<StudentRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StudentRow | null>(null);
  const [busyId, setBusyId] = useState("");
  // ONE-STATUS (owner, 2026-11-23): Student status, Enrolment and the main application's status are one Status dropdown.
  const workflow = useApplicationStatuses();
  const [move, setMove] = useState<{ row: StudentRow; applicationId: string; action: StatusAction } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    listStudents({ search, access, enrolment, businessId: businessId ?? null, agentId: agentId ?? null, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
      .then((result) => { if (active) { setRows(result.rows); setTotal(result.total); setCounts(result.counts ?? null); setLoaded(true); } })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "We could not load students."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [search, access, enrolment, businessId, agentId, page, reload, refreshKey]);

  // No sort chosen: the server's order (latest activity first).
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const out = [...rows].sort((a, b) => compareStudents(a, b, sort.key));
    if (sort.dir === "desc") out.reverse();
    // Students of an inactive business always stay at the bottom.
    return [...out.filter((r) => !inactiveBusiness(r)), ...out.filter(inactiveBusiness)];
  }, [rows, sort]);
  const toggleSort = (key: SortKey) => setSort((prev) => ({ key, dir: prev?.key === key && prev.dir === "asc" ? "desc" : "asc" }));
  const sortHeader = (key: SortKey, label: string, className: string) => (
    <th className={className} aria-sort={sort?.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => toggleSort(key)} className="inline-flex items-center gap-1 hover:text-foreground-900">
        {label}
        <i aria-hidden="true" className={sort?.key === key ? (sort.dir === "asc" ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line") : "ri-arrow-up-down-line text-foreground-400"} />
      </button>
    </th>
  );

  const invite = async (row: StudentRow) => {
    setBusyId(row.id);
    try {
      push(await sendStudentInvitation({ id: row.id, email: row.email, name: row.name, agencyId: row.agencyId, login: row.login }));
      setReload((n) => n + 1);
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not send the invitation.", "error");
    } finally {
      setBusyId("");
    }
  };

  const changeStudentStatus = async (row: StudentRow, next: "Active" | "Inactive") => {
    setBusyId(row.id);
    try {
      await setStudentStatus(row.id, next);
      push(next === "Inactive"
        ? `${row.name || row.email} disabled. Their applications are locked until they are enabled again.`
        : `${row.name || row.email} enabled. Their applications can be worked on again.`);
      setReload((n) => n + 1);
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not change this student's status.", "error");
    } finally {
      setBusyId("");
      setConfirmDisable(null);
    }
  };

  /** The application the Status follows: the most advanced one (row.enrolment), else the first. */
  const mainApplication = (row: StudentRow) => {
    const apps = (row.applicationRows ?? []).filter((a) => a.status !== "draft");
    return apps.find((a) => a.id === row.enrolment?.applicationId) ?? apps[0] ?? null;
  };
  /** "Change status to" moves the signed-in user may make from this status (set_*, Admins; the database checks again). */
  // STATUS-FORWARD-ONLY (owner, 2026-12-07: "its status can't go back once you move further"): only the moves to a later status in the status
  // order (Manage Rules) are offered; going back to an earlier status is not.
  // rule-policy: technical status-forward-only 2026-12-07 owner (STATUS-FORWARD-ONLY): an application status moves only forward in the status order (Manage Rules sort); the allowed moves stay in the status rules; no configurable value.
  const movesFrom = (status: string) => {
    const at = statusInfo(workflow, status).sort;
    // rule-policy: technical status-forward-only 2026-12-07 owner (STATUS-FORWARD-ONLY): an application status moves only forward in the status order (Manage Rules sort); the allowed moves stay in the status rules; no configurable value.
    // STATUS-DIALOGS (owner 2026-12-07): the dialog statuses come from statusMoves too (picking one opens its drawer), forward only like the rest.
    return statusMoves(workflow, status).filter((a) => statusInfo(workflow, a.to ?? "").sort > at);
  };
  const [dialog, setDialog] = useState<{ row: StudentRow; application: { id: string; reference: string; intake: string }; action: StatusAction } | null>(null);
  const pickStatus = (row: StudentRow, value: string) => {
    if (value === "__inactive") { setConfirmDisable(row); return; }
    if (value === "__enable") { void changeStudentStatus(row, "Active"); return; }
    const app = mainApplication(row);
    const action = app ? movesFrom(app.status).find((a) => a.to === value) : undefined;
    if (app && action && isDialogAction(action)) setDialog({ row, application: { id: app.id, reference: app.reference, intake: app.intake }, action });
    else if (app && action) setMove({ row, applicationId: app.id, action });
  };
  const runMove = async () => {
    if (!move) return;
    setBusyId(move.row.id);
    try {
      const result = await changeApplicationStatus(move.applicationId, move.action.action, { note: "Changed on the Students list" });
      push(`${move.row.name || move.row.email} is now ${result.label}.`);
      setReload((n) => n + 1);
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not change the status.", "error");
    } finally {
      setBusyId(""); setMove(null);
    }
  };

  // Deleting a student deletes all of their applications too (owner 2026-11-26): the database deletes every application with
  // its records and documents, then the student (admin_student_delete_all); portal-application-delete then removes the files.
  const submittedCount = (row: StudentRow) => (row.applicationRows ?? []).filter((application) => application.status !== "draft").length;
  // Owner 2026-11-25: Delete asks first, listing everything the student is linked to; Yes deletes the student with all of it
  // (real or test, enrolled or not). Files of their applications are queued for removal by the server.
  const [deleteAsk, setDeleteAsk] = useState<{ row: StudentRow; items: string[]; applications: number } | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const deleteStudent = async (row: StudentRow) => {
    setBusyId(row.id); setDeleteError("");
    try {
      const result = await deleteStudentEverything(row.id);
      const count = result.applicationsDeleted;
      setRows((current) => current.filter((r) => r.id !== row.id));
      setTotal((n) => Math.max(0, n - 1));
      const files = result.filesFailed ? ` ${result.filesFailed} file${result.filesFailed === 1 ? "" : "s"} could not be removed yet.` : result.filesRemoved ? ` ${result.filesRemoved} file${result.filesRemoved === 1 ? "" : "s"} removed.` : "";
      push(`${row.name || row.email} deleted, with ${count} application${count === 1 ? "" : "s"} and their documents${result.loginsDeleted ? " and portal login" : ""}.${files}`, result.filesFailed ? "error" : "success");
      setDeleteAsk(null);
      setReload((n) => n + 1);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "We could not delete this student.");
    } finally {
      setBusyId("");
    }
  };

  const askDelete = async (row: StudentRow) => {
    setBusyId(row.id);
    try {
      // STUDENT-DELETE-FILES (owner 2026-11-26): Are you sure, with the student's status and every application (status, documents).
      const preview = await studentDeletePreview(row.id);
      const found = preview ? { applications: preview.applications.length, links: preview.links } : await studentLinks(row.id);
      const n = found.applications;
      const status = [preview?.student.status ?? row.status ?? "Active", preview?.student.archived ? "archived" : ""].filter(Boolean).join(", ");
      const facts = [`Status: ${status}`, row.portalAccess ? `Portal: ${PORTAL_ACCESS_LABEL[row.portalAccess]}` : "", row.enrolment ? `Enrolment: ${ENROLMENT_LABEL[row.enrolment.stage]}` : ""].filter(Boolean).join(" · ");
      const items = [`Student: ${row.name || row.email || ""} · ${facts}`,
        `${n} application${n === 1 ? "" : "s"}${n ? ", with all their documents and files:" : ""}`,
        ...(preview?.applications ?? []).map((a) => `${a.reference ?? "Draft"} · ${statusInfo(workflow, a.status).label}${a.submittedAt ? "" : " (not submitted)"}${a.completion != null && !a.submittedAt ? ` · ${a.completion}%` : ""} · ${a.documents} document${a.documents === 1 ? "" : "s"}${a.offerLetters ? ` · ${a.offerLetters} offer letter${a.offerLetters === 1 ? "" : "s"}` : ""}`),
        ...(preview?.logins ?? []).map((l) => l.delete ? `Portal login ${l.email ?? ""} (the student's workspace) is deleted too` : `Portal login ${l.email ?? ""} is kept (${l.keepReason}); only unlinked`),
        // rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): the aXcelerate lines of the confirmation; no configurable value.
        ...found.links.filter((l) => l.table !== "enrollment_applications" && l.table !== "enrollment_application_documents" && l.table !== "agency_memberships").map((l) => `${l.count} ${linkLabel(l.table)}`),
        // DELETE-CLEANUP (owner 2026-12-05): the aXcelerate records whose Skyline copy goes (a re-import would bring them back)
        ...deleteAxcelerateLines(preview?.axcelerate)];
      setDeleteError("");
      setConfirmDelete(row);
      setDeleteAsk({ row, items, applications: n });
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not read what this student is linked to.", "error");
    } finally {
      setBusyId("");
    }
  };

  const filtered = Boolean(search || access || enrolment);
  const columns = businessId ? 4 : 5;
  // STUDENTS-WITHOUT-INTAKE (owner 2026-12-01: "show students who haven't got an intake so the admin knows to assign them").
  const [noIntake, setNoIntake] = useState<Map<string, { name: string; reason: string; course: string | null }> | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc("students_without_intake").then(({ data, error: e }) => {
      if (!live || e) return;
      setNoIntake(new Map(((data ?? []) as { student_id: string; full_name: string | null; reason: string; course_code: string | null }[])
        .map((r) => [r.student_id, { name: r.full_name || "Name not read yet", reason: r.reason, course: r.course_code }])));
    });
    return () => { live = false; };
  }, [reload, refreshKey]);
  // rule-policy: technical students-without-intake 2026-12-01 owner (STUDENTS-WITHOUT-INTAKE): reason wording; fixed, no configurable value.
  const noIntakeWhy = (r: { reason: string; course: string | null }) => r.reason === "not_placed" ? `enrolled${r.course ? ` in ${r.course}` : ""}, not placed in an intake` : "not enrolled in a course";
  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        {/* Portal access (2026-11-21): whether the student can use the portal; enrolment is the separate filter beside it. */}
        <StatusTabs label="Portal access" value={access || "all"} onChange={(v) => { setAccess(v === "all" ? "" : v as PortalAccess); setPage(1); }}
          tabs={[{ id: "all", label: "All", count: counts?.access?.all ?? counts?.all ?? null },
            ...(["active", "invited", "not_invited", "disabled"] as const).map((a) => ({ id: a, label: PORTAL_ACCESS_LABEL[a], count: counts?.access?.[a] ?? null }))]} />
        <label className="flex items-center gap-2 text-sm text-foreground-700">
          <span className="whitespace-nowrap">Enrolment</span>
          <SearchableSelect value={enrolment} onChange={(e) => { setEnrolment(e.target.value as EnrolmentStage | ""); setPage(1); }} data-testid="students-enrolment-filter"
            className="rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-primary-100">
            <option value="">Any</option>
            {ENROLMENT_ORDER.map((stage) => <option key={stage} value={stage}>{ENROLMENT_LABEL[stage]}{counts?.enrolment ? ` (${counts.enrolment[stage] ?? 0})` : ""}</option>)}
          </SearchableSelect>
        </label>
        <div className="flex-1"><SearchBox label="Search students" value={search} onSearch={(v) => { setSearch(v); setPage(1); }}
          placeholder={businessId ? "Search name, email, mobile, passport, agent or application reference" : "Search name, email, mobile, passport, business, agent or application reference"} /></div>
      {/* // rule-policy: technical students-without-intake 2026-12-01 owner (STUDENTS-WITHOUT-INTAKE): banner wording; fixed, no configurable value. */}
      </div>
      {noIntake && noIntake.size && !businessId && !agentId ? <div role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        {/* // rule-policy: technical students-without-intake 2026-12-01 owner (STUDENTS-WITHOUT-INTAKE): banner wording; fixed, no configurable value. */}
        <p className="font-semibold">{noIntake.size} student{noIntake.size === 1 ? " is" : "s are"} not in an intake yet: open a student and press Enrol in course.</p>
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{[...noIntake.entries()].map(([id, r]) => <li key={id}>
          <Link to={`/admin/students/${id}`} className="font-semibold text-primary-700 hover:underline">{r.name}</Link>
          <span className="text-xs text-amber-900"> · {noIntakeWhy(r)}</span></li>)}</ul>
      </div> : null}
      <Card>
        {error ? (
          <ListMessage icon="ri-error-warning-line" title="Students did not load" text={error}
            action={<Button variant="outline" size="sm" onClick={() => setReload((n) => n + 1)}>Try again</Button>} />
        ) : loaded && !loading && rows.length === 0 ? (
          <ListMessage icon="ri-user-line" title={filtered ? "No students match" : "No students yet"}
            text={filtered ? "Check the spelling, or choose another portal access tab or enrolment." : emptyText ?? "Students appear here when an agent adds them."} />
        ) : (
          <div className={loading && loaded ? "opacity-60 transition-opacity" : ""}>
            <ResponsiveTable aria-busy={loading}>
              <thead>
                <tr>
                  {sortHeader("student", "Student", businessId ? "w-[26%]" : "w-[21%]")}
                  {businessId ? null : sortHeader("business", "Business", "w-[13%]")}
                  {sortHeader("agent", "Agent", "w-[11%]")}
                  {sortHeader("studentStatus", "Status", "w-[22%]")}
                  {sortHeader("applications", "Applications", "w-[23%]")}
                </tr>
              </thead>
              <tbody>
                {!loaded ? <tr><td colSpan={columns} className="p-4"><LoadingState variant="table" columns={columns} label="Loading students" /></td></tr> : sorted.map((row) => {
                  const disabled = studentStatusOf(row) === "Inactive";
                  const draftsOnly = Boolean(row.applicationRows?.length && row.applicationRows.every((app) => app.status === "draft"));
                  return (
                    <tr key={row.id} className={`align-top ${inactiveBusiness(row) ? "bg-background-100/70 opacity-60" : disabled ? "bg-background-100/60" : ""}`}
                      title={inactiveBusiness(row) ? "This student's business is inactive" : undefined}>
                      <td>
                        <Link to={`/admin/students/${row.id}`} className="font-semibold text-foreground-900 hover:text-primary-700">
                          {row.name || <span className="italic text-foreground-500">Name not read from passport yet</span>}
                        </Link>
                        <PersonMessageIcon phone={row.phone} name={row.name} email={row.email} />
                        {noIntake?.get(row.id) ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900" title={noIntakeWhy(noIntake.get(row.id)!)}>No batch</span> : null}
                        <p className="mt-0.5 text-xs text-foreground-600">{row.email || "No email"}</p>
                        {!draftsOnly && row.phone ? <p className="text-xs text-foreground-600">{formatPhone(row.phone)}</p> : null}
                        {!draftsOnly && (row.passportNumber || row.nationality) ? (
                          <p className="text-xs text-foreground-500">{[row.passportNumber ? `Passport ${row.passportNumber}` : "", row.nationality ?? ""].filter(Boolean).join(" · ")}</p>
                        ) : null}
                        <span className="mt-1.5 flex gap-3 text-xs font-semibold">
                          {draftsOnly && !disabled ? (
                            <Link to={`/admin/students/${row.id}`} className="font-semibold text-primary-700 hover:underline">Finish Application</Link>
                          ) : !draftsOnly ? <button type="button" disabled={busyId === row.id} onClick={() => setEditing(row)} className="inline-flex items-center gap-1 text-primary-700 hover:underline disabled:opacity-50">
                            <i className="ri-edit-line" aria-hidden="true" /> Edit
                          </button> : null}
                          <button type="button" disabled={busyId === row.id} onClick={() => void askDelete(row)} className="inline-flex items-center gap-1 text-red-700 hover:underline disabled:opacity-50">
                            <i className="ri-delete-bin-line" aria-hidden="true" /> {busyId === row.id && confirmDelete?.id === row.id ? "Deleting…" : "Delete"}
                          </button>
                        </span>
                      </td>
                      {businessId ? null : <td><Link to={`/admin/businesses/${row.businessId}`} className="text-foreground-800 hover:text-primary-700">{row.businessName}</Link>{inactiveBusiness(row) ? <p className="text-xs font-medium text-foreground-600">Business inactive</p> : null}</td>}
                      <td>{row.agentId ? <Link to={`/admin/agents/${row.agentId}`} className="text-foreground-800 hover:text-primary-700">{row.agentName}</Link> : <span className="text-xs text-foreground-500">Not assigned</span>}</td>
                      <td data-testid={`student-status-cell-${row.id}`}>
                        {(() => {
                          const app = disabled ? null : mainApplication(row);
                          const moves = app ? movesFrom(app.status) : [];
                          const current = disabled ? "__inactive" : app?.status ?? "";
                          const tone = disabled ? ENROLMENT_TONE.none : ENROLMENT_TONE[row.enrolment?.stage ?? "none"] ?? ENROLMENT_TONE.none;
                          return <div className="flex flex-col items-start gap-1 text-xs">
                            <label className="sr-only" htmlFor={`student-status-${row.id}`}>Status for {row.name || row.email}</label>
                            <SearchableSelect id={`student-status-${row.id}`} value={current} disabled={busyId === row.id || row.status === undefined}
                              onChange={(e) => pickStatus(row, e.target.value)}
                              className={`max-w-full cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium outline-none focus:ring-2 focus:ring-primary-100 disabled:opacity-60 ${tone}`}>
                              {disabled ? <>
                                <option value="__inactive">Inactive (switched off)</option>
                                <option value="__enable">Switch back on</option>
                              </> : <>
                                {app ? <option value={app.status}>{busyId === row.id ? "Saving…" : statusInfo(workflow, app.status).label}</option> : <option value="">No submitted application</option>}
                                {/* // rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value. */}
                                {moves.map((a) => <option key={moveKey(a)} value={a.to ?? ""}>{a.kind === "induction" ? "Active (record induction)" : a.to === "active" ? "Active (choose intake)" : statusInfo(workflow, a.to ?? "").label}</option>)}
                                <option value="__inactive">Inactive (switch off student)</option>
                              </>}
                            </SearchableSelect>
                            {!disabled && row.enrolment?.stage === "deposit_paid" ? <span className="font-medium text-teal-800">Deposit paid</span> : null}
                            {app ? <Link to={`/admin/applications/${app.id}`} className="text-foreground-700 hover:text-primary-700">
                              {[app.course, app.reference].filter(Boolean).join(" · ") || "Application"}</Link> : null}
                            {/* Portal access as plain text (not a second status pill), with Invite when it is needed. */}
                            {(() => {
                              const access = disabled ? "disabled" : row.portalAccess ?? "not_invited";
                              const canInvite = !draftsOnly && !disabled && Boolean(row.email) && access !== "active" && access !== "disabled";
                              return <span className="inline-flex flex-wrap items-center gap-1 text-foreground-600" title="Portal access (login)">
                                <i className="ri-key-2-line" aria-hidden="true" /> Login: {PORTAL_ACCESS_LABEL[access]}
                                {canInvite ? <button type="button" disabled={busyId === row.id} onClick={() => void invite(row)}
                                  className="ml-1 font-semibold text-primary-700 hover:underline disabled:opacity-60">{access === "invited" ? "Resend" : "Invite"}</button> : null}
                              </span>;
                            })()}
                          </div>;
                        })()}
                      </td>
                      <td>
                        {row.applicationRows ? (
                          // STUDENT-ONLY-ADD (owner 2026-11-27): applications are started from Applications › New application, not here.
                          row.applicationRows.length === 0 ? (disabled ? <span className="text-xs text-foreground-500">No applications</span> : <span className="flex flex-col items-start gap-1 text-xs">
                            <span className="text-foreground-500">No applications</span>
                            <Link to="/admin/applications/new" className="font-semibold text-primary-700 hover:underline">Start in Applications</Link>
                          </span>) : (
                            <ul className="space-y-2">
                              {row.applicationRows.map((application) => (
                                <li key={application.id} className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="min-w-0 text-xs">
                                    <Link to={`/admin/applications/${application.id}`} className="font-semibold text-foreground-900 hover:text-primary-700">{application.reference || "Draft"}</Link>
                                    <span className="block text-foreground-600">{[application.course || "No course yet", application.intake ? `Intake ${application.intake}` : "", `${application.completion}%`].filter(Boolean).join(" · ")}</span>
                                    {!disabled && application.status === "draft" ? <Link to={`/admin/applications/${application.id}`} className="font-semibold text-primary-700 hover:underline"><i className="ri-magic-line" aria-hidden="true" /> Finish Application</Link> : null}
                                  </span>
                                  <span className="inline-flex flex-col items-end gap-0.5">
                                    {/* STUDENT-STATUS-MENU (owner, 2026-11-23): the application status (and so Enrolment) can be changed here by hand
                                        when automation did not move it: the same Take action menu as the Applications list ("Change status to", Admins). */}
                                    {/* ONE-STATUS: the main application's status is the Status dropdown; only the others show a badge here. */}
                                    {application.id !== mainApplication(row)?.id ? <StatusBadge status={application.status} /> : null}
                                    {!disabled && application.status !== "draft" && application.id !== mainApplication(row)?.id ? <TakeActionMenu
                                      application={{ id: application.id, status: application.status, reference: application.reference, studentName: row.name ?? "", studentId: row.id,
                                        course: application.course ? { title: application.course, code: application.course } : null, intake: application.intake }}
                                      onDone={() => setReload((n) => n + 1)}
                                      onResult={(message, ok) => push(message, ok ? undefined : "error")} /> : null}
                                    {disabled ? <span className="text-2xs font-medium text-foreground-500"><i className="ri-lock-line" aria-hidden="true" /> Locked</span> : null}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )
                        ) : (
                          <>
                            <p className="mb-1 text-xs font-semibold text-foreground-900">{row.applications} application{row.applications === 1 ? "" : "s"}</p>
                            <ApplicationStatusPills counts={row.statusCounts} />
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </ResponsiveTable>
          </div>
        )}
        {!error ? <Pager page={page} pageSize={PAGE_SIZE} total={total} loading={loading} onPage={setPage} /> : null}
      </Card>

      <EditStudentDialog student={editing} onClose={() => setEditing(null)} onSaved={() => setReload((n) => n + 1)} />
      {dialog ? <StatusActionDialog application={{ id: dialog.application.id, reference: dialog.application.reference, studentName: dialog.row.name ?? "", studentId: dialog.row.id, intake: dialog.application.intake }}
        action={dialog.action} onClose={() => setDialog(null)}
        onDone={(result) => { push(`${dialog.row.name || dialog.row.email} is now ${result.label}.`); setDialog(null); setReload((n) => n + 1); }} /> : null}

      {move && move.action.to === "active" ? (
        <ActivateInIntakeDialog application={{ id: move.applicationId, studentName: move.row.name ?? "" }} action={move.action}
          onClose={() => setMove(null)}
          onDone={(result) => { push(`${move.row.name || move.row.email} is now ${result.label}.`); setMove(null); setReload((n) => n + 1); }} />
      ) : null}
      <ConfirmDialog
        open={Boolean(move) && move?.action.to !== "active"}
        title={`Change ${move?.row.name || move?.row.email || "this student"} to ${move?.action.to ? statusInfo(workflow, move.action.to).label : ""}?`}
        // rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value.
        message="This moves the status by hand. Offer letter issued, CoE / VoE issued and Awaiting induction open their own dialog instead."
        confirmLabel={busyId ? "Saving…" : "Change status"}
        onConfirm={() => { if (!busyId) void runMove(); }}
        onCancel={() => { if (!busyId) setMove(null); }}
      />
      <DangerDialog open={Boolean(deleteAsk)} title={`Delete ${deleteAsk?.row.name || deleteAsk?.row.email || "this student"}?`}
        intro={`Are you sure? This deletes the student, their ${deleteAsk?.applications ?? 0} application${deleteAsk?.applications === 1 ? "" : "s"} and every application document and file below.`}
        items={deleteAsk?.items ?? []} confirmLabel="Yes, delete" busy={Boolean(busyId)} error={deleteError}
        onConfirm={() => { if (deleteAsk && !busyId) void deleteStudent(deleteAsk.row); }}
        onCancel={() => { if (!busyId) { setDeleteAsk(null); setConfirmDelete(null); } }} />
      <ConfirmDialog
        open={Boolean(confirmDisable)}
        title={`Disable ${confirmDisable?.name || confirmDisable?.email || "this student"}?`}
        message={`All ${confirmDisable?.applications ?? 0} of their application${confirmDisable?.applications === 1 ? "" : "s"} will be locked: nothing can be edited, uploaded, submitted or have its status changed. Their statuses are kept, and enabling the student again unlocks everything.`}
        confirmLabel={busyId ? "Disabling…" : "Disable student"}
        onConfirm={() => { if (confirmDisable && !busyId) void changeStudentStatus(confirmDisable, "Inactive"); }}
        onCancel={() => { if (!busyId) setConfirmDisable(null); }}
      />
    </div>
  );
}
