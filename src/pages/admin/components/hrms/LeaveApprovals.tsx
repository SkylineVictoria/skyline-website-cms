import { useDataChanged } from "@/lib/liveData";
import { Modal } from "@/components/hr/HrDrawer";
import PersonLine from "@/components/hr/PersonLine";
import { LINK, Toolbar, Badge, ALERT, Saved } from "@/components/hr/HrUi";
import HrTable from "@/components/hr/HrTable";
import LoadingState from "@/components/ui/LoadingState";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import { showName } from "@/lib/personName";
import { useCallback, useEffect, useState } from "react";
import { Button, Field, Select, TextArea } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { cancelLeave, decideLeave, leaveEvidenceUrl, listLeave, type LeaveRequest, type LeaveStatus } from "@/lib/hrmsApi";
import { LEAVE_STATUS_LABEL, fmtDate, fmtDateTime, hoursLabel } from "@/lib/hrTime";
import { supabase } from "@/pages/admin/lib/supabase";
import LeaveClassMoves, { type LeaveClass, type LeaveClassMove } from "@/components/timetable/LeaveClassMoves";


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
      setNotice(`${showName(dialog.row.personName)}: ${dialog.row.leaveTypeName} ${LEAVE_STATUS_LABEL[dialog.kind].toLowerCase()}.`);
      setDialog(null); setNote("");
      await load();
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The decision could not be saved."); }
    finally { setBusy(false); }
  };

  const ask = (row: LeaveRequest, kind: "approved" | "rejected" | "cancelled") => { setDialog({ row, kind }); setNote(""); setDialogError(""); };
  return (
    <div data-testid="leave-approvals">
      <Toolbar>
        <div className="w-full sm:w-44"><Select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value as LeaveStatus | "")} data-testid="leave-filter-status">
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="cancelled">Cancelled</option><option value="">All</option>
        </Select></div>
      </Toolbar>
      {error ? <p role="alert" className={`mb-3 ${ALERT}`}>{error}</p> : null}
      <Saved text={notice} onDone={() => setNotice("")} testId="leave-notice" />
      {!rows && !error ? <LoadingState variant="table" columns={5} label="Loading the requests" /> : null}
      {rows && !rows.length ? <div data-testid="leave-empty"><HrTable<LeaveRequest> rows={[]} columns={[]} rowKey={(r) => r.id} emptyIcon="ri-calendar-check-line" empty={`No ${status ? `${LEAVE_STATUS_LABEL[status].toLowerCase()} ` : ""}leave requests`} /></div> : null}
      {rows?.length ? <HrTable rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `leave-row-${r.id}`}
        columns={[
          { key: "person", label: "Employee", width: "w-[18%]", sort: (r) => showName(r.personName), cell: (r) => <><span className="font-semibold text-foreground-950">{showName(r.personName)}</span><PersonLine profileId={r.profileId} /></> },
          { key: "type", label: "Type", sort: (r) => r.leaveTypeName, cell: (r) => <>{r.leaveTypeName}{r.isPaid ? "" : <span className="block text-xs text-foreground-600">Unpaid</span>}</> },
          { key: "dates", label: "Dates", sort: (r) => r.startDate, cell: (r) => <>{fmtDate(r.startDate)}{r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""}<span className="block text-xs text-foreground-600">{r.days.length} day{r.days.length === 1 ? "" : "s"} · asked {fmtDateTime(r.createdAt)}</span></> },
          { key: "hours", label: "Hours", num: true, width: "w-20", sort: (r) => Number(r.hours), cell: (r) => hoursLabel(r.hours) },
          { key: "note", label: "Note", cell: (r) => <>{r.note || (r.evidencePath || r.decisionNote ? "" : "–")}{r.evidencePath ? <button type="button" className={`block text-xs ${LINK}`} onClick={() => void leaveEvidenceUrl(r.evidencePath as string).then((u) => window.open(u, "_blank", "noopener")).catch(() => undefined)} data-testid={`leave-evidence-${r.id}`}><i className="ri-attachment-2" aria-hidden="true" /> Evidence</button> : null}{r.decisionNote ? <span className="block text-xs text-foreground-600">Decision: {r.decisionNote}</span> : null}</> },
          { key: "status", label: "Status", width: "w-28", cell: (r) => <LeaveStatusBadge status={r.status} /> },
          { key: "actions", label: "Actions", quiet: true, width: "w-40", cell: (r) => <span className="flex items-center justify-end gap-1">
            {r.status === "pending" ? <Button size="sm" variant="outline" icon="ri-check-line" onClick={() => ask(r, "approved")} data-testid={`leave-approve-${r.id}`}>Approve</Button> : null}
            {r.status === "pending" || r.status === "approved" ? <MoreMenu label={`Actions for ${showName(r.personName)}`} items={[
              ...(r.status === "pending" ? [{ label: "Reject", icon: "ri-close-line", onClick: () => ask(r, "rejected"), testId: `leave-reject-${r.id}` }] : []),
              { label: "Cancel the leave", icon: "ri-delete-bin-line", danger: true, onClick: () => ask(r, "cancelled"), testId: `leave-cancel-${r.id}` }]} /> : null}</span> },
        ]} /> : null}
      {/* // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved after their classes on those days are rescheduled; the database checks it; no configurable value. */}
      <Modal open={dialog !== null} title={dialog?.kind === "approved" ? "Approve leave" : dialog?.kind === "rejected" ? "Reject leave" : "Cancel leave"} onClose={() => setDialog(null)}
        footer={<><Button variant="outline" onClick={() => setDialog(null)}>Close</Button><NeedsButton missing={dialog?.kind === "rejected" ? [reasonMissing(note)] : []} disabled={busy || (dialog?.kind === "approved" && (classes === null || classes.some((c) => !c.move && !picks[c.id])))} onClick={() => void act()} data-testid="leave-decision-confirm">{dialog?.kind === "approved" ? "Approve" : dialog?.kind === "rejected" ? "Reject" : "Cancel the leave"}</NeedsButton></>}>
        {dialog ? (
          <div className="space-y-3" data-testid="leave-decision-dialog">
            <p className="text-sm text-foreground-800">{showName(dialog.row.personName)}: {dialog.row.leaveTypeName}, {fmtDate(dialog.row.startDate)}{dialog.row.endDate !== dialog.row.startDate ? ` – ${fmtDate(dialog.row.endDate)}` : ""}, {hoursLabel(dialog.row.hours)}.</p>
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
