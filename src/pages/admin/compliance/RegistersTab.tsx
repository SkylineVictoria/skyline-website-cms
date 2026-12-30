/**
 * COMPLIANCE-MODULE section 5 (owner 2026-12-23): Compliance › Registers. Six cards (risks, improvements, complaints and appeals,
 * conflicts of interest, student wellbeing, third parties), each with its open, due-soon and overdue counts; a card opens its list in
 * this tab (?reg=<register>), and every record, add form, close / review / decide step and its history opens in a right-side drawer
 * (?open=<kind>:<id> | <kind>:new | improvement:from:<what>:<id>). The existing registers keep their records and database rules (moved
 * here from Complaints and notices, not rebuilt). Only an Admin or RTO Manager changes a register, the CEO reads; wellbeing is only for
 * Student Support and Admins; Switch view is read-only.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import LoadingState from "@/components/ui/LoadingState";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import {
  FROM_KINDS, PARTY_KINDS, REGISTERS, ROW_STATE, STATE_FILTERS, WELLBEING_KINDS, abnOk, addDays, checkReason, countsText, editReason, improvementPrefill,
  labelOf, matchesSearch, matchesState, parseOpen, regOf, riskLevel, rowState, type Counts, type FromKind, type RegId, type RowState, type Summary,
} from "@/lib/complianceRegisters";
import type { Access } from "./PoliciesTab";
import SupportRegister from "@/components/studentSupport/SupportRegister";

type RegAccess = Access & { studentSupport?: boolean };
type Gov = {
  id: string; kind: "risk" | "conflict_of_interest" | "improvement"; title: string; details: string | null; raised_on: string; owner_name: string | null;
  likelihood: number | null; consequence: number | null; affects: string | null; controls: string | null; review_due_on: string | null; last_reviewed_on: string | null;
  person_name: string | null; nothing_to_declare: boolean; source: string | null; due_on: string | null; action: string | null; status: "open" | "closed";
  closed_on: string | null; result: string | null; follow_up_of: string | null; from_kind: string | null; from_ref: string | null;
  check_due_on: string | null; check_answer: string | null; check_answered_on: string | null; check_note: string | null;
};
type Case = { id: string; kind: "complaint" | "appeal"; student_id: string | null; summary: string; opened_on: string; due_on: string | null; status: string; decided_on: string | null; outcome: string | null; outcome_note: string | null; appeal_until: string | null; external_referral: boolean };
type Wb = { id: string; studentId: string; student: string; studentNumber: string | null; under18: boolean; occurredOn: string; kind: string; action: string; referredTo: string | null; followUpOn: string | null; caseId: string | null; caseStatus: string | null; status: "open" | "closed"; closedOn: string | null; outcome: string | null };
type Party = { id: string; kind: string; agencyId: string | null; name: string | null; abn: string | null; agreementPath: string | null; agreementName: string | null; agreementFrom: string | null; agreementTo: string | null; agreementStatus: string | null; services: string; monitorName: string; lastReviewOn: string | null; nextReviewOn: string; status: "active" | "ended"; endedOn: string | null; endedReason: string | null };
type Ev = { id: string; action: string; fields: string[] | null; by_name: string | null; at: string };
type Data = { gov: Gov[]; cases: Case[]; students: Record<string, string>; wb: Wb[]; parties: Party[]; agencies: { id: string; name: string }[]; summary: Summary };

const fmt = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—";
const fmtTime = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
const melToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm";
const area = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the choices the existing register rules accept; no configurable value.
const SOURCES: [string, string][] = [["students", "Students"], ["staff", "Staff"], ["industry", "Industry"], ["employers", "Employers"], ["regulator", "A regulator"],
  ["validation", "Assessment validation"], ["complaint", "A complaint or appeal"], ["audit", "An audit"], ["monitoring", "Our own monitoring"], ["other", "Other"]];
const AFFECTS: [string, string][] = [["students", "Students"], ["staff", "Staff"], ["organisation", brandText("SLIT itself")]];
const OUTCOMES: Record<string, [string, string][]> = {
  complaint: [["upheld", "Upheld"], ["not_upheld", "Not upheld"], ["resolved", "Resolved"], ["withdrawn", "Withdrawn"]],
  appeal: [["upheld", "Upheld"], ["not_upheld", "Not upheld"], ["withdrawn", "Withdrawn"]],
};
const ACTION_WORDS: Record<string, string> = { Added: "Added", "Follow-up added": "Added as a follow-up", Changed: "Changed", Closed: "Closed", Reviewed: "Reviewed", "Decision recorded": "Decision recorded", "Check: it worked": "Check answered: it worked", "Check: it did not work": "Check answered: it did not work" };
const FIELD_WORDS: Record<string, string> = { status: "state", closed_on: "closing day", result: "result", review_due_on: "next review", last_reviewed_on: "last review", likelihood: "likelihood", consequence: "consequence", controls: "controls", check_answer: "check", check_answered_on: "check day", check_note: "check note", check_due_on: "check day", closed_by: "closed by", outcome: "outcome", decided_on: "decision day", outcome_note: "reasons", external_referral: "external referral", action: "action", referred_to: "referred to", follow_up_on: "follow-up", occurred_on: "date", kind: "kind", case_id: "incident link", services: "what they do", monitor_name: "who monitors", last_review_on: "last review", next_review_on: "next review", agreement_path: "agreement file", agreement_name: "agreement file", agreement_from: "agreement start", agreement_to: "agreement end", abn: "ABN", name: "name", ended_on: "end day", ended_reason: "end reason", appeal_until: "appeal period", due_on: "due date", prisms_reported_on: "PRISMS date", summary: "summary" };

/** Every register change goes through here; open screens load again afterwards (some names, like "..._check", are not seen as changes). */
async function rpcErr<T>(fn: string, args: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { error: error.message };
  announceDataChanged();
  return { data: data as T };
}

async function loadAll(wellbeing: boolean, read: boolean): Promise<Data> {
  const [sum, gov, cases, wb, parties, agencies] = await Promise.all([
    supabase.rpc("compliance_register_summary"),
    read ? supabase.from("governance_items").select("*").order("raised_on", { ascending: false }).limit(2000) : Promise.resolve({ data: [], error: null }),
    read ? supabase.from("compliance_cases").select("id,kind,student_id,summary,opened_on,due_on,status,decided_on,outcome,outcome_note,appeal_until,external_referral").in("kind", ["complaint", "appeal"]).order("opened_on", { ascending: false }).limit(2000) : Promise.resolve({ data: [], error: null }),
    wellbeing ? supabase.rpc("compliance_wellbeing_list") : Promise.resolve({ data: [], error: null }),
    read ? supabase.rpc("compliance_third_party_list") : Promise.resolve({ data: [], error: null }),
    read ? supabase.from("agencies").select("id,name").order("name").limit(2000) : Promise.resolve({ data: [], error: null }),
  ]);
  const err = sum.error || gov.error || cases.error || wb.error || parties.error;
  if (err) throw new Error(err.message);
  const caseRows = (cases.data ?? []) as Case[];
  const ids = [...new Set(caseRows.map((c) => c.student_id).filter(Boolean))] as string[];
  let students: Record<string, string> = {};
  if (ids.length) {
    const { data: st } = await supabase.from("enrollment_students").select("id,full_name,student_number").in("id", ids.slice(0, 500));
    students = Object.fromEntries(((st ?? []) as { id: string; full_name: string | null; student_number: string | null }[]).map((s) => [s.id, `${s.full_name ?? "Student"}${s.student_number ? ` (${s.student_number})` : ""}`]));
  }
  return { summary: (sum.data ?? {}) as Summary, gov: (gov.data ?? []) as Gov[], cases: caseRows, students, wb: (wb.data ?? []) as Wb[], parties: (parties.data ?? []) as Party[], agencies: (agencies.data ?? []) as { id: string; name: string }[] };
}

