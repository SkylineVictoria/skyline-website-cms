// STUDIO-COMPLIANCE (owner 2026-12-26): the Regulatory Register: official sources, their versions (verified by a person against the
// official page), the requirements taken from them, and the approved policies and clauses that answer each requirement.
// rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the register screen; display and steps the server enforces.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Modal } from "@/pages/admin/components/ui";
import HowTo from "@/components/ui/HowTo";
import { useDataChanged } from "@/lib/liveData";
import { signingAction } from "@/lib/signingApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { KIND_LABEL, type StudioItem } from "@/lib/studioApi";
import {
  SOURCE_KINDS, VERIFY_LABEL, applicabilityText, compliance, loadRegister,
  type Applicability, type RegRequirement, type RegSource, type RegVersion,
} from "@/lib/studioCompliance";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "—");
const TONE = { verified: "bg-green-100 text-green-900", verification_required: "bg-amber-100 text-amber-900", failed: "bg-red-100 text-red-900" } as const;
const OFFICIAL = /^https:\/\/[a-z0-9.-]+\.(gov\.au|edu\.au)(\/|$)/i;

export default function StudioRegister({ items, docTypes }: { items: StudioItem[]; docTypes: string[] }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadRegister>> | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState("");
  const [checked, setChecked] = useState<{ checked: number; unread: number } | null>(null);
  const [source, setSource] = useState<Partial<RegSource> | null>(null);
  const [version, setVersion] = useState<{ source: string; label: string; url: string; effective_from: string; move: boolean } | null>(null);
  const [verify, setVerify] = useState<{ source: string; version: RegVersion; note: string } | null>(null);
  const [req, setReq] = useState<(Partial<RegRequirement> & { source_id: string }) | null>(null);
  const load = useCallback(async () => { try { setData(await loadRegister()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The Regulatory Register could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); await load(); setNotice(done); return true; } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); return false; } finally { setBusy(false); }
  };
  const policies = items.filter((i) => ["policy", "clause", "declaration", "body"].includes(i.kind) && i.status === "active");
  if (!data) return <Card className="p-5">{error ? <p role="alert" className="text-sm text-amber-900">{error}</p> : <p className="text-sm text-foreground-500">Loading the Regulatory Register…</p>}</Card>;
  const versionsOf = (id: string) => data.versions.filter((v) => v.source_id === id);
  const current = (id: string) => versionsOf(id).find((v) => !v.superseded_on) ?? versionsOf(id)[0];
  const setApp = (patch: Partial<Applicability>) => setReq((r) => (r ? { ...r, applicability: { ...(r.applicability ?? {}), ...patch } } : r));
  const cleanApp = (a: Applicability = {}): Applicability => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && !v.length))) as Applicability;

  return <Card className="space-y-4 p-5" data-testid="studio-register">
    <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 font-heading text-base font-bold">Regulatory requirements</h2>
      {/* // rule-policy: technical regulatory-watch 2026-12-26 owner (REGULATORY-WATCH): the weekly page check flags a change for a person (fixed rules REGULATORY-WATCH); display only. */}
      <Button size="sm" variant="outline" icon="ri-radar-line" disabled={busy || !data.sources.length} title="Reads each official page now and flags any that reads differently from last time. It runs by itself once a week."
        onClick={() => void run(async () => { const r = await signingAction<{ checked: number; unread: number }>({ action: "regulatory_check" }); setChecked(r); }, "The official pages were checked.")} data-testid="register-check-now">{busy ? "Checking…" : "Check the pages now"}</Button>
      <Button size="sm" icon="ri-add-line" onClick={() => setSource({ kind: "act", jurisdiction: "Commonwealth" })} data-testid="register-source-new">Add a source</Button></div>
    {checked ? <p className="text-xs text-foreground-600" data-testid="register-checked">{checked.checked} page{checked.checked === 1 ? "" : "s"} read{checked.unread ? `; ${checked.unread} could not be read (try again later, or open the page yourself)` : ""}.</p> : null}
    <HowTo testId="studio-register-help" intro="This register is filled in and checked by people. Logi and the system never add a regulation, a clause reference or a verification."
      items={[{ name: "Source", does: "An Act, standard or guidance, with the link to its official page (government and regulator sites only)." },
        { name: "Version", does: "The compilation or release you are working from, with its dates. A person opens the official page, checks it and marks the version Verified, saying what was checked." },
        { name: "Requirement", does: "One obligation from the source, with its exact reference, whether it is mandatory or guidance, and which documents it applies to." },
        { name: "Linked policy", does: "The approved policy or clause that answers the requirement. Each document's Compliance tab then shows the requirement with that policy's version." },
        { name: "Weekly page check", does: "Once a week the system reads each official page and compares it with the last time. If it reads differently, the source shows “The official page has changed”. The system cannot tell what changed or whether it matters: open the page, then verify again, add the new version, or say nothing relevant changed." },
        { name: "New version of a source", does: "When a source is amended, add the new version and move the requirements to it: every decision made against the old version is flagged for review. Nothing is published by itself." }]} />
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="register-error">{error}</p> : null}
    {notice ? <p role="status" className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900">{notice}</p> : null}
    {!data.sources.length ? <p className="text-sm text-foreground-500" data-testid="register-none">No sources yet. Add the Acts, standards and guidance your documents must follow, each from its official page.</p> : null}
    <ul className="space-y-3">{data.sources.map((s) => { const cur = current(s.id); const reqs = data.requirements.filter((q) => q.source_id === s.id); const open = openId === s.id;
      return <li key={s.id} className="rounded-md border border-background-200" data-testid="register-source">
        <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left" onClick={() => setOpenId(open ? "" : s.id)} aria-expanded={open}>
          <i className={open ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="font-medium text-foreground-900">{s.title}</span><span className="block text-xs text-foreground-500">{SOURCE_KINDS[s.kind] ?? s.kind} · {s.jurisdiction}{s.identifier ? ` · ${s.identifier}` : ""}</span></span>
          {cur ? <span className={`rounded-full px-2 py-0.5 text-xs ${TONE[cur.verification]}`}>{VERIFY_LABEL[cur.verification]}</span> : <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-900">No version yet</span>}
          {s.page_changed_at ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" data-testid="register-page-changed">The official page has changed</span> : null}
          <span className="text-xs text-foreground-600">{reqs.length} requirement{reqs.length === 1 ? "" : "s"}</span>
        </button>
        {open ? <div className="space-y-3 border-t border-background-200 p-3 text-sm">
          {s.page_changed_at ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" data-testid="register-page-changed-note">
            <span className="flex-1">The official page read differently on {day(s.page_changed_at)} than the time before. Open it and check: if the source was amended, add the new version; if your version is still right, verify it again; if nothing relevant changed, say so.</span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { const { error: bad } = await supabase.rpc("regulatory_watch", { p_action: "seen", p_args: { source: s.id } }); if (bad) throw new Error(bad.message); }, "Noted.")} data-testid="register-page-seen">I looked: nothing relevant changed</Button></div> : null}
          <p className="text-xs text-foreground-500">{s.last_checked_at ? `Page last read ${day(s.last_checked_at)}${s.last_read_ok === false ? " (it could not be read that time)" : ""}.` : "The page has not been read yet (it is read once a week)."}</p>
          <p><a href={s.source_url} target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">Open the official page</a> <button type="button" className="ml-2 text-xs text-foreground-600 underline" onClick={() => setSource(s)}>Edit the source</button></p>
          <div><p className="mb-1 font-semibold text-foreground-800">Versions</p>
            <ul className="divide-y divide-background-200 rounded-md border border-background-200">{versionsOf(s.id).map((v) => <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="register-version">
              <span className="font-medium">{v.version_label}</span><span className="text-xs text-foreground-600">from {day(v.effective_from)}{v.superseded_on ? ` · superseded ${day(v.superseded_on)}` : ""}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${TONE[v.verification]}`}>{VERIFY_LABEL[v.verification]}{v.verified_at ? ` ${day(v.verified_at)}` : ""}</span>
              {v.verify_note ? <span className="text-xs text-foreground-600">“{v.verify_note}”</span> : null}
              <button type="button" className="ml-auto text-xs text-primary-700 underline" onClick={() => setVerify({ source: s.id, version: v, note: "" })} data-testid="register-verify-open">{v.verification === "verified" ? "Check again" : "Verify"}</button></li>)}
              {!versionsOf(s.id).length ? <li className="px-3 py-2 text-xs text-foreground-500">No version yet: add the compilation or release you are working from.</li> : null}</ul>
            <button type="button" className="mt-1 text-xs text-primary-700 underline" onClick={() => setVersion({ source: s.id, label: "", url: "", effective_from: "", move: versionsOf(s.id).length > 0 })} data-testid="register-version-new">+ Add a version</button></div>
          <div><p className="mb-1 font-semibold text-foreground-800">Requirements</p>
            <ul className="divide-y divide-background-200 rounded-md border border-background-200">{reqs.map((q) => { const linked = data.links.filter((l) => l.requirement_id === q.id);
              return <li key={q.id} className="space-y-1 px-3 py-2" data-testid="register-requirement">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-mono text-xs">{q.clause_ref}</span><span className="font-medium">{q.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${q.obligation === "mandatory" ? "bg-primary-50 text-primary-900" : "bg-background-200 text-foreground-700"}`}>{q.obligation === "mandatory" ? "Mandatory" : "Guidance"}</span>
                  {q.status === "retired" ? <span className="text-xs text-foreground-500">Retired</span> : null}
                  <button type="button" className="ml-auto text-xs text-primary-700 underline" onClick={() => setReq(q)}>Edit</button></div>
                <p className="text-xs text-foreground-600">Applies to: {applicabilityText(q.applicability)}</p>
                <div className="flex flex-wrap items-center gap-2 text-xs">{linked.map((l) => { const it = items.find((i) => i.id === l.item_id); return <span key={l.item_id} className="rounded-full bg-background-100 px-2 py-0.5" data-testid="register-link">{it?.name ?? "A removed item"}
                  <button type="button" className="ml-1 text-red-700" aria-label={`Unlink ${it?.name ?? ""}`} disabled={busy} onClick={() => void run(() => compliance("unlink", { requirement: q.id, item: l.item_id }), "Unlinked.")}>×</button></span>; })}
                  <select className="rounded-md border border-background-300 px-2 py-1 text-xs" value="" disabled={busy || !policies.length} aria-label="Link a policy or clause" data-testid="register-link-pick"
                    onChange={(e) => { if (e.target.value) void run(() => compliance("link", { requirement: q.id, item: e.target.value }), "Linked."); }}>
                    <option value="">{policies.length ? "+ Link a policy or clause" : "No policies or clauses yet"}</option>
                    {policies.filter((p) => !linked.some((l) => l.item_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name} ({KIND_LABEL[p.kind].one})</option>)}</select></div>
              </li>; })}
              {!reqs.length ? <li className="px-3 py-2 text-xs text-foreground-500">No requirements yet.</li> : null}</ul>
            <button type="button" className="mt-1 text-xs text-primary-700 underline disabled:text-foreground-400" disabled={!cur} title={cur ? undefined : "Add a version of the source first"} onClick={() => cur && setReq({ source_id: s.id, source_version_id: cur.id, obligation: "mandatory", applicability: {} })} data-testid="register-requirement-new">+ Add a requirement</button></div>
        </div> : null}
      </li>; })}</ul>

    {source ? <Modal open title={source.id ? "Edit the source" : "Add a source"} onClose={() => setSource(null)} width="max-w-xl"
      footer={<><Button variant="outline" onClick={() => setSource(null)}>Cancel</Button><Button disabled={busy || (source.title ?? "").trim().length < 3 || !OFFICIAL.test(source.source_url ?? "")} title={!OFFICIAL.test(source.source_url ?? "") ? "Give the link to the official page (a .gov.au or .edu.au address)" : undefined}
        onClick={() => void run(() => compliance("source_save", { ...source }), "Saved.").then((ok) => { if (ok) setSource(null); })} data-testid="register-source-save">Save</Button></>}>
      <div className="space-y-3 text-sm">
        <label className="block">Official title<input className={FIELD} value={source.title ?? ""} maxLength={300} onChange={(e) => setSource({ ...source, title: e.target.value })} data-testid="register-source-title" /></label>
        <label className="block">Link to the official page<input className={FIELD} value={source.source_url ?? ""} placeholder="https://www.legislation.gov.au/…" onChange={(e) => setSource({ ...source, source_url: e.target.value.trim() })} data-testid="register-source-url" />
          <span className="text-xs text-foreground-500">Only government and regulator sites (.gov.au, .edu.au).</span></label>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block">Kind<select className={FIELD} value={source.kind ?? "act"} onChange={(e) => setSource({ ...source, kind: e.target.value })}>{Object.entries(SOURCE_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="block">Jurisdiction<input className={FIELD} value={source.jurisdiction ?? ""} maxLength={80} onChange={(e) => setSource({ ...source, jurisdiction: e.target.value })} /></label>
          <label className="block">Identifier<input className={FIELD} value={source.identifier ?? ""} maxLength={120} placeholder="As shown on the official page" onChange={(e) => setSource({ ...source, identifier: e.target.value })} /></label>
        </div>
        {source.id ? <label className="flex items-center gap-2"><input type="checkbox" checked={source.status === "retired"} onChange={(e) => setSource({ ...source, status: e.target.checked ? "retired" : "active" })} />No longer in force for us (retire it)</label> : null}
      </div></Modal> : null}

    {version ? <Modal open title="Add a version of the source" onClose={() => setVersion(null)} width="max-w-xl"
      footer={<><Button variant="outline" onClick={() => setVersion(null)}>Cancel</Button><Button disabled={busy || !version.label.trim() || (version.url !== "" && !OFFICIAL.test(version.url))}
        onClick={() => void run(() => compliance("version_add", { source: version.source, label: version.label, url: version.url, effective_from: version.effective_from, move: version.move }), version.move ? "Added. Decisions made against the earlier version are now flagged for review." : "Added.").then((ok) => { if (ok) setVersion(null); })} data-testid="register-version-save">Add</Button></>}>
      <div className="space-y-3 text-sm">
        <label className="block">Version or compilation, as the official page names it<input className={FIELD} value={version.label} maxLength={120} onChange={(e) => setVersion({ ...version, label: e.target.value })} data-testid="register-version-label" /></label>
        <label className="block">Link to this version (optional)<input className={FIELD} value={version.url} onChange={(e) => setVersion({ ...version, url: e.target.value.trim() })} /></label>
        <label className="block">In force from<input type="date" className={FIELD} value={version.effective_from} onChange={(e) => setVersion({ ...version, effective_from: e.target.value })} data-testid="register-version-from" /></label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={version.move} onChange={(e) => setVersion({ ...version, move: e.target.checked })} data-testid="register-version-move" />
          <span>This replaces the earlier version: move the requirements to it and flag every decision made against the earlier one for review.</span></label>
        <p className="text-xs text-foreground-600">A new version starts as “Verification required” until a person checks it against the official page.</p>
      </div></Modal> : null}

    {verify ? <Modal open title={`Verify “${verify.version.version_label}”`} onClose={() => setVerify(null)} width="max-w-xl"
      footer={<><Button variant="outline" onClick={() => setVerify(null)}>Cancel</Button>
        <Button variant="outline" disabled={busy} onClick={() => void run(() => compliance("version_verify", { source: verify.source, version: verify.version.id, verification: "failed", note: verify.note }), "Marked as failed: decisions against it show Source verification required.").then((ok) => { if (ok) setVerify(null); })}>It does not match</Button>
        <Button disabled={busy || verify.note.trim().length < 3} title={verify.note.trim().length < 3 ? "Say what you checked first" : undefined} onClick={() => void run(() => compliance("version_verify", { source: verify.source, version: verify.version.id, verification: "verified", note: verify.note }), "Verified.").then((ok) => { if (ok) setVerify(null); })} data-testid="register-verify-save">I checked it: verified</Button></>}>
      <div className="space-y-3 text-sm">
        <p>Open the official page, confirm this version is the one in force and that the requirements below it are worded as the source says. Then say what you checked.</p>
        <label className="block">What you checked<textarea className={FIELD} rows={3} maxLength={1000} value={verify.note} placeholder="e.g. Compared the compilation number and dates with the official page on 26 December 2026" onChange={(e) => setVerify({ ...verify, note: e.target.value })} data-testid="register-verify-note" /></label>
      </div></Modal> : null}

    {req ? <Modal open title={req.id ? "Edit the requirement" : "Add a requirement"} onClose={() => setReq(null)} width="max-w-2xl"
      footer={<><Button variant="outline" onClick={() => setReq(null)}>Cancel</Button><Button disabled={busy || !(req.clause_ref ?? "").trim() || (req.title ?? "").trim().length < 3}
        onClick={() => void run(() => compliance("requirement_save", { id: req.id, source_version: req.source_version_id, clause_ref: req.clause_ref, title: req.title, summary: req.summary ?? "", obligation: req.obligation, applicability: cleanApp(req.applicability), status: req.status ?? "active" }), "Saved.").then((ok) => { if (ok) setReq(null); })} data-testid="register-requirement-save">Save</Button></>}>
      <div className="space-y-3 text-sm">
        <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
          <label className="block">Exact reference<input className={FIELD} value={req.clause_ref ?? ""} maxLength={120} placeholder="As the source numbers it" onChange={(e) => setReq({ ...req, clause_ref: e.target.value })} data-testid="register-requirement-ref" /></label>
          <label className="block">What it requires (short)<input className={FIELD} value={req.title ?? ""} maxLength={300} onChange={(e) => setReq({ ...req, title: e.target.value })} data-testid="register-requirement-title" /></label>
        </div>
        <label className="block">Notes, in your own words (optional)<textarea className={FIELD} rows={3} maxLength={4000} value={req.summary ?? ""} onChange={(e) => setReq({ ...req, summary: e.target.value })} /></label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">From version<select className={FIELD} value={req.source_version_id ?? ""} onChange={(e) => setReq({ ...req, source_version_id: e.target.value })}>{versionsOf(req.source_id).map((v) => <option key={v.id} value={v.id}>{v.version_label}</option>)}</select></label>
          <label className="block">It is<select className={FIELD} value={req.obligation ?? "mandatory"} onChange={(e) => setReq({ ...req, obligation: e.target.value as RegRequirement["obligation"] })} data-testid="register-requirement-obligation"><option value="mandatory">A mandatory obligation</option><option value="guidance">Guidance (not binding)</option></select></label>
        </div>
        <fieldset className="rounded-md border border-background-200 p-3"><legend className="px-1 text-xs font-semibold text-foreground-700">When it applies (leave everything empty for every document)</legend>
          <label className="block">Document types (one per line)<textarea className={FIELD} rows={2} value={(req.applicability?.doc_types ?? []).join("\n")} placeholder={docTypes.slice(0, 2).join("\n") || "Letter of Offer"} onChange={(e) => setApp({ doc_types: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} data-testid="register-requirement-doctypes" /></label>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <label className="block">Students<select className={FIELD} value={req.applicability?.student_type ?? ""} onChange={(e) => setApp({ student_type: (e.target.value || undefined) as Applicability["student_type"] })} data-testid="register-requirement-students"><option value="">Any</option><option value="international">Overseas students only</option><option value="domestic">Domestic students only</option></select></label>
            <label className="mt-6 flex items-center gap-2"><input type="checkbox" checked={req.applicability?.cricos === true} onChange={(e) => setApp({ cricos: e.target.checked ? true : undefined })} />CRICOS courses only</label>
            <label className="mt-6 flex items-center gap-2"><input type="checkbox" checked={req.applicability?.under_18 === true} onChange={(e) => setApp({ under_18: e.target.checked ? true : undefined })} />Students under 18 only</label>
          </div></fieldset>
        {req.id ? <label className="flex items-center gap-2"><input type="checkbox" checked={req.status === "retired"} onChange={(e) => setReq({ ...req, status: e.target.checked ? "retired" : "active" })} />No longer applies (retire it)</label> : null}
      </div></Modal> : null}
  </Card>;
}
