// HR-HOURS-DESK / HOURS-BULK-APPROVAL (owner 2026-12-25): Approve hours. One line of controls (the period, its pay date, its state, the next step), then a row per
// person: how much of the expected hours is reached, and Ready, Needs a look or Approved. Everything else is in the person's drawer or comes back with Columns.
// "Approve N ready" approves only who is ready; with nobody ready it becomes "Review N left" and goes through the others one by one.
// rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): screen layout; ready or not, who may approve and when a period locks are checked in the database.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import { AdminError, Button, EmptyState, Field, Select, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import { Modal } from "@/components/hr/HrDrawer";
import HrTable, { type HrColumn } from "@/components/hr/HrTable";
import PersonLine from "@/components/hr/PersonLine";
import { ALERT, Badge, Counts, HoursBar, LINK, Pop, Toolbar } from "@/components/hr/HrUi";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import { LockCheck, UnlockQuestion } from "./PeriodLock";
import TimesheetDrawer, { StateChip } from "./TimesheetDrawer";
import { FixTogether } from "./FixHours";
import { approveTimesheets, correctTime, employeePunches, periodTimesheets, setPeriodStatus, type BulkResult, type EmployeePunches, type MyTeam, type PeriodTimesheets, type PunchKind, type TimesheetRow } from "@/lib/hrmsApi";
import { hoursState, scheduleLabel, sharedDays, waveStep, whyLook, type HoursState } from "@/lib/approveHours";
import { useDataChanged } from "@/lib/liveData";
import { PUNCH_LABEL, fmtDate, fmtRange, hoursLabel, instantToZoned, isoToday, minutesToHm, money, tzAbbrev, zonedToInstant } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { institutionTimeZone } from "@/lib/timeZone";

const KINDS: (PunchKind | "void")[] = ["punch_in", "break_start", "break_end", "punch_out", "void"];
const MORE: { key: string; label: string; value: (r: TimesheetRow) => number | null; text: (r: TimesheetRow) => string }[] = [
  { key: "worked", label: "Worked", value: (r) => Number(r.workedHours), text: (r) => hoursLabel(r.workedHours) }, { key: "breaks", label: "Breaks", value: (r) => r.breakMinutes, text: (r) => minutesToHm(r.breakMinutes) },
  { key: "leave", label: "Leave", value: (r) => Number(r.paidLeaveHours), text: (r) => hoursLabel(r.paidLeaveHours) }, { key: "holidays", label: "Holidays", value: (r) => Number(r.holidayHours), text: (r) => hoursLabel(r.holidayHours) },
  { key: "ordinary", label: "Ordinary", value: (r) => Number(r.ordinaryHours), text: (r) => hoursLabel(r.ordinaryHours) }, { key: "overtime", label: "Overtime", value: (r) => Number(r.overtimeHours), text: (r) => hoursLabel(r.overtimeHours) },
  { key: "gross", label: "Estimate before tax", value: (r) => r.estimatedGross, text: (r) => (r.estimatedGross === null ? "–" : money(r.estimatedGross)) },
];
// with extra columns on, every column has its own width (rem; the classes and WIDE say the same), so none is squeezed under its neighbour
// rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
const WIDE = { pick: 2.5, name: 14, hours: 10, num: 7, status: 12 };
const KEPT = "hours-columns", ORDER: Record<HoursState, number> = { look: 0, ready: 1, running: 2, approved: 3 };
const PERIOD_CHIP = { open: "Open", locked: "Locked", exported: "Sent to Xero" };

