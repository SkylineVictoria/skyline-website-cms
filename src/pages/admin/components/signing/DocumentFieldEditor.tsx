import { Field, TextInput, Select } from "@/pages/admin/components/ui";
import type { FormSpec } from "@/lib/documentForms";
import { FIELD_TYPES, FIELD_TYPE_LABEL, fieldProblem, type AddedField, type CurrentField, type FilledBy, type FormFieldType } from "../../../../../supabase/functions/_shared/document-form";

/** DYNAMIC-DOCUMENTS: one added question: label, type, choices, required, help, step, who fills it, when it is shown and what it does. */
export default function DocumentFieldEditor({ field, spec, fields, fixedType, onChange }: {
  field: AddedField; spec: FormSpec; fields: CurrentField[]; /** Already in use: its type stays (another type is another question). */ fixedType: boolean; onChange: (next: AddedField) => void;
}) {
  const set = (patch: Partial<AddedField>) => onChange({ ...field, ...patch });
  const shownBy = fields.filter((f) => f.name !== field.key && (f.type === "yes_no" || f.type === "choice"));
  const parent = shownBy.find((f) => f.name === field.showIf?.field);
  const problem = fieldProblem(field);
  return <div className="mt-3 grid gap-3 rounded-md border border-background-300 bg-background-50 p-3 sm:grid-cols-2" data-testid={`field-editor-${field.key}`}>
    <Field label="Question" required><TextInput value={field.label} maxLength={200} onChange={(e) => set({ label: e.target.value })} data-testid="field-label" /></Field>
    <Field label="Type" hint={fixedType ? "Kept while in use. For another type, remove it and add a new question." : undefined}>
      <Select value={field.type} disabled={fixedType} data-testid="field-type" onChange={(e) => { const type = e.target.value as FormFieldType; set({ type, choices: type === "choice" ? field.choices ?? ["", ""] : undefined }); }}>
        {(spec.types ?? FIELD_TYPES).map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t]}</option>)}</Select></Field>
    {field.type === "choice" ? <label className="block text-sm sm:col-span-2"><span className="mb-1.5 block text-label font-medium text-foreground-800">Choices, one on each line</span>
      <textarea rows={4} className="w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={(field.choices ?? []).join("\n")} onChange={(e) => set({ choices: e.target.value.split("\n") })} data-testid="field-choices" /></label> : null}
    <Field label={spec.letter ? "Printed after" : "Step"}><Select value={field.step} onChange={(e) => set({ step: e.target.value })} data-testid="field-step">{spec.steps.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></Field>
    <Field label="Who fills it in"><Select value={field.by} onChange={(e) => set({ by: e.target.value as FilledBy })} data-testid="field-by">{spec.who.map((w) => <option key={w} value={w}>{spec.whoLabel[w]}</option>)}</Select></Field>
    <Field label="Help text (optional)"><TextInput value={field.help ?? ""} maxLength={500} onChange={(e) => set({ help: e.target.value || undefined })} /></Field>
    {spec.links.length ? <Field label="What does it do?"><Select value={field.link ?? ""} onChange={(e) => set({ link: e.target.value || undefined })} data-testid="field-link">
      <option value="">Only store and print</option>{["text", "long_text"].includes(field.type) ? spec.links.map((l) => <option key={l.value} value={l.value}>{l.label}</option>) : null}</Select></Field> : null}
    {spec.letter ? <p className="self-center text-sm text-foreground-600 sm:col-span-2">Staff must answer it before the letter is made; the answer prints on its own line.</p> : <><Field label="Shown"><Select value={field.showIf?.field ?? ""} data-testid="field-show" onChange={(e) => set({ showIf: e.target.value ? { field: e.target.value, equals: [] } : undefined })}>
      <option value="">Always</option>{shownBy.map((f) => <option key={f.name} value={f.name}>{`Only by “${f.label}”`}</option>)}</Select></Field>
    {field.showIf ? <Field label="When the answer is"><Select value={field.showIf.equals[0] ?? ""} data-testid="field-show-answer" onChange={(e) => set({ showIf: { field: field.showIf!.field, equals: e.target.value ? [e.target.value] : [] } })}>
      <option value="">Select</option>{(parent?.type === "yes_no" ? ["Yes", "No"] : parent?.choices ?? field.showIf.equals).map((c) => <option key={c} value={c}>{c}</option>)}</Select></Field> : null}
    <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-4 w-4" checked={field.required} onChange={(e) => set({ required: e.target.checked })} data-testid="field-required" /> Must be answered</label></>}
    {problem ? <p role="alert" className="text-sm text-red-800 sm:col-span-2">{problem}</p> : null}
  </div>;
}
