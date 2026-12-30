// DOCUMENTS-REGISTER (owner 2026-12-26): one list of every document made, wherever it was made (signing requests, Letters of Offer,
// CoE / VoE, staff offers, Document Studio). It reads the records each area already keeps; opening a row opens the record it belongs to.
// rule-policy: technical documents-register 2026-12-26 owner (DOCUMENTS-REGISTER): the register screen; display only (fixed rules DOCUMENTS-REGISTER).
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Card } from "@/pages/admin/components/ui";
import HowTo from "@/components/ui/HowTo";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";

interface Row { source: "signing" | "offer" | "coe" | "staff_offer" | "studio"; id: string; title: string; subject: string | null; subject_kind: string; subject_id: string | null; status: Status; detail: string; issued_at: string | null; signed_at: string | null; version: string; reference: string | null; hash: string }
type Status = "issued" | "awaiting_signature" | "signed" | "superseded" | "failed" | "draft";
interface Detail {
  for?: string | null; issued_at?: string | null; signed_at?: string | null; signer?: string | null;
  original_fingerprint?: string | null; signed_fingerprint?: string | null; certificate_fingerprint?: string | null;
  template?: { name: string; version: number | null; current_version: number | null } | null;
  parts?: Array<{ role: string; name: string; number: string }>;
  studio?: { name: string; number: string; parts: Array<{ role: string; name: string; number: string }>; compliance: Array<{ title: string; source: string; reference: string; source_version: string; status: string }> };
}
const STATUS: Record<Status, { label: string; tone: string }> = {
  issued: { label: "Issued", tone: "bg-sky-100 text-sky-900" }, awaiting_signature: { label: "Awaiting signature", tone: "bg-amber-100 text-amber-900" }, signed: { label: "Signed", tone: "bg-green-100 text-green-900" },
  superseded: { label: "Superseded or closed", tone: "bg-background-200 text-foreground-700" }, failed: { label: "Failed to send", tone: "bg-red-100 text-red-900" }, draft: { label: "Not sent yet", tone: "bg-background-100 text-foreground-700" },
};
const SOURCE: Record<Row["source"], string> = { signing: "Documents & Signatures", offer: "Letter of Offer", coe: "CoE / VoE", staff_offer: "Staff offer", studio: "Document Studio" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "—");

