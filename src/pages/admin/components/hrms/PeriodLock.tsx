// HOURS-BULK-APPROVAL (owner 2026-12-25): the check shown before a pay period is locked, and the question before it is unlocked (Approve hours and HR settings › Pay
// schedule). A period is locked only after its last day and with everybody approved; it says what is missing, and the database refuses anything else.
// rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): screen layout; the rule is checked in the database.
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { ConfirmDialog, Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { AdminError, Button } from "@/pages/admin/components/ui";
import { periodTimesheets, setPeriodStatus, type PeriodTimesheets } from "@/lib/hrmsApi";
import PersonLine from "@/components/hr/PersonLine";
import { JobTypesNeeded } from "./JobType";
import { whyLook } from "@/lib/approveHours";
import { fmtDate, fmtRange } from "@/lib/hrTime";
import { showName } from "@/lib/personName";

function Check({ ok, title, children, testId }: { ok: boolean; title: string; children?: React.ReactNode; testId: string }) {
  return <li className="flex items-start gap-2.5 py-3" data-testid={testId} data-ok={ok}>
    <i className={`${ok ? "ri-checkbox-circle-line text-foreground-700" : "ri-error-warning-line text-foreground-950"} text-lg leading-5`} aria-hidden="true" />
    <div className="min-w-0 text-sm"><p className="font-medium text-foreground-950">{title}</p>{children ? <div className="mt-1 text-foreground-700">{children}</div> : null}</div></li>;
}

export function LockCheck({ periodId, onClose, onDone }: { periodId: string; onClose: () => void; onDone: (text: string) => void }) {
  const [data, setData] = useState<PeriodTimesheets | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => { let on = true; setError(""); periodTimesheets(periodId).then((d) => { if (on) setData(d); }, (e: unknown) => { if (on) setError(e instanceof Error ? e.message : "The period could not be checked."); }); return () => { on = false; }; }, [periodId, retry]);
  const lock = async () => {
    setBusy(true); setError("");
    try { await setPeriodStatus(periodId, "locked"); onDone("Period locked. The leave earned was added to the balances."); }
    catch (e) { setError(e instanceof Error ? e.message : "The period could not be locked."); setBusy(false); }
  };
  const p = data?.period, finished = !!p?.ended, waiting = (data?.employees ?? []).filter((r) => r.state !== "approved"), untyped = (data?.employees ?? []).filter((r) => !r.employmentType), clear = finished && !waiting.length;
  return <Modal open title="Check before locking" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button icon="ri-lock-line" disabled={!clear || busy} title={!data || clear ? undefined : "First put right what is listed"} onClick={() => void lock()} data-testid="lock-confirm">{busy ? "Locking…" : "Lock period"}</Button></>}>
    {error && !data ? <AdminError compact message={error} onRetry={() => setRetry((x) => x + 1)} /> : !p ? <LoadingState variant="list" rows={3} label="Checking the period" /> : <div className="fade-in" data-testid="lock-check">
      <p className="text-sm font-semibold text-foreground-950">{fmtRange(p.startDate, p.endDate)}</p>
      <ul className="mt-2 divide-y divide-background-200">
        <Check testId="lock-finished" ok={finished} title={finished ? "The period is finished" : `The period ends on ${fmtDate(p.endDate)}. It can be locked from the next day.`} />
        <Check testId="lock-approved" ok={!waiting.length} title={waiting.length ? `${waiting.length} not approved` : "Everybody is approved"}>{waiting.length ? <ul className="space-y-2">{waiting.map((r) => <li key={r.profileId}><span className="font-medium text-foreground-900">{showName(r.name)}</span>{whyLook(r).length ? `: ${whyLook(r).join(", ")}` : ""}<PersonLine text={r.email} /></li>)}</ul> : null}</Check>
      </ul>
      <JobTypesNeeded people={untyped} className="mt-3" onDone={() => setRetry((x) => x + 1)} />
      <p className="mt-3 text-sm text-foreground-700">Locking stops corrections and adds the leave earned in this period to the balances, once. It does not pay anyone.</p>
      {error ? <p role="alert" className={`mt-3 ${ALERT}`}>{error}</p> : null}
    </div>}
  </Modal>;
}

export function UnlockQuestion({ onClose, onConfirm }: { onClose: () => void; onConfirm: () => void }) {
  return <ConfirmDialog open title="Unlock this period?" tone="primary" message="Times can be corrected again. Exactly the leave that locking added is taken off the balances, and added again when you lock it." confirmLabel="Unlock" onCancel={onClose} onConfirm={onConfirm} />;
}
