// INDUCTION-SETUP-COMPLETE (owner 2026-12-21): Allocate training plan. Shows the plan built from the Qualification (every unit not finished,
// PreReq first, planned dates from the student's batch or intake calendar, Your RTO hours, delivery mode), lets staff adjust the dates
// (a reason is required for changed dates, kept with the version), then allocates it: the PDF on the SLIT letterhead is stored on the
// student's Documents and, ticked by default, sent in one email. Earlier versions and every send stay listed.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { useDataChanged } from "@/lib/liveData";
import { openQualificationDocument } from "@/lib/qualification";
import { allocateTrainingPlan, auDay, deliveryLabel, trainingPlanGet, trainingPlanSend, type TrainingPlan, type TrainingPlanUnit } from "@/lib/inductionSetup";

const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: rtoZone(), day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

export default function TrainingPlanDrawer({ enrolmentId, onClose, onDone }: { enrolmentId: string; onClose: () => void; onDone?: () => void }) {
  const { push } = useToast();
  const [plan, setPlan] = useState<TrainingPlan | null>(null);
  const [units, setUnits] = useState<TrainingPlanUnit[]>([]);
  const [reason, setReason] = useState("");
  const [send, setSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const p = await trainingPlanGet(enrolmentId);
      setPlan(p);
      setUnits((u) => (u.length ? u : p.proposed));
      setError("");
    } catch (e) { setError(errorText(e)); }
  }, [enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const changed = useMemo(() => {
    if (!plan) return 0;
    return units.filter((u) => {
      const o = plan.proposed.find((x) => x.unitId === u.unitId);
      return !o || o.startDate !== u.startDate || o.endDate !== u.endDate;
    }).length;
  }, [plan, units]);
  const problem = units.find((u) => !u.startDate || !u.endDate) ? "Give every unit its planned start and end dates."
    : units.find((u) => u.endDate! < u.startDate!) ? "A unit ends before it starts."
    : changed && reason.trim().length < 3 ? "Give the reason for the changed dates." : null;
  const why = !plan ? "Loading…" : !plan.canAllocate ? "Only staff who manage Qualifications allocate a training plan, to a current Qualification."
    : !units.length ? "There is no unit to plan yet." : problem;

  const setDate = (unitId: string, key: "startDate" | "endDate", value: string) =>
    setUnits((list) => list.map((u) => (u.unitId === unitId ? { ...u, [key]: value || null } : u)));
  const allocate = async () => {
    if (!plan) return;
    setBusy(true); setError("");
    try {
      const r = await allocateTrainingPlan(plan, units, reason.trim(), send);
      push(r.induction?.completed ? "Training plan allocated: the induction is complete and the student is Active."
        : `Training plan allocated${r.sent ? " and emailed to the student" : ""}.`, "success");
      onDone?.(); onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const resend = async () => {
    setBusy(true); setError("");
    try { await trainingPlanSend(enrolmentId); push("Training plan emailed to the student.", "success"); void load(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return <Drawer title={plan?.current ? "Training plan" : "Allocate training plan"} onClose={onClose} testId="training-plan-drawer">
    <div className="space-y-4">
      {plan ? <p className="text-sm text-foreground-700">{[plan.studentName, plan.studentNumber].filter(Boolean).join(" · ")} · <strong>{plan.courseCode}</strong> {plan.courseTitle}
        {plan.startDate ? ` · ${auDay(plan.startDate)} – ${auDay(plan.endDate)}` : ""}</p> : null}
      {plan?.current ? <p className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900" data-testid="training-plan-current">
        Version {plan.current.version} allocated {when(plan.current.createdAt)}{plan.current.by ? ` by ${plan.current.by}` : ""}.
        {plan.current.pdfNeeded ? " The dates changed with the student's batch: allocate it again to make its PDF." : ""}
        {plan.current.documentId ? <button type="button" className="ml-2 font-semibold text-primary-700 hover:underline" onClick={() => void openQualificationDocument(plan.current!.documentId!)}>
          <i className="ri-file-pdf-2-line" aria-hidden="true" /> PDF</button> : null}
      </p> : null}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {!plan ? <div className="h-32 animate-pulse rounded-xl bg-background-100" aria-busy="true" /> : !units.length
        ? <p className="rounded-xl border border-dashed border-background-300 px-4 py-6 text-center text-sm text-foreground-600">There is no unit to plan: every unit is finished, or the course&apos;s dates are not set for this intake yet. Check the course in Master calendars and save it.</p>
        : <div className="overflow-x-auto rounded-xl border border-background-200">
          <table className="min-w-full text-sm" data-testid="training-plan-units">
            <thead className="bg-background-50 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500">
              <tr><th className="px-3 py-2">Unit</th><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Planned start</th><th className="px-3 py-2">Planned end</th><th className="px-3 py-2 text-right">Hours</th><th className="px-3 py-2">Delivery</th></tr>
            </thead>
            <tbody className="divide-y divide-background-100">
              {units.map((u) => <tr key={u.unitId} data-testid="training-plan-unit">
                <td className="px-3 py-2"><span className="block font-medium text-foreground-900">{u.code}</span><span className="block text-xs text-foreground-600">{u.name}</span></td>
                <td className="px-3 py-2 text-xs">{u.kind === "prereq" ? "PreReq" : "Regular"}</td>
                <td className="px-3 py-2"><TextInput type="date" value={u.startDate ?? ""} aria-label={`${u.code} planned start`} onChange={(e) => setDate(u.unitId, "startDate", e.target.value)} disabled={!plan.canAllocate || busy} /></td>
                <td className="px-3 py-2"><TextInput type="date" value={u.endDate ?? ""} aria-label={`${u.code} planned end`} onChange={(e) => setDate(u.unitId, "endDate", e.target.value)} disabled={!plan.canAllocate || busy} /></td>
                <td className="px-3 py-2 text-right tabular-nums">{u.hours ?? "—"}</td>
                <td className="px-3 py-2 text-xs">{deliveryLabel(u.deliveryMode)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      {changed ? <Field label={`Reason for the changed dates (${changed} unit${changed === 1 ? "" : "s"})`} required>
        <TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} data-testid="training-plan-reason" /></Field> : null}
      <label className="flex items-center gap-2 text-sm text-foreground-800" data-testid="training-plan-send">
        <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={send} onChange={(e) => setSend(e.target.checked)} disabled={busy} />
        Send training plan to the student <span className="text-xs text-foreground-500">(one email with the PDF)</span></label>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon="ri-calendar-check-line" onClick={() => void allocate()} disabled={Boolean(why) || busy} title={why ?? undefined} data-testid="training-plan-allocate">
          {busy ? "Allocating…" : plan?.current ? "Allocate updated plan" : "Allocate training plan"}</Button>
        {plan?.current?.documentId && plan.canAllocate ? <Button variant="outline" icon="ri-mail-send-line" onClick={() => void resend()} disabled={busy} data-testid="training-plan-resend">Email current plan again</Button> : null}
        {why && plan ? <span className="text-xs text-foreground-600">{why}</span> : null}
      </div>
      {plan && (plan.versions.length || plan.sends.length) ? <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground-500">History</h3>
        <ul className="space-y-1 text-xs text-foreground-700" data-testid="training-plan-history">
          {plan.versions.map((v) => <li key={v.id}>Version {v.version} · {v.changeNote} {when(v.at)}{v.by ? ` by ${v.by}` : ""}{v.status === "superseded" ? " · replaced" : ""}
            {v.reason ? ` · reason: ${v.reason}` : ""}{v.changes.length ? ` · ${v.changes.map((c) => `${c.code} ${auDay(c.toStart)} – ${auDay(c.toEnd)}`).join(", ")}` : ""}
            {v.documentId ? <button type="button" className="ml-1 font-semibold text-primary-700 hover:underline" onClick={() => void openQualificationDocument(v.documentId!)}>PDF</button> : null}</li>)}
          {plan.sends.map((s) => <li key={s.at}><i className="ri-mail-line" aria-hidden="true" /> Emailed to {s.to} {when(s.at)}{s.by ? ` by ${s.by}` : ""}{s.state ? ` · ${s.state}` : ""}</li>)}
        </ul>
      </section> : null}
    </div>
  </Drawer>;
}
