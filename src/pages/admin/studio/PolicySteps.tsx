// POLICY-STEPS (owner 2026-12-28: "use proper wizard, don't mix everything on one page: first do you want to inherit any policy
// (include and relies on), then the write-up, then grab the variables, publish with its version"): the steps of a new policy.
// rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the four steps of a new policy; display only, the server checks and numbers it.
import type { WizardStep } from "@/components/ui/Wizard";
import { byNumber, type StudioContent, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import StudioContentEditor, { ReliesOn } from "./StudioContent";
import PolicyWriter from "./PolicyWriter";
import PolicyVariables from "./PolicyVariables";

const tokens = (html: string) => [...new Set([...html.matchAll(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi)].map((m) => m[1]))];

export function policySteps(p: { name: string; content: StudioContent; set: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void;
  publish: boolean; setPublish: (v: boolean) => void; letterhead?: string }): WizardStep[] {
  const html = p.content.html ?? "";
  const parts = (Array.isArray((p.content as Record<string, unknown>).parts) ? (p.content as Record<string, unknown>).parts : []) as Array<{ role?: string; item?: string }>;
  const uses = parts.filter((x) => x.role === "includes" || x.role === "relies_on").map((x) => p.items.find((i) => i.id === x.item)?.name).filter((n): n is string => Boolean(n));
  // the letterhead in use (its newest published version), for the preview
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  const lhItem = p.items.find((i) => i.kind === "letterhead" && i.status === "active" && i.is_default);
  const lhContent = lhItem ? p.versions.filter((v) => v.item_id === lhItem.id && v.state === "published").sort(byNumber)[0]?.content : undefined;
  return [
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "inherit", title: "Inherits", body: <div className="space-y-2" data-testid="policy-step-inherit">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <p className="text-sm text-foreground-700">Does “{p.name}” include or rely on another policy? Pick them here, or press Continue if not.</p>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <ReliesOn kind="policy" value={p.content} onChange={p.set} items={p.items} versions={p.versions} /></div> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "write", title: "Write", needs: html.replace(/<[^>]*>/g, "").trim() ? undefined : "Write the policy, or upload it", body: <div className="space-y-2" data-testid="policy-step-write">
      <PolicyWriter name={p.name} uses={uses} html={html} onPick={(h, source) => p.set({ ...p.content, html: h, ...(source ? { source } : {}) })}
        /* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */
        editor={<StudioContentEditor kind="policy" bare value={p.content} onChange={p.set} items={p.items} versions={p.versions} onError={p.onError} />} /></div> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "variables", title: "Variables", body: <PolicyVariables html={html} name={p.name} letterhead={lhContent} versions={p.versions} /> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "publish", title: "Publish", body: <div className="space-y-2 text-sm" data-testid="policy-step-publish">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <ul className="list-disc space-y-1 pl-5"><li><strong>{p.name}</strong>, a policy</li>
        <li>{p.letterhead ? `On the letterhead in use, ${p.letterhead}: a new letterhead gives it a new version.` : "No letterhead is in use yet."}</li>
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <li>{uses.length ? `Includes or relies on: ${uses.join(", ")}.` : "Includes no other policy."}</li>
        <li>{tokens(html).length} variable{tokens(html).length === 1 ? "" : "s"}.</li></ul>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <label className="flex items-center gap-2"><input type="radio" checked={p.publish} onChange={() => p.setPublish(true)} data-testid="policy-publish-now" />Publish it now as version <strong className="font-mono">1.0.0.0</strong></label>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <label className="flex items-center gap-2"><input type="radio" checked={!p.publish} onChange={() => p.setPublish(false)} />Send it to someone else to approve first</label>
    </div> },
  ];
}
