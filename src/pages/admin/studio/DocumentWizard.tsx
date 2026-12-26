// WIZARD-FRAMEWORK (owner 2026-12-26): the guided way to make a document, a form or an email in Document Studio:
// Purpose -> Look (inherited from the defaults) -> Content (Logi or a blank page) -> Review. It ends with a draft to review;
// approval and publication stay where they are. Answers are kept on this device until the draft is made.
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the document wizard (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import { useStudioShared } from "@/lib/studioContext";
import { createWithLogi } from "@/lib/studioDraft";
import { compliance } from "@/lib/studioCompliance";
import type { TemplateContent } from "@/lib/studioAssembly";
import { KIND_LABEL, byNumber, defaultOf, numberOf, studio, studioRel, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

type Kind = "document_template" | "form_template" | "email_template";
const WHAT: Record<Kind, string> = { document_template: "document", form_template: "form", email_template: "email" };
const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";

export default function DocumentWizard({ kind, items, versions, onClose, onMade }: { kind: Kind; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const shared = useStudioShared();
  const [a, set, clear, resumed] = useWizardDraft(`studio-${kind}`, { name: "", docType: "", students: "", purpose: "", look: "default" as "default" | "none", how: "logi" as "logi" | "blank" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const what = WHAT[kind];
  const latest = (id: string | null) => (id ? versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0] : undefined);
  const name = (id: string | null) => items.find((i) => i.id === id)?.name;
  const inherited = (["letterhead", "language_profile", "brand_kit"] as StudioKind[]).map((k) => { const id = defaultOf(shared.defaults, k, "", a.docType.trim()); const v = latest(id); return { kind: k, id, name: name(id), version: v }; });
  const lh = inherited[0];
  const approved = items.filter((i) => ["policy", "clause", "declaration"].includes(i.kind) && i.status === "active" && latest(i.id)).length;
  const finish = async () => {
    setBusy(true); setError("");
    try {
      const audience = a.students ? { student_type: a.students } : {};
      let item: string;
      if (a.how === "logi") {
        item = (await createWithLogi({ kind, name: a.name.trim(), purpose: a.purpose.trim(), docType: a.docType.trim(), audience }, items, versions, a.look === "default" ? shared.defaults : shared.defaults.filter((d) => d.slot !== "letterhead"))).item;
      } else {
        const content = { variables: [], blocks: [{ type: "text", html: "<p>Write your text here.</p>", label: "Text" }],
          ...(kind === "email_template" ? { email: { subject: a.name.trim(), html: "<p>Write your email here.</p>" } } : {}),
          ...(kind !== "email_template" && a.look === "default" && lh.id && lh.version ? { letterhead: { item: lh.id, version: lh.version.id, mode: "inherit" } } : {}) } as TemplateContent;
        item = (await studio<{ item: string }>("create", { kind, name: a.name.trim(), description: a.purpose.trim().slice(0, 1000), content })).item;
        await studioRel("set_scope", { item, doc_type: a.docType.trim() });
        await compliance("context", { item, context: audience });
        await studio("checkout", { item });
      }
      clear();
      await onMade(item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made. Please try again."); } finally { setBusy(false); }
  };
  const steps: WizardStep[] = [
    { id: "purpose", title: "Purpose", needs: a.name.trim().length < 2 ? "Give it a name" : a.docType.trim().length < 2 ? "Say what type of document it is" : undefined, body: <>
      <p className="text-sm text-foreground-700">What is this {what}? The type picks the defaults and the regulatory requirements that apply to it.</p>
      <label className="block text-sm font-medium">Name<input className={FIELD} value={a.name} maxLength={120} placeholder="e.g. Letter of Offer (international)" onChange={(e) => set({ name: e.target.value })} data-testid="wizard-name" /></label>
      <label className="block text-sm font-medium">Type<input className={FIELD} list="wizard-doc-types" value={a.docType} maxLength={80} placeholder="e.g. Letter of Offer" onChange={(e) => set({ docType: e.target.value })} data-testid="wizard-doctype" />
        <datalist id="wizard-doc-types">{[...new Set(items.map((i) => i.doc_type ?? "").filter(Boolean))].sort().map((t) => <option key={t} value={t} />)}</datalist></label>
      <label className="block text-sm font-medium">Who it is for<select className={FIELD} value={a.students} onChange={(e) => set({ students: e.target.value })} data-testid="wizard-students"><option value="">Not about students (staff, agents, others)</option><option value="international">Overseas students</option><option value="domestic">Domestic students</option></select></label>
    </> },
    { id: "look", title: "Look", body: <>
      <p className="text-sm text-foreground-700">The look comes from your defaults, so you do not pick a logo, header and footer again. Change the defaults under Brand &amp; Defaults.</p>
      <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="wizard-inherited">{inherited.map((d) => <li key={d.kind} className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="w-44 text-foreground-600">{KIND_LABEL[d.kind].one}</span>{d.name && d.version ? <><span className="font-medium">{d.name}</span><span className="font-mono text-xs">{numberOf(d.version)}</span><span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs text-primary-900">Default</span></> : <span className="text-amber-800">No default yet</span>}</li>)}</ul>
      {kind !== "email_template" ? <fieldset className="space-y-1 text-sm"><legend className="font-medium">Letterhead</legend>
        <label className="flex items-center gap-2"><input type="radio" checked={a.look === "default"} onChange={() => set({ look: "default" })} data-testid="wizard-look-default" />Use the default letterhead{lh.name ? ` (${lh.name})` : " (none is set yet: the document starts without one)"}. It follows the default if that changes.</label>
        <label className="flex items-center gap-2"><input type="radio" checked={a.look === "none"} onChange={() => set({ look: "none" })} />No letterhead for now (you can pick one in the editor)</label></fieldset> : null}
    </> },
    { id: "content", title: "Content", needs: a.how === "logi" && a.purpose.trim().length < 10 ? "Tell Logi what the document is for" : undefined, body: <>
      <fieldset className="space-y-2 text-sm"><legend className="font-medium">How do you want to start?</legend>
        <label className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 ${a.how === "logi" ? "border-purple-400 bg-purple-50/60" : "border-background-300"}`}><input type="radio" className="mt-1" checked={a.how === "logi"} onChange={() => set({ how: "logi" })} data-testid="wizard-how-logi" />
          <span><span className="font-semibold">Let Logi draft it</span><span className="block text-xs text-foreground-600">Logi writes the whole {what} from your {approved} approved polic{approved === 1 ? "y or clause" : "ies and clauses"} (linked, never reworded), the variables it needs and the requirements your Regulatory Register lists. Only your instruction and public details go to the AI.</span></span></label>
        <label className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 ${a.how === "blank" ? "border-primary-400 bg-primary-50" : "border-background-300"}`}><input type="radio" className="mt-1" checked={a.how === "blank"} onChange={() => set({ how: "blank" })} data-testid="wizard-how-blank" />
          <span><span className="font-semibold">Start with a blank page</span><span className="block text-xs text-foreground-600">You write it yourself in the editor, and insert variables, policies and clauses there.</span></span></label></fieldset>
      <label className="block text-sm font-medium">{a.how === "logi" ? "What should it say? (your instruction to Logi)" : "What is it for? (optional note)"}<textarea className={FIELD} rows={3} maxLength={1500} value={a.purpose} placeholder="e.g. Create a Letter of Offer for an international student" onChange={(e) => set({ purpose: e.target.value })} data-testid="wizard-purpose" /></label>
    </> },
    { id: "review", title: "Review", body: <div className="space-y-2 text-sm" data-testid="wizard-review">
      <p className="font-medium">You are about to make a draft:</p>
      <ul className="list-disc space-y-1 pl-5"><li><strong>{a.name || "—"}</strong>, a {what} of type “{a.docType || "—"}”{a.students ? `, for ${a.students === "international" ? "overseas" : "domestic"} students` : ""}.</li>
        {kind !== "email_template" ? <li>Letterhead: {a.look === "default" ? (lh.name ? `the default (${lh.name})` : "none yet (no default is set)") : "none for now"}.</li> : null}
        <li>Content: {a.how === "logi" ? "drafted by Logi from your approved content" : "a blank page"}.</li></ul>
      <p className="text-xs text-foreground-600">It opens as a working draft. Nothing is published: you review it, finish its Compliance tab, check it in and send it for approval.</p>
    </div> },
  ];
  return <Drawer title={`New ${what}`} onClose={onClose} testId="document-wizard">
    <Wizard steps={steps} finishLabel={a.how === "logi" ? "Make the draft with Logi" : "Make the draft"} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950" data-testid="wizard-resumed">You started this earlier: your answers are back. <button type="button" className="underline" onClick={() => { clear(); set({ name: "", docType: "", students: "", purpose: "", look: "default", how: "logi" }); }}>Start again</button></p> : null} />
  </Drawer>;
}
