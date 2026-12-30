/**
 * COMPLIANCE-MODULE section 2 (owner 2026-12-23): Compliance › Policies. The list (search, state / owner / area filters, count) and the
 * drawers in the address: ?open=policy:new (Add policy) and ?open=policy:<id> (details, the current file shown inline, versions, history and
 * the next step for its state). Admins and RTO Managers keep the register; Admins and the CEO approve (with a signature) or return it.
 */
import { rtoZone } from "@/lib/brandText";
import PolicyStudioLink from "./PolicyStudioLink";
import { loadPolicyStudio, type PolicyStudioState } from "@/lib/policyStudio";
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfPages from "@/components/signing/PdfPages";
import SignatureInput from "@/components/signing/SignatureInput";
import RuleGate from "@/components/compliance/RuleGate";
import { ruleLets, useRuleCheck } from "@/lib/complianceRules";
import { useDataChanged } from "@/lib/liveData";
import {
  POLICY_AREAS, POLICY_STATE, STANDARDS, approvePolicy, loadPolicies, mySavedSignature, policyFileBlob, policyFileProblem, retirePolicy, returnPolicy,
  publishPolicyFile, savePolicy, sendForApproval, setDraft, staffOptions, startReview, unpublishedPolicies, uploadPolicyFile, type PolicyEvent, type PolicyRow, type PolicyState, type StaffOption,
} from "@/lib/compliancePolicies";

export interface Access { read: boolean; edit: boolean; approve: boolean; ceo: boolean; switchView: boolean; admin?: boolean; dueSoonDays?: number }
const fmt = (d: string | null) => d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "—";
const fmtTime = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });
const areaName = (id: string | null) => POLICY_AREAS.find(([k]) => k === id)?.[1] ?? "Not set";
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): words for each step in a policy's history; no configurable value.
const ACTION: Record<string, string> = { created: "Added", details: "Details changed", file: "File added", sent: "Sent for approval", returned: "Returned", approved: "Approved", superseded: "Superseded", review_started: "Review started", retired: "Retired", seeded: "Added from the website list", studio_linked: "Wording linked", studio_unlinked: "Wording unlinked", studio_authority: "Approved wording decided" };
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;

