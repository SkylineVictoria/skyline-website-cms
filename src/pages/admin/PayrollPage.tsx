// PAYROLL-ONE-PLACE (owner 2026-12-29): HR › Payroll. Pick a pay period, then four steps on one page: check the hours, approve and send them, check the pay, finish in Xero.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; what is ready, what waits and what is sent is decided on the server (fixedRules.ts); no configurable value.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import HrTable from "@/components/hr/HrTable";
import { ALERT, Badge, Fold, LINK, Message, PageHeader, Saved } from "@/components/hr/HrUi";
import { Steps } from "@/pages/admin/components/cohorts-simple/batchKit";
import LoadingState from "@/components/ui/LoadingState";
import PersonLine from "@/components/hr/PersonLine";
import { AdminError, Button, Card, EmptyState, Select } from "@/pages/admin/components/ui";
import { JobTypesNeeded } from "@/pages/admin/components/hrms/JobType";
import { PayrollDrawer } from "@/pages/admin/components/hrms/PayrollCard";
import PayRunCheck, { type PayRunState } from "@/pages/admin/components/hrms/PayRunCheck";
import PayrollSend from "@/pages/admin/components/hrms/PayrollSend";
import PayrollSetup from "@/pages/admin/components/hrms/PayrollSetup";
import PersonPay from "@/pages/admin/components/hrms/PersonPay";
import { PersonHoursById } from "@/pages/admin/components/hrms/PersonHours";
import { HOURS_ORDER, HOURS_STATE, needsReconnect, xeroConnected, xeroSignedInSince } from "@/pages/admin/components/hrms/xeroText";
import { staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { scheduleLabel } from "@/lib/approveHours";
import { myTeam, xeroCall, xeroChangeSeen, xeroHours, xeroLinkState, type MyTeam, type XeroHours, type XeroHoursPerson, type XeroLinkState } from "@/lib/hrmsApi";
import { fmtDate, fmtDateTime, fmtRange, hoursLabel, isoToday } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { shortDay } from "@/lib/leaving";
import { sameNames, showName } from "@/lib/personName";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const PERIOD_CHIP = { open: "Open", locked: "Locked", exported: "Finished" };
const OPEN_XERO = "inline-flex items-center justify-center rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-600";
const hoursOr = (n: number) => (Number(n) ? hoursLabel(n) : "–");

const STEP_NAMES = ["Check hours", "Approve and send", "Check the pay", "Finish in Xero"];
/** One step of the page (HR-SCREENS-COMPACT). The current one is open; a finished one is one line with a tick that can be opened; the next one is a grey line that says why it waits. */
function Step({ title, mode, line, why, action, children, testId, shown = false, onToggle }: { title: string; mode: "done" | "now" | "next"; /** What was done, in a few words. */ line?: ReactNode; /** Why it cannot be done yet. */ why?: string; action?: ReactNode; children?: ReactNode; testId: string; shown?: boolean; onToggle?: () => void }) {
  const open = mode === "now" || shown;
  return <Card className={`mb-3 ${mode === "now" ? "p-4 sm:p-5" : "px-4 py-2.5"} ${mode === "next" ? "bg-background-100" : ""}`}><section data-testid={testId} data-open={mode !== "next"} data-mode={mode} aria-labelledby={`${testId}-title`}>
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2"><div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-x-2 gap-y-0.5">
      {mode === "done" ? <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-xs text-white"><i className="ri-check-line" aria-hidden="true" /><span className="sr-only">Done</span></span> : null}
      <h2 id={`${testId}-title`} className={mode === "now" ? "font-heading text-base font-semibold text-foreground-950" : `text-sm font-semibold ${mode === "next" ? "text-foreground-600" : "text-foreground-950"}`}>{title}</h2>
      {mode === "next" && why ? <span className="min-w-0 break-words text-sm text-foreground-700" data-testid={`${testId}-why`}>{why}</span> : line ? <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-foreground-700" data-testid={`${testId}-line`}>{line}</span> : null}</div>
      <div className="flex flex-wrap items-center gap-2">{action}{mode === "done" && onToggle ? <button type="button" className={`${LINK} text-sm`} aria-expanded={shown} aria-label={`${shown ? "Hide" : "Show"} ${title.toLowerCase()}`} onClick={onToggle} data-testid={`${testId}-toggle`}>{shown ? "Hide" : "Show"}</button> : null}</div></div>
    {children ? <div className={open ? "mt-3 space-y-3" : "hidden"}>{children}</div> : null}
  </section></Card>;
}

export default function PayrollPage() {
  const [params, setParams] = useSearchParams(), today = isoToday();
  const put = useCallback((changes: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true }), [setParams]);
  const [team, setTeam] = useState<MyTeam | null>(null), [s, setS] = useState<XeroLinkState | null>(null), [h, setH] = useState<XeroHours | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [xeroError, setXeroError] = useState(""), [reading, setReading] = useState(false), [pay, setPay] = useState<PayRunState>("");
  const [setup, setSetup] = useState(false), [payroll, setPayroll] = useState(""), [sending, setSending] = useState<string[] | null>(null);
  /** Finished steps that are opened again, and that the pay was looked at (step 3), for this period. */
  const [shown, setShown] = useState<string[]>([]), [looked, setLooked] = useState(false), toggle = (k: string) => setShown((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  const periods = useMemo(() => (team?.schedules ?? []).flatMap((x) => x.periods.map((p) => ({ ...p, name: `${fmtRange(p.startDate, p.endDate)}${team!.schedules.length > 1 ? ` · ${scheduleLabel(x)}` : ""}` }))).sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : a.name.localeCompare(b.name))), [team]);
  const asked = params.get("period"), periodId = useMemo(() => {
    if (asked && periods.some((p) => p.id === asked)) return asked;
    // the oldest of the last weeks that is not finished, else the newest that has ended
    const ended = periods.filter((p) => p.endDate < today), from = new Date(Date.parse(`${today}T00:00:00Z`) - 31 * 864e5).toISOString().slice(0, 10);
    return ([...ended].reverse().find((p) => p.status !== "exported" && p.endDate >= from) ?? ended[0] ?? periods[0])?.id ?? "";
  }, [asked, periods, today]);
  const now = useRef(periodId); now.current = periodId;

  const load = useCallback(async () => {
    try {
      const [t, link, hours] = await Promise.all([myTeam(), xeroLinkState(), periodId ? xeroHours(periodId) : null]);
      setTeam(t); setS(link); if (now.current === periodId) { setH(hours); setError(""); }
    } catch (e) { if (now.current === periodId) setError(messageOf(e)); }
  }, [periodId]);
  useEffect(() => { setH(null); setXeroError(""); setSending(null); setShown([]); setLooked(false); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  // Xero is read when the page or a period opens, at most every five minutes; a sign-in newer than the last reading is read at once.
  const connected = !!s && xeroConnected(s), signedIn = s ? xeroSignedInSince(s) : "", ready = !!s, did = useRef("");
  useEffect(() => {
    if (!ready || !connected || !periodId) return;
    const key = `${periodId}|${signedIn}`; if (did.current === key) return; did.current = key;
    void (async () => {
      setReading(true); setXeroError("");
      try { await xeroCall(signedIn ? { action: "sync" } : { action: "sync", quiet: true }); await xeroCall({ action: "preview", periodId, quiet: true }); }
      catch (e) { if (now.current === periodId) setXeroError(messageOf(e)); }
      finally { if (now.current === periodId) setReading(false); await load(); }
    })();
  }, [ready, connected, periodId, signedIn, load]);

  if (error && !team) return <AdminError message={error} onRetry={() => void load()} />;
  // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
  if (!team || !s) return <LoadingState variant="steps" rows={6} columns={6} label="Loading payroll" />;
  const setupButton = <Button variant="outline" size="sm" icon="ri-settings-3-line" onClick={() => setSetup(true)} data-testid="payroll-setup-open">Payroll setup</Button>, header = <PageHeader title="Payroll" actions={setupButton} />;
  const setupDrawer = setup ? <PayrollSetup periodId={periodId} xeroError={xeroError} onClose={() => { setSetup(false); void load(); }} /> : null;
  if (!periods.length) return <div>{header}<EmptyState icon="ri-calendar-line" title="No pay schedule yet" description="Add one in HR settings, then the pay periods show here." />{setupDrawer}</div>;

  const staff = h?.staff ?? [], rows = [...staff].sort((a, b) => HOURS_ORDER[a.state] - HOURS_ORDER[b.state] || showName(a.name).localeCompare(showName(b.name)));
  const of = (...states: XeroHoursPerson["state"][]) => staff.filter((p) => states.includes(p.state));
  const going = of("ready", "failed"), failed = of("failed"), waiting = of("waiting"), done = of("done"), problems = of("look", "blocked", "check"), sendingNow = of("sending");
  const posted = h?.payRun?.status === "posted" ? h.payRun : null, csv = h?.period.status === "exported" && !posted && !of("done").length, finished = h?.period.status === "exported" || !!posted, all = !!h && !h.left && done.length > 0;
  const stop = !h ? "" : finished ? "" : h.block.length ? h.block.join(" ") : h.wait ?? (going.length ? "" : all ? "" : waiting.length ? "Your own hours wait for another Admin. They open this page and send them." : sendingNow.length ? "Being sent. The result shows here in two minutes." : problems.length ? "Nobody is ready yet. Put right what is listed in step 1." : "There is nothing to send for this period.");
  const checking = !csv && (finished || all), made = h?.payRun?.status === "draft" || !!posted, postedOn = posted?.postedAt ? fmtDateTime(posted.postedAt).replace(/,? \d{1,2}:\d{2}.*$/, "") : "";
  // which step is the current one: hours first, then sending, then the pay, then Xero
  const partly = done.length > 0 || waiting.length > 0 || failed.length > 0 || sendingNow.length > 0, at = posted ? 3 : csv ? 2 : checking ? (looked ? 3 : 2) : !stop || (partly && !h?.wait) ? 1 : 0, mode = (n: number) => (posted ? "done" as const : at === n ? "now" as const : at > n ? "done" as const : "next" as const);
  const counted = staff.filter((p) => !["none", "outside"].includes(p.state)), total = counted.reduce((sum, p) => sum + [p.ordinary, p.overtime, p.leaveHours, p.unpaidLeaveHours, p.holiday].reduce((a, v) => a + (Number(v) || 0), 0), 0), hours = `${Number(total.toFixed(2))} hours`, people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const attention = rows.filter((p) => ["failed", "waiting", "sending", "look", "blocked", "check"].includes(p.state)), hoursShown = at === 0 || shown.includes("hours");
  const open = params.get("open"), one = staff.find((p) => p.profileId === open);
  const chips = (["look", "blocked", "check", "failed", "waiting", "sending", "ready", "running", "done"] as const).map((k) => ({ k, count: of(k).length })).filter((x) => x.count);

  const know = h ? [h.remove, h.leavers, h.noSchedule].filter((l) => l.length).length : 0;
  /** People as a short list; two with the same name also show their email. */
  const who = (people: { profileId: string; name: string }[], opens = false) => { const twins = sameNames(people); return <ul className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">{people.map((q) => <li key={q.profileId} className="min-w-0 break-words">{opens ? <button type="button" className={LINK} onClick={() => setPayroll(q.profileId)}>{showName(q.name)}</button> : showName(q.name)}{twins.has(q.profileId) ? <PersonLine profileId={q.profileId} /> : null}</li>)}</ul>; };

  const table = (list: XeroHoursPerson[]) => <HrTable rows={list} rowKey={(p) => p.profileId} rowTestId={(p) => `pay-row-${p.profileId}`} onOpen={(p) => put({ open: p.profileId })} minWidth={58} empty="Nobody is on this pay schedule" emptyText="The schedule is chosen in the Payroll form of each employee." columns={[
          { key: "name", label: "Person", width: "w-[22%]", sort: (p) => showName(p.name), cell: (p) => <><button type="button" className={LINK} onClick={() => put({ open: p.profileId })} data-testid={`pay-open-${p.profileId}`}>{showName(p.name)}</button><span className="block truncate text-xs text-foreground-600" title={p.email ?? undefined}>{p.email}</span></> },
          { key: "ordinary", label: "Ordinary", num: true, width: "w-[10%]", sort: (p) => Number(p.ordinary), blank: (p) => !Number(p.ordinary), cell: (p) => hoursOr(p.ordinary) }, { key: "overtime", label: "Overtime", num: true, width: "w-[10%]", sort: (p) => Number(p.overtime), blank: (p) => !Number(p.overtime), cell: (p) => hoursOr(p.overtime) },
          { key: "leave", label: "Leave", num: true, width: "w-[10%]", sort: (p) => Number(p.leaveHours) + Number(p.unpaidLeaveHours), blank: (p) => !(Number(p.leaveHours) + Number(p.unpaidLeaveHours)), cell: (p) => <>{hoursOr(Number(p.leaveHours) + Number(p.unpaidLeaveHours))}{Number(p.unpaidLeaveHours) ? <span className="block text-xs text-foreground-600">{Number(p.leaveHours) ? `${hoursLabel(p.unpaidLeaveHours)} unpaid` : "unpaid"}</span> : null}</> },
          { key: "holiday", label: "Public holiday", num: true, width: "w-[12%]", sort: (p) => Number(p.holiday), blank: (p) => !Number(p.holiday), cell: (p) => hoursOr(p.holiday) },
          { key: "state", label: "Status", sort: (p) => HOURS_ORDER[p.state], testId: (p) => `pay-state-${p.profileId}`, cell: (p) => <><Badge tone={HOURS_STATE[p.state].tone}>{HOURS_STATE[p.state].label}</Badge>{p.reason ? <span className="mt-0.5 block break-words text-xs text-foreground-600">{p.reason}</span> : null}
            {p.lastDay ? <span className="mt-0.5 block break-words text-xs font-medium text-foreground-950" data-testid={`pay-last-day-${p.profileId}`}>Last day {shortDay(p.lastDay)}. Final pay is done in Xero.</span> : null}
            {p.warnings.filter((w) => w.field === "tfn").map((w) => <span key={w.field} className="mt-0.5 block break-words text-xs text-foreground-600" data-testid={`pay-warning-${p.profileId}`}>{w.label}</span>)}
            {p.fix && p.state !== "running" ? <button type="button" className={`${LINK} mt-0.5 text-xs`} onClick={() => (p.fix === "setup" ? setSetup(true) : p.fix === "payroll" ? setPayroll(p.profileId) : put({ open: p.profileId }))} data-testid={`pay-fix-${p.profileId}`}>{p.fix === "hours" ? "Look at the hours" : p.fix === "setup" ? "Open Payroll setup" : "Open their payroll form"}</button> : null}</> },
        ]} />;

  return <div data-testid="payroll-page">
    {/* rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): one top row, one step bar with the current step open; screen layout; no configurable value. */}
    <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2"><h1 className="font-heading text-[length:var(--page-title)] font-bold leading-tight text-foreground-950">Payroll</h1>
      <div className={`w-full max-sm:order-last ${team.schedules.length > 1 ? "sm:w-80" : "sm:w-60"}`}><Select aria-label="Pay period" value={periodId} onChange={(e) => put({ period: e.target.value, open: null })} data-testid="payroll-period">{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></div>
      {h ? <span className="flex flex-wrap items-center gap-2 text-sm text-foreground-700 max-sm:order-last" data-testid="payroll-period-status" data-status={h.period.status}><Badge tone={h.period.status === "open" ? "muted" : "success"} icon={h.period.status === "open" ? undefined : "ri-lock-line"}>{posted ? "Pay run posted" : PERIOD_CHIP[h.period.status]}</Badge>Pay date {fmtDate(h.period.payDate, { weekday: "short", day: "numeric", month: "short" })}</span> : null}
      {s.isDemo ? <span className="max-sm:order-last" title="Do not send real staff details." data-testid="xero-demo-notice"><Badge tone="warn">Demo Company</Badge></span> : null}
      <span className="text-xs text-foreground-600 max-sm:order-last sm:ml-auto" role="status" data-testid="payroll-read">{reading ? "Reading Xero…" : h?.readAt ? `Xero read ${fmtDateTime(h.readAt)}` : ""}</span><span className="max-sm:ml-auto">{setupButton}</span></header>
    <Saved text={notice} onDone={() => setNotice("")} testId="payroll-notice" />
    {error ? <p role="alert" className={`mb-4 ${ALERT}`} data-testid="payroll-error">{error}</p> : null}
    {/* rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): only what stops this period is a box; the rest is one quiet line; screen layout; no configurable value. */}
    <div className="mb-4 space-y-2 empty:hidden">
      {!connected ? <Message title="Xero is not connected." testId="payroll-not-connected" action={<Button size="sm" variant="outline" onClick={() => setSetup(true)}>Open Payroll setup</Button>}>The hours can be checked here. Connect Xero to send them.</Message> : null}
      {xeroError && connected ? <Message strong title="Xero could not be read." testId="payroll-xero-error" action={needsReconnect(xeroError) ? <Button size="sm" onClick={() => setSetup(true)} data-testid="payroll-reconnect">Open Payroll setup</Button> : null}>{xeroError} Everything below is from the last reading, and Xero is read again before anything is sent.</Message> : null}
      {s.orgChange ? <Message strong title={s.orgChange.to === s.orgChange.from ? `${s.orgChange.to} is a new organisation in Xero (it was reset).` : `Xero is now connected to ${s.orgChange.to} (it was ${s.orgChange.from}).`} testId="xero-org-change"
        action={<Button size="sm" variant="outline" onClick={() => void xeroChangeSeen().then(setS, (e: unknown) => setError(messageOf(e)))} data-testid="xero-org-seen">OK</Button>}>The matches and choices of the old organisation were cleared; what was sent before is kept. Check Payroll setup again.</Message> : null}
      {h && !finished && h.block.length && connected ? <Message strong title={h.block[0]} testId="payroll-blocked" action={<Button size="sm" onClick={() => setSetup(true)} data-testid="step-setup">Open Payroll setup</Button>}>{h.block.slice(1).join(" ")}</Message> : null}
      {h?.period.status === "open" ? <JobTypesNeeded onDone={setNotice} /> : null}
      {know ? <Fold label={`${know} ${know === 1 ? "thing" : "things"} to know`} testId="payroll-know"><div className="space-y-2">
        {h!.remove.length ? <Message title="Delete this leave in Xero (Payroll › Leave)." testId="payroll-remove">{brandText("It was cancelled in Skyline after it was sent.")}<ul className="mt-1 list-disc pl-5">{h!.remove.map((r) => <li key={r.requestId}>{showName(r.name)}: {r.type}, {fmtRange(r.from, r.to)}, {hoursLabel(r.hours)}</li>)}</ul></Message> : null}
        {h!.leavers.length ? <Message title={brandText("Left Skyline, still active in Xero.")} testId="payroll-leavers">Payroll does the final pay and the leave payout in Xero, and ends the employment there.{who(h!.leavers)}</Message> : null}
        {h!.noSchedule.length ? <Message title="In no pay period." testId="payroll-no-schedule">These people have no pay schedule yet. Choose it on their payroll form.{who(h!.noSchedule, true)}</Message> : null}</div></Fold> : null}
    </div>

    {!h ? error ? null : <LoadingState variant="table" rows={6} columns={6} label="Loading the hours" /> : <>
      <div className="mb-4 rounded-lg border border-background-200 bg-background-50 px-4 py-3" data-testid="payroll-steps"><Steps steps={STEP_NAMES} at={posted ? 4 : at} compact /></div>
      <Step title={STEP_NAMES[0]} testId="step-hours" mode={mode(0)} shown={hoursShown} onToggle={() => toggle("hours")} line={at === 0 ? chips.map(({ k, count }) => <Badge key={k} tone={HOURS_STATE[k].tone}>{count} {HOURS_STATE[k].label.toLowerCase().replace("xero", "Xero")}</Badge>) : `${people(counted.length)}, ${hours}`}>{hoursShown ? table(rows) : null}</Step>

      <Step title={STEP_NAMES[1]} testId="step-send" mode={mode(1)} why={h.block.length && !finished ? "Finish Payroll setup first." : stop} line={at > 1 || posted ? csv ? "Exported as a CSV" : `${people(done.length || counted.length)}, ${hours}, sent` : null}
        action={at > 1 ? null : <>
          {failed.length && failed.length < going.length ? <Button variant="outline" disabled={!!stop} onClick={() => setSending(failed.map((p) => p.profileId))} data-testid="payroll-retry">Retry not sent ({failed.length})</Button> : null}
          <Button icon="ri-send-plane-line" disabled={!!stop || !connected} title={stop || (connected ? undefined : "Connect Xero first")} onClick={() => setSending(going.map((p) => p.profileId))} data-testid="payroll-send">{failed.length && failed.length === going.length ? `Retry not sent (${failed.length})` : "Approve and send to Xero"}</Button></>}>
        {at === 1 ? <>{stop ? <p className="text-sm text-foreground-700" data-testid="step-send-why">{stop}</p> : <p className="text-sm text-foreground-700">{people(going.length)} ready. Approves the hours, locks the period, and sends timesheets and leave to Xero, approved there. You see a summary first.</p>}
          {done.length ? <p className="text-sm text-foreground-700" data-testid="payroll-progress">{done.length} of {counted.length} in Xero{waiting.length ? `. ${waiting.map((p) => showName(p.name)).join(", ")}: waits for another Admin` : ""}.</p> : null}
          {attention.length && !hoursShown ? table(attention) : null}</> : null}
      </Step>

      <Step title={STEP_NAMES[2]} testId="step-check" mode={csv ? "next" : mode(2)} why={csv ? "This period was exported as a CSV." : "Opens when everybody is in Xero."} shown={shown.includes("check")} onToggle={checking && connected ? () => toggle("check") : undefined} line={at === 3 && !csv ? "The pay was checked" : null}>
        {checking && connected ? <><PayRunCheck key={periodId} hours={h} onHours={setH} onSetup={() => setSetup(true)} onState={setPay} />
          {at === 2 && made && pay === "ready" ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-background-200 pt-3"><p className="text-sm text-foreground-700">Is every payslip right? Then finish it in Xero.</p><Button onClick={() => setLooked(true)} data-testid="payroll-looked">The pay is right</Button></div> : null}</> : checking ? <p className="text-sm text-foreground-700">Connect Xero in Payroll setup to see the pay.</p> : null}
      </Step>
      <Step title={STEP_NAMES[3]} testId="step-finish" mode={csv ? "next" : posted ? "now" : mode(3)} why={csv ? "This period was exported as a CSV." : made && pay === "reading" ? "Looking at the pay run in Xero." : pay === "empty" ? "Not ready to post: the pay run in Xero is empty." : made ? (pay === "ready" ? "Opens when the pay is checked." : "Look at what is listed in step 3 first.") : checking ? "Opens when the pay run is made." : "Opens when everybody is in Xero."} line={posted ? <Badge tone="success">Pay run posted</Badge> : at === 3 ? <Badge tone="success">Ready to post</Badge> : null}
        action={checking && !posted ? <a href="https://go.xero.com/" target="_blank" rel="noreferrer" className={at === 3 ? OPEN_XERO : `${LINK} text-sm`} data-testid="open-xero">Open Xero</a> : null}>
        {posted ? <p className="text-sm text-foreground-800" data-testid="payroll-posted"><b>Pay run posted</b>{postedOn ? ` on ${postedOn}` : ""}{posted.payDate ? `, pay date ${fmtDate(posted.payDate)}` : ""}. This period cannot be unlocked or sent again. If it is not done yet: report it to the ATO and pay everybody in Xero.</p>
          : at === 3 && !csv ? <><ol className="list-decimal space-y-1 pl-5 text-sm text-foreground-800"><li>Check the pay run.</li><li>Post it.</li><li>Report it to the ATO (Single Touch Payroll).</li><li>Pay everybody.</li></ol><p className="text-sm text-foreground-600">{brandText("Skyline never posts a pay run. When it is posted in Xero, it shows here.")}</p></> : null}
      </Step>
      {finished && !posted && h.block.length ? <p className="text-sm text-foreground-700" data-testid="payroll-finished">{h.block[0]}</p> : null}
    </>}

    {one && h ? one.fix === "hours" ? <PersonHoursById periodId={periodId} profileId={one.profileId} employeePath={staffEmployeePath(one.profileId)} onClose={() => put({ open: null })} onSaved={(text) => { setNotice(text); void load(); }} />
      : <PersonPay person={one} period={h.period} onClose={() => put({ open: null })} onFix={() => { put({ open: null }); if (one.fix === "setup") setSetup(true); else setPayroll(one.profileId); }} /> : null}
    {payroll ? <PayrollDrawer key={payroll} profileId={payroll} onClose={() => { setPayroll(""); void load(); }} onDone={setNotice} /> : null}
    {sending && h ? <PayrollSend hours={h} ids={sending} onClose={() => setSending(null)} onDone={(text, next) => { setSending(null); setH(next); setNotice(text); }} /> : null}
    {setupDrawer}
  </div>;
}
