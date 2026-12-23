/**
 * GOVERNANCE-REGISTERS (owner 2026-12-23): the risk register (Standard 4.3(2)(a)), conflict of interest declarations (4.3(2)(c)) and the
 * continuous improvement register (4.4) of the Outcome Standards 2025, on Complaints and notices. Admins add items in a drawer, review a
 * risk (sets the next review date) and close items; the database enforces the required fields. Items are closed, never deleted.
 */
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import { useDataChanged } from "@/lib/liveData";
import { melDay } from "@/lib/annualReports";

type Kind = "risk" | "conflict_of_interest" | "improvement";
type Item = {
  id: string; kind: Kind; title: string; details: string | null; raised_on: string; owner_name: string | null; likelihood: number | null; consequence: number | null;
  affects: string | null; controls: string | null; review_due_on: string | null; last_reviewed_on: string | null; person_name: string | null; nothing_to_declare: boolean;
  source: string | null; due_on: string | null; action: string | null; status: "open" | "closed"; closed_on: string | null; result: string | null;
};
// rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): the Quality Area 4 registers (Standards 4.3, 4.4); source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
const KINDS: { id: Kind; label: string; one: string; std: string }[] = [
  { id: "risk", label: "Risks", one: "risk", std: "Standard 4.3(2)(a): risks to students, staff and SLIT are identified, managed and reviewed." },
  { id: "conflict_of_interest", label: "Conflicts of interest", one: "declaration", std: "Standard 4.3(2)(c): real or apparent conflicts of interest are identified, managed and disclosed. Each person in control declares at least once a year, even when there is nothing to declare." },
  { id: "improvement", label: "Improvements", one: "improvement", std: "Standard 4.4: monitoring and feedback from students, staff, industry, regulators and employers lead to improvements, and their results are recorded." },
];
const SOURCES: [string, string][] = [["students", "Students"], ["staff", "Staff"], ["industry", "Industry"], ["employers", "Employers"], ["regulator", "A regulator"],
  ["validation", "Assessment validation"], ["complaint", "A complaint or appeal"], ["audit", "An audit"], ["monitoring", "Our own monitoring"], ["other", "Other"]];
const AFFECTS: [string, string][] = [["students", "Students"], ["staff", "Staff"], ["organisation", "SLIT itself"]];
const box = "w-full rounded-lg border border-background-300 px-3 py-2 text-sm";
const fmt = (d: string | null) => d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "";
const rating = (i: Item) => (i.likelihood ?? 0) * (i.consequence ?? 0);
const level = (n: number) => n >= 15 ? ["High", "bg-red-50 text-red-800"] : n >= 8 ? ["Medium", "bg-amber-50 text-amber-800"] : ["Low", "bg-green-50 text-green-800"];

