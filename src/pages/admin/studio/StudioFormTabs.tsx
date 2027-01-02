// STUDIO-FORMS (owner 2026-12-28): the parts of a form in Document Studio: its questions (in the draft being edited), the policies and clauses it
// prints, and the preview of the online form and of the PDF. The question list, the online preview and the PDF are the live form's own.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
import { declarationText } from "@/lib/formDeclaration";
import { fullFormQuestions, suggestQuestions } from "@/lib/catalogueForm";
import { aiWrite } from "@/lib/studioAi";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import { FORMS_NEEDED, audienceOfDepartment, audienceOfPolicy } from "@/lib/formsNeeded";
import { DEPARTMENTS } from "@/lib/departments";
import { useEffect, useMemo, useRef, useState } from "react";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { conditionHolds } from "../../../../supabase/functions/_shared/document-form";
import { Button } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import FormQuestionList from "@/pages/admin/components/signing/FormQuestionList";
import OnlineFormPreview from "@/pages/admin/components/signing/OnlineFormPreview";
import { createdField, questionByHand } from "@/lib/formQuestions";
import { fillInSections, formPdf, liveQuestions, questionReasons, specOfContent, takesForm, workflowName } from "@/lib/studioForms";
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
  const [suggesting, setSuggesting] = useState(false);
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
    {isFillInForm(kind) ? <p className="text-sm text-foreground-600" data-testid="fill-in-intro">The questions people answer. Change, add or remove them; a question can be required or shown only after another answer.</p> :
      <p className="text-sm text-foreground-600">{letter ? "What staff are asked before this letter is made. Each question stands in the wording." : `The online ${workflowName(kind)}: what each step asks. Questions marked with a lock are needed for ${kind === "application_form" ? "the CoE, the USI or government reporting" : "Skyline's own checks and records"} and stay.${isQuestionForm(kind) ? kind === "staff_registration_form" ? " This form is filled in online: the answers are kept on the employee record and print as a PDF from there." : " Its pages stay the uploaded PDF; a question you add is printed on a page after them." : ""}`}{editing ? " Nothing reaches anyone until you publish." : ""}</p>}
    <div className="flex flex-wrap items-center gap-3">{editing ? <Button size="sm" variant="outline" icon="ri-add-line" onClick={add} data-testid="form-add">Add a question</Button> : null}
      {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): an empty form can get suggested questions a person checks before publishing; display only. */}
      {editing && isFillInForm(kind) && !form.added.length ? <Button size="sm" icon="ri-sparkling-line" disabled={suggesting} onClick={() => { setSuggesting(true);
        void suggestQuestions(content.title ?? "this form", "a form people fill in", versions, form).then((f) => { if (f.added.length) set(f); else onError("No questions could be suggested: add them with Add a question."); }).finally(() => setSuggesting(false)); }}
        data-testid="form-suggest">{suggesting ? "Suggesting questions…" : "Suggest the questions"}</Button> : null}
