// LETTERHEAD-PICKER (owner 2026-12-28: "same things apply for footer letter head"; "fix all plz this is still old one"): a new
// letterhead is picked from three ready ones, each built from the logo, header and footer in use with a different colour set and
// page layout. "Next 3" shows three more. Nothing else is on the step.
// rule-policy: technical letterhead-picker 2026-12-28 owner (LOGO-WIZARD): a new letterhead is picked from three built from the parts in use; display only, the server checks every version.
import { useMemo, useState } from "react";
import { PAGE_PRESETS } from "@/lib/studioAi";
import { byNumber, headerLogo, type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { LetterheadPreview } from "./StudioContent";

export default function LetterheadPicker({ value, onChange, items, versions }: {
  value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[];
}) {
  const [round, setRound] = useState(0);
  const top = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0];
  // the one in use of a kind: the default, else the newest published
  const inUse = (k: StudioKind): Ref | undefined => {
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    const own = items.filter((i) => i.kind === k && i.status === "active" && top(i.id));
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    const it = own.find((i) => i.is_default) ?? [...own].sort((a, b) => top(b.id).created_at.localeCompare(top(a.id).created_at))[0];
    return it ? { item: it.id, version: top(it.id).id, mode: "follow" } as Ref : undefined;
  };
  const options = useMemo(() => {
    const header = inUse("header");
    const holds = header ? headerLogo(versions.find((v) => v.id === header.version)?.content) : undefined;
    // the logo comes through the header when the header holds it (logo → header → letterhead)
    const base = { ...(holds ? {} : { logo: inUse("logo") }), header, footer: inUse("footer") };
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    const colours = items.filter((i) => i.kind === "brand_colour" && i.status === "active" && top(i.id));
    const pages = PAGE_PRESETS.filter((p) => p.page.orientation === "portrait");
    const out: Array<{ name: string; content: StudioContent }> = [];
    const n = Math.max(colours.length, 1) * pages.length;
    for (let k = 0; k < n; k++) {
      const c = colours.length ? colours[k % colours.length] : undefined;
      const p = pages[Math.floor(k / Math.max(colours.length, 1)) % pages.length];
      out.push({ name: [c?.name, p.name].filter(Boolean).join(" · "),
        content: { ...value, ...base, ...(c ? { colours: { item: c.id, version: top(c.id).id, mode: "follow" } } : {}), page: p.page } as StudioContent });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, versions]);
  const shown = options.length ? [0, 1, 2].map((k) => options[(round * 3 + k) % options.length]).filter((o, k, all) => all.indexOf(o) === k) : [];
  const same = (c: StudioContent) => JSON.stringify([c.colours, c.page]) === JSON.stringify([value.colours, value.page]);
  return <div className="space-y-3" data-testid="letterhead-picker">
    <p className="text-sm text-foreground-700">Click the letterhead you want. Each uses the logo, header and footer in use.</p>
    <div className="grid gap-3 sm:grid-cols-3">{shown.map((o) => { const on = same(o.content) && Boolean(value.logo || value.header);
      return <button key={o.name} type="button" onClick={() => onChange(o.content)} data-testid="letterhead-option"
        className={`space-y-1 rounded-md border bg-white p-2 text-left text-xs ${on ? "border-purple-600 ring-2 ring-purple-200" : "border-background-200 hover:border-purple-400"}`}>
        <LetterheadPreview content={o.content} versions={versions} />
        <span className="block truncate text-foreground-700">{on ? "✓ Picked" : o.name}</span></button>; })}</div>
    {options.length > 3 ? <button type="button" className="inline-flex items-center gap-1 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800" onClick={() => setRound((r) => r + 1)} data-testid="letterhead-next">
      <i className="ri-refresh-line" aria-hidden="true" />Next 3</button> : null}
  </div>;
}
