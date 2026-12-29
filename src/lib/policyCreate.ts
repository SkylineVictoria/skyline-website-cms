// POLICY-AI-CREATE (owner 2026-12-29: "we must be able to create policy with help of AI; don't ask student or staff, just create policies
// and publish so other forms can consume"): Create policy has the AI write the whole policy, saves it as a draft in its catalogue department
// and opens it; a person reads it and presses Save and publish (the server checks who may approve). Forms then include it.
// rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
import { aiWrite } from "@/lib/studioAi";
import { dynamicVersion } from "@/lib/studioAssembly";
import { POLICIES_NEEDED, policyAsk } from "@/lib/policiesNeeded";
import { studio, studioRel } from "@/lib/studioApi";

export async function createPolicyWithAi(name: string): Promise<string> {
// rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  const o = await aiWrite("policy", policyAsk(name), "");
  const html = o[0]?.html ?? "";
  // rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  if (!html.trim()) throw new Error("The AI could not write the policy just now. Please try again.");
  const g = POLICIES_NEEDED.find((x) => x.list.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase()));
  const need = g?.list.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
  // rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  const r = await studio<{ item: string }>("create", { kind: "policy", name: name.trim(), description: need?.why ?? "", content: { html: dynamicVersion(html) } });
  if (g && g.code !== "I") await studioRel("set_scope", { item: r.item, department: g.group }).catch(() => undefined);
  return r.item;
}
