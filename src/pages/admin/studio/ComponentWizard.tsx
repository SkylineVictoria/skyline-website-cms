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
import { KIND_LABEL, PICTURE_KINDS, blankContent, byNumber, defaultOf, numberOf, studio, type ReleaseClass, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { useStudioShared } from "@/lib/studioContext";

// NEW-VERSION-FIRST: these are usually one item that improves, so the wizard offers "a new version of the one you have" first
const IMPROVES: StudioKind[] = ["logo", "brand_colour", "font", "header", "footer", "letterhead", "page_layout", "language_profile", "brand_kit"];

const ANSWERS: StudioKind[] = ["policy", "clause", "declaration"];
const HINT: Partial<Record<StudioKind, string>> = {
  logo: "Upload the logo as a picture. Documents print it from the letterhead.", brand_colour: "List your brand colours once; letterheads and Logi use them.", font: "The font documents print in.",
  header: "What prints at the top of each page: your organisation's details and where they sit.", footer: "What prints at the bottom of each page: address, contacts, RTO and CRICOS codes.",
  letterhead: "Puts a logo, header and footer together with the page settings. Pick a brand kit to fill it in one go.", language_profile: "The language, tone and formats documents are written in.",
  policy: "Approved wording that documents link instead of repeating.", clause: "One reusable paragraph of approved wording.", declaration: "A statement a person agrees to and signs under.", body: "A reusable section of text for more than one document.",
};

export default function ComponentWizard({ kinds, items, versions, onClose, onMade }: { kinds: StudioKind[]; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const shared = useStudioShared();
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const targetsOf = (k: StudioKind) => (IMPROVES.includes(k) ? items.filter((i) => i.kind === k && i.status === "active" && !i.checked_out_by) : []);
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const firstTarget = (k: StudioKind) => { const t = targetsOf(k); return (t.find((i) => i.id === defaultOf(shared.defaults, k)) ?? t[0])?.id ?? ""; };
  const latest = (id: string, k: StudioKind) => (versions.filter((v) => v.item_id === id).sort(byNumber)[0]?.content ?? blankContent(k)) as StudioContent;
  const t0 = firstTarget(kinds[0]);
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const [a, set, clear, resumed] = useWizardDraft(`studio-part2-${kinds.join("-")}`, { kind: kinds[0], target: t0, cls: "minor" as ReleaseClass, note: "", name: "", description: "", requirements: [] as string[], submit: true, content: (t0 ? latest(t0, kinds[0]) : blankContent(kinds[0])) as StudioContent });
  const targets = targetsOf(a.kind);
  const target = targets.find((i) => i.id === a.target);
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
      if (target) {
        // the existing item gets this as its next version (after approval); no second item is made
        await studio("checkout", { item: target.id, class: a.cls });
        await studio("checkin", { item: target.id, note: a.note.trim(), content: a.content });
        if (a.submit) await studio("submit", { item: target.id, note: "Sent from the wizard" });
        clear();
        await onMade(target.id);
        return;
      }
      const r = await studio<{ item: string }>("create", { kind: a.kind, name: a.name.trim(), description: a.description.trim(), content: a.content });
      for (const q of answers ? a.requirements : []) await compliance("link", { requirement: q, item: r.item });
      if (a.submit) await studio("submit", { item: r.item, note: "Sent from the wizard" });
      clear();
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made. Please try again."); } finally { setBusy(false); }
  };
  const steps: WizardStep[] = [
    { id: "what", title: "What", needs: target ? (a.note.trim().length < 3 ? "Say what changed" : undefined) : a.name.trim().length < 2 ? "Give it a name" : undefined, body: <>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      {kinds.length > 1 ? <div className="flex flex-wrap gap-2">{kinds.map((k) => <button key={k} type="button" onClick={() => { const t = firstTarget(k); set({ kind: k, target: t, content: t ? latest(t, k) : blankContent(k) as StudioContent, requirements: [] }); }} data-testid={`part-kind-${k}`}
        className={`rounded-md border px-3 py-1.5 text-sm ${k === a.kind ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`}><i className={`${KIND_LABEL[k].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[k].one}</button>)}</div> : null}
      <p className="text-sm text-foreground-700">{HINT[a.kind] ?? `A ${one} you can reuse in documents.`}</p>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the wizard offers the next version of an existing item first (fixed rule NEW-VERSION-FIRST); display and steps the server enforces. */}
      {targets.length ? <div className="space-y-2" data-testid="part-version-choice">
        <button type="button" className={`block w-full rounded-md border p-3 text-left text-sm ${target ? "border-primary-600 bg-primary-50" : "border-background-300 hover:bg-background-50"}`} onClick={() => { const t = a.target || firstTarget(a.kind); set({ target: t, content: latest(t, a.kind) }); }} data-testid="part-as-version">
          <span className="font-semibold">A new version of a {one} you already have</span><span className="block text-xs text-foreground-600">It keeps its name and its place in every document. Its number moves on (for example 1.0.0.0 to 1.1.0.0) and whatever inherits it updates with it.</span></button>
        <button type="button" className={`block w-full rounded-md border p-3 text-left text-sm ${!target ? "border-primary-600 bg-primary-50" : "border-background-300 hover:bg-background-50"}`} onClick={() => set({ target: "", content: blankContent(a.kind) as StudioContent })} data-testid="part-as-new">
          <span className="font-semibold">A separate new {one}</span><span className="block text-xs text-foreground-600">A different item with its own versions. It starts at 1.0.0.0 and nothing uses it until you pick it somewhere.</span></button>
      </div> : null}
      {target ? <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-medium">Which one<select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={a.target} onChange={(e) => set({ target: e.target.value, content: latest(e.target.value, a.kind) })} data-testid="part-target">
          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
          {targets.map((i) => { const v = versions.filter((x) => x.item_id === i.id && x.state === "published").sort(byNumber)[0]; return <option key={i.id} value={i.id}>{i.name}{v ? ` (now ${numberOf(v)})` : ""}{i.id === defaultOf(shared.defaults, a.kind) ? " · default" : ""}</option>; })}</select></label>
        <label className="block text-sm font-medium">Size of the change<select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={a.cls} onChange={(e) => set({ cls: e.target.value as ReleaseClass })} data-testid="part-class">
          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
          <option value="major">Major: a new look or meaning (2.0.0.0)</option><option value="minor">Minor: an improvement (1.1.0.0)</option><option value="patch">Patch: a small fix (1.0.1.0)</option></select></label>
        {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
        <label className="block text-sm font-medium sm:col-span-2">What changed<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={a.note} maxLength={500} placeholder="e.g. New logo artwork" onChange={(e) => set({ note: e.target.value })} data-testid="part-note" /></label>
      </div> : null}
      <div className={target ? "hidden" : "space-y-3"}>
      <label className="block text-sm font-medium">Name<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={a.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} data-testid="part-name" /></label>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      <label className="block text-sm font-medium">What it is for (optional)<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={a.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} /></label></div></> },
    ...(answers ? [{ id: "requirements", title: "Requirements", body: <div className="space-y-2 text-sm" data-testid="part-requirements">
      <p className="text-foreground-700">Which regulatory requirements does this {one} answer? Tick them and each document's compliance review will show this {one} against them. You can leave this empty and link them later in the register.</p>
      {!register ? <p className="text-foreground-500">Loading the Regulatory Register…</p> : register.requirements.length ? <ul className="max-h-72 space-y-1 overflow-y-auto rounded-md border border-background-200 p-2">{register.requirements.map((q) => <li key={q.id}>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={a.requirements.includes(q.id)} onChange={(e) => set({ requirements: e.target.checked ? [...a.requirements, q.id] : a.requirements.filter((x) => x !== q.id) })} />
          <span><span className="font-medium">{q.title}</span><span className="block text-xs text-foreground-500">{register.sources.find((s) => s.id === q.source_id)?.title} · {q.clause_ref}</span></span></label></li>)}</ul>
        : <p className="text-foreground-500">The Regulatory Register has no requirements yet. Add them under Shared Content › Regulatory requirements, then link this {one} there.</p>}
    </div> } as WizardStep] : []),
    { id: "content", title: "Content", needs: contentNeeds, body: <div data-testid="part-content"><StudioContentEditor key={a.target || "new"} kind={a.kind} value={a.content} onChange={(c) => set({ content: c })} items={items} versions={versions} onError={setError} /></div> },
    { id: "review", title: "Review", body: <div className="space-y-2 text-sm" data-testid="part-review">
      {target ? <p data-testid="part-review-version">You are about to save this as the <strong>next version of “{target.name}”</strong> ({a.cls} change: {a.note || "—"}). No new {one} is made.</p>
        : <p>You are about to make <strong>{a.name || "—"}</strong>, a separate {one}, as a draft (version 0.1.0.1).</p>}
      {answers ? <p>It answers {a.requirements.length} regulatory requirement{a.requirements.length === 1 ? "" : "s"}.</p> : null}
      <label className="flex items-center gap-2"><input type="checkbox" checked={a.submit} onChange={(e) => set({ submit: e.target.checked })} data-testid="part-submit" />Send it for approval straight away</label>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      <p className="text-xs text-foreground-600">{target ? "Approving it moves the version number on and updates whatever inherits it. Until then the version in use stays." : "Approving it publishes version 1.0.0.0. Until then nothing uses it."}</p></div> },
  ];
  return <Drawer title={`New ${kinds.length === 1 ? KIND_LABEL[kinds[0]].one.toLowerCase() : "part"}`} onClose={onClose} testId="component-wizard">
    {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
    <Wizard steps={steps} finishLabel={target ? (a.submit ? "Save the next version and send for approval" : "Save the next version as a draft") : a.submit ? "Make it and send for approval" : "Make the draft"} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950">You started this earlier: your answers are back.</p> : null} />
  </Drawer>;
}