export default function DocumentsRegister({ onStudio }: { onStudio: () => void }) {
  const [, setParams] = useSearchParams();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status | "">("");
  const [source, setSource] = useState<Row["source"] | "">("");
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<{ row: Row; data: Detail | null } | null>(null);
  const load = useCallback(async () => {
    const { data, error: bad } = await supabase.rpc("documents_register", { p_args: { q, status, source } });
    if (bad) { setError(bad.message || "The documents could not be loaded."); return; }
    const r = data as { rows: Row[]; counts: Partial<Record<Status, number>> };
    setRows(r.rows ?? []); setCounts(r.counts ?? {}); setError("");
  }, [q, status, source]);
  useEffect(() => { const t = setTimeout(() => void load(), q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useDataChanged(load);
  // a row opens the record it belongs to, in a drawer over this screen
  const open = (r: Row) => {
    if (r.source === "studio") { onStudio(); return; }
    const path = r.subject_kind === "application" && r.subject_id ? `/admin/applications/${r.subject_id}` : r.subject_kind === "employee" && r.subject_id ? `/admin/staff/employees/${r.subject_id}` : r.subject_kind === "student" && r.subject_id ? `/admin/students/${r.subject_id}` : "";
    if (path) setParams((p) => { const n = new URLSearchParams(p); n.set("drawer", path); return n; });
  };
  // STUDIO-FINISH: the versions a document was made from, wherever it was made
  // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): staff and agency workflow connections, brand kit letterheads and version details (fixed rules STUDIO-FINISH); no configurable value.
  const showDetail = async (r: Row) => {
    setDetail({ row: r, data: null });
    const { data, error: bad } = await supabase.rpc("documents_register_detail", { p_source: r.source, p_id: r.id });
    if (bad) { setError(bad.message || "The details could not be loaded."); setDetail(null); return; }
    setDetail({ row: r, data: data as Detail });
  };
  const canOpen = (r: Row) => r.source === "studio" || (["application", "employee", "student"].includes(r.subject_kind) && Boolean(r.subject_id));
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  return <Card className="p-5"><div className="space-y-3" data-testid="documents-register">
    <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 font-heading text-base font-bold">All documents made</h2>
      <select className="rounded-md border border-background-300 px-3 py-1.5 text-sm" value={source} onChange={(e) => setSource(e.target.value as Row["source"] | "")} aria-label="Made in" data-testid="register-source-filter"><option value="">Made anywhere</option>{(Object.keys(SOURCE) as Row["source"][]).map((s) => <option key={s} value={s}>{SOURCE[s]}</option>)}</select>
      <input type="search" className="w-56 rounded-md border border-background-300 px-3 py-1.5 text-sm" placeholder="Name, reference or document…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="register-search" /></div>
    <HowTo testId="documents-register-help" intro="Every document the system has made, in one list. Each document stays where it was made; this list only finds it."
      items={[{ name: "Issued", does: "Made and given out, with no signature needed or not sent for signing yet." }, { name: "Awaiting signature", does: "Sent for signing and not signed yet. The copy sent is frozen: a later change to a logo or policy never changes it." },
        { name: "Signed", does: "Signed and kept with its signed copy." }, { name: "Superseded or closed", does: "Replaced by a newer document, withdrawn, declined, expired or cancelled. It stays on file." },
        { name: "Failed to send", does: "The email did not go out: open it to send again." }, { name: "Open", does: "Opens the application, student or staff record the document belongs to, where the original and signed copies are." }]} />
    <div className="flex flex-wrap gap-1.5" data-testid="register-status-chips">
      <button type="button" onClick={() => setStatus("")} className={`rounded-full border px-3 py-1 text-sm ${status === "" ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : "border-background-300 bg-white text-foreground-700"}`}>All <span className="text-xs">{total}</span></button>
      {(Object.keys(STATUS) as Status[]).map((s) => <button key={s} type="button" onClick={() => setStatus(s)} data-testid={`register-chip-${s}`} className={`rounded-full border px-3 py-1 text-sm ${status === s ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : "border-background-300 bg-white text-foreground-700"}`}>{STATUS[s].label} <span className="text-xs">{counts[s] ?? 0}</span></button>)}</div>
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    {!rows ? <p className="text-sm text-foreground-500">Loading…</p> : rows.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="register-table">
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Document</th><th className="px-3 py-2">For</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Issued</th><th className="px-3 py-2">Version</th><th className="px-3 py-2" /></tr></thead>
      <tbody className="divide-y divide-background-200">{rows.map((r) => <tr key={r.source + r.id} data-testid="register-row">
        <td className="px-3 py-2"><span className="font-medium text-foreground-900">{r.title}</span><span className="block text-xs text-foreground-500">{SOURCE[r.source]}{r.reference ? ` · ${r.reference}` : ""}{r.detail && r.source !== "signing" ? ` · ${r.detail}` : ""}</span></td>
        <td className="px-3 py-2 text-foreground-700">{r.subject || "—"}</td>
        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span>{r.signed_at ? <span className="block text-xs text-foreground-500">signed {when(r.signed_at)}</span> : null}</td>
        <td className="px-3 py-2 text-foreground-600">{when(r.issued_at)}</td>
        <td className="px-3 py-2 text-xs text-foreground-700">{r.version || "—"}{r.hash ? <span className="block font-mono text-[10px] text-foreground-400" title={`Fingerprint of the stored file: ${r.hash}`}>{r.hash.slice(0, 10)}…</span> : null}</td>
        <td className="px-3 py-2 text-right"><button type="button" className="mr-3 text-sm text-primary-700 underline" onClick={() => void showDetail(r)} data-testid="register-details">Details</button>{canOpen(r) ? <button type="button" className="text-sm text-primary-700 underline" onClick={() => open(r)} data-testid="register-open">Open</button> : <span className="text-xs text-foreground-400" title="This one is opened from Documents & Signatures">In Documents &amp; Signatures</span>}</td>
      </tr>)}</tbody></table></div>
      : <p className="text-sm text-foreground-500" data-testid="register-empty">{q || status || source ? "Nothing matches." : "No documents have been made yet."}</p>}
  </div>
    {detail ? <Drawer title={`Version details · ${detail.row.title}`} onClose={() => setDetail(null)} testId="register-detail">
      {!detail.data ? <p className="text-sm text-foreground-500">Loading…</p> : <div className="space-y-4 text-sm" data-testid="register-detail-body">
        <p>{SOURCE[detail.row.source]}{detail.data.for ? <> for <strong>{detail.data.for}</strong></> : null} · issued {when(detail.data.issued_at ?? null)}{detail.data.signed_at ? ` · signed ${when(detail.data.signed_at)}${detail.data.signer ? ` by ${detail.data.signer}` : ""}` : ""}</p>
        {detail.data.template ? <p>Made from <strong>{detail.data.template.name}</strong>, version {detail.data.template.version ?? "—"}{detail.data.template.current_version && detail.data.template.version !== detail.data.template.current_version ? <span className="text-foreground-600"> (the document in use today is version {detail.data.template.current_version}; this one keeps its own)</span> : null}.</p> : null}
        <div><p className="font-semibold">Stored files</p><ul className="list-disc space-y-1 pl-5 text-xs">
          {[["Original", detail.data.original_fingerprint], ["Signed copy", detail.data.signed_fingerprint], ["Signing certificate", detail.data.certificate_fingerprint]].filter(([, h]) => h).map(([l, h]) => <li key={l}>{l}: fingerprint <span className="break-all font-mono">{h}</span></li>)}
          {!detail.data.original_fingerprint && !detail.data.signed_fingerprint ? <li>No file fingerprint is kept for this document.</li> : null}</ul></div>
        {detail.data.studio ? <div data-testid="register-detail-studio"><p className="font-semibold">Document Studio version</p>
          <p>{detail.data.studio.name} <span className="font-mono">{detail.data.studio.number}</span></p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">{detail.data.studio.parts.map((p, i) => <li key={i}><span className="capitalize">{p.role.replace(/^override_/, "").replace(/_/g, " ")}</span>: {p.name} <span className="font-mono">{p.number}</span></li>)}{!detail.data.studio.parts.length ? <li>It uses no other part.</li> : null}</ul>
          {/* // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): Document Studio screens for the six finishing items (fixed rules STUDIO-FINISH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
          {detail.data.studio.compliance.length ? <><p className="mt-2 font-semibold">Compliance record of that version</p><ul className="list-disc space-y-0.5 pl-5 text-xs">{detail.data.studio.compliance.map((c, i) => <li key={i}>{c.title} ({c.source}, {c.reference}, version {c.source_version}): <strong>{c.status.replace(/_/g, " ")}</strong></li>)}</ul></> : null}
        </div> : detail.data.parts?.length ? <div><p className="font-semibold">Exact versions used</p><ul className="list-disc pl-5 text-xs">{detail.data.parts.map((p, i) => <li key={i}>{p.role}: {p.name} <span className="font-mono">{p.number}</span></li>)}</ul></div>
          : <p className="text-xs text-foreground-600" data-testid="register-detail-nostudio">This document was not made from a Document Studio version, so there is no part-by-part record: its template version and stored files above are what is kept.</p>}
      </div>}
    </Drawer> : null}
  </Card>;
}
