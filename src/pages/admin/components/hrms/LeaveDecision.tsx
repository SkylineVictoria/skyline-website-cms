// HR-PEOPLE-CLEAR (owner 2026-12-30): the one drawer that approves, declines or cancels a leave request: in HR › Leave › Approvals and on an employee's Leave tab.
// rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import LeaveClassMoves, { type LeaveClass, type LeaveClassMove } from "@/components/timetable/LeaveClassMoves";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { cancelLeave, decideLeave, type LeaveRequest } from "@/lib/hrmsApi";
import { LEAVE_STATUS_LABEL, fmtDate, hoursLabel } from "@/lib/hrTime";
import { UNPAID_CASUAL } from "@/lib/leaveWords";
import { showName } from "@/lib/personName";
import { reasonMissing } from "@/lib/reason";
import { Button, Field, TextArea } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";

export type LeaveDecisionKind = "approved" | "rejected" | "cancelled";
export default function LeaveDecision({ row, kind, onClose, onDone }: { row: LeaveRequest; kind: LeaveDecisionKind; onClose: () => void; onDone: (text: string) => void }) {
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
    setPicks({}); setClasses(null);
    if (kind === "approved") void loadClasses(row.id);
  }, [row.id, kind, loadClasses]);

  const act = async () => {
    setBusy(true); setDialogError("");
    try {
      if (kind === "cancelled") await cancelLeave(row.id, note);
      // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave carries a new time per class; approving applies them; no configurable value.
      else await decideLeave(row.id, kind, note, kind === "approved"
        ? Object.entries(picks).map(([sessionId, m]) => ({ sessionId, date: m.date, start: m.start, roomId: m.roomId, trainerId: m.trainerId })) : undefined);
      onDone(`${showName(row.personName)}: ${row.leaveTypeName} ${LEAVE_STATUS_LABEL[kind].toLowerCase()}.`);
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The decision could not be saved."); setBusy(false); }
  };

  return (
      <Modal open title={kind === "approved" ? "Approve leave" : kind === "rejected" ? "Decline leave" : "Cancel leave"} closable={!busy} onClose={onClose}
        footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Close</Button><NeedsButton missing={kind === "rejected" ? [reasonMissing(note)] : []} disabled={busy || (kind === "approved" && (classes === null || classes.some((c) => !c.move && !picks[c.id])))} onClick={() => void act()} data-testid="leave-decision-confirm">{kind === "approved" ? "Approve" : kind === "rejected" ? "Decline" : "Cancel the leave"}</NeedsButton></>}>
          <div className="space-y-3" data-testid="leave-decision-dialog">
            <p className="text-sm text-foreground-800">{showName(row.personName)}: {row.leaveTypeName}, {fmtDate(row.startDate)}{row.endDate !== row.startDate ? ` – ${fmtDate(row.endDate)}` : ""}, {hoursLabel(row.hours)}.{row.casualUnpaid ? ` ${UNPAID_CASUAL}.` : ""}</p>
            {/* // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved after their classes on those days are rescheduled; the database checks it; no configurable value. */}
            {kind === "approved" ? (classes === null ? <p className="text-sm text-foreground-600">Checking the trainer&rsquo;s classes on these days…</p>
              : <LeaveClassMoves admin classes={classes} from={row.startDate} to={row.endDate} profileId={row.profileId} picks={picks}
                  onPick={(id, m) => setPicks((x) => ({ ...x, [id]: m }))} />) : null}
            {kind === "rejected" ? <p className="text-sm text-foreground-700">The trainer&rsquo;s classes stay at their usual times.</p> : null}
            {kind === "rejected" ? <ReasonBox value={note} onChange={setNote} hint="They see this" testId="leave-decision-note" /> : <Field label="Note (optional)"><TextArea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="leave-decision-note" /></Field>}
            {dialogError ? <p role="alert" className={ALERT} data-testid="leave-decision-error">{dialogError}</p> : null}
          </div>
      </Modal>
  );
}
