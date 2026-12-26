// DOCUMENTS-REGISTER (owner 2026-12-26): one list of every document made, wherever it was made (signing requests, Letters of Offer,
// CoE / VoE, staff offers, Document Studio). It reads the records each area already keeps; opening a row opens the record it belongs to.
// rule-policy: technical documents-register 2026-12-26 owner (DOCUMENTS-REGISTER): the register screen; display only (fixed rules DOCUMENTS-REGISTER).
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Card } from "@/pages/admin/components/ui";
import HowTo from "@/components/ui/HowTo";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";

interface Row { source: "signing" | "offer" | "coe" | "staff_offer" | "studio"; id: string; title: string; subject: string | null; subject_kind: string; subject_id: string | null; status: Status; detail: string; issued_at: string | null; signed_at: string | null; version: string; reference: string | null; hash: string }
type Status = "issued" | "awaiting_signature" | "signed" | "superseded" | "failed" | "draft";
const STATUS: Record<Status, { label: string; tone: string }> = {
  issued: { label: "Issued", tone: "bg-sky-100 text-sky-900" }, awaiting_signature: { label: "Awaiting signature", tone: "bg-amber-100 text-amber-900" }, signed: { label: "Signed", tone: "bg-green-100 text-green-900" },
  superseded: { label: "Superseded or closed", tone: "bg-background-200 text-foreground-700" }, failed: { label: "Failed to send", tone: "bg-red-100 text-red-900" }, draft: { label: "Not sent yet", tone: "bg-background-100 text-foreground-700" },
};
const SOURCE: Record<Row["source"], string> = { signing: "Documents & Signatures", offer: "Letter of Offer", coe: "CoE / VoE", staff_offer: "Staff offer", studio: "Document Studio" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Melbourne" }) : "—");

export default function DocumentsRegister({ onStudio }: { onStudio: () => void }) {
  const [, setParams] = useSearchParams();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status | "">("");
  const [source, setSource] = useState<Row["source"] | "">("");
  const [error, setError] = useState("");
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
        <td className="px-3 py-2 text-right">{canOpen(r) ? <button type="button" className="text-sm text-primary-700 underline" onClick={() => open(r)} data-testid="register-open">Open</button> : <span className="text-xs text-foreground-400" title="This one is opened from Documents & Signatures">In Documents &amp; Signatures</span>}</td>
      </tr>)}</tbody></table></div>
      : <p className="text-sm text-foreground-500" data-testid="register-empty">{q || status || source ? "Nothing matches." : "No documents have been made yet."}</p>}
  </div></Card>;
}
