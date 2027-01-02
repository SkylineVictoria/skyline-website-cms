// POLICY-STEPS: the Variables step of a new policy: the details that change per document, found in the text.
// rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the variables of a new policy; display only.
import { useEffect, useState } from "react";
import { loadCatalogue } from "@/lib/studioTemplates";
import type { StudioContent, StudioVersion } from "@/lib/studioApi";
import { LetterheadPreview } from "./StudioContent";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import type { DataSource } from "@/lib/studioAssembly";

const tokens = (html: string) => [...new Set([...html.matchAll(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi)].map((m) => m[1]))];
const words = (k: string) => k.replace(/[._]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const day = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Melbourne" });
/** A sample value for the preview: the catalogue's sample, else one made from the name (dates, the college, the policy). */
function sampleFor(k: string, c: DataSource | undefined, org: string, name: string, next: string): string {
  if (c?.sample) return c.sample;
  if (/organisation|college|rto_name/.test(k)) return org || "Skyline Institute of Technology";
  if (/next.*(review|date)/.test(k)) { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return day(d); }
  if (/date|reviewed|effective|approved_on/.test(k)) return day(new Date());
  if (/policy_(title|name)|document_title/.test(k)) return name;
  if (/version/.test(k)) return next;
  return words(k);
}

// POLICY-VARIABLES (owner 2026-12-28: "show preview, don't mark variable as fixed, u fill it up, we use it for system"): variables stay
// variables (the system fills them); the step shows each one and a preview with sample values filled in.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export default function PolicyVariables({ html, name, version = "1.0.0.0", organisation, letterhead, versions = [] }: { html: string; name: string; /** the number it will be published with */ version?: string; organisation?: string; /** the letterhead in use (published version content) */ letterhead?: StudioContent; versions?: StudioVersion[] }) {
  const [cat, setCat] = useState<DataSource[]>([]);
  useEffect(() => { void loadCatalogue().then(setCat).catch(() => setCat([])); }, []);
  const list = tokens(html);
  const from = (k: string) => cat.find((c) => c.key === k || c.key.replace(/[^a-z0-9]+/g, "_") === k);
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] ?? ch);
  const preview = sanitizeRichHtml(html).replace(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi, (_m, k: string) => `<mark class="rounded bg-amber-100 px-0.5">${esc(sampleFor(k, from(k), organisation ?? "", name, version))}</mark>`);
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  return <div className="space-y-3 text-sm" data-testid="policy-variables">
    {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
    <p className="text-foreground-700">The system fills these in each time the policy is used. Below is how it reads with sample values (marked in yellow).</p>
    {list.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200">{list.map((k) => { const c = from(k); return <li key={k} className="flex flex-wrap items-center gap-3 px-3 py-2">
      <span className="font-mono text-xs">{`{{${k}}}`}</span><span className="flex-1">{c?.label ?? words(k)}</span>
      <span className="text-xs text-foreground-500">e.g. {sampleFor(k, c, organisation ?? "", name, version)}</span>
      <span className="text-xs text-foreground-500">{c?.key.startsWith("compliance.") ? "Filled in from Compliance, Rules" : c ? "Filled in from the records" : "Filled in by the system"}</span></li>; })}</ul>
      // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
      : <p className="text-foreground-500">No variables: the policy reads the same everywhere.</p>}
    <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{letterhead ? "How it will look on the letterhead in use" : "How it will read"}</p>
    {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
    {letterhead ? <div data-testid="policy-preview"><LetterheadPreview content={letterhead} versions={versions} body={preview} /></div>
      // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
      : <div className="studio-html prose prose-sm max-w-none rounded-md border border-background-200 bg-white p-4" data-testid="policy-preview" dangerouslySetInnerHTML={{ __html: preview }} />}
  </div>;
}
