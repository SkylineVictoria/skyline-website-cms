import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Field, Modal, Select, TextArea } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { cancelLeave, decideLeave, leaveEvidenceUrl, listLeave, type LeaveRequest, type LeaveStatus } from "@/lib/hrmsApi";
import { LEAVE_STATUS_LABEL, fmtDate, fmtDateTime, hoursLabel } from "@/lib/hrTime";
import { supabase } from "@/pages/admin/lib/supabase";
import LeaveClassMoves, { type LeaveClass, type LeaveClassMove } from "@/components/timetable/LeaveClassMoves";

const ALERT = "rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
const NOTICE = "rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-900";

const LEAVE_TONE: Record<LeaveStatus, "warn" | "success" | "primary" | "muted"> = { pending: "warn", approved: "success", rejected: "primary", cancelled: "muted" };

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) { return <Badge tone={LEAVE_TONE[status]}>{LEAVE_STATUS_LABEL[status]}</Badge>; }

/** Leave requests of the team (manager) or the company (HR) with approve / reject / cancel. */
export default function LeaveApprovals({ refreshKey = 0 }: { refreshKey?: number }) {
  const [status, setStatus] = useState<LeaveStatus | "">("pending");
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<{ row: LeaveRequest; kind: "approved" | "rejected" | "cancelled" } | null>(null);
  const [note, setNote] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  // CLASS-NEVER-CANCELLED (owner 2026-12-06: "when teacher is off and he has batch, admin first has to approve and reschedule class
  // first"): approving a trainer's leave lists their classes on those days; each is rescheduled here first (the database refuses otherwise).
  // LEAVE-CLASS-MOVES (owner 2026-12-06): the trainer proposed a new time for each class; the admin checks them, may change any, then approves.
  const [classes, setClasses] = useState<LeaveClass[] | null>(null);
  const [picks, setPicks] = useState<Record<string, LeaveClassMove>>({});
  const loadClasses = useCallback(async (id: string) => {
    const { data, error: e } = await supabase.rpc("hr_leave_classes", { p_id: id });
    setClasses(e ? [] : (data as LeaveClass[]) ?? []);
  }, []);
  useEffect(() => {
    // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved after their classes on those days are rescheduled; the database checks it; no configurable value.
    setPicks({});
    if (dialog?.kind === "approved") { setClasses(null); void loadClasses(dialog.row.id); } else setClasses(null);
  }, [dialog, loadClasses]);

  const load = useCallback(async () => {
    try { setError(""); setRows((await listLeave({ status: status || null })).requests); }
    catch (e) { setError(e instanceof Error ? e.message : "The leave requests could not be loaded."); }
  }, [status]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const act = async () => {
    if (!dialog) return;
    setBusy(true); setDialogError("");
    try {
      if (dialog.kind === "cancelled") await cancelLeave(dialog.row.id, note);
      // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave carries a new time per class; approving applies them; no configurable value.
      else await decideLeave(dialog.row.id, dialog.kind, note, dialog.kind === "approved"
        ? Object.entries(picks).map(([sessionId, m]) => ({ sessionId, date: m.date, start: m.start, roomId: m.roomId, trainerId: m.trainerId })) : undefined);
      setNotice(`${dialog.row.personName}: ${dialog.row.leaveTypeName} ${LEAVE_STATUS_LABEL[dialog.kind].toLowerCase()}.`);
      setDialog(null); setNote("");
      await load();
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The decision could not be saved."); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-4" data-testid="leave-approvals">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Show"><Select value={status} onChange={(e) => setStatus(e.target.value as LeaveStatus | "")} data-testid="leave-filter-status">
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="cancelled">Cancelled</option><option value="">All</option>
        </Select></Field>
      </div>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {notice ? <p role="status" className={NOTICE} data-testid="leave-notice">{notice}</p> : null}
      {rows && !rows.length ? <p className="text-sm text-foreground-600" data-testid="leave-empty">No {status ? LEAVE_STATUS_LABEL[status].toLowerCase() : ""} leave requests.</p> : null}
      {rows && rows.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-background-100 text-xs uppercase tracking-wide text-foreground-600"><tr>
              <th className="px-3 py-2">Employee</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Dates</th><th className="px-3 py-2 text-right">Hours</th><th className="px-3 py-2">Note</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody className="divide-y divide-background-200">
              {rows.map((r) => (
                <tr key={r.id} data-testid={`leave-row-${r.id}`} className="align-top">
                  <td className="px-3 py-2 font-medium text-foreground-900">{r.personName}</td>
                  <td className="px-3 py-2">{r.leaveTypeName}{r.isPaid ? "" : <span className="block text-xs text-foreground-500">unpaid</span>}</td>
                  <td className="px-3 py-2">{fmtDate(r.startDate)}{r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""}<span className="block text-xs text-foreground-500">{r.days.length} day{r.days.length === 1 ? "" : "s"} · requested {fmtDateTime(r.createdAt)}</span></td>
                  <td className="px-3 py-2 text-right">{hoursLabel(r.hours)}</td>
                  <td className="px-3 py-2 text-foreground-700">{r.note}{r.evidencePath ? <button type="button" className="block text-xs text-primary-700 underline" onClick={() => void leaveEvidenceUrl(r.evidencePath as string).then((u) => window.open(u, "_blank", "noopener")).catch(() => undefined)} data-testid={`leave-evidence-${r.id}`}><i className="ri-attachment-2" /> Evidence</button> : null}{r.decisionNote ? <span className="block text-xs text-foreground-500">Decision: {r.decisionNote}</span> : null}</td>
                  <td className="px-3 py-2"><LeaveStatusBadge status={r.status} /></td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      {r.status === "pending" ? <>
                        <Button size="sm" onClick={() => { setDialog({ row: r, kind: "approved" }); setNote(""); setDialogError(""); }} data-testid={`leave-approve-${r.id}`}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => { setDialog({ row: r, kind: "rejected" }); setNote(""); setDialogError(""); }} data-testid={`leave-reject-${r.id}`}>Reject</Button>
                      </> : null}
                      {r.status === "pending" || r.status === "approved" ? <Button size="sm" variant="ghost" onClick={() => { setDialog({ row: r, kind: "cancelled" }); setNote(""); setDialogError(""); }} data-testid={`leave-cancel-${r.id}`}>Cancel</Button> : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {/* // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved after their classes on those days are rescheduled; the database checks it; no configurable value. */}
      <Modal open={dialog !== null} title={dialog?.kind === "approved" ? "Approve leave" : dialog?.kind === "rejected" ? "Reject leave" : "Cancel leave"} onClose={() => setDialog(null)}
        footer={<><Button variant="outline" onClick={() => setDialog(null)}>Back</Button><NeedsButton missing={dialog?.kind === "rejected" ? [reasonMissing(note)] : []} disabled={busy || (dialog?.kind === "approved" && (classes === null || classes.some((c) => !c.move && !picks[c.id])))} onClick={() => void act()} data-testid="leave-decision-confirm">{dialog?.kind === "approved" ? "Approve" : dialog?.kind === "rejected" ? "Refuse request" : "Cancel the leave"}</NeedsButton></>}>
        {dialog ? (
          <div className="space-y-3" data-testid="leave-decision-dialog">
            <p className="text-sm text-foreground-800">{dialog.row.personName}: {dialog.row.leaveTypeName}, {fmtDate(dialog.row.startDate)}{dialog.row.endDate !== dialog.row.startDate ? ` – ${fmtDate(dialog.row.endDate)}` : ""}, {hoursLabel(dialog.row.hours)}.</p>
            {/* // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved after their classes on those days are rescheduled; the database checks it; no configurable value. */}
            {dialog.kind === "approved" ? (classes === null ? <p className="text-sm text-foreground-600">Checking the trainer&rsquo;s classes on these days…</p>
              : <LeaveClassMoves admin classes={classes} from={dialog.row.startDate} to={dialog.row.endDate} profileId={dialog.row.profileId} picks={picks}
                  onPick={(id, m) => setPicks((x) => ({ ...x, [id]: m }))} />) : null}
            {dialog.kind === "rejected" ? <p className="text-sm text-foreground-700">The trainer&rsquo;s classes stay at their usual times.</p> : null}
            {dialog.kind === "rejected" ? <ReasonBox value={note} onChange={setNote} hint="They see this" testId="leave-decision-note" /> : <Field label="Note (optional)"><TextArea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="leave-decision-note" /></Field>}
            {dialogError ? <p role="alert" className={ALERT} data-testid="leave-decision-error">{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
