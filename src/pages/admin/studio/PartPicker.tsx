// PART-PICKER (owner 2026-12-28: "fix clutter plz give 3 option with logo which we selected and allow to create new 3 to select"):
// a new header or footer is picked from three designs drawn from the brand, each shown with the logo in use, like the logo wizard.
// "Next 3" draws three more; a line of text asks the AI for three to match it. Nothing else is on the step.
// rule-policy: technical part-picker 2026-12-28 owner (LOGO-WIZARD): a new header or footer is picked from three designs shown with the logo in use; display only, the server checks every version.
import { useEffect, useRef, useState } from "react";
import { designedParts, aiWrite, type HtmlOption } from "@/lib/studioAi";
import { forPreview } from "@/lib/studioDesign";
import { byNumber, type StudioContent, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { Picture } from "./StudioContent";

export default function PartPicker({ kind, value, onChange, items, versions }: {
  kind: "header" | "footer"; value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[];
}) {
  const [options, setOptions] = useState<HtmlOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [text, setText] = useState("");
  const round = useRef(0);
  const pool = useRef<HtmlOption[]>([]);
  // the logo in use: the default logo, as it prints
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  const logo = items.find((i) => i.kind === "logo" && i.is_default && i.status === "active");
  const logoPath = logo ? versions.filter((v) => v.item_id === logo.id && v.state === "published").sort(byNumber)[0]?.content.file?.path : undefined;
  const one = kind === "header" ? "header" : "footer";
  // HEADER-HOLDS-LOGO (owner 2026-12-28: "it uses logo in header"): a header links the logo in use ("use the one in use"), so a new
  // logo gives the header its second digit and moves up from there
  const logoV = logo ? versions.filter((v) => v.item_id === logo.id && v.state === "published").sort(byNumber)[0] : undefined;
  const withLogo = (html: string): StudioContent => ({ ...value, html, ...(kind === "header" && logo && logoV ? { parts: [{ role: "logo", item: logo.id, version: logoV.id, mode: "inherit" }] } : {}) } as StudioContent);

  const next = async (ask?: string) => {
    setBusy(true); setFailed("");
    try {
      if (ask) { setOptions((await aiWrite(kind, `${ask}. A ${one} for a printed letterhead; the logo is placed separately.`, value.html ?? "")).slice(0, 3)); return; }
      // three new ones each time, never the ones already shown
      while (pool.current.length < 3 && round.current < 12) { round.current += 1; pool.current.push(...(await designedParts(kind, round.current))); }
      setOptions(pool.current.splice(0, 3));
    } catch (e) { setFailed(e instanceof Error ? e.message : `The ${one}s could not be made.`); } finally { setBusy(false); }
  };
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; void next(); } });

  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  if (busy && !options.length && !failed) return <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 text-sm text-foreground-600" role="status" data-testid="part-picker">
    <i className="ri-loader-4-line animate-spin text-2xl text-purple-700" aria-hidden="true" />Designing 3 {one}s with your logo…</div>;

  const card = (o: HtmlOption, k: number) => { const on = (value.html ?? "") === o.html;
    return <button key={k} type="button" disabled={busy} onClick={() => onChange(withLogo(o.html))} data-testid="part-option"
      className={`block w-full rounded-md border bg-white p-3 text-left disabled:opacity-60 ${on ? "border-purple-600 ring-2 ring-purple-200" : "border-background-200 hover:border-purple-400"}`}>
      <div className={`flex items-start gap-3 text-[11px] ${kind === "footer" ? "border-t border-background-200 pt-2" : "border-b border-background-200 pb-2"}`}>
        {kind === "header" && logoPath ? <Picture path={logoPath} alt="Logo" className="h-10 w-auto shrink-0" /> : null}
        <div className="studio-html min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: forPreview(o.html) }} /></div>
      <span className="mt-1 block text-xs text-foreground-600">{on ? "✓ Picked" : o.name}</span></button>; };

  return <div className="space-y-3" data-testid="part-picker">
    <p className="text-sm text-foreground-700">Click the {one} you want{kind === "header" && logo ? <> (each holds {logo.name}, the logo in use)</> : null}.</p>
    <div className="space-y-2">{options.map(card)}</div>
    {failed ? <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">{failed}</p> : null}
    <div className="flex gap-2">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <input className="block min-w-0 flex-1 rounded-md border border-purple-200 bg-white px-3 py-2 text-sm" maxLength={300} value={text} placeholder="Want something else? e.g. phone and email on the right, smaller text"
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !busy) void next(text.trim() || undefined); }} data-testid="part-ask" />
      <button type="button" className="inline-flex items-center gap-1 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50" disabled={busy} onClick={() => void next(text.trim() || undefined)} data-testid="part-next">
        {busy ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" />Designing…</> : <><i className="ri-sparkling-2-line" aria-hidden="true" />Next 3</>}</button>
    </div>
  </div>;
}
