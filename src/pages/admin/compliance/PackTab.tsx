/**
 * COMPLIANCE-MODULE section 4 (owner 2026-12-23): Compliance › Self-assurance pack. Every pack built (kept, never overwritten), with
 * search, a state filter and a count. "Build the pack" (?open=pack:build) asks for the period, the parts, closed items and cover notes;
 * the server (Edge Function compliance-pack) makes the PDF from Skyline's records and the checks as Overview shows them, signs it with
 * SLIT's document key and stores it under its SHA-256 name. A pack opens in its drawer (?open=pack:<id>): what it holds, its files,
 * its history, Try again when it failed and, for the CEO, Approve (their signature from Signing on the sign-off page).
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { loadComplianceItems } from "@/lib/complianceLoad";
import { withArea } from "@/lib/complianceAreas";
import { PACK_ACTION, PACK_PARTS, PACK_STATE, approveReason, buildReason, defaultForm, filterPacks, packFileName, packScoreText, retryReason,
  type PackEvent, type PackForm, type PackRow, type PackState } from "@/lib/compliancePack";
import type { Access } from "./PoliciesTab";

const fmt = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
const melToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
const input = "min-h-[44px] rounded-lg border border-background-300 bg-white px-3 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
const COLS = "id,period_from,period_to,areas,include_closed,cover_notes,state,failure,attempts,started_at,built_by_name,built_at,score_ok,score_total,contents,file_path,sha256,bytes,approver_name,approved_on,approved_path,approved_sha256,approved_bytes,created_at";

function Chip({ state }: { state: PackState }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${PACK_STATE[state].chip}`}>{PACK_STATE[state].label}</span>;
}

/** The checks exactly as Compliance › Overview shows them, for the pack. */
async function currentChecks() {
  return (await loadComplianceItems()).map(withArea).map((i) => ({ id: i.id, qa: i.qa, rule: i.rule, source: i.source, state: i.state, detail: i.detail, owner: i.owner }));
}
/** Calls the pack function; a refusal comes back with its own words. */
async function packCall(body: Record<string, unknown>): Promise<{ id?: string; state?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("compliance-pack", { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const parsed = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) as { error?: string } | null : null;
    return { error: parsed?.error || "The pack could not be built. Try again." };
  }
  return data as { id?: string; state?: string; error?: string };
}
async function download(p: PackRow, approved: boolean) {
  const path = approved ? p.approved_path : p.file_path;
  if (!path) return "This file is not stored.";
  const { data, error } = await supabase.storage.from("compliance-packs").createSignedUrl(path, 300, { download: packFileName(p, approved) });
  if (error || !data?.signedUrl) return "The file could not be opened. Try again.";
  await supabase.rpc("compliance_pack_downloaded", { p_pack: p.id, p_which: approved ? "approved" : "ready" });
  const a = document.createElement("a"); a.href = data.signedUrl; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  return "";
}

