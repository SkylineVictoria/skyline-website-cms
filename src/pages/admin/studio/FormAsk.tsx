// FORM-QUESTIONS-AI (owner 2027-01-02: "do same for form too", after "when you create new it calls AI ... and allow user to change if he
// want and create ... on it"): a new form first shows the questions the AI suggests for it; the person changes, removes or adds any, and the
// form is then created with exactly those questions (its declaration, signature and wording are written around them).
// rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value.
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { questionsFromFields, suggestQuestions } from "@/lib/catalogueForm";
import { studio, studioRel, type StudioVersion } from "@/lib/studioApi";
import type { FormNeed } from "@/lib/formsNeeded";
import { FIELD_TYPES, FIELD_TYPE_LABEL, type FormFieldType } from "../../../../supabase/functions/_shared/document-form";

interface Row { id: number; label: string; type: FormFieldType; choices: string; keep: boolean }
const BOX = "rounded-md border border-background-300 bg-white px-3 py-2 text-sm";

/** `need` = a form of the catalogue (its name is fixed); otherwise the name is typed first. */
export default function FormAsk({ need, versions, onClose, onMade }: { need?: FormNeed; versions: StudioVersion[]; onClose: () => void; onMade: (item: string) => void | Promise<void> }) {
  const [name, setName] = useState(need?.name ?? "");
  const [state, setState] = useState<"name" | "asking" | "ready" | "failed">("name");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = useRef(1);
  const row = (label: string, type: FormFieldType, choices = ""): Row => ({ id: next.current++, label, type, choices, keep: true });
  const ask = () => {
    const n = name.trim(); if (n.length < 2) return;
    setState("asking"); setError("");
    // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value.
    suggestQuestions(n, need ? `under the ${need.policy}` : "a form people fill in from their workspace", versions).then((f) => {
      const found = f.added.filter((q) => q.type !== "signature").map((q) => row(q.label, q.type, (q.choices ?? []).join(", ")));
      setRows(found); setState(found.length ? "ready" : "failed");
    }, () => setState("failed"));
  };
  // a catalogue form has its name already: the AI is asked as soon as the drawer opens
  const started = useRef(false);
  useEffect(() => { if (need && !started.current) { started.current = true; ask(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when it opens
  const change = (id: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const kept = rows.filter((r) => r.keep && r.label.trim().length >= 2);
  const create = () => {
    const n = name.trim(); if (busy) return;
    setBusy(true); setError("");
    const form = questionsFromFields(n, kept.map((r) => ({ label: r.label.trim(), type: r.type, choices: r.type === "choice" ? r.choices.split(/\s*[,;]\s*/).map((c) => c.trim()).filter(Boolean) : undefined })), versions);
    // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value.
    studio<{ item: string }>("create", { kind: "form_template", name: n, description: need ? `A form for the ${need.policy}.` : "A form people fill in from their workspace.", content: { title: n, form, form_kind: "custom_form", blocks: [], variables: [] } })
      .then(async (r) => { if (need) await studioRel("set_scope", { item: r.item, department: need.dept }).catch(() => undefined); await onMade(r.item); },
        (e: unknown) => setError(e instanceof Error ? e.message : "The form could not be made.")).finally(() => setBusy(false));
  };
  return <Modal open title={state === "name" ? "Create interactive form" : `New form: ${name.trim()}`} width="max-w-2xl" onClose={() => { if (!busy) onClose(); }}>
    <div className="space-y-4 py-2 text-sm" data-testid="fill-in-create-drawer">
      {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error}</p> : null}
      {/* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */}
      {state === "name" ? <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <label className="block font-medium text-foreground-800">Form name
          /* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */
          <input className={`mt-1 block w-full ${BOX}`} placeholder="e.g. Student leave application" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} data-testid="fill-in-name" />
        </label>
        <p className="text-foreground-600">Next, the AI suggests the questions this form should ask. You change them, then the form is created.</p>
        {/* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */}
        <button type="submit" className="min-h-[44px] rounded-md bg-primary-600 px-4 font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50" disabled={name.trim().length < 2} title={name.trim().length < 2 ? "Give it a name first" : undefined} data-testid="fill-in-new">Next</button>
      </form> : null}
      {/* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */}
      {state === "asking" ? <p role="status" className="rounded-md border border-background-200 p-4 text-foreground-700" data-testid="form-ask-busy"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />The AI is choosing the questions this form should ask…</p> : null}
      {state === "ready" || state === "failed" ? <>
        <p className="text-foreground-700" data-testid="form-ask-note">{state === "failed" && !rows.length ? "The AI could not suggest the questions just now. Add them yourself below, or create the form and add them in the Form Builder."
          : "These are the questions for this form. Change the wording or the kind of answer, untick any that do not belong, or add your own. The form is then created with them. The person's name and contact details are not asked: the system knows who is filling it in."}</p>
        {rows.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="form-ask-rows">{rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2" data-testid="form-ask-row">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={r.keep} onChange={() => change(r.id, { keep: !r.keep })} aria-label={`Ask: ${r.label || "new question"}`} data-testid="form-ask-keep" />
            {/* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */}
            <input className={`min-w-48 flex-1 ${BOX} ${r.keep ? "" : "text-foreground-400 line-through"}`} value={r.label} maxLength={160} placeholder="The question" aria-label="Question" onChange={(e) => change(r.id, { label: e.target.value })} data-testid="form-ask-label" />
            <select className={BOX} value={r.type} aria-label="Kind of answer" onChange={(e) => change(r.id, { type: e.target.value as FormFieldType })} data-testid="form-ask-type">{FIELD_TYPES.filter((t) => t !== "signature").map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t]}</option>)}</select>
            {/* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */}
            {r.type === "choice" ? <input className={`w-full ${BOX}`} value={r.choices} maxLength={600} placeholder="The choices, separated by commas" aria-label="Choices" onChange={(e) => change(r.id, { choices: e.target.value })} data-testid="form-ask-choices" /> : null}
          </li>))}</ul> : null}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="min-h-[44px] rounded-md border border-background-300 bg-white px-4 font-semibold" onClick={() => setRows((all) => [...all, row("", "text")])} data-testid="form-ask-add"><i className="ri-add-line mr-1" aria-hidden="true" />Add a question</button>
          {/* // rule-policy: technical form-questions-ai 2027-01-02 owner (FORM-QUESTIONS-AI): the AI suggests a new form's questions, a person changes them, the form is made with them; the server checks every question; no configurable value. */}
          <button type="button" className="min-h-[44px] rounded-md bg-primary-600 px-4 font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50" disabled={busy} onClick={create} data-testid="form-ask-create">{busy ? "Creating…" : kept.length ? `Create the form with ${kept.length} question${kept.length === 1 ? "" : "s"}` : "Create the form without questions"}</button>
        </div>
      </> : null}
    </div>
  </Modal>;
}
