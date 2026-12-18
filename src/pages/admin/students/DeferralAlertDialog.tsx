// DEFERRAL-RETURN-ALERTS (owner, 2026-12-04: "the admin should get a notification that the student's deferred period is over, so the admin can
// extend or resume the student"; "a student can join back early and request it, and the admin can resume him with a catch-up batch"):
// what happened (period over / early return asked) and the three answers: Resume (the Return wizard: return date, gap check, rejoin, catch-up
// plan), Extend (a later expected return) or, for an early return, Reject with a reason.
// rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts and requests around a pause's end; no configurable value.
import { useEffect, useState } from "react";
import { institutionToday } from "@/lib/timeZone";
import { Modal } from "@/pages/admin/components/ui";
import { extendDeferral, rejectReturnRequest, type DeferralAlert } from "@/pages/admin/lib/deferralAlerts";
import { deferralReturnOptions, returnOptionLabel, type ReturnOption } from "@/lib/qualification";
import SearchableSelect from "@/components/ui/SearchableSelect";

const fmt = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
const input = "mt-1 w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const btn = "rounded-lg border border-background-300 px-3 py-2 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";

export default function DeferralAlertDialog({ alert, onResume, onClose, onDone }: {
  alert: DeferralAlert; onResume: (returnOn: string | null) => void; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [mode, setMode] = useState<"" | "extend" | "reject">("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = institutionToday();
  const asksMore = alert.request?.kind === "extend";
  // DEFERRAL-EXTEND-UNIT-START (owner, 2026-12-04: "same logic"): the new return date is a day one of the student's units starts, after today.
  const [options, setOptions] = useState<ReturnOption[] | null>(null);
  useEffect(() => {
    if (mode !== "extend" || options) return;
    deferralReturnOptions(alert.enrolmentId, today).then(setOptions, (e: Error) => { setOptions([]); setError(e.message); });
  }, [mode, options, alert.enrolmentId, today]);
  const name = alert.student ?? "The student";
  const paused = alert.kind === "suspension" ? "Suspended" : "Deferred";
  const run = async (f: () => Promise<string>) => {
    setBusy(true); setError("");
    try { onDone(await f()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <Modal open title={`${name}: ${alert.request ? "asked to return early" : `${alert.kind} period over`}`} onClose={onClose}>
    <div className="space-y-3 text-sm" data-testid="deferral-alert">
      <p>{paused} since <b>{fmt(alert.start)}</b>{alert.expectedReturn ? <>, expected back <b>{fmt(alert.expectedReturn)}</b></> : null}.</p>
      {alert.request ? <p className="rounded-lg border border-sky-200 bg-sky-50 p-2 text-sky-900"><i className="ri-user-received-line mr-1" aria-hidden="true" />
        {alert.request.requestedVia === "student" ? "The student" : "Staff"} asked on {fmt(alert.request.requestedAt)} {asksMore ? "for more time: back on" : "to come back on"} <b>{fmt(alert.request.returnOn)}</b>{alert.request.note ? `: “${alert.request.note}”` : "."}</p>
        : <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900"><i className="ri-alarm-warning-line mr-1" aria-hidden="true" />The {alert.kind} period ended on {fmt(alert.expectedReturn)}: resume the student or extend it.</p>}
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
      {mode === "extend" ? <div className="space-y-2 rounded-lg border border-background-200 p-3">
        <label className="block font-medium">Back on (a unit's start)<SearchableSelect className={input} value={until} disabled={!options?.length} onChange={(e) => setUntil(e.target.value)} data-testid="deferral-extend-until">
          <option value="">{options === null ? "Loading…" : options.length ? "Choose the unit to come back to" : "No unit starts after today"}</option>
          {(options ?? []).map((o) => <option key={o.date} value={o.date}>{returnOptionLabel(o)}</option>)}</SearchableSelect></label>
        <p className="text-xs text-foreground-600">A student comes back at the start of a unit, not in the middle of one (same rule as a deferral request).</p>
        <label className="block font-medium">Note (optional)<input className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. medical certificate received" /></label>
        {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value. */}
        {alert.status === "deferred" ? <p className="text-xs text-foreground-600">For a CoE student, report the new dates in PRISMS as well.</p> : null}
        <div className="flex gap-2"><button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !until || until <= today}
          /* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value. */
          onClick={() => void run(async () => { await extendDeferral(alert.enrolmentId, until, note); return `${name}: ${alert.kind} extended to ${fmt(until)}.`; })}>{busy ? "Saving…" : "Extend"}</button>
          <button type="button" className={btn} onClick={() => setMode("")}>Back</button></div>
      </div> : mode === "reject" && alert.request ? <div className="space-y-2 rounded-lg border border-background-200 p-3">
        <label className="block font-medium">{asksMore ? "Why is the extension rejected?" : "Why is the early return rejected?"}<textarea className={input} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="flex gap-2"><button type="button" className={`${btn} border-red-300 text-red-700 hover:bg-red-50`} disabled={busy || !note.trim()}
          onClick={() => void run(async () => { await rejectReturnRequest(alert.request!.id, note); return `${name}: ${asksMore ? "extension" : "early return"} rejected.`; })}>{busy ? "Saving…" : "Reject request"}</button>
          <button type="button" className={btn} onClick={() => setMode("")}>Back</button></div>
      </div> : <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="deferral-alert-resume" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} onClick={() => onResume(alert.request && !asksMore ? alert.request.returnOn : null)}>
          <i className="ri-play-line mr-1" aria-hidden="true" />Resume student (with catch-up)</button>
        <button type="button" data-testid="deferral-alert-extend" className={btn} onClick={() => { setNote(""); setUntil(asksMore ? alert.request!.returnOn : ""); setMode("extend"); }}><i className="ri-calendar-event-line mr-1" aria-hidden="true" />{asksMore ? `Extend to ${fmt(alert.request!.returnOn)}` : `Extend ${alert.kind}`}</button>
        {alert.request ? <button type="button" data-testid="deferral-alert-reject" className={`${btn} text-red-700`} onClick={() => { setNote(""); setMode("reject"); }}>{asksMore ? "Reject extension" : "Reject early return"}</button> : null}
      </div>}
    </div>
  </Modal>;
}
