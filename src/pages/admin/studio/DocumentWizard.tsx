// WIZARD-FRAMEWORK (owner 2026-12-26): the guided way to make a document, a form or an email in Document Studio:
// DOC-WIZARD-SIMPLE (owner 2026-12-28: "first select student, agent, staff, ask for name, searchable"): Who -> Name -> Make it
// (Logi on the default letterhead, upload a file, or a blank page). It ends with a draft to review;
// approval and publication stay where they are. Answers are kept on this device until the draft is made.
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the document wizard (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import { useStudioShared } from "@/lib/studioContext";
import { createWithLogi } from "@/lib/studioDraft";
import { letterheadFor } from "@/lib/studioTemplates";
import { LetterheadPreview } from "./StudioContent";
import { compliance } from "@/lib/studioCompliance";
import type { TemplateContent } from "@/lib/studioAssembly";
import { numberOf, versionInUse, studio, studioRel, type Ref, type StudioItem, type StudioVersion } from "@/lib/studioApi";

type Kind = "document_template" | "form_template" | "email_template";
const WHAT: Record<Kind, string> = { document_template: "document", form_template: "form", email_template: "email" };
const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";

type Who = "student" | "agent" | "staff";
const WHO: Array<[Who, string, string]> = [["student", "A student", "ri-graduation-cap-line"], ["agent", "An agent", "ri-briefcase-4-line"], ["staff", "A staff member", "ri-user-star-line"]];
// common names offered as you type; any other name can be typed
const COMMON: Record<Who, string[]> = {
  // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step.
  student: ["Letter of Offer", "Confirmation of Enrolment", "Welcome letter", "Completion letter", "Statement of Attainment cover letter", "Academic warning letter", "Attendance warning letter", "Intention to report letter", "Deferral approval letter", "Refund letter", "Payment reminder", "Course transfer letter", "Release letter", "Student agreement"],
  // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step.
  agent: ["Agent agreement", "Agent appointment letter", "Commission statement", "Agent performance review", "Agent termination letter", "Agent welcome letter"],
  staff: ["Offer of employment", "Employment contract", "Position description", "Staff warning letter", "Reference letter", "Separation letter", "Trainer appointment letter"],
};

export default function DocumentWizard({ kind, items, versions, onClose, onMade, onUpload, certificate }: { certificate?: boolean; kind: Kind; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void; onUpload?: () => void }) {
  const shared = useStudioShared();
  const [a, set, clear, resumed] = useWizardDraft(`studio-${kind}${certificate ? "-cert" : ""}-v2`, { who: (certificate ? "student" : "") as Who | "", students: "", name: "", purpose: "", how: "logi" as "logi" | "upload" | "blank", letterhead: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const what = certificate ? "certificate" : WHAT[kind];
  const name = a.name.trim();
  // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step.
  // the default that applies to this kind of document; another approved one can be picked on purpose (it then stays on that version)
  const byDefault = letterheadFor(shared.defaults, versions, "", name);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const others = items.filter((i) => i.kind === "letterhead" && i.status === "active" && i.id !== byDefault?.item && versionInUse(versions, i.id));
  const pickedVersion = versionInUse(versions, a.letterhead);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const letterhead: Ref | null = a.letterhead === "none" ? null : pickedVersion && others.some((o) => o.id === a.letterhead) ? { item: a.letterhead, version: pickedVersion.id, mode: "pin" } as Ref : byDefault ?? null;
  const lhVersion = versions.find((v) => v.id === letterhead?.version);
  const lhName = items.find((i) => i.id === letterhead?.item)?.name;
  const taken = items.some((i) => i.kind === kind && i.name.trim().toLowerCase() === name.toLowerCase());
  const suggestions = useMemo(() => {
    // STUDIO-TABS: from the Certificates tab only certificate names are offered (the tab lists documents named so)
    // rule-policy: technical studio-tabs 2026-12-28 owner (STUDIO-TABS): the Document Studio tabs (Brand first; Policies, Forms, Emails, Certificates, Other); display only.
    const mine = certificate ? ["Certificate of Completion", "Statement of Attainment", "Record of Results", "Certificate of Attendance"] : a.who ? COMMON[a.who] : [];
    const have = items.filter((i) => i.kind === kind).map((i) => i.doc_type ?? "").filter(Boolean);
    const q = name.toLowerCase();
    // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step.
    return [...new Set([...mine, ...have])].filter((n) => !q || n.toLowerCase().includes(q)).slice(0, 8);
  }, [a.who, certificate, items, kind, name]);
  const audience = { for: a.who, ...(a.who === "student" && a.students ? { student_type: a.students } : {}) };
  const finish = async () => {
    if (a.how === "upload") { clear(); onUpload?.(); return; }
    setBusy(true); setError("");
    try {
      let item: string;
      if (a.how === "logi") {
        // the draft always sits on the default letterhead; Logi writes the text and the variables it needs are listed on their own
        item = (await createWithLogi({ kind, name, purpose: a.purpose.trim(), docType: name, audience, letterhead }, items, versions, shared.defaults)).item;
      } else {
        const content = { variables: [], blocks: [{ type: "text", html: "<p>Write your text here.</p>", label: "Text" }],
          ...(kind === "email_template" ? { email: { subject: name, html: "<p>Write your email here.</p>" } } : {}),
          ...(kind !== "email_template" && letterhead ? { letterhead } : {}) } as TemplateContent;
        item = (await studio<{ item: string }>("create", { kind, name, description: a.purpose.trim().slice(0, 1000), content })).item;
        await studioRel("set_scope", { item, doc_type: name });
        await compliance("context", { item, context: audience });
        await studio("checkout", { item });
      }
      clear();
      await onMade(item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made. Please try again."); } finally { setBusy(false); }
  };
  const card = (on: boolean) => `flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${on ? "border-primary-500 bg-primary-50 font-semibold text-primary-900" : "border-background-300 hover:border-primary-300"}`;
  const steps: WizardStep[] = [
    { id: "who", title: "Who", needs: a.who ? undefined : "Pick who it is for", body: <>
      <p className="text-sm text-foreground-700">Who is this {what} for?</p>
      <div className="grid gap-2 sm:grid-cols-3" data-testid="wizard-who">{WHO.map(([id, label, icon]) => <button key={id} type="button" className={card(a.who === id)} onClick={() => set({ who: id, ...(id !== "student" ? { students: "" } : {}) })} data-testid={`wizard-who-${id}`}><i className={`${icon} text-lg`} aria-hidden="true" />{label}</button>)}</div>
      {a.who === "student" ? <div className="flex flex-wrap gap-2 text-sm">{[["", "Any student"], ["international", "Overseas"], ["domestic", "Domestic"]].map(([v, l]) => <button key={v} type="button" className={`rounded-full border px-3 py-1 ${a.students === v ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-300"}`} onClick={() => set({ students: v })}>{l}</button>)}</div> : null}
    </> },
    { id: "name", title: "Name", needs: name.length < 2 ? "Give it a name" : certificate && !/certif|statement of attainment|transcript|record of results/i.test(name) ? "A certificate's name says Certificate, Statement of Attainment or Record of Results" : taken ? `There is already a ${what} called “${name}”` : undefined, body: <>
      <label className="relative block text-sm font-medium">Name
        {/* // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step. */}
        <input className={FIELD} value={a.name} maxLength={120} placeholder="Type to search, e.g. Letter of Offer" autoFocus autoComplete="off"
          onChange={(e) => { set({ name: e.target.value }); setListOpen(true); }} onFocus={() => setListOpen(true)} onBlur={() => setTimeout(() => setListOpen(false), 150)} data-testid="wizard-name" />
        {listOpen && suggestions.length ? <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-background-200 bg-white py-1 font-normal shadow-lg" role="listbox" data-testid="wizard-name-list">
          {/* // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step. */}
          {suggestions.map((n) => <li key={n}><button type="button" className="block w-full px-3 py-1.5 text-left hover:bg-background-50" onMouseDown={(e) => { e.preventDefault(); set({ name: n }); setListOpen(false); }}>{n}</button></li>)}</ul> : null}
      </label>
      {taken ? <p className="text-xs text-amber-800">That name is taken: open the one you have, or give this one another name.</p> : null}
    </> },
    ...(kind === "email_template" ? [] : [{ id: "letterhead", title: "Letterhead", body: <div className="space-y-2 text-sm" data-testid="wizard-letterhead-step">
      <label className="block font-medium">Printed on<select className={FIELD} value={a.letterhead} onChange={(e) => set({ letterhead: e.target.value })} data-testid="wizard-letterhead-pick">
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        <option value="">{byDefault ? `The letterhead in use: ${items.find((i) => i.id === byDefault.item)?.name}` : "No letterhead is in use yet"}</option>
        {others.map((o) => <option key={o.id} value={o.id}>{o.name} (stays on its version {numberOf(versionInUse(versions, o.id)!)})</option>)}<option value="none">No letterhead</option></select></label>
      {lhVersion ? <LetterheadPreview content={lhVersion.content} versions={versions} /> : <p className="text-amber-900">It starts without a letterhead and is marked Missing letterhead until one is connected.</p>}</div> } as WizardStep]),
    { id: "make", title: "Make it", needs: a.how === "logi" && a.purpose.trim().length < 10 ? "Say what it should say" : undefined, body: <>
      <div className="grid gap-2 sm:grid-cols-3" data-testid="wizard-how">
        <button type="button" className={card(a.how === "logi")} onClick={() => set({ how: "logi" })} data-testid="wizard-how-logi"><i className="ri-sparkling-2-line text-lg" aria-hidden="true" />Draft it with AI</button>
        {onUpload && kind === "document_template" ? <button type="button" className={card(a.how === "upload")} onClick={() => set({ how: "upload" })} data-testid="wizard-how-upload"><i className="ri-upload-2-line text-lg" aria-hidden="true" />Upload a Word or PDF</button> : null}
        <button type="button" className={card(a.how === "blank")} onClick={() => set({ how: "blank" })} data-testid="wizard-how-blank"><i className="ri-file-line text-lg" aria-hidden="true" />Blank page</button></div>
      {/* // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step. */}
      {a.how === "logi" ? <label className="block text-sm font-medium">What should it say?<textarea className={FIELD} rows={4} maxLength={1500} value={a.purpose} placeholder={`e.g. ${name || "A letter"} for ${a.who === "agent" ? "an agent" : a.who === "staff" ? "a staff member" : "a student"}: what it tells them and what they must do`} onChange={(e) => set({ purpose: e.target.value })} data-testid="wizard-purpose" /></label> : null}
      {kind !== "email_template" && a.how !== "upload" ? <p className="text-xs text-foreground-600" data-testid="wizard-letterhead">{lhName ? <>It is put on your letterhead in use, <strong>{lhName}</strong>{a.how === "logi" ? ", the text goes on it and the details it needs (name, dates, course…) are taken out as variables" : ""}.</> : "No letterhead is in use yet: it starts without one."}</p> : null}
      {/* // rule-policy: technical doc-wizard-simple 2026-12-28 owner (DOC-WIZARD-SIMPLE): who, a unique name, then AI on the default letterhead, upload or blank; the server checks every step. */}
      <p className="text-xs text-foreground-500">It opens as a draft in the editor: its content, linked policies, variables, preview and approval are done there, then it can be connected to a workflow. Nothing is published until you approve it.</p>
    </> },
  ];
  return <Drawer title={`New ${what}`} onClose={onClose} testId="document-wizard">
    <Wizard steps={steps} finishLabel={a.how === "upload" ? "Choose the file" : a.how === "logi" ? "Draft it" : "Make the draft"} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950" data-testid="wizard-resumed">Your answers from earlier are back. <button type="button" className="underline" onClick={() => { clear(); set({ who: "", students: "", name: "", purpose: "", how: "logi", letterhead: "" }); }}>Start again</button></p> : null} />
  </Drawer>;
}
