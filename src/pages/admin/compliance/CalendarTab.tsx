/**
 * COMPLIANCE-MODULE section 3 (owner 2026-12-23): Compliance › Calendar. Every compliance date Skyline holds (public.compliance_calendar),
 * as a list (default) or a month grid, filtered by area, owner, source, state and "Only mine". A row opens that record's own drawer
 * (a policy in Policies, a register item, an employee, a course...), never a copy. "Download calendar" saves the shown items as an .ics
 * file. The settings drawer (?open=calendar:settings) holds the daily / Monday email settings (registered business rules) and the email log.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { AREAS } from "@/lib/complianceAreas";
import { CAL_STATE, SOURCES, addDays, calendarIcs, countLine, filterItems, monthGrid, parseAddresses, sourceName, type CalendarItem, type CalendarState } from "@/lib/complianceCalendar";
import type { Definition, Rule, Snapshot } from "@/pages/admin/businessRules/model";
import type { Access } from "./PoliciesTab";

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
const monthName = (m: string) => new Date(`${m}T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
const areaName = (id: string) => AREAS.find((a) => a.id === id)?.name ?? id;
const input = "min-h-[44px] rounded-lg border border-background-300 bg-white px-3 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Chip({ state }: { state: CalendarState }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${CAL_STATE[state].chip}`}>{CAL_STATE[state].label}</span>;
}

export default function CalendarTab({ access, open, onOpen, onClose }: { access: Access; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const navigate = useNavigate();
  const [data, setData] = useState<{ today: string; me: string | null; items: CalendarItem[] } | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<"list" | "month">("list");
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [area, setArea] = useState("");
  const [owner, setOwner] = useState("");
  const [source, setSource] = useState("");
  const [mine, setMine] = useState(false);
  const [ahead, setAhead] = useState("90");
  const [month, setMonth] = useState("");
  const [day, setDay] = useState<string | null>(null);

  const load = useCallback(async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
    // rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the calendar loads one year back and one year ahead; no configurable value.
    const { data: d, error: e } = await supabase.rpc("compliance_calendar", { p_from: addDays(today, -366), p_to: addDays(today, 366) });
    if (e) { setError(e.message || "The calendar could not be loaded."); return; }
    setData(d as { today: string; me: string | null; items: CalendarItem[] }); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  useEffect(() => { if (data && !month) setMonth(`${data.today.slice(0, 7)}-01`); }, [data, month]);

  const owners = useMemo(() => [...new Set((data?.items ?? []).map((i) => i.owner ?? "").filter(Boolean))].sort(), [data]);
  const filter = { search, state, area, owner, source, mine, me: data?.me ?? null };
  // rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the list shows overdue items and the chosen days ahead; the month grid shows the whole month; no configurable value.
  const shown = data ? filterItems(data.items, { ...filter, until: view === "list" && ahead !== "all" ? addDays(data.today, Number(ahead)) : null }) : [];
  const grid = data && month ? monthGrid(month, shown) : [];
  const monthItems = grid.flat().filter((c) => c.inMonth).flatMap((c) => c.items);
  const listed = view === "month" ? (day ? shown.filter((i) => i.date === day) : monthItems) : shown;
  const filtered = !!(search || state || area || owner || source || mine);

  const openItem = (i: CalendarItem) => navigate(i.link);
  const download = () => {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const blob = new Blob([calendarIcs(listed, window.location.origin, stamp)], { type: "text/calendar;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "skyline-compliance-calendar.ics"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const shiftMonth = (n: number) => { const d = new Date(`${month}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); setMonth(d.toISOString().slice(0, 10)); setDay(null); };

  return (
    <section className="space-y-4" data-testid="calendar-tab">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-background-300 bg-white p-1" role="group" aria-label="View">
          {(["list", "month"] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} data-testid={`calendar-view-${v}`}
            className={`min-h-[40px] rounded-md px-4 text-sm ${view === v ? "bg-primary-600 font-semibold text-white" : "text-foreground-700"}`}>{v === "list" ? "List" : "Month"}</button>)}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} onClick={download} disabled={!listed.length} data-testid="calendar-download">Download calendar</button>
          <button type="button" className={secondary} onClick={() => onOpen("calendar:settings")} data-testid="calendar-settings">Email settings</button>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <input className={`${input} lg:col-span-2`} placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" data-testid="calendar-search" />
        <select className={input} value={state} onChange={(e) => setState(e.target.value)} aria-label="State" data-testid="calendar-state">
          <option value="">Every state</option>{(Object.keys(CAL_STATE) as CalendarState[]).map((s) => <option key={s} value={s}>{CAL_STATE[s].label}</option>)}</select>
        <select className={input} value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area" data-testid="calendar-area">
          <option value="">Every area</option>{AREAS.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select className={input} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner" data-testid="calendar-owner">
          <option value="">Every owner</option>{owners.map((o) => <option key={o} value={o}>{o}</option>)}</select>
        <select className={input} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source" data-testid="calendar-source">
          <option value="">Every source</option>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="inline-flex min-h-[44px] items-center gap-2"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} data-testid="calendar-mine" /> Only mine</label>
        {view === "list" ? <label className="inline-flex items-center gap-2">Show
          <select className={input} value={ahead} onChange={(e) => setAhead(e.target.value)} data-testid="calendar-ahead">
            <option value="30">overdue + next 30 days</option><option value="90">overdue + next 90 days</option><option value="366">overdue + next 12 months</option><option value="all">everything</option></select></label> : null}
        <p className="text-foreground-600" data-testid="calendar-count">{data ? countLine(listed) : ""}</p>
      </div>

      {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}
        <button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}

      {!data && !error ? <LoadingState variant="panel" label="Loading the calendar" /> : null}

      {data && view === "month" ? <div className="rounded-xl border border-background-200 bg-white p-3" data-testid="calendar-month">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" className={secondary} onClick={() => shiftMonth(-1)} aria-label="Previous month">‹</button>
          <h3 className="font-heading text-base font-bold text-foreground-950" data-testid="calendar-month-name">{monthName(month)}</h3>
          <button type="button" className={secondary} onClick={() => shiftMonth(1)} aria-label="Next month">›</button>
        </div>
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-background-200 bg-background-200 text-xs">
          {WEEK.map((w) => <div key={w} className="bg-background-50 p-1 text-center font-semibold text-foreground-600">{w}</div>)}
          {grid.flat().map((c) => <button key={c.date} type="button" onClick={() => setDay(day === c.date ? null : c.date)} data-testid={`calendar-day-${c.date}`}
            aria-label={`${fmt(c.date)}: ${c.items.length} item${c.items.length === 1 ? "" : "s"}`}
            className={`min-h-[64px] bg-white p-1 text-left align-top sm:min-h-[92px] ${c.inMonth ? "" : "opacity-40"} ${day === c.date ? "ring-2 ring-inset ring-primary-500" : ""}`}>
            <span className={`block text-[11px] ${c.date === data.today ? "font-bold text-primary-700" : "text-foreground-600"}`}>{Number(c.date.slice(8))}</span>
            {c.items.slice(0, 2).map((i) => <span key={i.key} className={`mt-0.5 block truncate rounded px-1 text-[10px] sm:text-[11px] ${CAL_STATE[i.state].chip}`}>
              <span className="hidden sm:inline">{i.title}</span><span className="sm:hidden">{CAL_STATE[i.state].label}</span></span>)}
            {c.items.length > 2 ? <span className="mt-0.5 block text-[10px] text-foreground-500">+{c.items.length - 2} more</span> : null}
          </button>)}
        </div>
        <p className="mt-2 text-xs text-foreground-500">{day ? `Showing ${fmt(day)}. Select it again to show the whole month.` : "Select a day to list only that day."}</p>
      </div> : null}

      {data ? (listed.length ? <>
        <ul className="space-y-2 md:hidden" data-testid="calendar-cards">
          {listed.map((i) => <li key={i.key}><button type="button" onClick={() => openItem(i)} data-testid={`cal-card-${i.key}`} className="w-full rounded-xl border border-background-200 bg-white p-3 text-left">
            <span className="flex items-start justify-between gap-2"><span className="font-semibold text-foreground-950">{i.title}</span><Chip state={i.state} /></span>
            <span className="mt-1 block text-xs text-foreground-600">{fmt(i.date)} · {sourceName(i.source)}{i.owner ? ` · ${i.owner}` : ""}</span>
          </button></li>)}
        </ul>
        <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block">
          <table className="w-full text-sm" data-testid="calendar-table">
            <thead className="bg-background-50 text-left text-xs uppercase tracking-wide text-foreground-500"><tr>
              <th className="px-4 py-2">Date</th><th className="px-4 py-2">What</th><th className="px-4 py-2">Source</th><th className="px-4 py-2">Area</th><th className="px-4 py-2">Owner</th><th className="px-4 py-2">State</th></tr></thead>
            <tbody className="divide-y divide-background-100">
              {listed.map((i) => <tr key={i.key} tabIndex={0} className="cursor-pointer hover:bg-background-50 focus:bg-primary-50 focus:outline-none" data-testid={`cal-row-${i.key}`}
                onClick={() => openItem(i)} onKeyDown={(e) => { if (e.key === "Enter") openItem(i); }}>
                <td className="whitespace-nowrap px-4 py-3">{fmt(i.date)}</td>
                <td className="px-4 py-3"><span className="font-medium text-foreground-950">{i.title}</span>{i.detail ? <span className="block text-xs text-foreground-500">{i.detail}</span> : null}</td>
                <td className="px-4 py-3">{sourceName(i.source)}</td><td className="px-4 py-3">{areaName(i.area)}</td><td className="px-4 py-3">{i.owner ?? "—"}</td><td className="px-4 py-3"><Chip state={i.state} /></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </> : <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="calendar-empty">
        {filtered ? "Nothing matches these filters. Clear a filter to see more." : view === "month" ? "Nothing is due this month." : "Nothing is overdue or due in this period. Policies, risks, validations and other dates appear here as they are added."}</p>) : null}

      {open === "calendar:settings" ? <SettingsDrawer access={access} onClose={onClose} /> : null}
    </section>
  );
}

interface Settings { dailyOn: boolean; to: string; weeklyOn: boolean; dueSoonDays: number; lastRun: { on: string; result: string } | null;
  log: { id: string; at: string; kind: string; to: string; count: number; items: string[] | null; state: string }[] }
// rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the words for each email kind and delivery state; no configurable value.
const KIND: Record<string, string> = { daily: "Daily", weekly: "Monday summary", owner: "Owner" };
const DELIVERY: Record<string, string> = { queued: "Queued", sent: "Sent", delivered: "Delivered", held: "Held (testing mode)", failed: "Failed", unknown: "Not known" };

/** Saves one registered setting as a new published version from today (the same steps as Settings & Policies › All rules). */
async function publishSetting(identifier: string, value: unknown, reason: string): Promise<void> {
  const list = async () => {
    const { data, error } = await supabase.rpc("business_rules_admin", { p_command: "list" });
    if (error) throw error;
    const rule = (data as Snapshot).rules.find((r) => r.identifier === identifier);
    if (!rule) throw new Error("This setting is not registered yet.");
    return rule;
  };
  const rule: Rule = await list();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
  const live = rule.versions.filter((v) => v.state === "published" && v.definition.starts_on <= today)
    .sort((a, b) => b.definition.starts_on.localeCompare(a.definition.starts_on) || b.version - a.version)[0] ?? rule.versions[0];
  const definition: Definition = { ...live.definition, value, starts_on: today, ends_on: "" } as Definition;
  const saved = await supabase.rpc("business_rules_admin", { p_command: "save", p_payload: { rule_id: rule.id, expected_version: rule.versions[0].id, reason, definition } });
  if (saved.error) throw saved.error;
  const draft = (await list()).versions[0];
  if (draft.state !== "draft") throw new Error("The change could not be prepared. Try again.");
  const published = await supabase.rpc("business_rules_admin", { p_command: "publish", p_payload: { rule_id: rule.id, expected_version: draft.id, reason, definition: draft.definition } });
  if (published.error) throw published.error;
}