</div>
    {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
    {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
    {/* STUDIO-SIMPLE (owner 2026-12-29: "remove these"): no reading from a file and no "what sending does" picker; a form that already sends a request keeps it */}
    {isFillInForm(kind) && actions.find((a) => a.key === sends) ? <p className="text-xs text-foreground-600" data-testid="fill-in-action">Sending it makes a {actions.find((a) => a.key === sends)!.label.toLowerCase()} in {actions.find((a) => a.key === sends)!.department}.</p> : null}
    {readNote ? <p role="status" className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800" data-testid="fill-in-read-note">{readNote}</p> : null}
    {problems.length ? <ul className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="studio-question-problems">{problems.map((x) => <li key={x.f.key}>{x.f.label || "New question"}: {x.why}</li>)}</ul> : null}
    {reasons || letter ? <FormQuestionList spec={spec} form={form} base={base?.form ?? EMPTY_FORM} onChange={set} reasonOf={reasonOf} open={open} onOpen={setOpen} readOnly={!editing} /> : <p className="text-sm text-foreground-500">Loading…</p>}
  </div>;
}

/* FORM-POLICIES (owner 2026-12-29: "allow me to include policies from here which we have"): the policies and clauses a form prints, picked
   here from the published ones. Each is linked, not copied; its details become variables of the form (from the record when SLIT has the field,
   otherwise typed in). Nothing changes until the form's next version is published. */
// FORM-BODY (owner 2026-12-29: "allow to add Body after policy so form can be built"): the form's own wording (an introduction, instructions,
// what happens next), kept as one text section after the policies it includes; written by hand or with the AI writer.
// FORM-STEPS: the wording keeps its headings ("## ") and lists ("- ") when it is changed as text
const bodyText = (html: string) => html.replace(/<h[1-6][^>]*>/gi, "\n## ").replace(/<\/h[1-6]>\s*/gi, "\n").replace(/<li[^>]*>/gi, "\n- ").replace(/<\/li>\s*/gi, "\n").replace(/<\/p>\s*/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
const bodyHtml = (text: string) => { const esc = (l: string) => l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  // wording saved before headings were kept: a short Title Case line is a heading; short lines without a full stop right after a heading are its list
  const titled = (l: string) => { const w = l.split(/\s+/); const big = w.filter((x) => x.length > 3); return w.length <= 8 && !/[.:;,?!]$/.test(l) && big.length > 0 && big.every((x) => /^[A-Z{]/.test(x)); };
  let inList = false;
  const marked = lines.map((l, i) => { if (/^(## |- )/.test(l)) return l;
    if (i > 0 && titled(l) && i < lines.length - 1) { inList = true; return `## ${l}`; }
    if (inList && !/[.!?]$/.test(l) && l.length < 140) return `- ${l}`;
    inList = false; return l; });
  return marked.map((l) => (l.startsWith("## ") ? `<h3>${esc(l.slice(3))}</h3>` : l.startsWith("- ") ? `<li>${esc(l.slice(2))}</li>` : `<p>${esc(l)}</p>`)).join("").replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`); };
/** FORM-WORKSPACE: a question must be answered unless it is plainly optional (the admin changes any in Form Builder). */
// rule-policy: technical form-workspace 2026-12-29 owner (FORM-WORKSPACE): AI-written questions are required unless plainly optional; the admin can change each one; display only.
const OPTIONAL = /optional|if applicable|if any|if known|preferred name|middle name|other names|second|additional/i;
const withRequired = (added: AddedField[]): AddedField[] => added.map((q) => ({ ...q, required: q.type === "signature" || !OPTIONAL.test(q.label) }));
/** A declaration as one plain statement per line: no heading of its own (the signature section is the heading). */
/** How the wording reads: headings, paragraphs and lists. */
const WORDING = "space-y-2 text-foreground-800 [&_h3]:mt-4 [&_h3]:font-semibold [&_h3]:text-foreground-900 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5";
// what the wording of a form must follow, by who fills it in (the AI is told; it never invents facts)
// rule-policy: technical form-body 2026-12-29 owner (FORM-BODY): the rules the AI wording follows for each audience; display only.
const RULES_FOR: Record<string, string> = {
  student: "Follow the Standards for RTOs 2025, ASQA guidance, the ESOS Act and National Code 2018 where the student may be international, and USI and AVETMISS reporting where personal details are asked.",
  staff: "Follow the Fair Work Act 2009, the Standards for RTOs 2025 for trainer and assessor credentials, state Working with Children rules where relevant, and the Privacy Act 1988 for employee records.",
  agent: "Follow the ESOS Act and National Code 2018 Standard 4 (education agents) and the Standards for RTOs 2025.",
  management: "Follow the Standards for RTOs 2025, ASQA guidance and the Privacy Act 1988.",
};
// the organisation's details the AI may use; each is read from SLIT's settings when the form is used
const ORG_TOKENS = ["organisation_name", "organisation_legal_name", "organisation_rto_code", "organisation_cricos_code", "organisation_email", "organisation_phone", "organisation_website", "organisation_address"];
const tokensOf = (t: string) => [...new Set([...t.matchAll(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi)].map((m) => keyFrom(m[1])))];
// FULL-FORM (owner 2026-12-29, after Australian guidance on staff onboarding, trainer credentials and privacy notices): what a complete form
// asks, by who fills it in. Payroll details have their own ATO forms (TFN declaration, Super Standard Choice) and are never asked here.
// rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): what the AI includes in a complete form for each audience; a person checks it before publishing; display only.
const WHO: Record<string, string> = {
  staff: "Section: Personal details. Ask: title, given names, family name, preferred name, date of birth.",
  student: "Section: Personal details as on the passport or ID. Ask: title, given names, family name, date of birth, gender.",
  agent: "Section: The agency. Ask: agency legal name, ABN or registration number, contact person, position.",
  management: "Section: The person completing it. Ask: full name, position.",
};
const CONTACT = "Section: Contact details. Ask: residential address, suburb, state, postcode, mobile phone, email. Then emergency contact: name, relationship, phone.";
// a registration, application or onboarding form asks more; the AI is given the list (sources: the 2025 Credential Policy, ATO and Fair Work guidance)
const MORE: Record<string, string[]> = {
  staff: [
    // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): what the AI includes in a complete form for each audience; a person checks it before publishing; display only.
    "Section: The role. Ask: position, employment type (choices: full-time, part-time, casual, contractor), department, proposed start date. Section: Right to work in Australia. Ask: status (choices: Australian citizen, permanent resident, visa holder), visa subclass, visa expiry date, evidence upload.",
    // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): what the AI includes in a complete form for each audience; a person checks it before publishing; display only.
    "Section: Trainer and assessor credentials (Standards for RTOs 2025 Credential Policy). Ask: training and assessment credential held (choices: TAE40122, TAE40116, TAE50122 or higher, skill set, none), its upload, vocational qualifications for the units delivered, their uploads, how industry skills are kept current (a few lines), evidence of currency upload, professional development in the last 12 months.",
    "Section: Checks and references. Ask: Working with Children Check number, its expiry date, its upload, National Police Check date, its upload, resume upload, two referees (name, phone, relationship each), consent to contact referees (Yes / No).",
  ],
  student: ["Section: Study. Ask: course, preferred intake, USI, highest school level completed, prior qualifications, disability or support needs (Yes / No and details), English language level."],
  agent: [],
  management: [],
};
// rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): the whole form, generated at once and checked by a person before Save and publish; display only.
// rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): the whole form, generated at once and checked by a person before Save and publish; display only.
export function FormBodyTab({ item, content, items, versions, editing, onChange, onOpenTab }: { item: StudioItem; content: TemplateContent; items: StudioItem[]; versions: StudioVersion[]; editing: boolean; onChange: (c: TemplateContent) => void; onOpenTab?: (tab: string) => void }) {
  const blocks = content.blocks ?? [];
  const html = blocks.filter((b) => b.type === "text").map((b) => (b as { html: string }).html).join("");
  const form = content.form ?? EMPTY_FORM;
  const audience = audienceOfDepartment(item.department) || "staff";
  const [text, setText] = useState(() => bodyText(html));
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [cat, setCat] = useState<Awaited<ReturnType<typeof loadCatalogue>>>([]);
  useEffect(() => { void loadCatalogue().then(setCat, () => undefined); }, []);
  useEffect(() => { setText(bodyText(html)); }, [html]);
  // the wording, with a variable for each {{key}} it uses
  const withBody = (c: TemplateContent, t: string): TemplateContent => { const h = bodyHtml(t), vars = [...(c.variables ?? [])];
    for (const k of tokensOf(t)) if (!vars.some((v) => v.key === k)) vars.push(variableFor(k, cat));
    return { ...c, variables: vars, blocks: [...(c.blocks ?? []).filter((b) => b.type !== "text"), ...(h ? [{ type: "text" as const, html: h }] : [])] }; };
  const keep = (t: string) => { setText(t); onChange(withBody(content, t)); };
  const policies = (c: TemplateContent) => (c.blocks ?? []).flatMap((b) => (b.type === "part" ? [b.label ?? items.find((i) => i.id === b.part.item)?.name ?? ""] : [])).filter(Boolean);
  const writeBody = async (c: TemplateContent) => {
    const o = await aiWrite("body", `The wording at the top of the "${c.title ?? item.name}" form of an Australian RTO${policies(c).length ? ` (it includes ${policies(c).join(", ")})` : ""}. ${ask || "Short introduction, what to have ready, how to complete it, a privacy collection notice (why the details are collected, who sees them, how they are stored, how to see or correct them), what happens next."} ${RULES_FOR[audience] ?? ""} Plain English paragraphs, no questions, no signature. May use {{organisation_name}} and {{organisation_email}}.`.slice(0, 1000), bodyText(html) ? bodyHtml(bodyText(html)) : "");
    return bodyText(o[0]?.html ?? "");
  };
  // everything at once: questions, the policy the form belongs to, the wording and the signature; nothing is shown half made
  const declaration = (name: string) => aiWrite("declaration", `The declaration the person signs at the end of the "${name}" form of an Australian RTO, as "I declare that" statements: the information is true and correct, they understand what happens if it is not, and they consent to it being used as the privacy notice says. ${RULES_FOR[audience] ?? ""}`.slice(0, 1000), "").then((o) => declarationText(bodyText(o[0]?.html ?? "")), () => "");
  // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): every full form ends with one required signature under its declaration; display only.
  const withSignature = (f: FormDelta, decl: string): FormDelta => { const rest = f.added.filter((q) => q.type !== "signature"); const spec = specOfContent({ ...content, form: { ...f, added: rest } }, versions);
    const made = spec ? questionByHand({ ...f, added: rest }, spec) : null;
  // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): every full form ends with an "I declare" declaration and one required signature; display only.
    return made ? { ...f, added: [...rest, { ...made, key: made.key.replace("x_new_question_", "x_signature_"), label: "Signature", type: "signature", required: true, showIf: undefined, help: decl || "I declare that the information I have given in this form is true and correct." }] } : f; };
  const generate = () => { setBusy("all"); setError(""); setNote("");
    void (async () => {
      const name = content.title ?? item.name;
      const need = FORMS_NEEDED.find((n) => n.name.trim().toLowerCase() === item.name.trim().toLowerCase());
      // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): a registration, application or onboarding form asks the fuller list for its people; display only.
      const full = /registration|application|onboarding|enrol|induction/i.test(name);
      // VARIABLES-FIRST (owner 2027-01-02): the questions given when the form was created are kept as asked; the AI writes the rest around them
      // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
      const asked = text.trim() ? [] : form.added.filter((q) => q.type !== "signature");
      const own = `Section: ${name}. Ask what this form is for${need ? ` (under the ${need.policy})` : ""} that is not about the person's identity or contact details. ${ask}${asked.length ? ` These are already asked, do not ask them again: ${asked.map((q) => q.label).join("; ")}.` : ""}`;
      const sections = [WHO[audience] ?? WHO.management, CONTACT, ...(full ? MORE[audience] ?? [] : []), own];
      // the questions, the declaration and the wording are written side by side; nothing is shown until all are back
      // FORM-QUESTIONS-AI (owner 2027-01-02): a form created with its questions chosen keeps exactly those; only the declaration and wording are written
      // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value.
      const [f, decl] = await Promise.all([
        asked.length ? Promise.resolve({ removed: [], changed: {}, added: asked }) : fullFormQuestions(name, sections, versions),
        declaration(name),
      ]);
      if (!f.added.length) throw new Error("The form could not be written: try again.");
      // FORM-WORKSPACE (owner 2026-12-29: "include mandatory"): every question the AI writes must be answered, unless it is plainly optional; the admin changes any in Form Builder
      // rule-policy: technical form-workspace 2026-12-29 owner (FORM-WORKSPACE): AI-written questions are required unless plainly optional; the admin can change each one; display only.
      if (!asked.length) f.added = withRequired(f.added);
      const signed = withSignature(f, decl), rest = signed.added.filter((q) => q.type !== "signature"), signature = signed.added.some((q) => q.type === "signature");
      let c: TemplateContent = { ...content, form: signed };
      const policy = need ? items.find((i) => i.kind === "policy" && i.status === "active" && i.name.trim().toLowerCase() === need.policy.trim().toLowerCase() && versionInUse(versions, i.id)) : undefined;
      // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): only the policy the catalogue names for the form, and only when it is published; display only.
      if (policy && !(c.blocks ?? []).some((b) => b.type === "part" && b.part.item === policy.id)) c = await withPolicy(c, policy.id, items, versions);
      const t = await writeBody(c).catch(() => "");
      c = withBody(c, t);
      onChange(c); setText(t);
      // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): what the AI includes in a complete form for each audience; a person checks it before publishing; display only.
      setNote(`The full form is ready: ${rest.length} questions${signature ? ", a declaration and signature" : ""}${policy ? `, the ${policy.name}` : ""}${t ? " and its wording" : ""}. Check it, change anything in Form Builder, then Save and publish.${need && !policy ? ` The ${need.policy} is not published yet, so it is not included.` : ""}${t ? "" : " The wording could not be written: press Write the full form again."}`);
    })().catch((e: Error) => setError(e.message)).finally(() => setBusy("")); };
  const used = tokensOf(text);
  const sig = form.added.find((q) => q.type === "signature");
  // FORM-STEPS (owner 2026-12-29: "show full form with proper language, dont ask user to click button"): a form being edited without its
  // wording gets it written by the AI on its own (the whole form when it has no questions either); once per opening, never over typed wording.
  // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): missing wording is written by the AI when the form is opened for editing; display only.
  const autoRan = useRef(false);
  // a form written before questions were marked: the usual ones become must-answer (once, when it opens for editing)
  const marked = useRef(false);
  // rule-policy: technical form-workspace 2026-12-29 owner (FORM-WORKSPACE): required / optional marks, radio choices and the workspace preview; display only.
  useEffect(() => { if (!editing || marked.current || !text.trim() || form.added.filter((q) => q.type !== "signature" && q.required).length > 1) return; marked.current = true;
    onChange({ ...content, form: { ...form, added: withRequired(form.added) } }); setNote("The usual questions are now marked must-answer (*); the rest say optional. Change any in Form Builder."); }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the form opens for editing
  useEffect(() => { if (!editing || autoRan.current || busy || (text.trim() && form.added.some((q) => q.type === "signature"))) return; autoRan.current = true;
    // never made whole yet (no wording): the AI writes the full form; made before: only a missing declaration and signature are added
    if (!text.trim()) { generate(); return; }
    setBusy("body"); setError("");
    void declaration(content.title ?? item.name).then((decl) => onChange({ ...content, form: withSignature(form, decl) }),
      (e: Error) => setError(e.message || "The AI could not write it just now: press Write the full form again with AI.")).finally(() => setBusy(""));
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the form opens for editing
  return <div className="space-y-3 text-sm" data-testid="studio-form-body">
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error}</p> : null}
    {note ? <p role="status" className="rounded-md border border-green-300 bg-green-50 p-2 text-green-900" data-testid="form-body-note">{note}</p> : null}
    {editing ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 p-3">
      <input className="min-w-64 flex-1 rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm" value={ask} disabled={!!busy} onChange={(e) => setAsk(e.target.value)} placeholder="Anything to add? e.g. also ask for a driver licence" data-testid="form-body-ask" />
      <Button size="sm" icon="ri-magic-line" disabled={!!busy} onClick={generate} title={form.added.length ? "Writes the whole form again: the questions and wording are replaced (nothing is kept until you save)" : undefined} data-testid="form-build-all">
        {busy === "all" ? "Writing the full form…" : form.added.length ? "Write the full form again with AI" : "Write the full form with AI"}</Button>
    </div> : null}
    {/* // rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): the whole form, generated at once and checked by a person before Save and publish; display only. */}
    {busy === "all" ? <p className="rounded-md border border-background-200 p-6 text-center text-foreground-600" role="status"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Writing the questions, wording, policy and signature…</p>
      : !form.added.length && !text.trim() ? <p className="rounded-md border border-dashed border-background-300 p-6 text-center text-foreground-600">{editing ? "Press Write the full form with AI to get the whole form, then adjust it in Form Builder." : "Press Edit, then Write the full form with AI."}</p>
      : <article className="space-y-3 rounded-md border border-background-200 bg-white p-5" data-testid="full-form">
        <h2 className="font-heading text-lg font-semibold">{content.title ?? item.name}</h2>
        {/* FORM-STEPS (owner 2026-12-29: "full form need to be changed"): the wording is changed where it is read, as it prints; no wording yet = one AI button, never an empty box */}
        {/* // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): the wording is edited in place or written by the AI; display only. */}
        {editing && text.trim() ? <div key={text} className={`${WORDING} rounded-md p-2 outline-none ring-1 ring-transparent hover:ring-background-300 focus:ring-primary-400`} contentEditable title="Click to change the wording" data-testid="form-body-text"
            onBlur={(e) => { const t = bodyText(e.currentTarget.innerHTML); if (t !== text) keep(t); }} dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(bodyHtml(text)) }} />
          // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): missing wording is written by the AI when the form is opened for editing; display only.
          : busy === "body" ? <p className="py-3 text-foreground-600" role="status" data-testid="form-body-writing"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Writing the wording…</p>
          : text.trim() ? <div className={WORDING} dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(bodyHtml(text)) }} /> : null}
        {editing && text.trim() ? <p className="text-xs text-foreground-500">Click the wording to change it.</p> : null}
        {form.added.length ? <div className="border-t border-background-200 pt-3"><FieldsLook fields={form.added} />
          {onOpenTab ? <button type="button" className="text-xs text-primary-700 underline" onClick={() => onOpenTab("questions")}>Change the questions in Form Builder</button> : null}</div> : null}
        {policies(content).length ? <p className="border-t border-background-200 pt-3 text-foreground-700">Includes: {policies(content).join(", ")} (printed in full in Preview).</p> : null}
        {sig ? <div className="border-t border-background-200 pt-3"><h3 className="font-semibold text-foreground-900">Declaration and signature</h3>{sig.help ? <ul className="mt-1 list-disc space-y-1 pl-5">{declarationText(sig.help).split("\n").map((l) => <li key={l}>{l}</li>)}</ul> : null}<p className="mt-6 border-b border-foreground-400 pb-1 text-xs text-foreground-500">Signature · Date</p></div> : null}
      </article>}
    {used.length ? <div data-testid="form-body-variables"><p className="font-medium text-foreground-800">Details filled in</p>
      <ul className="mt-1 flex flex-wrap gap-2">{used.map((k) => { const v = (content.variables ?? []).find((x) => x.key === k), rec = v?.source && (v.source as { kind: string }).kind === "record";
        return <li key={k} className={`rounded-full border px-2.5 py-0.5 text-xs ${rec ? "border-green-300 bg-green-50 text-green-900" : "border-amber-300 bg-amber-50 text-amber-900"}`} title={rec ? "Filled in from SLIT's records" : "Not in SLIT's records: typed in when the form is used"}>
          {v?.label ?? k} · {rec ? "from the record" : "typed in"}</li>; })}</ul></div> : null}
  </div>;
}

