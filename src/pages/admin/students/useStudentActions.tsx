// STUDENTS-ONE-LIST (owner, 2026-12-02: "make Students and Qualification one screen, without losing functionality, no clutter"; mock-up approved):
// the per-student actions of the Students list (Edit, Invite / Resend, Change application status, Disable / Enable, Delete with its
// "everything this deletes" confirmation), as one hook so the merged list and its row menu keep every action. Same calls and wording as
// StudentsTable (which keeps its own copy for the Business and Agent pages).
import { useState, type ReactNode } from "react";
import { ConfirmDialog, DangerDialog } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import EditStudentDialog from "@/pages/admin/components/EditStudentDialog";
import ActivateInIntakeDialog from "@/components/shared/application-status/ActivateInIntakeDialog";
import { isDialogAction, statusInfo, statusMoves, useApplicationStatuses, type StatusAction } from "@/lib/applicationStatuses";
import { StatusActionDialog } from "@/components/shared/application-status/StatusDialogs";
import { changeApplicationStatus } from "@/pages/agency/lib/portalApplications";
import { deleteStudentEverything, studentDeletePreview, studentLinks, ENROLMENT_LABEL, PORTAL_ACCESS_LABEL, sendStudentInvitation, setStudentStatus,
  type StudentRow } from "@/pages/admin/lib/businessData";

const LINK_LABELS: Record<string, string> = {
  intake_enrolments: "Qualifications", lms_intake_students: "intake places", lms_unit_students: "unit enrolments and results",
  lms_attendance_marks: "attendance marks", batch_students: "class batch places", course_completions: "certificates",
  enrollment_student_disabilities: "disability records", enrollment_student_prior_education: "prior education records",
  student_office365_accounts: "Microsoft 365 mailbox records", comm_conversations: "conversations", sign_requests: "signing requests",
  rto_placement_overrides: "placement changes", asm_attempts: "assessment attempts", portal_invitations: "portal invitations",
};
const linkLabel = (table: string) => LINK_LABELS[table] ?? table.replace(/_/g, " ");

export const studentDisabled = (row: StudentRow) => (row.status ?? "Active") === "Inactive";
export const draftsOnly = (row: StudentRow) => Boolean(row.applicationRows?.length && row.applicationRows.every((app) => app.status === "draft"));
/** The application the status follows: the most advanced one (row.enrolment), else the first submitted one. */
export const mainApplication = (row: StudentRow) => {
  const apps = (row.applicationRows ?? []).filter((a) => a.status !== "draft");
  return apps.find((a) => a.id === row.enrolment?.applicationId) ?? apps[0] ?? null;
};
export const canInvite = (row: StudentRow) => {
  const access = studentDisabled(row) ? "disabled" : row.portalAccess ?? "not_invited";
  return !draftsOnly(row) && !studentDisabled(row) && Boolean(row.email) && access !== "active" && access !== "disabled";
};

