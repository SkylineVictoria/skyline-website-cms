// PAYROLL-ONE-PLACE (owner 2026-12-29): step 3 of the Payroll page. The draft pay run is made in Xero with one click, then hours, pay before tax, tax, super and net pay of each person are read
// from Xero for this screen only: they are never stored, and Skyline never posts a pay run.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; the pay run, the warnings and what changed come from the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useRef, useState } from "react";
import HrTable from "@/components/hr/HrTable";
import { ALERT, NOTICE } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { Button } from "@/pages/admin/components/ui";
import { xeroCall, type PayRunAnswer, type PayRunPerson, type PayslipHours, type XeroHours } from "@/lib/hrmsApi";
import { fmtRange, hoursLabel, money } from "@/lib/hrTime";
import { showName } from "@/lib/personName";

const names = (list: { name: string }[]) => list.map((p) => showName(p.name)).join(", ");
/** While a draft waits, Xero is looked at again when somebody comes back to this page, at most once a minute. */
const AGAIN_MS = 60_000;

/** What the last step of the page may say: "empty" = nobody or no pay is in the pay run, "ready" = everybody is in it, with pay, and nothing needs a second look. */
export type PayRunState = "" | "reading" | "empty" | "ready";

export default function PayRunCheck({ hours: h, onHours, onSetup, onState }: { hours: XeroHours; onHours: (hours: XeroHours) => void; onSetup: () => void; onState: (state: PayRunState) => void }) {
  const [a, setA] = useState<PayRunAnswer | null>(null), [slips, setSlips] = useState<Record<string, PayslipHours>>({}), [busy, setBusy] = useState<"" | "read" | "prepare">("read");
  const [error, setError] = useState(""), [reconnect, setReconnect] = useState(false), [later, setLater] = useState("");
  const periodId = h.period.id, turn = useRef(0), at = useRef(0), told = useRef(onHours); told.current = onHours;

  const read = useCallback(async (prepare = false) => {
    const mine = ++turn.current; setBusy(prepare ? "prepare" : "read"); setError(""); setLater("");
    try {
      const r = await xeroCall<PayRunAnswer>({ action: "payrun", periodId, ...(prepare ? { prepare: true } : {}) }); if (mine !== turn.current) return;
      at.current = Date.now(); setReconnect(false); setA(r); setSlips({}); told.current(r.hours); setBusy("");
      // the hours are on each payslip: twenty at a time, and Xero's pause is kept
      const left = (r.people ?? []).map((p) => p.payslipId).filter(Boolean);
      for (let tries = 0; left.length && tries < 30; tries++) {
        const x = await xeroCall<{ slips: PayslipHours[]; waitSeconds?: number }>({ action: "payslips", periodId, payslipIds: left.slice(0, 20) }); if (mine !== turn.current) return;
        setSlips((s) => ({ ...s, ...Object.fromEntries(x.slips.map((q) => [q.payslipId, q])) })); for (const q of x.slips) left.splice(left.indexOf(q.payslipId), 1);
        if (x.waitSeconds) { setLater(`Xero asks us to wait ${x.waitSeconds} seconds. The other hours follow.`); await new Promise((f) => window.setTimeout(f, Math.min(90, x.waitSeconds!) * 1000)); if (mine !== turn.current) return; setLater(""); }
        else if (!x.slips.length) break;
      }
    } catch (e) {
      if (mine !== turn.current) return;
      if ((e as { code?: string }).code === "reconnect") setReconnect(true); else setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally { if (mine === turn.current) setBusy(""); }
  }, [periodId]);
  useEffect(() => { const t = turn; setA(null); void read(); return () => { t.current++; }; }, [read]);
  const draft = a?.run?.status === "DRAFT" || h.payRun?.status === "draft";
  useEffect(() => {
    if (!draft) return;
    const back = () => { if (document.visibilityState === "visible" && Date.now() - at.current > AGAIN_MS) { at.current = Date.now(); void read(); } };
    window.addEventListener("focus", back); document.addEventListener("visibilitychange", back);
    return () => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [draft, read]);

  const paid = a?.people ?? [], empty = !!a?.run && (!paid.length || a.run.totals.gross <= 0);
  // rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): an empty pay run is never called ready; the rule is in fixedRules.ts; no configurable value.
  const state: PayRunState = !a ? (busy ? "reading" : "") : empty ? "empty" : a.run?.status === "DRAFT" && !a.missing?.length && !(h.payRun?.changed ?? []).length && paid.every((p) => slips[p.payslipId] && !slips[p.payslipId].differs && !p.warnings.length) ? "ready" : "";
  useEffect(() => { onState(state); }, [state, onState]); useEffect(() => () => onState(""), [onState]);

  if (reconnect) return <div className={`${NOTICE} flex flex-wrap items-center justify-between gap-3`} data-testid="payrun-reconnect"><p className="min-w-0 flex-1 basis-64"><b>Reconnect Xero once to use this.</b> Everything else keeps working. Until then, make and check the pay run in Xero: Payroll › Pay employees.</p>
    <Button size="sm" variant="outline" onClick={onSetup}>Open Payroll setup</Button></div>;
  const run = a?.run, changed = h.payRun?.status === "draft" ? h.payRun.changed : [], hoursOf = (p: PayRunPerson) => slips[p.payslipId];
  const salaried = new Set(h.staff.filter((s) => s.payBasis === "salary").map((s) => s.profileId));
  /** Salaried people have no timesheet: only their leave is counted in hours. */
  const hoursText = (p: PayRunPerson) => { const s = hoursOf(p); return !s ? "…" : p.profileId && salaried.has(p.profileId) ? (Number(s.hours) ? `Salary, ${hoursLabel(s.hours)} leave` : "Salary") : hoursLabel(s.hours); };
  const warningsOf = (p: PayRunPerson) => { const s = hoursOf(p); return [...(s?.differs ? [`Hours differ: Skyline has ${hoursLabel(s.skyline ?? 0)}`] : []), ...p.warnings]; };
  const people = [...(a?.people ?? [])].sort((x, y) => (warningsOf(y).length ? 1 : 0) - (warningsOf(x).length ? 1 : 0) || showName(x.name).localeCompare(showName(y.name)));
  const flagged = people.filter((p) => warningsOf(p).length).length, all = people.every((p) => hoursOf(p)), total = people.reduce((n, p) => n + Number(hoursOf(p)?.hours ?? 0), 0);
  return <div className="space-y-3" data-testid="payrun">
    {error ? <div role="alert" className={`${ALERT} flex flex-wrap items-center justify-between gap-3`} data-testid="payrun-error"><p className="min-w-0 flex-1 basis-64 break-words">{error}</p>{a ? null : <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void read()}>Try again</Button>}</div> : null}
    {!a ? busy === "read" ? <LoadingState variant="list" rows={2} label="Looking for the pay run in Xero" /> : null
      : !run ? <div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 flex-1 basis-64 text-sm text-foreground-700">Makes a draft pay run in Xero for this period. Nobody is paid by it, and it can be deleted there.</p>
        <Button disabled={!!busy} onClick={() => void read(true)} data-testid="payrun-prepare">{busy === "prepare" ? "Preparing…" : "Prepare the pay run"}</Button></div>
      : <>
        {empty ? <div role="alert" className={ALERT} data-testid="payrun-empty"><p><b>{paid.length ? "This pay run is $0.00." : "This pay run is empty."}</b> {run.status === "POSTED" ? "It is posted in Xero, but it pays nobody. Ask payroll to pay these people in Xero." : "Nobody would be paid. Do not post it. Delete the draft in Xero, come back here and prepare it again. If it is empty again, look at the payroll calendar and the pay template of each person in Xero."}</p>
          {a.missing?.length ? <p className="mt-1">Missing: {names(a.missing)}.</p> : null}</div> : null}
        {changed.length ? <p className={NOTICE} data-testid="payrun-changed"><b>Changed after the draft was made:</b> {changed.map((c) => `${showName(c.name)} (${c.what})`).join(", ")}. Delete the draft pay run in Xero, come back here and prepare it again.</p> : null}
        {a.missing?.length && !empty ? <p className={NOTICE} data-testid="payrun-missing"><b>Not in the pay run:</b> {names(a.missing)}. Open the draft in Xero and tick Included beside the name. Is the name not there? Look at their payroll calendar, then delete the draft and prepare it again.</p> : null}
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5" data-testid="payrun-totals">{([["Hours", all ? hoursLabel(total) : "Reading…"], ["Pay before tax", money(run.totals.gross)], ["Tax", money(run.totals.tax)], ["Super", money(run.totals.super)], ["Net pay", money(run.totals.net)]] as const).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-foreground-600">{k}</dt><dd className="break-words font-semibold tabular-nums text-foreground-950">{v}</dd></div>)}</dl>
        {empty && !paid.length ? null : <p className="text-sm text-foreground-700" role="status" data-testid="payrun-look">{later || (!all && !error ? "Reading the hours of each payslip…" : flagged ? `${flagged} ${flagged === 1 ? "person needs" : "people need"} a second look.` : "Nothing stands out.")}{a.comparedWith ? ` Compared with the pay run of ${fmtRange(a.comparedWith.from, a.comparedWith.to)}.` : ""}</p>}
        <HrTable rows={people} rowKey={(p) => p.payslipId || p.xeroEmployeeId} rowTestId={(p) => `payrun-row-${p.profileId ?? p.xeroEmployeeId}`} minWidth={50} empty="Nobody is in this pay run" columns={[
          { key: "name", label: "Person", width: "w-[34%]", sort: (p) => showName(p.name), cell: (p) => <><span className="font-semibold">{showName(p.name)}</span>{warningsOf(p).map((w) => <span key={w} className="mt-0.5 flex gap-1 text-xs text-foreground-900"><i className="ri-error-warning-line" aria-hidden="true" /><span className="min-w-0 break-words">{w}</span></span>)}</> },
          { key: "hours", label: "Hours", num: true, sort: (p) => Number(hoursOf(p)?.hours ?? 0), cell: hoursText },
          { key: "gross", label: "Pay before tax", num: true, sort: (p) => p.gross, cell: (p) => money(p.gross) }, { key: "tax", label: "Tax", num: true, sort: (p) => p.tax, cell: (p) => money(p.tax) },
          { key: "super", label: "Super", num: true, sort: (p) => p.super, cell: (p) => money(p.super) }, { key: "net", label: "Net pay", num: true, sort: (p) => p.net, cell: (p) => money(p.net) }]} />
        {run.status === "DRAFT" ? <p className="text-xs text-foreground-600" data-testid="payrun-lock">Read from Xero for this screen only, not kept in Skyline. Xero locks the bank, tax and pay details of people in a draft pay run. To change them: delete the draft in Xero, save the change, prepare the pay run again.</p> : null}
      </>}
  </div>;
}