/** Links a published policy, clause or signature section into a form (followed, not copied); its {{variables}} become the form's own. */
// rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): a form links published policies; the server checks the form when it is published; display only.
async function withPolicy(c: TemplateContent, pick: string, items: StudioItem[], versions: StudioVersion[]): Promise<TemplateContent> {
  const v = versionInUse(versions, pick); if (!v) return c;
  const blocks = c.blocks ?? [];
  const ref = { item: pick, version: v.id, mode: "follow" as const };
  const cat = await loadCatalogue().catch(() => []);
  const vars = [...(c.variables ?? [])];
  const imports: Record<string, string> = {};
  for (const t of composedTokens(versions, ref)) {
    const key = keyFrom(t);
    let own = vars.find((x) => x.key === key);
    if (!own) { own = variableFor(key, cat); vars.push(own); }
    imports[t] = own.id;
  }
  // the body stays after the policies
  return { ...c, variables: vars, blocks: [...blocks.filter((b) => b.type !== "text"), { type: "part", part: ref, imports, label: items.find((i) => i.id === pick)?.name }, ...blocks.filter((b) => b.type === "text")] };
}
/** A form variable for a {{key}}: from the record when the list of data fields has it, else typed in when the form is used. */
// rule-policy: technical form-body 2026-12-29 owner (FORM-BODY): a variable is read from the record where SLIT has the field, else typed in; display only.
const variableFor = (key: string, cat: Awaited<ReturnType<typeof loadCatalogue>>): Variable => { const field = cat.find((d) => keyFrom(d.key) === key);
  return { id: newId(), key, label: field?.label ?? key.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()), type: field?.type ?? "text", source: field ? { kind: "record", field: field.key } : { kind: "manual" }, required: true, missing: "block" } as Variable; };