export default function GovernanceRegistersCard() {
  const today = melDay(new Date().toISOString());
  const [kind, setKind] = useState<Kind>("risk");
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [acting, setActing] = useState<{ item: Item; mode: "review" | "close" } | null>(null);
  // COMPLIANCE-MODULE section 3: an item opened from Compliance › Calendar (?item=<id>, or ?kind=) shows its register with the item marked.
  const [params] = useSearchParams();
  const focus = params.get("item"), askedKind = params.get("kind");
  useEffect(() => {
    const it = focus ? items.find((x) => x.id === focus) : undefined;
    if (it) { setKind(it.kind); requestAnimationFrame(() => document.querySelector(`[data-item-id="${focus}"]`)?.scrollIntoView({ block: "center" })); }
    else if (askedKind === "risk" || askedKind === "conflict_of_interest" || askedKind === "improvement") setKind(askedKind);
  }, [focus, askedKind, items]);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from("governance_items").select("*").order("raised_on", { ascending: false }).limit(2000);
    if (e) { setError(e.message); return; }
    setItems((data ?? []) as Item[]); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const spec = KINDS.find((k) => k.id === kind)!;
  const list = items.filter((i) => i.kind === kind).sort((a, b) => (a.status === b.status ? 0 : a.status === "open" ? -1 : 1) || (kind === "risk" ? rating(b) - rating(a) : 0));
  const overdue = (i: Item) => i.status === "open" && ((i.kind === "risk" && !!i.review_due_on && i.review_due_on < today) || (i.kind === "improvement" && !!i.due_on && i.due_on < today));

  return <section className="space-y-3 rounded-xl border border-background-200 bg-white p-4" data-testid="governance-registers">
    <div>
      <h2 className="font-heading text-lg font-bold text-foreground-950">Risks, conflicts of interest and improvements</h2>
      <p className="text-sm text-foreground-500">Outcome Standards 2025, Quality Area 4 (governance). Items are closed, never deleted.</p>
    </div>
    <div className="flex flex-wrap gap-2">{KINDS.map((k) => { const late = items.filter((i) => i.kind === k.id && overdue(i)).length; return <button key={k.id} type="button" onClick={() => setKind(k.id)} data-testid={`gov-tab-${k.id}`}
      className={`rounded-full border px-3 py-1.5 text-sm ${k.id === kind ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
      {k.label} <span className="text-xs text-foreground-500">{items.filter((i) => i.kind === k.id && i.status === "open").length} open</span>{late ? <span className="ml-1 text-xs font-semibold text-red-700">{late} overdue</span> : null}</button>; })}</div>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <p className="max-w-3xl text-xs text-foreground-500">{spec.std}</p>
      <button type="button" data-testid="gov-add" onClick={() => setAdding(true)} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white">Add a {spec.one}</button>
    </div>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    {list.length ? <ul className="divide-y divide-background-100 rounded-lg border border-background-200">{list.map((i) => <li key={i.id} data-item-id={i.id} className={`flex flex-wrap items-start gap-3 px-3 py-2 text-sm ${i.id === focus ? "bg-primary-50 ring-2 ring-inset ring-primary-400" : ""}`}>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground-950">{i.title}
          {i.kind === "risk" ? <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${level(rating(i))[1]}`}>{level(rating(i))[0]} ({i.likelihood}×{i.consequence})</span> : null}
          {i.status === "closed" ? <span className="ml-2 text-xs font-normal text-foreground-500">Closed {fmt(i.closed_on)}</span> : null}
          {overdue(i) ? <span className="ml-2 text-xs font-semibold text-red-700">Overdue</span> : null}</p>
        <p className="text-xs text-foreground-600">
          {i.kind === "risk" ? `Affects ${AFFECTS.find(([k]) => k === i.affects)?.[1].toLowerCase()} · owner ${i.owner_name} · next review ${fmt(i.review_due_on)}${i.last_reviewed_on ? ` · last reviewed ${fmt(i.last_reviewed_on)}` : ""}` : null}
          {i.kind === "conflict_of_interest" ? `${i.person_name} · declared ${fmt(i.raised_on)} · ${i.nothing_to_declare ? "nothing to declare" : "conflict declared"}` : null}
          {i.kind === "improvement" ? `From ${SOURCES.find(([k]) => k === i.source)?.[1].toLowerCase()} · raised ${fmt(i.raised_on)} · due ${fmt(i.due_on)}${i.owner_name ? ` · ${i.owner_name}` : ""}` : null}
        </p>
        {i.controls ? <p className="text-xs text-foreground-600"><b>Controls:</b> {i.controls}</p> : null}
        {i.action ? <p className="text-xs text-foreground-600"><b>{i.kind === "conflict_of_interest" ? "How it is managed" : "Action"}:</b> {i.action}</p> : null}
        {i.result ? <p className="text-xs text-foreground-600"><b>Result:</b> {i.result}</p> : null}
      </div>
      {i.status === "open" ? <div className="flex shrink-0 gap-2">
        {i.kind === "risk" ? <button type="button" onClick={() => setActing({ item: i, mode: "review" })} className="rounded-lg border border-background-300 px-3 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-100">Review</button> : null}
        <button type="button" onClick={() => setActing({ item: i, mode: "close" })} className="rounded-lg border border-primary-300 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50">Close</button>
      </div> : null}
    </li>)}</ul> : <p className="rounded-lg border border-dashed border-background-300 px-4 py-6 text-center text-sm text-foreground-500">No {spec.label.toLowerCase()} recorded.</p>}
    {adding ? <AddItem kind={kind} today={today} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} /> : null}
    {acting ? <ActOnItem item={acting.item} mode={acting.mode} today={today} onClose={() => setActing(null)} onSaved={() => { setActing(null); void load(); }} /> : null}
  </section>;
}

