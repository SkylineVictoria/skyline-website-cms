import { useDataChanged } from "@/lib/liveData";
import HrDrawer, { ConfirmDialog } from "@/components/hr/HrDrawer";
import { ALERT, Badge, HEAD, LINK, NOTICE, Saved } from "@/components/hr/HrUi";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";

import { cancelLeave, myLeave, requestLeaveWithClasses, type MyLeave as MyLeaveData } from "@/lib/hrmsApi";
import { supabase } from "@/pages/admin/lib/supabase";
import LeaveClassMoves, { type LeaveClass, type LeaveClassMove } from "@/components/timetable/LeaveClassMoves";
import { LEAVE_STATUS_LABEL, fmtDate, hoursLabel } from "@/lib/hrTime";
import { UNPAID_CASUAL, unpaidForCasual } from "@/lib/leaveWords";
import { institutionToday } from "@/lib/timeZone";

// rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): which two balances a casual does not build up; the database decides (hrms.casual_no_paid_leave).
const PAID = ["annual", "personal"];
const TONE: Record<string, "warn" | "success" | "primary" | "muted"> = { pending: "warn", approved: "success", rejected: "primary", cancelled: "muted" };

/** My HR > Leave: balances, a request (days or hours), the history with cancel. `startDate`: the first day filled in (opened from a
 *  class on My schedule, SCHEDULE-REQUESTS). */
