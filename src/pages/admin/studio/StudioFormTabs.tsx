// STUDIO-FORMS (owner 2026-12-28): the parts of a form in Document Studio: its questions (in the draft being edited), the policies and clauses it
// prints, and the preview of the online form and of the PDF. The question list, the online preview and the PDF are the live form's own.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import FormQuestionList from "@/pages/admin/components/signing/FormQuestionList";
import OnlineFormPreview from "@/pages/admin/components/signing/OnlineFormPreview";
import { createdField, questionByHand } from "@/lib/formQuestions";
import { formPdf, liveQuestions, questionReasons, specOfContent, takesForm, workflowName } from "@/lib/studioForms";
import { WORKFLOWS, composedTokens, isFillInForm, isQuestionForm, keyFrom, loadCatalogue, newId, type TemplateContent, type Variable } from "@/lib/studioTemplates";
import { readBlankDocument } from "@/lib/documentFile";
import { supabase } from "@/pages/admin/lib/supabase";
import { signingAction } from "@/lib/signingApi";
import { letterheadLink, madeOf } from "@/lib/studioRecords";
import { LinksTable } from "./LinksDrawer";
import { numberOf, versionInUse, type StudioContent, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { detailReason, EMPTY_FORM, fieldProblem, sampleAnswer, type AddedField, type CurrentField, type FormDelta, type ReadField } from "../../../../supabase/functions/_shared/document-form";
import { questionLine } from "../../../../supabase/functions/_shared/letter-questions";

/** A request a fill-in form can send into an existing workflow (public.studio_form_actions). */
// rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
interface FormAction { key: string; label: string; department: string; detail: string; questions: Array<{ key: string; label: string; type: AddedField["type"]; required: boolean; choices?: string[] }> }

export function FormQuestionsTab({ content, base, editing, versions, onChange, onError }: {
  content: TemplateContent; /** the version in use */ base?: TemplateContent; editing: boolean; versions: StudioVersion[]; onChange: (c: TemplateContent) => void; onError: (m: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string> | null>(null);
  const [workflow, setWorkflow] = useState("application_form");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [actions, setActions] = useState<FormAction[]>([]);
  const sends = (content as { action?: string }).action ?? "";
  useEffect(() => { if (isFillInForm(content.form_kind)) void supabase.rpc("studio_form_actions").then(({ data }) => { if (Array.isArray(data)) setActions(data as FormAction[]); }); }, [content.form_kind]);
  const [readNote, setReadNote] = useState("");
  const spec = useMemo(() => specOfContent(content, versions), [content, versions]);
  const kind = content.form_kind;
  useEffect(() => {
    if (!spec || !kind) return;
    let live = true; void questionReasons(kind, spec).then((r) => { if (live) setReasons(r); }, (e: Error) => { if (live) onError(e.message); });
    return () => { live = false; };
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps -- the reasons depend on the kind of form only

  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  if (!content.form || !spec) return <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="studio-questions-missing">
    <p><strong>The questions of the online form are not managed here yet.</strong> Until they are, the form in use keeps the questions it has.</p>
    {editing ? <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs">Which form<select className="mt-1 block rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm" value={workflow} onChange={(e) => setWorkflow(e.target.value)} data-testid="studio-questions-kind">
        {WORKFLOWS.filter((w) => takesForm(w.id) && !isQuestionForm(w.id)).map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}</select></label>
      <Button size="sm" disabled={busy} title="Copies the questions of the form in use into this draft. Nothing live changes." data-testid="studio-questions-bring"
        onClick={() => { setBusy(true); void liveQuestions(workflow).then((q) => onChange({ ...content, ...q }), (e: Error) => onError(e.message)).finally(() => setBusy(false)); }}>Bring in its questions</Button>
    </div> : <p>Press Edit to bring them in.</p>}
  </div>;

  const form = content.form, letter = Boolean(spec.letter);
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const reasonOf = (name: string) => (letter && !name.startsWith("x_") ? detailReason(name) || "it is part of the wording (change it under Design)" : reasons?.[name] ?? "");
  /** A letter's question stands in its wording: a new one gets its line at the end, one taken out leaves the wording and the details with it. */
  const set = (next: FormDelta) => {
    if (!letter) { onChange({ ...content, form: next }); return; }
    const gone = form.added.filter((f) => !next.added.some((x) => x.key === f.key)), fresh = next.added.filter((f) => !form.added.some((x) => x.key === f.key));
    // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
    const strip = (html: string) => gone.reduce((h, f) => h.replace(new RegExp(`<p>(?:(?!</p>).)*\\{\\{\\s*${f.key}\\s*\\}\\}(?:(?!</p>).)*</p>`, "gs"), ""), html);
    onChange({ ...content, form: next,
      blocks: [...(content.blocks ?? []).map((b) => (b.type === "text" ? { ...b, html: strip(b.html) } : b)).filter((b) => b.type !== "text" || b.html.trim()), ...fresh.map((f) => ({ type: "text" as const, html: questionLine(f), label: "Question" }))],
      // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
      variables: [...(content.variables ?? []).filter((v) => !gone.some((f) => f.key === v.key)), ...fresh.map((f) => ({ id: newId(), key: f.key, label: f.label, type: "text" as const, source: { kind: "form" as const }, missing: "blank" as const, required: false }))] });
  };
  const add = () => { const made = questionByHand(form, spec); set({ ...form, added: [...form.added, made] }); setOpen(made.key); };
  // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
  /* The questions of an uploaded form: read by the same reader the Fields editor uses, then added to this draft for the Admin to check and change. */
  const readFile = (file: File) => { setReading(true); setReadNote("");
    void (async () => {
      const d = await readBlankDocument(file);
      const result = await signingAction<{ fields: ReadField[] }>({ action: "document_read", blank: true, text: d.text, pages: d.pages, current: form.added.map((f) => ({ name: f.key, label: f.label, type: f.type })), steps: spec.steps.map((s) => ({ id: s.id, label: s.label })), who: spec.who });
      const types = spec.types ?? [];
      let next = form; let made = 0;
      for (const r of result.fields ?? []) {
        if (r.matches || next.added.some((f) => f.label.trim().toLowerCase() === r.label.trim().toLowerCase())) continue;
        const read = types.includes(r.type) ? r : { ...r, type: "text" as const };  // a file or a signature is asked as text here
        // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        next = { ...next, added: [...next.added, createdField(read, next, spec, next.added.map((f) => ({ name: f.key, label: f.label, type: f.type, required: f.required, choices: f.choices }) as CurrentField))] }; made += 1;
      }
      if (made) set(next);
      // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      setReadNote(made ? `${made} question${made === 1 ? " was" : "s were"} read from ${file.name}. Check each one: its type, whether it is required, and what it depends on.` : `No new question was found in ${file.name}.`);
    })().catch((e: unknown) => onError(e instanceof Error ? e.message : "The file could not be read.")).finally(() => setReading(false)); };
  const problems = form.added.map((f) => ({ f, why: fieldProblem(f) })).filter((x) => x.why);
  return <div className="space-y-3" data-testid="studio-questions">
    {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
    {isFillInForm(kind) ? <p className="text-sm text-foreground-600" data-testid="fill-in-intro">The questions people answer in their workspace. A question can be required, and can depend on the answer to another question. Nothing reaches anyone until you publish, then choose who fills it in under Publish.</p> :
      <p className="text-sm text-foreground-600">{letter ? "What staff are asked before this letter is made. Each question stands in the wording." : `The online ${workflowName(kind)}: what each step asks. Questions marked with a lock are needed for ${kind === "application_form" ? "the CoE, the USI or government reporting" : "Skyline's own checks and records"} and stay.${isQuestionForm(kind) ? kind === "staff_registration_form" ? " This form is filled in online: the answers are kept on the employee record and print as a PDF from there." : " Its pages stay the uploaded PDF; a question you add is printed on a page after them." : ""}`}{editing ? " Nothing reaches anyone until you publish." : ""}</p>}
    <div className="flex flex-wrap items-center gap-3">{editing ? <Button size="sm" variant="outline" icon="ri-add-line" onClick={add} data-testid="form-add">Add a question</Button> : null}
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
      {editing && isFillInForm(kind) ? <label className="text-sm text-foreground-700">{reading ? "Reading the file…" : "Or read the questions from a PDF or Word file"}
        <input type="file" accept=".pdf,.docx,application/pdf" className="ml-2 inline-block text-sm" disabled={reading} data-testid="fill-in-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) readFile(f); }} /></label> : null}</div>
    {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
    {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
    {isFillInForm(kind) ? <div className="rounded-md border border-background-200 p-3 text-sm" data-testid="fill-in-action">
      <label className="block font-medium text-foreground-800">What sending this form does
        <select className="mt-1 block w-full max-w-md rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" value={sends} disabled={!editing} title={editing ? undefined : "Press Edit to change it"} data-testid="fill-in-action-select"
          onChange={(e) => { const chosen = actions.find((a) => a.key === e.target.value);
            // the questions the request needs are added with their own names; ones already there are left as they are
            const need = (chosen?.questions ?? []).filter((n) => !form.added.some((f) => f.key === n.key)).map((n) => ({ ...n, step: "questions", by: "student" as const }) as AddedField);
            onChange({ ...content, ...({ action: chosen?.key || undefined } as object), form: { ...form, added: [...form.added, ...need] } }); }}>
          <option value="">It keeps the answers (a survey, a questionnaire, an acknowledgement)</option>{actions.map((a) => <option key={a.key} value={a.key}>It sends a {a.label.toLowerCase()}</option>)}</select></label>
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      {actions.find((a) => a.key === sends) ? <p className="mt-2 text-xs text-foreground-600">{actions.find((a) => a.key === sends)!.detail} Handled by {actions.find((a) => a.key === sends)!.department}: the request is made there once, by that workflow's own rules, and its status is read from there. Its questions ({actions.find((a) => a.key === sends)!.questions.filter((n) => n.required).map((n) => n.label).join(", ")}) must stay; you can add more.</p>
        // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        : <p className="mt-2 text-xs text-foreground-600">Refunds, complaints, appeals, transfers and the other requests are not offered here yet: they keep their own screens.</p>}
    </div> : null}
    {readNote ? <p role="status" className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800" data-testid="fill-in-read-note">{readNote}</p> : null}
    {problems.length ? <ul className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="studio-question-problems">{problems.map((x) => <li key={x.f.key}>{x.f.label || "New question"}: {x.why}</li>)}</ul> : null}
    {reasons || letter ? <FormQuestionList spec={spec} form={form} base={base?.form ?? EMPTY_FORM} onChange={set} reasonOf={reasonOf} open={open} onOpen={setOpen} readOnly={!editing} /> : <p className="text-sm text-foreground-500">Loading…</p>}
  </div>;
}

/* FORM-POLICIES (owner 2026-12-29: "allow me to include policies from here which we have"): the policies and clauses a form prints, picked
   here from the published ones. Each is linked, not copied; its details become variables of the form (from the record when SLIT has the field,
   otherwise typed in). Nothing changes until the form's next version is published. */
export function FormPoliciesTab({ item, content, items, versions, editing, onOpen, onChange }: { item: StudioItem; content: StudioContent; items: StudioItem[]; versions: StudioVersion[]; editing: boolean; onOpen?: (id: string, version?: string) => void; onChange: (c: TemplateContent) => void }) {
  // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): a form links published policies and clauses; the server checks the form when it is published; display only.
  const rows = madeOf(content, items, versions, item.id).filter((r) => r.kind && ["policy", "clause", "declaration"].includes(r.kind));
  const c = content as TemplateContent;
  const blocks = c.blocks ?? [];
  const linked = new Set(blocks.flatMap((b) => (b.type === "part" ? [b.part.item] : [])));
  // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): only a policy or clause with a published version can be included; display only.
  const choices = items.filter((i) => ["policy", "clause", "declaration"].includes(i.kind) && i.status === "active" && !linked.has(i.id) && versionInUse(versions, i.id)).sort((x, y) => x.kind.localeCompare(y.kind) || x.name.localeCompare(y.name));
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const include = async () => {
    const v = versionInUse(versions, pick); if (!v) return;
    setBusy(true); setError("");
    try {
      const ref = { item: pick, version: v.id, mode: "follow" as const };
      const cat = await loadCatalogue().catch(() => []);
      const vars = [...(c.variables ?? [])];
      const imports: Record<string, string> = {};
      for (const t of composedTokens(versions, ref)) {
        const key = keyFrom(t);
        let own = vars.find((x) => x.key === key);
        if (!own) {
          const field = cat.find((d) => keyFrom(d.key) === key);
          // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step.
          own = { id: newId(), key, label: field?.label ?? key.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()), type: field?.type ?? "text", source: field ? { kind: "record", field: field.key } : { kind: "manual" }, required: true, missing: "block" } as Variable;
          vars.push(own);
        }
        imports[t] = own.id;
      }
      onChange({ ...c, variables: vars, blocks: [...blocks, { type: "part", part: ref, imports, label: items.find((i) => i.id === pick)?.name }] });
      setPick("");
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be included."); } finally { setBusy(false); }
  };
  const remove = (id: string) => onChange({ ...c, blocks: blocks.filter((b) => !(b.type === "part" && b.part.item === id)) });
  return <div className="space-y-3 text-sm" data-testid="studio-form-policies">
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): how a linked policy reaches the form; display only. */}
    <p className="text-foreground-600">Each policy is linked, not copied: its wording is printed on this form's letterhead and the online form shows the same version. When a policy publishes a new version, this form follows it in its next version.</p>
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error}</p> : null}
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
    <LinksTable rows={rows} onOpen={onOpen} empty="This form includes no policy or clause yet." />
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): including or removing a policy needs the form checked out; display only. */}
    {editing ? <>
      {rows.length ? <ul className="flex flex-wrap gap-2">{rows.map((r) => <li key={r.item}><Button size="sm" variant="outline" icon="ri-close-line" onClick={() => remove(r.item)} data-testid="form-policy-remove">Remove {r.name}</Button></li>)}</ul> : null}
      <div className="flex flex-wrap items-center gap-2">
        {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
        <select className="min-w-64 rounded-md border border-background-300 px-3 py-1.5 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="form-policy-pick">
          {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
          <option value="">{choices.length ? "Pick a policy or clause to include…" : "No other published policy or clause"}</option>
          {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
          {choices.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.kind === "policy" ? "policy" : i.kind}, {numberOf(versionInUse(versions, i.id)!)})</option>)}</select>
        {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
        <Button size="sm" icon="ri-add-line" disabled={!pick || busy} onClick={() => void include()} data-testid="form-policy-include">{busy ? "Including…" : "Include"}</Button></div>
      <p className="text-xs text-foreground-500">Only published policies can be included. Press Save and publish (or Save as a draft) to keep it.</p>
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
    </> : <p className="text-xs text-foreground-500">Press Edit to include or remove a policy.</p>}
  </div>;
}

export function FormPreviewTab({ item, content, items, versions }: { item: StudioItem; content: TemplateContent; items: StudioItem[]; versions: StudioVersion[] }) {
  const [phone, setPhone] = useState(false);
  const form = content.form ?? EMPTY_FORM;
  const spec = useMemo(() => specOfContent(content.form_kind ? content : { ...content, form_kind: "application_form" }, versions), [content, versions]);
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(form.added.map((f) => [f.key, sampleAnswer(f)])));
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value.
  const online = content.form_kind === "staff_registration_form" || isFillInForm(content.form_kind);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => { setError(""); void formPdf(item, content, versions, answers, items).then((b) => { if (live) setPdf(b); }, (e: Error) => { if (live) { setPdf(null); setError(e.message); } }); }, 600);
    return () => { live = false; clearTimeout(timer); };
  }, [content, versions, answers]); // eslint-disable-line react-hooks/exhaustive-deps -- the item's name only titles it
  const lh = letterheadLink(item.kind, content);
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
  const parts = madeOf(content, items, versions, item.id).filter((r) => (r.item === lh?.item && r.depth === 1) || r.kind === "policy");
  return <div className="space-y-4 text-sm" data-testid="studio-form-preview">
    <p className="rounded-md border border-sky-300 bg-sky-50 p-2 text-sky-950">Made-up answers; nothing is saved or sent.{parts.length ? <> Uses {parts.map((r) => `${r.name} ${r.number}`).join(", ")}.</> : null}</p>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-2"><div className="flex items-center justify-between"><h3 className="font-heading font-semibold">The online form</h3>
        <span className="flex gap-1"><Button size="sm" variant={phone ? "outline" : "primary"} onClick={() => setPhone(false)}>Computer</Button><Button size="sm" variant={phone ? "primary" : "outline"} onClick={() => setPhone(true)}>Phone</Button></span></div>
        {!content.form ? <p className="text-amber-900">The questions are not managed here yet: this is Skyline's own form.</p> : null}
        {spec ? <OnlineFormPreview all spec={spec} form={form} answers={answers} onAnswer={(n, v) => setAnswers((a) => ({ ...a, [n]: v }))} phone={phone} /> : null}</section>
      <section className="space-y-2"><h3 className="font-heading font-semibold">The PDF</h3>
        {/* // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value. */}
        {online ? <p className="text-foreground-600" data-testid="studio-form-online">This form is filled in online. This is how one person's answers print, on the letterhead in use.</p> : null}
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
        {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error}</p> : pdf ? <div data-testid="studio-form-pdf"><PdfPages source={pdf} maxWidth={620} /></div> : <p className="text-foreground-600">Making the PDF…</p>}</section>
    </div>
  </div>;
}