/** One list row, whatever the register. */
type Row = { id: string; title: string; sub: string; state: RowState; when: string; search: (string | null)[] };
function rowsOf(reg: RegId, d: Data, today: string, soon: number): Row[] {
  if (reg === "risks") return d.gov.filter((g) => g.kind === "risk").map((g) => { const lv = riskLevel(g.likelihood, g.consequence); return { id: g.id, title: g.title, sub: `${lv.label} (${lv.score}) · owner ${g.owner_name ?? "—"}`, state: rowState(g.status === "open", g.review_due_on, today, soon), when: g.status === "open" ? `Review by ${fmt(g.review_due_on)}` : `Closed ${fmt(g.closed_on)}`, search: [g.title, g.owner_name, g.controls] }; });
  if (reg === "improvements") return d.gov.filter((g) => g.kind === "improvement").map((g) => {
    const pending = g.status === "closed" && !!g.check_due_on && !g.check_answer;
    return { id: g.id, title: g.title, sub: `From ${labelOf(SOURCES, g.source).toLowerCase()}${g.follow_up_of ? " · follow-up" : ""}`, state: rowState(g.status === "open", pending ? g.check_due_on : g.due_on, today, soon, pending),
      when: g.status === "open" ? `Due ${fmt(g.due_on)}` : pending ? `Did it work? ${fmt(g.check_due_on)}` : g.check_answer ? `Checked: ${g.check_answer === "yes" ? "it worked" : "follow-up opened"}` : `Closed ${fmt(g.closed_on)}`, search: [g.title, g.action, g.owner_name] };
  });
  if (reg === "conflicts") return d.gov.filter((g) => g.kind === "conflict_of_interest").map((g) => ({ id: g.id, title: g.person_name ?? g.title, sub: g.nothing_to_declare ? "Nothing to declare" : g.title, state: g.status === "open" ? "open" : "closed", when: `Declared ${fmt(g.raised_on)}`, search: [g.person_name, g.title] }));
  if (reg === "complaints") return d.cases.map((c) => ({ id: c.id, title: c.kind === "appeal" ? "Appeal" : "Complaint", sub: `${c.student_id ? d.students[c.student_id] ?? "Student" : "No student"} · ${c.summary.slice(0, 90)}`, state: rowState(c.status === "open", c.due_on, today, soon), when: c.status === "open" ? `Decide by ${fmt(c.due_on)}` : `Decided ${fmt(c.decided_on)}`, search: [c.summary, c.student_id ? d.students[c.student_id] : null, c.kind] }));
  if (reg === "support") return []; // STUDENT-SUPPORT-REGISTER: its own screen
  if (reg === "wellbeing") return d.wb.map((w) => ({ id: w.id, title: w.student + (w.studentNumber ? ` (${w.studentNumber})` : ""), sub: `${labelOf(WELLBEING_KINDS, w.kind)}${w.under18 ? " · under 18" : ""}`, state: rowState(w.status === "open", w.followUpOn, today, soon), when: w.status === "open" ? (w.followUpOn ? `Follow up ${fmt(w.followUpOn)}` : `On ${fmt(w.occurredOn)}`) : `Closed ${fmt(w.closedOn)}`, search: [w.student, w.studentNumber, w.action, w.referredTo] }));
  return d.parties.map((p) => ({ id: p.id, title: p.name ?? "—", sub: `${labelOf(PARTY_KINDS, p.kind)} · monitored by ${p.monitorName}`, state: rowState(p.status === "active", p.nextReviewOn, today, soon), when: p.status === "active" ? `Next review ${fmt(p.nextReviewOn)}` : `Ended ${fmt(p.endedOn)}`, search: [p.name, p.services, p.monitorName, p.abn] }));
}