function AddItem({ kind, today, onClose, onSaved }: { kind: Kind; today: string; onClose: () => void; onSaved: () => void }) {
  const spec = KINDS.find((k) => k.id === kind)!;
  const [f, setF] = useState({ title: "", details: "", raised_on: today, owner_name: "", likelihood: "3", consequence: "3", affects: "students", controls: "", review_due_on: "",
    person_name: "", nothing_to_declare: true, source: "students", due_on: "", action: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const t = (v: string) => v.trim();
  // rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): the fields each register needs (Standards 4.3, 4.4); source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
  const ready = t(f.title).length >= 3 && (kind === "risk" ? t(f.owner_name).length >= 2 && t(f.controls).length >= 3 && !!f.review_due_on
    : kind === "conflict_of_interest" ? t(f.person_name).length >= 2 && (f.nothing_to_declare || t(f.action).length >= 10)
    : t(f.action).length >= 3 && !!f.due_on && f.due_on >= f.raised_on);
  const save = async () => {
    setBusy(true); setError("");
    const row: Record<string, unknown> = { kind, title: t(f.title), details: t(f.details) || null, raised_on: f.raised_on };
    if (kind === "risk") Object.assign(row, { owner_name: t(f.owner_name), likelihood: Number(f.likelihood), consequence: Number(f.consequence), affects: f.affects, controls: t(f.controls), review_due_on: f.review_due_on, action: t(f.action) || null });
    if (kind === "conflict_of_interest") Object.assign(row, { person_name: t(f.person_name), nothing_to_declare: f.nothing_to_declare, action: f.nothing_to_declare ? null : t(f.action) });
    if (kind === "improvement") Object.assign(row, { source: f.source, action: t(f.action), due_on: f.due_on, owner_name: t(f.owner_name) || null });
    const { error: e } = await supabase.from("governance_items").insert(row);
    setBusy(false);
    if (e) setError(e.message); else onSaved();
  };
  const scale = [1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>);
  return <Drawer title={`Add a ${spec.one}`} onClose={onClose} width="narrow" testId="gov-add-drawer">
    <div className="space-y-3 text-sm">
      <label className="block font-semibold">{kind === "conflict_of_interest" ? "Declaration" : kind === "risk" ? "The risk" : "The improvement"}
        <input className={`${box} mt-1 font-normal`} maxLength={200} placeholder={kind === "conflict_of_interest" ? "2026 annual declaration" : ""} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      {kind === "conflict_of_interest" ? <>
        <label className="block font-semibold">Person<input className={`${box} mt-1 font-normal`} maxLength={120} value={f.person_name} onChange={(e) => setF({ ...f, person_name: e.target.value })} /></label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.nothing_to_declare} onChange={(e) => setF({ ...f, nothing_to_declare: e.target.checked })} /><span>Nothing to declare</span></label>
        {!f.nothing_to_declare ? <label className="block font-semibold">The conflict and how SLIT manages it<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={4000} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} /></label> : null}
      </> : null}
      {kind === "risk" ? <>
        <label className="block font-semibold">Affects<select className={`${box} mt-1 font-normal`} value={f.affects} onChange={(e) => setF({ ...f, affects: e.target.value })}>{AFFECTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block font-semibold">Likelihood (1-5)<select className={`${box} mt-1 font-normal`} value={f.likelihood} onChange={(e) => setF({ ...f, likelihood: e.target.value })}>{scale}</select></label>
          <label className="block font-semibold">Consequence (1-5)<select className={`${box} mt-1 font-normal`} value={f.consequence} onChange={(e) => setF({ ...f, consequence: e.target.value })}>{scale}</select></label>
        </div>
        <label className="block font-semibold">Controls in place<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={4000} value={f.controls} onChange={(e) => setF({ ...f, controls: e.target.value })} /></label>
        <label className="block font-semibold">Further action (optional)<textarea className={`${box} mt-1 font-normal`} rows={2} maxLength={4000} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} /></label>
        <label className="block font-semibold">Owner<input className={`${box} mt-1 font-normal`} maxLength={120} value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} /></label>
        <label className="block font-semibold">Next review<DatePicker className={`${box} mt-1 font-normal`} min={f.raised_on} required value={f.review_due_on} onChange={(e) => setF({ ...f, review_due_on: e.target.value })} /></label>
      </> : null}
      {kind === "improvement" ? <>
        <label className="block font-semibold">Where it came from<select className={`${box} mt-1 font-normal`} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="block font-semibold">Action to take<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={4000} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} /></label>
        <label className="block font-semibold">Who (optional)<input className={`${box} mt-1 font-normal`} maxLength={120} value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} /></label>
        <label className="block font-semibold">Due by<DatePicker className={`${box} mt-1 font-normal`} min={f.raised_on} required value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></label>
      </> : null}
      <label className="block font-semibold">Details (optional)<textarea className={`${box} mt-1 font-normal`} rows={2} maxLength={4000} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></label>
      <label className="block font-semibold">{kind === "conflict_of_interest" ? "Declared on" : "Raised on"}<DatePicker className={`${box} mt-1 font-normal`} max={today} required value={f.raised_on} onChange={(e) => setF({ ...f, raised_on: e.target.value })} /></label>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <button type="button" disabled={!ready || busy} onClick={() => void save()} className="w-full rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
    </div>
  </Drawer>;
}

