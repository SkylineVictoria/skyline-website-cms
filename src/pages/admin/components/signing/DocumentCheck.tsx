import { useEffect, useState } from "react";
import { Badge } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import type { SigningTemplate } from "@/lib/signingApi";
import { documentFindings } from "@/lib/documentFindings";

// DOCUMENT-CENTRE (owner 2026-12-24, the versioning brief's "Compliance checks"): what needs attention in the documents, worked
// out from the documents themselves. Each finding names the document (click to open its drawer) and what to do. Read-only.
// rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only checks of the documents; no configurable value.

export default function DocumentCheck({ templates, inUse, onOpen }: { templates: SigningTemplate[] | null; inUse: (t: SigningTemplate) => boolean; onOpen: (id: string) => void }) {
  const [kept, setKept] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
    void supabase.rpc("kept_files_recent", { p_limit: 1000 }).then(({ data }) => { if (live && Array.isArray(data)) setKept(data.length); });
    return () => { live = false; };
  }, []);
  if (!templates) return <p className="text-sm text-foreground-500">Checking the documents…</p>;
  const findings = documentFindings(templates, inUse);
  const fix = findings.filter((f) => f.level === "fix").length;
  return (
    <div className="space-y-4" data-testid="document-check">
      <div className="grid gap-3 sm:grid-cols-4">
        {/* // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value. */}
        {([["Documents", templates.filter((t) => t.status === "active").length], ["In use", templates.filter(inUse).length], ["To fix", fix], ["Kept earlier files", kept ?? "…"]] as const).map(([label, n]) => (
          <div key={label} className="rounded-lg border border-background-200 bg-white px-4 py-3"><p className="text-xs text-foreground-600">{label}</p><p className="text-2xl font-bold text-foreground-950">{n}</p></div>
        ))}
      </div>
      {!findings.length ? <p className="rounded-lg border border-secondary-200 bg-secondary-50 px-4 py-3 text-sm text-secondary-900">Every document is ready: nothing needs attention.</p> : (
        <ul className="divide-y divide-background-200 rounded-lg border border-background-200 bg-white">
          {findings.map((f, i) => (
            <li key={i} className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid="document-finding">
              <Badge tone={f.level === "fix" ? "warn" : "muted"}>{f.level === "fix" ? "Fix" : "Check"}</Badge>
              <div className="min-w-0 flex-1">
                {f.doc ? <button type="button" className="text-left text-sm font-semibold text-foreground-950 hover:underline" onClick={() => onOpen(f.doc!.id)}>{f.doc.name}</button> : null}
                <p className="text-sm text-foreground-800">{f.text}</p>
                <p className="text-xs text-foreground-600">{f.todo}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