export default function RegistersTab({ access, open, onOpen, onClose }: { access: RegAccess; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [params, setParams] = useSearchParams();
  const today = melToday();
  const soon = access.dueSoonDays ?? 30;
  const wellbeingAllowed = Boolean(access.studentSupport);
  const onlyWellbeing = !access.read && wellbeingAllowed;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState("active");
  // COMPLIANCE-MENU: no register chosen = the first one this person may see (never an empty box).
  const reg = (REGISTERS.find((r) => r.id === params.get("reg"))?.id ?? (onlyWellbeing ? "wellbeing" : access.read ? REGISTERS[0]?.id : null) ?? null) as RegId | null;
  const load = useCallback(async () => {
    try { setData(await loadAll(wellbeingAllowed, access.read)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The registers could not be loaded."); }
  }, [wellbeingAllowed, access.read]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  // A saved form becomes its record in the same history step, so Back closes the drawer instead of showing the empty form again.
  const openSaved = (value: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", value); return n; }, { replace: true, state: { complianceDrawer: true } });
  const pickReg = (id: RegId) => setParams((p) => { const n = new URLSearchParams(p); n.set("reg", id); n.delete("open"); return n; });
  const parsed = parseOpen(open);
  // A direct link to a record shows its register's list behind the drawer.
  useEffect(() => { const r = regOf(open); if (r && r !== params.get("reg")) setParams((p) => { const n = new URLSearchParams(p); n.set("reg", r); return n; }, { replace: true }); }, [open, params, setParams]);
  const spec = REGISTERS.find((r) => r.id === reg);
  const rows = useMemo(() => (data && reg ? rowsOf(reg, data, today, soon) : []), [data, reg, today, soon]);
  const shown = rows.filter((r) => matchesState(r.state, state) && matchesSearch(search, r.title, r.sub, ...r.search));
  const cards = REGISTERS.filter((r) => (r.id === "wellbeing" || r.id === "support" ? wellbeingAllowed : access.read));
  const why = reg ? editReason(access, reg) : "";

  return <div className="space-y-5" data-testid="registers-tab">
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="registers-error">{error}
      <button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 2xl:grid-cols-7" data-testid="register-cards">
      {cards.map((r) => { const c = data?.summary[r.key] as Counts | null | undefined; return <button key={r.id} type="button" onClick={() => pickReg(r.id)} data-testid={`register-card-${r.id}`}
        className={`rounded-xl border bg-white p-3 text-left hover:border-primary-300 ${reg === r.id ? "border-primary-500 ring-2 ring-primary-200" : "border-background-200"}`}>
        <span className="flex items-center gap-2 text-sm font-semibold text-foreground-900"><i className={`${r.icon} text-primary-600`} aria-hidden />{r.label}</span>
        {c ? <span className="mt-2 grid grid-cols-3 gap-1 text-center text-xs">
          <span><b className="block text-lg text-foreground-950">{c.open}</b>open</span>
          <span><b className={`block text-lg ${c.dueSoon ? "text-amber-700" : "text-foreground-950"}`}>{c.dueSoon}</b>due<span className="hidden sm:inline"> soon</span></span>
          <span><b className={`block text-lg ${c.overdue ? "text-red-700" : "text-foreground-950"}`}>{c.overdue}</b>overdue</span>
        </span> : <span className="mt-2 block text-xs text-foreground-500">{data ? countsText(c) : "Loading…"}</span>}
      </button>; })}
    </section>

    {reg === "support" ? (wellbeingAllowed ? <SupportRegister open={(open ?? "").startsWith("support:") ? open : null} readOnly={access.switchView} onOpen={onOpen} onSaved={openSaved} onClose={onClose} /> : <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600">Only Student Support and Admins see the Student Support Register.</p>)
      : !reg ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="registers-pick">Choose a register above to see its list.</p> : <section className="space-y-3" data-testid={`register-list-${reg}`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="font-heading text-lg font-bold text-foreground-950">{spec?.label}</h2>
        <div className="flex flex-wrap gap-2">
          {reg === "improvements" ? <button type="button" disabled={Boolean(why)} title={why || undefined} onClick={() => onOpen("improvement:from:audit:finding")} className={secondary} data-testid="improvement-from-audit">From an audit finding</button> : null}
          {why ? <button type="button" disabled title={why} className={primary} data-testid="register-add">Add {spec?.one}</button>
            : <button type="button" onClick={() => onOpen(`${spec?.open}:new`)} className={primary} data-testid="register-add">Add {spec?.one}</button>}
        </div>
      </div>
      {why ? <p className="text-xs text-foreground-500" data-testid="register-add-why">{why}</p> : null}
      {reg === "wellbeing" ? <p className="rounded-lg bg-sky-50 p-3 text-xs text-sky-900">Only Student Support and Admins see these records. Write what was done and who helped; no medical detail beyond what is needed to support the student.</p> : null}
      <div className="flex flex-wrap gap-2">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search" className={input.replace("w-full", "w-full sm:w-72")} data-testid="register-search" />
        <select value={state} onChange={(e) => setState(e.target.value)} aria-label="State" className={input.replace("w-full", "w-auto")} data-testid="register-state">
          {STATE_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="self-center text-sm text-foreground-600" data-testid="register-count">{shown.length} of {rows.length}</span>
      </div>
      {!data && !error ? <LoadingState variant="panel" label="Loading the register" /> : !rows.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="register-empty">No {spec?.label.toLowerCase()} recorded yet.{why ? "" : ` Use Add ${spec?.one} to record the first.`}</p>
        : !shown.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="register-empty">Nothing matches the search and state.</p>
        : <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">
          {shown.map((r) => <li key={r.id}><button type="button" onClick={() => onOpen(`${spec?.open}:${r.id}`)} data-testid="register-row" className="flex w-full flex-wrap items-start gap-3 px-4 py-3 text-left hover:bg-background-50">
            <span className={`mt-0.5 w-24 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${ROW_STATE[r.state].chip}`}>{ROW_STATE[r.state].label}</span>
            <span className="min-w-0 flex-1 basis-48 text-sm"><span className="block font-semibold text-foreground-950">{r.title}</span><span className="block truncate text-foreground-600">{r.sub}</span></span>
            <span className="w-full text-xs text-foreground-600 sm:w-auto sm:text-right">{r.when}</span>
          </button></li>)}
        </ul>}
    </section>}

    {parsed && data && parsed.reg !== "support" ? <RegisterDrawer key={open ?? ""} p={parsed} data={data} access={access} today={today} onOpen={onOpen} onSaved={openSaved} onClose={onClose} /> : null}
    {parsed && !data && !error && parsed.reg !== "support" ? <Drawer title="Loading" onClose={onClose} width="narrow" testId="register-loading"><LoadingState variant="panel" label="Loading" /></Drawer> : null}
  </div>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="block space-y-1 text-sm"><span className="font-semibold text-foreground-900">{label}</span>{children}{hint ? <span className="block text-xs text-foreground-500">{hint}</span> : null}</label>;
}
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[180px_1fr]">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-foreground-500">{k}</dt><dd className="whitespace-pre-wrap text-foreground-900">{v || "—"}</dd></div>)}</dl>;
}
export function Discard({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="register-discard">
    <p className="font-semibold text-amber-900">Discard changes?</p><p className="text-amber-900">What you typed is not saved.</p>
    <div className="mt-2 flex gap-2"><button type="button" className={secondary} onClick={onKeep}>Keep editing</button><button type="button" className={`${btn} bg-amber-600 text-white`} onClick={onDiscard} data-testid="register-discard-yes">Discard</button></div>
  </div>;
}
export function History({ id }: { id: string }) {
  const [ev, setEv] = useState<Ev[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from("compliance_register_events").select("id,action,fields,by_name,at").eq("record_id", id).order("at", { ascending: false }).limit(200);
    setEv((data ?? []) as Ev[]);
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  return <section className="space-y-2" data-testid="register-history"><h3 className="font-semibold text-foreground-950">History</h3>
    {!ev ? <p className="text-sm text-foreground-500">Loading…</p> : !ev.length ? <p className="text-sm text-foreground-500">Recorded before the history began.</p>
      : <ol className="space-y-1 text-sm">{ev.map((e) => <li key={e.id} className="rounded-lg bg-white px-3 py-2"><b>{ACTION_WORDS[e.action] ?? e.action}</b>{e.fields?.length && e.action === "Changed" ? `: ${e.fields.map((f) => FIELD_WORDS[f] ?? f.replace(/_/g, " ")).join(", ")}` : ""}<span className="block text-xs text-foreground-500">{e.by_name ?? brandText("Skyline")} · {fmtTime(e.at)}</span></li>)}</ol>}
  </section>;
}

/** Student search (name and student number only). */
export function StudentPick({ value, label, onChange }: { value: { id: string; name: string } | null; label: string; onChange: (v: { id: string; name: string } | null) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; name: string; number: string | null }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const h = window.setTimeout(() => { void supabase.rpc("compliance_student_pick", { p_q: q }).then(({ data }) => setFound((data ?? []) as { id: string; name: string; number: string | null }[])); }, 250);
    return () => window.clearTimeout(h);
  }, [q]);
  return <Field label={label}>
    {value ? <div className="flex min-h-[44px] items-center justify-between rounded-lg border border-background-300 bg-white px-3"><span>{value.name}</span><button type="button" className="text-xs font-semibold text-primary-700" onClick={() => onChange(null)}>Change</button></div>
      : <><input className={input} placeholder="Search name or student number" value={q} onChange={(e) => setQ(e.target.value)} data-testid="student-pick" />
        {found.map((s) => <button key={s.id} type="button" className="block w-full rounded px-3 py-2 text-left hover:bg-background-100" onClick={() => onChange({ id: s.id, name: `${s.name}${s.number ? ` (${s.number})` : ""}` })} data-testid="student-pick-option">{s.name}{s.number ? ` (${s.number})` : ""}</button>)}</>}
  </Field>;
}

type DrawerProps = { p: NonNullable<ReturnType<typeof parseOpen>>; data: Data; access: RegAccess; today: string; onOpen: (v: string) => void; onSaved: (v: string) => void; onClose: () => void };
function RegisterDrawer(props: DrawerProps) {
  const { p, data } = props;
  if (p.mode === "new") {
    if (p.reg === "complaints") return <CaseForm {...props} />;
    if (p.reg === "wellbeing") return <WellbeingForm {...props} />;
    if (p.reg === "third-parties") return <PartyForm {...props} />;
    return <GovForm {...props} />;
  }
  if (p.reg === "complaints") { const c = data.cases.find((x) => x.id === p.id); return c ? <CaseRecord {...props} c={c} /> : <Missing onClose={props.onClose} />; }
  if (p.reg === "wellbeing") { const w = data.wb.find((x) => x.id === p.id); return w ? <WellbeingRecord {...props} w={w} /> : <Missing onClose={props.onClose} />; }
  if (p.reg === "third-parties") { const t = data.parties.find((x) => x.id === p.id); return t ? <PartyRecord {...props} t={t} /> : <Missing onClose={props.onClose} />; }
  const g = data.gov.find((x) => x.id === p.id);
  return g ? <GovRecord {...props} g={g} /> : <Missing onClose={props.onClose} />;
}
function Missing({ onClose }: { onClose: () => void }) {
  return <Drawer title="Not found" onClose={onClose} width="narrow" testId="register-missing"><p className="text-sm text-foreground-700">This record is not in the register, or it is not shown to you.</p></Drawer>;
}

/** A form drawer with "Discard changes?" inside it. */
function useForm<T>(initial: T) {
  const [f, setF] = useState<T>(initial);
  const [first] = useState(() => JSON.stringify(initial));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return { f, setF, dirty: JSON.stringify(f) !== first, asking, setAsking, busy, setBusy, error, setError };
}
export function FormDrawer({ title, testId, form, onClose, children, save, saveLabel, why }: { title: string; testId: string; form: { dirty: boolean; asking: boolean; setAsking: (b: boolean) => void; busy: boolean; error: string }; onClose: () => void; children: ReactNode; save: () => void; saveLabel: string; why: string }) {
  const tryClose = () => { if (form.busy) return; if (form.dirty && !form.asking) form.setAsking(true); else onClose(); };
  return <Drawer title={title} onClose={tryClose} width="narrow" testId={testId}>
    <div className="space-y-4 pb-24 text-sm">
      {form.asking ? <Discard onKeep={() => form.setAsking(false)} onDiscard={onClose} /> : null}
      {form.error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="register-form-error">{form.error}</p> : null}
      {children}
      {why ? <p className="text-xs text-foreground-500" data-testid="register-save-why">{why}</p> : null}
      <button type="button" className={primary} disabled={Boolean(why) || form.busy} title={why || undefined} onClick={save} data-testid="register-save">{form.busy ? "Saving…" : saveLabel}</button>
    </div>
  </Drawer>;
}

// ------------------------------------------------------------------------------------------------ risks, improvements, declarations
function GovForm({ p, data, access, today, onSaved, onClose }: DrawerProps) {
  const kind = p.reg === "risks" ? "risk" : p.reg === "conflicts" ? "conflict_of_interest" : "improvement";
  const origin = useMemo(() => {
    if (!p.from) return null;
    const g = data.gov.find((x) => x.id === p.from?.ref), c = data.cases.find((x) => x.id === p.from?.ref);
    const title = p.from.kind === "audit" ? "" : g?.title ?? (c ? `${c.kind === "appeal" ? "Appeal" : "Complaint"} of ${fmt(c.opened_on)}` : p.from.ref.replace(/-/g, " "));
    return { ...improvementPrefill(p.from.kind, title), kind: p.from.kind, ref: p.from.kind === "audit" ? null : p.from.ref };
  }, [p.from, data]);
  const form = useForm({ title: origin?.title ?? "", details: "", ownerName: "", likelihood: "", consequence: "", affects: "", controls: "", reviewDueOn: "", personName: "", nothingToDeclare: false, source: origin?.source ?? "", dueOn: "", action: "", raisedOn: today, courseId: "" });
  const { f, setF } = form;
  // An audit finding can name the course it is about; an open one raises that course's validation risk (Compliance › Validation plan).
  const [courses, setCourses] = useState<{ id: string; code: string | null; name: string | null }[]>([]);
  useEffect(() => {
    if (origin?.kind !== "audit") return;
    void supabase.from("cms_courses").select("id,code,name").is("archived_at", null).order("code").then(({ data: c }) => setCourses((c ?? []) as { id: string; code: string | null; name: string | null }[]));
  }, [origin?.kind]);
  const why = editReason(access, p.reg) || (f.title.trim().length < 3 && kind !== "conflict_of_interest" ? "Write a short title." : "")
    || (kind === "risk" && (!f.likelihood || !f.consequence || !f.affects || !f.ownerName.trim() || f.controls.trim().length < 3 || !f.reviewDueOn) ? "A risk needs who it affects, a likelihood and consequence, its controls, an owner and a review date." : "")
    || (kind === "improvement" && (!f.source || f.action.trim().length < 3 || !f.dueOn) ? "An improvement needs where it came from, the action and a due date." : "")
    || (kind === "conflict_of_interest" && (!f.personName.trim() || (!f.nothingToDeclare && f.action.trim().length < 10)) ? brandText("A declaration needs the person, and a declared conflict needs how SLIT manages it (at least 10 characters).") : "");
  const save = async () => {
    form.setBusy(true); form.setError("");
    const r = await rpcErr<string>("compliance_gov_save", { p: { kind, ...f, title: kind === "conflict_of_interest" ? (f.nothingToDeclare ? "Nothing to declare" : f.title.trim() || "Declared conflict") : f.title, fromKind: origin?.kind ?? null, fromRef: origin?.ref ?? null, courseId: origin?.kind === "audit" ? f.courseId || null : null } });
    form.setBusy(false);
    if (r.error) form.setError(r.error); else if (r.data) onSaved(`${REGISTERS.find((x) => x.id === p.reg)?.open}:${r.data}`);
  };
  return <FormDrawer title={kind === "risk" ? "Add a risk" : kind === "improvement" ? "Add an improvement" : "Add a declaration"} testId="register-new-drawer" form={form} onClose={onClose} save={() => void save()} saveLabel="Save" why={why}>
    {origin ? <p className="rounded-lg bg-violet-50 p-3 text-violet-900" data-testid="improvement-prefill">Filled in from {labelOf(FROM_KINDS, origin.kind).toLowerCase()}. Check every field before saving: nothing is added until you save.</p> : null}
    {kind === "conflict_of_interest" ? <>
      <Field label="Person in control"><input className={input} value={f.personName} onChange={(e) => setF({ ...f, personName: e.target.value })} maxLength={120} /></Field>
      <label className="flex items-center gap-2"><input type="checkbox" checked={f.nothingToDeclare} onChange={(e) => setF({ ...f, nothingToDeclare: e.target.checked })} />Nothing to declare this year</label>
      {!f.nothingToDeclare ? <><Field label="The conflict"><input className={input} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} /></Field>
        <Field label={brandText("How SLIT manages it")}><textarea className={area} rows={3} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} maxLength={4000} /></Field></> : null}
    </> : <Field label="Title"><input className={input} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} data-testid="register-title" /></Field>}
    {kind === "risk" ? <>
      <Field label="Who it affects"><select className={input} value={f.affects} onChange={(e) => setF({ ...f, affects: e.target.value })}><option value="">Choose</option>{AFFECTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Likelihood (1-5)"><select className={input} value={f.likelihood} onChange={(e) => setF({ ...f, likelihood: e.target.value })} data-testid="risk-likelihood"><option value="">Choose</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></Field>
        <Field label="Consequence (1-5)"><select className={input} value={f.consequence} onChange={(e) => setF({ ...f, consequence: e.target.value })} data-testid="risk-consequence"><option value="">Choose</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></Field>
      </div>
      <Field label="Controls in place"><textarea className={area} rows={3} value={f.controls} onChange={(e) => setF({ ...f, controls: e.target.value })} maxLength={4000} data-testid="risk-controls" /></Field>
      <Field label="Owner"><input className={input} value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} maxLength={120} data-testid="register-owner" /></Field>
      <Field label="Review by"><DatePicker className={input} min={today} value={f.reviewDueOn} onChange={(e) => setF({ ...f, reviewDueOn: e.target.value })} required /></Field>
    </> : null}
    {kind === "improvement" && origin?.kind === "audit" ? <Field label="Course it is about (optional)" hint="An open audit finding raises the course's validation risk to High.">
      <select className={input} value={f.courseId} onChange={(e) => setF({ ...f, courseId: e.target.value })} data-testid="improvement-course"><option value="">Not about one course</option>
        {courses.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></Field> : null}
    {kind === "improvement" ? <>
      <Field label="Where it came from"><select className={input} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} data-testid="improvement-source"><option value="">Choose</option>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      <Field label="Action to take"><textarea className={area} rows={3} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} maxLength={4000} data-testid="improvement-action" /></Field>
      <Field label="Owner (optional)"><input className={input} value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} maxLength={120} /></Field>
      <Field label="Due"><DatePicker className={input} min={today} value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} required /></Field>
    </> : null}
    <Field label="Details (optional)"><textarea className={area} rows={2} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} maxLength={4000} /></Field>
  </FormDrawer>;
}

