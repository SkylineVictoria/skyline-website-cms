import { useDataChanged } from "@/lib/liveData";
import { Modal } from "@/components/hr/HrDrawer";
import PersonLine from "@/components/hr/PersonLine";
import { ALERT, Badge, PageHeader, Saved, SectionTabs, Toolbar } from "@/components/hr/HrUi";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Card, Field, Select, TextArea, TextInput, Toggle } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import Drawer from "@/components/hr/HrDrawer";
import AddLeave, { type AddPreset } from "@/pages/admin/components/hrms/AddLeave";
import CorrectBalance from "@/pages/admin/components/hrms/CorrectBalance";
import LeaveApprovals from "@/pages/admin/components/hrms/LeaveApprovals";
import PersonLeave from "@/pages/admin/components/hrms/PersonLeave";
import { financialYear, isoOf, plainHours, round2, STARTING_REASON, todayIso, UNPAID_CASUAL } from "@/lib/leaveWords";
import {
  adjustLeave, leaveCalendar, leaveReport, listLeaveTypes, saveLeavePolicy, saveLeaveType,
  type LeaveCalendar, type LeavePolicy, type LeaveReport, type LeaveType,
} from "@/lib/hrmsApi";
import LoadingState from "@/components/ui/LoadingState";
import { HrRows } from "@/components/hr/HrTable";
import { showName } from "@/lib/personName";
import { fmtDate, hoursLabel } from "@/lib/hrTime";
import { institutionToday } from "@/lib/timeZone";

const METHOD_LABEL: Record<LeaveType["accrualMethod"], string> = { progressive: "Builds up with every pay period", long_service: "Long service", entitlement: "A number of days every 12 months", per_occasion: "Each time it is needed", none: "No balance" };
// LEAVE-AU (owner 2026-12-06): an Australian leave module (NES leave types, Victorian public holidays, Xero Payroll AU leave types);
// every CMS user and the person's manager enter, approve and adjust leave for others, never their own.
const TABS = [
  // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  { id: "calendar", label: "Calendar", icon: "ri-calendar-2-line" }, { id: "approvals", label: "Approvals", icon: "ri-check-double-line" },
  { id: "opening", label: "Opening balances", icon: "ri-scales-3-line" },
  { id: "balances", label: "Balances", icon: "ri-file-list-3-line" }, { id: "reports", label: "Reports", icon: "ri-bar-chart-2-line" },
  { id: "types", label: "Types & policies", icon: "ri-settings-3-line" },
];
/** Two letters per type, so types are told apart without colour. */
const TYPE_LETTERS: Record<string, string> = { annual: "AL", personal: "PL", compassionate: "CL", fdv: "FV", long_service: "LS", unpaid: "UL", community_service: "CS", parental_unpaid: "PA" };
const lettersOf = (code: string, name: string) => TYPE_LETTERS[code] ?? name.slice(0, 2).toUpperCase();
const CELL = "border-background-400 bg-background-200 text-foreground-900", WAITING = "border-dashed border-primary-400 bg-primary-50 text-primary-900";
const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
type Staff = LeaveCalendar["staff"];

