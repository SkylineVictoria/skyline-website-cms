// PAYROLL-ONE-PLACE (owner 2026-12-29): HR › Payroll. Pick a pay period, then four steps on one page: check the hours, approve and send them, check the pay, finish in Xero.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; what is ready, what waits and what is sent is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import HrTable from "@/components/hr/HrTable";
import { ALERT, Badge, Fold, LINK, Message, PageHeader, Saved, Toolbar, sameNames } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import PersonLine from "@/components/hr/PersonLine";
import { AdminError, Button, Card, EmptyState, Select } from "@/pages/admin/components/ui";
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
import { showName } from "@/lib/personName";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const PERIOD_CHIP = { open: "Open", locked: "Locked", exported: "Finished" };
const OPEN_XERO = "inline-flex items-center justify-center rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-600";
const hoursOr = (n: number) => (Number(n) ? hoursLabel(n) : "–");

/** One step of the page. A step that cannot be done yet is grey and says why. */
function Step({ n, title, state, why, action, children, testId }: { n: number; title: string; state?: ReactNode; /** Why it cannot be done yet. */ why?: string; action?: ReactNode; children?: ReactNode; testId: string }) {
  return <Card className={`mb-4 p-4 sm:p-5 ${why ? "bg-background-100" : ""}`}><section data-testid={testId} data-open={!why} aria-labelledby={`${testId}-title`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 id={`${testId}-title`} className={`flex min-w-0 flex-wrap items-center gap-2 font-heading text-base font-semibold ${why ? "text-foreground-600" : "text-foreground-950"}`}>
      <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${why ? "bg-background-200 text-foreground-600" : "bg-primary-100 text-primary-900"}`} aria-hidden="true">{n}</span>{title}{state}</h2>
      {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}</div>
    {why ? <p className="mt-2 text-sm text-foreground-700" data-testid={`${testId}-why`}>{why}</p> : null}
    {children ? <div className="mt-3 space-y-3">{children}</div> : null}
  </section></Card>;
}

export default function PayrollPage() {
  const [params, setParams] = useSearchParams(), today = isoToday();
  const put = useCallback((changes: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true }), [setParams]);
  const [team, setTeam] = useState<MyTeam | null>(null), [s, setS] = useState<XeroLinkState | null>(null), [h, setH] = useState<XeroHours | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [xeroError, setXeroError] = useState(""), [reading, setReading] = useState(false), [pay, setPay] = useState<PayRunState>("");
  const [setup, setSetup] = useState(false), [payroll, setPayroll] = useState(""), [sending, setSending] = useState<string[] | null>(null);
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
  useEffect(() => { setH(null); setXeroError(""); setSending(null); void load(); }, [load]);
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
  const header = <PageHeader title="Payroll" actions={<Button variant="outline" icon="ri-settings-3-line" onClick={() => setSetup(true)} data-testid="payroll-setup-open">Payroll setup</Button>} />;
  const setupDrawer = setup ? <PayrollSetup periodId={periodId} xeroError={xeroError} onClose={() => { setSetup(false); void load(); }} /> : null;
  if (!periods.length) return <div>{header}<EmptyState icon="ri-calendar-line" title="No pay schedule yet" description="Add one in HR settings, then the pay periods show here." />{setupDrawer}</div>;

  const staff = h?.staff ?? [], rows = [...staff].sort((a, b) => HOURS_ORDER[a.state] - HOURS_ORDER[b.state] || showName(a.name).localeCompare(showName(b.name)));
  const of = (...states: XeroHoursPerson["state"][]) => staff.filter((p) => states.includes(p.state));
  const going = of("ready", "failed"), failed = of("failed"), waiting = of("waiting"), done = of("done"), problems = of("look", "blocked", "check"), sendingNow = of("sending");
  const posted = h?.payRun?.status === "posted" ? h.payRun : null, csv = h?.period.status === "exported" && !posted && !of("done").length, finished = h?.period.status === "exported" || !!posted, all = !!h && !h.left && done.length > 0;
  const stop = !h ? "" : finished ? "" : h.block.length ? h.block.join(" ") : h.wait ?? (going.length ? "" : all ? "" : waiting.length ? "Your own hours wait for another Admin. They open this page and send them." : sendingNow.length ? "Being sent. The result shows here in two minutes." : problems.length ? "Nobody is ready yet. Put right what is listed in step 1." : "There is nothing to send for this period.");
  const checking = !csv && (finished || all), made = h?.payRun?.status === "draft" || !!posted, postedOn = posted?.postedAt ? fmtDateTime(posted.postedAt).replace(/,? \d{1,2}:\d{2}.*$/, "") : "";
  const open = params.get("open"), one = staff.find((p) => p.profileId === open);
  const chips = (["look", "blocked", "check", "failed", "waiting", "sending", "ready", "running", "done"] as const).map((k) => ({ k, count: of(k).length })).filter((x) => x.count);

  const know = h ? [h.remove, h.leavers, h.noSchedule].filter((l) => l.length).length : 0;
  /** People as a short list; two with the same name also show their email. */
  const who = (people: { profileId: string; name: string }[], opens = false) => { const twins = sameNames(people); return <ul className="mt-1.5 grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">{people.map((q) => <li key={q.profileId} className="min-w-0 break-words">{opens ? <button type="button" className={LINK} onClick={() => setPayroll(q.profileId)}>{showName(q.name)}</button> : showName(q.name)}{twins.has(q.profileId) ? <PersonLine profileId={q.profileId} /> : null}</li>)}</ul>; };

  return <div data-testid="payroll-page">
    {header}
    <Saved text={notice} onDone={() => setNotice("")} testId="payroll-notice" />
    {error ? <p role="alert" className={`mb-4 ${ALERT}`} data-testid="payroll-error">{error}</p> : null}
    <Toolbar><div className={`w-full ${team.schedules.length > 1 ? "sm:w-80" : "sm:w-60"}`}><Select aria-label="Pay period" value={periodId} onChange={(e) => put({ period: e.target.value, open: null })} data-testid="payroll-period">{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></div>
      {h ? <span className="flex flex-wrap items-center gap-2 text-sm text-foreground-700" data-testid="payroll-period-status" data-status={h.period.status}><Badge tone={h.period.status === "open" ? "muted" : "success"} icon={h.period.status === "open" ? undefined : "ri-lock-line"}>{posted ? "Pay run posted" : PERIOD_CHIP[h.period.status]}</Badge>Pay date {fmtDate(h.period.payDate, { weekday: "short", day: "numeric", month: "short" })}</span> : null}
      {s.isDemo ? <span title="Do not send real staff details." data-testid="xero-demo-notice"><Badge tone="warn">Demo Company</Badge></span> : null}
      <span className="text-xs text-foreground-600 sm:ml-auto" role="status" data-testid="payroll-read">{reading ? "Reading Xero…" : h?.readAt ? `Xero read ${fmtDateTime(h.readAt)}` : ""}</span></Toolbar>

    {/* rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): only what stops this period is a box; the rest is one quiet line; screen layout; no configurable value. */}
    <div className="mb-4 space-y-2 empty:hidden">
      {!connected ? <Message title="Xero is not connected." testId="payroll-not-connected" action={<Button size="sm" variant="outline" onClick={() => setSetup(true)}>Open Payroll setup</Button>}>The hours can be checked here. Connect Xero to send them.</Message> : null}
      {xeroError && connected ? <Message strong title="Xero could not be read." testId="payroll-xero-error" action={needsReconnect(xeroError) ? <Button size="sm" onClick={() => setSetup(true)} data-testid="payroll-reconnect">Open Payroll setup</Button> : null}>{xeroError} Everything below is from the last reading, and Xero is read again before anything is sent.</Message> : null}
      {s.orgChange ? <Message strong title={s.orgChange.to === s.orgChange.from ? `${s.orgChange.to} is a new organisation in Xero (it was reset).` : `Xero is now connected to ${s.orgChange.to} (it was ${s.orgChange.from}).`} testId="xero-org-change"
        action={<Button size="sm" variant="outline" onClick={() => void xeroChangeSeen().then(setS, (e: unknown) => setError(messageOf(e)))} data-testid="xero-org-seen">OK</Button>}>The matches and choices of the old organisation were cleared; what was sent before is kept. Check Payroll setup again.</Message> : null}
      {know ? <Fold label={`${know} ${know === 1 ? "thing" : "things"} to know`} testId="payroll-know"><div className="space-y-2">
        {h!.remove.length ? <Message title="Delete this leave in Xero (Payroll › Leave)." testId="payroll-remove">It was cancelled in Skyline after it was sent.<ul className="mt-1 list-disc pl-5">{h!.remove.map((r) => <li key={r.requestId}>{showName(r.name)}: {r.type}, {fmtRange(r.from, r.to)}, {hoursLabel(r.hours)}</li>)}</ul></Message> : null}
        {h!.leavers.length ? <Message title="Left Skyline, still active in Xero." testId="payroll-leavers">Payroll does the final pay and the leave payout in Xero, and ends the employment there.{who(h!.leavers)}</Message> : null}
        {h!.noSchedule.length ? <Message title="In no pay period." testId="payroll-no-schedule">These people have no pay schedule yet. Choose it on their payroll form.{who(h!.noSchedule, true)}</Message> : null}</div></Fold> : null}
    </div>

    {!h ? error ? null : <LoadingState variant="table" rows={6} columns={6} label="Loading the hours" /> : <>
      <Step n={1} title="Check hours" testId="step-hours" state={<>{chips.map(({ k, count }) => <Badge key={k} tone={HOURS_STATE[k].tone}>{count} {HOURS_STATE[k].label.toLowerCase().replace("xero", "Xero")}</Badge>)}</>}>
        <HrTable rows={rows} rowKey={(p) => p.profileId} rowTestId={(p) => `pay-row-${p.profileId}`} onOpen={(p) => put({ open: p.profileId })} minWidth={58} empty="Nobody is on this pay schedule" emptyText="The schedule is chosen in the Payroll form of each employee." columns={[
          { key: "name", label: "Person", width: "w-[22%]", sort: (p) => showName(p.name), cell: (p) => <><button type="button" className={LINK} onClick={() => put({ open: p.profileId })} data-testid={`pay-open-${p.profileId}`}>{showName(p.name)}</button><span className="block truncate text-xs text-foreground-600" title={p.email ?? undefined}>{p.email}</span></> },
          { key: "ordinary", label: "Ordinary", num: true, width: "w-[10%]", sort: (p) => Number(p.ordinary), cell: (p) => hoursOr(p.ordinary) }, { key: "overtime", label: "Overtime", num: true, width: "w-[10%]", sort: (p) => Number(p.overtime), cell: (p) => hoursOr(p.overtime) },
          { key: "leave", label: "Leave", num: true, width: "w-[10%]", sort: (p) => Number(p.leaveHours) + Number(p.unpaidLeaveHours), cell: (p) => <>{hoursOr(Number(p.leaveHours) + Number(p.unpaidLeaveHours))}{Number(p.unpaidLeaveHours) ? <span className="block text-xs text-foreground-600">{Number(p.leaveHours) ? `${hoursLabel(p.unpaidLeaveHours)} unpaid` : "unpaid"}</span> : null}</> },
          { key: "holiday", label: "Public holiday", num: true, width: "w-[12%]", sort: (p) => Number(p.holiday), cell: (p) => hoursOr(p.holiday) },
          { key: "state", label: "Status", sort: (p) => HOURS_ORDER[p.state], testId: (p) => `pay-state-${p.profileId}`, cell: (p) => <><Badge tone={HOURS_STATE[p.state].tone}>{HOURS_STATE[p.state].label}</Badge>{p.reason ? <span className="mt-0.5 block break-words text-xs text-foreground-600">{p.reason}</span> : null}
            {p.warnings.filter((w) => w.field === "tfn").map((w) => <span key={w.field} className="mt-0.5 block break-words text-xs text-foreground-600" data-testid={`pay-warning-${p.profileId}`}>{w.label}</span>)}
            {p.fix && p.state !== "running" ? <button type="button" className={`${LINK} mt-0.5 text-xs`} onClick={() => (p.fix === "setup" ? setSetup(true) : p.fix === "payroll" ? setPayroll(p.profileId) : put({ open: p.profileId }))} data-testid={`pay-fix-${p.profileId}`}>{p.fix === "hours" ? "Look at the hours" : p.fix === "setup" ? "Open Payroll setup" : "Open their payroll form"}</button> : null}</> },
        ]} />
      </Step>

      <Step n={2} title="Approve and send" testId="step-send" why={stop} state={finished ? <Badge tone="success">Done</Badge> : all ? <Badge tone="success">Everybody is in Xero</Badge> : null}
        action={finished || all ? null : h.block.length ? <Button variant="outline" onClick={() => setSetup(true)} data-testid="step-setup">Open Payroll setup</Button> : <>
          {failed.length && failed.length < going.length ? <Button variant="outline" disabled={!!stop} onClick={() => setSending(failed.map((p) => p.profileId))} data-testid="payroll-retry">Retry not sent ({failed.length})</Button> : null}
          <Button icon="ri-send-plane-line" disabled={!!stop || !connected} title={stop || (connected ? undefined : "Connect Xero first")} onClick={() => setSending(going.map((p) => p.profileId))} data-testid="payroll-send">{failed.length && failed.length === going.length ? `Retry not sent (${failed.length})` : "Approve and send to Xero"}</Button></>}>
        {finished ? <p className="text-sm text-foreground-700" data-testid="payroll-finished">{h.block[0]}</p> : !stop && going.length ? <p className="text-sm text-foreground-700">Approves the hours, locks the period, and sends timesheets and leave to Xero, approved there. You see a summary first.</p> : null}
        {done.length && !finished ? <p className="text-sm text-foreground-700" data-testid="payroll-progress">{done.length} of {staff.filter((p) => !["none", "outside"].includes(p.state)).length} in Xero{waiting.length ? `. ${waiting.map((p) => showName(p.name)).join(", ")}: waits for another Admin` : ""}.</p> : null}
      </Step>

      <Step n={3} title="Check the pay" testId="step-check" why={checking ? "" : csv ? "This period was exported as a CSV." : "Opens when everybody is in Xero."} state={posted ? <Badge tone="success">Done</Badge> : null}>
        {checking && connected ? <PayRunCheck key={periodId} hours={h} onHours={setH} onSetup={() => setSetup(true)} onState={setPay} /> : checking ? <p className="text-sm text-foreground-700">Connect Xero in Payroll setup to see the pay.</p> : null}
      </Step>
      <Step n={4} title="Finish in Xero" testId="step-finish" why={posted ? "" : made && pay === "reading" ? "Looking at the pay run in Xero." : checking && pay === "empty" ? "Not ready to post: the pay run in Xero is empty. See step 3." : made || checking ? "" : csv ? "This period was exported as a CSV." : "Opens when everybody is in Xero."} state={posted ? <Badge tone="success">Pay run posted</Badge> : pay === "ready" ? <Badge tone="success">Ready to post</Badge> : null}
        action={checking && !posted ? <a href="https://go.xero.com/" target="_blank" rel="noreferrer" className={made ? OPEN_XERO : `${LINK} text-sm`} data-testid="open-xero">Open Xero</a> : null}>
        {posted ? <p className="text-sm text-foreground-800" data-testid="payroll-posted"><b>Pay run posted</b>{postedOn ? ` on ${postedOn}` : ""}{posted.payDate ? `, pay date ${fmtDate(posted.payDate)}` : ""}. This period cannot be unlocked or sent again. If it is not done yet: report it to the ATO and pay everybody in Xero.</p>
          : checking && !(made && ["reading", "empty"].includes(pay)) ? <><ol className="list-decimal space-y-1 pl-5 text-sm text-foreground-800"><li>Check the pay run.</li><li>Post it.</li><li>Report it to the ATO (Single Touch Payroll).</li><li>Pay everybody.</li></ol><p className="text-sm text-foreground-600">Skyline never posts a pay run. When it is posted in Xero, it shows here.</p></> : null}
      </Step>
    </>}

    {one && h ? one.fix === "hours" ? <PersonHoursById periodId={periodId} profileId={one.profileId} employeePath={staffEmployeePath(one.profileId)} onClose={() => put({ open: null })} onSaved={(text) => { setNotice(text); void load(); }} />
      : <PersonPay person={one} period={h.period} onClose={() => put({ open: null })} onFix={() => { put({ open: null }); if (one.fix === "setup") setSetup(true); else setPayroll(one.profileId); }} /> : null}
    {payroll ? <PayrollDrawer key={payroll} profileId={payroll} onClose={() => { setPayroll(""); void load(); }} onDone={setNotice} /> : null}
    {sending && h ? <PayrollSend hours={h} ids={sending} onClose={() => setSending(null)} onDone={(text, next) => { setSending(null); setH(next); setNotice(text); }} /> : null}
    {setupDrawer}
  </div>;
}