function GovRecord({ g, data, access, today, onOpen, onClose, p }: DrawerProps & { g: Gov }) {
  const [panel, setPanel] = useState<"" | "review" | "close" | "check">("");
  const [f, setF] = useState({ on: today, result: "", nextReview: "", likelihood: String(g.likelihood ?? ""), consequence: String(g.consequence ?? ""), controls: g.controls ?? "", worked: "" as "" | "yes" | "no", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const dirty = Boolean(panel) && (f.result.trim() !== "" || f.note.trim() !== "" || f.nextReview !== "" || f.worked !== "");
  const tryClose = () => { if (busy) return; if (dirty && !asking) setAsking(true); else onClose(); };
  const why = editReason(access, p.reg);
  const lv = riskLevel(g.likelihood, g.consequence);
  const parent = g.follow_up_of ? data.gov.find((x) => x.id === g.follow_up_of) : null;
  const followUps = data.gov.filter((x) => x.follow_up_of === g.id);
  const checkWhy = why || checkReason(g, today);
  const run = async (fn: () => Promise<{ data?: unknown; error?: string }>, after?: (d: unknown) => void) => {
    setBusy(true); setError("");
    const r = await fn(); setBusy(false);
    if (r.error) setError(r.error); else { setPanel(""); after?.(r.data); }
  };
  const kindWord = g.kind === "risk" ? "Risk" : g.kind === "improvement" ? "Improvement" : "Declaration";
  return <Drawer title={`${kindWord}: ${g.kind === "conflict_of_interest" ? g.person_name ?? g.title : g.title}`} onClose={tryClose} width="narrow" testId="register-record-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {asking ? <Discard onKeep={() => setAsking(false)} onDiscard={onClose} /> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="register-form-error">{error}</p> : null}
      <Facts rows={g.kind === "risk" ? [["State", g.status === "open" ? "Open" : `Closed ${fmt(g.closed_on)}`], ["Rating", <span key="r" className={`rounded-full px-2 py-0.5 text-xs font-semibold ${lv.chip}`}>{lv.label} ({lv.score})</span>], ["Affects", labelOf(AFFECTS, g.affects)], ["Controls", g.controls], ["Owner", g.owner_name], ["Raised", fmt(g.raised_on)], ["Last reviewed", fmt(g.last_reviewed_on)], ["Review by", fmt(g.review_due_on)], ["Details", g.details]]
        : g.kind === "improvement" ? [["State", g.status === "open" ? "Open" : `Closed ${fmt(g.closed_on)}`], ["Came from", labelOf(SOURCES, g.source)], ["Action", g.action], ["Owner", g.owner_name], ["Raised", fmt(g.raised_on)], ["Due", fmt(g.due_on)], ["Result", g.result], ["Did it work?", g.check_answer ? `${g.check_answer === "yes" ? "Yes" : "No"}, answered ${fmt(g.check_answered_on)}${g.check_note ? `: ${g.check_note}` : ""}` : g.check_due_on ? `Check on ${fmt(g.check_due_on)}` : "Asked 30 days after it is closed"], ["Details", g.details]]
        : [["Person", g.person_name], ["Declared", fmt(g.raised_on)], ["Conflict", g.nothing_to_declare ? "Nothing to declare" : g.title], [brandText("How SLIT manages it"), g.nothing_to_declare ? "—" : g.action], ["State", g.status === "open" ? "Open" : `Closed ${fmt(g.closed_on)}`]]} />
      {parent ? <button type="button" className="text-sm font-semibold text-primary-700 underline" onClick={() => onOpen(`improvement:${parent.id}`)} data-testid="improvement-parent">Follow-up of: {parent.title.replace(/^Follow-up: /, "")}</button> : null}
      {followUps.map((x) => <button key={x.id} type="button" className="block text-sm font-semibold text-primary-700 underline" onClick={() => onOpen(`improvement:${x.id}`)} data-testid="improvement-followup">Follow-up improvement: {x.title.replace(/^Follow-up: /, "")}</button>)}

      <div className="flex flex-wrap gap-2">
        {g.kind === "risk" && g.status === "open" ? <button type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} onClick={() => setPanel("review")} data-testid="risk-review">Review</button> : null}
        {g.status === "open" ? <button type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} onClick={() => setPanel("close")} data-testid="register-close-item">Close</button> : null}
        {g.kind === "improvement" && g.status === "closed" && !g.check_answer ? <button type="button" className={primary} disabled={Boolean(checkWhy)} title={checkWhy || undefined} onClick={() => setPanel("check")} data-testid="improvement-check">Did it work?</button> : null}
        {g.kind === "risk" && lv.high ? <button type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} onClick={() => onOpen(`improvement:from:risk:${g.id}`)} data-testid="add-improvement">Add improvement</button> : null}
      </div>
      {g.kind === "improvement" && g.status === "closed" && !g.check_answer && checkWhy ? <p className="text-xs text-foreground-500" data-testid="improvement-check-why">{checkWhy}</p> : why ? <p className="text-xs text-foreground-500">{why}</p> : null}

      {panel === "review" ? <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="risk-review-panel"><h3 className="font-semibold">Review the risk</h3>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Likelihood"><select className={input} value={f.likelihood} onChange={(e) => setF({ ...f, likelihood: e.target.value })}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></Field>
          <Field label="Consequence"><select className={input} value={f.consequence} onChange={(e) => setF({ ...f, consequence: e.target.value })}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></Field>
        </div>
        <Field label="Controls"><textarea className={area} rows={3} value={f.controls} onChange={(e) => setF({ ...f, controls: e.target.value })} /></Field>
        <Field label="Next review"><DatePicker className={input} min={addDays(today, 1)} value={f.nextReview} onChange={(e) => setF({ ...f, nextReview: e.target.value })} required /></Field>
        <button type="button" className={primary} disabled={busy || !f.nextReview} title={!f.nextReview ? "Choose the next review date." : undefined} onClick={() => void run(() => rpcErr("compliance_gov_review", { p_id: g.id, p: { on: today, nextReview: f.nextReview, likelihood: f.likelihood, consequence: f.consequence, controls: f.controls } }))} data-testid="risk-review-save">Save review</button>
      </section> : null}
      {panel === "close" ? <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="register-close-panel"><h3 className="font-semibold">Close</h3>
        <Field label="Closed on"><DatePicker className={input} min={g.raised_on} max={today} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} required /></Field>
        <Field label={g.kind === "improvement" ? "What changed (the result)" : "Note (optional)"} hint={g.kind === "improvement" ? brandText("In 30 days Skyline asks whether it worked (calendar and an email to you).") : undefined}><textarea className={area} rows={3} value={f.result} onChange={(e) => setF({ ...f, result: e.target.value })} data-testid="register-close-result" /></Field>
        <button type="button" className={primary} disabled={busy || (g.kind === "improvement" && f.result.trim().length < 10)} title={g.kind === "improvement" && f.result.trim().length < 10 ? "Write what changed (at least 10 characters)." : undefined} onClick={() => void run(() => rpcErr("compliance_gov_close", { p_id: g.id, p_on: f.on, p_result: f.result }))} data-testid="register-close-save">Close it</button>
      </section> : null}
      {panel === "check" ? <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="improvement-check-panel"><h3 className="font-semibold">Did it work?</h3>
        <div className="flex gap-4"><label className="flex items-center gap-2"><input type="radio" name="worked" checked={f.worked === "yes"} onChange={() => setF({ ...f, worked: "yes" })} data-testid="check-yes" />Yes, it worked</label>
          <label className="flex items-center gap-2"><input type="radio" name="worked" checked={f.worked === "no"} onChange={() => setF({ ...f, worked: "no" })} data-testid="check-no" />No</label></div>
        <Field label={f.worked === "no" ? "What still needs doing" : "Note (optional)"} hint={f.worked === "no" ? "No opens a follow-up improvement, linked to this one, due in 30 days." : undefined}><textarea className={area} rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} data-testid="check-note" /></Field>
        <button type="button" className={primary} disabled={busy || !f.worked || (f.worked === "no" && f.note.trim().length < 10)} title={!f.worked ? "Answer Yes or No." : f.worked === "no" && f.note.trim().length < 10 ? "Write what still needs doing (at least 10 characters)." : undefined}
          onClick={() => void run(() => rpcErr<string | null>("compliance_improvement_check", { p_id: g.id, p_worked: f.worked === "yes", p_note: f.note }), (d) => { if (typeof d === "string" && d) onOpen(`improvement:${d}`); })} data-testid="check-save">Save answer</button>
      </section> : null}
      <History id={g.id} />
    </div>
  </Drawer>;
}

