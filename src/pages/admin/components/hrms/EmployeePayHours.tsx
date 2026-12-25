import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/hr/HrUi";
import { Button, Card } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { decideTimesheet, employeePayPeriods, type EmployeePayPeriods } from "@/lib/hrmsApi";
import ShiftLine from "@/components/hr/ShiftLine";
import { PayScheduleSelect } from "@/pages/admin/components/hrms/TrainerPayInvoices";

/**
 * EMPLOYEE-PAY-HOURS (owner 2026-12-22): an employee (not a trainer) is paid from their daily punches. Per pay period of their
 * schedule (fortnightly / monthly from the offer): hours worked, paid / unpaid leave (half days included), public holidays,
 * the hours counted for pay and overtime, and the timesheet approval. No invoices.
 */
const h = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} h`;
const d = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const dy = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

export default function EmployeePayHours({ profileId }: { profileId: string }) {
  const [data, setData] = useState<EmployeePayPeriods | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
    try { setData(await employeePayPeriods(profileId)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be loaded."); }
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const approve = async (periodId: string) => {
    setBusy(periodId);
    // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
    try { await decideTimesheet(periodId, profileId, "approved"); await load(); } catch (e) { setError(e instanceof Error ? e.message : "The timesheet could not be approved."); } finally { setBusy(""); }
  };

    // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  return (
    <Card className="p-5" data-testid="employee-pay-hours">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
        <h2 className="font-heading text-base font-bold text-foreground-950">Hours</h2>
        {data ? <PayScheduleSelect profileId={profileId} data={data} onSaved={load} onError={setError} /> : null}
      </div>
      {error ? <p role="alert" className="mb-3 text-sm text-foreground-950">{error}</p> : null}
      {!data ? (!error ? <p className="text-sm text-foreground-500">Loading…</p> : null)
        // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
        : !data.schedule ? <p className="text-sm text-foreground-600">Choose a pay schedule (fortnightly or monthly) to see hours by pay period. Pay details are added under Offer and pay.</p>
        // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
        : !data.periods.length ? <p className="text-sm text-foreground-600">No pay period has started yet on the {data.schedule.name.toLowerCase()} schedule.</p>
        : (
        <ul className="divide-y divide-background-200 overflow-hidden rounded-md border border-background-200">
          {data.periods.map((p) => {
            const s = p.summary;
            // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
            const approved = s.approval?.status === "approved";
            const leave = s.paidLeaveHours + s.unpaidLeaveHours;
            const expanded = open === p.id;
              // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
            return (
              <li key={p.id} className={`px-3 py-2.5 ${approved ? "border-l-4 border-l-emerald-500 bg-background-100/60" : "border-l-4 border-l-transparent"}`} data-testid={`employee-pay-period-${p.startDate}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground-950">{d(p.startDate)} – {dy(p.endDate)}{p.current ? <span className="ml-2 text-2xs font-bold uppercase tracking-wide text-foreground-950">Current</span> : null}</p>
                    <p className="text-xs tabular-nums text-foreground-600">
                      {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
                      {h(s.workedHours)} worked{leave ? ` · ${h(leave)} leave` : ""}{s.holidayHours ? ` · ${h(s.holidayHours)} holiday` : ""} · <strong className="text-foreground-900">{h(s.countedHours)} for pay</strong>
                      {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
                      {s.overtimeHours ? <span className="text-foreground-950"> · {h(s.overtimeHours)} over</span> : null}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): the approval state of the period's timesheet; display only. */}
                    {approved ? <Badge tone="success">Approved</Badge> : s.openShifts || s.flags.length ? <Badge tone="warn">Needs a fix</Badge> : s.approval?.status === "rejected" ? <Badge tone="primary">Rejected</Badge> : null}
                    {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): approve as on Timesheets (no open shift or missing punch; not your own); the database checks it. */}
                    {data.canDecide && !approved && s.approvable && (s.workedHours > 0 || leave > 0) ? <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => void approve(p.id)}>{busy === p.id ? "Approving…" : "Approve"}</Button> : null}
                    <Button size="sm" variant="ghost" icon={expanded ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-label={expanded ? "Hide days" : "Show days"} onClick={() => setOpen(expanded ? null : p.id)} />
                  </div>
                </div>
                {expanded ? (
                  <ul className="mt-2 space-y-1 border-t border-background-200 pt-2">
                    {s.shifts.map((sh) => <li key={sh.eventIds.join("-")}><ShiftLine shift={sh} timezone={data.timezone} /></li>)}
                    {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
                    {s.leave.map((l) => <li key={`${l.requestId}-${l.day}`} className="text-sm text-foreground-800">{d(l.day)}: {l.name} · {h(l.hours)}{l.isPaid ? "" : " (unpaid)"}</li>)}
                    {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
                    {s.holidays.map((x) => <li key={`${x.day}-${x.name}`} className="text-sm text-foreground-800">{d(x.day)}: {x.name} · {h(x.hours)}</li>)}
                    {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
                    {!s.shifts.length && !s.leave.length && !s.holidays.length ? <li className="text-sm text-foreground-500">No punches or leave in this period.</li> : null}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
