import { useDataChanged } from "@/lib/liveData";
import PersonLine from "@/components/hr/PersonLine";
import { LINK, Toolbar, Badge, ALERT, Saved } from "@/components/hr/HrUi";
import HrTable from "@/components/hr/HrTable";
import LoadingState from "@/components/ui/LoadingState";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import { showName } from "@/lib/personName";
import { useCallback, useEffect, useState } from "react";
import { Button, Select } from "@/pages/admin/components/ui";
import { leaveEvidenceUrl, listLeave, type LeaveRequest, type LeaveStatus } from "@/lib/hrmsApi";
import { LEAVE_STATUS_LABEL, fmtDate, fmtDateTime, hoursLabel } from "@/lib/hrTime";
import { UNPAID_CASUAL } from "@/lib/leaveWords";
import LeaveDecision, { type LeaveDecisionKind } from "./LeaveDecision";


const LEAVE_TONE: Record<LeaveStatus, "warn" | "success" | "primary" | "muted"> = { pending: "warn", approved: "success", rejected: "primary", cancelled: "muted" };

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) { return <Badge tone={LEAVE_TONE[status]}>{LEAVE_STATUS_LABEL[status]}</Badge>; }

/** Leave requests of the team (manager) or the company (HR) with approve / decline / cancel. */
export default function LeaveApprovals({ refreshKey = 0 }: { refreshKey?: number }) {
  const [status, setStatus] = useState<LeaveStatus | "">("pending");
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<{ row: LeaveRequest; kind: LeaveDecisionKind } | null>(null);
  const load = useCallback(async () => {
    try { setError(""); setRows((await listLeave({ status: status || null })).requests); }
    catch (e) { setError(e instanceof Error ? e.message : "The leave requests could not be loaded."); }
  }, [status]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const ask = (row: LeaveRequest, kind: LeaveDecisionKind) => setDialog({ row, kind });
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
          { key: "type", label: "Type", sort: (r) => r.leaveTypeName, cell: (r) => <>{r.leaveTypeName}{r.isPaid ? "" : <span className="block text-xs text-foreground-600">{r.casualUnpaid ? UNPAID_CASUAL : "Unpaid"}</span>}</> },
          { key: "dates", label: "Dates", sort: (r) => r.startDate, cell: (r) => <>{fmtDate(r.startDate)}{r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""}<span className="block text-xs text-foreground-600">{r.days.length} day{r.days.length === 1 ? "" : "s"} · asked {fmtDateTime(r.createdAt)}</span></> },
          { key: "hours", label: "Hours", num: true, width: "w-20", sort: (r) => Number(r.hours), cell: (r) => hoursLabel(r.hours) },
          { key: "note", label: "Note", cell: (r) => <>{r.note || (r.evidencePath || r.decisionNote ? "" : "–")}{r.evidencePath ? <button type="button" className={`block text-xs ${LINK}`} onClick={() => void leaveEvidenceUrl(r.evidencePath as string).then((u) => window.open(u, "_blank", "noopener")).catch(() => undefined)} data-testid={`leave-evidence-${r.id}`}><i className="ri-attachment-2" aria-hidden="true" /> Evidence</button> : null}{r.decisionNote ? <span className="block text-xs text-foreground-600">Decision: {r.decisionNote}</span> : null}</> },
          { key: "status", label: "Status", width: "w-28", cell: (r) => <LeaveStatusBadge status={r.status} /> },
          { key: "actions", label: "Actions", quiet: true, width: "w-40", cell: (r) => <span className="flex items-center justify-end gap-1">
            {r.status === "pending" ? <Button size="sm" variant="outline" icon="ri-check-line" onClick={() => ask(r, "approved")} data-testid={`leave-approve-${r.id}`}>Approve</Button> : null}
            {r.status === "pending" || r.status === "approved" ? <MoreMenu label={`Actions for ${showName(r.personName)}`} items={[
              ...(r.status === "pending" ? [{ label: "Decline", icon: "ri-close-line", onClick: () => ask(r, "rejected"), testId: `leave-reject-${r.id}` }] : []),
              { label: "Cancel the leave", icon: "ri-delete-bin-line", danger: true, onClick: () => ask(r, "cancelled"), testId: `leave-cancel-${r.id}` }]} /> : null}</span> },
        ]} /> : null}
      {dialog ? <LeaveDecision row={dialog.row} kind={dialog.kind} onClose={() => setDialog(null)} onDone={(text) => { setDialog(null); setNotice(text); void load(); }} /> : null}
    </div>
  );
}
