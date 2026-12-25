// HR-PORTAL-TIDY (owner 2026-12-25): the check shown before a pay period is locked, and the question before it is unlocked (Approve hours and HR settings › Pay schedule).
// It only says what is not ready; the database decides what locking does.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; no configurable value.
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { ConfirmDialog, Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { AdminError, Button } from "@/pages/admin/components/ui";
import { periodTimesheets, setPeriodStatus, type PeriodTimesheets } from "@/lib/hrmsApi";
import { hoursWarnings } from "@/lib/approveHours";
import { fmtDate, fmtRange, isoToday } from "@/lib/hrTime";
import { showName } from "@/lib/personName";

function Check({ ok, title, children, testId }: { ok: boolean; title: string; children?: React.ReactNode; testId: string }) {
  return <li className="flex items-start gap-2.5 py-3" data-testid={testId} data-ok={ok}>
    <i className={`${ok ? "ri-checkbox-circle-line text-foreground-700" : "ri-error-warning-line text-primary-700"} text-lg leading-5`} aria-hidden="true" />
    <div className="min-w-0 text-sm"><p className="font-medium text-foreground-950">{title}</p>{children ? <div className="mt-1 text-foreground-700">{children}</div> : null}</div></li>;
}

export function LockCheck({ periodId, onClose, onDone }: { periodId: string; onClose: () => void; onDone: (text: string) => void }) {
  const [data, setData] = useState<PeriodTimesheets | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => { let on = true; setError(""); periodTimesheets(periodId).then((d) => { if (on) setData(d); }, (e: unknown) => { if (on) setError(e instanceof Error ? e.message : "The period could not be checked."); }); return () => { on = false; }; }, [periodId, retry]);
  const lock = async () => {
    setBusy(true); setError("");
    try { await setPeriodStatus(periodId, "locked"); onDone("Period locked. Leave was added for the approved timesheets."); }
    catch (e) { setError(e instanceof Error ? e.message : "The period could not be locked."); setBusy(false); }
  };
  const p = data?.period, finished = !!p && p.endDate < isoToday(), waiting = (data?.employees ?? []).filter((r) => r.approval?.status !== "approved");
  const warned = (data?.employees ?? []).map((r) => ({ r, list: hoursWarnings(r) })).filter((x) => x.list.length), clear = finished && !waiting.length && !warned.length;
  return <Modal open title="Check before locking" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button icon="ri-lock-line" disabled={!data || busy} onClick={() => void lock()} data-testid="lock-confirm">{busy ? "Locking…" : clear ? "Lock period" : "Lock anyway"}</Button></>}>
    {error && !data ? <AdminError compact message={error} onRetry={() => setRetry((x) => x + 1)} /> : !p ? <LoadingState variant="list" rows={3} label="Checking the period" /> : <div className="fade-in" data-testid="lock-check">
      <p className="text-sm font-semibold text-foreground-950">{fmtRange(p.startDate, p.endDate)}</p>
      <ul className="mt-2 divide-y divide-background-200">
        <Check testId="lock-finished" ok={finished} title={finished ? "The period is finished" : `The period is not finished: it ends ${fmtDate(p.endDate)}`} />
        <Check testId="lock-approved" ok={!waiting.length} title={waiting.length ? `${waiting.length} not approved` : "Everybody is approved"}>{waiting.length ? <>{waiting.map((r) => showName(r.name)).join(", ")}. No leave is added for them until they are approved.</> : null}</Check>
        <Check testId="lock-warnings" ok={!warned.length} title={warned.length ? `${warned.length} with a warning` : "No warnings"}>{warned.length ? <ul className="space-y-0.5">{warned.map(({ r, list }) => <li key={r.profileId}>{showName(r.name)}: {list.map((w) => w.text).join(", ")}</li>)}</ul> : null}</Check>
      </ul>
      <p className="mt-3 rounded-md bg-background-100 px-3 py-2 text-sm text-foreground-800">Locking stops corrections and adds the leave earned in this period to the balances of approved staff. It does not pay anyone.</p>
      {error ? <p role="alert" className={`mt-3 ${ALERT}`}>{error}</p> : null}
    </div>}
  </Modal>;
}

export function UnlockQuestion({ onClose, onConfirm }: { onClose: () => void; onConfirm: () => void }) {
  return <ConfirmDialog open title="Unlock this period?" tone="primary" message="Times can be corrected again. The leave added when it was locked is taken off the balances, and added again when you lock it." confirmLabel="Unlock" onCancel={onClose} onConfirm={onConfirm} />;
}