export function useStudentActions(onChanged: () => void) {
  const { push } = useToast();
  const workflow = useApplicationStatuses();
  const [busyId, setBusyId] = useState("");
  const [editing, setEditing] = useState<StudentRow | null>(null);
  const [confirmDisable, setConfirmDisable] = useState<StudentRow | null>(null);
  const [move, setMove] = useState<{ row: StudentRow; applicationId: string; action: StatusAction } | null>(null);
  const [dialog, setDialog] = useState<{ row: StudentRow; application: { id: string; reference: string; intake: string }; action: StatusAction } | null>(null);
  const [deleteAsk, setDeleteAsk] = useState<{ row: StudentRow; items: string[]; applications: number } | null>(null);
  const [deleteError, setDeleteError] = useState("");

  // STATUS-FORWARD-ONLY (owner, 2026-12-07: "its status can't go back once you move further"): only the moves to a later status in the status
  // order (Manage Rules) are offered; going back to an earlier status is not.
  // rule-policy: technical status-forward-only 2026-12-07 owner (STATUS-FORWARD-ONLY): an application status moves only forward in the status order (Manage Rules sort); the allowed moves stay in the status rules; no configurable value.
  const movesFrom = (status: string) => {
    const at = statusInfo(workflow, status).sort;
    // rule-policy: technical status-forward-only 2026-12-07 owner (STATUS-FORWARD-ONLY): an application status moves only forward in the status order (Manage Rules sort); the allowed moves stay in the status rules; no configurable value.
    // STATUS-DIALOGS (owner 2026-12-07): the dialog statuses come from statusMoves too (picking one opens its drawer), forward only like the rest.
    return statusMoves(workflow, status).filter((a) => statusInfo(workflow, a.to ?? "").sort > at);
  };
  const statusLabel = (status: string) => statusInfo(workflow, status).label;

  const invite = async (row: StudentRow) => {
    setBusyId(row.id);
    try { push(await sendStudentInvitation({ id: row.id, email: row.email, name: row.name, agencyId: row.agencyId, login: row.login })); onChanged(); }
    catch (e) { push(e instanceof Error ? e.message : "We could not send the invitation.", "error"); }
    finally { setBusyId(""); }
  };
  const changeStudentStatus = async (row: StudentRow, next: "Active" | "Inactive") => {
    setBusyId(row.id);
    try {
      await setStudentStatus(row.id, next);
      push(next === "Inactive" ? `${row.name || row.email} disabled. Their applications are locked until they are enabled again.`
        : `${row.name || row.email} enabled. Their applications can be worked on again.`);
      onChanged();
    } catch (e) { push(e instanceof Error ? e.message : "We could not change this student's status.", "error"); }
    finally { setBusyId(""); setConfirmDisable(null); }
  };
  /** A value from the status drop-down: a move of the main application, or switch the student off / on. */
  const pickStatus = (row: StudentRow, value: string) => {
    if (value === "__inactive") { setConfirmDisable(row); return; }
    if (value === "__enable") { void changeStudentStatus(row, "Active"); return; }
    // STUDENTS-APP-DROPDOWN (owner, 2026-12-03): a student with only a draft application changes that draft's status.
    const app = mainApplication(row) ?? row.applicationRows?.[0] ?? null;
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
      onChanged();
    } catch (e) { push(e instanceof Error ? e.message : "We could not change the status.", "error"); }
    finally { setBusyId(""); setMove(null); }
  };
  const askDelete = async (row: StudentRow) => {
    setBusyId(row.id);
    try {
      const preview = await studentDeletePreview(row.id);
      const found = preview ? { applications: preview.applications.length, links: preview.links } : await studentLinks(row.id);
      const n = found.applications;
      const status = [preview?.student.status ?? row.status ?? "Active", preview?.student.archived ? "archived" : ""].filter(Boolean).join(", ");
      const facts = [`Status: ${status}`, row.portalAccess ? `Portal: ${PORTAL_ACCESS_LABEL[row.portalAccess]}` : "", row.enrolment ? `Enrolment: ${ENROLMENT_LABEL[row.enrolment.stage]}` : ""].filter(Boolean).join(" · ");
      const items = [`Student: ${row.name || row.email || ""} · ${facts}`,
        `${n} application${n === 1 ? "" : "s"}${n ? ", with all their documents and files:" : ""}`,
        ...(preview?.applications ?? []).map((a) => `${a.reference ?? "Draft"} · ${statusLabel(a.status)}${a.submittedAt ? "" : " (not submitted)"}${a.completion != null && !a.submittedAt ? ` · ${a.completion}%` : ""} · ${a.documents} document${a.documents === 1 ? "" : "s"}`),
        ...(preview?.logins ?? []).map((l) => l.delete ? `Portal login ${l.email ?? ""} (the student's workspace) is deleted too` : `Portal login ${l.email ?? ""} is kept (${l.keepReason}); only unlinked`),
        ...found.links.filter((l) => l.table !== "enrollment_applications" && l.table !== "enrollment_application_documents" && l.table !== "agency_memberships").map((l) => `${l.count} ${linkLabel(l.table)}`)];
      setDeleteError("");
      setDeleteAsk({ row, items, applications: n });
    } catch (e) { push(e instanceof Error ? e.message : "We could not read what this student is linked to.", "error"); }
    finally { setBusyId(""); }
  };
  const deleteStudent = async (row: StudentRow) => {
    setBusyId(row.id); setDeleteError("");
    try {
      const result = await deleteStudentEverything(row.id);
      const count = result.applicationsDeleted;
      const files = result.filesFailed ? ` ${result.filesFailed} file${result.filesFailed === 1 ? "" : "s"} could not be removed yet.` : result.filesRemoved ? ` ${result.filesRemoved} file${result.filesRemoved === 1 ? "" : "s"} removed.` : "";
      push(`${row.name || row.email} deleted, with ${count} application${count === 1 ? "" : "s"} and their documents${result.loginsDeleted ? " and portal login" : ""}.${files}`, result.filesFailed ? "error" : "success");
      setDeleteAsk(null);
      onChanged();
    } catch (e) { setDeleteError(e instanceof Error ? e.message : "We could not delete this student."); }
    finally { setBusyId(""); }
  };

  const dialogs: ReactNode = <>
    <EditStudentDialog student={editing} onClose={() => setEditing(null)} onSaved={onChanged} />
    {dialog ? <StatusActionDialog application={{ id: dialog.application.id, reference: dialog.application.reference, studentName: dialog.row.name ?? "", studentId: dialog.row.id, intake: dialog.application.intake }}
      action={dialog.action} onClose={() => setDialog(null)}
      onDone={(result) => { push(`${dialog.row.name || dialog.row.email} is now ${result.label}.`); setDialog(null); onChanged(); }} /> : null}
    {move && move.action.to === "active" ? <ActivateInIntakeDialog application={{ id: move.applicationId, studentName: move.row.name ?? "" }} action={move.action}
      onClose={() => setMove(null)} onDone={(result) => { push(`${move.row.name || move.row.email} is now ${result.label}.`); setMove(null); onChanged(); }} /> : null}
    <ConfirmDialog open={Boolean(move) && move?.action.to !== "active"}
      title={`Change ${move?.row.name || move?.row.email || "this student"} to ${move?.action.to ? statusLabel(move.action.to) : ""}?`}
      // rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value.
      message="This moves the status by hand. Offer letter issued, CoE / VoE issued and Awaiting induction open their own dialog instead."
      confirmLabel={busyId ? "Saving…" : "Change status"} onConfirm={() => { if (!busyId) void runMove(); }} onCancel={() => { if (!busyId) setMove(null); }} />
    <DangerDialog open={Boolean(deleteAsk)} title={`Delete ${deleteAsk?.row.name || deleteAsk?.row.email || "this student"}?`}
      intro={`Are you sure? This deletes the student, their ${deleteAsk?.applications ?? 0} application${deleteAsk?.applications === 1 ? "" : "s"} and every application document and file below.`}
      items={deleteAsk?.items ?? []} confirmLabel="Yes, delete" busy={Boolean(busyId)} error={deleteError}
      onConfirm={() => { if (deleteAsk && !busyId) void deleteStudent(deleteAsk.row); }} onCancel={() => { if (!busyId) setDeleteAsk(null); }} />
    <ConfirmDialog open={Boolean(confirmDisable)} title={`Disable ${confirmDisable?.name || confirmDisable?.email || "this student"}?`}
      message={`All ${confirmDisable?.applications ?? 0} of their application${confirmDisable?.applications === 1 ? "" : "s"} will be locked: nothing can be edited, uploaded, submitted or have its status changed. Their statuses are kept, and enabling the student again unlocks everything.`}
      confirmLabel={busyId ? "Disabling…" : "Disable student"} onConfirm={() => { if (confirmDisable && !busyId) void changeStudentStatus(confirmDisable, "Inactive"); }}
      onCancel={() => { if (!busyId) setConfirmDisable(null); }} />
  </>;

  // STUDENTS-APP-STATUS-ALL (owner, 2026-12-03): every application status in order, for the list's drop-down (moves the rules allow are pickable).
  const allStatuses = workflow.statuses.filter((s) => s.active && !s.legacy).sort((x, y) => x.sort - y.sort);
  return { busyId, movesFrom, statusLabel, allStatuses, invite, pickStatus, edit: setEditing, askDelete, disable: setConfirmDisable,
    enable: (row: StudentRow) => void changeStudentStatus(row, "Active"), dialogs };
}