export function FormPoliciesTab({ item, content, items, versions, editing, onOpen, onChange }: { item: StudioItem; content: StudioContent; items: StudioItem[]; versions: StudioVersion[]; editing: boolean; onOpen?: (id: string, version?: string) => void; onChange: (c: TemplateContent) => void }) {
  // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): a form links published policies and clauses; the server checks the form when it is published; display only.
  const rows = madeOf(content, items, versions, item.id).filter((r) => r.kind && ["policy", "clause", "declaration"].includes(r.kind));
  const c = content as TemplateContent;
  const blocks = c.blocks ?? [];
  const linked = new Set(blocks.flatMap((b) => (b.type === "part" ? [b.part.item] : [])));
  // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): only a policy or clause with a published version can be included; display only.
  // only what is for the same people as the form (a Human Resources form: staff policies); a form with no department sees all
  const audience = audienceOfDepartment(item.department);
  // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): a form offers only the policies of its own audience; display only.
  const choices = items.filter((i) => ["policy", "clause", "declaration"].includes(i.kind) && i.status === "active" && !linked.has(i.id) && versionInUse(versions, i.id) && (!audience || audienceOfPolicy(i) === audience)).sort((x, y) => x.kind.localeCompare(y.kind) || x.name.localeCompare(y.name));
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const include = async () => {
    setBusy(true); setError("");
    // rule-policy: technical form-body 2026-12-29 owner (FORM-BODY): the AI drafts questions, the policy and the body; a person checks them before Save and publish; display only.
    try { onChange(await withPolicy(c, pick, items, versions)); setPick(""); } catch (e) { setError(e instanceof Error ? e.message : "It could not be included."); } finally { setBusy(false); }
  };

  const remove = (id: string) => onChange({ ...c, blocks: blocks.filter((b) => !(b.type === "part" && b.part.item === id)) });
  return <div className="space-y-3 text-sm" data-testid="studio-form-policies">
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): how a linked policy reaches the form; display only. */}
    <p className="text-foreground-600">Each policy is linked, not copied: its wording is printed on this form's letterhead and the online form shows the same version. When a policy publishes a new version, this form follows it in its next version.</p>
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error}</p> : null}
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
    <LinksTable rows={rows} onOpen={onOpen} empty="This form includes no policy, clause or signature section yet." />
    {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): including or removing a policy needs the form checked out; display only. */}
    {editing ? <>
      {rows.length ? <ul className="flex flex-wrap gap-2">{rows.map((r) => <li key={r.item}><Button size="sm" variant="outline" icon="ri-close-line" onClick={() => remove(r.item)} data-testid="form-policy-remove">Remove {r.name}</Button></li>)}</ul> : null}
      <div className="flex flex-wrap items-center gap-2">
        {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
        <select className="min-w-64 rounded-md border border-background-300 px-3 py-1.5 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="form-policy-pick">
          {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
          <option value="">{choices.length ? "Pick a policy, clause or signature section to include…" : audience ? `No published ${audience} policy, clause or signature section yet` : "No other published policy, clause or signature section"}</option>
          {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
          {([["policy", "Policies"], ["clause", "Clauses"], ["declaration", "Signature and declaration sections"]] as const).map(([k, label]) => choices.some((i) => i.kind === k) ? <optgroup key={k} label={label}>{choices.filter((i) => i.kind === k).map((i) => <option key={i.id} value={i.id}>{i.name} ({numberOf(versionInUse(versions, i.id)!)})</option>)}</optgroup> : null)}</select>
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
  // FORM-BODY: the policies and the form's own wording, shown with the questions as the person reads them
  const [sections, setSections] = useState({ intro: "", policies: "" });
  useEffect(() => { let live = true; if (isFillInForm(content.form_kind)) void fillInSections(content, versions).then((h) => { if (live) setSections({ intro: sanitizeRichHtml(h.intro), policies: sanitizeRichHtml(h.policies) }); }); return () => { live = false; }; }, [content, versions]);
  const lh = letterheadLink(item.kind, content);
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
  const parts = madeOf(content, items, versions, item.id).filter((r) => (r.item === lh?.item && r.depth === 1) || r.kind === "policy");
  return <div className="space-y-4 text-sm" data-testid="studio-form-preview">
    {parts.length ? <p className="text-xs text-foreground-600">Uses {parts.map((r) => `${r.name} ${r.number}`).join(", ")}.</p> : null}
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-2"><div className="flex items-center justify-between"><h3 className="font-heading font-semibold">The online form</h3>
        <span className="flex gap-1"><Button size="sm" variant={phone ? "outline" : "primary"} onClick={() => setPhone(false)}>Computer</Button><Button size="sm" variant={phone ? "primary" : "outline"} onClick={() => setPhone(true)}>Phone</Button></span></div>
        {!content.form ? <p className="text-amber-900">The questions are not managed here yet: this is Skyline's own form.</p> : null}
        {sections.intro ? <div className={`${WORDING} rounded-md border border-background-200 bg-white p-4`} data-testid="studio-form-intro" dangerouslySetInnerHTML={{ __html: sections.intro }} /> : null}
        {spec ? <OnlineFormPreview all spec={spec} form={isFillInForm(content.form_kind) ? { ...form, added: form.added.filter((f) => f.type !== "signature") } : form} answers={answers} onAnswer={(n, v) => setAnswers((a) => ({ ...a, [n]: v }))} phone={phone} /> : null}
        {/* // rule-policy: technical form-body 2026-12-29 owner (FORM-BODY): the policies and the form's own wording follow the questions; display only. */}
        {sections.policies ? <div className={`${WORDING} rounded-md border border-background-200 bg-white p-4`} data-testid="studio-form-sections" dangerouslySetInnerHTML={{ __html: sections.policies }} /> : null}
        {/* // rule-policy: technical form-signature 2026-12-29 owner (FORM-SIGNATURE): the signature comes last, after the policies, under its declaration; display only. */}
        {isFillInForm(content.form_kind) ? form.added.filter((f) => f.type === "signature").map((f) => <div key={f.key} className="space-y-2 rounded-md border border-background-200 bg-white p-4" data-testid="studio-form-signature">
          <h4 className="font-semibold text-foreground-900">Declaration and signature</h4>
          {f.help ? <ul className="list-disc space-y-1 pl-5 text-foreground-800">{declarationText(f.help).split("\n").map((l) => <li key={l}>{l}</li>)}</ul> : null}
          {/* // rule-policy: technical form-signature 2026-12-29 owner (FORM-SIGNATURE): the signature comes last, after the policies, under its declaration; display only. */}
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]"><div><p className="text-xs font-medium text-foreground-800">{f.label}{f.required ? <span className="text-red-600"> *</span> : null}</p><div className="mt-1 h-14 rounded border border-background-300 bg-background-50" /></div>
            <div><p className="text-xs font-medium text-foreground-800">Date</p><div className="mt-1 flex h-8 items-center rounded border border-background-300 bg-background-50 px-2 text-xs text-foreground-500">Filled in when signed</div></div></div>
        </div>) : null}</section>
      <section className="space-y-2"><h3 className="font-heading font-semibold">The PDF</h3>
        {/* // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value. */}
        {online ? <p className="text-foreground-600" data-testid="studio-form-online">This form is filled in online. This is how one person's answers print, on the letterhead in use.</p> : null}
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
        {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error}</p> : pdf ? <div data-testid="studio-form-pdf"><PdfPages source={pdf} maxWidth={620} /></div> : <p className="text-foreground-600">Making the PDF…</p>}</section>
    </div>
  </div>;
}

/** The last step of a fill-in form: what it is made of, where it goes and the number it gets; Save and publish is below. */
// rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): a fill-in form is made step by step, published from its last step; display only.
export function FormPublishStep({ content, letterhead, department, onDepartment, current, latest, number, nothingNew, editing, onStep }: { content: TemplateContent; /** the default letterhead it prints on, e.g. "Letterhead 2 19.3.0.0" ("" = none set) */ letterhead: string; department: string; onDepartment: (d: string) => void; current: string; latest: string; number: string; nothingNew: string; editing: boolean; onStep: (tab: string) => void }) {
  const added = content.form?.added ?? [], sig = added.some((q) => q.type === "signature"), questions = added.filter((q) => q.type !== "signature").length;
  const policies = (content.blocks ?? []).filter((b) => b.type === "part").length, wording = (content.blocks ?? []).some((b) => b.type === "text" && b.html.trim());
  const rows: Array<[boolean, string, string, string]> = [
    [wording, "Wording", wording ? "Written" : "Not written yet", "body"],
    [questions > 0, "Questions", questions ? `${questions} question${questions === 1 ? "" : "s"}` : "No questions yet", "questions"],
    [sig, "Signature", sig ? "Signed at the end" : "No signature yet", "questions"],
    // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): the readiness list of the Publish step; display only.
    [true, "Required", `${added.filter((q) => q.required).length} of ${added.length} must be answered`, "questions"],
    [true, "Conditions", added.some((q) => q.showIf) ? `${added.filter((q) => q.showIf).length} shown only when another answer fits` : "None (optional)", "questions"],
    [true, "Policies", policies ? `${policies} included` : "None (optional)", "policies"],
    // FORM-LETTERHEAD (owner 2026-12-29: "use default letterhead and we must inherit it"): a fill-in form always prints on the default letterhead in use
    // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step.
    [Boolean(letterhead), "Letterhead", letterhead ? `${letterhead} (the default, inherited)` : "No default letterhead yet: set one under Brand", "preview"],
  ];
  const ready = wording && questions > 0 && sig;
  return <div className="mx-auto max-w-xl space-y-3 text-sm" data-testid="form-publish-step">
    <ul className="divide-y divide-background-200 rounded-md border border-background-200 bg-white">{rows.map(([ok, label, says, step]) => <li key={label} className="flex items-center gap-3 px-4 py-2.5">
      <i className={ok ? "ri-checkbox-circle-fill text-green-600" : "ri-error-warning-fill text-amber-600"} aria-hidden="true" />
      <span className="w-24 font-medium text-foreground-900">{label}</span><span className="flex-1 text-foreground-700">{says}</span>
      <button type="button" className="text-xs text-primary-700 underline" onClick={() => onStep(step)}>Change</button></li>)}</ul>
    <div className="rounded-md border border-background-200 bg-background-50 px-4 py-3 text-foreground-800">
      {/* // rule-policy: technical form-destinations 2026-12-29 owner (FORM-DESTINATIONS): the owning department files the form; it does not decide who gets it; display only. */}
      <p><label className="text-foreground-800">Owning department <select className="ml-1 rounded border border-background-300 px-1 py-0.5 text-sm" value={DEPARTMENTS.includes(department) ? department : ""} onChange={(e) => e.target.value && onDepartment(e.target.value)} data-testid="form-publish-department">
          {DEPARTMENTS.includes(department) ? null : <option value="">Pick one</option>}{DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}</select></label></p>
      <p>In use: <strong className="font-mono">{current || "not published yet"}</strong>{latest && latest !== current ? <> · Latest draft: <strong className="font-mono">{latest}</strong></> : null}</p>
      <p>Publishing makes it: <strong className="font-mono">{number || "worked out when you publish"}</strong></p></div>
    {nothingNew ? <p className="text-foreground-600">{nothingNew}.</p>
      : !editing ? <p className="text-foreground-600">Press Edit to change it and publish it.</p>
      : ready ? <p className="font-medium text-green-800">Ready: press Save and publish below.</p>
      : <p className="text-amber-800">Finish the steps marked above first; you can still save it as a draft.</p>}
  </div>;
}

/** The questions as they look to the person filling the form in: a label and its box, two to a row. */
// rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): the full form shows its questions as fields; display only.
function FieldsLook({ fields }: { fields: readonly AddedField[] }) {
  const box = "mt-1 rounded border border-background-300 bg-background-50";
  return <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2" data-testid="full-form-fields">{fields.filter((f) => f.type !== "signature").map((f, i) => {
    // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): the full form shows its questions as fields; display only.
    const wide = f.type === "long_text" || f.type === "file" || f.type === "choice" || f.label.length > 45;
    return <div key={`${i}-${f.label}`} className={wide ? "sm:col-span-2" : ""}>
      {/* // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): the full form shows its questions as fields; display only. */}
      <p className="text-xs font-medium text-foreground-800">{f.label}{f.required ? <span className="text-red-600"> *</span> : null}</p>
      {f.type === "yes_no" ? <div className="mt-1 flex gap-4 text-xs text-foreground-700"><span><i className="ri-checkbox-blank-circle-line" aria-hidden="true" /> Yes</span><span><i className="ri-checkbox-blank-circle-line" aria-hidden="true" /> No</span></div>
        : f.type === "choice" ? <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-700">{(f.choices ?? []).map((c) => <span key={c}><i className="ri-checkbox-blank-circle-line" aria-hidden="true" /> {c}</span>)}</div>
        : f.type === "file" ? <div className={`${box} flex h-9 items-center gap-1 px-2 text-xs text-foreground-500`}><i className="ri-upload-2-line" aria-hidden="true" />Upload a file</div>
        : f.type === "date" ? <div className={`${box} flex h-8 items-center justify-end px-2 text-foreground-400`}><i className="ri-calendar-line" aria-hidden="true" /></div>
        : <div className={`${box} ${f.type === "long_text" ? "h-16" : "h-8"}`} />}
    </div>; })}</div>;
}

