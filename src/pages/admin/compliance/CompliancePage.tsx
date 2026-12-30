/**
 * COMPLIANCE-MODULE section 1 (owner 2026-12-23: "create whole module under compliance", "go ahead build section 1"): the Compliance menu
 * item. One address, /admin/compliance, each tab ?tab=<name>; every check, list and quality area opens in a right-side drawer
 * (?open=check:<id> | area:<id> | list:<fix|watch|all>), the browser's Back closes it, and a check's screen opens in the record drawer
 * over this one (?from=compliance). Tabs of later sections are greyed with the step that brings them. The check runs from Skyline's records
 * when the page opens and again after any change (useDataChanged); the day's score is saved once a day (compliance_score_save).
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import PoliciesTab, { type Access } from "./PoliciesTab";
import CalendarTab from "./CalendarTab";
import PackTab from "./PackTab";
import RegistersTab from "./RegistersTab";
import ValidationTab from "./ValidationTab";
import AuditorTab from "./AuditorTab";
import MoreTab from "./MoreTab";
import RulesTab from "./RulesTab";
import { loadComplianceItems } from "@/lib/complianceLoad";
import { STATE_ORDER, type CheckState } from "@/lib/complianceCheck";
import { AREAS, STATE_TEXT, byArea, fixAddress, scoreOf, stateChanges, withArea, type AreaItem } from "@/lib/complianceAreas";

type Review = { id: number; check_id: string; note: string; state: string | null; reviewer_name: string | null; at: string };
type Day = { day: string; ok_count: number; total: number; states: Record<string, string> };

// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the module's tabs and the step that brings each; no configurable value.
const TABS: { id: string; label: string; step?: number }[] = [
  { id: "overview", label: "Overview" }, { id: "calendar", label: "Calendar" }, { id: "policies", label: "Policies" },
  { id: "registers", label: "Registers" }, { id: "validation", label: "Validation plan" }, { id: "more", label: "Plans and reviews" },
  { id: "pack", label: "Self-assurance pack" }, { id: "auditor", label: "Auditor access" }, { id: "rules", label: "Rules" },
];
const fmt = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Melbourne" });
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value.
const fmtTime = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });

function Chip({ state }: { state: CheckState }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATE_TEXT[state].chip}`}>{STATE_TEXT[state].label}</span>;
}

export default function CompliancePage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [access, setAccess] = useState<(Access & { studentSupport?: boolean }) | null>(null);
  // Student Support without Compliance access sees only Registers › Student wellbeing.
  const supportOnly = Boolean(access && !access.read && access.studentSupport);
  const tab = supportOnly ? "registers" : TABS.some((t) => t.id === params.get("tab") && !t.step) ? (params.get("tab") as string) : "overview";
  const open = params.get("open");
  const [items, setItems] = useState<AreaItem[] | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [dates, setDates] = useState<{ overdue: number; due: number } | null>(null);
  const [auditors, setAuditors] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saved = useRef("");
  useEffect(() => { void supabase.rpc("compliance_access").then(({ data }) => setAccess((data as Access | null) ?? { read: false, edit: false, approve: false, ceo: false, switchView: false })); }, []);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const list = (await loadComplianceItems()).map(withArea);
      setItems(list); setError("");
      const states = Object.fromEntries(list.map((i) => [i.id, i.state]));
      const key = JSON.stringify(states);
      // the day's score: saved when it differs from what this page saved last (the save itself announces a change)
      const { data: acc } = await supabase.rpc("compliance_access");
      const a = acc as Access | null;
      if (key !== saved.current && a?.edit && !a.switchView) { saved.current = key; await supabase.rpc("compliance_score_save", { p_states: states }); }
      const since = new Date(Date.now() - 366 * 86400000).toISOString().slice(0, 10);
      const [d, r] = await Promise.all([
        supabase.from("compliance_daily_scores").select("day,ok_count,total,states").gte("day", since).order("day"),
        // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value.
        supabase.from("compliance_check_reviews").select("id,check_id,note,state,reviewer_name,at").order("at", { ascending: false }).limit(500),
      ]);
      setDays((d.data ?? []) as Day[]); setReviews((r.data ?? []) as Review[]);
      // the Overview cards: compliance dates overdue / due soon (the calendar) and auditor links still open
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
      const ahead = new Date(Date.now() + 366 * 86400000).toISOString().slice(0, 10);
      const [cal, aud] = await Promise.all([
        supabase.rpc("compliance_calendar", { p_from: since, p_to: ahead }),
        a?.read ? supabase.rpc("compliance_auditor_list") : Promise.resolve({ data: null, error: null }),
      ]);
      const calItems = ((cal.data as { items?: { state: string; date: string }[] } | null)?.items ?? []);
      setDates(cal.error ? null : { overdue: calItems.filter((i) => i.state === "overdue").length, due: calItems.filter((i) => i.state === "due" && i.date >= today).length });
      setAuditors(aud.error || !aud.data ? null : (aud.data as { state: string }[]).filter((l) => l.state === "active").length);
    } catch (e) { setError(e instanceof Error ? e.message : "The compliance check could not be run."); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  // Drawers live in the address: opening one adds a history step, so Back (or Close) returns to what was open before.
  const setOpen = (value: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", value); return n; }, { state: { complianceDrawer: true } });
  const close = () => {
    if ((location.state as { complianceDrawer?: boolean } | null)?.complianceDrawer) navigate(-1);
    else setParams((p) => { const n = new URLSearchParams(p); n.delete("open"); return n; }, { replace: true });
  };
  const setTab = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", id); n.delete("open"); return n; });

  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]), [items]);
  const score = scoreOf(items ?? []);
  const fix = sorted.filter((i) => i.state === "fix"), watch = sorted.filter((i) => i.state === "watch");
  const areas = byArea(items ?? []);

  // rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only Admins, RTO Managers and the CEO open Compliance; no configurable value.
  if (access && !access.read && !access.studentSupport) return <div className="mx-auto max-w-xl p-6" data-testid="compliance-no-access"><h1 className="font-heading text-2xl font-bold text-foreground-950">Compliance</h1><p className="mt-2 text-sm text-foreground-700">Compliance is open to Admins, RTO Managers and the CEO. Ask an Admin if you need it.</p></div>;
  return (
    <div className="mx-auto min-w-0 max-w-[1300px] space-y-5 pb-12" data-testid="compliance-module">
      <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground-950">Compliance</h1>
          <p className="text-sm text-foreground-600">{brandText("Everything ASQA and CRICOS can ask for, checked against Skyline's own records.")}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value. */}
          {/* rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): actions of later steps are greyed with the step that brings them; no configurable value. */}
          {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value. */}
          {access?.edit && !access.switchView
            ? <button type="button" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "auditor"); n.set("open", "auditor:new"); return n; }, { state: { complianceDrawer: true } })} className="min-h-[44px] rounded-lg border border-primary-300 bg-white px-3 text-sm leading-tight sm:px-4 font-semibold text-primary-700 hover:bg-primary-50" data-testid="compliance-give-auditor"><span className="sm:hidden">Auditor access</span><span className="hidden sm:inline">Give an auditor access</span></button>
            : <button type="button" disabled title={access?.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager gives an auditor access."} className="min-h-[44px] cursor-not-allowed rounded-lg border border-background-300 bg-white px-3 text-sm leading-tight sm:px-4 font-semibold text-foreground-400" data-testid="compliance-give-auditor"><span className="sm:hidden">Auditor access</span><span className="hidden sm:inline">Give an auditor access</span></button>}
          {access?.edit && !access.switchView
            ? <button type="button" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "pack"); n.set("open", "pack:build"); return n; }, { state: { complianceDrawer: true } })} className="min-h-[44px] rounded-lg bg-primary-600 px-3 text-sm leading-tight sm:px-4 font-semibold text-white hover:bg-primary-700" data-testid="compliance-build-pack"><span className="sm:hidden">Build pack</span><span className="hidden sm:inline">Build self-assurance pack</span></button>
            : <button type="button" disabled title={access?.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager builds a pack; the CEO approves it."} className="min-h-[44px] cursor-not-allowed rounded-lg bg-primary-200 px-3 text-sm leading-tight sm:px-4 font-semibold text-white" data-testid="compliance-build-pack"><span className="sm:hidden">Build pack</span><span className="hidden sm:inline">Build self-assurance pack</span></button>}
        </div>
      </header>

      <div role="tablist" aria-label="Compliance" className="-mx-4 flex gap-x-5 overflow-x-auto whitespace-nowrap border-b border-background-200 px-4 [scrollbar-width:none] sm:mx-0 sm:px-0" data-testid="compliance-tabs">
        {TABS.filter((t) => !supportOnly || t.id === "registers").map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`compliance-tab-${t.id}`}
              className={`shrink-0 border-b-2 py-3 text-sm ${tab === t.id ? "border-primary-600 font-semibold text-primary-700" : "border-transparent text-foreground-700 hover:text-foreground-950"}`}>{t.label}</button>)}
      </div>

      {error && !supportOnly ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}
        <button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}

      {tab === "policies" ? (access ? <PoliciesTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading policies" />) : tab === "calendar" ? (access ? <CalendarTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading the calendar" />) : tab === "registers" ? (access ? <RegistersTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading the registers" />) : tab === "validation" ? (access ? <ValidationTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading the validation plan" />) : tab === "more" ? (access ? <MoreTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading the registers" />) : tab === "auditor" ? (access ? <AuditorTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading auditor access" />) : tab === "pack" ? (access ? <PackTab access={access} open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading the packs" />) : tab === "rules" ? (access ? <RulesTab open={open} onOpen={setOpen} onClose={close} /> : <LoadingState variant="panel" label="Loading the rules" />) : !items ? <LoadingState variant="panel" label="Checking compliance" /> : <>
        {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value. */}
        <section className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3" data-testid="compliance-tiles">
          <button type="button" onClick={() => setOpen("list:all")} className="rounded-xl border border-background-200 bg-white p-4 text-left hover:border-primary-300" data-testid="tile-overall">
            <span className="block text-sm text-foreground-600">Overall</span>
            <span className="mt-1 block text-3xl font-bold text-foreground-950">{score.pct}%</span>
            <span className="block text-sm text-foreground-600">{score.ok} of {score.total} checks OK</span>
          </button>
          <button type="button" onClick={() => setOpen("list:fix")} className="rounded-xl border border-background-200 bg-white p-4 text-left hover:border-primary-300" data-testid="tile-fix">
            <span className="block text-sm text-foreground-600">To fix now</span>
            <span className="mt-1 block text-3xl font-bold text-red-700">{fix.length}</span>
            <span className="block text-sm text-foreground-600">{fix.length ? `${fix.length === 1 ? "check needs" : "checks need"} fixing. Open the list.` : "Nothing to fix"}</span>
          </button>
          <button type="button" onClick={() => setOpen("list:watch")} className="rounded-xl border border-background-200 bg-white p-4 text-left hover:border-primary-300" data-testid="tile-watch">
            <span className="block text-sm text-foreground-600">To check</span>
            <span className="mt-1 block text-3xl font-bold text-amber-700">{watch.length}</span>
            <span className="block text-sm text-foreground-600">{watch.length ? `${watch.length === 1 ? "check" : "checks"} to look at soon` : "Nothing to look at"}</span>
          </button>
          <button type="button" onClick={() => setTab("calendar")} className="rounded-xl border border-background-200 bg-white p-4 text-left hover:border-primary-300" data-testid="tile-dates">
            <span className="block text-sm text-foreground-600">Compliance dates</span>
            <span className={`mt-1 block text-3xl font-bold ${dates?.overdue ? "text-red-700" : "text-foreground-950"}`}>{dates ? dates.overdue : "…"}</span>
            <span className="block text-sm text-foreground-600">{dates ? `overdue · ${dates.due} due soon` : "Loading the calendar"}</span>
          </button>
          <button type="button" onClick={() => setTab("auditor")} className="rounded-xl border border-background-200 bg-white p-4 text-left hover:border-primary-300" data-testid="tile-auditors">
            <span className="block text-sm text-foreground-600">Auditor links open</span>
            <span className="mt-1 block text-3xl font-bold text-foreground-950">{auditors ?? "…"}</span>
            <span className="block text-sm text-foreground-600">{auditors === null ? "Loading" : auditors ? "Each ends on its date or when stopped" : "No auditor has access now"}</span>
          </button>
        </section>

        <section>
          <h2 className="mb-3 text-base font-semibold text-foreground-950">By quality area</h2>
          {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3" data-testid="compliance-areas">
            {areas.map((a) => (
              <button key={a.area.id} type="button" onClick={() => setOpen(`area:${a.area.id}`)} data-testid={`area-${a.area.id}`} className="rounded-xl border border-background-200 bg-white p-4 text-left hover:border-primary-300">
                <span className="block font-semibold text-foreground-950">{a.area.name}</span>
                <span className="block text-xs text-foreground-600">{a.area.what}</span>
                <span className="mt-3 block h-2 overflow-hidden rounded-full bg-background-100" aria-hidden="true"><span className={`block h-full ${a.pct >= 80 ? "bg-emerald-600" : a.pct >= 60 ? "bg-amber-500" : "bg-red-600"}`} style={{ width: `${a.pct}%` }} /></span>
                <span className="mt-2 flex justify-between text-sm"><span className="text-foreground-700">{a.ok} OK of {a.items.length}</span>
                  <span className={a.fix ? "font-semibold text-red-700" : "text-foreground-500"}>{a.fix ? `${a.fix} to fix` : a.watch ? `${a.watch} to check` : "All OK"}</span></span>
              </button>
            ))}
          </div>
        </section>

        <ScoreHistory days={days} />

        <section>
          <h2 className="mb-3 text-base font-semibold text-foreground-950">Needs action <span className="font-normal text-foreground-600">({fix.length + watch.length})</span></h2>
          {fix.length + watch.length === 0 ? <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">Every check is OK.</p> : (
            <>
            {/* phone: one card per check; desktop: the table */}
            <ul className="space-y-2 md:hidden" data-testid="needs-action-cards">
              {[...fix, ...watch].map((i) => (
                <li key={i.id}><button type="button" onClick={() => setOpen(`check:${i.id}`)} className="w-full rounded-xl border border-background-200 bg-white p-3 text-left">
                  <span className="flex items-start justify-between gap-2"><span className="text-sm font-medium text-foreground-950">{i.rule}</span><Chip state={i.state} /></span>
                  <span className="mt-1 block text-xs text-foreground-600">{i.source} · {i.owner}</span>
                </button></li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block">
              <table className="w-full text-left text-sm" data-testid="needs-action">
                <thead className="bg-background-50 text-xs uppercase tracking-wide text-foreground-600">
                  <tr><th scope="col" className="px-4 py-3">Check</th><th scope="col" className="px-4 py-3">Source</th><th scope="col" className="px-4 py-3">State</th><th scope="col" className="px-4 py-3">Looks after it</th><th scope="col" className="px-4 py-3"><span className="sr-only">Open</span></th></tr>
                </thead>
                <tbody className="divide-y divide-background-100">
                  {[...fix, ...watch].map((i) => (
                    <tr key={i.id} className="cursor-pointer hover:bg-background-50" onClick={() => setOpen(`check:${i.id}`)} data-testid={`row-${i.id}`}>
                      <th scope="row" className="px-4 py-3 font-medium text-foreground-950">{i.rule}<span className="block text-xs font-normal text-foreground-600">{i.detail}</span></th>
                      <td className="px-4 py-3 text-foreground-700">{i.source}</td>
                      <td className="px-4 py-3"><Chip state={i.state} /></td>
                      <td className="px-4 py-3 text-foreground-700">{i.owner}</td>
                      <td className="px-4 py-3 text-right"><button type="button" onClick={(e) => { e.stopPropagation(); setOpen(`check:${i.id}`); }} className="font-semibold text-primary-700 hover:underline">Open</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
        {busy ? <p className="text-xs text-foreground-500" aria-live="polite">Checking again…</p> : null}
      </>}

      {tab === "overview" && open && items ? <OpenDrawer open={open} items={sorted} days={days} reviews={reviews} access={access} onOpen={setOpen} onClose={close} onSaved={load}
        onFix={(go) => navigate(fixAddress(go))}
        onImprove={(id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "registers"); n.set("reg", "improvements"); n.set("open", `improvement:from:check:${id}`); return n; }, { state: { complianceDrawer: true } })} /> : null}
    </div>
  );
}

function ScoreHistory({ days }: { days: Day[] }) {
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value.
  const pts = days.filter((d) => d.total > 0).map((d) => ({ day: d.day, pct: Math.round((d.ok_count / d.total) * 100) }));
  return (
    <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="score-history">
      <h2 className="text-base font-semibold text-foreground-950">Score over the last 12 months</h2>
      {pts.length < 2 ? <p className="mt-2 text-sm text-foreground-600">The score is saved each day someone opens Compliance. The chart fills in from {pts[0] ? fmt(pts[0].day) : "today"}.</p> : (() => {
        const W = 640, H = 140, x = (i: number) => 30 + (i * (W - 40)) / (pts.length - 1), y = (p: number) => 10 + ((100 - p) * (H - 30)) / 100;
        return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Score from ${pts[0].pct}% on ${fmt(pts[0].day)} to ${pts[pts.length - 1].pct}% on ${fmt(pts[pts.length - 1].day)}`} className="mt-2 h-40 w-full">
          {[0, 50, 100].map((g) => <g key={g}><line x1="30" x2={W - 10} y1={y(g)} y2={y(g)} stroke="#E7E3DE" /><text x="0" y={y(g) + 4} fontSize="11" fill="#5C5650">{g}%</text></g>)}
          <polyline fill="none" stroke="#C2510F" strokeWidth="2.5" points={pts.map((p, i) => `${x(i)},${y(p.pct)}`).join(" ")} />
          <text x="30" y={H - 2} fontSize="11" fill="#5C5650">{fmt(pts[0].day)}</text>
          <text x={W - 10} y={H - 2} fontSize="11" fill="#5C5650" textAnchor="end">{fmt(pts[pts.length - 1].day)}</text>
        </svg>;
      })()}
    </section>
  );
}

function OpenDrawer({ open, items, days, reviews, access, onOpen, onClose, onSaved, onFix, onImprove }: {
  open: string; items: AreaItem[]; days: Day[]; reviews: Review[]; access: Access | null; onOpen: (v: string) => void; onClose: () => void; onSaved: () => unknown; onFix: (go: string) => void; onImprove: (id: string) => void;
}) {
  const [kind, value] = open.split(":");
  if (kind === "check") {
    const item = items.find((i) => i.id === value);
    if (!item) return <Drawer title="Check" onClose={onClose} width="narrow" testId="check-drawer"><p className="text-sm text-foreground-700">This check is no longer listed.</p></Drawer>;
    return <CheckDrawer item={item} access={access} days={days} reviews={reviews.filter((r) => r.check_id === item.id)} onClose={onClose} onSaved={onSaved} onFix={onFix} onImprove={onImprove} />;
  }
  const area = AREAS.find((a) => a.id === value);
  const list = kind === "area" ? items.filter((i) => i.qa === value) : value === "fix" ? items.filter((i) => i.state === "fix") : value === "watch" ? items.filter((i) => i.state === "watch") : items;
  const title = kind === "area" ? area?.name ?? "Quality area" : value === "fix" ? "To fix now" : value === "watch" ? "To check" : "All checks";
  return (
    <Drawer title={title} onClose={onClose} width="narrow" testId="list-drawer">
      {kind === "area" && area ? <p className="mb-3 text-sm text-foreground-600">{area.what}</p> : null}
      <p className="mb-3 text-sm text-foreground-700">{list.length} {list.length === 1 ? "check" : "checks"}, {list.filter((i) => i.state === "fix").length} to fix</p>
      {!list.length ? <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">Nothing here.</p> : (
        <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">
          {list.map((i) => (
            <li key={i.id}><button type="button" onClick={() => onOpen(`check:${i.id}`)} className="flex w-full items-start gap-3 px-3 py-3 text-left hover:bg-background-50" data-testid={`item-${i.id}`}>
              <Chip state={i.state} />
              <span className="min-w-0"><span className="block text-sm font-medium text-foreground-950">{i.rule}</span><span className="block text-xs text-foreground-600">{i.detail}</span></span>
            </button></li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}

function CheckDrawer({ item, access, days, reviews, onClose, onSaved, onFix, onImprove }: {
  item: AreaItem; access: Access | null; days: Day[]; reviews: Review[]; onClose: () => void; onSaved: () => unknown; onFix: (go: string) => void; onImprove: (id: string) => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const area = AREAS.find((a) => a.id === item.qa);
  const changes = stateChanges(days, item.id);
  const readOnly = !access?.edit || access.switchView;
  const save = async () => {
    setSaving(true); setError("");
    const { error: e } = await supabase.rpc("compliance_review_add", { p_check: item.id, p_note: note, p_state: item.state });
    setSaving(false);
    if (e) { setError(e.message || "The review could not be saved."); return; }
    setNote(""); void onSaved();
  };
  return (
    <Drawer title={<span className="flex flex-wrap items-center gap-2">{item.rule.length > 60 ? `${item.rule.slice(0, 57)}…` : item.rule} <Chip state={item.state} /></span>} onClose={onClose} width="narrow" testId="check-drawer">
      <div className="space-y-5 text-sm">
        <section className="space-y-1">
          <p className="font-semibold text-foreground-950">{item.rule}</p>
          <p className="text-foreground-700"><span className="text-foreground-500">Why: </span>{item.detail}</p>
          <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-foreground-700">
            <dt className="text-foreground-500">Source</dt><dd>{item.source}</dd>
            <dt className="text-foreground-500">Quality area</dt><dd>{area?.name}</dd>
            <dt className="text-foreground-500">Looks after it</dt><dd>{item.owner}</dd>
          </dl>
        </section>
        <section>
          <h3 className="font-semibold text-foreground-950">What to do</h3>
          <p className="text-foreground-700">{item.state === "ok" ? brandText("Nothing now. Skyline checks this again every time Compliance opens.") : `${item.owner} fixes it on ${item.goLabel}; the check updates here as soon as it is saved.`}</p>
          <button type="button" onClick={() => onFix(item.go)} data-testid="check-fix" className="mt-2 min-h-[44px] rounded-lg bg-primary-600 px-4 font-semibold text-white hover:bg-primary-700">Open {item.goLabel}</button>
          <p className="mt-1 text-xs text-foreground-500">Opens over this screen; close it to come back here.</p>
          {item.state === "fix" ? <>
            <button type="button" onClick={() => onImprove(item.id)} disabled={readOnly} title={readOnly ? (access?.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager adds an improvement.") : undefined} data-testid="check-add-improvement"
              className="mt-2 min-h-[44px] rounded-lg border border-background-300 bg-white px-4 font-semibold text-foreground-900 disabled:cursor-not-allowed disabled:text-foreground-400">Add improvement</button>
            <p className="mt-1 text-xs text-foreground-500">{readOnly ? (access?.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager adds an improvement.") : "Opens the improvement form filled in from this check; nothing is added until you save."}</p>
          </> : null}
        </section>
        <section>
          <h3 className="font-semibold text-foreground-950">Mark reviewed</h3>
          <label htmlFor="review-note" className="mt-1 block text-foreground-700">What you checked or did</label>
          {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value. */}
          <textarea id="review-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} disabled={readOnly} data-testid="review-note"
            className="mt-1 w-full rounded-lg border border-background-300 p-2 disabled:bg-background-100" />
          {error ? <p role="alert" className="text-red-700">{error}</p> : null}
          <button type="button" onClick={() => void save()} disabled={readOnly || saving || note.trim().length < 3} data-testid="review-save"
            // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screen display rule; no configurable value.
            className="mt-2 min-h-[44px] rounded-lg border border-background-300 bg-white px-4 font-semibold text-foreground-900 disabled:cursor-not-allowed disabled:text-foreground-400">{saving ? "Saving…" : "Mark reviewed"}</button>
          {readOnly ? <p className="mt-1 text-xs text-foreground-500">{access?.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager marks a check reviewed."}</p> : note.trim().length < 3 ? <p className="mt-1 text-xs text-foreground-500">Write a short note first.</p> : null}
        </section>
        <section>
          <h3 className="font-semibold text-foreground-950">History</h3>
          {!reviews.length && !changes.length ? <p className="text-foreground-600">No reviews yet. Changes of state show here from the first day the score is saved.</p> : (
            <ul className="mt-1 space-y-2" data-testid="check-history">
              {[...reviews.map((r) => ({ at: r.at, text: `Reviewed by ${r.reviewer_name ?? "Admin"}: ${r.note}`, state: r.state as CheckState | null })),
                ...changes.map((c) => ({ at: `${c.day}T00:00:00`, text: `State on ${fmt(c.day)}`, state: c.state }))]
                .sort((a, b) => b.at.localeCompare(a.at)).map((h, n) => (
                  <li key={n} className="flex items-start gap-2"><span className="w-36 shrink-0 text-xs text-foreground-500">{h.at.endsWith("T00:00:00") ? fmt(h.at.slice(0, 10)) : fmtTime(h.at)}</span>
                    <span className="text-foreground-800">{h.text} {h.state ? <Chip state={h.state} /> : null}</span></li>
                ))}
            </ul>
          )}
        </section>
      </div>
    </Drawer>
  );
}