export default function PackTab({ access, open, onOpen, onClose }: { access: Access; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [rows, setRows] = useState<PackRow[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from("compliance_packs").select(COLS).order("created_at", { ascending: false }).limit(500);
    if (e) { setError(e.message || "The packs could not be loaded."); return; }
    setRows((data ?? []) as PackRow[]); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const shown = useMemo(() => filterPacks(rows ?? [], search, state, fmt), [rows, search, state]);
  const building = (rows ?? []).some((p) => p.state === "building" && Date.now() - Date.parse(p.started_at) < 10 * 60 * 1000);
  const buildWhy = buildReason(defaultForm(melToday()), melToday(), { edit: access.edit, switchView: access.switchView, building });
  const openPack = open?.startsWith("pack:") && open !== "pack:build" ? (rows ?? []).find((p) => `pack:${p.id}` === open) : undefined;
  const dl = async (p: PackRow, approved: boolean) => setNote(await download(p, approved));

  return <div className="space-y-4" data-testid="pack-tab">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="max-w-2xl text-sm text-foreground-700">A signed PDF of the compliance check for a period, with the registers, validation plan and policies, ready for an audit. Every pack is kept; the CEO approves it with their signature.</p>
      <div className="flex flex-col items-end gap-1">
        <button type="button" className={primary} disabled={!!buildWhy} onClick={() => onOpen("pack:build")} data-testid="pack-build">Build the pack</button>
        {buildWhy ? <span className="max-w-xs text-right text-xs text-foreground-500" data-testid="pack-build-reason">{buildWhy}</span> : null}
      </div>
    </div>
    <div className="grid gap-2 sm:grid-cols-[1fr_200px]">
      <input className={input} placeholder="Search period, who built or approved, notes" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="pack-search" aria-label="Search packs" />
      <select className={input} value={state} onChange={(e) => setState(e.target.value)} data-testid="pack-state" aria-label="State">
        <option value="">Every state</option>{(Object.keys(PACK_STATE) as PackState[]).map((s) => <option key={s} value={s}>{PACK_STATE[s].label}</option>)}
      </select>
    </div>
    {note ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{note}</p> : null}
    {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700" data-testid="pack-error">{error} <button type="button" className="ml-2 font-semibold underline" onClick={() => void load()}>Try again</button></p>
      : !rows ? <LoadingState variant="panel" label="Loading the packs" /> : <>
        <p className="text-sm text-foreground-600" data-testid="pack-count">{shown.length} of {rows.length} {rows.length === 1 ? "pack" : "packs"}</p>
        {!shown.length ? <div className="rounded-xl border border-dashed border-background-300 bg-background-50 p-6 text-center text-sm text-foreground-600" data-testid="pack-empty">
          {rows.length ? "No pack matches. Clear the search or choose every state." : "No pack has been built yet. Build the first one for this year."}</div> : <>
          <ul className="space-y-2 md:hidden" data-testid="pack-cards">{shown.map((p) => <li key={p.id}>
            <button type="button" onClick={() => onOpen(`pack:${p.id}`)} className="w-full rounded-xl border border-background-200 bg-white p-4 text-left" data-testid={`pack-card-${p.id}`}>
              <span className="flex items-start justify-between gap-2"><span className="font-semibold text-foreground-950">{fmt(p.period_from)} to {fmt(p.period_to)}</span><Chip state={p.state} /></span>
              <span className="mt-1 block text-sm text-foreground-600">Built {fmtTime(p.created_at)} · {p.built_by_name ?? "Staff"} · Score {packScoreText(p)}</span>
            </button></li>)}</ul>
          <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block"><table className="w-full text-sm" data-testid="pack-table">
            <thead className="bg-background-50 text-left text-xs uppercase tracking-wide text-foreground-500"><tr><th className="px-4 py-3">Built</th><th className="px-4 py-3">Period</th><th className="px-4 py-3">By</th><th className="px-4 py-3">Score</th><th className="px-4 py-3">State</th><th className="px-4 py-3">Download</th><th className="px-4 py-3"><span className="sr-only">Open</span></th></tr></thead>
            <tbody className="divide-y divide-background-100">{shown.map((p) => <tr key={p.id} data-testid={`pack-row-${p.id}`} className="hover:bg-background-50">
              <td className="whitespace-nowrap px-4 py-3">{fmtTime(p.created_at)}</td>
              <td className="px-4 py-3">{fmt(p.period_from)} to {fmt(p.period_to)}</td>
              <td className="px-4 py-3">{p.built_by_name ?? "Staff"}{p.approver_name ? <span className="block text-xs text-foreground-500">Approved by {p.approver_name}</span> : null}</td>
              <td className="px-4 py-3">{packScoreText(p)}</td>
              <td className="px-4 py-3"><Chip state={p.state} />{p.state === "failed" && p.failure ? <span className="block text-xs text-red-700">{p.failure}</span> : null}</td>
              <td className="px-4 py-3">{p.approved_path ? <button type="button" className="font-semibold text-primary-700 underline" onClick={() => void dl(p, true)} data-testid={`pack-download-approved-${p.id}`}>Approved PDF</button>
                : p.file_path ? <button type="button" className="font-semibold text-primary-700 underline" onClick={() => void dl(p, false)} data-testid={`pack-download-${p.id}`}>PDF</button>
                : <span className="text-xs text-foreground-500" title={p.state === "failed" ? "The pack failed: open it and try again." : "The pack is still being built."}>{p.state === "failed" ? "No file" : "Not yet"}</span>}</td>
              <td className="px-4 py-3 text-right"><button type="button" className={secondary} onClick={() => onOpen(`pack:${p.id}`)} data-testid={`pack-open-${p.id}`}>Open</button></td>
            </tr>)}</tbody></table></div>
        </>}
      </>}
    {open === "pack:build" ? <BuildDrawer access={access} building={building} onClose={onClose} onBuilt={async (id) => { await load(); onOpen(`pack:${id}`); }} /> : null}
    {open?.startsWith("pack:") && open !== "pack:build" ? (openPack ? <PackDrawer pack={openPack} access={access} onClose={onClose} onChanged={load} onDownload={dl} />
      : rows ? <Drawer title="Self-assurance pack" onClose={onClose} width="narrow" testId="pack-drawer"><p className="text-sm text-foreground-700">This pack is not in the list.</p></Drawer> : null) : null}
  </div>;
}

function BuildDrawer({ access, building, onClose, onBuilt }: { access: Access; building: boolean; onClose: () => void; onBuilt: (id: string) => unknown }) {
  const today = melToday();
  const [f, setF] = useState<PackForm>(() => defaultForm(today));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const initial = useMemo(() => JSON.stringify(defaultForm(today)), [today]);
  const dirty = JSON.stringify(f) !== initial;
  const why = buildReason(f, today, { edit: access.edit, switchView: access.switchView, building });
  const tryClose = () => { if (busy) return; if (dirty && !asking) setAsking(true); else onClose(); };
  const toggle = (id: string) => setF({ ...f, areas: f.areas.includes(id) ? f.areas.filter((a) => a !== id) : [...f.areas, id] });
  const build = async () => {
    setError(""); setBusy("Reading the compliance check…");
    try {
      const checks = await currentChecks();
      setBusy("Building and signing the PDF… this can take up to a minute.");
      const r = await packCall({ action: "build", from: f.from, to: f.to, areas: f.areas, includeClosed: f.includeClosed, notes: f.notes, checks });
      if (r.id) { await onBuilt(r.id); return; }
      setError(r.error || "The pack could not be built. Try again.");
    } catch { setError("The pack could not be built. Try again."); }
    finally { setBusy(""); }
  };
  return <Drawer title="Build the pack" onClose={tryClose} width="narrow" testId="pack-build-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {asking ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="pack-discard">
        <p className="font-semibold text-amber-900">Discard changes?</p><p className="text-amber-900">This pack is not built yet.</p>
        <div className="mt-2 flex gap-2"><button type="button" className={secondary} onClick={() => setAsking(false)}>Keep editing</button><button type="button" className={`${btn} bg-amber-600 text-white`} onClick={onClose} data-testid="pack-discard-yes">Discard</button></div>
      </div> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="pack-build-error">{error}</p> : null}
      {busy ? <p role="status" className="rounded-lg bg-sky-50 p-3 text-sky-900" data-testid="pack-building">{busy}</p> : null}
      <fieldset disabled={!!busy || !access.edit || access.switchView} className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <label className="block font-medium text-foreground-800">First day<input type="date" className={`${input} mt-1 w-full`} value={f.from} max={today} onChange={(e) => setF({ ...f, from: e.target.value })} data-testid="pack-from" /></label>
          <label className="block font-medium text-foreground-800">Last day<input type="date" className={`${input} mt-1 w-full`} value={f.to} max={today} onChange={(e) => setF({ ...f, to: e.target.value })} data-testid="pack-to" /></label>
        </div>
        <div>
          <p className="mb-1 font-medium text-foreground-800">Include</p>
          <ul className="divide-y divide-background-100 rounded-lg border border-background-200">{PACK_PARTS.map((p) => <li key={p.id}>
            <label className="flex min-h-[44px] items-center gap-3 px-3 py-2"><input type="checkbox" checked={f.areas.includes(p.id)} onChange={() => toggle(p.id)} data-testid={`pack-part-${p.id}`} />
              <span><span className="font-semibold">{p.name}</span><span className="block text-xs text-foreground-500">{p.what}</span></span></label></li>)}</ul>
        </div>
        <fieldset>
          <legend className="mb-1 font-medium text-foreground-800">Closed items</legend>
          <div className="flex gap-4">
            <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="closed" checked={!f.includeClosed} onChange={() => setF({ ...f, includeClosed: false })} data-testid="pack-closed-no" />Leave out</label>
            <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="closed" checked={f.includeClosed} onChange={() => setF({ ...f, includeClosed: true })} data-testid="pack-closed-yes" />Include those closed in the period</label>
          </div>
        </fieldset>
        <label className="block font-medium text-foreground-800">Notes for the cover (optional)
          <textarea className={`${input} mt-1 w-full py-2`} rows={3} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="pack-notes" /></label>
        <p className="text-xs text-foreground-500">{brandText("The pack uses the checks as Compliance › Overview shows them now, and Skyline's records. It never holds student names, dates of birth, passports, visas, USIs or bank details: anything about students is a count.")}</p>
      </fieldset>
    </div>
    <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-background-200 bg-white px-6 py-3">
      <button type="button" className={primary} disabled={!!why || !!busy} onClick={() => void build()} data-testid="pack-build-go">{busy ? "Building…" : "Build"}</button>
      <button type="button" className={secondary} disabled={!!busy} onClick={tryClose}>Cancel</button>
      {why ? <span className="text-xs text-foreground-500" data-testid="pack-build-go-reason">{why}</span> : null}
    </div>
  </Drawer>;
}

function PackDrawer({ pack: p, access, onClose, onChanged, onDownload }: { pack: PackRow; access: Access; onClose: () => void; onChanged: () => unknown; onDownload: (p: PackRow, approved: boolean) => unknown }) {
  const [events, setEvents] = useState<PackEvent[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const loadEvents = useCallback(async () => {
    const { data } = await supabase.from("compliance_pack_events").select("id,pack_id,action,note,by_name,at").eq("pack_id", p.id).order("at", { ascending: false });
    setEvents((data ?? []) as PackEvent[]);
  }, [p.id]);
  useEffect(() => { void loadEvents(); }, [loadEvents, p.state]);
  useDataChanged(loadEvents);
  const approveWhy = approveReason(p, { ceo: access.ceo, switchView: access.switchView });
  const retryWhy = retryReason(p, { edit: access.edit, switchView: access.switchView });
  const act = async (label: string, run: () => Promise<{ error?: string; state?: string }>, ok: string) => {
    setBusy(label); setError(""); setDone("");
    try {
      const r = await run();
      if (r.error && r.state !== "failed") setError(r.error); else if (r.state === "failed") setError(r.error || "The pack failed again.");
      else setDone(ok);
      await onChanged(); await loadEvents();
    } catch { setError("This could not be done. Try again."); }
    finally { setBusy(""); }
  };
  const retry = () => act("Building again…", async () => packCall({ action: "retry", packId: p.id, checks: await currentChecks() }), "Built and signed.");
  const approve = () => act("Signing…", () => packCall({ action: "approve", packId: p.id }), "Approved. The signed copy is kept with the pack.");
  const facts: [string, React.ReactNode][] = [
    ["Period", `${fmt(p.period_from)} to ${fmt(p.period_to)}`], ["Built", `${fmtTime(p.created_at)} by ${p.built_by_name ?? "Staff"}`], ["Score", packScoreText(p)],
    ["Includes", PACK_PARTS.filter((x) => p.areas.includes(x.id)).map((x) => x.name).join(", ")], ["Closed items", p.include_closed ? "Included" : "Left out"],
    ["Approval", p.approved_on ? `Approved by ${p.approver_name ?? "the CEO"} on ${fmt(p.approved_on)}` : "Awaiting CEO approval"],
  ];
  return <Drawer title={<span className="flex flex-wrap items-center gap-2">Self-assurance pack <Chip state={p.state} /></span>} onClose={() => { if (!busy) onClose(); }} width="wide" testId="pack-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="pack-action-error">{error}</p> : null}
      {done ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800" data-testid="pack-done">{done}</p> : null}
      {busy ? <p role="status" className="rounded-lg bg-sky-50 p-3 text-sky-900">{busy}</p> : null}
      {p.state === "failed" ? <div className="rounded-lg border border-red-200 bg-red-50 p-3" data-testid="pack-failed"><p className="font-semibold text-red-800">This pack failed</p><p className="text-red-800">{p.failure ?? "The PDF could not be made."}</p></div> : null}
      {p.state === "building" ? <p className="rounded-lg bg-sky-50 p-3 text-sky-900">This pack is being built. It appears here as soon as it is ready.</p> : null}
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[140px_1fr]">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="font-medium text-foreground-500">{k}</dt><dd className="text-foreground-900">{v}</dd></div>)}</dl>
      {p.cover_notes ? <div><h3 className="mb-1 font-semibold text-foreground-950">Notes for the cover</h3><p className="whitespace-pre-wrap text-foreground-800">{p.cover_notes}</p></div> : null}
      <div>
        <h3 className="mb-2 font-semibold text-foreground-950">What it holds</h3>
        {p.contents?.length ? <ol className="divide-y divide-background-100 rounded-lg border border-background-200" data-testid="pack-contents">{p.contents.map((c) => <li key={c.title} className="flex justify-between px-3 py-2"><span>{c.title}</span><span className="text-foreground-500">page {c.page}</span></li>)}</ol>
          : <p className="text-foreground-600">The contents appear once the pack is built.</p>}
      </div>
      <div>
        <h3 className="mb-2 font-semibold text-foreground-950">Files</h3>
        <ul className="space-y-2">
          <li className="rounded-lg border border-background-200 p-3"><span className="font-semibold">Built copy</span>
            {p.file_path ? <><span className="block break-all text-xs text-foreground-500">SHA-256 {p.sha256} · {Math.round((p.bytes ?? 0) / 1024)} {brandText("KB · signed by Skyline")}</span>
              <button type="button" className={`${secondary} mt-2`} onClick={() => void Promise.resolve(onDownload(p, false)).then(loadEvents)} data-testid="pack-download">Download</button></>
              : <span className="block text-xs text-foreground-500">Not stored yet.</span>}</li>
          <li className="rounded-lg border border-background-200 p-3"><span className="font-semibold">Approved copy (CEO signed)</span>
            {p.approved_path ? <><span className="block break-all text-xs text-foreground-500">SHA-256 {p.approved_sha256} · {Math.round((p.approved_bytes ?? 0) / 1024)} KB</span>
              <button type="button" className={`${secondary} mt-2`} onClick={() => void Promise.resolve(onDownload(p, true)).then(loadEvents)} data-testid="pack-download-approved">Download</button></>
              : <span className="block text-xs text-foreground-500">Made when the CEO approves the pack. The built copy is kept as it is.</span>}</li>
        </ul>
      </div>
      <div>
        <h3 className="mb-2 font-semibold text-foreground-950">History</h3>
        {!events ? <LoadingState variant="inline" label="Loading the history" /> : <ol className="space-y-1" data-testid="pack-history">{events.map((e) => <li key={e.id} className="text-foreground-800">
          <span className="font-medium">{PACK_ACTION[e.action] ?? e.action}</span> · {fmtTime(e.at)} · {e.by_name ?? brandText("Skyline")}{e.note && e.action !== "built" && e.action !== "approved" ? <span className="block text-xs text-foreground-500">{e.note}</span> : null}</li>)}</ol>}
      </div>
    </div>
    <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-background-200 bg-white px-6 py-3">
      {p.state === "failed" || p.state === "building" ? <>
        <button type="button" className={primary} disabled={!!retryWhy || !!busy} onClick={() => void retry()} data-testid="pack-retry">Try again</button>
        {retryWhy ? <span className="text-xs text-foreground-500" data-testid="pack-retry-reason">{retryWhy}</span> : null}
      </> : p.state === "approved" ? <span className="text-sm text-emerald-800" data-testid="pack-approved-note">Approved by {p.approver_name ?? "the CEO"} on {p.approved_on ? fmt(p.approved_on) : "-"}. Both copies are kept.</span> : <>
        <button type="button" className={primary} disabled={!!approveWhy || !!busy} onClick={() => void approve()} data-testid="pack-approve">Approve and sign</button>
        {approveWhy ? <span className="text-xs text-foreground-500" data-testid="pack-approve-reason">{approveWhy}</span> : <span className="text-xs text-foreground-500">Your signature saved in Signing goes on the sign-off page.</span>}
      </>}
      <button type="button" className={secondary} disabled={!!busy} onClick={onClose}>Close</button>
    </div>
  </Drawer>;
}
