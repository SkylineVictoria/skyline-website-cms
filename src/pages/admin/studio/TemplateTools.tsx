// STUDIO-FINISH (owner 2026-12-26): two helpers of the document editor.
//   * VariableChips: the text of a block as a reader sees it, each variable shown by its name on a chip (never the {{code}}).
//   * ConditionTester: try values and see which sections of the document would print, before anything is approved.
// rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): editor helpers (display only; fixed rules STUDIO-FINISH).
import { useMemo, useState } from "react";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import { conditionVars, evalCond, isHelper, type Block, type TemplateContent, type Variable } from "@/lib/studioAssembly";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
const HELPER: Record<string, string> = { "#each courses": "Repeats for each course ▸", "#each other_fees": "Repeats for each other fee ▸", "/each": "◂ end of the repeat", "#if multiple_courses": "Only with more than one course ▸", "#if gst": "Only when GST applies ▸", "#if discount": "Only with a discount ▸", "/if": "◂ end" };

/** The block's text with every variable on a chip that carries its plain name. */
export function VariableChips({ html, vars }: { html: string; vars: Variable[] }) {
  const out = useMemo(() => sanitizeRichHtml(html).replace(/\{\{\s*([^{}|]{1,80}?)\s*(\|[^{}]{0,40})?\}\}/g, (_w, raw: string) => {
    const k = raw.trim().toLowerCase();
    if (isHelper(k)) return `<span class="mx-0.5 rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-medium text-purple-900">${esc(HELPER[k] ?? k)}</span>`;
    const v = vars.find((x) => x.key === k);
    return `<span class="mx-0.5 rounded-full px-2 py-0.5 text-xs font-medium ${v ? "bg-primary-100 text-primary-900" : "bg-red-100 text-red-900"}">${esc(v ? v.label : `${k} (not a variable yet)`)}</span>`;
  }), [html, vars]);
  if (!/\{\{/.test(html)) return null;
  return <div className="rounded-md border border-background-200 bg-white p-3" data-testid="studio-chips">
    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">How it reads (each detail shown by its name)</p>
    <div className="studio-html prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: out }} />
  </div>;
}

/** Try values for the variables the conditions use, and see which sections print. */
export function ConditionTester({ content, blockName }: { content: TemplateContent; blockName: (b: Block) => string }) {
  const blocks = useMemo(() => content.blocks ?? [], [content.blocks]);
  const vars = useMemo(() => content.variables ?? [], [content.variables]);
  const used = useMemo(() => { const ids = new Set(blocks.flatMap((b) => (b.when ? conditionVars(b.when) : []))); return vars.filter((v) => ids.has(v.id)); }, [blocks, vars]);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  if (!blocks.some((b) => b.when)) return null;
  const byId = new Map(vars.map((v) => [v.id, v]));
  // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): ready-made cases to try the conditions with; display only.
  const scenarios: Array<[string, Record<string, string>]> = [["Everything empty", {}], ["Everything Yes / filled", Object.fromEntries(used.map((v) => [v.key, v.type === "boolean" ? "true" : v.type === "number" || v.type === "currency" ? "1" : "yes"]))]];
  return <section className="rounded-md border border-purple-200 bg-purple-50/50 p-3 text-sm" data-testid="studio-condition-test">
    <button type="button" className="flex w-full items-center gap-2 font-semibold text-purple-950" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="studio-condition-test-open"><i className="ri-flask-line" aria-hidden="true" />Test the conditions<i className={`ml-auto ${open ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"}`} aria-hidden="true" /></button>
    {open ? <div className="mt-2 space-y-2">
      <p className="text-xs text-purple-950">Type sample values and see which sections would print. Nothing is saved.</p>
      <div className="flex flex-wrap gap-1.5">{scenarios.map(([label, v]) => <button key={label} type="button" className="rounded-full border border-purple-300 bg-white px-2.5 py-0.5 text-xs" onClick={() => setVals(v)}>{label}</button>)}</div>
      <div className="grid gap-2 sm:grid-cols-2">{used.map((v) => <label key={v.id} className="text-xs text-foreground-700">{v.label}
        {v.type === "boolean" ? <select className="mt-1 block w-full rounded-md border border-background-300 px-2 py-1 text-sm" value={vals[v.key] ?? ""} onChange={(e) => setVals({ ...vals, [v.key]: e.target.value })} data-testid={`condition-value-${v.key}`}><option value="">Empty</option><option value="true">Yes</option><option value="false">No</option></select>
          : <input className="mt-1 block w-full rounded-md border border-background-300 px-2 py-1 text-sm" value={vals[v.key] ?? ""} onChange={(e) => setVals({ ...vals, [v.key]: e.target.value })} data-testid={`condition-value-${v.key}`} />}</label>)}</div>
      <ol className="divide-y divide-background-200 rounded-md border border-background-200 bg-white">{blocks.map((b, i) => { const shown = evalCond(b.when, vals, byId);
        return <li key={i} className="flex items-center gap-2 px-3 py-1.5 text-xs" data-testid="condition-result"><span className="text-foreground-500">{i + 1}.</span><span className="flex-1">{blockName(b)}</span>
          {b.when ? <span className={`rounded-full px-2 py-0.5 font-semibold ${shown ? "bg-green-100 text-green-900" : "bg-background-200 text-foreground-600"}`}>{shown ? "Prints" : "Left out"}</span> : <span className="text-foreground-400">Always prints</span>}</li>; })}</ol>
    </div> : null}
  </section>;
}
