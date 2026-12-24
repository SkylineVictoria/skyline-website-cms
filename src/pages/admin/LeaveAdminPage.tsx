import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Button, Card, Field, Modal, PageHeader, SectionTabs, Select, TextArea, TextInput, Toggle } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import Drawer from "@/components/ui/Drawer";
import LeaveApprovals from "@/pages/admin/components/hrms/LeaveApprovals";
import {
  adminAddLeave, adjustLeave, leaveBalances, leaveCalendar, leaveReport, listLeaveTypes, saveLeavePolicy, saveLeaveType, uploadLeaveEvidence,
  xeroLeaveMap, xeroLinkState,
  type LeaveBalances, type LeaveCalendar, type LeavePolicy, type LeaveReport, type LeaveType, type XeroLinkState,
} from "@/lib/hrmsApi";
import { fmtDate, hoursLabel } from "@/lib/hrTime";

const ALERT = "rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
const NOTICE = "rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-900";
const METHOD_LABEL: Record<LeaveType["accrualMethod"], string> = { progressive: "Accrued progressively", long_service: "Long service", entitlement: "Entitlement per 12 months", per_occasion: "Per occasion", none: "Not tracked" };
// LEAVE-AU (owner 2026-12-06): an Australian leave module (NES leave types, Victorian public holidays, Xero Payroll AU leave types);
// every CMS user and the person's manager enter, approve and adjust leave for others, never their own.
const TABS = [
  // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  { id: "calendar", label: "Calendar", icon: "ri-calendar-2-line" }, { id: "approvals", label: "Approvals", icon: "ri-check-double-line" },
  { id: "add", label: "Add leave", icon: "ri-add-line" }, { id: "opening", label: "Opening balances", icon: "ri-scales-3-line" },
  { id: "balances", label: "Balances", icon: "ri-file-list-3-line" }, { id: "reports", label: "Reports", icon: "ri-bar-chart-2-line" },
  { id: "types", label: "Types & policies", icon: "ri-settings-3-line" },
];
const TYPE_TONE: Record<string, string> = {
  annual: "bg-sky-100 text-sky-900 border-sky-300", personal: "bg-amber-100 text-amber-900 border-amber-300", compassionate: "bg-violet-100 text-violet-900 border-violet-300",
  fdv: "bg-rose-100 text-rose-900 border-rose-300", long_service: "bg-emerald-100 text-emerald-900 border-emerald-300", unpaid: "bg-slate-200 text-slate-800 border-slate-300",
  community_service: "bg-teal-100 text-teal-900 border-teal-300", parental_unpaid: "bg-pink-100 text-pink-900 border-pink-300",
};
const toneOf = (code: string) => TYPE_TONE[code] ?? "bg-background-200 text-foreground-800 border-background-300";
const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => isoOf(new Date());
/** The Australian financial year (1 July to 30 June) that contains the date. */
function financialYear(d = new Date()): { from: string; to: string } {
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return { from: `${y}-07-01`, to: `${y + 1}-06-30` };
}
const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
type Staff = LeaveCalendar["staff"];
type AddPreset = { profileIds: string[]; date: string };

