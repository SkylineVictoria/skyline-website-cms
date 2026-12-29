// POLICY-AI-CREATE (owner 2026-12-29: "we must be able to create policy with help of AI; don't ask student or staff, just create policies
// and publish so other forms can consume"): Create policy has the AI write the whole policy, saves it as a draft in its catalogue department
// and opens it; a person reads it and presses Save and publish (the server checks who may approve). Forms then include it.
// rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
import { aiWrite } from "@/lib/studioAi";
import { dynamicVersion } from "@/lib/studioAssembly";
import { POLICIES_NEEDED, policyAsk } from "@/lib/policiesNeeded";
import { studio, studioRel } from "@/lib/studioApi";
import { preparedPolicy } from "@/lib/policyPrepared";

/** Makes the draft: at once from the prepared wording when the policy is in the catalogue, else written by the AI. `prepared` says which. */
export async function createPolicy(name: string): Promise<{ item: string; prepared: boolean }> {
// rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  // rule-policy: technical policy-ready 2026-12-29 owner (POLICY-READY): Create uses the prepared wording of a catalogue policy; it is always a draft a person publishes (fixed rule POLICY-READY); display and steps only.
  const ready = await preparedPolicy(name).catch(() => null);
  const html = ready ?? (await aiWrite("policy", policyAsk(name), ""))[0]?.html ?? "";
  // rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  if (!html.trim()) throw new Error("The AI could not write the policy just now. Please try again.");
  const g = POLICIES_NEEDED.find((x) => x.list.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase()));
  const need = g?.list.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
  // rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
  const r = await studio<{ item: string }>("create", { kind: "policy", name: name.trim(), description: need?.why ?? "", content: { html: dynamicVersion(html) } });
  if (g && g.code !== "I") await studioRel("set_scope", { item: r.item, department: g.group }).catch(() => undefined);
  return { item: r.item, prepared: Boolean(ready) };
}