/** HR › Leave: calendar, approvals, leave entered for staff, opening balances, balances, reports and the NES leave types. */
export default function LeaveAdminPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") ?? "calendar", tab = TABS.some((t) => t.id === asked) ? asked : "calendar";
  const [staff, setStaff] = useState<Staff | null>(null);
  const [types, setTypes] = useState<LeaveType[] | null>(null);
  const [error, setError] = useState("");
  const [person, setPerson] = useState(""); // on Balances: Add leave starts with them
  const [refresh, setRefresh] = useState(0);
  // the former "Add leave" tab opens the drawer
  const [preset, setPreset] = useState<AddPreset | null>(asked === "add" ? { profileIds: [], date: "" } : null);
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
      <PageHeader title="Leave"
        actions={<Button icon="ri-add-line" disabled={!staff || !types} onClick={() => setPreset({ profileIds: tab === "balances" && person ? [person] : [], date: "" })} data-testid="leave-add-open">Add leave</Button>} />
      <SectionTabs tabs={TABS} active={tab} onChange={(id) => setParams(id === "calendar" ? {} : { tab: id })} />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      {tab === "calendar" ? <LeaveCalendarView refreshKey={refresh} onAdd={(p) => setPreset(p)} /> : null}
      {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
      {tab === "approvals" ? <LeaveApprovals refreshKey={refresh} /> : null}
      {tab === "opening" && types ? <OpeningBalances refreshKey={refresh} onSaved={changed} /> : null}
      {tab === "balances" && staff && types ? <Balances staff={staff} person={person || staff[0]?.profileId || ""} onPerson={setPerson} /> : null}
      {tab === "reports" ? <LeaveReports refreshKey={refresh} /> : null}
      {tab === "types" && types ? <TypesAdmin types={types} onChanged={(t) => setTypes(t)} /> : null}
      {preset && staff && types ? (
        <AddLeave staff={staff} types={types} preset={preset} onAdded={changed} onClose={() => setPreset(null)} />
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
      <Toolbar>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" onClick={() => shift(-1)} aria-label="Previous month" title="Previous month"><i className="ri-arrow-left-s-line" /></Button>
          <span className="min-w-[9rem] text-center text-sm font-semibold text-foreground-950" data-testid="leave-calendar-month">{label}</span>
          <Button size="sm" variant="outline" onClick={() => shift(1)} aria-label="Next month" title="Next month"><i className="ri-arrow-right-s-line" /></Button>
          <Button size="sm" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>Today</Button>
        </div>
        <div className="w-full sm:w-56"><TextInput type="search" aria-label="Find a person" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a person" /></div>
        <p className="px-1 text-sm text-foreground-700 sm:ml-auto" data-testid="leave-away-today">
          {data ? (awayToday.length ? <>Away today: {awayToday.map((l) => showName(data.staff.find((s) => s.profileId === l.profileId)?.name)).join(", ")}</> : "Nobody is on leave today.") : null}
        </p>
      </Toolbar>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {!data && !error ? <LoadingState variant="table" columns={8} label="Loading the calendar" /> : null}
      {data ? (
        <div className="fade-in rounded-card border border-background-200 bg-background-50" data-content><div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Leave calendar">
          <table className="w-full border-collapse text-xs" data-testid="leave-calendar-grid">
            <thead><tr>
              <th className="sticky left-0 z-10 min-w-[11rem] bg-background-100 px-2 py-2 text-left font-semibold text-foreground-700">Staff</th>
              {days.map((d) => {
                // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                const hol = holidays.get(d.iso); const weekend = d.dow === 0 || d.dow === 6;
                return <th key={d.iso} title={hol ?? undefined} className={`min-w-[2rem] px-0.5 py-1 text-center font-medium ${hol ? "bg-background-300 text-foreground-900" : weekend ? "bg-background-200 text-foreground-600" : "bg-background-100 text-foreground-700"} ${d.iso === today ? "font-bold text-foreground-950 shadow-[inset_0_-2px_0_oklch(var(--primary-500))]" : ""}`}>
                  <span className="block text-[10px] uppercase">{"SMTWTFS"[d.dow]}</span>{d.day}{hol ? <i className="ri-flag-line block text-[10px]" /> : null}
                </th>;
              })}
            </tr></thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.profileId} className="border-t border-background-200">
                  <td className="sticky left-0 z-10 bg-background-50 px-2 py-1.5 font-medium text-foreground-900">{showName(s.name)}<PersonLine profileId={s.profileId} /></td>
                  {days.map((d) => {
                    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                    const c = cell.get(`${s.profileId}|${d.iso}`); const hol = holidays.get(d.iso); const weekend = d.dow === 0 || d.dow === 6;
                    // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                    if (c) return <td key={d.iso} className="p-0.5"><button type="button" onClick={() => setOpen(c.leave)} title={`${c.leave.typeName} · ${hoursLabel(c.hours)}${c.leave.status === "pending" ? " · pending" : ""}`}
                      // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                      className={`h-7 w-full rounded border text-[11px] font-semibold ${c.leave.status === "pending" ? WAITING : CELL}`} data-testid={`leave-cell-${s.profileId}-${d.iso}`}>
                      {lettersOf(c.leave.typeCode, c.leave.typeName)}</button></td>;
                    return <td key={d.iso} className={`p-0.5 ${hol ? "bg-background-200" : weekend ? "bg-background-100" : ""}`}>
                      {hol || weekend ? null : <button type="button" aria-label={`Add leave for ${s.name} on ${fmtDate(d.iso)}`} onClick={() => onAdd({ profileIds: [s.profileId], date: d.iso })}
                        className="h-7 w-full rounded group text-foreground-600 hover:bg-background-200"><i className="ri-add-line opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" /></button>}
                    </td>;
                  })}
                </tr>
              ))}
              {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
              {!staff.length ? <tr><td colSpan={days.length + 1} className="px-3 py-4 text-sm text-foreground-600">No active staff.</td></tr> : null}
            </tbody>
          </table></div>
          <div className="flex flex-wrap items-center gap-2 border-t border-background-200 p-3 text-xs text-foreground-700">
            {[...new Map((data.leave).map((l) => [l.typeCode, l.typeName])).entries()].map(([code, name]) => <span key={code} className="inline-flex items-center gap-1.5"><b className={`rounded border px-1.5 py-0.5 ${CELL}`}>{lettersOf(code, name)}</b>{name}</span>)}
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            <span className={`rounded border px-2 py-0.5 ${WAITING}`}>Waiting for approval</span>
            <span className="rounded bg-background-300 px-2 py-0.5 text-foreground-900"><i className="ri-flag-line" aria-hidden="true" /> Public holiday</span>
            {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
            {data.holidays.map((h) => <span key={h.date} className="text-foreground-500">{fmtDate(h.date, { day: "numeric", month: "short" })} {h.name}</span>)}
          </div>
        </div>
      ) : null}
      {open && data ? <LeaveDetail leave={open} name={showName(data.staff.find((s) => s.profileId === open.profileId)?.name)} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function LeaveDetail({ leave, name, onClose }: { leave: LeaveCalendar["leave"][number]; name: string; onClose: () => void }) {
  return (
    <Drawer title={name} subtitle={leave.typeName} width="narrow" status={<Badge tone={leave.status === "approved" ? "success" : "warn"}>{leave.status === "approved" ? "Approved" : "Waiting for approval"}</Badge>} testId="leave-detail" onClose={onClose}>
      <div className="space-y-2 text-sm text-foreground-800">
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        {leave.isPaid ? null : <p className="text-xs text-foreground-600">{leave.casualUnpaid ? UNPAID_CASUAL : "Unpaid"}</p>}
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p>{fmtDate(leave.start)}{leave.end !== leave.start ? ` – ${fmtDate(leave.end)}` : ""} · {hoursLabel(leave.hours)}</p>
        {leave.note ? <p className="text-foreground-700">{leave.note}</p> : null}
        {/* // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value. */}
        <p className="text-xs text-foreground-500">Approve, decline or cancel it in the Approvals tab.</p>
      </div>
    </Drawer>
  );
}

/* ------------------------------------------------------------------ opening balances (everyone at once) */
// HR-PEOPLE-CLEAR (owner 2026-12-30): the starting balances of everybody, in days or hours, each box saying what is there now and after; one person at a time with the shared form.
// rule-policy: technical hr-people-clear 2026-12-30 owner (HR-PEOPLE-CLEAR): words and layout; the entries stay opening balances for the difference (LEAVE-AU); no configurable value.
function OpeningBalances({ refreshKey, onSaved }: { refreshKey: number; onSaved: () => void }) {
  const [data, setData] = useState<LeaveReport | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [drafts, setDrafts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState(STARTING_REASON), [busy, setBusy] = useState(false), [one, setOne] = useState<{ id: string; name: string } | null>(null);
  const load = useCallback(async () => { try { setError(""); const t = todayIso(); setData(await leaveReport(t, t)); } catch (e) { setError(e instanceof Error ? e.message : "The balances could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const cols = (data?.types ?? []).filter((t) => t.requiresBalance), nowOf = (profileId: string, typeId: string) => Number(data?.rows.find((r) => r.profileId === profileId)?.balances[typeId] ?? 0);
  const changes = Object.entries(drafts).filter(([, v]) => v.trim() !== "").map(([k, v]) => { const [profileId, typeId] = k.split("|"); return { profileId, typeId, target: Number(v), diff: round2(Number(v) - nowOf(profileId, typeId)) }; }).filter((c) => Number.isFinite(c.target) && c.diff !== 0);
  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    let ok = 0; const failed: string[] = [];
    for (const c of changes) {
      try { await adjustLeave(c.profileId, c.typeId, c.diff, `${reason} (set to ${c.target} h)`, "opening"); ok += 1; }
      catch (e) { failed.push(`${data?.rows.find((r) => r.profileId === c.profileId)?.name}: ${e instanceof Error ? e.message : "not saved"}`); }
    }
    setBusy(false); setDrafts({});
    if (ok) { setNotice(`${ok} starting balance${ok === 1 ? "" : "s"} set.`); onSaved(); }
    if (failed.length) setError(failed.join(" · "));
    await load();
  };
  return (
    <div className="space-y-3" data-testid="leave-opening">
      <Saved text={notice} onDone={() => setNotice("")} testId="leave-opening-saved" />
      <Card className="p-4">
        <p className="text-sm text-foreground-700">Set the starting balance from the old payroll. Type the whole balance as it should be today, in hours; boxes you leave blank stay as they are. To type days, or to fix a mistake, press Correct a balance beside the person.</p>
        <div className="mt-3 max-w-xl"><ReasonBox rows={1} max={200} value={reason} onChange={setReason} hint="Kept in their history" testId="leave-opening-reason" /></div>
      </Card>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {data ? (
        <div className="fade-in space-y-3"><HrRows>
            <thead><tr><th>Staff</th>{cols.map((t) => <th key={t.id}>{t.name} (hours)</th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-background-200">
              {data.rows.map((r) => (
                <tr key={r.profileId}>
                  <td data-label="" className="font-semibold text-foreground-950">{showName(r.name)}<PersonLine profileId={r.profileId} /></td>
                  {cols.map((t) => { const k = `${r.profileId}|${t.id}`, now = nowOf(r.profileId, t.id), typed = drafts[k] ?? "", after = typed.trim() === "" || !Number.isFinite(Number(typed)) ? null : Number(typed); return <td key={t.id}>
                    <TextInput type="number" step="0.01" className="w-28" aria-label={`${t.name} of ${showName(r.name)}, in hours`} value={typed} onChange={(e) => setDrafts({ ...drafts, [k]: e.target.value })} data-testid={`leave-opening-${r.profileId}-${t.code}`} />
                    <span className="mt-1 block text-xs tabular-nums text-foreground-600">Now {plainHours(now)}{after === null ? "" : `, after ${plainHours(after)}`}</span></td>; })}
                  <td data-label="" className="text-right"><Button size="sm" variant="outline" onClick={() => setOne({ id: r.profileId, name: showName(r.name) })} data-testid={`leave-correct-${r.profileId}`}>Correct a balance</Button></td>
                </tr>
              ))}
            </tbody>
          </HrRows>
          <NeedsButton missing={[changes.length ? "" : "a changed balance", reasonMissing(reason)]} disabled={busy} onClick={() => void save()} data-testid="leave-opening-save">{busy ? "Saving…" : `Save ${changes.length || ""} starting balance${changes.length === 1 ? "" : "s"}`}</NeedsButton>
        </div>
      ) : !error ? <LoadingState variant="table" columns={4} label="Loading balances" /> : null}
      {one ? <CorrectBalance profileId={one.id} name={one.name} onClose={() => setOne(null)} onSaved={(text) => { setNotice(`${one.name}. ${text}`); setOne(null); onSaved(); void load(); }} /> : null}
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
      <Toolbar>
        <div className="w-full sm:w-40"><TextInput type="date" aria-label="From" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div><span className="text-sm text-foreground-600">to</span>
        <div className="w-full sm:w-40"><TextInput type="date" aria-label="To" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
        <Button size="sm" variant="outline" onClick={() => setRange(fy)}>This financial year</Button>
        <Button size="sm" variant="outline" onClick={() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); setRange(financialYear(d)); }}>Last financial year</Button>
        <Button size="sm" variant="outline" icon="ri-download-2-line" className="sm:ml-auto" disabled={!data} onClick={csv} data-testid="leave-report-csv">Download CSV</Button>
      </Toolbar>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {data ? (
        <div className="fade-in overflow-x-auto rounded-card border border-background-200 bg-background-50" data-content tabIndex={0} role="region" aria-label="Leave report">
          <table className="w-full min-w-[900px] text-left text-sm tabular-nums" data-testid="leave-report-table">
            <thead className="bg-background-100 text-xs text-foreground-600">
              <tr><th className="px-3 py-2" rowSpan={2} scope="col">Staff</th><th className="px-3 py-1 text-center" colSpan={data.types.length}>Taken in the period (h)</th><th className="px-3 py-1 text-center" colSpan={balanceTypes.length}>Balance today (h)</th><th className="px-3 py-2 text-right" rowSpan={2} scope="col">Pending</th><th className="px-3 py-2 text-right" rowSpan={2} scope="col">Liability</th></tr>
              <tr>{data.types.map((t) => <th key={t.id} className="px-2 py-1 text-right font-medium">{t.name}</th>)}{balanceTypes.map((t) => <th key={t.id} className="px-2 py-1 text-right font-medium">{t.name}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-background-200">
              {data.rows.map((r) => { const l = liability(r); const pending = Object.values(r.pending).reduce((a, b) => a + Number(b), 0); return (
                <tr key={r.profileId}>
                  <td className="px-3 py-2 font-semibold text-foreground-950">{showName(r.name)}<PersonLine profileId={r.profileId} /></td>
                  {data.types.map((t) => <td key={t.id} className="px-2 py-2 text-right">{r.taken[t.id] ? Number(r.taken[t.id]).toFixed(2) : <span className="text-foreground-300">–</span>}</td>)}
                  {balanceTypes.map((t) => <td key={t.id} className={`px-2 py-2 text-right ${Number(r.balances[t.id] ?? 0) < 0 ? "text-foreground-950" : ""}`}>{Number(r.balances[t.id] ?? 0).toFixed(2)}</td>)}
                  <td className="px-3 py-2 text-right">{pending ? pending.toFixed(2) : ""}</td>
                  <td className="px-3 py-2 text-right">{l === null ? <span className="text-xs text-foreground-400">no pay setup</span> : money(l)}</td>
                </tr>); })}
            </tbody>
            <tfoot><tr className="border-t-2 border-background-300 font-semibold"><td className="px-3 py-2" colSpan={data.types.length + balanceTypes.length + 2}>Total paid leave liability (annual, personal / carer&rsquo;s, long service balances × hourly rate)</td><td className="px-3 py-2 text-right" data-testid="leave-report-total">{money(total)}</td></tr></tfoot>
          </table>
        </div>
      ) : !error ? <LoadingState variant="table" columns={6} label="Loading the report" /> : null}
    </div>
  );
}

/** One person's leave, exactly as on their own Leave tab. */
function Balances({ staff, person, onPerson }: { staff: Staff; person: string; onPerson: (id: string) => void }) {
  const one = staff.find((s) => s.profileId === person);
  return <div className="space-y-4" data-testid="leave-balances-admin">
    <Toolbar><div className="w-full sm:w-72"><Select aria-label="Employee" value={person} onChange={(e) => onPerson(e.target.value)} data-testid="leave-balances-person">
      {staff.map((r) => <option key={r.profileId} value={r.profileId}>{showName(r.name)}</option>)}
    </Select></div>{person ? <div className="min-w-0 text-sm"><PersonLine profileId={person} /></div> : null}</Toolbar>
    {one ? <PersonLeave key={person} profileId={person} name={showName(one.name)} add={false} /> : <p className="text-sm text-foreground-600">No active staff.</p>}
  </div>;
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
  // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged.
  const openPolicy = (t: LeaveType) => setPolicy({ typeId: t.id, form: { effectiveFrom: institutionToday(), hoursPerYear: t.policy?.hoursPerYear?.toString() ?? "", daysPerYear: t.policy?.daysPerYear?.toString() ?? "", daysPerOccasion: t.policy?.daysPerOccasion?.toString() ?? "", paidDaysPerOccasion: t.policy?.paidDaysPerOccasion?.toString() ?? "", accrualFraction: t.policy?.accrualFraction?.toString() ?? "", qualifyingYears: t.policy?.qualifyingYears?.toString() ?? "", note: "" } });
  const editingType = editing;
  return (
    <div className="space-y-4" data-testid="leave-types">
      <div className="flex justify-end"><Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setEditing({ id: null, name: "", code: "", description: "", isPaid: true, requiresBalance: false, accrualMethod: "none", sortOrder: 100, isActive: true })} data-testid="leave-type-new">New leave type</Button></div>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {types.map((t) => (
          <Card key={t.id} className="p-4"><div data-testid={`leave-type-${t.code}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="text-sm font-semibold text-foreground-950">{t.name} {t.isActive ? null : <Badge tone="muted">Inactive</Badge>}</h3><p className="text-xs text-foreground-600">{t.description}</p></div>
              <span className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setEditing({ ...t })}>Edit</Button><Button size="sm" variant="outline" onClick={() => openPolicy(t)} data-testid={`leave-policy-new-${t.code}`}>New policy version</Button></span>
            </div>
            <p className="mt-2 text-xs text-foreground-600">{t.isPaid ? "Paid" : "Unpaid"}{t.casualUnpaid ? ", unpaid for casual staff" : ""} · {METHOD_LABEL[t.accrualMethod]}{t.requiresBalance ? " · drawn from the balance" : ""}</p>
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