/** FORM-WORKSPACE (owner 2026-12-29: "show me after publishing how the front end wizard looks to fill up the full form"): the form as a person
 *  fills it in from their workspace: the "form to fill in" bar, then the form itself with the same question inputs and checks the workspace
 *  uses, its wording first, the policies, and the declaration and signature last. Nothing is sent from here. */
// rule-policy: technical form-workspace 2026-12-29 owner (FORM-WORKSPACE): a preview of the workspace form before publishing; nothing is sent; display only.
export function FormWorkspaceStep({ item, content, versions }: { item: StudioItem; content: TemplateContent; versions: StudioVersion[] }) {
  const form = content.form ?? EMPTY_FORM;
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [sections, setSections] = useState({ intro: "", policies: "" });
  const [phone, setPhone] = useState(false);
  useEffect(() => { let live = true; void fillInSections(content, versions).then((h) => { if (live) setSections({ intro: sanitizeRichHtml(h.intro), policies: sanitizeRichHtml(h.policies) }); }); return () => { live = false; }; }, [content, versions]);
  const shown = form.added.filter((q) => conditionHolds(q.showIf, answers));
  const questions = shown.filter((q) => q.type !== "signature"), signs = shown.filter((q) => q.type === "signature");
  const change = (name: string, value: string) => setAnswers((a) => ({ ...a, [name]: value }));
  const title = content.title || item.name;
  return <div className="space-y-3 text-sm" data-testid="form-workspace-step">
    <div className="flex items-center justify-between"><p className="text-foreground-600">This is the form people open from their workspace once it is published and made available. Try it: nothing is sent.</p>
      <span className="flex gap-1"><Button size="sm" variant={phone ? "outline" : "primary"} onClick={() => setPhone(false)}>Computer</Button><Button size="sm" variant={phone ? "primary" : "outline"} onClick={() => setPhone(true)}>Phone</Button></span></div>
    <div className={`mx-auto space-y-3 rounded-lg border border-background-300 bg-background-50 p-3 ${phone ? "max-w-sm" : "max-w-3xl"}`}>
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sky-950"><i className="ri-survey-line" aria-hidden="true" /><span className="flex-1">You have a form to fill in: {title}.</span><span className="rounded-md bg-primary-600 px-2 py-1 text-xs font-medium text-white">Fill it in</span></div>
      <div className="space-y-4 rounded-md border border-background-200 bg-white p-4">
        <div className="flex items-center justify-between border-b border-background-200 pb-2"><h3 className="font-heading text-base font-semibold text-foreground-900">{title}</h3><span className="text-xs text-foreground-500">Close</span></div>
        <p className="text-foreground-600">Questions marked <span className="text-primary-600">*</span> must be answered; the others say optional. You send this form once.</p>
        {/* // rule-policy: technical form-workspace 2026-12-29 owner (FORM-WORKSPACE): required / optional marks, radio choices and the workspace preview; display only. */}
        {questions.length ? <AddedFields idPrefix="studio-ws-" fields={questions.map((q) => (q.required ? q : { ...q, label: `${q.label} (optional)` }))} answers={answers} errors={{}} onChange={change} /> : <p className="text-foreground-500">No questions yet: write them in Full Form or Form Builder.</p>}
        {sections.policies ? <div className={`${WORDING} border-t border-background-200 pt-3`} dangerouslySetInnerHTML={{ __html: sections.policies }} /> : null}
        {signs.length ? <div className="space-y-2 border-t border-background-200 pt-3"><h4 className="font-semibold text-foreground-900">Declaration and signature</h4>
          {signs.map((f) => <div key={f.key}>{f.help ? <ul className="mb-2 list-disc space-y-1 pl-5 text-foreground-800">{declarationText(f.help).split("\n").map((l) => <li key={l}>{l}</li>)}</ul> : null}
            <AddedFields idPrefix="studio-ws-sign-" fields={[{ ...f, help: undefined }]} answers={answers} errors={{}} onChange={change} /></div>)}</div> : null}
        <div className="flex justify-end border-t border-background-200 pt-3"><Button size="sm" disabled title="A preview: nothing is sent">Send</Button></div>
      </div>
    </div>
  </div>;
}
