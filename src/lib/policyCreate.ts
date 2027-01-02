// POLICY-AI-CREATE (owner 2026-12-29: "we must be able to create policy with help of AI; don't ask student or staff, just create policies
// and publish so other forms can consume"): Create policy has the AI write the whole policy, saves it as a draft in its catalogue department
// and opens it; a person reads it and presses Save and publish (the server checks who may approve). Forms then include it.
// rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
import { aiWrite } from "@/lib/studioAi";
import { dynamicVersion } from "@/lib/studioAssembly";
import { POLICIES_NEEDED, policyAsk } from "@/lib/policiesNeeded";
import { studio, studioRel } from "@/lib/studioApi";
import { preparedPolicy } from "@/lib/policyPrepared";
import { ruleVariables, setItemRules, tokenText, type RuleVariable } from "@/lib/policyRules";

// VARIABLES-FIRST (owner 2027-01-02: "can't we ask first variables in policy and form and then create full policy and form"): the rules
// the policy relies on are chosen first. The AI is told to write their variables where the policy states the value; any chosen rule
// the wording does not state yet goes into a closing table, so the policy always prints the value the college works to now.
// rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
/** A closing section that states each chosen rule the text does not already use, as a variable the system fills in. */
export function withRuleTable(html: string, chosen: RuleVariable[]): string {
  const missing = chosen.filter((v) => !new RegExp(`\\{\\{\\s*${v.token}\\s*(\\|[^{}]*)?\\}\\}`, "i").test(html));
  if (!missing.length) return html;
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
  // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
  return `${html}\n<h2>Timeframes and limits this policy relies on</h2>\n<table><thead><tr><th>Rule</th><th>The college works to</th></tr></thead><tbody>${missing.map((v) => `<tr><td>${esc(v.label)}</td><td>${tokenText(v.token)}</td></tr>`).join("")}</tbody></table>`;
}

// VARIABLES-AI (owner 2027-01-02: "when you create new it calls AI for that policy and allow user to change if he want and create policy
// on it"): the AI is asked which of the college's rule values this policy relies on; only keys from the list are accepted.
// rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
/** The rules the AI suggests for a policy of this name (keys of the list given; none when it names none). Errors are passed on. */
export async function suggestRules(name: string, all: RuleVariable[]): Promise<string[]> {
  if (!all.length) return [];
  const ask = `Which of these rule values does the "${name.trim()}" of an Australian RTO rely on? Answer with a list of the matching codes only, exactly as written, nothing else. ${all.map((v) => `${v.key} = ${v.label}`).join("; ")}`.slice(0, 3000);
  // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
  const text = (await aiWrite("policy", ask, "")).map((o) => o.html).join(" ").toLowerCase();
  return all.filter((v) => new RegExp(`(^|[^a-z0-9_.])${v.key.toLowerCase().replace(/\./g, "\\.")}([^a-z0-9_.]|\\.?$|\\.[^a-z0-9_])`).test(text)).map((v) => v.key);
}

/** Makes the draft: at once from the prepared wording when the policy is in the catalogue, else written by the AI. `prepared` says which. */
export async function createPolicy(name: string, ruleKeys: string[] = []): Promise<{ item: string; prepared: boolean }> {
  const chosen = ruleKeys.length ? (await ruleVariables().catch(() => [])).filter((v) => ruleKeys.includes(v.key)) : [];
  const ready = await preparedPolicy(name).catch(() => null);
  // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
  const ask = policyAsk(name) + (chosen.length ? ` Where the policy states one of these values, write its variable exactly as given instead of the number: ${chosen.map((v) => `${tokenText(v.token)} for "${v.label}" (now ${v.words})`).join("; ")}.` : "");
  // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
  const written = ready ?? (await aiWrite("policy", ask, ""))[0]?.html ?? "";
  // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
  if (!written.trim()) throw new Error("The AI could not write the policy just now. Please try again.");
  const html = withRuleTable(written, chosen);
  const g = POLICIES_NEEDED.find((x) => x.list.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase()));
  const need = g?.list.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
  // rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  const r = await studio<{ item: string }>("create", { kind: "policy", name: name.trim(), description: need?.why ?? "", content: { html: dynamicVersion(html) } });
  if (g && g.code !== "I") await studioRel("set_scope", { item: r.item, department: g.group }).catch(() => undefined);
  if (ruleKeys.length) await setItemRules(r.item, ruleKeys).catch(() => undefined);
  return { item: r.item, prepared: Boolean(ready) };
}