function ActOnItem({ item, mode, today, onClose, onSaved }: { item: Item; mode: "review" | "close"; today: string; onClose: () => void; onSaved: () => void }) {
  const [on, setOn] = useState(today);
  const [next, setNext] = useState("");
  const [likelihood, setLikelihood] = useState(String(item.likelihood ?? 3));
  const [consequence, setConsequence] = useState(String(item.consequence ?? 3));
  const [controls, setControls] = useState(item.controls ?? "");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = mode === "review" ? !!next && next > on && controls.trim().length >= 3 : (item.kind !== "improvement" || result.trim().length >= 10);
  const save = async () => {
    setBusy(true); setError("");
    const patch = mode === "review"
      ? { last_reviewed_on: on, review_due_on: next, likelihood: Number(likelihood), consequence: Number(consequence), controls: controls.trim() }
      : { status: "closed", closed_on: on, result: result.trim() || null };
    const { error: e } = await supabase.from("governance_items").update(patch).eq("id", item.id);
    setBusy(false);
    if (e) setError(e.message); else onSaved();
  };
  const scale = [1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>);
  return <Drawer title={mode === "review" ? `Review: ${item.title}` : `Close: ${item.title}`} onClose={onClose} width="narrow" testId="gov-act-drawer">
    <div className="space-y-3 text-sm">
      <label className="block font-semibold">{mode === "review" ? "Reviewed on" : "Closed on"}<DatePicker className={`${box} mt-1 font-normal`} min={item.raised_on} max={today} required value={on} onChange={(e) => setOn(e.target.value)} /></label>
      {mode === "review" ? <>
        <div className="grid grid-cols-2 gap-3">
          <label className="block font-semibold">Likelihood<select className={`${box} mt-1 font-normal`} value={likelihood} onChange={(e) => setLikelihood(e.target.value)}>{scale}</select></label>
          <label className="block font-semibold">Consequence<select className={`${box} mt-1 font-normal`} value={consequence} onChange={(e) => setConsequence(e.target.value)}>{scale}</select></label>
        </div>
        <label className="block font-semibold">Controls in place<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={4000} value={controls} onChange={(e) => setControls(e.target.value)} /></label>
        <label className="block font-semibold">Next review<DatePicker className={`${box} mt-1 font-normal`} min={on} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
      </> : <label className="block font-semibold">{item.kind === "improvement" ? "Result (what changed)" : "Note (optional)"}<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={4000} value={result} onChange={(e) => setResult(e.target.value)} /></label>}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <button type="button" disabled={!ready || busy} onClick={() => void save()} className="w-full rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : mode === "review" ? "Save review" : "Close it"}</button>
    </div>
  </Drawer>;
}
