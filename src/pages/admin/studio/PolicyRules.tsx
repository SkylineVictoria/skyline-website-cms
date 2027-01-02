// POLICY-RULE-VARIABLES (owner 2027-01-02: "for policy when you start wizard, second page give variables which are used in policy
// like form, and also those must go on policy rules page so user knows which rules are getting used").
// RulePicker: the wizard's second page: tick the rules (values on Compliance, Rules) the policy relies on; each becomes a variable the
// system fills with the current value. PolicyRules: on the policy's own page, the rules it uses with their values, and changing them.
// rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { itemRules, ruleVariables, setItemRules, tokenText, type RuleVariable } from "@/lib/policyRules";

const AREA: Record<string, string> = { cricos: "Overseas students (CRICOS)", complaints: "Complaints and appeals", privacy: "Privacy", records: "Records", certification: "Certificates", avetmiss: "AVETMISS reporting" };
const areaOf = (v: RuleVariable) => AREA[v.key.split(".")[0]] ?? "Other";

// VARIABLES-AI (owner 2027-01-02: "variable is mess ... it calls AI for that policy and allow user to change"): `plain` shows each rule in
// plain words with its value now (no variable text, no Copy), the ticked ones first and the rest folded away.
// rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
export function RulePicker({ value, onChange, plain = false }: { value: string[]; onChange: (keys: string[]) => void; plain?: boolean }) {
  const [all, setAll] = useState<RuleVariable[] | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => { ruleVariables().then(setAll, (e: Error) => setError(e.message)); }, []);
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
  const copy = async (v: RuleVariable) => { try { await navigator.clipboard.writeText(tokenText(v.token)); setCopied(v.key); } catch { setCopied(""); } };
  if (error) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!all) return <p className="text-sm text-foreground-500">Loading the rules…</p>;
  const areas = [...new Set(all.map(areaOf))];
  if (plain) {
    const row = (v: RuleVariable) => <li key={v.key}><label className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2">
      {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
      <input type="checkbox" className="h-5 w-5 shrink-0" checked={value.includes(v.key)} onChange={() => toggle(v.key)} data-testid={`policy-rule-${v.key}`} />
      <span className="min-w-0 flex-1 font-medium text-foreground-950">{v.label}</span><strong className="text-foreground-800">{v.words}</strong></label></li>;
    const on = all.filter((v) => value.includes(v.key)), off = all.filter((v) => !value.includes(v.key));
    // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
    return <div className="space-y-3 text-sm" data-testid="policy-rule-picker">
      {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
      {on.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="policy-rule-on">{on.map(row)}</ul> : <p className="rounded-md border border-dashed border-background-300 p-3 text-foreground-600" data-testid="policy-rule-none">No rule is chosen for this policy.</p>}
      {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
      {off.length ? <details className="rounded-md border border-background-200"><summary className="min-h-[44px] cursor-pointer px-3 py-3 font-semibold text-foreground-800" data-testid="policy-rule-more">Add another rule ({off.length})</summary><ul className="divide-y divide-background-200 border-t border-background-200">{off.map(row)}</ul></details> : null}
    </div>;
  }
  return (
    // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
    <div className="space-y-3 text-sm" data-testid="policy-rule-picker">
      {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
      <p className="text-foreground-700">Tick the rules this policy relies on. Each is a variable: write it in the policy and the system fills in the value the college works to now, from Compliance, Rules. When that value changes, the policy's next print shows the new one. {value.length ? <strong>{value.length} chosen.</strong> : "You can continue without any."}</p>
      {areas.map((area) => (
        <fieldset key={area} className="rounded-md border border-background-200">
          <legend className="ml-2 px-1 text-xs font-semibold uppercase tracking-wide text-foreground-600">{area}</legend>
          <ul className="divide-y divide-background-200">
            {all.filter((v) => areaOf(v) === area).map((v) => (
              <li key={v.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <label className="flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-3">
                  {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
                  <input type="checkbox" className="h-5 w-5 shrink-0" checked={value.includes(v.key)} onChange={() => toggle(v.key)} data-testid={`policy-rule-${v.key}`} />
                  <span className="min-w-0"><span className="block font-medium text-foreground-950">{v.label}</span><span className="block text-xs text-foreground-600">Now: <strong>{v.words}</strong>{v.source ? ` · ${v.source}` : ""}</span></span>
                </label>
                <span className="font-mono text-xs text-foreground-700">{tokenText(v.token)}</span>
                <button type="button" onClick={() => void copy(v)} className="min-h-[36px] rounded-md border border-background-300 bg-white px-3 text-xs font-semibold">{copied === v.key ? "Copied" : "Copy"}</button>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}

/** The chosen rules as a short list for the Write step: what to type for each. */
export function RuleChips({ keys }: { keys: string[] }) {
  const [all, setAll] = useState<RuleVariable[]>([]);
  useEffect(() => { if (keys.length) ruleVariables().then(setAll, () => setAll([])); }, [keys.length]);
  const chosen = all.filter((v) => keys.includes(v.key));
  if (!chosen.length) return null;
  return (
    // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
    <div className="rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="policy-rule-chips">
      {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
      <p className="mb-2 font-semibold text-foreground-950">Rules chosen for this policy: write the variable where the policy states the value.</p>
      <ul className="space-y-1">{chosen.map((v) => <li key={v.key} className="flex flex-wrap gap-x-3"><span className="font-mono text-xs">{tokenText(v.token)}</span><span className="text-foreground-700">{v.label}: {v.words}</span></li>)}</ul>
    </div>
  );
}

export default function PolicyRules({ item, canChange }: { item: string; canChange: boolean }) {
  const [rules, setRules] = useState<RuleVariable[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { itemRules(item).then(setRules, (e: Error) => setError(e.message)); }, [item]);
  const save = async () => { if (!editing) return; setBusy(true); setError(""); try { setRules(await setItemRules(item, editing)); setEditing(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
    <div className="rounded-md border border-background-200 p-3 text-sm" data-testid="policy-rules">
      <div className="flex flex-wrap items-center gap-2">
        {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
        <h3 className="min-w-0 flex-1 font-heading text-sm font-semibold text-foreground-950">Rules this policy uses</h3>
        <Link to="/admin/compliance?tab=rules" className="text-xs font-semibold text-primary-700 underline">Compliance, Rules</Link>
        {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
        <button type="button" disabled={!canChange || !rules} title={!canChange ? "Only an Admin changes the rules of a policy." : undefined} onClick={() => setEditing((rules ?? []).filter((r) => r.chosen).map((r) => r.key))}
          /* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */
          className="min-h-[36px] rounded-md border border-background-300 bg-white px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:text-foreground-400" data-testid="policy-rules-change">Choose rules</button>
      </div>
      {error ? <p role="alert" className="mt-2 text-red-700">{error}</p> : null}
      {rules === null && !error ? <p className="mt-2 text-foreground-500">Loading…</p> : null}
      {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
      {rules && !rules.length ? <p className="mt-2 text-foreground-600">No rule is linked to this policy yet. Choose the ones it relies on, so a change to a rule shows which policies to read again.</p> : null}
      {rules?.length ? <ul className="mt-2 divide-y divide-background-200">{rules.map((r) => (
        // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
        <li key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid={`policy-rule-row-${r.key}`}>
          <span className="min-w-0 flex-1"><span className="block font-medium text-foreground-950">{r.label}</span><span className="block text-xs text-foreground-600">Now: <strong>{r.words}</strong>{r.source ? ` · ${r.source}` : ""}</span></span>
          {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
          <span className="text-xs text-foreground-600">{r.inText ? "Written in the policy as a variable" : "Chosen; not written in the text yet"}</span>
        </li>))}</ul> : null}
      {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
      {editing ? <Drawer title="Rules this policy relies on" onClose={() => setEditing(null)} testId="policy-rules-drawer">
        <RulePicker value={editing} onChange={setEditing} />
        {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
        <button type="button" disabled={busy} onClick={() => void save()} className="mt-4 min-h-[44px] rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white disabled:bg-primary-200" data-testid="policy-rules-save">Save the rules</button>
      </Drawer> : null}
    </div>
  );
}
