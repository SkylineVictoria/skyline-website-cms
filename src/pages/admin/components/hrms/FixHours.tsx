// HOURS-BULK-APPROVAL (owner 2026-12-25): what happened on a day with a problem, for one person (in their drawer) or for several people on the same day.
// For several people every change is shown first; nothing is saved by that. The database works out the hours: a total cannot be typed.
// rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): form and preview; the rules are checked in the database (hr_timesheet_fix).
import { useEffect, useMemo, useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import PersonLine from "@/components/hr/PersonLine";
import { ALERT, Choice, HEAD } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { FIX_LABEL, dayProblem, emptyFix, fixKinds, fixMissing, fixTimes, sharedDays, toFix, type FixDraft, type FixKind } from "@/lib/approveHours";
import { fixTimesheets, leaveBalances, type CasualSpan, type DayProblem, type FixResult, type LeaveBalance, type PayPeriod, type TimesheetRow } from "@/lib/hrmsApi";
import { fmtDate, hoursLabel } from "@/lib/hrTime";
import { UNPAID_CASUAL, unpaidForCasual } from "@/lib/leaveWords";
import { showName } from "@/lib/personName";

const HINT: Record<FixKind, string> = {
  punch: "The times are added as a logged correction.", leave: "The hours missing that day are taken as leave, from the balance where the leave has one.",
  unpaid: "The hours stay short. The reason is kept with the approval.", other: "Nothing is changed. The explanation is kept with the approval.",
};
const day = (d: string) => fmtDate(d, { weekday: "short", day: "numeric", month: "short" });

/** The questions for one day: what happened, the missing times or the leave type, and why. */
export function FixFields({ problem, ended, onBreak, draft, onChange, balances, casualSpans, testId }: {
  problem: DayProblem; ended: boolean; onBreak?: boolean; draft: FixDraft; onChange: (d: FixDraft) => void; /** null while loading; without amounts for several people. */ balances: LeaveBalance[] | null; /** The days this one person is casual; for several people the preview says it. */ casualSpans?: CasualSpan[]; testId: string;
}) {
  const kinds = fixKinds(problem, ended), put = (d: Partial<FixDraft>) => onChange({ ...draft, ...d }), paid = (balances ?? []).filter((b) => b.isPaid), unpaid = (b?: LeaveBalance) => unpaidForCasual(b, casualSpans, problem.date, problem.date);
  if (!kinds.length) return null;
  return <div className="space-y-3" data-testid={testId}>
    {kinds.length > 1 ? <Choice label="What happened" active={draft.kind} onPick={(k) => put({ kind: k as FixKind })} items={kinds.map((k) => ({ id: k, label: FIX_LABEL[k] }))} testId={`${testId}-kind`} /> : null}
    {draft.kind ? <div key={draft.kind} className="hr-open"><div className="space-y-3">
      <p className="text-xs text-foreground-600">{HINT[draft.kind]}</p>
      {draft.kind === "punch" ? <div className="flex flex-wrap items-end gap-3">{fixTimes(problem, onBreak).map((t) => <div key={t.key} className="w-44"><Field label={t.optional ? `${t.label} (optional)` : t.label}><TextInput type="time" value={draft.times[t.key] ?? ""} onChange={(e) => put({ times: { ...draft.times, [t.key]: e.target.value } })} data-testid={`${testId}-${t.key}`} /></Field></div>)}</div> : null}
      {draft.kind === "leave" ? <div className="max-w-sm"><Field label="Leave type"><Select value={draft.leaveTypeId} disabled={!balances} onChange={(e) => put({ leaveTypeId: e.target.value })} data-testid={`${testId}-leave`}><option value="">{balances ? "Choose" : "Loading…"}</option>
        {paid.map((b) => <option key={b.leaveTypeId} value={b.leaveTypeId}>{b.name}{b.requiresBalance && b.availableHours !== null ? ` · ${hoursLabel(b.availableHours)} left` : ""}{unpaid(b) ? " (unpaid for casual staff)" : ""}</option>)}</Select></Field>
        {unpaid(paid.find((b) => b.leaveTypeId === draft.leaveTypeId)) ? <p role="status" className="mt-1 text-sm text-foreground-900" data-testid={`${testId}-unpaid`}>{UNPAID_CASUAL}.</p> : null}</div> : null}
      <ReasonBox rows={2} max={400} label={draft.kind === "other" ? "What happened" : "Reason"} value={draft.reason} onChange={(reason) => put({ reason })} testId={`${testId}-reason`} />
    </div></div> : null}
  </div>;
}

/** What a fix does to one person, before it is saved. */
function PreviewList({ result }: { result: FixResult }) {
  return <ul className="fade-in divide-y divide-background-200 border-y border-background-200 text-sm" data-testid="fix-preview">{result.people.map((p) => <li key={p.profileId} className="py-3" data-ok={p.ok}>
    <div className="flex flex-wrap items-start justify-between gap-x-4"><div className="min-w-0"><p className="font-semibold text-foreground-950">{showName(p.name)}</p><PersonLine profileId={p.profileId} /></div>
      {p.ok && p.before && p.after ? <p className="tabular-nums text-foreground-900">{hoursLabel(p.before.counted)} <i className="ri-arrow-right-line text-foreground-500" aria-label="becomes" /> <b className="font-semibold">{hoursLabel(p.after.counted)}</b></p> : null}</div>
    {p.ok ? p.changes.map((c) => <p key={c} className="mt-1 text-foreground-700">{c}</p>) : <p className="mt-1 flex gap-1.5 font-medium text-foreground-950"><i className="ri-error-warning-line" aria-hidden="true" />{p.error}</p>}</li>)}</ul>;
}

/** The same thing happened to several people on the same day: one answer, a preview of every change, then the save. */
export function FixTogether({ rows, period, onClose, onDone }: { rows: TimesheetRow[]; period: PayPeriod & { ended: boolean }; onClose: () => void; onDone: (saved: FixResult, approved: boolean) => void }) {
  const days = useMemo(() => sharedDays(rows).filter((d) => fixKinds(d.day, period.ended).length), [rows, period.ended]);
  const [picked, setPicked] = useState(() => days[0]?.key ?? "");
  const one = days.find((d) => d.key === picked) ?? days[0], people = rows.filter((r) => one?.people.includes(r.profileId)), first = people[0]?.profileId;
  const [draft, setDraft] = useState<FixDraft>(() => emptyFix(days[0]?.day));
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [result, setResult] = useState<FixResult | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { let on = true; if (first) leaveBalances(first).then((b) => { if (on) setBalances(b.balances.map((x) => ({ ...x, availableHours: null }))); }, () => { if (on) setBalances([]); }); return () => { on = false; }; }, [first]);
  const change = (d: FixDraft) => { setDraft(d); setResult(null); setError(""); };
  const send = async (preview: boolean, ids: string[]) => {
    if (!one) return;
    setBusy(true); setError("");
    try {
      const r = await fixTimesheets(period.id, ids, [toFix(one.day.date, draft, one.day)], period.ended, preview);
      if (!preview && r.people.every((p) => p.ok)) { onDone(r, period.ended); return; }
      if (!preview) { onDone(r, period.ended); setResult({ ...r, people: r.people.filter((p) => !p.ok) }); setBusy(false); return; }
      setResult(r);
    } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be changed."); }
    setBusy(false);
  };
  const good = result?.people.filter((p) => p.ok).map((p) => p.profileId) ?? [], words = one ? fixMissing(draft, one.day) : "a day";
  return <HrDrawer testId="fix-together" title="Fix several people" subtitle={`${rows.length} people chosen. The same answer is used for each of them.`} busy={busy} onClose={onClose}
    footer={result?.preview ? <><Button variant="outline" disabled={busy} onClick={() => setResult(null)}>Change the answer</Button><Button disabled={busy || !good.length} onClick={() => void send(false, good)} data-testid="fix-save">{busy ? "Saving…" : `${period.ended ? "Fix and approve" : "Save for"} ${good.length}`}</Button></>
      : <><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><NeedsButton missing={[words]} disabled={busy} onClick={() => void send(true, people.map((r) => r.profileId))} data-testid="fix-preview-button">{busy ? "Checking…" : "Show every change"}</NeedsButton></>}>
    {!one ? <p className="text-sm text-foreground-700">These people have no day in common that can be fixed together. Open them one by one.</p> : <div className="space-y-5">
      {days.length > 1 ? <div className="max-w-md"><Field label="Day"><Select value={one.key} onChange={(e) => { setPicked(e.target.value); const d = days.find((x) => x.key === e.target.value); change(emptyFix(d?.day)); }} data-testid="fix-day">{days.map((d) => <option key={d.key} value={d.key}>{day(d.day.date)} · {d.day.problem === "punch_out" ? "no punch-out" : d.day.problem === "break" ? "break not ended" : d.day.problem === "absent" ? "nothing on record" : "hours short"} · {d.people.length} {d.people.length === 1 ? "person" : "people"}</option>)}</Select></Field></div> : null}
      <div><h3 className={HEAD}>{day(one.day.date)}</h3><p className="mt-0.5 text-sm text-foreground-700">{one.day.problem === "short" ? "Some hours are missing." : dayProblem(one.day)} {people.map((r) => showName(r.name)).join(", ")}</p></div>
      {result ? null : <FixFields key={one.key} problem={one.day} ended={period.ended} draft={draft} onChange={change} balances={balances} testId="fix-group" />}
      {busy && !result ? <LoadingState variant="list" rows={people.length > 5 ? 5 : people.length} label="Working out every change" /> : null}
      {result ? <div className="space-y-2"><h3 className={HEAD}>{result.preview ? "What will change" : "Not saved"}</h3><PreviewList result={result} />{result.preview ? <p className="text-xs text-foreground-600">Nothing is saved yet. {period.ended ? "Approving confirms the hours. It does not pay anyone." : ""}</p> : null}</div> : null}
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    </div>}
  </HrDrawer>;
}
