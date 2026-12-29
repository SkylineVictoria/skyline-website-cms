// PAYROLL-ONE-PLACE (owner 2026-12-29): the super and regular extras parts of the Payroll form.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screens only; what is required and what goes to Xero is decided on the server (fixedRules.ts); no configurable value.
import { useState, type ReactNode } from "react";
import { ALERT, LINK, NOTICE } from "@/components/hr/HrUi";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { xeroCall, type PayExtraKind, type Payroll, type PayrollInput } from "@/lib/hrmsApi";
import { EMPTY_SUPER } from "./xeroText";

export type SuperForm = NonNullable<PayrollInput["super"]>;
export type ExtraForm = NonNullable<PayrollInput["extras"]>[number];
type Problems = Record<string, string>;
type Found = { usi: string; abn: string; name: string };
const Bad = ({ text, id }: { text?: string; id: string }) => (text ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700" data-testid={`payroll-error-${id}`}>{text}</p> : null);

export function SuperFields({ value, onChange, choices, saved, problems, disabled, canFind, required }: {
  value: SuperForm; onChange: (next: Partial<SuperForm>) => void; choices: Payroll["choices"]; /** What is saved: its bank account is shown masked. */ saved: Payroll["here"]["super"]; problems: Problems; disabled: boolean; /** Why a fund cannot be looked up now ("" when it can). */ canFind: string; required: boolean;
}) {
  const funds = (choices?.funds ?? []).filter((f) => f.type !== "SMSF"), standard = funds.find((f) => f.id === choices?.defaultFundId);
  const [term, setTerm] = useState(""), [found, setFound] = useState<Found[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const find = async () => {
    const t = term.replace(/\s/g, "").toUpperCase();
    setBusy(true); setError(""); setFound(null);
    try { setFound((await xeroCall<{ products: Found[] }>({ action: "funds", ...(/^\d{11}$/.test(t) ? { abn: t } : { usi: t }) })).products); }
    catch (e) { setError(e instanceof Error ? e.message : "Xero could not be reached."); } finally { setBusy(false); }
  };
  const take = (f: Found) => { const there = funds.find((x) => x.usi && x.usi.toUpperCase() === f.usi.toUpperCase()); onChange(there ? { fundId: there.id, fundName: there.name, fundAbn: there.abn, usi: there.usi } : { fundId: "", fundName: f.name.slice(0, 100), fundAbn: f.abn, usi: f.usi }); setFound(null); setTerm(""); };
  const text = (key: keyof SuperForm, label: string, bad: string, props: Record<string, unknown> = {}) => <div><Field label={label} required={required} hint={props.hint as string | undefined}><TextInput value={value[key]} disabled={disabled} aria-invalid={!!problems[bad]} autoComplete="off" onChange={(e) => onChange({ [key]: e.target.value })} data-testid={`payroll-super-${key}`} {...{ ...props, hint: undefined }} /></Field><Bad text={problems[bad]} id={bad} /></div>;
  const account = value.choice === "smsf" && saved.choice === "smsf" && saved.last3;
  return <div className="space-y-3" data-testid="payroll-super">
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Field label="Where their super goes" required={required}><Select value={value.choice} disabled={disabled} onChange={(e) => onChange({ ...EMPTY_SUPER, member: value.member, choice: e.target.value })} data-testid="payroll-super-choice">
        <option value="">Not answered yet</option><option value="own">Their own fund</option><option value="default" disabled={!standard}>{standard ? `Our default fund: ${standard.name}` : "Our default fund (not chosen in setup yet)"}</option><option value="smsf">Their self-managed fund</option></Select></Field><Bad text={problems.superChoice} id="superChoice" /></div>
      {value.choice ? text("member", "Member number", "superMember", { maxLength: 30 }) : null}
    </div>
    {value.choice === "default" ? <p className="text-xs text-foreground-600">If they chose no fund, ask the ATO for their stapled fund before using ours.</p> : null}
    {value.choice === "own" ? <>
      <Field label="Fund" required={required}><Select value={value.fundId || (value.fundName ? "new" : "")} disabled={disabled} onChange={(e) => { const f = funds.find((x) => x.id === e.target.value); if (f) onChange({ fundId: f.id, fundName: f.name, fundAbn: f.abn, usi: f.usi }); else if (!e.target.value) onChange({ fundId: "", fundName: "", fundAbn: "", usi: "" }); }} data-testid="payroll-super-fund">
        <option value="">{funds.length ? "Choose a fund already in Xero…" : "No fund in Xero yet: find it below"}</option>{!value.fundId && value.fundName ? <option value="new">{value.fundName} (added to Xero when you save)</option> : null}{funds.map((f) => <option key={f.id} value={f.id}>{f.name}{f.usi ? ` (${f.usi})` : ""}</option>)}</Select></Field>
      <Bad text={problems.superFund} id="superFund" />
      <div className="flex flex-wrap items-end gap-2"><div className="min-w-0 flex-1 basis-52"><Field label="Not in the list? Find it by USI or ABN"><TextInput value={term} maxLength={24} disabled={disabled || busy || !!canFind} autoComplete="off" onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (term.trim().length > 5) void find(); } }} data-testid="payroll-super-term" /></Field></div>
        <Button variant="outline" disabled={disabled || busy || !!canFind || term.trim().length < 6} title={canFind} onClick={() => void find()} data-testid="payroll-super-find">{busy ? "Looking…" : "Find"}</Button></div>
      {canFind ? <p className="text-xs text-foreground-600">{canFind}</p> : null}
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {found ? found.length ? <ul className={`${NOTICE} divide-y divide-background-200`} data-testid="payroll-super-found">{found.slice(0, 20).map((f) => <li key={`${f.usi}${f.abn}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="min-w-0 break-words">{f.name}<span className="block text-xs text-foreground-600">USI {f.usi || "none"} · ABN {f.abn || "none"}</span></span><Button size="sm" onClick={() => take(f)} data-testid={`payroll-super-take-${f.usi}`}>Use this fund</Button></li>)}</ul>
        : <p role="status" className={NOTICE}>Xero knows no fund with that number. Check it with the employee.</p> : null}
    </> : null}
    {value.choice === "smsf" ? <div className="grid gap-3 sm:grid-cols-2">
      {text("fundName", "Name of the fund", "superFundName", { maxLength: 100 })}{text("fundAbn", "ABN of the fund", "superFundAbn", { maxLength: 14, inputMode: "numeric" })}
      {text("bsb", "BSB", "superBsb", { maxLength: 7, inputMode: "numeric", placeholder: account ? saved.bsb : "062-000" })}{text("accountNumber", "Account number", "superAccount", { maxLength: 12, inputMode: "numeric", placeholder: account ? `Ending ${saved.last3}, stays when left blank` : "12345678" })}
      {text("accountName", "Account name", "superAccountName", { maxLength: 100 })}{text("serviceAddress", "Electronic service address", "superServiceAddress", { maxLength: 40, hint: "Their fund's administrator gives it, for example SMSFdataflow." })}
    </div> : null}
  </div>;
}

const KINDS: [PayExtraKind, "allowances" | "deductions" | "reimbursements", string][] = [["allowance", "allowances", "Allowances"], ["deduction", "deductions", "Deductions"], ["reimbursement", "reimbursements", "Reimbursements"]];
export function ExtrasFields({ value, onChange, choices, names, problems, disabled }: { value: ExtraForm[]; onChange: (next: ExtraForm[]) => void; choices: Payroll["choices"]; /** Names of what was chosen before. */ names: Record<string, string>; problems: Problems; disabled: boolean }) {
  const any = KINDS.some(([, list]) => choices?.[list].length), row = (i: number, next: Partial<ExtraForm>) => onChange(value.map((x, j) => (j === i ? { ...x, ...next } : x)));
  let note: ReactNode = null;
  if (!any) note = <p className="text-sm text-foreground-600" data-testid="payroll-extras-none">Xero has no fixed-amount allowance, deduction or reimbursement to choose from.</p>;
  return <div className="space-y-3" data-testid="payroll-extras">
    {value.map((x, i) => <div key={i} className="grid items-start gap-2 border-t border-background-200 pt-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]" data-testid={`payroll-extra-${i}`}>
      <Field label="Pay item in Xero"><Select value={x.id ? `${x.kind}:${x.id}` : ""} disabled={disabled} onChange={(e) => { const [kind, ...id] = e.target.value.split(":"); row(i, { kind: (kind || "allowance") as PayExtraKind, id: id.join(":") }); }} data-testid={`payroll-extra-item-${i}`}>
        <option value="">Choose…</option>{x.id && !KINDS.some(([kind, list]) => kind === x.kind && choices?.[list].some((o) => o.id === x.id)) ? <option value={`${x.kind}:${x.id}`}>{names[`${x.kind}:${x.id}`] || "Chosen before"} (no longer in Xero)</option> : null}
        {KINDS.map(([kind, list, label]) => (choices?.[list].length ? <optgroup key={kind} label={label}>{choices[list].map((o) => <option key={o.id} value={`${kind}:${o.id}`}>{o.name}</option>)}</optgroup> : null))}</Select></Field>
      <Field label="Each pay (AUD)"><TextInput value={x.amount} inputMode="decimal" maxLength={9} disabled={disabled} aria-invalid={!!problems[`extra${i}`]} onChange={(e) => row(i, { amount: e.target.value })} data-testid={`payroll-extra-amount-${i}`} /></Field>
      <button type="button" className={`${LINK} py-2 text-sm sm:mt-7`} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))} data-testid={`payroll-extra-remove-${i}`}>Remove</button>
      {x.kind === "reimbursement" && x.id ? <div className="sm:col-span-3"><Field label="What it is for (optional)"><TextInput value={x.description} maxLength={50} disabled={disabled} onChange={(e) => row(i, { description: e.target.value })} data-testid={`payroll-extra-text-${i}`} /></Field></div> : null}
      <div className="sm:col-span-3"><Bad text={problems[`extra${i}`]} id={`extra${i}`} /></div></div>)}
    <Bad text={problems.extras} id="extras" />{note}
    {any && value.length < 20 ? <Button size="sm" variant="outline" icon="ri-add-line" disabled={disabled} onClick={() => onChange([...value, { kind: "allowance", id: "", amount: "", description: "" }])} data-testid="payroll-extra-add">Add a regular extra</Button> : null}
  </div>;
}
