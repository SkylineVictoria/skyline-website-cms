// XERO-BANK-TAX (owner 2026-12-28): the tax questions of the Add to Xero and Tax details drawers. No answer is chosen beforehand; each field shows its own error.
// rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): screens only; what is required is decided in the database (fixedRules.ts); no configurable value.
import type { CSSProperties } from "react";
import { Field, Select, TextInput } from "@/pages/admin/components/ui";
import type { TaxForm } from "@/lib/hrmsApi";
import { JOB_TYPE, RESIDENCY, TFN_PROMISE, TFN_REASON } from "./xeroText";

// Dots while typing. Not a password field: a browser would offer to save it.
const MASK = { WebkitTextSecurity: "disc" } as CSSProperties;
const Problem = ({ text, testId }: { text?: string; testId: string }) => (text ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700" data-testid={testId}>{text}</p> : null);

/** A tax file number: kept only in this form until it is sent, then cleared. */
export function TfnInput({ value, onChange, disabled, problem, label = "Tax file number" }: { value: string; onChange: (next: string) => void; disabled?: boolean; problem?: string; label?: string }) {
  return <div><Field label={label} required hint={TFN_PROMISE}><TextInput value={value} disabled={disabled} aria-invalid={!!problem} onChange={(e) => onChange(e.target.value.replace(/[^\d\s-]/g, ""))} type="text" inputMode="numeric" maxLength={14} autoComplete="off" autoCorrect="off" spellCheck={false}
    data-1p-ignore data-lpignore="true" style={MASK} data-testid="tfn-input" /></Field><Problem text={problem} testId="tfn-error" /></div>;
}

export default function TaxFields({ value, onChange, ask, problems, disabled, tfn, onTfn, numberOff, known }: {
  value: TaxForm; onChange: (next: Partial<TaxForm>) => void; /** Which questions to show. */ ask: (field: keyof TaxForm) => boolean; problems: Record<string, string>; disabled?: boolean;
  tfn: string; onTfn: (next: string) => void; /** Why a number cannot be typed now. */ numberOff?: string; /** What is known already: the choice may stay empty. */ known?: string;
}) {
  const pick = (key: "taxResidency" | "taxThreshold" | "studyLoan" | "jobType", label: string, options: [string, string][], hint?: string, off?: string) => ask(key) ? <div><Field label={label} required={!off} hint={off || hint}>
    <Select value={off ? "" : value[key]} disabled={disabled || !!off} aria-invalid={!!problems[key]} onChange={(e) => onChange({ [key]: e.target.value })} data-testid={`tax-${key}`}><option value="">{off ? "No" : "Choose…"}</option>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field><Problem text={problems[key]} testId={`tax-error-${key}`} /></div> : null;
  const yesNo: [string, string][] = [["yes", "Yes"], ["no", "No"]];
  return <div className="grid gap-3 sm:grid-cols-2">
    {pick("taxResidency", "Resident for tax", Object.entries(RESIDENCY))}
    {pick("taxThreshold", "Claims the tax-free threshold", yesNo, "From one employer only.", value.taxResidency === "foreign" ? "A foreign resident cannot claim it." : "")}
    {pick("studyLoan", "Has a study or training loan", yesNo, "For example HELP, VSL or TSL.")}
    {pick("jobType", "Job type for tax", Object.entries(JOB_TYPE))}
    {ask("tfn") ? <div><Field label="Tax file number" required={!known} hint={numberOff || undefined}><Select value={value.tfn} disabled={disabled} aria-invalid={!!problems.tfn} onChange={(e) => { onTfn(""); onChange({ tfn: e.target.value }); }} data-testid="tax-tfn">
      <option value="">{known || "Choose…"}</option><option value="number" disabled={!!numberOff}>They gave one</option>{Object.entries(TFN_REASON).map(([v, t]) => <option key={v} value={v}>No number: {t.toLowerCase()}</option>)}</Select></Field><Problem text={value.tfn === "number" ? "" : problems.tfn} testId="tax-error-tfn" /></div> : null}
    {ask("tfn") && value.tfn === "number" ? <TfnInput value={tfn} onChange={onTfn} disabled={disabled} problem={problems.tfn} label="Type the number" /> : null}
  </div>;
}