// ------------------------------------------------------------------------------------------------ complaints and appeals
function CaseForm({ access, today, onSaved, onClose, p }: DrawerProps) {
  const form = useForm({ kind: "complaint", student: null as { id: string; name: string } | null, summary: "", openedOn: today });
  const { f, setF } = form;
  const why = editReason(access, p.reg) || (f.summary.trim().length < 3 ? "Write what it is about." : "") || (!f.openedOn ? "Choose the day it was received." : "");
  const save = async () => {
    form.setBusy(true); form.setError("");
    const r = await rpcErr<string>("compliance_case_save", { p: { kind: f.kind, studentId: f.student?.id ?? null, summary: f.summary, openedOn: f.openedOn } });
    form.setBusy(false);
    if (r.error) form.setError(r.error); else if (r.data) onSaved(`case:${r.data}`);
  };
  return <FormDrawer title="Record a complaint or appeal" testId="register-new-drawer" form={form} onClose={onClose} save={() => void save()} saveLabel="Save" why={why}>
    <Field label="Kind"><select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="complaint">Complaint</option><option value="appeal">Appeal</option></select></Field>
    <StudentPick label="Student" value={f.student} onChange={(v) => setF({ ...f, student: v })} />
    <Field label="What it is about"><textarea className={area} rows={4} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} maxLength={2000} data-testid="case-summary" /></Field>
    <Field label="Received on" hint={brandText("Skyline sets the date it must be decided by.")}><DatePicker className={input} max={today} value={f.openedOn} onChange={(e) => setF({ ...f, openedOn: e.target.value })} required /></Field>
  </FormDrawer>;
}

