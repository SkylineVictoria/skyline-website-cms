// HR-HOURS-DESK / HOURS-BULK-APPROVAL (owner 2026-12-25): one person's hours of a pay period: what is wrong and what happened that day, the figures, each day with its
// punches, breaks, leave and holidays, and who decided what. Fix and approve, or Reject with a reason, at the bottom.
// rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): screen layout; the figures, the checks and who may decide come from the database.
import { useEffect, useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import { ALERT, Badge, HEAD, HoursBar, LINK } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { AdminError, Button } from "@/pages/admin/components/ui";
import { STATE_LABEL, dayProblem, emptyFix, fixKinds, fixMissing, hoursDays, hoursState, ordinaryPaid, toFix, whyLook, type FixDraft, type FixKind } from "@/lib/approveHours";
import { decideTimesheet, fixTimesheets, leaveBalances, timesheetHistory, type CasualSpan, type EmployeePunches, type HoursFix, type HoursLogEntry, type LeaveBalance, type PayPeriod, type PunchKind, type TimesheetRow } from "@/lib/hrmsApi";
import { PUNCH_LABEL, fmtDate, fmtDateTime, fmtRange, fmtTime, hoursLabel, minutesToHm, money, tzAbbrev } from "@/lib/hrTime";
import { reasonMissing } from "@/lib/reason";
import { showName } from "@/lib/personName";
import { Link } from "react-router-dom";
import { FixFields } from "./FixHours";

export function StateChip({ row }: { row: Pick<TimesheetRow, "state" | "running" | "approval"> }) {
  const s = hoursState(row);
  return <Badge tone={s === "approved" ? "success" : s === "look" ? "primary" : s === "ready" ? "warn" : "muted"} icon={s === "ready" ? "ri-thumb-up-line" : undefined}>{STATE_LABEL[s]}</Badge>;
}
function Figure({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return <div className="min-w-0" data-testid={testId}><dt className="text-xs text-foreground-600">{label}</dt><dd className="text-sm font-semibold tabular-nums text-foreground-950">{value}{hint ? <span className="block text-xs font-normal text-foreground-600">{hint}</span> : null}</dd></div>;
}
const ICON = "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-foreground-500 transition-colors duration-150 hover:bg-background-200 hover:text-foreground-900";
const DONE: Record<HoursLogEntry["action"], string> = { approved: "Approved", rejected: "Rejected", removed: "Approval removed", locked: "Period locked", unlocked: "Period unlocked" };
const NO_RATE = "rate"; // the pay rate has no day of its own

export default function TimesheetDrawer({ row, period, timezone, punches, punchesError, onRetryPunches, review, employeePath, onClose, onSaved, onCorrect }: {
  row: TimesheetRow; period: PayPeriod & { ended: boolean }; timezone: string; punches: EmployeePunches | null; punchesError: string; onRetryPunches: () => void;
  /** Going through everybody who needs a look: how many are left and how to go on. */ review?: { left: number; onNext: () => void }; employeePath?: string;
  onClose: () => void; onSaved: (text: string, approved: boolean) => void | Promise<void>; onCorrect: (supersedes: string | null, kind: PunchKind | "void", at: string | null) => void;
}) {
  const id = row.profileId, state = hoursState(row), canDecide = row.canDecide && period.status === "open", canCorrect = canDecide;
  const days = hoursDays(row, punches?.events ?? []), zone = (at: string) => tzAbbrev(at, timezone), why = whyLook(row);
  const [drafts, setDrafts] = useState<Record<string, FixDraft>>({}), [balances, setBalances] = useState<LeaveBalance[] | null>(null), [casualSpans, setCasualSpans] = useState<CasualSpan[]>(), [log, setLog] = useState<HoursLogEntry[] | null>(null);
  const [rejecting, setRejecting] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { setDrafts({}); setRejecting(false); setNote(""); setError(""); setBusy(false); }, [id, period.id]);
  const mark = `${id} ${period.id} ${row.approval?.decidedAt ?? ""} ${period.status} ${row.countedHours}`;
  useEffect(() => { let on = true; setBalances(null); void leaveBalances(id).then((b) => { if (on) { setBalances(b.balances); setCasualSpans(b.casualSpans); } }, () => { if (on) setBalances([]); }); return () => { on = false; }; }, [id]);
  useEffect(() => { let on = true; void timesheetHistory(period.id, id).then((l) => { if (on) setLog(l); }, () => { if (on) setLog([]); }); return () => { on = false; }; }, [mark, id, period.id]);

  // what has to be answered before the hours can be approved
  const onBreak = (date: string) => days.find((d) => d.date === date)?.events.slice(-1)[0]?.kind === "break_start";
  const asks = row.state === "look" && canDecide ? row.problemDays.filter((p) => fixKinds(p, period.ended).length) : [];
  const waiting = row.problems.includes("still_in"), noRate = row.problems.includes("rate"), noDay = row.problems.includes("hours") && !row.problemDays.some((p) => Number(p.missing) > 0), explain = canDecide && row.state === "look" && period.ended && (noRate || noDay);
  const draftOf = (key: string, p?: TimesheetRow["problemDays"][number]) => drafts[key] ?? emptyFix(p);
  const put = (key: string, d: FixDraft) => { setDrafts((x) => ({ ...x, [key]: d })); setError(""); };
  // in a period that still runs the days can be put right one at a time
  const answered = asks.filter((p) => !fixMissing(draftOf(p.date, p), p, onBreak(p.date)));
  const open = period.ended ? asks.length - answered.length + (explain && reasonMissing(draftOf(NO_RATE).reason) ? 1 : 0) : answered.length ? 0 : asks.length ? 1 : 0;
  // the same answer for the other days that are short; missing times are always given day by day
  const others = (p: TimesheetRow["problemDays"][number]) => { const d = draftOf(p.date, p); return d.kind && d.kind !== "punch" && answered.includes(p) ? asks.filter((q) => q.date !== p.date && fixKinds(q, period.ended).includes(d.kind as FixKind) && !draftOf(q.date, q).kind) : []; };
  const plain = !asks.length && !explain, short = row.problems.includes("hours") || waiting;

  const act = async (work: () => Promise<string>, approved: boolean) => {
    setBusy(true); setError("");
    try { await onSaved(await work(), approved); setDrafts({}); setRejecting(false); setNote(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The decision could not be saved."); }
    setBusy(false);
  };
  const approve = () => act(async () => { await decideTimesheet(period.id, id, "approved"); return `${showName(row.name)}: hours approved.`; }, true);
  const fix = () => act(async () => {
    const list: HoursFix[] = answered.map((p) => toFix(p.date, draftOf(p.date, p), p, onBreak(p.date)));
    if (explain) list.push({ date: "", kind: "other", reason: draftOf(NO_RATE).reason.trim() });
    const r = await fixTimesheets(period.id, [id], list, period.ended, false), mine = r.people[0];
    if (!mine?.ok) throw new Error(mine?.error ?? "The hours could not be changed.");
    return `${showName(row.name)}: ${period.ended ? "fixed and approved" : "fixed"}.`;
  }, period.ended);
  const reject = () => act(async () => { await decideTimesheet(period.id, id, "rejected", note); return `${showName(row.name)}: hours rejected.`; }, false);

  const refuse = row.approval?.status !== "rejected" ? <Button variant="outline" icon="ri-close-line" disabled={busy} onClick={() => setRejecting(true)} data-testid={`timesheet-reject-${id}`}>Reject</Button> : null;
  const footer = !canDecide ? undefined : rejecting
    ? <><Button variant="outline" disabled={busy} onClick={() => setRejecting(false)}>Back</Button><NeedsButton missing={[reasonMissing(note)]} disabled={busy} onClick={() => void reject()} data-testid="decision-confirm">{busy ? "Saving…" : "Reject hours"}</NeedsButton></>
    : state === "approved" ? refuse
    : <>{review && review.left > 1 ? <Button variant="ghost" disabled={busy} onClick={review.onNext} className="mr-auto" data-testid="review-next">Next person</Button> : null}{refuse}
      {plain ? <NeedsButton icon="ri-check-line" missing={[waiting ? "the punch-out" : short ? "the end of the period" : ""]} disabled={busy} onClick={() => void approve()} data-testid={`timesheet-approve-${id}`}>{busy ? "Saving…" : "Approve"}</NeedsButton>
        : <NeedsButton icon="ri-check-line" missing={[open ? `what happened${open > 1 ? ` (${open} more)` : ""}` : "", period.ended && waiting ? "the punch-out" : ""]} disabled={busy} onClick={() => void fix()} data-testid={`timesheet-fix-${id}`}>{busy ? "Saving…" : period.ended ? "Fix and approve" : "Save the fix"}</NeedsButton>}</>;

  return <HrDrawer testId={`timesheet-detail-${id}`} fresh={mark} title={showName(row.name)} status={<StateChip row={row} />} busy={busy} onClose={onClose}
    subtitle={<>{row.email || (row.staffNumber ? `Staff ID ${row.staffNumber}` : "")} · {fmtRange(period.startDate, period.endDate)}{review ? ` · ${review.left} left to review` : ""}</>} footer={footer}>
    <div key={id} className="fade-in space-y-6">
      {rejecting ? <div className="hr-open"><div data-testid="decision-dialog"><ReasonBox value={note} onChange={setNote} hint="The person sees why the hours are rejected." testId="decision-note" autoFocus /></div></div> : null}
      {error ? <p role="alert" className={ALERT} data-testid="timesheet-error">{error}</p> : null}
      <div><HoursBar wide reached={Number(row.reachedHours)} expected={Number(row.expectedHours)} />
        {why.length ? <p className="mt-2 text-sm text-foreground-800" data-testid="timesheet-warnings">{why.join(", ").replace(/^./, (c) => c.toUpperCase())}.{row.problems.includes("changed") ? " The attendance or leave changed after it was approved, so check it again." : ""}</p>
          : state === "running" ? <p className="mt-2 text-sm text-foreground-700">Nothing is wrong so far. The hours can be approved when they are all in.</p> : null}
        {row.payBasis === "salary" ? <p className="mt-1 text-xs text-foreground-600" data-testid="hours-salary">Paid by salary. The pay is the same without punches.</p> : null}
        {canDecide ? <p className="mt-1 text-xs text-foreground-600">Approving confirms the hours. It does not pay anyone.</p> : null}</div>
      {!rejecting && (asks.length || explain) ? <section data-testid="hours-problems"><h3 className={HEAD}>What happened?</h3><ol className="mt-1 divide-y divide-background-200">
        {asks.map((p) => <li key={p.date} className="py-4" data-testid={`problem-${p.date}`}><p className="text-sm font-semibold text-foreground-950">{fmtDate(p.date, { weekday: "long", day: "numeric", month: "long" })}</p><p className="mb-3 text-sm text-foreground-700">{dayProblem(p)}</p>
          <FixFields problem={p} ended={period.ended} onBreak={onBreak(p.date)} draft={draftOf(p.date, p)} onChange={(d) => put(p.date, d)} balances={balances} casualSpans={casualSpans} testId={`fix-${p.date}`} />
          {others(p).length ? <button type="button" className={`mt-2 text-sm ${LINK}`} onClick={() => setDrafts((x) => ({ ...x, ...Object.fromEntries(others(p).map((q) => [q.date, { ...draftOf(p.date, p) }])) }))} data-testid={`fix-${p.date}-copy`}>Same for the other {others(p).length === 1 ? "day" : `${others(p).length} days`}</button> : null}</li>)}
        {explain ? <li className="py-4" data-testid="problem-rate"><p className="text-sm font-semibold text-foreground-950">{noRate ? "No pay rate" : "Hours short"}</p><p className="mb-3 text-sm text-foreground-700">{!noRate ? "A few minutes are missing over several days." : <>{employeePath ? <Link to={employeePath} className={LINK}>Add it in the pay setup</Link> : "HR adds it in the pay setup"}, or say why the hours are approved without one.</>}</p>
          <ReasonBox rows={2} max={400} label="Explanation" value={draftOf(NO_RATE).reason} onChange={(reason) => put(NO_RATE, { ...emptyFix(), kind: "other", reason })} testId="fix-rate-reason" /></li> : null}</ol></section> : null}
      <section><h3 className={HEAD}>Figures</h3><dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Figure label="Worked" value={hoursLabel(row.workedHours)} testId="figure-worked" /><Figure label="Breaks" value={minutesToHm(row.breakMinutes)} />
        <Figure label="Leave" value={hoursLabel(row.paidLeaveHours)} hint={Number(row.unpaidLeaveHours) ? `+${hoursLabel(row.unpaidLeaveHours)} unpaid` : undefined} testId="figure-leave" />
        <Figure label="Public holidays" value={hoursLabel(row.holidayHours)} hint={Number(row.unpaidHolidayHours) ? `+${hoursLabel(row.unpaidHolidayHours)} unpaid` : undefined} testId="figure-holidays" />
        <Figure label="Ordinary hours" value={hoursLabel(ordinaryPaid(row))} testId="figure-ordinary" /><Figure label="Overtime" value={hoursLabel(row.overtimeHours)} testId="figure-overtime" />
        <Figure label="Normal hours" value={hoursLabel(row.ordinaryHours)} testId="figure-normal" />
        <Figure label="Estimate before tax" value={row.estimatedGross === null ? "–" : money(row.estimatedGross)} hint={!row.hasPaySetup ? "No pay setup" : row.payBasis === "hourly" && Number(row.overtimeHours) > 0 ? "Overtime at the normal rate here. Xero uses its overtime rate." : undefined} testId="figure-estimate" />
        {row.managerName ? <Figure label="Reports to" value={showName(row.managerName)} /> : null}
      </dl></section>
      <section>
        <div className="flex items-center justify-between gap-2"><h3 className={HEAD}>Days</h3>{canCorrect ? <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => onCorrect(null, "punch_in", null)} data-testid="timesheet-add-punch">Add a punch</Button> : null}</div>
        {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
        {!punches && punchesError ? <AdminError compact message={punchesError} onRetry={onRetryPunches} /> : !punches ? <LoadingState variant="list" rows={4} label="Loading punches" /> : !days.length ? <p className="mt-2 text-sm text-foreground-600">Nothing on record in this period.</p>
          : <ol className="fade-in mt-2 divide-y divide-background-200" data-testid="punch-list">{days.map((d) => { const worked = d.shifts.reduce((t, s) => t + s.workedMinutes, 0), rest = d.shifts.reduce((t, s) => t + s.breakMinutes, 0), isOpen = d.shifts.some((s) => s.isOpen);
            return <li key={d.date} className="py-3" data-testid={`timesheet-day-${d.date}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><p className="text-sm font-semibold text-foreground-950">{fmtDate(d.date)}</p>
                <p className="text-sm tabular-nums text-foreground-700">{d.shifts.length ? <>{isOpen ? "No punch out" : `${minutesToHm(worked)} worked`}{rest ? ` · ${minutesToHm(rest)} break` : ""}</> : null}</p></div>
              {d.holidays.map((x) => <p key={x.name} className="mt-1 flex items-center gap-1.5 text-sm text-foreground-800"><i className="ri-sun-line text-foreground-500" aria-hidden="true" />{x.name} · {hoursLabel(x.hours)}{x.isPaid ? "" : " unpaid"}{d.shifts.length ? " · Worked on public holiday" : ""}</p>)}
              {d.leave.map((l) => <p key={l.requestId} className="mt-1 flex items-center gap-1.5 text-sm text-foreground-800"><i className="ri-suitcase-line text-foreground-500" aria-hidden="true" />{l.name} · {hoursLabel(l.hours)}{l.isPaid ? "" : " unpaid"}</p>)}
              {d.events.length ? <ul className="mt-1">{d.events.map((e) => <li key={e.id} className="flex items-center gap-2 text-sm text-foreground-800" data-testid={`punch-${e.id}`}>
                <span className="w-32 shrink-0 tabular-nums">{fmtTime(e.at, timezone)} <span className="text-xs text-foreground-500">{zone(e.at)}</span></span><span className="min-w-0 flex-1">{PUNCH_LABEL[e.kind]}{e.source === "correction" ? <span className="text-xs text-foreground-600" title={e.reason}> · corrected</span> : null}</span>
                {canCorrect ? <span className="flex"><button type="button" className={ICON} title="Correct this time" aria-label={`Correct ${PUNCH_LABEL[e.kind].toLowerCase()} ${fmtTime(e.at, timezone)}`} onClick={() => onCorrect(e.id, e.kind as PunchKind, e.at)} data-testid={`punch-correct-${e.id}`}><i className="ri-edit-line" aria-hidden="true" /></button>
                  <button type="button" className={ICON} title="Remove this punch" aria-label={`Remove ${PUNCH_LABEL[e.kind].toLowerCase()} ${fmtTime(e.at, timezone)}`} onClick={() => onCorrect(e.id, "void", e.at)} data-testid={`punch-void-${e.id}`}><i className="ri-delete-bin-line" aria-hidden="true" /></button></span> : <span className="h-8" />}</li>)}</ul> : null}
            </li>; })}</ol>}
      </section>
      <History log={log} row={row} punches={punches} timezone={timezone} />
    </div>
  </HrDrawer>;
}

/** Decisions, locks and corrections, newest first. */
function History({ log, row, punches, timezone }: { log: HoursLogEntry[] | null; row: TimesheetRow; punches: EmployeePunches | null; timezone: string }) {
  const events = punches?.events ?? [], was = new Map(events.map((e) => [e.id, e]));
  const lines = [
    ...(log ?? []).map((l) => ({ key: `l${l.id}`, at: l.at, head: DONE[l.action], text: `${l.hours !== null && l.action !== "locked" && l.action !== "unlocked" ? `${hoursLabel(l.hours)} · ` : ""}${showName(l.by)}`, note: l.note })),
    // a decision from before the log was kept
    ...(log && row.approval && !log.some((l) => l.action === row.approval?.status) ? [{ key: "a", at: row.approval.decidedAt, head: row.approval.status === "approved" ? "Approved" : "Rejected", text: showName(row.approval.decidedByName ?? ""), note: row.approval.note }] : []),
    ...events.filter((e) => e.source === "correction").map((c) => { const old = c.supersedes ? was.get(c.supersedes) : undefined; return { key: c.id, at: c.recordedAt, head: c.kind === "void" ? "Punch removed" : old ? "Punch corrected" : "Punch added",
      text: `${old ? `${PUNCH_LABEL[old.kind]} ${fmtDateTime(old.at, timezone)}` : ""}${old && c.kind !== "void" ? " to " : ""}${c.kind !== "void" ? `${old && old.kind === c.kind ? "" : `${PUNCH_LABEL[c.kind]} `}${fmtDateTime(c.at, timezone)}` : ""}`, note: c.reason }; }),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  if (!lines.length) return null;
  return <section className="fade-in" data-testid="timesheet-history"><h3 className={HEAD}>History</h3><ul className="mt-2 divide-y divide-background-200 text-sm text-foreground-800">{lines.map((l) => <li key={l.key} className="py-2"><div className="flex flex-wrap justify-between gap-x-3"><span><b className="font-medium text-foreground-950">{l.head}</b> · {l.text}</span><span className="text-xs text-foreground-600">{fmtDateTime(l.at, timezone)}</span></div>
    {l.note ? <p className="text-foreground-600">{l.note}</p> : null}</li>)}</ul></section>;
}