export function PolicyChip({ state }: { state: PolicyState }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${POLICY_STATE[state].chip}`}>{POLICY_STATE[state].label}</span>;
}

export default function PoliciesTab({ access, open, onOpen, onClose }: { access: Access; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [rows, setRows] = useState<PolicyRow[] | null>(null);
  const [events, setEvents] = useState<PolicyEvent[]>([]);
  const [unpublished, setUnpublished] = useState<string[]>([]);
  const [studio, setStudio] = useState<PolicyStudioState | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState("all");
  const [owner, setOwner] = useState("all");
  const [area, setArea] = useState("all");
  const load = useCallback(async () => {
    try { const [r, u] = await Promise.all([loadPolicies(access.dueSoonDays), unpublishedPolicies()]); setRows(r.rows); setEvents(r.events); setUnpublished(u); setError(""); void loadPolicyStudio().then(setStudio, () => setStudio(null)); }
    catch (e) { setError(e instanceof Error ? e.message : "The policies could not be loaded."); }
  }, [access.dueSoonDays]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const owners = useMemo(() => [...new Set((rows ?? []).map((r) => r.owner_name).filter(Boolean) as string[])].sort(), [rows]);
  const shown = (rows ?? []).filter((r) => (state === "all" ? r.state !== "retired" : r.state === state) && (owner === "all" || (owner === "none" ? !r.owner_name : r.owner_name === owner))
    && (area === "all" || (area === "none" ? !r.area : r.area === area)) && (!search.trim() || r.title.toLowerCase().includes(search.trim().toLowerCase())));
  const canEdit = access.edit && !access.switchView;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): why Add policy is greyed for this person; no configurable value.
  const editReason = access.switchView ? "Switch view is read-only." : access.ceo ? "The CEO reads and approves policies; an Admin or RTO Manager adds them." : "Only an Admin or RTO Manager adds policies.";
  const [kind, id] = (open ?? "").split(":");
  const selected = kind === "policy" && id && id !== "new" ? rows?.find((r) => r.id === id) ?? null : null;

  return (
    <section className="space-y-4" data-testid="policies-tab">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-semibold text-foreground-950">Policies</h2><p className="text-sm text-foreground-600">Each policy with its approved version, owner and next review. The website always shows the current version.</p></div>
        <div className="text-right">
          <button type="button" className={primary} disabled={!canEdit} onClick={() => onOpen("policy:new")} data-testid="policy-add">Add policy</button>
          {!canEdit ? <p className="mt-1 max-w-[16rem] text-xs text-foreground-500" data-testid="policy-add-reason">{editReason}</p> : null}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm font-medium text-foreground-700 lg:col-span-1">Search<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Policy title" className={input} data-testid="policy-search" /></label>
        <label className="flex flex-col gap-1 text-sm font-medium text-foreground-700">State
          <select value={state} onChange={(e) => setState(e.target.value)} className={input} data-testid="policy-filter-state">
            <option value="all">All in use</option>{(Object.keys(POLICY_STATE) as PolicyState[]).map((s) => <option key={s} value={s}>{POLICY_STATE[s].label}</option>)}
          </select></label>
        <label className="flex flex-col gap-1 text-sm font-medium text-foreground-700">Owner
          <select value={owner} onChange={(e) => setOwner(e.target.value)} className={input}><option value="all">Anyone</option><option value="none">No owner yet</option>{owners.map((o) => <option key={o}>{o}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-sm font-medium text-foreground-700">Area
          <select value={area} onChange={(e) => setArea(e.target.value)} className={input}><option value="all">All areas</option><option value="none">Not set</option>{POLICY_AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}<button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}
      {!rows ? <LoadingState variant="panel" label="Loading policies" /> : <>
        <p className="text-sm text-foreground-600" data-testid="policy-count">{shown.length} of {rows.length} {rows.length === 1 ? "policy" : "policies"}</p>
        {!shown.length ? <p className="rounded-lg bg-background-100 p-4 text-sm text-foreground-700" data-testid="policy-empty">{rows.length ? "No policy matches these filters." : "No policies yet. Add the first one."}</p> : <>
          <ul className="space-y-2 md:hidden">
            {shown.map((r) => <li key={r.id}><button type="button" onClick={() => onOpen(`policy:${r.id}`)} className="w-full rounded-xl border border-background-200 bg-white p-3 text-left" data-testid={`policy-card-${r.slug}`}>
              <span className="flex items-start justify-between gap-2"><span className="text-sm font-medium text-foreground-950">{r.title}</span><PolicyChip state={r.state} /></span>
              <span className="mt-1 block text-xs text-foreground-600">{r.current ? `Version ${r.current.version_no}` : "Not approved yet"} · {r.owner_name ?? "No owner yet"} · Next review {fmt(r.nextReview)}</span>
            </button></li>)}
          </ul>
          <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block">
            <table className="w-full text-left text-sm" data-testid="policy-table">
              <thead className="bg-background-50 text-xs uppercase tracking-wide text-foreground-600"><tr>
                {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
                {["Policy", "Version", "Wording in Studio", "Owner", "Approved", "Next review", "On website", "State"].map((h) => <th key={h} scope="col" className="px-4 py-3">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-background-100">
                {shown.map((r) => <tr key={r.id} className="cursor-pointer hover:bg-background-50" onClick={() => onOpen(`policy:${r.id}`)} data-testid={`policy-row-${r.slug}`}>
                  <th scope="row" className="px-4 py-3 font-medium text-foreground-950">{r.title}<span className="block text-xs font-normal text-foreground-600">{areaName(r.area)}</span></th>
                  <td className="px-4 py-3">{r.current ? r.current.version_no : "—"}{r.open && r.current ? <span className="block text-xs text-foreground-500">v{r.open.version_no} {r.open.state === "awaiting" ? "awaiting" : "draft"}</span> : null}</td>
                  {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); display only, the server decides. */}
                  <td className="px-4 py-3" data-testid="policy-row-studio">{studio?.by_policy[r.id] ? <>{studio.by_policy[r.id].name}{studio.by_policy[r.id].number ? <span className="ml-1 font-mono text-xs">{studio.by_policy[r.id].number}</span> : null}
                    {studio.by_policy[r.id].conflict ? <span className="block text-xs font-medium text-amber-800">Two approved wordings: choose</span> : null}</> : <span className="text-foreground-500">Not linked</span>}</td>
                  <td className="px-4 py-3">{r.owner_name ?? <span className="text-foreground-500">Not set</span>}</td>
                  <td className="px-4 py-3">{fmt(r.current?.approved_on ?? null)}</td>
                  <td className="px-4 py-3">{fmt(r.nextReview)}</td>
                  <td className="px-4 py-3">{r.website_url ? "Yes" : "No"}</td>
                  <td className="px-4 py-3"><PolicyChip state={r.state} /></td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </>}
      </>}
      {kind === "policy" && id === "new" ? <PolicyForm access={access} onClose={onClose} onSaved={(newId) => { void load(); onOpen(`policy:${newId}`); }} /> : null}
      {kind === "policy" && id && id !== "new" && rows ? (selected
        ? <PolicyDrawer studio={studio} row={selected} rows={rows} unpublished={unpublished.includes(selected.id)} events={events.filter((e) => e.policy_id === selected.id)} access={access} onClose={onClose} onChanged={load} />
        : <Drawer title="Policy" onClose={onClose} width="narrow" testId="policy-drawer"><p className="text-sm text-foreground-700">This policy is not in the register.</p></Drawer>) : null}
    </section>
  );
}

/** Add policy (no row) or change its details. Unsaved changes ask "Discard changes?" inside the drawer. */
function PolicyForm({ row, access, onClose, onSaved, inline }: { row?: PolicyRow; access: Access; onClose: () => void; onSaved: (id: string) => void; inline?: boolean }) {
  const [f, setF] = useState({ title: row?.title ?? "", area: row?.area ?? "", ownerUser: row?.owner_user ?? "", ownerName: row?.owner_name ?? "", reviewMonths: row?.review_months ?? 12,
    websiteUrl: row?.website_url ?? "", standards: row?.standards ?? [], changeSummary: "" });
  const [file, setFile] = useState<File | null>(null);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => { void staffOptions().then(setStaff); }, []);
  const initial = useMemo(() => JSON.stringify(f), []); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(f) !== initial || !!file;
  const tryClose = () => { if (dirty && !asking) setAsking(true); else onClose(); };
  const fileProblem = file ? policyFileProblem(file) : null;
  const save = async () => {
    setBusy(true); setError("");
    try {
      const id = await savePolicy({ id: row?.id, ...f, ownerUser: f.ownerUser || null });
      if (!row && (file || f.changeSummary)) {
        const { rows } = await loadPolicies();
        const ver = rows.find((r) => r.id === id)?.open;
        if (ver) await setDraft(ver.id, file ? await uploadPolicyFile(id, ver.id, file) : null, f.changeSummary);
      }
      onSaved(id);
    } catch (e) { setError(e instanceof Error ? e.message : "The policy could not be saved."); } finally { setBusy(false); }
  };
  const body = (
    <div className="space-y-4 text-sm" data-testid="policy-form">
      {asking ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="policy-discard">
        <p className="font-semibold text-amber-900">Discard changes?</p><p className="text-amber-900">What you typed here is not saved yet.</p>
        <div className="mt-2 flex gap-2"><button type="button" className={secondary} onClick={() => setAsking(false)}>Keep editing</button><button type="button" className={`${btn} bg-amber-600 text-white`} onClick={onClose} data-testid="policy-discard-yes">Discard</button></div>
      </div> : null}
      <label className="block font-medium text-foreground-800">Title<input className={`${input} mt-1`} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} data-testid="policy-title" /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block font-medium text-foreground-800">Area<select className={`${input} mt-1`} value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} data-testid="policy-area"><option value="">Choose</option>{POLICY_AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="block font-medium text-foreground-800">Owner<select className={`${input} mt-1`} value={f.ownerUser} data-testid="policy-owner"
          onChange={(e) => { const s = staff.find((x) => x.userId === e.target.value); setF({ ...f, ownerUser: e.target.value, ownerName: s?.name ?? "" }); }}>
          <option value="">Choose a staff member</option>{f.ownerUser && !staff.some((s) => s.userId === f.ownerUser) ? <option value={f.ownerUser}>{f.ownerName}</option> : null}
          {staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}</select></label>
        {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): review every 1 to 60 months, 12 unless set; no configurable value. */}
        <label className="block font-medium text-foreground-800">Review every (months)<input type="number" min={1} max={60} className={`${input} mt-1`} value={f.reviewMonths} onChange={(e) => setF({ ...f, reviewMonths: Math.max(1, Math.min(60, Number(e.target.value) || 12)) })} /></label>
        <label className="block font-medium text-foreground-800">Website address (optional)<input className={`${input} mt-1`} value={f.websiteUrl} onChange={(e) => setF({ ...f, websiteUrl: e.target.value })} placeholder="/policies/... or https://..." /></label>
      </div>
      <fieldset><legend className="font-medium text-foreground-800">Source standards</legend>
        <div className="mt-1 grid gap-1 sm:grid-cols-2">{STANDARDS.map(([k, l]) => <label key={k} className="flex min-h-[36px] items-center gap-2 text-foreground-700">
          <input type="checkbox" checked={f.standards.includes(k)} onChange={(e) => setF({ ...f, standards: e.target.checked ? [...f.standards, k] : f.standards.filter((x) => x !== k) })} />{l}</label>)}</div>
      </fieldset>
      {!row ? <>
        <label className="block font-medium text-foreground-800">File (PDF or Word, 10 MB at most)
          <input type="file" accept="application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="mt-1 block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="policy-file" /></label>
        {fileProblem ? <p className="text-red-700">{fileProblem}</p> : null}
        <label className="block font-medium text-foreground-800">What changed (summary)<textarea rows={3} maxLength={2000} className="mt-1 w-full rounded-lg border border-background-300 p-2" value={f.changeSummary} onChange={(e) => setF({ ...f, changeSummary: e.target.value })} data-testid="policy-summary" /></label>
      </> : null}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-2 border-t border-background-200 bg-background-50 px-4 py-3">
        <button type="button" className={primary} disabled={busy || !access.edit || access.switchView || f.title.trim().length < 3 || !!fileProblem} onClick={() => void save()} data-testid="policy-save">{busy ? "Saving…" : row ? "Save details" : "Save as draft"}</button>
        <button type="button" className={secondary} onClick={tryClose}>{inline ? "Cancel" : "Close"}</button>
        {f.title.trim().length < 3 ? <span className="text-xs text-foreground-500">Give the policy a title first.</span> : null}
      </div>
    </div>
  );
  if (inline) return body;
  return <Drawer title="Add policy" onClose={tryClose} width="narrow" testId="policy-new-drawer">{body}</Drawer>;
}

function PolicyDrawer({ row, rows, unpublished, events, access, onClose, onChanged, studio }: { studio: PolicyStudioState | null; row: PolicyRow; rows: PolicyRow[]; unpublished: boolean; events: PolicyEvent[]; access: Access; onClose: () => void; onChanged: () => unknown }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [summary, setSummary] = useState(row.open?.change_summary ?? "");
  const [returnNote, setReturnNote] = useState("");
  const [retire, setRetire] = useState<{ reason: string; replacedBy: string } | null>(null);
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; name: string; pdf: boolean } | null>(null);
  const [previewError, setPreviewError] = useState("");
  // COMPLIANCE-RULES (owner 2026-12-23): Put a policy on the website needs its file, signed approval and next review date.
  const publishRule = useRuleCheck("policy_publish", unpublished && row.current?.file_path && !row.retired_at ? row.current.id : null, "publish");
  const [publishGoOn, setPublishGoOn] = useState(false);
  useEffect(() => { setSummary(row.open?.change_summary ?? ""); }, [row.open?.id, row.open?.change_summary]);
  useEffect(() => { if (row.open?.state === "awaiting" && access.approve) void mySavedSignature().then(setSaved); }, [row.open?.state, access.approve]);
  const shownFile = row.current?.file_path ? row.current : row.open?.file_path ? row.open : null;
  useEffect(() => {
    let url = ""; let live = true; setPreview(null); setPreviewError("");
    if (shownFile?.file_path) void policyFileBlob(shownFile.file_path).then((b) => { if (!live) return; url = URL.createObjectURL(b); setPreview({ url, name: shownFile.file_name ?? "policy", pdf: shownFile.file_mime === "application/pdf" }); })
      .catch((e) => { if (live) setPreviewError(e instanceof Error ? e.message : "The file could not be opened."); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [shownFile?.file_path]); // eslint-disable-line react-hooks/exhaustive-deps
  const canEdit = access.edit && !access.switchView;
  const canApprove = access.approve && !access.switchView;
  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name); setError("");
    try { await fn(); await onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "That could not be saved."); } finally { setBusy(""); }
  };
  const download = async (path: string, name: string) => {
    try { const b = await policyFileBlob(path); const u = URL.createObjectURL(b); const a = document.createElement("a"); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); }
    catch (e) { setError(e instanceof Error ? e.message : "The file could not be opened."); }
  };
  const open = row.open;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): what is still missing before a draft can go for approval; no configurable value.
  const sendMissing = open ? [!open.file_path && "the file", !row.area && "the area", !row.owner_name && "the owner", !(open.change_summary ?? "").trim() && "what changed"].filter(Boolean) as string[] : [];
  const replacement = row.replaced_by ? rows.find((r) => r.id === row.replaced_by) : null;
  const noRights = access.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager can do this.";

  return (
    <Drawer title={<span className="flex flex-wrap items-center gap-2">{row.title} <PolicyChip state={row.state} /></span>} onClose={onClose} width="wide" testId="policy-drawer">
      <div className="space-y-6 pb-4 text-sm">
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
        {unpublished && row.current?.file_path && !row.retired_at ? <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900" data-testid="policy-unpublished">
          <span>The website does not show version {row.current.version_no} yet.</span>
          <button type="button" className={secondary} disabled={!(canEdit || canApprove) || !!busy || !ruleLets(publishRule.check, publishGoOn)} onClick={() => void run("publish", () => publishPolicyFile(row.current?.file_path as string))} data-testid="policy-publish">Put on the website</button>
          <div className="w-full"><RuleGate check={publishRule.check} recheck={publishRule.recheck} goOn={publishGoOn} setGoOn={setPublishGoOn} testId="policy-rule" /></div>
        </div> : null}
        {row.retired_at ? <p className="rounded-lg bg-background-100 p-3 text-foreground-800" data-testid="policy-retired">Retired on {fmt(row.retired_at)}: {row.retired_reason}{replacement ? ` Replaced by ${replacement.title}.` : ""} The website shows it as no longer in use.</p> : null}

        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); display only, the server decides. */}
        {row.retired_at ? null : <PolicyStudioLink policy={row.id} title={row.title} hasFile={Boolean(row.current?.file_path)} state={studio} canEdit={canEdit} noRights={noRights} onChanged={onChanged} />}
        <section>
          <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-foreground-950">Details</h3>
            {!editing && !row.retired_at ? <button type="button" className="text-sm font-semibold text-primary-700 disabled:text-foreground-400" disabled={!canEdit} title={canEdit ? undefined : noRights} onClick={() => setEditing(true)} data-testid="policy-edit">Edit details</button> : null}</div>
          {editing ? <PolicyForm inline row={row} access={access} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void onChanged(); }} /> : (
            <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-foreground-800">
              <dt className="text-foreground-500">Area</dt><dd>{areaName(row.area)}</dd>
              <dt className="text-foreground-500">Owner</dt><dd>{row.owner_name ?? "Not set"}</dd>
              <dt className="text-foreground-500">Review every</dt><dd>{row.review_months} months</dd>
              <dt className="text-foreground-500">Approved</dt><dd>{row.current ? `${fmt(row.current.approved_on)} by ${row.current.approver_name}` : "Not yet"}</dd>
              <dt className="text-foreground-500">Next review</dt><dd>{fmt(row.nextReview)}</dd>
              <dt className="text-foreground-500">Website</dt><dd className="break-all">{row.website_url ?? "Not on the website"}{row.current ? <span className="block text-xs text-foreground-500">Public link: /policies/{row.slug}</span> : null}</dd>
              <dt className="text-foreground-500">Standards</dt><dd>{row.standards.length ? row.standards.map((s) => STANDARDS.find(([k]) => k === s)?.[1] ?? s).join("; ") : "None chosen"}</dd>
            </dl>
          )}
        </section>

        {open && !row.retired_at ? (
          <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="policy-open-version">
            <h3 className="font-semibold text-foreground-950">Version {open.version_no}: {open.state === "awaiting" ? "awaiting approval" : "draft"}</h3>
            {open.returned_note ? <p className="mt-1 rounded bg-amber-50 p-2 text-amber-900">Returned: {open.returned_note}</p> : null}
            {open.state === "draft" ? <div className="mt-2 space-y-2">
              <p className="text-foreground-700">File: {open.file_name ?? "none yet"}</p>
              <label className="block font-medium text-foreground-800">{open.file_path ? "Replace the file" : "Add the file"} (PDF or Word, 10 MB at most)
                <input type="file" disabled={!canEdit || !!busy} accept="application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="mt-1 block w-full text-sm" data-testid="policy-draft-file"
                  onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void run("file", async () => setDraft(open.id, await uploadPolicyFile(row.id, open.id, file), summary)); }} /></label>
              <label className="block font-medium text-foreground-800">What changed<textarea rows={2} maxLength={2000} disabled={!canEdit} className="mt-1 w-full rounded-lg border border-background-300 p-2" value={summary} onChange={(e) => setSummary(e.target.value)} data-testid="policy-draft-summary" /></label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondary} disabled={!canEdit || !!busy || summary === (open.change_summary ?? "")} onClick={() => void run("summary", () => setDraft(open.id, null, summary))} data-testid="policy-draft-save">Save draft</button>
                <button type="button" className={primary} disabled={!canEdit || !!busy || sendMissing.length > 0 || summary !== (open.change_summary ?? "")} onClick={() => void run("send", () => sendForApproval(open.id))} data-testid="policy-send">Send for approval</button>
              </div>
              {/* // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): why Send for approval is greyed; no configurable value. */}
              <p className="text-xs text-foreground-500" data-testid="policy-send-reason">{!canEdit ? noRights : summary !== (open.change_summary ?? "") ? "Save the draft first." : sendMissing.length ? `Add ${sendMissing.length > 1 ? `${sendMissing.slice(0, -1).join(", ")} and ${sendMissing[sendMissing.length - 1]}` : sendMissing[0]} first.` : "Ready to send."}</p>
            </div> : <div className="mt-2 space-y-3">
              <p className="text-foreground-700">Sent {open.sent_at ? fmtTime(open.sent_at) : ""}. What changed: {open.change_summary}</p>
              {canApprove ? <>
                <div><p className="font-medium text-foreground-800">Sign to approve</p>
                  {saved ? <p className="text-foreground-700">Your saved signature from My signature is used. Or draw one below.</p> : saved === null ? <p className="text-foreground-700">Draw your signature (or save one in My signature).</p> : null}
                  <SignatureInput defaultKind="drawn" testId="policy-signature" onChange={(v) => setDrawn(v && v.kind === "drawn" ? v.png.replace(/^data:image\/png;base64,/, "") : null)} /></div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={primary} disabled={!!busy || (!saved && !drawn)} onClick={() => void run("approve", async () => { await approvePolicy(open.id, drawn); if (open.file_path) await publishPolicyFile(open.file_path); })} data-testid="policy-approve">Approve</button>
                </div>
                {!saved && !drawn ? <p className="text-xs text-foreground-500">Draw your signature first.</p> : null}
                <label className="block font-medium text-foreground-800">Or return it with a note<textarea rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-background-300 p-2" value={returnNote} onChange={(e) => setReturnNote(e.target.value)} data-testid="policy-return-note" /></label>
                <button type="button" className={secondary} disabled={!!busy || returnNote.trim().length < 3} onClick={() => void run("return", async () => { await returnPolicy(open.id, returnNote); setReturnNote(""); })} data-testid="policy-return">Return with note</button>
              </> : <p className="text-xs text-foreground-500" data-testid="policy-approve-reason">{access.switchView ? "Switch view is read-only." : "Waiting for an Admin or the CEO to approve it."}</p>}
            </div>}
          </section>
        ) : null}

        <section>
          <h3 className="font-semibold text-foreground-950">{row.current ? `Current file (version ${row.current.version_no})` : "File"}</h3>
          {!shownFile ? <p className="mt-1 text-foreground-600">No file yet.</p> : previewError ? <p role="alert" className="mt-1 text-red-700">{previewError}</p> : !preview ? <LoadingState variant="panel" label="Opening the file" />
            : preview.pdf ? <div className="mt-2 max-h-[70vh] overflow-y-auto rounded-lg border border-background-200 bg-background-100 p-2" data-testid="policy-preview"><PdfPages source={preview.url} maxWidth={820} /></div>
            : <p className="mt-1 text-foreground-700">A Word file can't be shown here. <button type="button" className="font-semibold text-primary-700 underline" onClick={() => void download(shownFile.file_path as string, preview.name)}>Download {preview.name}</button></p>}
        </section>

        <section>
          <h3 className="font-semibold text-foreground-950">Versions</h3>
          <ul className="mt-2 divide-y divide-background-100 rounded-xl border border-background-200 bg-white" data-testid="policy-versions">
            {row.versions.map((v) => <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span><span className="font-medium text-foreground-900">Version {v.version_no}</span> <span className="text-foreground-600">· {v.state === "current" ? "Current" : v.state === "superseded" ? "Superseded" : v.state === "awaiting" ? "Awaiting approval" : "Draft"}{v.approved_on ? ` · approved ${fmt(v.approved_on)} by ${v.approver_name}` : ""}</span>
                {v.change_summary ? <span className="block text-xs text-foreground-600">{v.change_summary}</span> : null}</span>
              {v.file_path ? <button type="button" className="text-sm font-semibold text-primary-700" onClick={() => void download(v.file_path as string, v.file_name ?? "policy")}>Download</button> : <span className="text-xs text-foreground-500">No file</span>}
            </li>)}
          </ul>
        </section>

        <section>
          <h3 className="font-semibold text-foreground-950">History</h3>
          {!events.length ? <p className="mt-1 text-foreground-600">Nothing yet.</p> : <ul className="mt-2 space-y-1" data-testid="policy-history">
            {events.map((e) => <li key={e.id} className="flex gap-3"><span className="w-40 shrink-0 text-xs text-foreground-500">{fmtTime(e.at)}</span>
              <span className="text-foreground-800">{ACTION[e.action] ?? e.action}{e.by_name ? ` by ${e.by_name}` : ""}{e.note ? `: ${e.note}` : ""}</span></li>)}
          </ul>}
        </section>

        {!row.retired_at ? <section className="space-y-2 border-t border-background-200 pt-4">
          {retire ? <div className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid="policy-retire-form">
            <label className="block font-medium text-foreground-800">Why is it retired?<textarea rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-background-300 p-2" value={retire.reason} onChange={(e) => setRetire({ ...retire, reason: e.target.value })} data-testid="policy-retire-reason" /></label>
            <label className="block font-medium text-foreground-800">Replaced by (optional)<select className={`${input} mt-1`} value={retire.replacedBy} onChange={(e) => setRetire({ ...retire, replacedBy: e.target.value })}>
              <option value="">No replacement</option>{rows.filter((r) => r.id !== row.id && !r.retired_at).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
            <div className="flex gap-2"><button type="button" className={`${btn} bg-red-700 text-white disabled:bg-red-200`} disabled={!!busy || retire.reason.trim().length < 3} onClick={() => void run("retire", () => retirePolicy(row.id, retire.reason, retire.replacedBy || null))} data-testid="policy-retire-yes">Retire policy</button>
              <button type="button" className={secondary} onClick={() => setRetire(null)}>Cancel</button></div>
            <p className="text-xs text-foreground-500">The policy and every version are kept; the website shows it as no longer in use.</p>
          </div> : null}
        </section> : null}
      </div>
      {!row.retired_at ? <div className="sticky bottom-0 -mx-3 flex flex-wrap items-center gap-2 border-t border-background-200 bg-background-50 px-3 py-3 sm:-mx-4 sm:px-4" data-testid="policy-footer">
        {row.current && !open ? <button type="button" className={primary} disabled={!canEdit || !!busy} title={canEdit ? undefined : noRights} onClick={() => void run("review", () => startReview(row.id))} data-testid="policy-start-review">Start review</button> : null}
        <button type="button" className={secondary} disabled={!canEdit || !!busy || !!retire} onClick={() => setRetire({ reason: "", replacedBy: "" })} data-testid="policy-retire">Retire</button>
        {!canEdit ? <span className="text-xs text-foreground-500">{noRights}</span> : null}
      </div> : null}
    </Drawer>
  );
}