function CaseRecord({ c, data, access, today, onOpen, onClose, p }: DrawerProps & { c: Case }) {
  const navigate = useNavigate();
  const [deciding, setDeciding] = useState(false);
  const [f, setF] = useState({ outcome: "", decidedOn: today, note: "", external: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const why = editReason(access, p.reg);
  const dirty = deciding && (f.outcome !== "" || f.note.trim() !== "");
  const tryClose = () => { if (busy) return; if (dirty && !asking) setAsking(true); else onClose(); };
  const decide = async () => {
    setBusy(true); setError("");
    const r = await rpcErr("compliance_case_decide", { p_id: c.id, p: f }); setBusy(false);
    if (r.error) setError(r.error); else setDeciding(false);
  };
  const resolved = c.status !== "open" && c.kind === "complaint";
  return <Drawer title={c.kind === "appeal" ? "Appeal" : "Complaint"} onClose={tryClose} width="narrow" testId="register-record-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {asking ? <Discard onKeep={() => setAsking(false)} onDiscard={onClose} /> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="register-form-error">{error}</p> : null}
      <Facts rows={[["Student", c.student_id ? <button key="s" type="button" className="font-semibold text-primary-700 underline" onClick={() => navigate(`/admin/students/${c.student_id}`)} data-testid="open-student">{data.students[c.student_id] ?? "Open the student"}</button> : "No student"],
        ["What it is about", c.summary], ["Received", fmt(c.opened_on)], ["Decide by", fmt(c.due_on)], ["State", c.status === "open" ? "Open" : `Decided ${fmt(c.decided_on)}: ${labelOf(OUTCOMES[c.kind], c.outcome)}`],
        ["Reasons", c.outcome_note], ["Appeal until", fmt(c.appeal_until)], ["External referral", c.external_referral ? "Yes" : "No"]]} />
      <div className="flex flex-wrap gap-2">
        {c.status === "open" ? <button type="button" className={primary} disabled={Boolean(why)} title={why || undefined} onClick={() => setDeciding(true)} data-testid="case-decide">Record decision</button> : null}
        {resolved ? <button type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} onClick={() => onOpen(`improvement:from:complaint:${c.id}`)} data-testid="add-improvement">Add improvement</button> : null}
      </div>
      {why ? <p className="text-xs text-foreground-500">{why}</p> : null}
      {deciding ? <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="case-decide-panel"><h3 className="font-semibold">Record the decision</h3>
        <fieldset className="space-y-1"><legend className="font-semibold">Outcome</legend>{OUTCOMES[c.kind].map(([v, l]) => <label key={v} className="flex items-center gap-2"><input type="radio" name="outcome" checked={f.outcome === v} onChange={() => setF({ ...f, outcome: v })} data-testid={`outcome-${v}`} />{l}</label>)}</fieldset>
        <Field label="Decided on (written outcome given)"><DatePicker className={input} min={c.opened_on} max={today} value={f.decidedOn} onChange={(e) => setF({ ...f, decidedOn: e.target.value })} required /></Field>
        <Field label="Reasons given to the student (optional)"><textarea className={area} rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={2000} /></Field>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.external} onChange={(e) => setF({ ...f, external: e.target.checked })} />Student referred to the external appeal (Overseas Students Ombudsman)</label>
        <button type="button" className={primary} disabled={busy || !f.outcome} title={!f.outcome ? "Choose the outcome." : undefined} onClick={() => void decide()} data-testid="case-decide-save">Save decision</button>
      </section> : null}
      <History id={c.id} />
    </div>
  </Drawer>;
}

// ------------------------------------------------------------------------------------------------ student wellbeing
function WellbeingFields({ f, setF, today }: { f: WbForm; setF: (f: WbForm) => void; today: string }) {
  const [incidents, setIncidents] = useState<{ id: string; openedOn: string; status: string; summary: string }[]>([]);
  useEffect(() => {
    if (!f.student || f.kind !== "critical_incident") { setIncidents([]); return; }
    void supabase.rpc("compliance_wellbeing_incidents", { p_student: f.student.id }).then(({ data }) => setIncidents((data ?? []) as typeof incidents));
  }, [f.student, f.kind]);
  return <>
    <p className="rounded-lg bg-sky-50 p-3 text-sky-900" data-testid="wellbeing-privacy">Only Student Support and Admins see this record. Write what was done and who helped. Do not write medical detail beyond what is needed to support the student.</p>
    <StudentPick label="Student" value={f.student} onChange={(v) => setF({ ...f, student: v, caseId: "" })} />
    <Field label="Date"><DatePicker className={input} max={today} value={f.occurredOn} onChange={(e) => setF({ ...f, occurredOn: e.target.value })} required /></Field>
    <Field label="Kind"><select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, caseId: e.target.value === "critical_incident" ? f.caseId : "" })} data-testid="wellbeing-kind">{WELLBEING_KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
    {f.kind === "critical_incident" ? <Field label="Critical incident record" hint={f.student ? (incidents.length ? "The incident itself stays in its own register." : "This student has no critical incident recorded. Record it under Complaints, privacy and notices first.") : "Choose the student first."}>
      <select className={input} value={f.caseId} onChange={(e) => setF({ ...f, caseId: e.target.value })} disabled={!incidents.length}><option value="">Not linked</option>{incidents.map((i) => <option key={i.id} value={i.id}>{fmt(i.openedOn)} · {i.status === "open" ? "open" : "closed"} · {i.summary}</option>)}</select>
    </Field> : null}
    <Field label="What was done"><textarea className={area} rows={4} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} maxLength={4000} data-testid="wellbeing-action" /></Field>
    <Field label="Referred to (optional)"><input className={input} value={f.referredTo} onChange={(e) => setF({ ...f, referredTo: e.target.value })} maxLength={300} /></Field>
    <Field label="Follow-up date (optional)"><DatePicker className={input} min={f.occurredOn || undefined} value={f.followUpOn} onChange={(e) => setF({ ...f, followUpOn: e.target.value })} /></Field>
  </>;
}
type WbForm = { student: { id: string; name: string } | null; occurredOn: string; kind: string; action: string; referredTo: string; followUpOn: string; caseId: string };
const wbWhy = (f: WbForm) => !f.student ? "Choose the student." : !f.occurredOn ? "Choose the date." : f.action.trim().length < 3 ? "Write what was done." : "";

function WellbeingForm({ access, today, onSaved, onClose, p }: DrawerProps) {
  const form = useForm<WbForm>({ student: null, occurredOn: today, kind: "study_support", action: "", referredTo: "", followUpOn: "", caseId: "" });
  const why = editReason(access, p.reg) || wbWhy(form.f);
  const save = async () => {
    form.setBusy(true); form.setError("");
    const f = form.f;
    const r = await rpcErr<string>("compliance_wellbeing_save", { p: { studentId: f.student?.id, occurredOn: f.occurredOn, kind: f.kind, action: f.action, referredTo: f.referredTo, followUpOn: f.followUpOn, caseId: f.caseId } });
    form.setBusy(false);
    if (r.error) form.setError(r.error); else if (r.data) onSaved(`wellbeing:${r.data}`);
  };
  return <FormDrawer title="Add a wellbeing record" testId="register-new-drawer" form={form} onClose={onClose} save={() => void save()} saveLabel="Save" why={why}>
    <WellbeingFields f={form.f} setF={form.setF} today={today} />
  </FormDrawer>;
}

