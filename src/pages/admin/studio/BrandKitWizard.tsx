// WIZARD-FRAMEWORK (owner 2026-12-26): the guided way to make a brand kit: name it, pick each part once (the default is offered
// first), review, and it is made as a draft to approve. Built on the shared wizard frame; answers are kept until the draft is made.
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the brand kit wizard (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import { LetterheadPreview, RefPicker } from "./StudioContent";
import { KIND_LABEL, numberOf, studio, type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

type Slot = "logo" | "colours" | "font" | "header" | "footer" | "letterhead" | "language";
const SLOT_KIND: Record<Slot, StudioKind> = { logo: "logo", colours: "brand_colour", font: "font", header: "header", footer: "footer", letterhead: "letterhead", language: "language_profile" };
const SLOT_LABEL: Record<Slot, string> = { logo: "Logo", colours: "Colours", font: "Font", header: "Header", footer: "Footer", letterhead: "Letterhead", language: "Language" };
const STEPS: Array<{ id: string; title: string; slots: Slot[]; hint: string }> = [
  { id: "logo", title: "Logo", slots: ["logo"], hint: "The logo documents in this kit print." },
  { id: "colours", title: "Colours and font", slots: ["colours", "font"], hint: "The brand colours and the font of this kit." },
  { id: "pages", title: "Header and footer", slots: ["header", "footer", "letterhead"], hint: "The header, footer and letterhead documents in this kit use." },
  { id: "language", title: "Language", slots: ["language"], hint: "The language and writing style Logi and documents follow." },
];

export default function BrandKitWizard({ items, versions, onClose, onMade }: { items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const [a, set, clear, resumed] = useWizardDraft("studio-brand-kit", { name: "", parts: {} as Partial<Record<Slot, Ref>> });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pick = (slot: Slot, r: Ref | undefined) => { const parts = { ...a.parts }; if (r) parts[slot] = r; else delete parts[slot]; set({ parts }); };
  const chosen = (Object.keys(a.parts) as Slot[]).filter((k) => a.parts[k]);
  const lh = a.parts.letterhead ? versions.find((v) => v.id === a.parts.letterhead!.version)?.content : undefined;
  const finish = async () => {
    setBusy(true); setError("");
    try {
      const r = await studio<{ item: string }>("create", { kind: "brand_kit", name: a.name.trim(), description: "Made with the brand kit wizard.", content: a.parts as StudioContent });
      clear();
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "The brand kit could not be made."); } finally { setBusy(false); }
  };
  const steps: WizardStep[] = [
    { id: "name", title: "Name", needs: a.name.trim().length < 2 ? "Give the brand kit a name" : undefined, body: <>
      <p className="text-sm text-foreground-700">A brand kit groups the look of your documents, so a document picks one kit instead of a logo, colours, header and footer each time.</p>
      <label className="block text-sm font-medium">Name<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={a.name} maxLength={120} placeholder="e.g. Standard brand" onChange={(e) => set({ name: e.target.value })} data-testid="kit-name" /></label></> },
    ...STEPS.map((st) => ({ id: st.id, title: st.title, body: <div className="space-y-3" data-testid={`kit-step-${st.id}`}>
      <p className="text-sm text-foreground-700">{st.hint} Each one is optional; only published ones can be picked.</p>
      {st.slots.map((slot) => <RefPicker key={slot} label={SLOT_LABEL[slot]} kind={SLOT_KIND[slot]} value={a.parts[slot]} onChange={(r) => pick(slot, r)} items={items} versions={versions} optional />)}
    </div> })),
    { id: "review", title: "Review", needs: chosen.length ? undefined : "Pick at least one part (a logo, colours or a font)", body: <div className="grid gap-4 lg:grid-cols-[1fr_16rem]" data-testid="kit-review">
      <div className="space-y-2 text-sm"><p className="font-medium">“{a.name || "—"}” will be made as a draft with:</p>
        <ul className="list-disc space-y-1 pl-5">{chosen.map((slot) => { const r = a.parts[slot]!; const v = versions.find((x) => x.id === r.version); return <li key={slot}>{SLOT_LABEL[slot]}: <strong>{items.find((i) => i.id === r.item)?.name}</strong> {v ? <span className="font-mono text-xs">{numberOf(v)}</span> : null}{r.mode === "inherit" ? " (the default)" : r.mode === "pin" ? " (pinned)" : ""}</li>; })}
          {!chosen.length ? <li className="text-amber-800">Nothing picked yet.</li> : null}</ul>
        <p className="text-xs text-foreground-600">It opens as a draft {KIND_LABEL.brand_kit.one.toLowerCase()}: send it for approval, then make it the default under Relationships if you want documents to use it.</p></div>
      <div><p className="mb-1 text-xs font-semibold text-foreground-600">Preview</p><LetterheadPreview content={(lh ?? a.parts) as StudioContent} versions={versions} /></div>
    </div> },
  ];
  return <Drawer title="New brand kit" onClose={onClose} testId="brand-kit-wizard">
    <Wizard steps={steps} finishLabel="Make the brand kit" busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950">You started this earlier: your answers are back.</p> : null} />
  </Drawer>;
}