export default function TimesheetTable({ team, admin, countsIn, settingsPath, employeePath }: { team: MyTeam; admin: boolean; /** Where the page shows the counts (the line of its tabs). */ countsIn?: HTMLElement | null; /** HR settings › Pay schedule. */ settingsPath?: string; employeePath?: (id: string) => string }) {
  const [params, setParams] = useSearchParams(), navigate = useNavigate(), today = isoToday();
  const put = useCallback((changes: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true }), [setParams]);
  // one list of every period, newest first; the schedule is named only when there are several
  const periods = useMemo(() => team.schedules.flatMap((s) => s.periods.map((p) => ({ ...p, name: `${fmtRange(p.startDate, p.endDate)}${team.schedules.length > 1 ? ` · ${scheduleLabel(s)}` : ""}` }))).sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : a.name.localeCompare(b.name))), [team.schedules]);
  const periodId = useMemo(() => {
    const asked = params.get("period"); if (asked && periods.some((p) => p.id === asked)) return asked;
    // the period that runs today, on the first pay schedule
    const first = team.schedules[0]?.id, mine = periods.filter((p) => p.scheduleId === first);
    return (mine.find((p) => p.startDate <= today && p.endDate >= today) ?? mine.find((p) => p.startDate <= today) ?? mine[mine.length - 1] ?? periods[0])?.id ?? "";
  }, [params, periods, team.schedules, today]);
  const open = params.get("open");
  const [data, setData] = useState<PeriodTimesheets | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const [punches, setPunches] = useState<{ id: string; data: EmployeePunches } | null>(null), [punchesError, setPunchesError] = useState("");
  const [picked, setPicked] = useState<string[]>([]), [together, setTogether] = useState(false), [reviewing, setReviewing] = useState(false);
  const [locking, setLocking] = useState<"lock" | "unlock" | null>(null), [failed, setFailed] = useState<BulkResult["failed"]>([]);
  const [filter, setFilter] = useState(""), [search, setSearch] = useState("");
  const [extras, setExtras] = useState<string[]>(() => { try { return (JSON.parse(localStorage.getItem(KEPT) ?? "[]") as string[]).filter((k) => MORE.some((m) => m.key === k)); } catch { return []; } });
  const [held, setHeld] = useState<Record<string, TimesheetRow>>({}), timers = useRef<number[]>([]); // chips that still change, one after another
  const [correction, setCorrection] = useState<{ profileId: string; supersedes: string | null; kind: PunchKind | "void"; at: string; reason: string } | null>(null), [dialogError, setDialogError] = useState("");
  const toast = useToast(), timezone = data?.timezone ?? institutionTimeZone();

  const wanted = useRef(periodId);
  useEffect(() => { wanted.current = periodId; setPicked([]); setFilter(""); setFailed([]); setHeld({}); }, [periodId]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const load = useCallback(async () => {
    if (!periodId) { setData(null); return; }
    try { const d = await periodTimesheets(periodId); if (wanted.current === periodId) { setData(d); setError(""); } }
    catch (e) { if (wanted.current === periodId) setError(e instanceof Error ? e.message : "The hours could not be loaded."); }
  }, [periodId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const current = data?.period.id === periodId ? data : null, period = current?.period;
  const rows = useMemo(() => current?.employees ?? [], [current]), row = rows.find((r) => r.profileId === open);
  const from = period?.startDate, to = period?.endDate;
  const loadPunches = useCallback(async (profileId: string) => {
    if (!from || !to) return;
    setPunchesError("");
    try { setPunches({ id: profileId, data: await employeePunches(profileId, from, to) }); }
    catch (e) { setPunchesError(e instanceof Error ? e.message : "The punches could not be loaded."); }
  }, [from, to]);
  const hoursKey = row ? `${row.countedHours}|${row.problems.join()}` : ""; // read again when the person or their hours change
  useEffect(() => { if (open && hoursKey) void loadPunches(open); }, [open, hoursKey, loadPunches]);
  const show = (id: string | null) => put({ open: id });
  const close = () => { setReviewing(false); show(null); };

  const isOpen = period?.status === "open", stateOf = (r: TimesheetRow) => hoursState(r);
  const list = useMemo(() => [...rows].sort((a, b) => ORDER[hoursState(a)] - ORDER[hoursState(b)] || showName(a.name).localeCompare(showName(b.name))), [rows]);
  const ready = list.filter((r) => r.canDecide && r.state === "ready"), left = list.filter((r) => r.canDecide && stateOf(r) === "look");
  const count = (s: HoursState) => rows.filter((r) => stateOf(r) === s).length;
  const allApproved = rows.length > 0 && rows.every((r) => r.state === "approved");
  const shown = list.filter((r) => (!filter || stateOf(r) === filter) && `${showName(r.name)} ${r.email} ${r.staffNumber ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const fixable = (r: TimesheetRow) => Boolean(isOpen && r.canDecide && stateOf(r) === "look" && sharedDays([r]).length), canFix = rows.some(fixable), chosen = list.filter((r) => picked.includes(r.profileId) && fixable(r));

  const approveReady = async () => {
    if (!period || busy) return;
    const before = Object.fromEntries(rows.map((r) => [r.profileId, r]));
    setBusy("bulk"); setFailed([]); setError("");
    try {
      const r = await approveTimesheets(period.id, ready.map((x) => x.profileId)), done = new Set(r.approved.map((x) => x.profileId));
      const order = shown.filter((x) => done.has(x.profileId)).map((x) => x.profileId), step = waveStep(order.length);
      setHeld(Object.fromEntries(order.map((id) => [id, before[id]])));
      timers.current = order.map((id, i) => window.setTimeout(() => setHeld((h) => { const n = { ...h }; delete n[id]; return n; }), 60 + i * step));
      setFailed(r.failed);
      if (done.size || r.already.length) toast.show([done.size ? `${done.size} ${done.size === 1 ? "person" : "people"} approved.` : "", r.already.length ? `${r.already.length} already approved.` : ""].filter(Boolean).join(" "));
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be approved."); }
    finally { setBusy(""); }
  };
  const next = (after?: string) => {
    const others = left.filter((r) => r.profileId !== after), at = left.findIndex((r) => r.profileId === after), to = left.slice(at + 1).find((r) => r.profileId !== after) ?? others[0];
    if (to) { setReviewing(true); show(to.profileId); } else close();
  };
  const unlock = async () => {
    if (!period) return;
    setLocking(null); setError("");
    try { await setPeriodStatus(period.id, "open"); toast.show("Period unlocked. The leave it added was taken off the balances."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "The period could not be unlocked."); }
  };
  const saveCorrection = async () => {
    if (!correction) return;
    setBusy("correction"); setDialogError("");
    try {
      await correctTime(correction.profileId, correction.supersedes, correction.kind, correction.kind === "void" ? null : zonedToInstant(correction.at, timezone), correction.reason);
      setCorrection(null); toast.show("Correction saved.");
      await load(); if (open) await loadPunches(open);
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The correction could not be saved."); }
    finally { setBusy(""); }
  };

  if (!team.schedules.length) return <div data-testid="timesheet-no-schedules"><EmptyState icon="ri-calendar-line" title="No pay schedule yet" description={settingsPath ? "Add one in HR settings, then the hours show here." : "HR adds it, then the hours show here."} /></div>;

  const id = (r: TimesheetRow) => r.profileId, more = MORE.filter((m) => extras.includes(m.key));
  // rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
  const minWidth = more.length ? (canFix ? WIDE.pick : 0) + WIDE.name + WIDE.hours + more.length * WIDE.num + WIDE.status : undefined;
  const columns: HrColumn<TimesheetRow>[] = [
    ...(canFix ? [{ key: "pick", label: "Choose", quiet: true, width: "w-10", head: <input type="checkbox" className="h-4 w-4 accent-primary-500" aria-label="Choose everybody who needs a look" title="Choose everybody who needs a look" checked={shown.some(fixable) && shown.filter(fixable).every((r) => picked.includes(id(r)))} onChange={(e) => setPicked(e.target.checked ? shown.filter(fixable).map(id) : [])} data-testid="timesheet-pick-all" />,
      cell: (r: TimesheetRow) => fixable(r) ? <input type="checkbox" className="h-4 w-4 accent-primary-500" aria-label={`Choose ${showName(r.name)}`} checked={picked.includes(id(r))} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, id(r)] : l.filter((x) => x !== id(r))))} data-testid={`timesheet-pick-${id(r)}`} /> : null }] : []),
    { key: "name", label: "Person", width: more.length ? "w-56" : "w-[30%]", sort: (r) => showName(r.name), cell: (r) => <><button type="button" className={LINK} onClick={() => show(id(r))} data-testid={`timesheet-expand-${id(r)}`}>{showName(r.name)}</button><PersonLine text={r.email || (r.staffNumber ? `Staff ID ${r.staffNumber}` : "")} /></> },
    // rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
    { key: "hours", label: "Hours", width: more.length ? "w-40" : undefined, sort: (r) => (Number(r.expectedHours) ? Number(r.reachedHours) / Number(r.expectedHours) : 0), testId: (r) => `timesheet-hours-${id(r)}`, cell: (r) => <HoursBar reached={Number(r.reachedHours)} expected={Number(r.expectedHours)} /> },
    ...more.map((m): HrColumn<TimesheetRow> => ({ key: m.key, label: m.label, num: true, width: "w-28", sort: m.value, testId: (r) => `timesheet-${m.key}-${id(r)}`, cell: m.text })),
    // rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
    { key: "status", label: "Status", width: more.length ? "w-48" : "w-[26%]", sort: (r) => ORDER[stateOf(r)], testId: (r) => `timesheet-approval-${id(r)}`, cell: (r) => { const x = held[id(r)] ?? r, why = whyLook(x); return <><StateChip row={x} />{why.length ? <span className="mt-1 block text-xs text-foreground-600" data-testid={`timesheet-warnings-${id(r)}`}>{why.join(", ").replace(/^./, (c) => c.toUpperCase())}</span> : null}</>; } },
  ];
  const step = !period ? null
    : period.status === "open" ? ready.length ? <Button icon="ri-check-double-line" disabled={busy === "bulk"} onClick={() => void approveReady()} data-testid="approve-ready">{busy === "bulk" ? "Approving…" : `Approve ${ready.length} ready`}</Button>
      : left.length ? <Button icon="ri-arrow-right-line" onClick={() => next()} data-testid="review-left">Review {left.length} left</Button>
      : allApproved && admin && period.ended ? <Button icon="ri-lock-line" onClick={() => setLocking("lock")} data-testid="timesheet-lock">Lock period</Button>
      : rows.length ? <span className="text-sm text-foreground-700" data-testid="hours-nothing-left">{allApproved ? "Everyone is approved" : "Nothing to approve yet"}{!period.ended ? `. Ends ${fmtDate(period.endDate, { day: "numeric", month: "short" })}` : allApproved ? "" : ". Another Admin approves the rest"}</span> : null
    : settingsPath && period.status === "locked" ? <Button variant="outline" icon="ri-upload-2-line" onClick={() => navigate("/admin/staff/xero-export")}>Xero export</Button> : null;
  const menu = [...(admin && period?.status === "open" ? [{ label: "Lock period", icon: "ri-lock-line", onClick: () => setLocking("lock"), testId: "period-menu-lock" }] : []), ...(admin && period?.status === "locked" ? [{ label: "Unlock period", icon: "ri-lock-unlock-line", onClick: () => setLocking("unlock"), testId: "timesheet-unlock" }] : []),
    ...(settingsPath ? [{ label: "Pay schedule", icon: "ri-calendar-schedule-line", onClick: () => navigate(settingsPath), testId: "pay-schedule-link" }] : [])];
  return <div data-testid="timesheet-table">
    <Counts slot={countsIn} active={filter} onPick={setFilter} items={([["look", "Needs a look"], ["ready", "Ready"], ["running", "Period not ended"], ["approved", "Approved"]] as const).map(([key, label]) => ({ key, label, count: count(key) }))} />
    <Toolbar testId="hours-toolbar">
      <div className={`w-full ${team.schedules.length > 1 ? "sm:w-72" : "sm:w-56"}`}><Select aria-label="Pay period" value={periodId} onChange={(e) => { setReviewing(false); put({ period: e.target.value, open: null }); }} data-testid="timesheet-period">{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></div>
      {period ? <div className="flex min-w-0 items-center gap-2 text-sm" data-testid="timesheet-period-status" data-status={period.status}><Badge tone={period.status === "open" ? "muted" : "success"} icon={period.status === "open" ? undefined : "ri-lock-line"}>{PERIOD_CHIP[period.status]}</Badge>
        <span className="leading-tight text-foreground-700" title="Approving confirms the hours. It does not pay anyone.">Pay date {fmtDate(period.payDate, { weekday: "short", day: "numeric", month: "short" })}<span className="block text-xs text-foreground-600">Approving does not pay anyone</span></span></div> : null}
      <div className="flex w-full flex-wrap items-center gap-2 xl:w-auto xl:flex-1 xl:justify-end">
        {rows.length > 8 || search ? <div className="min-w-[8rem] flex-1 sm:max-w-[11rem]"><TextInput type="search" aria-label="Search" placeholder="Search a person" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="hours-search" /></div> : null}
        {chosen.length ? <Button variant="outline" icon="ri-tools-line" onClick={() => setTogether(true)} data-testid="fix-chosen">Fix {chosen.length} together</Button> : null}
        <Pop label="Columns" icon="ri-layout-column-line" testId="hours-columns" align="right"><fieldset className="space-y-1.5"><legend className="mb-1 text-xs text-foreground-600">Also show</legend>{MORE.map((m) => <label key={m.key} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-primary-500" checked={extras.includes(m.key)} onChange={() => setExtras((x) => { const n = x.includes(m.key) ? x.filter((k) => k !== m.key) : [...x, m.key]; try { localStorage.setItem(KEPT, JSON.stringify(n)); } catch { /* private window: not kept */ } return n; })} data-testid={`hours-column-${m.key}`} />{m.label}</label>)}</fieldset></Pop>
        {step}{menu.length ? <MoreMenu label="More for this period" size="md" items={menu} /> : null}</div>
    </Toolbar>
    {error && current ? <p role="alert" className={`mb-3 ${ALERT}`} data-testid="timesheet-error">{error}</p> : null}
    {failed.length ? <div role="alert" className={`mb-3 ${ALERT}`} data-testid="approve-failed"><p className="font-semibold">{failed.length} not approved</p><ul>{failed.map((f) => <li key={f.profileId}>{showName(f.name)}: {f.reason}</li>)}</ul></div> : null}
    {error && !current ? <AdminError compact message={error} onRetry={() => void load()} /> : !current ? (periodId ? <LoadingState variant="table" rows={8} columns={3} label="Loading the hours" /> : null)
      // rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
      : <HrTable testId={rows.length ? undefined : "timesheet-empty"} key={current.period.id} columns={columns} minWidth={minWidth} rows={shown} rowKey={id} rowTestId={(r) => `timesheet-row-${id(r)}`} onOpen={(r) => show(id(r))} selected={(r) => picked.includes(id(r))}
        emptyIcon="ri-team-line" empty={rows.length ? "Nobody matches" : current.scope === "team" ? "None of your team is on this pay schedule" : "Nobody is on this pay schedule"} emptyText={rows.length ? "Change the search or the filter." : "The schedule is chosen in the Payroll form of each employee."} />}

    {row && period ? <TimesheetDrawer row={row} period={period} timezone={timezone} punches={punches?.id === row.profileId ? punches.data : null} punchesError={punchesError} onRetryPunches={() => void loadPunches(row.profileId)} employeePath={employeePath?.(row.profileId)}
      review={reviewing ? { left: left.length, onNext: () => next(row.profileId) } : undefined} onClose={close}
      onSaved={async (text, approved) => { toast.show(text); await load(); if (reviewing && approved) next(row.profileId); }}
      onCorrect={(supersedes, kind, at) => { setDialogError(""); setCorrection({ profileId: row.profileId, supersedes, kind, at: at ? instantToZoned(at, timezone) : instantToZoned(new Date(), timezone), reason: "" }); }} /> : null}
    {together && period && chosen.length ? <FixTogether rows={chosen} period={period} onClose={() => setTogether(false)}
      onDone={(r, approved) => { const good = r.people.filter((p) => p.ok).length; if (good) toast.show(`${good} ${good === 1 ? "person" : "people"} ${approved ? "fixed and approved" : "fixed"}.`); if (good === r.people.length) { setTogether(false); setPicked([]); } void load(); }} /> : null}
    {locking === "lock" && period ? <LockCheck periodId={period.id} onClose={() => setLocking(null)} onDone={(text) => { setLocking(null); toast.show(text); void load(); }} /> : null}
    {locking === "unlock" ? <UnlockQuestion onClose={() => setLocking(null)} onConfirm={() => void unlock()} /> : null}

    <Modal open={correction !== null} title={correction?.supersedes ? (correction.kind === "void" ? "Remove a punch" : "Correct a punch") : "Add a punch"} onClose={() => setCorrection(null)}
      footer={<><Button variant="outline" onClick={() => setCorrection(null)}>Cancel</Button><NeedsButton missing={[correction && correction.kind !== "void" && !correction.at ? "the time" : "", reasonMissing(correction?.reason ?? "")]} disabled={busy === "correction"} onClick={() => void saveCorrection()} data-testid="correction-save">{correction?.kind === "void" ? "Remove" : "Save"}</NeedsButton></>}>
      {correction ? <div className="space-y-3" data-testid="correction-dialog">
        <Field label="Punch"><Select value={correction.kind} onChange={(e) => setCorrection({ ...correction, kind: e.target.value as PunchKind | "void" })} data-testid="correction-kind">
          {KINDS.filter((k) => k !== "void" || correction.supersedes).map((k) => <option key={k} value={k}>{k === "void" ? "Remove" : PUNCH_LABEL[k]}</option>)}
        </Select></Field>
        {correction.kind !== "void" ? <Field label={`Time (${tzAbbrev(correction.at ? zonedToInstant(correction.at, timezone) : new Date(), timezone)})`}>
          <TextInput type="datetime-local" value={correction.at} onChange={(e) => setCorrection({ ...correction, at: e.target.value })} data-testid="correction-at" />
        </Field> : <p className="text-sm text-foreground-700">The punch no longer counts. It stays in the history.</p>}
        <ReasonBox rows={2} value={correction.reason} onChange={(reason) => setCorrection({ ...correction, reason })} testId="correction-reason" />
        {dialogError ? <p role="alert" className={ALERT} data-testid="correction-error">{dialogError}</p> : null}
      </div> : null}
    </Modal>
    <Toast message={toast.message} onDismiss={toast.dismiss} />
  </div>;
}
