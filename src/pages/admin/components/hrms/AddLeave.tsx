// LEAVE-AU (owner 2026-12-06): leave entered for one or many people, approved at once. In HR › Leave and on an employee's Leave tab, there with the person already chosen (HR-PEOPLE-CLEAR 2026-12-30).
// rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
import { useEffect, useMemo, useState } from "react";
import Drawer from "@/components/hr/HrDrawer";
import { ALERT, FILE, LINK, NOTICE } from "@/components/hr/HrUi";
import PersonLine from "@/components/hr/PersonLine";
import { adminAddLeave, leaveReport, uploadLeaveEvidence, type LeaveCalendar, type LeaveReport, type LeaveType } from "@/lib/hrmsApi";
import { fmtDate, hoursLabel } from "@/lib/hrTime";
import { UNPAID_CASUAL, financialYear, todayIso, unpaidForCasual } from "@/lib/leaveWords";
import { useDataVersion } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";

export type AddPreset = { profileIds: string[]; date: string; /** The leave type to start with. */ leaveTypeId?: string };
export default function AddLeave({ staff: everyone, types, preset, onAdded, onClose }: { staff: LeaveCalendar["staff"]; types: LeaveType[]; preset: AddPreset; onAdded: () => void; onClose: () => void }) {
  const active = types.filter((t) => t.isActive);
  // whoever was chosen before it opened is at the top of the list
  const staff = useMemo(() => [...everyone].sort((a, b) => Number(preset.profileIds.includes(b.profileId)) - Number(preset.profileIds.includes(a.profileId))), [everyone, preset]);
  const [picked, setPicked] = useState<string[]>(preset.profileIds);
  const [search, setSearch] = useState("");
  // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  const [form, setForm] = useState({ leaveTypeId: preset.leaveTypeId ?? active[0]?.id ?? "", startDate: preset.date, endDate: preset.date, unit: "days" as "days" | "hours" | "half", quantity: "", note: "" });
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<LeaveReport | null>(null), [noReport, setNoReport] = useState(false);
  const [results, setResults] = useState<{ name: string; ok: boolean; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const version = useDataVersion(); // LIVE-DATA: the balances beside the names follow what was just added
  useEffect(() => { const fy = financialYear(); leaveReport(fy.from, todayIso() < fy.to ? todayIso() : fy.to).then((r) => { setReport(r); setNoReport(false); }).catch(() => { setReport(null); setNoReport(true); }); }, [version]);
  const type = active.find((t) => t.id === form.leaveTypeId);
  const balanceOf = (profileId: string) => report?.rows.find((r) => r.profileId === profileId)?.balances[form.leaveTypeId];
  // HR-CASUAL-LEAVE-2 (owner 2026-12-30): who takes it unpaid, said before it is saved. The save waits until the job types are read; without them the sentence is said for everybody.
  const lastDay = form.unit === "half" ? form.startDate : form.endDate, unpaid = (profileId: string, t = type) => unpaidForCasual(t, report?.rows.find((r) => r.profileId === profileId)?.casualSpans, form.startDate, lastDay);
  const without = picked.filter((id) => unpaid(id)), reading = !!type?.casualUnpaid && !report && !noReport;
  const nameOf = (id: string) => staff.find((s) => s.profileId === id)?.name ?? "";
  const shown = staff.filter((s) => !search || s.name.toLowerCase().includes(search.toLowerCase()));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const save = async () => {
    setBusy(true); setResults([]);
    const out: { name: string; ok: boolean; text: string }[] = [];
    for (const id of picked) {
      try {
        // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
        const r = await adminAddLeave(id, { leaveTypeId: form.leaveTypeId, startDate: form.startDate, endDate: form.unit === "half" ? form.startDate : form.endDate || form.startDate, unit: form.unit === "half" ? "days" : form.unit, quantity: form.unit === "half" ? 0.5 : form.quantity ? Number(form.quantity) : null, note: form.note });
        let extra = "";
        if (file) { try { await uploadLeaveEvidence(r.id, file); extra = " Evidence attached."; } catch (e) { extra = ` ${e instanceof Error ? e.message : "The evidence could not be attached."}`; } }
        // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
        out.push({ name: r.personName, ok: true, text: `${r.leaveTypeName} ${fmtDate(r.startDate)}${r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""} (${hoursLabel(r.hours)}) entered and approved.${r.casualUnpaid ? ` ${UNPAID_CASUAL}.` : ""}${extra}` });
      } catch (e) { out.push({ name: nameOf(id), ok: false, text: e instanceof Error ? e.message : "The leave could not be entered." }); }
    }
    setResults(out); setBusy(false);
    if (out.some((o) => o.ok)) { onAdded(); setPicked(out.filter((o) => !o.ok).map((o) => staff.find((s) => s.name === o.name)?.profileId ?? "").filter(Boolean)); }
  };
  return (
    <Drawer title="Add leave" subtitle="Approved at once for each person you pick." width="wide" testId="leave-add-drawer" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Close</Button>
      <Button disabled={busy || reading || !picked.length || !form.startDate || !form.leaveTypeId} onClick={() => void save()} data-testid="leave-add-save">{busy ? "Saving…" : picked.length > 1 ? `Add leave for ${picked.length} people` : "Add leave"}</Button></>}>
      <div data-testid="leave-add">
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p className="mb-3 text-sm text-foreground-600">Annual, personal and long service leave cannot go over the balance. Your own leave goes to your manager from My leave.</p>
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
          <div className="min-w-0">
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            <Field label={`Staff (${picked.length} picked)`} required><TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a person" data-testid="leave-add-search" /></Field>
            <div className="mt-1 flex gap-2 text-xs"><button type="button" className={LINK} onClick={() => setPicked(shown.map((s) => s.profileId))}>Pick all shown</button><button type="button" className={LINK} onClick={() => setPicked([])}>Clear</button></div>
            <ul className="mt-2 max-h-44 space-y-0.5 sm:max-h-72 overflow-y-auto rounded border border-background-200 p-1" data-testid="leave-add-people">
              {shown.map((s) => {
                const bal = balanceOf(s.profileId);
                return <li key={s.profileId}><label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-background-100">
                  <input type="checkbox" checked={picked.includes(s.profileId)} onChange={() => toggle(s.profileId)} data-testid={`leave-add-pick-${s.profileId}`} />
                  <span className="min-w-0 flex-1 break-words text-foreground-900 [overflow-wrap:anywhere]">{showName(s.name)}<PersonLine profileId={s.profileId} /></span>
                  {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
                  {type?.requiresBalance && bal !== undefined ? <span className="text-xs text-foreground-500">{hoursLabel(bal)}</span> : unpaid(s.profileId) ? <span className="text-xs text-foreground-600">Unpaid</span> : null}
                </label></li>;
              })}
            </ul>
          </div>
          <div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              <Field label="Leave type" required><Select value={form.leaveTypeId} onChange={(e) => patch({ leaveTypeId: e.target.value })} data-testid="leave-add-type">
                {active.map((t) => <option key={t.id} value={t.id}>{t.name}{!t.isPaid ? " (unpaid)" : picked.length && picked.every((id) => unpaid(id, t)) ? " (unpaid for casual staff)" : ""}</option>)}
              </Select></Field>
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              <Field label="Unit"><Select value={form.unit} onChange={(e) => patch({ unit: e.target.value as "days" | "hours" | "half", quantity: "" })} data-testid="leave-add-unit"><option value="days">Days</option><option value="half">Half day</option><option value="hours">Hours</option></Select></Field>
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              <Field label="First day" required><TextInput type="date" value={form.startDate} onChange={(e) => patch({ startDate: e.target.value, endDate: form.endDate && form.endDate >= e.target.value ? form.endDate : e.target.value })} data-testid="leave-add-start" /></Field>
              {form.unit === "half" ? null : <Field label="Last day"><TextInput type="date" min={form.startDate} value={form.endDate} onChange={(e) => patch({ endDate: e.target.value })} data-testid="leave-add-end" /></Field>}
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              {form.unit === "half" ? null : <Field label={form.unit === "days" ? "Days (blank = every work day in the range)" : "Hours"}><TextInput type="number" step="0.25" min="0" value={form.quantity} onChange={(e) => patch({ quantity: e.target.value })} data-testid="leave-add-quantity" /></Field>}
              <Field label="Evidence (optional)"><input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={FILE} data-testid="leave-add-evidence" /></Field>
            </div>
            {without.length || (noReport && type?.casualUnpaid) ? <p role="status" className={`mt-3 ${NOTICE}`} data-testid="leave-add-unpaid">{UNPAID_CASUAL}{without.length && picked.length > 1 ? `: ${without.map((id) => showName(nameOf(id))).join(", ")}` : ""}.</p> : null}
            {type?.code === "personal" || type?.code === "compassionate" ? <p className="mt-2 text-xs text-foreground-600">A medical certificate or statutory declaration may be asked for (Fair Work Act s 107); attach it here when you have it.</p> : null}
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            <div className="mt-3"><Field label="Note"><TextArea rows={2} maxLength={1000} value={form.note} onChange={(e) => patch({ note: e.target.value })} /></Field></div>
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            {results.length ? <ul className="mt-3 space-y-1" data-testid="leave-add-results">{results.map((r, i) => <li key={i} role={r.ok ? "status" : "alert"} className={r.ok ? NOTICE : ALERT}><b>{r.name}:</b> {r.text}</li>)}</ul> : null}
          </div>
        </div>
      </div>
    </Drawer>
  );
}
