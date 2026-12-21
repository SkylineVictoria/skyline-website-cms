// STUDENTS-ONE-LIST (owner, 2026-12-02: "make Students and Qualification one screen, without losing functionality, no clutter"; mock-up approved):
// the per-student actions of the Students list (Edit, Invite / Resend, Disable / Enable, Delete with its
// "everything this deletes" confirmation), as one hook so the merged list and its row menu keep every action. Same calls and wording as
// StudentsTable (which keeps its own copy for the Business and Agent pages).
import { useState, type ReactNode } from "react";
import { ConfirmDialog, DangerDialog } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import EditStudentDialog from "@/pages/admin/components/EditStudentDialog";
import { statusInfo, useApplicationStatuses, isDraftStatus } from "@/lib/applicationStatuses";
import { deleteStudentEverything, studentDeletePreview, studentLinkLabel, studentLinks, ENROLMENT_LABEL, PORTAL_ACCESS_LABEL, sendStudentInvitation, setStudentStatus,
  type StudentRow } from "@/pages/admin/lib/businessData";

const linkLabel = studentLinkLabel;

export const studentDisabled = (row: StudentRow) => (row.status ?? "Active") === "Inactive";
export const draftsOnly = (row: StudentRow) => Boolean(row.applicationRows?.length && row.applicationRows.every((app) => isDraftStatus(app.status)));
/** The application the status follows: the most advanced one (row.enrolment), else the first submitted one. */
export const mainApplication = (row: StudentRow) => {
  const apps = (row.applicationRows ?? []).filter((a) => !isDraftStatus(a.status));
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
  const [deleteAsk, setDeleteAsk] = useState<{ row: StudentRow; items: string[]; applications: number } | null>(null);
  const [deleteError, setDeleteError] = useState("");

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
    <DangerDialog open={Boolean(deleteAsk)} title={`Delete ${deleteAsk?.row.name || deleteAsk?.row.email || "this student"}?`}
      intro={`Are you sure? This deletes the student, their ${deleteAsk?.applications ?? 0} application${deleteAsk?.applications === 1 ? "" : "s"} and every application document and file below.`}
      items={deleteAsk?.items ?? []} confirmLabel="Yes, delete" busy={Boolean(busyId)} error={deleteError}
      onConfirm={() => { if (deleteAsk && !busyId) void deleteStudent(deleteAsk.row); }} onCancel={() => { if (!busyId) setDeleteAsk(null); }} />
    <ConfirmDialog open={Boolean(confirmDisable)} title={`Disable ${confirmDisable?.name || confirmDisable?.email || "this student"}?`}
      message={`All ${confirmDisable?.applications ?? 0} of their application${confirmDisable?.applications === 1 ? "" : "s"} will be locked: nothing can be edited, uploaded, submitted or have its status changed. Their statuses are kept, and enabling the student again unlocks everything.`}
      confirmLabel={busyId ? "Disabling…" : "Disable student"} onConfirm={() => { if (confirmDisable && !busyId) void changeStudentStatus(confirmDisable, "Inactive"); }}
      onCancel={() => { if (!busyId) setConfirmDisable(null); }} />
  </>;

  return { busyId, statusLabel, invite, edit: setEditing, askDelete, disable: setConfirmDisable,
    enable: (row: StudentRow) => void changeStudentStatus(row, "Active"), dialogs };
}
