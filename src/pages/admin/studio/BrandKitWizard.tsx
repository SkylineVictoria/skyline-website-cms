// WIZARD-FRAMEWORK (owner 2026-12-26; BRAND-KIT-PICKER 2026-12-28): a brand kit is picked from three built from the parts in
// use, named by the system and sent for approval. Built on the shared wizard frame; answers are kept until the draft is made.
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the brand kit wizard (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import { LetterheadPreview } from "./StudioContent";
import { byNumber, freeName, numberOf, studio, type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

type Slot = "logo" | "colours" | "font" | "header" | "footer" | "letterhead" | "language";
const SLOT_KIND: Record<Slot, StudioKind> = { logo: "logo", colours: "brand_colour", font: "font", header: "header", footer: "footer", letterhead: "letterhead", language: "language_profile" };
const SLOT_LABEL: Record<Slot, string> = { logo: "Logo", colours: "Colours", font: "Font", header: "Header", footer: "Footer", letterhead: "Letterhead", language: "Language" };

export default function BrandKitWizard({ items, versions, onClose, onMade }: { items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const [a, set, clear, resumed] = useWizardDraft("studio-brand-kit", { name: "", parts: {} as Partial<Record<Slot, Ref>> });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const chosen = (Object.keys(a.parts) as Slot[]).filter((k) => a.parts[k]);
  const kitName = freeName(items, "brand_kit");
  const finish = async () => {
    setBusy(true); setError("");
    try {
      // the system names it (the next free "Brand kit n")
      const r = await studio<{ item: string }>("create", { kind: "brand_kit", name: kitName, description: "Made with the brand kit wizard.", content: a.parts as StudioContent });
      await studio("submit", { item: r.item, note: "Sent from the wizard" });
      clear();
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "The brand kit could not be made."); } finally { setBusy(false); }
  };
  // BRAND-KIT-PICKER (owner 2026-12-28: "brandkit is also using old style change to new one plz no manual selection"): three ready
  // kits, each with the logo, header, footer, letterhead and language in use, in a different colour set and font; "Next 3" shows more.
  // rule-policy: technical brand-kit-picker 2026-12-28 owner (LOGO-WIZARD): a new brand kit is picked from three built from the parts in use; display only, the server checks every version.
  const top = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0];
  const inUse = (k: StudioKind): Ref | undefined => {
    // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step.
    const own = items.filter((i) => i.kind === k && i.status === "active" && top(i.id));
    // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step.
    const it = own.find((i) => i.is_default) ?? [...own].sort((x, y) => top(y.id).created_at.localeCompare(top(x.id).created_at))[0];
    return it ? { item: it.id, version: top(it.id).id, mode: "follow" } as Ref : undefined;
  };
  const options = (() => {
    const base: Partial<Record<Slot, Ref>> = {};
    for (const slot of ["logo", "header", "footer", "letterhead", "language"] as Slot[]) { const r = inUse(SLOT_KIND[slot]); if (r) base[slot] = r; }
    // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step.
    const colours = items.filter((i) => i.kind === "brand_colour" && i.status === "active" && top(i.id));
    // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step.
    const fonts = items.filter((i) => i.kind === "font" && i.status === "active" && top(i.id));
    const out: Array<{ name: string; parts: Partial<Record<Slot, Ref>> }> = [];
    const nc = Math.max(colours.length, 1), nf = Math.max(fonts.length, 1);
    for (let k = 0; k < nc * nf; k++) {
      const c = colours[k % nc]; const f = fonts[Math.floor(k / nc) % nf];
      out.push({ name: [c?.name, f?.name].filter(Boolean).join(" · ") || "The parts in use", parts: { ...base,
        ...(c ? { colours: { item: c.id, version: top(c.id).id, mode: "follow" } as Ref } : {}), ...(f ? { font: { item: f.id, version: top(f.id).id, mode: "follow" } as Ref } : {}) } });
    }
    return out;
  })();
  const shown = options.length ? [0, 1, 2].map((k) => options[(round * 3 + k) % options.length]).filter((o, k, all) => all.indexOf(o) === k) : [];
  const same = (p: Partial<Record<Slot, Ref>>) => JSON.stringify([p.colours?.item, p.font?.item, p.letterhead?.item]) === JSON.stringify([a.parts.colours?.item, a.parts.font?.item, a.parts.letterhead?.item]);
  const swatches = (r?: Ref) => { const v = r ? versions.find((x) => x.id === r.version) : undefined; const cs = v?.content.colours;
    return Array.isArray(cs) ? <div className="flex gap-1">{cs.map((x, n) => <span key={n} className="h-3 flex-1 rounded-sm border border-background-200" style={{ background: x.hex }} />)}</div> : null; };
  const steps: WizardStep[] = [
    { id: "pick", title: "Pick", needs: chosen.length ? undefined : "Click a brand kit", body: <div className="space-y-3" data-testid="kit-picker">
      <p className="text-sm text-foreground-700">Click the brand kit you want. Each uses the logo, header, footer and letterhead in use.</p>
      <div className="grid gap-3 sm:grid-cols-3">{shown.map((o) => { const on = chosen.length > 0 && same(o.parts);
        return <button key={o.name} type="button" onClick={() => set({ parts: o.parts })} data-testid="kit-option"
          className={`space-y-1 rounded-md border bg-white p-2 text-left text-xs ${on ? "border-purple-600 ring-2 ring-purple-200" : "border-background-200 hover:border-purple-400"}`}>
          <LetterheadPreview content={{ ...((o.parts.letterhead ? versions.find((v) => v.id === o.parts.letterhead!.version)?.content : undefined) ?? {}), ...(o.parts.colours ? { colours: o.parts.colours } : {}) } as StudioContent} versions={versions} />
          {swatches(o.parts.colours)}
          <span className="block truncate text-foreground-700">{on ? "✓ Picked" : o.name}</span></button>; })}</div>
      {options.length > 3 ? <button type="button" className="inline-flex items-center gap-1 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800" onClick={() => setRound((r) => r + 1)} data-testid="kit-next">
        <i className="ri-refresh-line" aria-hidden="true" />Next 3</button> : null}
    </div> },
    { id: "review", title: "Review", needs: chosen.length ? undefined : "Click a brand kit", body: <div className="space-y-2 text-sm" data-testid="kit-review">
      {/* // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step. */}
      <p className="font-medium">“{kitName}” will be sent for approval with:</p>
      <ul className="list-disc space-y-1 pl-5">{chosen.map((slot) => { const r = a.parts[slot]!; const v = versions.find((x) => x.id === r.version); return <li key={slot}>{SLOT_LABEL[slot]}: <strong>{items.find((i) => i.id === r.item)?.name}</strong> {v ? <span className="font-mono text-xs">{numberOf(v)}</span> : null}</li>; })}</ul>
      {/* // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step. */}
      <p className="text-xs text-foreground-600">Approving it and making it the one in use moves everything that uses the old brand kit to it.</p></div> },
  ];
  return <Drawer title="New brand kit" onClose={onClose} testId="brand-kit-wizard">
    {/* // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one of each brand part in use, picked from three ready ones, never edited; the server checks every step. */}
    <Wizard steps={steps} finishLabel="Make it and send for approval" busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950">You started this earlier: your answers are back.</p> : null} />
  </Drawer>;
}
