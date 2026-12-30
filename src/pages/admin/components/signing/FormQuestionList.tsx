// STUDIO-FORMS (owner 2026-12-28): the questions of a form, step by step: add, change, remove, order. The one list for Documents & Signatures
// (a new version of a form) and Document Studio (a draft). It only edits the FormDelta it is given; nothing is saved here.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): the one question list and online preview, used by Documents & Signatures and Document Studio; protected questions come from the database (fixed rules STUDIO-FORMS); no configurable value.
import { brandText } from "@/lib/brandText";
import { useMemo } from "react";
import { Badge, Button } from "@/pages/admin/components/ui";
import DocumentFieldEditor from "./DocumentFieldEditor";
import type { FormSpec } from "@/lib/documentForms";
import { requiredSwitch } from "@/lib/formQuestions";
import { FIELD_TYPE_LABEL, changeField, currentFields, keepField, removeField, type AddedField, type CurrentField, type FormDelta } from "../../../../../supabase/functions/_shared/document-form";

const typeText = (f: { type: CurrentField["type"] }) => FIELD_TYPE_LABEL[f.type];
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
export default function FormQuestionList({ spec, form, base, onChange, reasonOf, open, onOpen, readOnly = false }: {
  spec: FormSpec; form: FormDelta; /** what is in use now: a question it already has keeps its type */ base: FormDelta; onChange: (form: FormDelta) => void;
  /** Why Skyline needs a question ("" = it can be removed). */ reasonOf: (name: string) => string; open: string | null; onOpen: (name: string | null) => void; readOnly?: boolean;
}) {
  const setForm = onChange, setOpen = onOpen, letter = spec.letter;
  const skyline = useMemo(() => currentFields(spec.sections, null, spec.steps), [spec]);
  const nowFields = useMemo(() => currentFields(spec.sections, form, spec.steps), [spec, form]);
  const switchOf = (f: CurrentField) => requiredSwitch(f, skyline, reasonOf(f.name));
  const canSwitch = (f: CurrentField) => { const w = switchOf(f); return f.required ? w.off : w.on; };
  // back to Skyline's own setting drops the change instead of keeping a note of it
  // rule-policy: technical studio-forms 2026-12-29 owner (STUDIO-FORMS): the Required switch follows what the server accepts (fixed rules STUDIO-FORMS); no configurable value.
  const setRequired = (f: CurrentField, required: boolean) => { const own = skyline.find((s) => s.name === f.name); if (!own || own.required !== required || f.name.startsWith("x_")) return setForm(changeField(form, f.name, { required }));
    const { required: _drop, ...rest } = form.changed[f.name] ?? {}; void _drop; const changed = { ...form.changed }; if (Object.keys(rest).length) changed[f.name] = rest; else delete changed[f.name]; setForm({ ...form, changed }); };
  const edit = (f: AddedField) => setForm({ ...form, added: form.added.map((a) => (a.key === f.key ? f : a)) });
  // the order of the added questions of one place
  const swapWith = (key: string, by: -1 | 1) => { const me = form.added.find((a) => a.key === key), near = form.added.filter((a) => a.step === me?.step); return near[near.findIndex((a) => a.key === key) + by]; };
  const swap = (key: string, by: -1 | 1) => { const other = swapWith(key, by); if (!other) return; const list = [...form.added], i = list.findIndex((a) => a.key === key), j = list.indexOf(other); [list[i], list[j]] = [list[j], list[i]]; setForm({ ...form, added: list }); };
  return <div className="space-y-3" data-testid="form-all">
    {spec.steps.map((s) => {
      const own = nowFields.filter((f) => f.step === s.id), gone = skyline.filter((f) => f.step === s.id && form.removed.includes(f.name));
      if (!own.length && !gone.length) return null;
      return <section key={s.id}><h4 className="text-xs font-semibold uppercase tracking-wide text-foreground-600">{s.label}</h4>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200">{own.map((f) => {
          const mine = form.added.find((a) => a.key === f.name), why = mine ? "" : reasonOf(f.name);
          return <li key={f.name} className="px-3 py-2 text-sm" data-testid={`form-question-${f.name}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
              <span>{f.label} <span className="text-xs text-foreground-500">{typeText(f)}{f.required ? " · required" : ""}</span> {mine ? <Badge tone="success">{base.added.some((a) => a.key === f.name) ? "Added" : "New"}</Badge> : null}</span>
              <span className="flex items-center gap-1.5">{why ? <span className="text-xs text-foreground-500" title={why}><i className="ri-lock-line" aria-hidden="true" /> Stays: {why}</span> : null}
                {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
                {mine && !readOnly ? <><button type="button" className="px-1 text-foreground-500 hover:text-foreground-900 disabled:opacity-30" disabled={!swapWith(f.name, -1)} title="Move up" aria-label="Move up" onClick={() => swap(f.name, -1)} data-testid="question-up"><i className="ri-arrow-up-line" aria-hidden="true" /></button><button type="button" className="px-1 text-foreground-500 hover:text-foreground-900 disabled:opacity-30" disabled={!swapWith(f.name, 1)} title="Move down" aria-label="Move down" onClick={() => swap(f.name, 1)} data-testid="question-down"><i className="ri-arrow-down-line" aria-hidden="true" /></button></> : null}
                {readOnly || (!mine && spec.ownFixed) ? null : <Button size="sm" variant="ghost" onClick={() => setOpen(open === f.name ? null : f.name)} data-testid="question-edit">{open === f.name ? "Close" : "Edit"}</Button>}
                {why || readOnly ? null : <Button size="sm" variant="ghost" onClick={() => setForm(removeField(form, f.name))} data-testid="question-remove">Remove</Button>}</span></div>
            {open === f.name && !readOnly ? (mine ? <DocumentFieldEditor field={mine} spec={spec} fields={nowFields} fixedType={base.added.some((a) => a.key === f.name)} onChange={edit} />
              : <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
                <label className="text-xs text-foreground-600">Label<input className="mt-1 w-full rounded-md border border-background-300 px-3 py-2 text-sm text-foreground-950" value={f.label} maxLength={200} onChange={(e) => setForm(changeField(form, f.name, { label: e.target.value }))} data-testid="question-label" /></label>
                {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
                <label className="text-xs text-foreground-600">Help text<input className="mt-1 w-full rounded-md border border-background-300 px-3 py-2 text-sm text-foreground-950" value={f.help ?? ""} maxLength={500} onChange={(e) => setForm(changeField(form, f.name, { help: e.target.value }))} /></label>
                {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
{canSwitch(f) ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={f.required} onChange={(e) => setRequired(f, e.target.checked)} data-testid="question-required" /> Required</label>
                  : <p className="flex items-center gap-1.5 text-sm text-foreground-600" data-testid="question-required-locked"><i className="ri-lock-line" aria-hidden="true" />{f.required ? "Required" : "Optional"}: {why ? `stays so, ${why}` : brandText("set by SLIT's form")}.</p>}
                <p className="text-xs text-foreground-500 sm:col-span-2">To ask something only after a Yes/No or a choice, add a new question and set when it shows.</p>
              </div>) : null}
          </li>;
        })}{gone.map((f) => <li key={f.name} className="flex items-center justify-between px-3 py-2 text-sm text-foreground-500"><s>{f.label}</s>{readOnly ? <span>Not asked</span> : <Button size="sm" variant="ghost" onClick={() => setForm(keepField(form, f.name))}>Put back</Button>}</li>)}</ul></section>;
    })}
    {letter && skyline.length ? <details className="rounded-md border border-background-200 px-3 py-2 text-sm" data-testid="form-details"><summary className="cursor-pointer font-medium">{skyline.length} {brandText("details Skyline fills by itself")}</summary>
      <p className="mt-2 text-foreground-600">{skyline.map((f) => f.label).join(", ")}. To change them, use Edit.</p></details> : null}</div>;
}