function WellbeingRecord({ w, access, today, onClose, p }: DrawerProps & { w: Wb }) {
  const navigate = useNavigate();
  const initial: WbForm = { student: { id: w.studentId, name: w.student }, occurredOn: w.occurredOn, kind: w.kind, action: w.action, referredTo: w.referredTo ?? "", followUpOn: w.followUpOn ?? "", caseId: w.caseId ?? "" };
  const [mode, setMode] = useState<"" | "edit" | "close">("");
  const form = useForm<WbForm>(initial);
  const [close, setClose] = useState({ on: today, outcome: "" });
  const why = editReason(access, p.reg);
  const dirty = (mode === "edit" && form.dirty) || (mode === "close" && close.outcome.trim() !== "");
  const tryClose = () => { if (form.busy) return; if (dirty && !form.asking) form.setAsking(true); else onClose(); };
  const save = async () => {
    form.setBusy(true); form.setError("");
    const f = form.f;
    const r = mode === "edit"
      ? await rpcErr("compliance_wellbeing_save", { p: { id: w.id, studentId: w.studentId, occurredOn: f.occurredOn, kind: f.kind, action: f.action, referredTo: f.referredTo, followUpOn: f.followUpOn, caseId: f.caseId } })
      : await rpcErr("compliance_wellbeing_close", { p_id: w.id, p_on: close.on, p_outcome: close.outcome });
    form.setBusy(false);
    if (r.error) form.setError(r.error); else setMode("");
  };
  return <Drawer title={`Wellbeing: ${w.student}`} onClose={tryClose} width="narrow" testId="register-record-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {form.asking ? <Discard onKeep={() => form.setAsking(false)} onDiscard={onClose} /> : null}
      {form.error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="register-form-error">{form.error}</p> : null}
      <p className="rounded-lg bg-sky-50 p-3 text-sky-900" data-testid="wellbeing-privacy">Only Student Support and Admins see this record. No medical detail beyond what is needed to support the student.</p>
      {mode === "edit" ? <><WellbeingFields f={form.f} setF={form.setF} today={today} />
        <button type="button" className={primary} disabled={Boolean(wbWhy(form.f)) || form.busy} title={wbWhy(form.f) || undefined} onClick={() => void save()} data-testid="register-save">Save changes</button></> : <>
        <Facts rows={[["Student", <button key="s" type="button" className="font-semibold text-primary-700 underline" onClick={() => navigate(`/admin/students/${w.studentId}`)} data-testid="open-student">{w.student}{w.studentNumber ? ` (${w.studentNumber})` : ""}</button>],
          ["Date", fmt(w.occurredOn)], ["Kind", labelOf(WELLBEING_KINDS, w.kind)], ["What was done", w.action], ["Referred to", w.referredTo], ["Follow-up", fmt(w.followUpOn)],
          ["State", w.status === "open" ? "Open" : `Closed ${fmt(w.closedOn)}`], ["Outcome", w.outcome]]} />
        {w.under18 ? <p className="rounded-lg bg-amber-50 p-3 text-amber-900" data-testid="wellbeing-under18">This student is under 18. Their welfare arrangements are on their student record.{" "}
          <button type="button" className="font-semibold underline" onClick={() => navigate(`/admin/students/${w.studentId}`)}>Open the student</button></p> : null}
        {w.caseId ? <p className="rounded-lg bg-white p-3" data-testid="wellbeing-incident">Linked critical incident ({w.caseStatus === "open" ? "open" : "closed"}).{" "}
          <button type="button" className="font-semibold text-primary-700 underline" onClick={() => navigate(`/admin/lms/compliance-registers?from=compliance&case=${w.caseId}`)}>Open the incident</button></p> : null}
        <div className="flex flex-wrap gap-2">
          {w.status === "open" ? <><button type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} onClick={() => setMode("edit")} data-testid="wellbeing-edit">Change</button>
            <button type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} onClick={() => setMode("close")} data-testid="register-close-item">Close with outcome</button></>
            : <button type="button" className={secondary} disabled title="A closed record is kept as it is.">Change</button>}
        </div>
        {w.status !== "open" ? <p className="text-xs text-foreground-500">A closed record is kept as it is.</p> : why ? <p className="text-xs text-foreground-500">{why}</p> : null}
        {mode === "close" ? <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="register-close-panel"><h3 className="font-semibold">Close with outcome</h3>
          <Field label="Closed on"><DatePicker className={input} min={w.occurredOn} max={today} value={close.on} onChange={(e) => setClose({ ...close, on: e.target.value })} required /></Field>
          <Field label="Outcome"><textarea className={area} rows={3} value={close.outcome} onChange={(e) => setClose({ ...close, outcome: e.target.value })} maxLength={4000} data-testid="register-close-result" /></Field>
          <button type="button" className={primary} disabled={form.busy || close.outcome.trim().length < 3} title={close.outcome.trim().length < 3 ? "Write the outcome." : undefined} onClick={() => void save()} data-testid="register-close-save">Close it</button>
        </section> : null}
      </>}
      <History id={w.id} />
    </div>
  </Drawer>;
}

