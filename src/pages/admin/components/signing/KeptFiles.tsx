import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";

// DOCUMENT-CENTRE + KEEP-REPLACED-FILES (owner 2026-12-24): Documents › Kept files lists every earlier file that a new upload
// replaced (newest first) with the record it belongs to; Open shows the file. Read-only: the list can never be changed.
// rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only list of kept files; no configurable value.
// rules-register: none (read-only screens; the rules are KEEP-REPLACED-FILES and DOCUMENT-VERSIONS)

interface Kept { id: number; bucket: string; path: string; source: string; reason: string; ref: string | null; keptAt: string }

const SOURCE: Record<string, { label: string; record: (ref: string) => string | null }> = {
  staff_offer: { label: "Staff offer", record: (r) => `/admin/staff/employees/${r}` },
  staff_offer_letter: { label: "Staff offer letter", record: (r) => `/admin/staff/employees/${r}` },
  candidate_file: { label: "Candidate resume or cover letter", record: (r) => `/admin/staff/employees/${r}` },
  onboarding_document: { label: "Staff onboarding document", record: (r) => `/admin/staff/employees/${r}` },
  guest_upload: { label: "Application document (upload link)", record: (r) => `/admin/applications/${r}` },
  draft_document_removed: { label: "Document taken off a draft application", record: (r) => `/admin/applications/${r}` },
  axcelerate_import: { label: "aXcelerate document", record: (r) => `/admin/students/${r}` },
};
const UUID = /^[0-9a-f-]{36}$/i;
// rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });

export default function KeptFiles() {
  const [list, setList] = useState<Kept[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);
  const load = useCallback(async () => {
    // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
    const { data, error: e } = await supabase.rpc("kept_files_recent", { p_limit: 500 });
    if (e) { setError(e.message); setList([]); return; }
    setError(""); setList((data as Kept[] | null) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const open = async (k: Kept) => {
    setBusy(k.id); setError("");
    const { data, error: e } = await supabase.storage.from(k.bucket).createSignedUrl(k.path, 300);
    setBusy(0);
    if (e || !data?.signedUrl) { setError("The file could not be opened."); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  };
  if (list === null) return <p className="text-sm text-foreground-500">Loading…</p>;
  return (
    <div className="space-y-3" data-testid="kept-files">
      {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {!list.length ? <p className="rounded-lg border border-background-200 bg-white px-4 py-3 text-sm text-foreground-600">No file has been replaced since files started being kept (24 Dec 2026).</p> : (
        <div className="overflow-x-auto rounded-lg border border-background-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-background-50 text-xs uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">File</th><th className="px-3 py-2">What it was</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">Kept</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-background-200">
              {list.map((k) => {
                const src = SOURCE[k.source];
                const record = k.ref && UUID.test(k.ref) && src ? src.record(k.ref) : null;
                return (
                  <tr key={k.id} data-testid="kept-file-row">
                    <td className="max-w-xs truncate px-3 py-2 font-medium text-foreground-900" title={k.path}>{k.path.split("/").pop()}</td>
                    <td className="px-3 py-2 text-foreground-700">{src?.label ?? k.source}{k.reason !== "replaced" ? ` · ${k.reason}` : ""}</td>
                    <td className="px-3 py-2">{record ? <Link className="text-primary-700 underline" to={record}>Open record</Link> : <span className="text-foreground-500">—</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-foreground-600">{when(k.keptAt)}</td>
                    <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => void open(k)}>Open file</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
