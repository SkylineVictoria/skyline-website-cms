// WIZARD-FRAMEWORK (owner 2026-12-26): the guided way to make any reusable part of Document Studio (a logo, colours, a font, a
// header, a footer, a letterhead, a language profile, a policy, a clause, a declaration, a reusable section): What it is -> (policies
// and clauses: the regulatory requirements it answers) -> Content -> Review. It ends with a draft, optionally sent for approval.
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the part wizard (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import StudioContentEditor from "./StudioContent";
import { compliance, loadRegister, type RegRequirement, type RegSource } from "@/lib/studioCompliance";
import { KIND_LABEL, PICTURE_KINDS, blankContent, studio, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

const ANSWERS: StudioKind[] = ["policy", "clause", "declaration"];
const HINT: Partial<Record<StudioKind, string>> = {
  logo: "Upload the logo as a picture. Documents print it from the letterhead.", brand_colour: "List your brand colours once; letterheads and Logi use them.", font: "The font documents print in.",
  header: "What prints at the top of each page: your organisation's details and where they sit.", footer: "What prints at the bottom of each page: address, contacts, RTO and CRICOS codes.",
  letterhead: "Puts a logo, header and footer together with the page settings. Pick a brand kit to fill it in one go.", language_profile: "The language, tone and formats documents are written in.",
  policy: "Approved wording that documents link instead of repeating.", clause: "One reusable paragraph of approved wording.", declaration: "A statement a person agrees to and signs under.", body: "A reusable section of text for more than one document.",
};

export default function ComponentWizard({ kinds, items, versions, onClose, onMade }: { kinds: StudioKind[]; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const [a, set, clear, resumed] = useWizardDraft(`studio-part-${kinds.join("-")}`, { kind: kinds[0], name: "", description: "", requirements: [] as string[], submit: false, content: blankContent(kinds[0]) as StudioContent });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [register, setRegister] = useState<{ sources: RegSource[]; requirements: RegRequirement[] } | null>(null);
  const answers = ANSWERS.includes(a.kind);
  useEffect(() => { if (answers && !register) void loadRegister().then((r) => setRegister({ sources: r.sources, requirements: r.requirements.filter((q) => q.status === "active") })).catch(() => setRegister({ sources: [], requirements: [] })); }, [answers, register]);
  const one = KIND_LABEL[a.kind].one.toLowerCase();
  const text = (a.content.html ?? "").replace(/<[^>]*>/g, "").trim();
  const contentNeeds = PICTURE_KINDS.includes(a.kind) ? (a.content.file ? undefined : "Upload the picture") : a.content.html !== undefined || ["header", "footer", "policy", "clause", "declaration", "body", "signature_block", "form_component", "email_component"].includes(a.kind) ? (text ? undefined : "Write the content") : undefined;
  const finish = async () => {
    setBusy(true); setError("");
    try {
      const r = await studio<{ item: string }>("create", { kind: a.kind, name: a.name.trim(), description: a.description.trim(), content: a.content });
      for (const q of answers ? a.requirements : []) await compliance("link", { requirement: q, item: r.item });
      if (a.submit) await studio("submit", { item: r.item, note: "Sent from the wizard" });
      clear();
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made. Please try again."); } finally { setBusy(false); }
  };
  const steps: WizardStep[] = [
    { id: "what", title: "What", needs: a.name.trim().length < 2 ? "Give it a name" : undefined, body: <>
      {kinds.length > 1 ? <div className="flex flex-wrap gap-2">{kinds.map((k) => <button key={k} type="button" onClick={() => set({ kind: k, content: blankContent(k) as StudioContent, requirements: [] })} data-testid={`part-kind-${k}`}
        className={`rounded-md border px-3 py-1.5 text-sm ${k === a.kind ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`}><i className={`${KIND_LABEL[k].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[k].one}</button>)}</div> : null}
      <p className="text-sm text-foreground-700">{HINT[a.kind] ?? `A ${one} you can reuse in documents.`}</p>
      <label className="block text-sm font-medium">Name<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={a.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} data-testid="part-name" /></label>
      <label className="block text-sm font-medium">What it is for (optional)<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={a.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} /></label></> },
    ...(answers ? [{ id: "requirements", title: "Requirements", body: <div className="space-y-2 text-sm" data-testid="part-requirements">
      <p className="text-foreground-700">Which regulatory requirements does this {one} answer? Tick them and each document's compliance review will show this {one} against them. You can leave this empty and link them later in the register.</p>
      {!register ? <p className="text-foreground-500">Loading the Regulatory Register…</p> : register.requirements.length ? <ul className="max-h-72 space-y-1 overflow-y-auto rounded-md border border-background-200 p-2">{register.requirements.map((q) => <li key={q.id}>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={a.requirements.includes(q.id)} onChange={(e) => set({ requirements: e.target.checked ? [...a.requirements, q.id] : a.requirements.filter((x) => x !== q.id) })} />
          <span><span className="font-medium">{q.title}</span><span className="block text-xs text-foreground-500">{register.sources.find((s) => s.id === q.source_id)?.title} · {q.clause_ref}</span></span></label></li>)}</ul>
        : <p className="text-foreground-500">The Regulatory Register has no requirements yet. Add them under Shared Content › Regulatory requirements, then link this {one} there.</p>}
    </div> } as WizardStep] : []),
    { id: "content", title: "Content", needs: contentNeeds, body: <div data-testid="part-content"><StudioContentEditor kind={a.kind} value={a.content} onChange={(c) => set({ content: c })} items={items} versions={versions} onError={setError} /></div> },
    { id: "review", title: "Review", body: <div className="space-y-2 text-sm" data-testid="part-review">
      <p>You are about to make <strong>{a.name || "—"}</strong>, a {one}, as a draft (version 0.1.0.1).</p>
      {answers ? <p>It answers {a.requirements.length} regulatory requirement{a.requirements.length === 1 ? "" : "s"}.</p> : null}
      <label className="flex items-center gap-2"><input type="checkbox" checked={a.submit} onChange={(e) => set({ submit: e.target.checked })} data-testid="part-submit" />Send it for approval straight away</label>
      <p className="text-xs text-foreground-600">Approving it publishes version 1.0.0.0. Until then nothing uses it.</p></div> },
  ];
  return <Drawer title={`New ${kinds.length === 1 ? KIND_LABEL[kinds[0]].one.toLowerCase() : "part"}`} onClose={onClose} testId="component-wizard">
    <Wizard steps={steps} finishLabel={a.submit ? "Make it and send for approval" : "Make the draft"} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950">You started this earlier: your answers are back.</p> : null} />
  </Drawer>;
}
