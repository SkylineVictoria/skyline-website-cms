// POLICY-READY (owner 2026-12-29: "finish all policy so when user create it's already there and don't take long time to get created"):
// the wording of every policy in the catalogue is prepared in the app (src/data/policyDrafts), so Create makes the draft at once, without
// waiting for the AI. It is a starting draft: a person at the college reads it, changes it and publishes it. Nothing here says it is approved.
// rule-policy: technical policy-ready 2026-12-29 owner (POLICY-READY): Create uses the prepared wording of a catalogue policy; it is always a draft a person publishes (fixed rule POLICY-READY); display and steps only.
import type { PolicyDraft } from "@/data/policyDrafts/types";
import { POLICIES_NEEDED } from "@/lib/policiesNeeded";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// the college's name stands as a variable, in bold as the other policies have it
const text = (s: string) => esc(s).replace(/\{\{organisation_name\}\}/g, "<strong>{{organisation_name}}</strong>");
const list = (tag: "ul" | "ol", rows: string[]) => `<${tag}>\n${rows.map((r) => `<li>${text(r)}</li>`).join("\n")}\n</${tag}>`;
const pairs = (rows: Array<[string, string]>) => `<ul>\n${rows.map(([a, b]) => `<li><strong>${esc(a)}:</strong> ${text(b)}</li>`).join("\n")}\n</ul>`;

/** Every prepared draft, by the policy's catalogue name in lower case. Loaded only when a policy is created. */
export async function preparedDrafts(): Promise<Map<string, PolicyDraft>> {
  // rule-policy: technical policy-ready 2026-12-29 owner (POLICY-READY): Create uses the prepared wording of a catalogue policy; always a draft a person publishes (fixed rule POLICY-READY); display and steps only.
  const files = await Promise.all([import("@/data/policyDrafts/admissions_student"), import("@/data/policyDrafts/finance_academic"), import("@/data/policyDrafts/agents_hr"),
    import("@/data/policyDrafts/compliance"), import("@/data/policyDrafts/safety_conditional")]);
  return new Map(files.flatMap((f) => Object.entries(f.DRAFTS)).map(([name, d]) => [name.trim().toLowerCase(), d]));
}

/** The policy as its ten sections, in the layout the college's policies have. */
export function preparedHtml(name: string, d: PolicyDraft, forms: string[]): string {
  const related = [...d.related, ...forms.map((f) => `${f} (form)`)];
  return [`<h2>${esc(name)}</h2>`,
    `<h3>1. Purpose</h3>\n<p>${text(d.purpose)}</p>`,
    `<h3>2. Scope</h3>\n<p>${text(d.scope)}</p>`,
    `<h3>3. Definitions</h3>\n${pairs(d.definitions)}`,
    // rule-policy: technical policy-ready 2026-12-29 owner (POLICY-READY): Create uses the prepared wording of a catalogue policy; always a draft a person publishes (fixed rule POLICY-READY); display and steps only.
    `<h3>4. Policy</h3>\n${list("ol", d.statements)}`,
    `<h3>5. Procedure</h3>\n${list("ol", d.procedure)}`,
    `<h3>6. Responsibilities</h3>\n${pairs(d.responsibilities)}`,
    `<h3>7. Legislation and Standards</h3>\n${list("ul", d.legislation)}`,
    `<h3>8. Related Policies and Forms</h3>\n${list("ul", related)}`,
    `<h3>9. Records Kept</h3>\n${list("ul", d.records)}`,
    // rule-policy: technical policy-ready 2026-12-29 owner (POLICY-READY): a prepared policy says it is reviewed each year, as the AI-written ones do; the review cycle itself is set in the Compliance register.
    "<h3>10. Review</h3>\n<p>This policy is reviewed every year, and sooner when the law, the standards or the way <strong>{{organisation_name}}</strong> works changes. Each change is a new version.</p>",
    "<hr>\n<p><em>Version {{document.version}}</em></p>"].join("\n\n");
}

/** The prepared wording of a catalogue policy, or null when the name is not in the catalogue (then the AI writes it). */
export async function preparedPolicy(name: string): Promise<string | null> {
  const key = name.trim().toLowerCase();
  const need = POLICIES_NEEDED.flatMap((g) => g.list).find((n) => n.name.trim().toLowerCase() === key);
  const d = (await preparedDrafts()).get(key);
  return need && d ? preparedHtml(need.name, d, need.forms) : null;
}
