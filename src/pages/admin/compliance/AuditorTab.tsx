/**
 * COMPLIANCE-MODULE section 7 (owner 2026-12-23): Compliance › Auditor access (?tab=auditor). Every auditor link (search, state filter,
 * count, empty / loading / error + Try again). "Give an auditor access" (?open=auditor:new) asks who, until when (at most the registered
 * number of days), what they see and which students' files; creating it emails the link to the auditor and shows it once to copy. A link
 * opens in its drawer (?open=auditor:<id>) with everything the auditor opened, and "Stop now". Only an Admin or RTO Manager gives or stops
 * access, the CEO reads, Switch view is read-only.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import LoadingState from "@/components/ui/LoadingState";
import { ruleNumber } from "@/lib/businessRules";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import {
  AUDIT_PARTS, EVENT_WORDS, auditorEditReason, LINK_FILTERS, LINK_STATE, PRIVACY_NOTE, addDaysIso, auditorWhy, matchesLinkFilter, parseAuditorOpen, partLabel,
  type AuditPart, type AuditorForm, type LinkState,
} from "@/lib/complianceAuditor";
import { Discard, Facts, Field, StudentPick } from "./RegistersTab";
import type { Access } from "./PoliciesTab";

type Link = { id: string; name: string; email: string; organisation: string; endsOn: string; parts: AuditPart[]; packId: string | null; students: { id: string; name: string; number: string | null }[];
  studentDownloads: boolean; note: string | null; state: LinkState; stoppedAt: string | null; stoppedBy: string | null; createdBy: string | null; createdAt: string; opens: number; lastOpened: string | null };
type Ev = { id: string; at: string; action: string; what: string | null; by_name: string | null };
type Pack = { id: string; period_from: string; period_to: string; state: string };

const fmt = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—";
const fmtTime = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
const melToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm";
const area = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
// rule-policy: technical compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): the link is shown once, right after it is made (Skyline keeps only its fingerprint); no configurable value.
const madeLinks = new Map<string, string>();
const whyOf = (a: Access) => auditorEditReason(a);

export default function AuditorTab({ access, open, onOpen, onClose }: { access: Access; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [, setParams] = useSearchParams();
  const today = melToday();
  const [links, setLinks] = useState<Link[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("compliance_auditor_list");
    if (e) { setError(e.message || "Auditor access could not be loaded."); return; }
    setLinks((data ?? []) as Link[]); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const openSaved = (value: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", value); return n; }, { replace: true, state: { complianceDrawer: true } });
  const shown = useMemo(() => (links ?? []).filter((l) => matchesLinkFilter(l.state, filter) && (!search.trim() || [l.name, l.email, l.organisation].some((x) => x.toLowerCase().includes(search.trim().toLowerCase())))), [links, filter, search]);
  const p = parseAuditorOpen(open);
  const why = whyOf(access);

  return <div className="space-y-4" data-testid="auditor-tab">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="font-heading text-lg font-bold text-foreground-950">Auditor access</h2>
        <p className="text-sm text-foreground-600">A private, read-only link for an outside auditor. Each page and file they open is recorded here. {PRIVACY_NOTE}</p>
      </div>
      <button type="button" className={primary} disabled={Boolean(why)} title={why || undefined} onClick={() => onOpen("auditor:new")} data-testid="auditor-add">Give an auditor access</button>
    </div>
    {why ? <p className="text-xs text-foreground-500" data-testid="auditor-why">{why}</p> : null}
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="auditor-error">{error}
      <button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}
    <div className="flex flex-wrap gap-2">
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email or organisation" aria-label="Search" className={`${input.replace("w-full", "w-full sm:w-72")}`} data-testid="auditor-search" />
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="State" className={`${input.replace("w-full", "w-auto")}`} data-testid="auditor-state">{LINK_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <span className="self-center text-sm text-foreground-600" data-testid="auditor-count">{shown.length} of {links?.length ?? 0}</span>
    </div>
    {!links && !error ? <LoadingState variant="panel" label="Loading auditor access" />
      : links && !links.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="auditor-empty">No auditor has been given access yet.{why ? "" : " Use Give an auditor access to make the first link."}</p>
      : links && !shown.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="auditor-empty">Nothing matches the search and state.</p>
      : links ? <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">{shown.map((l) => <li key={l.id}>
        <button type="button" onClick={() => onOpen(`auditor:${l.id}`)} className="flex w-full flex-wrap items-start gap-3 px-4 py-3 text-left hover:bg-background-50" data-testid="auditor-row">
          <span className={`mt-0.5 w-20 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${LINK_STATE[l.state].chip}`}>{LINK_STATE[l.state].label}</span>
          <span className="min-w-0 flex-1 basis-48 text-sm"><span className="block font-semibold text-foreground-950">{l.name} · {l.organisation}</span><span className="block truncate text-foreground-600">{l.parts.map(partLabel).join(", ")}</span></span>
          <span className="w-full text-xs text-foreground-600 sm:w-auto sm:text-right">{l.state === "stopped" ? `Stopped ${fmtTime(l.stoppedAt ?? l.createdAt)}` : `Ends ${fmt(l.endsOn)}`}<span className="block">{l.opens} opened{l.lastOpened ? ` · last ${fmtTime(l.lastOpened)}` : ""}</span></span>
        </button></li>)}</ul> : null}

    {p?.mode === "new" ? <NewDrawer access={access} today={today} onClose={onClose} onSaved={(id) => openSaved(`auditor:${id}`)} /> : null}
    {p?.mode === "record" && links ? (links.find((l) => l.id === p.id) ? <LinkDrawer key={p.id} l={links.find((x) => x.id === p.id)!} access={access} onClose={onClose} />
      : <Drawer title="Not found" onClose={onClose} width="narrow" testId="auditor-missing"><p className="text-sm text-foreground-700">This auditor link is not on the list, or it is not shown to you.</p></Drawer>) : null}
    {p?.mode === "record" && !links && !error ? <Drawer title="Loading" onClose={onClose} width="narrow" testId="auditor-loading"><LoadingState variant="panel" label="Loading" /></Drawer> : null}
  </div>;
}

function NewDrawer({ access, today, onClose, onSaved }: { access: Access; today: string; onClose: () => void; onSaved: (id: string) => void }) {
  const maxDays = ruleNumber("compliance.auditor_max_days", 60);
  const [initial] = useState<AuditorForm>(() => ({ name: "", email: "", organisation: "", endsOn: addDaysIso(today, Math.min(30, maxDays)), parts: ["pack", "policies", "registers", "validation"], packId: "", students: [], studentDownloads: false, note: "" }));
  const [f, setF] = useState<AuditorForm>(initial);
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    void supabase.from("compliance_packs").select("id,period_from,period_to,state").in("state", ["ready", "approved"]).order("created_at", { ascending: false }).limit(50)
      .then(({ data }) => { const list = (data ?? []) as Pack[]; setPacks(list); setF((x) => (x.packId || !list[0] ? x : { ...x, packId: list[0].id })); });
  }, []);
  const dirty = JSON.stringify({ ...f, packId: "" }) !== JSON.stringify({ ...initial, packId: "" });
  const tryClose = () => { if (busy) return; if (dirty && !asking) setAsking(true); else onClose(); };
  const why = whyOf(access) || auditorWhy(f, today, maxDays);
  const togglePart = (k: AuditPart) => setF({ ...f, parts: f.parts.includes(k) ? f.parts.filter((x) => x !== k) : [...f.parts, k] });
  const save = async () => {
    setBusy(true); setErr("");
    const { data, error } = await supabase.rpc("compliance_auditor_create", { p: { name: f.name.trim(), email: f.email.trim(), organisation: f.organisation.trim(), endsOn: f.endsOn, parts: f.parts,
      packId: f.parts.includes("pack") ? f.packId : null, students: f.parts.includes("students") ? f.students.map((s) => s.id) : [], studentDownloads: f.studentDownloads, note: f.note.trim() } });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    const r = data as { id: string; link: string };
    madeLinks.set(r.id, r.link);
    announceDataChanged();
    onSaved(r.id);
  };
  return <Drawer title="Give an auditor access" onClose={tryClose} width="narrow" testId="auditor-new-drawer">
    <div className="space-y-4 pb-24 text-sm">
      {asking ? <Discard onKeep={() => setAsking(false)} onDiscard={onClose} /> : null}
      {err ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="auditor-form-error">{err}</p> : null}
      <Field label="Auditor's name"><input className={input} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="auditor-name" /></Field>
      <Field label="Email" hint="The link and the sign-in codes go to this address."><input className={input} type="email" maxLength={254} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-testid="auditor-email" /></Field>
      <Field label="Organisation"><input className={input} maxLength={160} value={f.organisation} onChange={(e) => setF({ ...f, organisation: e.target.value })} data-testid="auditor-org" /></Field>
      <Field label="Access ends on" hint={brandText(`At most ${maxDays} days from today (a SLIT setting).`)}><DatePicker className={input} min={today} max={addDaysIso(today, maxDays)} value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} required /></Field>
      <fieldset className="space-y-2"><legend className="font-semibold text-foreground-900">What they see</legend>
        {AUDIT_PARTS.map(([k, label, hint]) => <label key={k} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.parts.includes(k)} onChange={() => togglePart(k)} data-testid={`auditor-part-${k}`} />
          <span><b>{label}</b><span className="block text-xs text-foreground-500">{hint}</span></span></label>)}
      </fieldset>
      {f.parts.includes("pack") ? <Field label="Pack">{packs && !packs.length ? <p className="text-xs text-foreground-600" data-testid="auditor-no-pack">No pack is ready yet. Build one under Self-assurance pack, or untick the pack.</p>
        : <select className={input} value={f.packId} onChange={(e) => setF({ ...f, packId: e.target.value })} data-testid="auditor-pack">{(packs ?? []).map((k) => <option key={k.id} value={k.id}>{fmt(k.period_from)} to {fmt(k.period_to)} · {k.state === "approved" ? "approved" : "ready"}</option>)}</select>}</Field> : null}
      {f.parts.includes("students") ? <section className="space-y-2 rounded-xl border border-background-200 bg-background-50 p-3">
        <StudentPick key={f.students.length} value={null} label="Add a student" onChange={(s) => { if (s && !f.students.some((x) => x.id === s.id)) setF({ ...f, students: [...f.students, s] }); }} />
        {f.students.length ? <ul className="space-y-1" data-testid="auditor-students">{f.students.map((s) => <li key={s.id} className="flex items-center justify-between rounded-lg bg-white px-3 py-2">{s.name}
          <button type="button" className="text-xs font-semibold text-red-700" onClick={() => setF({ ...f, students: f.students.filter((x) => x.id !== s.id) })}>Remove</button></li>)}</ul> : <p className="text-xs text-foreground-500">No student picked yet.</p>}
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.studentDownloads} onChange={(e) => setF({ ...f, studentDownloads: e.target.checked })} data-testid="auditor-downloads" />
          <span>Allow downloading these students' files<span className="block text-xs text-foreground-500">Otherwise the auditor can only view them in the browser.</span></span></label>
      </section> : null}
      <Field label="Note (optional)" hint="For staff; not shown to the auditor."><textarea className={area} rows={2} maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <p className="rounded-lg bg-sky-50 p-3 text-xs text-sky-900">{PRIVACY_NOTE} Creating the access emails the link to the auditor once; on first open they confirm a code sent to the same email.</p>
      {why ? <p className="text-xs text-foreground-500" data-testid="auditor-save-why">{why}</p> : null}
      <button type="button" className={primary} disabled={Boolean(why) || busy} title={why || undefined} onClick={() => void save()} data-testid="auditor-save">{busy ? "Creating…" : "Create and email the link"}</button>
    </div>
  </Drawer>;
}

function LinkDrawer({ l, access, onClose }: { l: Link; access: Access; onClose: () => void }) {
  const why = whyOf(access) || (l.state !== "active" ? "This access has already ended." : "");
  const [ev, setEv] = useState<Ev[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const made = madeLinks.get(l.id);
  const loadEv = useCallback(async () => {
    const { data } = await supabase.from("compliance_auditor_events").select("id,at,action,what,by_name").eq("link_id", l.id).order("at", { ascending: false }).limit(500);
    setEv((data ?? []) as Ev[]);
  }, [l.id]);
  useEffect(() => { void loadEv(); }, [loadEv]);
  useDataChanged(loadEv);
  const stop = async () => {
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("compliance_auditor_stop", { p_id: l.id });
    setBusy(false); setAsking(false);
    if (error) setErr(error.message); else { madeLinks.delete(l.id); announceDataChanged(); }
  };
  return <Drawer title={<span className="flex flex-wrap items-center gap-2">{l.name} <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${LINK_STATE[l.state].chip}`}>{LINK_STATE[l.state].label}</span></span>} onClose={onClose} width="narrow" testId="auditor-record-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {err ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{err}</p> : null}
      {made && l.state === "active" ? <section className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3" data-testid="auditor-made-link">
        <p className="font-semibold text-emerald-900">The link was emailed to {l.email}. Copy it now if you need it: it is shown only once.</p>
        <input readOnly className={`${input} font-mono text-xs`} value={made} onFocus={(e) => e.currentTarget.select()} data-testid="auditor-link-value" />
        <button type="button" className={secondary} onClick={() => { void navigator.clipboard?.writeText(made).then(() => setCopied(true), () => setCopied(false)); }} data-testid="auditor-copy">{copied ? "Copied" : "Copy link"}</button>
      </section> : null}
      <Facts rows={[["Email", l.email], ["Organisation", l.organisation], ["Ends on", fmt(l.endsOn)], ["Sees", l.parts.map(partLabel).join(", ")],
        ["Students", l.students.length ? l.students.map((s) => `${s.name}${s.number ? ` (${s.number})` : ""}`).join("\n") : "—"],
        ["Student file downloads", l.parts.includes("students") ? (l.studentDownloads ? "Allowed" : "View only") : "—"], ["Note", l.note ?? "—"],
        ["Created", `${fmtTime(l.createdAt)}${l.createdBy ? ` by ${l.createdBy}` : ""}`], ["Stopped", l.stoppedAt ? `${fmtTime(l.stoppedAt)}${l.stoppedBy ? ` by ${l.stoppedBy}` : ""}` : "—"]]} />
      {asking ? <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3" data-testid="auditor-stop-confirm">
        <p className="font-semibold text-red-900">Stop this access now?</p><p className="text-red-900">The link stops working at once and cannot be turned back on. Make a new link if needed.</p>
        <div className="mt-2 flex gap-2"><button type="button" className={secondary} onClick={() => setAsking(false)}>Keep it</button>
          <button type="button" className={`${btn} bg-red-600 text-white`} disabled={busy} onClick={() => void stop()} data-testid="auditor-stop-yes">{busy ? "Stopping…" : "Stop now"}</button></div>
      </div> : <div className="space-y-1">
        <button type="button" className={`${btn} border border-red-300 bg-white text-red-700 disabled:border-background-300 disabled:text-foreground-400`} disabled={Boolean(why)} title={why || undefined} onClick={() => setAsking(true)} data-testid="auditor-stop">Stop now</button>
        {why ? <p className="text-xs text-foreground-500" data-testid="auditor-stop-why">{why}</p> : null}
      </div>}
      <section className="space-y-2" data-testid="auditor-log"><h3 className="font-semibold text-foreground-950">What happened</h3>
        {!ev ? <p className="text-foreground-500">Loading…</p> : !ev.length ? <p className="text-foreground-500">Nothing yet.</p>
          : <ol className="space-y-1">{ev.map((e) => <li key={e.id} className="rounded-lg bg-white px-3 py-2"><b>{EVENT_WORDS[e.action] ?? e.action}</b>{e.what && e.action !== "created" ? `: ${e.what}` : ""}
            <span className="block text-xs text-foreground-500">{e.by_name ?? "—"} · {fmtTime(e.at)}</span></li>)}</ol>}
      </section>
    </div>
  </Drawer>;
}