// ------------------------------------------------------------------------------------------------ third parties
type PartyForm_ = { kind: string; agencyId: string; name: string; abn: string; agreementFrom: string; agreementTo: string; services: string; monitorName: string; lastReviewOn: string; nextReviewOn: string };
const partyWhy = (f: PartyForm_) => f.kind === "agent" && !f.agencyId ? "Choose the agent from the agency records." : f.kind !== "agent" && f.name.trim().length < 2 ? "Write the name." : !abnOk(f.abn) ? "An ABN is 11 digits." : f.services.trim().length < 3 ? brandText("Write what they do for SLIT.") : f.monitorName.trim().length < 2 ? "Write who monitors them." : !f.nextReviewOn ? "Choose the next review date." : f.lastReviewOn && f.nextReviewOn < f.lastReviewOn ? "The next review is on or after the last review." : "";
function PartyFields({ f, setF, agencies, today, fixedKind }: { f: PartyForm_; setF: (f: PartyForm_) => void; agencies: { id: string; name: string }[]; today: string; fixedKind?: boolean }) {
  return <>
    <Field label="Kind"><select className={input} value={f.kind} disabled={fixedKind} onChange={(e) => setF({ ...f, kind: e.target.value, agencyId: "" })} data-testid="party-kind">{PARTY_KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
    {f.kind === "agent" ? <Field label="Agent" hint="An agent is its agency record: its name and agreement dates are read from there, never copied."><select className={input} value={f.agencyId} disabled={fixedKind} onChange={(e) => setF({ ...f, agencyId: e.target.value })} data-testid="party-agency"><option value="">Choose</option>{agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      : <><Field label="Name"><input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={200} data-testid="party-name" /></Field>
        <div className="grid grid-cols-2 gap-2"><Field label="Agreement from"><DatePicker className={input} value={f.agreementFrom} onChange={(e) => setF({ ...f, agreementFrom: e.target.value })} /></Field>
          <Field label="Agreement to"><DatePicker className={input} min={f.agreementFrom || undefined} value={f.agreementTo} onChange={(e) => setF({ ...f, agreementTo: e.target.value })} /></Field></div></>}
    <Field label="ABN (optional)"><input className={input} inputMode="numeric" value={f.abn} onChange={(e) => setF({ ...f, abn: e.target.value })} maxLength={14} /></Field>
    <Field label={brandText("What they do for SLIT")}><textarea className={area} rows={3} value={f.services} onChange={(e) => setF({ ...f, services: e.target.value })} maxLength={4000} data-testid="party-services" /></Field>
    <Field label="Who monitors them"><input className={input} value={f.monitorName} onChange={(e) => setF({ ...f, monitorName: e.target.value })} maxLength={120} data-testid="party-monitor" /></Field>
    <div className="grid grid-cols-2 gap-2"><Field label="Last review"><DatePicker className={input} max={today} value={f.lastReviewOn} onChange={(e) => setF({ ...f, lastReviewOn: e.target.value })} /></Field>
      <Field label="Next review"><DatePicker className={input} min={f.lastReviewOn || undefined} value={f.nextReviewOn} onChange={(e) => setF({ ...f, nextReviewOn: e.target.value })} required /></Field></div>
  </>;
}
function PartyForm({ access, data, today, onSaved, onClose, p }: DrawerProps) {
  const form = useForm<PartyForm_>({ kind: "delivery_partner", agencyId: "", name: "", abn: "", agreementFrom: "", agreementTo: "", services: "", monitorName: "", lastReviewOn: "", nextReviewOn: "" });
  const why = editReason(access, p.reg) || partyWhy(form.f);
  const save = async () => {
    form.setBusy(true); form.setError("");
    const r = await rpcErr<string>("compliance_third_party_save", { p: form.f });
    form.setBusy(false);
    if (r.error) form.setError(r.error); else if (r.data) onSaved(`party:${r.data}`);
  };
  return <FormDrawer title="Add a third party" testId="register-new-drawer" form={form} onClose={onClose} save={() => void save()} saveLabel="Save" why={why}>
    <PartyFields f={form.f} setF={form.setF} agencies={data.agencies} today={today} />
    <p className="text-xs text-foreground-500">Add the agreement file once it is saved.</p>
  </FormDrawer>;
}
function PartyRecord({ t, data, access, today, onClose, p }: DrawerProps & { t: Party }) {
  const navigate = useNavigate();
  const initial: PartyForm_ = { kind: t.kind, agencyId: t.agencyId ?? "", name: t.kind === "agent" ? "" : t.name ?? "", abn: t.abn ?? "", agreementFrom: t.kind === "agent" ? "" : t.agreementFrom ?? "", agreementTo: t.kind === "agent" ? "" : t.agreementTo ?? "", services: t.services, monitorName: t.monitorName, lastReviewOn: t.lastReviewOn ?? "", nextReviewOn: t.nextReviewOn };
  const [mode, setMode] = useState<"" | "edit" | "end">("");
  const form = useForm<PartyForm_>(initial);
  const [end, setEnd] = useState({ on: today, reason: "" });
  const [note, setNote] = useState("");
  const why = editReason(access, p.reg);
  const dirty = (mode === "edit" && form.dirty) || (mode === "end" && end.reason.trim() !== "");
  const tryClose = () => { if (form.busy) return; if (dirty && !form.asking) form.setAsking(true); else onClose(); };
  const save = async () => {
    form.setBusy(true); form.setError("");
    const r = mode === "edit" ? await rpcErr("compliance_third_party_save", { p: { ...form.f, id: t.id } }) : await rpcErr("compliance_third_party_end", { p_id: t.id, p_on: end.on, p_reason: end.reason });
    form.setBusy(false);
    if (r.error) form.setError(r.error); else setMode("");
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    // rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): an agreement file is a PDF or Word file of at most 10 MB; no configurable value.
    if (!["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(file.type) || file.size > 10 * 1024 * 1024) { form.setError("Add a PDF or Word file of at most 10 MB."); return; }
    form.setBusy(true); form.setError(""); setNote("Uploading…");
    const path = `${t.id}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80)}`;
    const up = await supabase.storage.from("compliance-third-parties").upload(path, file, { upsert: false, contentType: file.type });
    const r = up.error ? { error: up.error.message } : await rpcErr("compliance_third_party_file", { p_id: t.id, p_path: path, p_name: file.name });
    form.setBusy(false); setNote("");
    if (r.error) form.setError(r.error);
  };
  const download = async () => {
    if (!t.agreementPath) return;
    const { data: s, error } = await supabase.storage.from("compliance-third-parties").createSignedUrl(t.agreementPath, 300, { download: t.agreementName ?? "agreement" });
    if (error || !s?.signedUrl) { form.setError("The file could not be opened. Try again."); return; }
    const a = document.createElement("a"); a.href = s.signedUrl; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  };
  const agent = t.kind === "agent";
  const fileWhy = why || (t.status !== "active" ? "An ended arrangement is kept as it is." : agent ? "An agent's agreement is on its agency record." : "");
  return <Drawer title={`Third party: ${t.name ?? "—"}`} onClose={tryClose} width="narrow" testId="register-record-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {form.asking ? <Discard onKeep={() => form.setAsking(false)} onDiscard={onClose} /> : null}
      {form.error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="register-form-error">{form.error}</p> : null}
      {mode === "edit" ? <><PartyFields f={form.f} setF={form.setF} agencies={data.agencies} today={today} fixedKind />
        <button type="button" className={primary} disabled={Boolean(partyWhy(form.f)) || form.busy} title={partyWhy(form.f) || undefined} onClick={() => void save()} data-testid="register-save">Save changes</button></> : <>
        <Facts rows={[["Kind", labelOf(PARTY_KINDS, t.kind)], ["Name", agent && t.agencyId ? <button key="a" type="button" className="font-semibold text-primary-700 underline" onClick={() => navigate(`/admin/agencies/${t.agencyId}`)} data-testid="open-agency">{t.name}</button> : t.name],
          ["ABN", t.abn], ["Agreement", `${fmt(t.agreementFrom)} to ${fmt(t.agreementTo)}${agent && t.agreementStatus ? ` (${t.agreementStatus.replace(/_/g, " ")}, from the agency record)` : ""}`],
          [brandText("What they do for SLIT"), t.services], ["Who monitors", t.monitorName], ["Last review", fmt(t.lastReviewOn)], ["Next review", fmt(t.nextReviewOn)],
          ["State", t.status === "active" ? "Active" : `Ended ${fmt(t.endedOn)}: ${t.endedReason ?? ""}`]]} />
        <section className="space-y-2 rounded-lg border border-background-200 bg-white p-3" data-testid="party-file"><h3 className="font-semibold">Agreement file</h3>
          {agent ? <p className="text-foreground-600">An agent&apos;s agreement is on its agency record.</p>
            : t.agreementPath ? <button type="button" className={secondary} onClick={() => void download()} data-testid="party-download">Download {t.agreementName}</button> : <p className="text-foreground-600">No agreement file yet.</p>}
          {!agent ? <label className={`${secondary} inline-flex cursor-pointer items-center ${fileWhy ? "pointer-events-none opacity-50" : ""}`} title={fileWhy || undefined}>
            {t.agreementPath ? "Add a newer file" : "Add the agreement"}<input type="file" accept=".pdf,.docx" className="sr-only" disabled={Boolean(fileWhy) || form.busy} onChange={(e) => void upload(e.target.files?.[0])} data-testid="party-upload" /></label> : null}
          {fileWhy && !agent ? <p className="text-xs text-foreground-500">{fileWhy}</p> : null}
          {note ? <p role="status" className="text-xs text-sky-800">{note}</p> : null}
          {!agent ? <p className="text-xs text-foreground-500">Files are kept: a newer file is added beside the old one.</p> : null}
        </section>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={Boolean(why) || t.status !== "active"} title={why || (t.status !== "active" ? "An ended arrangement is kept as it is." : undefined)} onClick={() => setMode("edit")} data-testid="party-edit">Change or record a review</button>
          <button type="button" className={secondary} disabled={Boolean(why) || t.status !== "active"} title={why || (t.status !== "active" ? "This arrangement has ended." : undefined)} onClick={() => setMode("end")} data-testid="register-close-item">End the arrangement</button>
        </div>
        {why ? <p className="text-xs text-foreground-500">{why}</p> : null}
        {mode === "end" ? <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="register-close-panel"><h3 className="font-semibold">End the arrangement</h3>
          <Field label="Ended on"><DatePicker className={input} value={end.on} onChange={(e) => setEnd({ ...end, on: e.target.value })} required /></Field>
          <Field label="Why it ended"><textarea className={area} rows={3} value={end.reason} onChange={(e) => setEnd({ ...end, reason: e.target.value })} maxLength={2000} data-testid="register-close-result" /></Field>
          <button type="button" className={primary} disabled={form.busy || end.reason.trim().length < 3} title={end.reason.trim().length < 3 ? "Write why it ended." : undefined} onClick={() => void save()} data-testid="register-close-save">End it</button>
        </section> : null}
      </>}
      <History id={t.id} />
    </div>
  </Drawer>;
}

export type { FromKind };
