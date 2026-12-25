// HR-PORTAL-TIDY (owner 2026-12-25): one person's hours of a pay period: figures, warnings, each day with its punches, breaks, leave and holidays, what was corrected, and the decision.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; the figures and who may decide come from the database.
import HrDrawer from "@/components/hr/HrDrawer";
import { Badge, HEAD } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { AdminError, Button } from "@/pages/admin/components/ui";
import { hoursDays, hoursWarnings } from "@/lib/approveHours";
import type { EmployeePunches, PayPeriod, PunchKind, TimesheetRow } from "@/lib/hrmsApi";
import { PUNCH_LABEL, fmtDate, fmtDateTime, fmtRange, fmtTime, hoursLabel, minutesToHm, money, tzAbbrev } from "@/lib/hrTime";
import { showName } from "@/lib/personName";

export function ApprovalChip({ row }: { row: TimesheetRow }) {
  const s = row.approval?.status;
  return <Badge tone={s === "approved" ? "success" : s === "rejected" ? "primary" : "muted"}>{s === "approved" ? "Approved" : s === "rejected" ? "Rejected" : "Waiting"}</Badge>;
}
function Figure({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return <div className="min-w-0" data-testid={testId}><dt className="text-xs text-foreground-600">{label}</dt><dd className="text-sm font-semibold tabular-nums text-foreground-950">{value}{hint ? <span className="block text-xs font-normal text-foreground-600">{hint}</span> : null}</dd></div>;
}
const ICON = "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-foreground-500 transition-colors duration-150 hover:bg-background-200 hover:text-foreground-900";

export default function TimesheetDrawer({ row, period, timezone, punches, punchesError, onRetryPunches, busy, onClose, onDecide, onCorrect }: {
  row: TimesheetRow; period: PayPeriod; timezone: string; punches: EmployeePunches | null; punchesError: string; onRetryPunches: () => void; busy: boolean;
  onClose: () => void; onDecide: (kind: "approved" | "rejected") => void; onCorrect: (supersedes: string | null, kind: PunchKind | "void", at: string | null) => void;
}) {
  const canChange = period.status !== "exported", canCorrect = period.status === "open" && row.canDecide, id = row.profileId;
  const warnings = hoursWarnings(row), days = hoursDays(row, punches?.events ?? []), zone = (at: string) => tzAbbrev(at, timezone);
  const replaced = new Map((punches?.events ?? []).map((e) => [e.id, e])), corrections = (punches?.events ?? []).filter((e) => e.source === "correction").sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1));
  const approved = row.approval?.status === "approved", rejected = row.approval?.status === "rejected";
  return <HrDrawer testId={`timesheet-detail-${id}`} title={showName(row.name)} status={<ApprovalChip row={row} />} onClose={onClose}
    subtitle={<>{fmtRange(period.startDate, period.endDate)}{row.jobTitle ? ` · ${row.jobTitle}` : ""}{row.managerName ? ` · Reports to ${showName(row.managerName)}` : ""}</>}
    footer={row.canDecide && canChange && !(approved && rejected) ? <>
      {!rejected ? <Button variant="outline" icon="ri-close-line" disabled={busy} onClick={() => onDecide("rejected")} data-testid={`timesheet-reject-${id}`}>Reject</Button> : null}
      {!approved ? <Button icon="ri-check-line" disabled={busy || !row.approvable} title={row.approvable ? undefined : "Correct the missing time first"} onClick={() => onDecide("approved")} data-testid={`timesheet-approve-${id}`}>Approve</Button> : null}</> : undefined}>
    <div className="space-y-6">
      {warnings.length ? <ul className="space-y-1 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900" data-testid="timesheet-warnings">{warnings.map((w) => <li key={w.key} className="flex gap-2"><i className="ri-error-warning-line" aria-hidden="true" />{w.text}{w.blocks ? ". Correct it before approving." : ""}</li>)}</ul> : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Figure label="Worked" value={hoursLabel(row.workedHours)} /><Figure label="Breaks" value={minutesToHm(row.breakMinutes)} />
        <Figure label="Leave" value={hoursLabel(row.paidLeaveHours)} hint={Number(row.unpaidLeaveHours) ? `+${hoursLabel(row.unpaidLeaveHours)} unpaid` : undefined} />
        <Figure label="Public holidays" value={hoursLabel(row.holidayHours)} hint={Number(row.unpaidHolidayHours) ? `+${hoursLabel(row.unpaidHolidayHours)} unpaid` : undefined} />
        <Figure label="Ordinary hours" value={hoursLabel(row.ordinaryHours)} /><Figure label="Overtime" value={hoursLabel(row.overtimeHours)} />
        <Figure label="Estimate before tax" value={row.estimatedGross === null ? "–" : money(row.estimatedGross)} hint={row.hasPaySetup ? undefined : "No pay setup"} />
      </dl>
      <section>
        <div className="flex items-center justify-between gap-2"><h3 className={HEAD}>Days</h3>{canCorrect ? <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => onCorrect(null, "punch_in", null)} data-testid="timesheet-add-punch">Add a punch</Button> : null}</div>
        {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
        {!punches && punchesError ? <AdminError compact message={punchesError} onRetry={onRetryPunches} /> : !punches ? <LoadingState variant="list" rows={4} label="Loading punches" /> : !days.length ? <p className="mt-2 text-sm text-foreground-600">Nothing on record in this period.</p>
          : <ol className="fade-in mt-2 divide-y divide-background-200 border-y border-background-200" data-testid="punch-list">{days.map((d) => { const worked = d.shifts.reduce((t, s) => t + s.workedMinutes, 0), rest = d.shifts.reduce((t, s) => t + s.breakMinutes, 0), open = d.shifts.some((s) => s.isOpen);
            return <li key={d.date} className="py-3" data-testid={`timesheet-day-${d.date}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><p className="text-sm font-semibold text-foreground-950">{fmtDate(d.date)}</p>
                <p className="text-sm tabular-nums text-foreground-700">{d.shifts.length ? <>{open ? "No punch out" : `${minutesToHm(worked)} worked`}{rest ? ` · ${minutesToHm(rest)} break` : ""}</> : null}</p></div>
              {d.holidays.map((h) => <p key={h.name} className="mt-1 flex items-center gap-1.5 text-sm text-foreground-800"><i className="ri-sun-line text-foreground-500" aria-hidden="true" />{h.name} · {hoursLabel(h.hours)}{h.isPaid ? "" : " unpaid"}{d.shifts.length ? " · Worked on public holiday" : ""}</p>)}
              {d.leave.map((l) => <p key={l.requestId} className="mt-1 flex items-center gap-1.5 text-sm text-foreground-800"><i className="ri-suitcase-line text-foreground-500" aria-hidden="true" />{l.name} · {hoursLabel(l.hours)}{l.isPaid ? "" : " unpaid"}</p>)}
              {d.events.length ? <ul className="mt-1">{d.events.map((e) => <li key={e.id} className="flex items-center gap-2 text-sm text-foreground-800" data-testid={`punch-${e.id}`}>
                <span className="w-32 shrink-0 tabular-nums">{fmtTime(e.at, timezone)} <span className="text-xs text-foreground-500">{zone(e.at)}</span></span><span className="min-w-0 flex-1">{PUNCH_LABEL[e.kind]}{e.source === "correction" ? <span className="text-xs text-foreground-600"> · corrected</span> : null}</span>
                {canCorrect ? <span className="flex"><button type="button" className={ICON} title="Correct this time" aria-label={`Correct ${PUNCH_LABEL[e.kind].toLowerCase()} ${fmtTime(e.at, timezone)}`} onClick={() => onCorrect(e.id, e.kind as PunchKind, e.at)} data-testid={`punch-correct-${e.id}`}><i className="ri-edit-line" aria-hidden="true" /></button>
                  <button type="button" className={ICON} title="Remove this punch" aria-label={`Remove ${PUNCH_LABEL[e.kind].toLowerCase()} ${fmtTime(e.at, timezone)}`} onClick={() => onCorrect(e.id, "void", e.at)} data-testid={`punch-void-${e.id}`}><i className="ri-delete-bin-line" aria-hidden="true" /></button></span> : <span className="h-8" />}</li>)}</ul> : null}
            </li>; })}</ol>}
      </section>
      {corrections.length || row.approval ? <section data-testid="timesheet-history"><h3 className={HEAD}>History</h3><ul className="mt-2 space-y-2 text-sm text-foreground-800">
        {row.approval ? <li><b className="font-medium">{approved ? "Approved" : "Rejected"}</b> {fmtDateTime(row.approval.decidedAt, timezone)}{row.approval.decidedByName ? ` by ${showName(row.approval.decidedByName)}` : ""}{row.approval.note ? <span className="block text-foreground-600">{row.approval.note}</span> : null}</li> : null}
        {corrections.map((c) => { const was = c.supersedes ? replaced.get(c.supersedes) : undefined;
          return <li key={c.id}><b className="font-medium">{c.kind === "void" ? "Removed" : was ? "Corrected" : "Added"}</b> {was ? `${PUNCH_LABEL[was.kind]} ${fmtDateTime(was.at, timezone)}` : ""}{was && c.kind !== "void" ? " to " : ""}{c.kind !== "void" ? `${was && was.kind === c.kind ? "" : `${PUNCH_LABEL[c.kind]} `}${fmtDateTime(c.at, timezone)}` : ""}<span className="block text-foreground-600">{c.reason} · {fmtDateTime(c.recordedAt, timezone)}</span></li>; })}</ul></section> : null}
    </div>
  </HrDrawer>;
}