function SettingsDrawer({ access, onClose }: { access: Access; onClose: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [f, setF] = useState<{ dailyOn: boolean; to: string; weeklyOn: boolean } | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("compliance_calendar_settings");
    if (e) { setError(e.message || "The settings could not be loaded."); return; }
    const d = data as Settings; setS(d); setError("");
    setF((cur) => cur ?? { dailyOn: !!d.dailyOn, to: String(d.to ?? ""), weeklyOn: !!d.weeklyOn });
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const dirty = !!(s && f) && (f.dailyOn !== !!s.dailyOn || f.to.trim() !== String(s.to ?? "").trim() || f.weeklyOn !== !!s.weeklyOn);
  const tryClose = () => { if (dirty && !asking) setAsking(true); else onClose(); };
  const addresses = f ? parseAddresses(f.to) : { ok: [], bad: [] };
  // rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): only an Admin changes the email settings, never in Switch view; an address is needed to switch an email on; no configurable value.
  const canChange = access.edit && !!access.admin && !access.switchView;
  const why = access.switchView ? "Switch view is read-only." : !access.edit ? "The CEO reads the calendar; an Admin changes the email settings." : !access.admin ? "Only an Admin can change the email settings." : addresses.bad.length ? `Not an email address: ${addresses.bad.join(", ")}` : addresses.ok.length > 10 ? "Use at most 10 addresses." : f && (f.dailyOn || f.weeklyOn) && !addresses.ok.length ? "Add at least one address first." : !dirty ? "Nothing changed yet." : "";
  const save = async () => {
    if (!s || !f) return;
    setBusy(true); setError(""); setSaved("");
    try {
      const reason = "Compliance calendar email settings";
      const to = addresses.ok.join(", ");
      if (to !== String(s.to ?? "").trim()) await publishSetting("compliance.daily_email_to", to, reason);
      if (f.dailyOn !== !!s.dailyOn) await publishSetting("compliance.daily_email_on", f.dailyOn, reason);
      if (f.weeklyOn !== !!s.weeklyOn) await publishSetting("compliance.weekly_summary_on", f.weeklyOn, reason);
      setF({ ...f, to }); setSaved("Saved. The next email uses these settings.");
      setS(null); await load();
    } catch (e) {
      const m = (e as { message?: string }).message;
      setError(m || "The settings could not be saved. Try again.");
    } finally { setBusy(false); }
  };
  return <Drawer title="Compliance email settings" onClose={tryClose} width="wide" testId="calendar-settings-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {asking ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="calendar-discard">
        <p className="font-semibold text-amber-900">Discard changes?</p><p className="text-amber-900">These settings are not saved yet.</p>
        <div className="mt-2 flex gap-2"><button type="button" className={secondary} onClick={() => setAsking(false)}>Keep editing</button><button type="button" className={`${btn} bg-amber-600 text-white`} onClick={onClose} data-testid="calendar-discard-yes">Discard</button></div>
      </div> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{error} <button type="button" className="ml-2 font-semibold underline" onClick={() => void load()}>Try again</button></p> : null}
      {saved ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800" data-testid="calendar-saved">{saved}</p> : null}
      {!s || !f ? <LoadingState variant="panel" label="Loading the settings" /> : <>
        {/* // rule-policy: technical tasks-removed 2026-12-30 owner (TASKS-REMOVED): the timed job was removed, to be defined again; display only. */}
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="calendar-timer-off">The morning check is not running for now: its timed job was removed on 30 Dec 2026 until the flow is defined again. No compliance email is sent until then.</p>
        <p className="text-foreground-700">{brandText("At 7:00 each morning (Melbourne time) Skyline checks the calendar. When items have become overdue since the last check, one email lists them with their links; nothing new means no email. Owners with a Skyline login also get one email for each item of theirs that goes overdue. Emails follow testing mode.")}</p>
        <label className="flex min-h-[44px] items-center gap-3"><input type="checkbox" checked={f.dailyOn} onChange={(e) => setF({ ...f, dailyOn: e.target.checked })} disabled={!canChange} data-testid="calendar-daily-on" />
          <span><span className="font-semibold">Daily overdue email</span><span className="block text-xs text-foreground-500">Only items that became overdue since the last email.</span></span></label>
        <label className="flex min-h-[44px] items-center gap-3"><input type="checkbox" checked={f.weeklyOn} onChange={(e) => setF({ ...f, weeklyOn: e.target.checked })} disabled={!canChange} data-testid="calendar-weekly-on" />
          <span><span className="font-semibold">Monday summary</span><span className="block text-xs text-foreground-500">Every overdue item and every item due in the next {s.dueSoonDays} days.</span></span></label>
        <label className="block font-medium text-foreground-800">Send to (separate addresses with commas, at most 10)
          <textarea className={`${input} mt-1 w-full py-2`} rows={2} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} disabled={!canChange} data-testid="calendar-to" /></label>
        <p className="text-xs text-foreground-500">{s.lastRun ? `Last check ${fmt(s.lastRun.on)}: ${s.lastRun.result}.` : "No check has run yet. The first check only notes what is already overdue and sends nothing."} These settings are also on Settings & Policies › All rules.</p>

        <div>
          <h3 className="mb-2 font-semibold text-foreground-950">Email log</h3>
          {s.log.length ? <div className="overflow-x-auto rounded-lg border border-background-200"><table className="w-full text-sm" data-testid="calendar-log">
            <thead className="bg-background-50 text-left text-xs uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">To</th><th className="px-3 py-2">Items</th><th className="px-3 py-2">Delivered</th></tr></thead>
            <tbody className="divide-y divide-background-100">{s.log.map((l) => <tr key={l.id}>
              <td className="whitespace-nowrap px-3 py-2">{fmtTime(l.at)}<span className="block text-xs text-foreground-500">{KIND[l.kind] ?? l.kind}</span></td>
              <td className="px-3 py-2">{l.to}</td>
              <td className="px-3 py-2">{l.count}<span className="block text-xs text-foreground-500">{(l.items ?? []).slice(0, 3).join("; ")}{(l.items ?? []).length > 3 ? "…" : ""}</span></td>
              <td className="px-3 py-2">{DELIVERY[l.state] ?? l.state}</td></tr>)}</tbody></table></div>
            : <p className="rounded-lg border border-dashed border-background-300 p-4 text-center text-foreground-600" data-testid="calendar-log-empty">No compliance email has been sent yet.</p>}
        </div>
      </>}
    </div>
    <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-background-200 bg-white px-6 py-3">
      <button type="button" className={primary} disabled={!!why || busy} onClick={() => void save()} data-testid="calendar-save">{busy ? "Saving…" : "Save settings"}</button>
      <button type="button" className={secondary} onClick={tryClose}>Cancel</button>
      {why && s ? <span className="text-xs text-foreground-500" data-testid="calendar-save-reason">{why}</span> : null}
    </div>
  </Drawer>;
}
