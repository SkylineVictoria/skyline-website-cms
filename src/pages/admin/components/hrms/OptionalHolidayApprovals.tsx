import { useDataChanged } from "@/lib/liveData";
import { Modal } from "@/components/hr/HrDrawer";
import PersonLine from "@/components/hr/PersonLine";
import { Toolbar, Badge, ALERT, Saved } from "@/components/hr/HrUi";
import HrTable from "@/components/hr/HrTable";
import LoadingState from "@/components/ui/LoadingState";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import { showName } from "@/lib/personName";
import { useCallback, useEffect, useState } from "react";
import { Button, Field, Select, TextArea } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { cancelOptionalHoliday, decideOptionalHoliday, listOptionalHolidayRequests, type OptionalRequest, type OptionalStatus } from "@/lib/hrmsApi";
import { LEAVE_STATUS_LABEL, fmtDate, fmtDateTime, hoursLabel } from "@/lib/hrTime";

const TONE: Record<OptionalStatus, "warn" | "success" | "primary" | "muted"> = { pending: "warn", approved: "success", rejected: "primary", cancelled: "muted" };

/** Optional holiday picks of the team (manager) or the company (HR): approve, reject or cancel, like leave. */
export default function OptionalHolidayApprovals({ refreshKey = 0, onChanged }: { refreshKey?: number; onChanged?: () => void }) {
  const [status, setStatus] = useState<OptionalStatus | "">("pending");
  const [rows, setRows] = useState<OptionalRequest[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<{ row: OptionalRequest; kind: "approved" | "rejected" | "cancelled" } | null>(null);
  const [note, setNote] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setError(""); setRows((await listOptionalHolidayRequests({ status: status || null })).requests); }
    catch (e) { setError(e instanceof Error ? e.message : "The optional holiday requests could not be loaded."); }
  }, [status]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const act = async () => {
    if (!dialog) return;
    setBusy(true); setDialogError("");
    try {
      if (dialog.kind === "cancelled") await cancelOptionalHoliday(dialog.row.id, note); else await decideOptionalHoliday(dialog.row.id, dialog.kind, note);
      setNotice(`${showName(dialog.row.personName)}: ${dialog.row.name} (${fmtDate(dialog.row.date)}) ${LEAVE_STATUS_LABEL[dialog.kind].toLowerCase()}.`);
      setDialog(null); setNote("");
      await load(); onChanged?.();
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The decision could not be saved."); }
    finally { setBusy(false); }
  };

  const ask = (row: OptionalRequest, kind: "approved" | "rejected" | "cancelled") => { setDialog({ row, kind }); setNote(""); setDialogError(""); };
  return (
    <div data-testid="optional-approvals">
      <Toolbar>
        <div className="w-full sm:w-44"><Select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value as OptionalStatus | "")} data-testid="optional-filter-status">
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="cancelled">Cancelled</option><option value="">All</option>
        </Select></div>
      </Toolbar>
      {error ? <p role="alert" className={`mb-3 ${ALERT}`}>{error}</p> : null}
      <Saved text={notice} onDone={() => setNotice("")} testId="optional-notice" />
      {!rows && !error ? <LoadingState variant="table" columns={5} label="Loading the requests" /> : null}
      {rows && !rows.length ? <div data-testid="optional-empty"><HrTable<OptionalRequest> rows={[]} columns={[]} rowKey={(r) => r.id} emptyIcon="ri-calendar-check-line" empty={`No ${status ? `${LEAVE_STATUS_LABEL[status].toLowerCase()} ` : ""}optional holiday requests`} /></div> : null}
      {rows?.length ? <HrTable rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `optional-row-${r.id}`}
        columns={[
          { key: "person", label: "Employee", width: "w-[18%]", sort: (r) => showName(r.personName), cell: (r) => <><span className="font-semibold text-foreground-950">{showName(r.personName)}</span><PersonLine profileId={r.profileId} /></> },
          { key: "holiday", label: "Optional holiday", sort: (r) => r.name, cell: (r) => <>{r.name}<span className="block text-xs text-foreground-600">{r.isPaid ? "Paid" : "Unpaid"} · picked {fmtDateTime(r.createdAt)}</span></> },
          { key: "day", label: "Day", width: "w-32", sort: (r) => r.date, cell: (r) => fmtDate(r.date) },
          { key: "hours", label: "Hours", num: true, width: "w-20", sort: (r) => Number(r.hours), cell: (r) => hoursLabel(r.hours) },
          { key: "note", label: "Note", cell: (r) => <>{r.note || (r.decisionNote ? "" : "–")}{r.decisionNote ? <span className="block text-xs text-foreground-600">Decision: {r.decisionNote}</span> : null}</> },
          { key: "status", label: "Status", width: "w-28", cell: (r) => <Badge tone={TONE[r.status]}>{LEAVE_STATUS_LABEL[r.status]}</Badge> },
          { key: "actions", label: "Actions", quiet: true, width: "w-40", cell: (r) => <span className="flex items-center justify-end gap-1">
            {r.status === "pending" ? <Button size="sm" variant="outline" icon="ri-check-line" onClick={() => ask(r, "approved")} data-testid={`optional-approve-${r.id}`}>Approve</Button> : null}
            {r.status === "pending" || r.status === "approved" ? <MoreMenu label={`Actions for ${showName(r.personName)}`} items={[
              ...(r.status === "pending" ? [{ label: "Reject", icon: "ri-close-line", onClick: () => ask(r, "rejected"), testId: `optional-reject-${r.id}` }] : []),
              { label: "Cancel the day", icon: "ri-delete-bin-line", danger: true, onClick: () => ask(r, "cancelled"), testId: `optional-cancel-${r.id}` }]} /> : null}</span> },
        ]} /> : null}
      <Modal open={dialog !== null} title={dialog?.kind === "approved" ? "Approve the optional holiday" : dialog?.kind === "rejected" ? "Reject the optional holiday" : "Cancel the optional holiday"} onClose={() => setDialog(null)}
        footer={<><Button variant="outline" onClick={() => setDialog(null)}>Close</Button><NeedsButton missing={dialog?.kind === "rejected" ? [reasonMissing(note)] : []} disabled={busy} onClick={() => void act()} data-testid="optional-decision-confirm">{dialog?.kind === "approved" ? "Approve" : dialog?.kind === "rejected" ? "Reject" : "Cancel the day"}</NeedsButton></>}>
        {dialog ? (
          <div className="space-y-3" data-testid="optional-decision-dialog">
            <p className="text-sm text-foreground-800">{showName(dialog.row.personName)}: {dialog.row.name}, {fmtDate(dialog.row.date)}, {hoursLabel(dialog.row.hours)} {dialog.row.isPaid ? "paid" : "unpaid"}.</p>
            {dialog.kind === "rejected" ? <ReasonBox value={note} onChange={setNote} hint="They see this" testId="optional-decision-note" /> : <Field label="Note (optional)"><TextArea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="optional-decision-note" /></Field>}
            {dialogError ? <p role="alert" className={ALERT} data-testid="optional-decision-error">{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
