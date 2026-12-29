import { useRef, useState } from "react";
import SignatureInput from "@/components/signing/SignatureInput";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { FieldError, WIZARD_INPUT as INPUT, WIZARD_LABEL as LABEL, WizardLabel, WizardTextField } from "@/components/shared/wizard/fields";
import { answerText, conditionHolds, type AddedField } from "../../../../supabase/functions/_shared/document-form";

/**
 * DYNAMIC-DOCUMENTS (owner 2026-12-24): one question a document version added, in the wizard's own style. The same control on the wizard,
 * the application page, the agency's onboarding form and the staff screens. A file is uploaded by `onUpload`, which gives back what is
 * stored: the file's name as the answer and its document id beside it.
 */
export function AddedFieldInput({ field, value, onChange, error, disabled, note, onUpload, idPrefix = "wizard-", nameless }: {
  field: AddedField; value: string; onChange: (value: string, documentId?: string) => void; error?: string;
  disabled?: boolean; /** Under the question (who answers it). */ note?: string;
  onUpload?: (file: File) => Promise<{ id: string; filename: string }>; idPrefix?: string;
  /** The page keeps the answer in its own hidden input of that name. */
  nameless?: boolean;
}) {
  const name = nameless ? undefined : field.key;
  // the pad stays open while the person is still drawing or typing
  const [signing, setSigning] = useState(!value);
  const id = `${idPrefix}${field.key}`;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const help = [field.help, note].filter(Boolean).map((t) => <p key={t} className="mt-1 text-xs text-foreground-600">{t}</p>);
  if (disabled) {
    return <div data-field={field.key} data-testid={`added-${field.key}`}><p className={LABEL}>{field.label}</p>
      {field.type === "signature" && value ? <img src={value} alt={`${field.label}: signed`} className="h-16 rounded border border-background-200 bg-white p-1" /> : <p className="text-sm text-foreground-900">{answerText(field, value) || "—"}</p>}{help}</div>;
  }
  const body = () => {
    switch (field.type) {
      case "text": case "number": case "date":
        return <WizardTextField id={id} name={name} label={field.label} value={value} required={field.required} error={error} maxLength={field.type === "text" ? 500 : 24}
          type={field.type === "date" ? "date" : undefined} inputMode={field.type === "number" ? "text" : undefined} onChange={(v) => onChange(v)}>{help}</WizardTextField>;
      case "long_text":
        return <><WizardLabel htmlFor={id} required={field.required}>{field.label}</WizardLabel>
          <textarea id={id} name={name} rows={4} maxLength={4000} value={value} aria-invalid={Boolean(error)} className={INPUT} onChange={(e) => onChange(e.target.value)} />{help}<FieldError text={error} /></>;
      case "yes_no":
        return <fieldset><legend className={LABEL}>{field.label}{field.required ? <span className="text-primary-600"> *</span> : null}</legend>
          <div className="flex gap-5 text-sm">{["Yes", "No"].map((o) => <label key={o} className="flex items-center gap-2"><input type="radio" name={name ?? `${id}-choice`} form={nameless ? "none" : undefined} value={o} checked={value === o} onChange={() => onChange(o)} /> {o}</label>)}</div>
          {help}<FieldError text={error} /></fieldset>;
      // FORM-WORKSPACE (owner 2026-12-29: "radio buttons, yes no properly"): up to five answers show as radio buttons, like a multiple-choice question; more as a list
      case "choice":
        // rule-policy: technical form-workspace 2026-12-29 owner (FORM-WORKSPACE): required / optional marks, radio choices and the workspace preview; display only.
        if ((field.choices ?? []).length <= 5) return <fieldset><legend className={LABEL}>{field.label}{field.required ? <span className="text-primary-600"> *</span> : null}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">{(field.choices ?? []).map((o) => <label key={o} className="flex items-center gap-2"><input type="radio" name={name ?? `${id}-choice`} form={nameless ? "none" : undefined} value={o} checked={value === o} onChange={() => onChange(o)} /> {o}</label>)}</div>
          {help}<FieldError text={error} /></fieldset>;
        return <><WizardLabel htmlFor={id} required={field.required}>{field.label}</WizardLabel>
          <SearchableSelect id={id} name={name} value={value} aria-invalid={Boolean(error)} className={INPUT} onChange={(e) => onChange(e.target.value)}>
            <option value="">Select</option>{(field.choices ?? []).map((c) => <option key={c} value={c}>{c}</option>)}</SearchableSelect>{help}<FieldError text={error} /></>;
      case "signature":
        return <><p className={LABEL}>{field.label}{field.required ? <span className="text-primary-600"> *</span> : null}</p>
          {value && !signing ? <div className="flex items-center gap-3"><img src={value} alt="Signed" className="h-16 rounded border border-background-200 bg-white p-1" />
            <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => { setSigning(true); onChange(""); }}>Sign again</button></div>
            : <SignatureInput testId={`added-${field.key}-pad`} onChange={(v) => onChange(v ? `data:image/png;base64,${v.png}` : "")} />}
          {help}<FieldError text={error} /></>;
      default:
        return <><WizardLabel htmlFor={id} required={field.required}>{field.label}</WizardLabel>
          {value ? <p className="mb-1.5 flex flex-wrap items-center gap-2 text-sm"><i className="ri-attachment-2" aria-hidden="true" /> <span className="break-all">{value}</span>
            <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => onChange("", "")}>Remove</button></p> : null}
          <input ref={input} id={id} type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy || !onUpload} className={`${INPUT} file:mr-3 file:rounded file:border-0 file:bg-background-200 file:px-3 file:py-1`}
            onChange={(e) => { const file = e.target.files?.[0]; if (!file || !onUpload) return; setBusy(true); setProblem("");
              void onUpload(file).then((d) => onChange(d.filename, d.id), (x: unknown) => setProblem(x instanceof Error ? x.message : "The file could not be uploaded.")).finally(() => { setBusy(false); if (input.current) input.current.value = ""; }); }} />
          {busy ? <p className="mt-1 text-xs text-foreground-600" role="status">Uploading…</p> : null}{help}<FieldError text={problem || error} /></>;
    }
  };
  return <div data-field={field.key} data-testid={`added-${field.key}`}>{body()}</div>;
}

/** The added questions of one step, shown when their condition holds. `readOnly` says why a question cannot be answered here ("" = it can). */
export default function AddedFields({ fields, answers, errors, onChange, readOnly, note, onUpload, idPrefix }: {
  fields: AddedField[]; answers: Record<string, unknown>; errors: Record<string, string>; onChange: (name: string, value: string) => void;
  readOnly?: (field: AddedField) => string; note?: (field: AddedField) => string; onUpload?: (field: AddedField, file: File) => Promise<{ id: string; filename: string }>; idPrefix?: string;
}) {
  const shown = fields.filter((f) => conditionHolds(f.showIf, answers));
  if (!shown.length) return null;
  return <div className="mt-5 space-y-5" data-testid="added-fields">{shown.map((f) => {
    const why = readOnly?.(f) ?? "";
    return <AddedFieldInput key={f.key} field={f} value={String(answers[f.key] ?? "")} error={errors[f.key]} disabled={Boolean(why)} note={why || note?.(f)} idPrefix={idPrefix}
      onUpload={onUpload ? (file) => onUpload(f, file) : undefined} onChange={(v, doc) => { onChange(f.key, v); if (doc !== undefined) onChange(`${f.key}__doc`, doc); }} />;
  })}</div>;
}