/** Staff > Leave: calendar, approvals, leave entered for staff, opening balances, balances, reports and the NES leave types. */
export default function LeaveAdminPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "calendar";
  const [staff, setStaff] = useState<Staff | null>(null);
  const [types, setTypes] = useState<LeaveType[] | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [preset, setPreset] = useState<AddPreset | null>(null);
  const load = useCallback(async () => {
    try { setError(""); const t = todayIso(); const [c, ty] = await Promise.all([leaveCalendar(t, t), listLeaveTypes()]); setStaff(c.staff); setTypes(ty); }
    catch (e) { setError(e instanceof Error ? e.message : "Leave could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const changed = () => setRefresh((n) => n + 1);

  return (
    <div>
      {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
      <PageHeader breadcrumb="HRMS" title="Leave" description="Australian leave under the National Employment Standards. Anyone with CMS access, or the person's manager, can enter and approve leave for others; nobody approves their own. Balances come from the ledger: opening balances, accruals when a pay period is locked, leave taken and adjustments." />
      <SectionTabs tabs={TABS} active={tab} onChange={(id) => setParams(id === "calendar" ? {} : { tab: id })} />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      {tab === "calendar" ? <LeaveCalendarView refreshKey={refresh} onAdd={(p) => setPreset(p)} /> : null}
      {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
      {tab === "approvals" ? <LeaveApprovals refreshKey={refresh} /> : null}
      {tab === "add" && staff && types ? <AddLeave staff={staff} types={types} onAdded={changed} /> : null}
      {tab === "opening" && types ? <OpeningBalances refreshKey={refresh} onSaved={changed} /> : null}
      {tab === "balances" && staff && types ? <Balances staff={staff} types={types} /> : null}
      {tab === "reports" ? <LeaveReports refreshKey={refresh} /> : null}
      {tab === "types" && types ? <><TypesAdmin types={types} onChanged={(t) => setTypes(t)} /><XeroLeaveMatch /></> : null}
      {preset && staff && types ? (
        <Drawer title="Add leave" width="narrow" testId="leave-add-drawer" onClose={() => setPreset(null)}>
          <AddLeave staff={staff} types={types} preset={preset} onAdded={changed} />
        </Drawer>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ calendar */
function LeaveCalendarView({ refreshKey, onAdd }: { refreshKey: number; onAdd: (p: AddPreset) => void }) {
  const [month, setMonth] = useState(() => todayIso().slice(0, 7));
  const [data, setData] = useState<LeaveCalendar | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<LeaveCalendar["leave"][number] | null>(null);
  const [search, setSearch] = useState("");
  const days = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const n = new Date(y, m, 0).getDate();
    return Array.from({ length: n }, (_, i) => { const d = new Date(y, m - 1, i + 1); return { iso: isoOf(d), day: i + 1, dow: d.getDay() }; });
  }, [month]);
  useEffect(() => {
    let live = true;
    setData(null); setError("");
    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
    leaveCalendar(days[0].iso, days[days.length - 1].iso).then((c) => { if (live) setData(c); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "The leave calendar could not be loaded."); });
    return () => { live = false; };
  }, [days, refreshKey]);
  const shift = (by: number) => { const [y, m] = month.split("-").map(Number); const d = new Date(y, m - 1 + by, 1); setMonth(isoOf(d).slice(0, 7)); };
  const holidays = useMemo(() => new Map((data?.holidays ?? []).map((h) => [h.date, h.name])), [data]);
  const cell = useMemo(() => {
    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
    const map = new Map<string, { leave: LeaveCalendar["leave"][number]; hours: number }>();
    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
    for (const l of data?.leave ?? []) for (const d of l.days) map.set(`${l.profileId}|${d.date}`, { leave: l, hours: d.hours });
    return map;
  }, [data]);
  const today = todayIso();
  // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  const awayToday = (data?.leave ?? []).filter((l) => l.status === "approved" && l.days.some((d) => d.date === today));
  const staff = (data?.staff ?? []).filter((s) => !search || s.name.toLowerCase().includes(search.toLowerCase()));
  const label = new Date(`${month}-01T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
  return (
    <div className="space-y-4" data-testid="leave-calendar">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => shift(-1)} aria-label="Previous month"><i className="ri-arrow-left-s-line" /></Button>
          <span className="min-w-[9rem] text-center font-heading text-base font-bold text-foreground-950" data-testid="leave-calendar-month">{label}</span>
          <Button size="sm" variant="outline" onClick={() => shift(1)} aria-label="Next month"><i className="ri-arrow-right-s-line" /></Button>
          <Button size="sm" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>Today</Button>
        </div>
        <div className="w-56"><Field label="Find a person"><TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name" /></Field></div>
        <p className="ml-auto text-sm text-foreground-700" data-testid="leave-away-today">
          {data ? (awayToday.length ? <>Away today: {awayToday.map((l) => data.staff.find((s) => s.profileId === l.profileId)?.name ?? "").join(", ")}</> : "Nobody is on leave today.") : null}
        </p>
      </Card>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {!data && !error ? <p className="text-sm text-foreground-600">Loading the calendar…</p> : null}
      {data ? (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-xs" data-testid="leave-calendar-grid">
            <thead><tr>
              <th className="sticky left-0 z-10 min-w-[11rem] bg-background-100 px-2 py-2 text-left font-semibold text-foreground-700">Staff</th>
              {days.map((d) => {
                // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                const hol = holidays.get(d.iso); const weekend = d.dow === 0 || d.dow === 6;
                return <th key={d.iso} title={hol ?? undefined} className={`min-w-[2rem] px-0.5 py-1 text-center font-medium ${hol ? "bg-amber-100 text-amber-900" : weekend ? "bg-background-200 text-foreground-500" : "bg-background-100 text-foreground-700"} ${d.iso === today ? "ring-2 ring-inset ring-primary-400" : ""}`}>
                  <span className="block text-[10px] uppercase">{"SMTWTFS"[d.dow]}</span>{d.day}{hol ? <i className="ri-flag-line block text-[10px]" /> : null}
                </th>;
              })}
            </tr></thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.profileId} className="border-t border-background-200">
                  <td className="sticky left-0 z-10 bg-white px-2 py-1.5 font-medium text-foreground-900">{s.name}{s.jobTitle ? <span className="block text-[10px] font-normal text-foreground-500">{s.jobTitle}</span> : null}</td>
                  {days.map((d) => {
                    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                    const c = cell.get(`${s.profileId}|${d.iso}`); const hol = holidays.get(d.iso); const weekend = d.dow === 0 || d.dow === 6;
                    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                    if (c) return <td key={d.iso} className="p-0.5"><button type="button" onClick={() => setOpen(c.leave)} title={`${c.leave.typeName} · ${hoursLabel(c.hours)}${c.leave.status === "pending" ? " · pending" : ""}`}
                      // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                      className={`h-7 w-full rounded border text-[10px] font-semibold ${toneOf(c.leave.typeCode)} ${c.leave.status === "pending" ? "border-dashed opacity-70" : ""}`} data-testid={`leave-cell-${s.profileId}-${d.iso}`}>
                      {c.leave.typeName.slice(0, 2).toUpperCase()}</button></td>;
                    return <td key={d.iso} className={`p-0.5 ${hol ? "bg-amber-50" : weekend ? "bg-background-100" : ""}`}>
                      {hol || weekend ? null : <button type="button" aria-label={`Add leave for ${s.name} on ${fmtDate(d.iso)}`} onClick={() => onAdd({ profileIds: [s.profileId], date: d.iso })}
                        className="h-7 w-full rounded text-foreground-300 hover:bg-primary-50 hover:text-primary-700"><i className="ri-add-line opacity-0 hover:opacity-100" /></button>}
                    </td>;
                  })}
                </tr>
              ))}
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              {!staff.length ? <tr><td colSpan={days.length + 1} className="px-3 py-4 text-sm text-foreground-600">No active staff.</td></tr> : null}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-2 border-t border-background-200 p-3 text-xs text-foreground-700">
            {[...new Map((data.leave).map((l) => [l.typeCode, l.typeName])).entries()].map(([code, name]) => <span key={code} className={`rounded border px-2 py-0.5 ${toneOf(code)}`}>{name}</span>)}
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            <span className="rounded border border-dashed border-foreground-300 px-2 py-0.5">Pending approval</span>
            <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-900"><i className="ri-flag-line" /> Public holiday (Victoria)</span>
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            {data.holidays.map((h) => <span key={h.date} className="text-foreground-500">{fmtDate(h.date, { day: "numeric", month: "short" })} {h.name}</span>)}
          </div>
        </Card>
      ) : null}
      {open && data ? <LeaveDetail leave={open} name={data.staff.find((s) => s.profileId === open.profileId)?.name ?? ""} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function LeaveDetail({ leave, name, onClose }: { leave: LeaveCalendar["leave"][number]; name: string; onClose: () => void }) {
  return (
    <Drawer title={`${name}: ${leave.typeName}`} width="narrow" testId="leave-detail" onClose={onClose}>
      <div className="space-y-2 text-sm text-foreground-800">
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p><Badge tone={leave.status === "approved" ? "success" : "warn"}>{leave.status === "approved" ? "Approved" : "Pending approval"}</Badge>{leave.isPaid ? "" : <span className="ml-2 text-xs text-foreground-500">Unpaid</span>}</p>
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p>{fmtDate(leave.start)}{leave.end !== leave.start ? ` – ${fmtDate(leave.end)}` : ""} · {hoursLabel(leave.hours)}</p>
        {leave.note ? <p className="text-foreground-700">{leave.note}</p> : null}
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p className="text-xs text-foreground-500">Approve, reject or cancel it in the Approvals tab.</p>
      </div>
    </Drawer>
  );
}

/* ------------------------------------------------------------------ add leave (one or many people) */
function AddLeave({ staff, types, preset, onAdded }: { staff: Staff; types: LeaveType[]; preset?: AddPreset; onAdded: () => void }) {
  const active = types.filter((t) => t.isActive);
  const [picked, setPicked] = useState<string[]>(preset?.profileIds ?? []);
  const [search, setSearch] = useState("");
  // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  const [form, setForm] = useState({ leaveTypeId: active[0]?.id ?? "", startDate: preset?.date ?? "", endDate: preset?.date ?? "", unit: "days" as "days" | "hours" | "half", quantity: "", note: "" });
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<LeaveReport | null>(null);
  const [results, setResults] = useState<{ name: string; ok: boolean; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  useEffect(() => { const fy = financialYear(); leaveReport(fy.from, todayIso() < fy.to ? todayIso() : fy.to).then(setReport).catch(() => setReport(null)); }, []);
  const type = active.find((t) => t.id === form.leaveTypeId);
  const balanceOf = (profileId: string) => report?.rows.find((r) => r.profileId === profileId)?.balances[form.leaveTypeId];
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
        out.push({ name: r.personName, ok: true, text: `${r.leaveTypeName} ${fmtDate(r.startDate)}${r.endDate !== r.startDate ? ` – ${fmtDate(r.endDate)}` : ""} (${hoursLabel(r.hours)}) entered and approved.${extra}` });
      } catch (e) { out.push({ name: nameOf(id), ok: false, text: e instanceof Error ? e.message : "The leave could not be entered." }); }
    }
    setResults(out); setBusy(false);
    if (out.some((o) => o.ok)) { onAdded(); setPicked(out.filter((o) => !o.ok).map((o) => staff.find((s) => s.name === o.name)?.profileId ?? "").filter(Boolean)); }
  };
  return (
    <Card className="p-5">
      <div data-testid="leave-add">
        <h2 className="mb-1 font-heading text-base font-bold text-foreground-950">Add leave</h2>
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p className="mb-3 text-sm text-foreground-600">Approved at once for each person picked. Your own leave goes to your manager from the Staff Portal. Leave over the balance is refused for balance-based types (annual, personal / carer&rsquo;s, long service).</p>
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_1fr]">
          <div>
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            <Field label={`Staff (${picked.length} picked)`} required><TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a person" data-testid="leave-add-search" /></Field>
            <div className="mt-1 flex gap-2 text-xs"><button type="button" className="text-primary-700 underline" onClick={() => setPicked(shown.map((s) => s.profileId))}>Pick all shown</button><button type="button" className="text-primary-700 underline" onClick={() => setPicked([])}>Clear</button></div>
            <ul className="mt-2 max-h-72 space-y-0.5 overflow-y-auto rounded border border-background-200 p-1" data-testid="leave-add-people">
              {shown.map((s) => {
                const bal = balanceOf(s.profileId);
                return <li key={s.profileId}><label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-background-100">
                  <input type="checkbox" checked={picked.includes(s.profileId)} onChange={() => toggle(s.profileId)} data-testid={`leave-add-pick-${s.profileId}`} />
                  <span className="flex-1 text-foreground-900">{s.name}</span>
                  {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
                  {type?.requiresBalance && bal !== undefined ? <span className="text-xs text-foreground-500">{hoursLabel(bal)}</span> : null}
                </label></li>;
              })}
            </ul>
          </div>
          <div>
            <div className="grid gap-3 sm:grid-cols-2">
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              <Field label="Leave type" required><Select value={form.leaveTypeId} onChange={(e) => patch({ leaveTypeId: e.target.value })} data-testid="leave-add-type">
                {active.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isPaid ? "" : " (unpaid)"}</option>)}
              </Select></Field>
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              <Field label="Unit"><Select value={form.unit} onChange={(e) => patch({ unit: e.target.value as "days" | "hours" | "half", quantity: "" })} data-testid="leave-add-unit"><option value="days">Days</option><option value="half">Half day</option><option value="hours">Hours</option></Select></Field>
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              <Field label="First day" required><TextInput type="date" value={form.startDate} onChange={(e) => patch({ startDate: e.target.value, endDate: form.endDate && form.endDate >= e.target.value ? form.endDate : e.target.value })} data-testid="leave-add-start" /></Field>
              {form.unit === "half" ? null : <Field label="Last day"><TextInput type="date" min={form.startDate} value={form.endDate} onChange={(e) => patch({ endDate: e.target.value })} data-testid="leave-add-end" /></Field>}
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              {form.unit === "half" ? null : <Field label={form.unit === "days" ? "Days (blank = every work day in the range)" : "Hours"}><TextInput type="number" step="0.25" min="0" value={form.quantity} onChange={(e) => patch({ quantity: e.target.value })} data-testid="leave-add-quantity" /></Field>}
              <Field label="Evidence (optional)"><input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" data-testid="leave-add-evidence" /></Field>
            </div>
            {type?.code === "personal" || type?.code === "compassionate" ? <p className="mt-2 text-xs text-foreground-600">A medical certificate or statutory declaration may be asked for (Fair Work Act s 107); attach it here when you have it.</p> : null}
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            <div className="mt-3"><Field label="Note"><TextArea rows={2} maxLength={1000} value={form.note} onChange={(e) => patch({ note: e.target.value })} /></Field></div>
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            {results.length ? <ul className="mt-3 space-y-1" data-testid="leave-add-results">{results.map((r, i) => <li key={i} role={r.ok ? "status" : "alert"} className={r.ok ? NOTICE : ALERT}><b>{r.name}:</b> {r.text}</li>)}</ul> : null}
            <div className="mt-3"><Button disabled={busy || !picked.length || !form.startDate || !form.leaveTypeId} onClick={() => void save()} data-testid="leave-add-save">{busy ? "Saving…" : picked.length > 1 ? `Add leave for ${picked.length} people` : "Add leave"}</Button></div>
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ opening balances (everyone at once) */
function OpeningBalances({ refreshKey, onSaved }: { refreshKey: number; onSaved: () => void }) {
  const [data, setData] = useState<LeaveReport | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("Opening balance from the previous payroll");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setError(""); const t = todayIso(); setData(await leaveReport(t, t)); } catch (e) { setError(e instanceof Error ? e.message : "The balances could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const cols = (data?.types ?? []).filter((t) => t.requiresBalance);
  const changes = Object.entries(drafts).filter(([, v]) => v.trim() !== "").map(([k, v]) => {
    const [profileId, typeId] = k.split("|"); const current = Number(data?.rows.find((r) => r.profileId === profileId)?.balances[typeId] ?? 0);
    return { profileId, typeId, target: Number(v), diff: Math.round((Number(v) - current) * 100) / 100 };
  }).filter((c) => Number.isFinite(c.target) && c.diff !== 0);
  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    let ok = 0; const failed: string[] = [];
    for (const c of changes) {
      try { await adjustLeave(c.profileId, c.typeId, c.diff, `${reason} (set to ${c.target} h)`, "opening"); ok += 1; }
      catch (e) { failed.push(`${data?.rows.find((r) => r.profileId === c.profileId)?.name}: ${e instanceof Error ? e.message : "not saved"}`); }
    }
    setBusy(false); setDrafts({});
    if (ok) { setNotice(`${ok} balance${ok === 1 ? "" : "s"} set.`); onSaved(); }
    if (failed.length) setError(failed.join(" · "));
    await load();
  };
  return (
    <div className="space-y-3" data-testid="leave-opening">
      <Card className="p-4">
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p className="text-sm text-foreground-700">Type each person&rsquo;s balance in hours as at today, e.g. from the last payslip or the previous payroll system. Only changed cells are saved, each as an opening-balance entry for the difference, so the ledger shows where every hour came from. Full-time 38 h a week: 4 weeks annual leave = 152 h, 10 days personal / carer&rsquo;s leave = 76 h.</p>
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <div className="mt-3 max-w-xl"><ReasonBox rows={1} max={200} value={reason} onChange={setReason} hint="Kept with each entry" testId="leave-opening-reason" /></div>
      </Card>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
      {notice ? <p role="status" className={NOTICE}>{notice}</p> : null}
      {data ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-background-100 text-xs uppercase tracking-wide text-foreground-600"><tr><th className="px-3 py-2">Staff</th>{cols.map((t) => <th key={t.id} className="px-3 py-2">{t.name} (h)</th>)}</tr></thead>
            <tbody className="divide-y divide-background-200">
              {data.rows.map((r) => (
                <tr key={r.profileId}>
                  <td className="px-3 py-2 font-medium text-foreground-900">{r.name}</td>
                  {cols.map((t) => { const k = `${r.profileId}|${t.id}`; return <td key={t.id} className="px-3 py-1.5">
                    <TextInput type="number" step="0.01" className="w-28" placeholder={String(Number(r.balances[t.id] ?? 0))} value={drafts[k] ?? ""} onChange={(e) => setDrafts({ ...drafts, [k]: e.target.value })} data-testid={`leave-opening-${r.profileId}-${t.code}`} />
                  </td>; })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center gap-3 border-t border-background-200 p-3">
            <NeedsButton missing={[changes.length ? "" : "a changed balance", reasonMissing(reason)]} disabled={busy} onClick={() => void save()} data-testid="leave-opening-save">{busy ? "Saving…" : `Save ${changes.length || ""} balance${changes.length === 1 ? "" : "s"}`}</NeedsButton>
            <span className="text-xs text-foreground-500">The grey number in each box is the current balance.</span>
          </div>
        </Card>
      ) : !error ? <p className="text-sm text-foreground-600">Loading balances…</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ reports */
function LeaveReports({ refreshKey }: { refreshKey: number }) {
  const fy = financialYear();
  const [range, setRange] = useState(fy);
  const [data, setData] = useState<LeaveReport | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true; setError("");
    leaveReport(range.from, range.to).then((r) => { if (live) setData(r); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The leave report could not be loaded."); });
    return () => { live = false; };
  }, [range, refreshKey]);
  const balanceTypes = (data?.types ?? []).filter((t) => t.requiresBalance);
  const liability = (r: LeaveReport["rows"][number]) => r.hourlyRate === null ? null
    : balanceTypes.filter((t) => t.isPaid).reduce((sum, t) => sum + Math.max(0, Number(r.balances[t.id] ?? 0)) * Number(r.hourlyRate), 0);
  const total = (data?.rows ?? []).reduce((s, r) => s + (liability(r) ?? 0), 0);
  const csv = () => {
    if (!data) return;
    const head = ["Staff", "Job title", "Employment", ...data.types.map((t) => `${t.name} taken (h)`), ...balanceTypes.map((t) => `${t.name} balance (h)`), "Pending (h)", "Hourly rate", "Leave liability"];
    const lines = data.rows.map((r) => [r.name, r.jobTitle ?? "", r.employmentType ?? "", ...data.types.map((t) => r.taken[t.id] ?? 0), ...balanceTypes.map((t) => r.balances[t.id] ?? 0),
      Object.values(r.pending).reduce((a, b) => a + Number(b), 0), r.hourlyRate ?? "", liability(r)?.toFixed(2) ?? ""]);
    const text = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = `leave-report-${range.from}-to-${range.to}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-3" data-testid="leave-reports">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label="From"><TextInput type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
        <Field label="To"><TextInput type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
        <Button size="sm" variant="outline" onClick={() => setRange(fy)}>This financial year</Button>
        <Button size="sm" variant="outline" onClick={() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); setRange(financialYear(d)); }}>Last financial year</Button>
        <Button size="sm" className="ml-auto" disabled={!data} onClick={csv} data-testid="leave-report-csv"><i className="ri-download-2-line" /> CSV</Button>
      </Card>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {data ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm" data-testid="leave-report-table">
            <thead className="bg-background-100 text-xs uppercase tracking-wide text-foreground-600">
              <tr><th className="px-3 py-2" rowSpan={2}>Staff</th><th className="px-3 py-1 text-center" colSpan={data.types.length}>Taken in the period (h)</th><th className="px-3 py-1 text-center" colSpan={balanceTypes.length}>Balance today (h)</th><th className="px-3 py-2 text-right" rowSpan={2}>Pending</th><th className="px-3 py-2 text-right" rowSpan={2}>Liability</th></tr>
              <tr>{data.types.map((t) => <th key={t.id} className="px-2 py-1 text-right font-medium normal-case">{t.name}</th>)}{balanceTypes.map((t) => <th key={t.id} className="px-2 py-1 text-right font-medium normal-case">{t.name}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-background-200">
              {data.rows.map((r) => { const l = liability(r); const pending = Object.values(r.pending).reduce((a, b) => a + Number(b), 0); return (
                <tr key={r.profileId}>
                  <td className="px-3 py-2 font-medium text-foreground-900">{r.name}{r.jobTitle ? <span className="block text-xs font-normal text-foreground-500">{r.jobTitle}</span> : null}</td>
                  {data.types.map((t) => <td key={t.id} className="px-2 py-2 text-right">{r.taken[t.id] ? Number(r.taken[t.id]).toFixed(2) : <span className="text-foreground-300">–</span>}</td>)}
                  {balanceTypes.map((t) => <td key={t.id} className={`px-2 py-2 text-right ${Number(r.balances[t.id] ?? 0) < 0 ? "text-rose-700" : ""}`}>{Number(r.balances[t.id] ?? 0).toFixed(2)}</td>)}
                  <td className="px-3 py-2 text-right">{pending ? pending.toFixed(2) : ""}</td>
                  <td className="px-3 py-2 text-right">{l === null ? <span className="text-xs text-foreground-400">no pay setup</span> : money(l)}</td>
                </tr>); })}
            </tbody>
            <tfoot><tr className="border-t-2 border-background-300 font-semibold"><td className="px-3 py-2" colSpan={data.types.length + balanceTypes.length + 2}>Total paid leave liability (annual, personal / carer&rsquo;s, long service balances × hourly rate)</td><td className="px-3 py-2 text-right" data-testid="leave-report-total">{money(total)}</td></tr></tfoot>
          </table>
        </Card>
      ) : !error ? <p className="text-sm text-foreground-600">Loading the report…</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Xero Payroll AU leave types */
function XeroLeaveMatch() {
  const [state, setState] = useState<XeroLinkState | null>(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { xeroLinkState().then(setState).catch(() => setHidden(true)); }, []);
  if (hidden || !state) return null;
  const xero = state.leaveTypes ?? [];
  const save = async (typeId: string, xeroId: string) => { try { setError(""); setState(await xeroLeaveMap(typeId, xeroId || null)); } catch (e) { setError(e instanceof Error ? e.message : "The match could not be saved."); } };
  return (
    <Card className="mt-6 p-5">
      <div data-testid="leave-xero-match">
        <h2 className="font-heading text-base font-bold text-foreground-950">Xero Payroll leave types</h2>
        <p className="mt-1 text-sm text-foreground-600">{xero.length ? "Each leave type is matched to the Xero leave type of the same name when Xero is refreshed (Staff › Xero Export › Refresh from Xero); change a match here." : "No Xero leave types yet: connect Xero and press Refresh from Xero on Staff › Xero Export."}</p>
        {error ? <p role="alert" className={`mt-2 ${ALERT}`}>{error}</p> : null}
        {xero.length ? (
          <table className="mt-3 w-full max-w-2xl text-left text-sm"><tbody className="divide-y divide-background-200">
            {(state.skylineLeaveTypes ?? []).map((t) => <tr key={t.id}><td className="py-2 pr-3 font-medium text-foreground-900">{t.name}</td><td className="py-1.5">
              <Select value={t.xeroLeaveTypeId ?? ""} onChange={(e) => void save(t.id, e.target.value)} data-testid={`leave-xero-${t.code}`}>
                <option value="">Not matched</option>{xero.map((x) => <option key={x.id} value={x.id}>{x.name}{x.isPaid ? "" : " (unpaid)"}</option>)}
              </Select></td></tr>)}
          </tbody></table>
        ) : null}
      </div>
    </Card>
  );
}

function Balances({ staff, types }: { staff: Staff; types: LeaveType[] }) {
  const [profileId, setProfileId] = useState(staff[0]?.profileId ?? "");
  const [data, setData] = useState<LeaveBalances | null>(null);
  const [error, setError] = useState("");
  const [adjust, setAdjust] = useState<{ leaveTypeId: string; hours: string; reason: string; kind: "adjustment" | "opening" } | null>(null);
  const [busy, setBusy] = useState(false); const [dialogError, setDialogError] = useState("");
  const load = useCallback(async () => {
    if (!profileId) { setData(null); return; }
    try { setError(""); setData(await leaveBalances(profileId)); } catch (e) { setError(e instanceof Error ? e.message : "The balances could not be loaded."); }
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const save = async () => {
    if (!adjust) return;
    setBusy(true); setDialogError("");
    try { setData(await adjustLeave(profileId, adjust.leaveTypeId, Number(adjust.hours), adjust.reason, adjust.kind)); setAdjust(null); }
    catch (e) { setDialogError(e instanceof Error ? e.message : "The balance could not be adjusted."); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-4" data-testid="leave-balances-admin">
      <Card className="p-4"><Field label="Employee"><Select value={profileId} onChange={(e) => setProfileId(e.target.value)} data-testid="leave-balances-person">
        {staff.map((r) => <option key={r.profileId} value={r.profileId}>{r.name}</option>)}
      </Select></Field></Card>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {data ? <BalanceTable data={data} onAdjust={(leaveTypeId) => { setAdjust({ leaveTypeId, hours: "", reason: "", kind: "adjustment" }); setDialogError(""); }} /> : null}
      <Modal open={adjust !== null} title="Adjust a balance" onClose={() => setAdjust(null)}
        footer={<><Button variant="outline" onClick={() => setAdjust(null)}>Cancel</Button><NeedsButton missing={[Number(adjust?.hours) ? "" : "the hours", reasonMissing(adjust?.reason ?? "")]} disabled={busy} onClick={() => void save()} data-testid="leave-adjust-save">Save</NeedsButton></>}>
        {adjust ? (
          <div className="space-y-3" data-testid="leave-adjust-dialog">
            <Field label="Leave type"><Select value={adjust.leaveTypeId} onChange={(e) => setAdjust({ ...adjust, leaveTypeId: e.target.value })}>
              {types.filter((t) => t.requiresBalance).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select></Field>
            <Field label="Entry"><Select value={adjust.kind} onChange={(e) => setAdjust({ ...adjust, kind: e.target.value as "adjustment" | "opening" })}><option value="adjustment">Adjustment</option><option value="opening">Opening balance</option></Select></Field>
            <Field label="Hours (negative to deduct)" required><TextInput type="number" step="0.25" value={adjust.hours} onChange={(e) => setAdjust({ ...adjust, hours: e.target.value })} data-testid="leave-adjust-hours" /></Field>
            <ReasonBox rows={2} value={adjust.reason} onChange={(reason) => setAdjust({ ...adjust, reason })} testId="leave-adjust-reason" />
            {dialogError ? <p role="alert" className={ALERT}>{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}


export function BalanceTable({ data, onAdjust }: { data: LeaveBalances; onAdjust?: (leaveTypeId: string) => void }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm" data-testid="leave-balance-table">
        <thead className="bg-background-100 text-xs uppercase tracking-wide text-foreground-600"><tr>
          <th className="px-3 py-2">Leave type</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2 text-right">Available</th><th className="px-3 py-2 text-right">Pending</th><th className="px-3 py-2">Rule</th>{onAdjust ? <th className="px-3 py-2" /> : null}
        </tr></thead>
        <tbody className="divide-y divide-background-200">
          {data.balances.map((b) => (
            <tr key={b.leaveTypeId} data-testid={`leave-balance-${b.code}`}>
              <td className="px-3 py-2 font-medium text-foreground-900">{b.name}{b.isPaid ? "" : <span className="ml-1 text-xs text-foreground-500">(unpaid)</span>}</td>
              <td className="px-3 py-2 text-right">{b.requiresBalance ? hoursLabel(b.balanceHours) : <span className="text-foreground-400">—</span>}</td>
              <td className="px-3 py-2 text-right">{b.availableHours === null ? <span className="text-foreground-400">no limit</span> : hoursLabel(b.availableHours)}</td>
              <td className="px-3 py-2 text-right">{Number(b.pendingHours) ? hoursLabel(b.pendingHours) : ""}</td>
              <td className="px-3 py-2 text-xs text-foreground-600">{METHOD_LABEL[b.accrualMethod]}{b.accrualMethod === "long_service" && b.qualifyingYears !== null ? ` · ${Number(b.serviceYears ?? 0).toFixed(1)} of ${b.qualifyingYears} years` : ""}</td>
              {onAdjust ? <td className="px-3 py-2 text-right">{b.requiresBalance ? <Button size="sm" variant="outline" onClick={() => onAdjust(b.leaveTypeId)} data-testid={`leave-adjust-${b.code}`}>Adjust</Button> : null}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
      {data.ledger.length ? (
        <div className="border-t border-background-200 p-3">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-600">Ledger</h3>
          <ul className="space-y-0.5 text-xs text-foreground-700">
            {data.ledger.slice(0, 30).map((l) => <li key={l.id}>{fmtDate(l.effectiveDate)} · {l.leaveTypeName} · {l.entryKind} {Number(l.hours) > 0 ? "+" : ""}{Number(l.hours).toFixed(2)} h{l.reason ? ` · ${l.reason}` : ""}</li>)}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

function TypesAdmin({ types, onChanged }: { types: LeaveType[]; onChanged: (types: LeaveType[]) => void }) {
  const [editing, setEditing] = useState<Partial<LeaveType> & { id: string | null } | null>(null);
  const [policy, setPolicy] = useState<{ typeId: string; form: Partial<Record<keyof LeavePolicy, string>> } | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const reload = async () => onChanged(await listLeaveTypes());
  const saveType = async () => {
    if (!editing) return;
    setBusy(true); setError("");
    try { await saveLeaveType(editing.id, { code: editing.code, name: editing.name, description: editing.description, isPaid: editing.isPaid, requiresBalance: editing.requiresBalance, accrualMethod: editing.accrualMethod, sortOrder: editing.sortOrder, isActive: editing.isActive }); await reload(); setEditing(null); }
    catch (e) { setError(e instanceof Error ? e.message : "The leave type could not be saved."); }
    finally { setBusy(false); }
  };
  const savePolicy = async () => {
    if (!policy) return;
    setBusy(true); setError("");
    const f = policy.form; const num = (v?: string) => (v === undefined || v === "" ? null : Number(v));
    try {
      await saveLeavePolicy(policy.typeId, { effectiveFrom: f.effectiveFrom || undefined, hoursPerYear: num(f.hoursPerYear), daysPerYear: num(f.daysPerYear), daysPerOccasion: num(f.daysPerOccasion), paidDaysPerOccasion: num(f.paidDaysPerOccasion), accrualFraction: num(f.accrualFraction), qualifyingYears: num(f.qualifyingYears), note: f.note ?? "" });
      await reload(); setPolicy(null);
    } catch (e) { setError(e instanceof Error ? e.message : "The policy could not be saved."); }
    finally { setBusy(false); }
  };
  const openPolicy = (t: LeaveType) => setPolicy({ typeId: t.id, form: { effectiveFrom: new Date().toISOString().slice(0, 10), hoursPerYear: t.policy?.hoursPerYear?.toString() ?? "", daysPerYear: t.policy?.daysPerYear?.toString() ?? "", daysPerOccasion: t.policy?.daysPerOccasion?.toString() ?? "", paidDaysPerOccasion: t.policy?.paidDaysPerOccasion?.toString() ?? "", accrualFraction: t.policy?.accrualFraction?.toString() ?? "", qualifyingYears: t.policy?.qualifyingYears?.toString() ?? "", note: "" } });
  const editingType = editing;
  return (
    <div className="space-y-4" data-testid="leave-types">
      <div className="flex justify-end"><Button size="sm" onClick={() => setEditing({ id: null, name: "", code: "", description: "", isPaid: true, requiresBalance: false, accrualMethod: "none", sortOrder: 100, isActive: true })} data-testid="leave-type-new">New leave type</Button></div>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {types.map((t) => (
          <Card key={t.id} className="p-4"><div data-testid={`leave-type-${t.code}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="font-heading text-base font-bold text-foreground-950">{t.name} {t.isActive ? null : <Badge tone="muted">Inactive</Badge>}</h3><p className="text-xs text-foreground-600">{t.description}</p></div>
              <span className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setEditing({ ...t })}>Edit</Button><Button size="sm" variant="outline" onClick={() => openPolicy(t)} data-testid={`leave-policy-new-${t.code}`}>New policy version</Button></span>
            </div>
            <p className="mt-2 text-xs text-foreground-600">{t.isPaid ? "Paid" : "Unpaid"} · {METHOD_LABEL[t.accrualMethod]}{t.requiresBalance ? " · drawn from the balance" : ""}</p>
            <ul className="mt-2 space-y-1 text-xs text-foreground-700">
              {(t.policies ?? []).map((p) => (
                <li key={p.id} className={p.id === t.policy?.id ? "font-semibold" : ""}>
                  From {fmtDate(p.effectiveFrom)}{p.effectiveTo ? ` to ${fmtDate(p.effectiveTo)}` : ""}:
                  {p.hoursPerYear !== null ? ` ${p.hoursPerYear} h/year` : ""}{p.daysPerYear !== null ? ` ${p.daysPerYear} days/12 months` : ""}{p.daysPerOccasion !== null ? ` ${p.daysPerOccasion} days/occasion` : ""}
                  {p.paidDaysPerOccasion !== null ? ` first ${p.paidDaysPerOccasion} days paid` : ""}{p.accrualFraction !== null ? ` ${p.accrualFraction} of ordinary hours` : ""}{p.qualifyingYears !== null ? ` after ${p.qualifyingYears} years` : ""}
                  {p.note ? ` · ${p.note}` : ""}
                </li>
              ))}
            </ul>
          </div></Card>
        ))}
      </div>
      <Modal open={editingType !== null} title={editingType?.id ? "Edit leave type" : "New leave type"} onClose={() => setEditing(null)}
        footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button disabled={busy} onClick={() => void saveType()} data-testid="leave-type-save">Save</Button></>}>
        {editingType ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required><TextInput value={editingType.name ?? ""} onChange={(e) => setEditing({ ...editingType, name: e.target.value })} data-testid="leave-type-name" /></Field>
            <Field label="Code" hint="Letters, digits, underscores; fixed once created."><TextInput value={editingType.code ?? ""} disabled={Boolean(editingType.id)} onChange={(e) => setEditing({ ...editingType, code: e.target.value })} /></Field>
            <Field label="Accrual method"><Select value={editingType.accrualMethod ?? "none"} onChange={(e) => setEditing({ ...editingType, accrualMethod: e.target.value as LeaveType["accrualMethod"] })}>
              {(Object.keys(METHOD_LABEL) as LeaveType["accrualMethod"][]).map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
            </Select></Field>
            <Field label="Sort order"><TextInput type="number" value={editingType.sortOrder ?? 100} onChange={(e) => setEditing({ ...editingType, sortOrder: Number(e.target.value) })} /></Field>
            <div className="sm:col-span-2"><Field label="Description"><TextArea rows={2} value={editingType.description ?? ""} onChange={(e) => setEditing({ ...editingType, description: e.target.value })} /></Field></div>
            <Toggle label="Paid leave" checked={editingType.isPaid ?? true} onChange={(v) => setEditing({ ...editingType, isPaid: v })} />
            <Toggle label="Drawn from a balance" checked={editingType.requiresBalance ?? false} onChange={(v) => setEditing({ ...editingType, requiresBalance: v })} />
            <Toggle label="Active" checked={editingType.isActive ?? true} onChange={(v) => setEditing({ ...editingType, isActive: v })} />
          </div>
        ) : null}
      </Modal>
      <Modal open={policy !== null} title="New policy version" onClose={() => setPolicy(null)}
        footer={<><Button variant="outline" onClick={() => setPolicy(null)}>Cancel</Button><Button disabled={busy} onClick={() => void savePolicy()} data-testid="leave-policy-save">Save version</Button></>}>
        {policy ? (
          <div className="grid gap-3 sm:grid-cols-2" data-testid="leave-policy-dialog">
            <Field label="Effective from" required><TextInput type="date" value={policy.form.effectiveFrom ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, effectiveFrom: e.target.value } })} /></Field>
            <Field label="Hours per year (progressive)"><TextInput type="number" step="0.01" value={policy.form.hoursPerYear ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, hoursPerYear: e.target.value } })} /></Field>
            <Field label="Days per 12 months (entitlement)"><TextInput type="number" step="0.5" value={policy.form.daysPerYear ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, daysPerYear: e.target.value } })} /></Field>
            <Field label="Days per occasion"><TextInput type="number" step="0.5" value={policy.form.daysPerOccasion ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, daysPerOccasion: e.target.value } })} /></Field>
            <Field label="Paid days per occasion"><TextInput type="number" step="0.5" value={policy.form.paidDaysPerOccasion ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, paidDaysPerOccasion: e.target.value } })} /></Field>
            <Field label="Accrual fraction (long service)"><TextInput type="number" step="0.000001" value={policy.form.accrualFraction ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, accrualFraction: e.target.value } })} /></Field>
            <Field label="Qualifying years"><TextInput type="number" step="0.5" value={policy.form.qualifyingYears ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, qualifyingYears: e.target.value } })} /></Field>
            <div className="sm:col-span-2"><Field label="Note"><TextInput value={policy.form.note ?? ""} onChange={(e) => setPolicy({ ...policy, form: { ...policy.form, note: e.target.value } })} /></Field></div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