export default function MyLeave({ startDate: firstDay = "" }: { startDate?: string } = {}) {
  const [data, setData] = useState<MyLeaveData | null>(null);
  // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value.
  const [form, setForm] = useState({ leaveTypeId: "", startDate: firstDay, endDate: "", unit: "days" as "days" | "hours" | "half", quantity: "", note: "" });
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false), [dropping, setDropping] = useState<MyLeaveData["requests"][number] | null>(null);
  const load = useCallback(async () => {
    try { setError(""); const d = await myLeave(); setData(d); setForm((f) => ({ ...f, leaveTypeId: f.leaveTypeId || (d.casual && !d.balances.some((b) => PAID.includes(b.code) && Number(b.balanceHours) > 0) ? d.types.find((t) => t.code === "unpaid")?.id : "") || d.types[0]?.id || "" })); }
    catch (e) { setError(e instanceof Error ? e.message : "Your leave could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  // LEAVE-CLASS-MOVES (owner 2026-12-06): the trainer's classes on the leave days, each needing a new time before the request is sent.
  const [classes, setClasses] = useState<LeaveClass[]>([]);
  const [picks, setPicks] = useState<Record<string, LeaveClassMove>>({});
  useEffect(() => {
    let live = true;
    if (!form.startDate) { setClasses([]); return; }
    void supabase.rpc("hr_leave_my_classes", { p_from: form.startDate, p_to: form.endDate || form.startDate }).then(({ data }) => { if (live) setClasses((data as LeaveClass[]) ?? []); });
    return () => { live = false; };
  }, [form.startDate, form.endDate]);
  const missing = classes.filter((c) => !picks[c.id]).length;
  const patch = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const send = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
      const r = await requestLeaveWithClasses({ leaveTypeId: form.leaveTypeId, startDate: form.startDate, endDate: form.unit === "half" ? form.startDate : form.endDate || form.startDate, unit: form.unit === "half" ? "days" : form.unit, quantity: form.unit === "half" ? 0.5 : form.quantity ? Number(form.quantity) : null, note: form.note },
        classes.filter((c) => picks[c.id]).map((c) => ({ sessionId: c.id, date: picks[c.id].date, start: picks[c.id].start, roomId: picks[c.id].roomId, trainerId: picks[c.id].trainerId })));
      // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave carries a new time per class; approving applies them; no configurable value.
      setNotice(`${r.leaveTypeName} requested for ${fmtDate(r.startDate)}${r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""} (${hoursLabel(r.hours)}).${r.classesMoved ? ` ${r.classesMoved} class${r.classesMoved === 1 ? "" : "es"} will move to the new times you picked once it is approved.` : ""} Your manager will review it.`);
      patch({ startDate: "", endDate: "", quantity: "", note: "" }); setPicks({}); setAsking(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "The leave request could not be sent."); }
    finally { setBusy(false); }
  };
  const cancel = async (id: string) => {
    setBusy(true); setError("");
    try { await cancelLeave(id); setNotice("The request was cancelled."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request could not be cancelled."); }
    finally { setBusy(false); }
  };
  const type = data?.types.find((t) => t.id === form.leaveTypeId);
  // HR-CASUAL-LEAVE-2 (owner 2026-12-30): said before it is sent, for the days chosen
  const lastDay = form.unit === "half" ? form.startDate : form.endDate, unpaid = (t: typeof type) => unpaidForCasual(t, data?.casualSpans, form.startDate, lastDay);
  const sendButton = <Button disabled={busy || !form.startDate || !form.leaveTypeId || missing > 0} onClick={() => void send()} data-testid="my-leave-send">{busy ? "Sending…" : "Send request"}</Button>;
  const fields = data ? <div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Leave type"><Select value={form.leaveTypeId} onChange={(e) => patch({ leaveTypeId: e.target.value })} data-testid="my-leave-type">{data.types.map((t) => <option key={t.id} value={t.id}>{t.name}{!t.isPaid ? " (unpaid)" : unpaid(t) ? " (unpaid for casual staff)" : ""}</option>)}</Select></Field>
            <Field label="First day" required><TextInput type="date" value={form.startDate} onChange={(e) => patch({ startDate: e.target.value })} data-testid="my-leave-start" /></Field>
            {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
            {/* EMPLOYEE-PAY-HOURS (owner 2026-12-22, "allow half day leave also"): a half day is half of one work day. */}
            {form.unit === "half" ? null : <Field label="Last day"><TextInput type="date" value={form.endDate} min={form.startDate} onChange={(e) => patch({ endDate: e.target.value })} data-testid="my-leave-end" /></Field>}
            {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
            <Field label="Request in"><Select value={form.unit} onChange={(e) => patch({ unit: e.target.value as "days" | "hours" | "half", quantity: "" })} data-testid="my-leave-unit"><option value="days">Days</option><option value="half">Half day</option><option value="hours">Hours</option></Select></Field>
            {/* // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
            {form.unit === "half" ? null : <Field label={form.unit === "days" ? "Days (blank = all your work days in the range)" : "Hours"}><TextInput type="number" step="0.25" min="0" value={form.quantity} onChange={(e) => patch({ quantity: e.target.value })} data-testid="my-leave-quantity" /></Field>}
            <Field label="Note"><TextInput value={form.note} maxLength={1000} onChange={(e) => patch({ note: e.target.value })} data-testid="my-leave-note" /></Field>
          </div>
          {unpaid(type) ? <p role="status" className={`mt-3 ${NOTICE}`} data-testid="my-leave-unpaid">{UNPAID_CASUAL}. You can still take it{type?.policy?.daysPerOccasion ? `, up to ${Number(type.policy.daysPerOccasion)} days each time` : ""}.</p> : null}
          {type?.description && !unpaid(type) ? <p className="mt-1 text-xs text-foreground-500">{type.description}</p> : null}
          {form.startDate && classes.length ? <div className="mt-3"><LeaveClassMoves classes={classes} from={form.startDate} to={form.endDate || form.startDate} picks={picks} onPick={(id, m) => setPicks((x) => ({ ...x, [id]: m }))} /></div> : null}
  </div> : null;
  return (
    <div data-testid="my-hr-leave">
      {asking ? <HrDrawer title="Request leave" subtitle="Your manager reviews it." width="form" testId="my-leave-drawer" busy={busy} onClose={() => { setAsking(false); setError(""); }} footer={<><Button variant="outline" onClick={() => { setAsking(false); setError(""); }}>Cancel</Button>{sendButton}</>}>
        {error ? <p role="alert" className={`mb-3 ${ALERT}`} data-testid="my-leave-error">{error}</p> : null}{fields}</HrDrawer> : null}
      <ConfirmDialog open={!!dropping} title="Cancel this leave?" message={dropping ? `${dropping.leaveTypeName}, ${fmtDate(dropping.startDate)}${dropping.endDate !== dropping.startDate ? ` – ${fmtDate(dropping.endDate)}` : ""}. The hours go back to your balance.` : ""} confirmLabel="Cancel the leave" onCancel={() => setDropping(null)} onConfirm={() => { const id = dropping?.id; setDropping(null); if (id) void cancel(id); }} />
      {error && !asking ? <p role="alert" className={`mb-3 ${ALERT}`} data-testid="my-leave-error">{error}</p> : null}
      <Saved text={notice} onDone={() => setNotice("")} testId="my-leave-notice" />
      {!data ? (error ? null : <LoadingState variant="panel" label="Loading your leave" />) : (
        <>
          <h3 className={HEAD}>Balances</h3>
          {data.casual ? <p className="mt-1 text-sm text-foreground-900" data-testid="my-leave-casual">Casual: no paid annual or personal leave. Ask for unpaid leave instead.</p> : null}
          <ul className="mt-1 grid gap-2 sm:grid-cols-2" data-testid="my-leave-balances">
            {data.balances.filter((b) => (b.requiresBalance || b.accrualMethod === "entitlement") && !(data.casual && PAID.includes(b.code) && !Number(b.balanceHours))).map((b) => (
              <li key={b.leaveTypeId} className="flex items-center justify-between rounded-md bg-background-100 px-3 py-2 text-sm" data-testid={`my-leave-balance-${b.code}`}>
                <span className="text-foreground-800">{b.name}</span>
                <span className="font-semibold text-foreground-950">{hoursLabel(b.availableHours ?? b.balanceHours)}{Number(b.pendingHours) ? <span className="ml-1 text-xs font-normal text-foreground-500">({hoursLabel(b.pendingHours)} pending)</span> : null}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-foreground-500">A day of leave is {hoursLabel(data.dailyHours)}. Balances grow when each pay period is finalised.</p>

          {firstDay ? <div className="mt-5 space-y-3"><h3 className={HEAD}>Request leave</h3>{fields}<div>{sendButton}</div></div>
            : <div className="mt-4"><Button icon="ri-add-line" onClick={() => { setError(""); setAsking(true); }} data-testid="my-leave-new">Request leave</Button></div>}

          <h3 className={`mt-5 ${HEAD}`}>Your requests</h3>
          {data.requests.length ? (
            <ul className="mt-1 divide-y divide-background-200" data-testid="my-leave-requests">
              {data.requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`my-leave-request-${r.id}`}>
                  <span className="text-foreground-800">{r.leaveTypeName}: {fmtDate(r.startDate)}{r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""} · {hoursLabel(r.hours)}{r.casualUnpaid ? <span className="block text-xs text-foreground-600">{UNPAID_CASUAL}</span> : null}{r.decisionNote ? <span className="block text-xs text-foreground-500">{r.decisionNote}</span> : null}</span>
                  <span className="flex items-center gap-2">
                    <span data-testid={`my-leave-status-${r.id}`}><Badge tone={TONE[r.status]}>{LEAVE_STATUS_LABEL[r.status]}</Badge></span>
                    {/* // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged. */}
                    {r.status === "pending" || (r.status === "approved" && r.startDate > institutionToday()) ? <button type="button" className={`text-xs ${LINK}`} disabled={busy} onClick={() => setDropping(r)} data-testid={`my-leave-cancel-${r.id}`}>Cancel</button> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm text-foreground-600">No leave requests yet.</p>}
        </>
      )}
    </div>
  );
}
