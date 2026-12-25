import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import { AdminError, Button, EmptyState, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import { Modal } from "@/components/hr/HrDrawer";
import HrTable, { type HrColumn } from "@/components/hr/HrTable";
import { ALERT, Badge, LINK } from "@/components/hr/HrUi";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import PeriodPicker from "./PeriodPicker";
import { LockCheck, UnlockQuestion } from "./PeriodLock";
import TimesheetDrawer, { ApprovalChip } from "./TimesheetDrawer";
import {
  correctTime, decideTimesheet, employeePunches, periodTimesheets, setPeriodStatus,
  type EmployeePunches, type MyTeam, type PayPeriod, type PeriodTimesheets, type PunchKind, type TimesheetRow,
} from "@/lib/hrmsApi";
import { hoursWarnings, periodSteps } from "@/lib/approveHours";
import { PUNCH_LABEL, fmtDate, fmtRange, hoursLabel, instantToZoned, isoToday, money, tzAbbrev, zonedToInstant } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { institutionTimeZone } from "@/lib/timeZone";

const KINDS: (PunchKind | "void")[] = ["punch_in", "break_start", "break_end", "punch_out", "void"];
const total = (rows: TimesheetRow[], key: "workedHours" | "paidLeaveHours" | "holidayHours" | "overtimeHours") => rows.reduce((t, r) => t + Number(r[key]), 0);

/** Open > Approved > Locked > Ready for Xero, and what approving does not do. */
function Steps({ period, rows }: { period: PayPeriod; rows: TimesheetRow[] }) {
  return <ol className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm" aria-label="Steps of this pay period" data-testid="period-steps">
    {periodSteps(period, rows).map((s, i) => <li key={i} aria-current={s.state === "current" ? "step" : undefined} data-state={s.state} className="flex items-center gap-2">
      {i ? <i className="ri-arrow-right-s-line text-foreground-400" aria-hidden="true" /> : null}
      <span className={`inline-flex items-center gap-1.5 transition-colors duration-200 ${s.state === "current" ? "font-semibold text-primary-800" : s.state === "done" ? "text-foreground-900" : "text-foreground-500"}`}>
        {s.state === "done" ? <i className="ri-check-line" aria-hidden="true" /> : <span aria-hidden="true" className={`h-2 w-2 rounded-full ${s.state === "current" ? "bg-primary-500" : "border border-foreground-400"}`} />}
        {s.label}{s.hint && s.state !== "todo" ? <span className="text-xs font-normal text-foreground-600">{s.hint}</span> : null}</span></li>)}
  </ol>;
}

/**
 * Approve hours: one pay period, a row per person (worked, leave, holidays, ordinary, overtime, estimate, warnings, decision). A row opens the person's days with
 * corrections, Approve and Reject; several people can be ticked and approved together; HR locks and unlocks the period. Managers
 * get the same table for their reports (the server scopes the rows).
 */
export default function TimesheetTable({ team, admin, initialPeriodId, settingsPath }: { team: MyTeam; admin: boolean; initialPeriodId?: string; /** HR settings › Pay schedule. */ settingsPath?: string }) {
  const schedules = team.schedules;
  const today = isoToday();
  const defaultPeriod = useCallback((scheduleId: string): string => {
    const s = schedules.find((x) => x.id === scheduleId);
    const periods = s?.periods ?? [];
    return (periods.find((p) => p.startDate <= today && p.endDate >= today) ?? [...periods].sort((a, b) => (a.startDate < b.startDate ? 1 : -1)).find((p) => p.startDate <= today) ?? periods[0])?.id ?? "";
  }, [schedules, today]);
  const initial = initialPeriodId ? schedules.find((s) => s.periods.some((p) => p.id === initialPeriodId)) : undefined;
  const [scheduleId, setScheduleId] = useState(initial?.id ?? schedules[0]?.id ?? "");
  const [periodId, setPeriodId] = useState(initialPeriodId ?? defaultPeriod(schedules[0]?.id ?? ""));
  const [data, setData] = useState<PeriodTimesheets | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [punches, setPunches] = useState<EmployeePunches | null>(null);
  const [punchesError, setPunchesError] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [together, setTogether] = useState(false);
  const [locking, setLocking] = useState<"lock" | "unlock" | null>(null);
  const [decision, setDecision] = useState<{ row: TimesheetRow; kind: "approved" | "rejected" } | null>(null);
  const [note, setNote] = useState("");
  const [correction, setCorrection] = useState<{ profileId: string; supersedes: string | null; kind: PunchKind | "void"; at: string; reason: string } | null>(null);
  const [dialogError, setDialogError] = useState("");
  const toast = useToast();
  const timezone = data?.timezone ?? institutionTimeZone();

  const load = useCallback(async () => {
    if (!periodId) { setData(null); return; }
    try { setError(""); setData(await periodTimesheets(periodId)); }
    catch (e) { setError(e instanceof Error ? e.message : "The hours could not be loaded."); }
  }, [periodId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const current = data?.period.id === periodId ? data : null;
  const period: PayPeriod | undefined = current?.period ?? schedules.flatMap((s) => s.periods).find((p) => p.id === periodId);
  const rows = useMemo(() => current?.employees ?? [], [current]), row = rows.find((r) => r.profileId === open);
  const from = period?.startDate, to = period?.endDate;
  const loadPunches = useCallback(async (profileId: string) => {
    if (!from || !to) return;
    setPunchesError("");
    try { setPunches(await employeePunches(profileId, from, to)); }
    catch (e) { setPunchesError(e instanceof Error ? e.message : "The punches could not be loaded."); }
  }, [from, to]);
  const show = (profileId: string) => { setOpen(profileId); setPunches(null); setPunchesError(""); void loadPunches(profileId); };
  const change = (id: string) => { setPeriodId(id); setOpen(null); setPicked([]); };

  const canApprove = (r: TimesheetRow) => r.canDecide && r.approvable && r.approval?.status !== "approved" && period?.status !== "exported";
  const chosen = rows.filter((r) => picked.includes(r.profileId) && canApprove(r)), clean = rows.filter((r) => canApprove(r) && !hoursWarnings(r).length);
  const decide = async () => {
    if (!decision || !period) return;
    setBusy(decision.row.profileId); setDialogError("");
    try {
      await decideTimesheet(period.id, decision.row.profileId, decision.kind, note);
      setDecision(null); setNote("");
      toast.show(`${showName(decision.row.name)}: hours ${decision.kind}.`);
      await load();
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The decision could not be saved."); }
    finally { setBusy(""); }
  };
  const approveChosen = async () => {
    if (!period) return;
    setBusy("together"); setDialogError("");
    let done = 0;
    const failed: string[] = [];
    for (const r of chosen) {
      try { await decideTimesheet(period.id, r.profileId, "approved", note); done += 1; }
      catch (e) { failed.push(`${showName(r.name)}: ${e instanceof Error ? e.message : "not saved"}`); }
    }
    await load(); setBusy("");
    if (done) toast.show(`${done} ${done === 1 ? "person" : "people"} approved.`);
    if (failed.length) { setDialogError(failed.join(" ")); return; }
    setTogether(false); setPicked([]); setNote("");
  };
  const unlock = async () => {
    if (!period) return;
    setLocking(null); setError("");
    try { await setPeriodStatus(period.id, "open"); toast.show("Period unlocked. Its leave was taken off the balances."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "The period could not be unlocked."); }
  };
  const saveCorrection = async () => {
    if (!correction) return;
    setBusy("correction"); setDialogError("");
    try {
      const at = correction.kind === "void" ? null : zonedToInstant(correction.at, timezone);
      await correctTime(correction.profileId, correction.supersedes, correction.kind, at, correction.reason);
      setCorrection(null);
      toast.show("Correction saved.");
      await load();
      if (open) await loadPunches(open);
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The correction could not be saved."); }
    finally { setBusy(""); }
  };
  const ask = (r: TimesheetRow, kind: "approved" | "rejected") => { setDecision({ row: r, kind }); setNote(""); setDialogError(""); };

  if (!schedules.length) return <div className="rounded-card border border-background-200 bg-background-50" data-testid="timesheet-no-schedules"><EmptyState icon="ri-calendar-line" title="No pay schedule yet" description={settingsPath ? "Add one in HR settings, then the hours show here." : "HR adds it, then the hours show here."} /></div>;

  const id = (r: TimesheetRow) => r.profileId, selectable = period?.status !== "exported" && rows.some(canApprove);
  const columns: HrColumn<TimesheetRow>[] = [
    ...(selectable ? [{ key: "pick", label: "Choose", quiet: true, width: "w-10", head: <input type="checkbox" className="h-4 w-4 accent-primary-500" aria-label="Choose everybody without a warning" title="Choose everybody without a warning" disabled={!clean.length} checked={clean.length > 0 && clean.every((r) => picked.includes(id(r)))} onChange={(e) => setPicked(e.target.checked ? clean.map(id) : [])} data-testid="timesheet-pick-all" />,
      cell: (r: TimesheetRow) => canApprove(r) ? <input type="checkbox" className="h-4 w-4 accent-primary-500" aria-label={`Choose ${showName(r.name)}`} checked={picked.includes(id(r))} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, id(r)] : l.filter((x) => x !== id(r))))} data-testid={`timesheet-pick-${id(r)}`} /> : null }] : []),
    { key: "name", label: "Person", width: "w-[18%]", sort: (r) => showName(r.name), cell: (r) => <><button type="button" className={LINK} onClick={() => show(id(r))} data-testid={`timesheet-expand-${id(r)}`}>{showName(r.name)}</button><p className="text-xs text-foreground-600">{r.jobTitle}</p></> },
    { key: "worked", label: "Worked", num: true, width: "w-24", sort: (r) => Number(r.workedHours), testId: (r) => `timesheet-worked-${id(r)}`, cell: (r) => hoursLabel(r.workedHours) },
    { key: "leave", label: "Leave", num: true, width: "w-24", sort: (r) => Number(r.paidLeaveHours), testId: (r) => `timesheet-leave-${id(r)}`, cell: (r) => <>{hoursLabel(r.paidLeaveHours)}{Number(r.unpaidLeaveHours) ? <span className="block text-xs text-foreground-600">+{hoursLabel(r.unpaidLeaveHours)} unpaid</span> : null}</> },
    { key: "holidays", label: "Holidays", num: true, width: "w-24", extra: true, sort: (r) => Number(r.holidayHours), testId: (r) => `timesheet-holiday-${id(r)}`, cell: (r) => <>{hoursLabel(r.holidayHours)}{Number(r.unpaidHolidayHours) ? <span className="block text-xs text-foreground-600">+{hoursLabel(r.unpaidHolidayHours)} unpaid</span> : null}</> },
    { key: "ordinary", label: "Ordinary", num: true, width: "w-24", extra: true, sort: (r) => Number(r.ordinaryHours), cell: (r) => hoursLabel(r.ordinaryHours) },
    { key: "overtime", label: "Overtime", num: true, width: "w-24", sort: (r) => Number(r.overtimeHours), testId: (r) => `timesheet-overtime-${id(r)}`, cell: (r) => hoursLabel(r.overtimeHours) },
    { key: "gross", label: "Estimate before tax", num: true, width: "w-28", extra: true, sort: (r) => r.estimatedGross, cell: (r) => (r.estimatedGross === null ? "–" : money(r.estimatedGross)) },
    { key: "warnings", label: "Warnings", width: "w-[17%]", sort: (r) => hoursWarnings(r).length, cell: (r) => { const w = hoursWarnings(r); return w.length || !r.hasPaySetup ? <span className="flex flex-col items-start gap-1" data-testid={`timesheet-warnings-${id(r)}`}>{w.map((x) => <Badge key={x.key} tone={x.blocks ? "primary" : "warn"}>{x.text}</Badge>)}{r.hasPaySetup ? null : <Badge tone="warn">No pay setup</Badge>}</span> : "–"; } },
    { key: "status", label: "Status", width: "w-28", sort: (r) => r.approval?.status ?? "waiting", testId: (r) => `timesheet-approval-${id(r)}`, cell: (r) => <ApprovalChip row={r} /> },
    { key: "menu", label: "Actions", quiet: true, width: "w-12", cell: (r) => <MoreMenu label={`Actions for ${showName(r.name)}`} items={[{ label: "Open", icon: "ri-eye-line", onClick: () => show(id(r)) },
      ...(r.canDecide && period?.status !== "exported" ? [...(r.approval?.status !== "approved" ? [{ label: "Approve", icon: "ri-check-line", disabled: !r.approvable, title: r.approvable ? undefined : "Correct the missing time first", onClick: () => ask(r, "approved"), testId: `timesheet-menu-approve-${id(r)}` }] : []),
        ...(r.approval?.status !== "rejected" ? [{ label: "Reject", icon: "ri-close-line", onClick: () => ask(r, "rejected"), testId: `timesheet-menu-reject-${id(r)}` }] : [])] : [])]} /> },
  ];
  const allApproved = rows.length > 0 && rows.every((r) => r.approval?.status === "approved");
  return (
    <div className="space-y-4" data-testid="timesheet-table">
      <section className="rounded-card border border-background-200 bg-background-50 p-4" data-content>
        <PeriodPicker schedules={schedules} scheduleId={scheduleId} periodId={periodId} testId="timesheet"
          onSchedule={(s) => { setScheduleId(s); change(defaultPeriod(s)); }} onPeriod={change} />
        {period ? <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm" data-testid="timesheet-period-status" data-status={period.status}>
              {[["Period", fmtRange(period.startDate, period.endDate)], ["Pay date", fmtDate(period.payDate)], ...(current ? [["People", String(rows.length)], ["Worked", hoursLabel(total(rows, "workedHours"))], ["Leave", hoursLabel(total(rows, "paidLeaveHours"))], ["Holidays", hoursLabel(total(rows, "holidayHours"))], ["Overtime", hoursLabel(total(rows, "overtimeHours"))]] : [])].map(([k, v]) => <div key={k}><dt className="text-xs text-foreground-600">{k}</dt><dd className="font-semibold tabular-nums text-foreground-950">{v}</dd></div>)}
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              {settingsPath ? <Link to={settingsPath} className="text-sm font-medium text-foreground-700 underline underline-offset-2 hover:text-foreground-950" data-testid="pay-schedule-link">Pay schedule</Link> : null}
              {admin && period.status === "open" ? <Button size="sm" icon="ri-lock-line" variant={allApproved ? "primary" : "outline"} onClick={() => setLocking("lock")} data-testid="timesheet-lock">Lock period</Button> : null}
              {admin && period.status === "locked" ? <Button size="sm" icon="ri-lock-unlock-line" variant="outline" onClick={() => setLocking("unlock")} data-testid="timesheet-unlock">Unlock period</Button> : null}
              {selectable ? <Button size="sm" icon="ri-check-line" disabled={!chosen.length} onClick={() => { setTogether(true); setNote(""); setDialogError(""); }} data-testid="timesheet-approve-selected">Approve selected{chosen.length ? ` (${chosen.length})` : ""}</Button> : null}
            </div>
          </div>
          {current ? <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-background-200 pt-3"><Steps period={period} rows={rows} /><p className="text-xs text-foreground-600">Approving confirms the hours. It does not pay anyone.</p></div> : null}
        </div> : null}
      </section>
      {error && current ? <p role="alert" className={ALERT} data-testid="timesheet-error">{error}</p> : null}
      {error && !current ? <AdminError compact message={error} onRetry={() => void load()} /> : !current ? (periodId ? <LoadingState variant="table" label="Loading the hours" /> : null)
        : <HrTable testId={rows.length ? undefined : "timesheet-empty"} key={current.period.id} columns={columns} rows={rows} rowKey={id} rowTestId={(r) => `timesheet-row-${id(r)}`} onOpen={(r) => show(id(r))} selected={(r) => picked.includes(id(r))}
          emptyIcon="ri-team-line" empty={current.scope === "team" ? "None of your team is on this pay schedule" : "Nobody is on this pay schedule"} emptyText="The schedule is chosen in the Pay setup of each employee." />}

      {row && period ? <TimesheetDrawer row={row} period={period} timezone={timezone} punches={punches} punchesError={punchesError} onRetryPunches={() => void loadPunches(row.profileId)} busy={busy === row.profileId} onClose={() => { setOpen(null); setPunches(null); }}
        onDecide={(kind) => ask(row, kind)} onCorrect={(supersedes, kind, at) => { setDialogError(""); setCorrection({ profileId: row.profileId, supersedes, kind, at: at ? instantToZoned(at, timezone) : instantToZoned(new Date(), timezone), reason: "" }); }} /> : null}

      {locking === "lock" && period ? <LockCheck periodId={period.id} onClose={() => setLocking(null)} onDone={(text) => { setLocking(null); toast.show(text); void load(); }} /> : null}
      {locking === "unlock" ? <UnlockQuestion onClose={() => setLocking(null)} onConfirm={() => void unlock()} /> : null}

      <Modal open={together} title={`Approve ${chosen.length} ${chosen.length === 1 ? "person" : "people"}`} onClose={() => setTogether(false)}
        footer={<><Button variant="outline" onClick={() => setTogether(false)}>Cancel</Button><Button icon="ri-check-line" disabled={busy === "together" || !chosen.length} onClick={() => void approveChosen()} data-testid="approve-selected-confirm">{busy === "together" ? "Approving…" : "Approve"}</Button></>}>
        <div className="space-y-4" data-testid="approve-selected-dialog">
          <ul className="divide-y divide-background-200 text-sm">{chosen.map((r) => <li key={id(r)} className="py-2"><div className="flex justify-between gap-3"><span className="font-medium text-foreground-950">{showName(r.name)}</span><span className="tabular-nums text-foreground-800">{hoursLabel(r.countedHours)}</span></div>
            {hoursWarnings(r).map((w) => <p key={w.key} className="text-xs text-primary-800">{w.text}</p>)}</li>)}</ul>
          <Field label="Note (optional)"><TextArea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {dialogError ? <p role="alert" className={ALERT}>{dialogError}</p> : null}
        </div>
      </Modal>

      <Modal open={decision !== null} title={decision?.kind === "approved" ? "Approve hours" : "Reject hours"} onClose={() => setDecision(null)}
        footer={<><Button variant="outline" onClick={() => setDecision(null)}>Cancel</Button><NeedsButton missing={decision?.kind === "rejected" ? [reasonMissing(note)] : []} disabled={Boolean(busy)} onClick={() => void decide()} data-testid="decision-confirm">{decision?.kind === "approved" ? "Approve" : "Reject"}</NeedsButton></>}>
        {decision ? (
          <div className="space-y-3" data-testid="decision-dialog">
            <p className="text-sm text-foreground-800"><b className="font-semibold">{showName(decision.row.name)}</b>: {hoursLabel(decision.row.workedHours)} worked, {hoursLabel(decision.row.paidLeaveHours)} paid leave, {hoursLabel(decision.row.holidayHours)} paid holidays, {hoursLabel(decision.row.overtimeHours)} overtime.</p>
            {decision.kind === "approved" ? hoursWarnings(decision.row).map((w) => <p key={w.key} className="text-sm text-primary-800">{w.text}</p>) : null}
            {decision.kind === "rejected" ? <ReasonBox value={note} onChange={setNote} hint="They see this" testId="decision-note" /> : <Field label="Note (optional)"><TextArea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="decision-note" /></Field>}
            {dialogError ? <p role="alert" className={ALERT}>{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>

      <Modal open={correction !== null} title={correction?.supersedes ? (correction.kind === "void" ? "Remove a punch" : "Correct a punch") : "Add a punch"} onClose={() => setCorrection(null)}
        footer={<><Button variant="outline" onClick={() => setCorrection(null)}>Cancel</Button><NeedsButton missing={[correction && correction.kind !== "void" && !correction.at ? "the time" : "", reasonMissing(correction?.reason ?? "")]} disabled={busy === "correction"} onClick={() => void saveCorrection()} data-testid="correction-save">{correction?.kind === "void" ? "Remove" : "Save"}</NeedsButton></>}>
        {correction ? (
          <div className="space-y-3" data-testid="correction-dialog">
            <Field label="Punch"><Select value={correction.kind} onChange={(e) => setCorrection({ ...correction, kind: e.target.value as PunchKind | "void" })} data-testid="correction-kind">
              {KINDS.filter((k) => k !== "void" || correction.supersedes).map((k) => <option key={k} value={k}>{k === "void" ? "Remove" : PUNCH_LABEL[k]}</option>)}
            </Select></Field>
            {correction.kind !== "void" ? (
              <Field label={`Time (${tzAbbrev(correction.at ? zonedToInstant(correction.at, timezone) : new Date(), timezone)})`}>
                <TextInput type="datetime-local" value={correction.at} onChange={(e) => setCorrection({ ...correction, at: e.target.value })} data-testid="correction-at" />
              </Field>
            ) : <p className="text-sm text-foreground-700">The punch no longer counts. It stays in the history.</p>}
            <ReasonBox rows={2} value={correction.reason} onChange={(reason) => setCorrection({ ...correction, reason })} testId="correction-reason" />
            {dialogError ? <p role="alert" className={ALERT} data-testid="correction-error">{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
      <Toast message={toast.message} onDismiss={toast.dismiss} />
    </div>
  );
}
