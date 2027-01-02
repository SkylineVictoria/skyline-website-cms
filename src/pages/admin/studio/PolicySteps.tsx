// POLICY-STEPS (owner 2026-12-28: "use proper wizard, don't mix everything on one page: first do you want to inherit any policy
// (include and relies on), then the write-up, then grab the variables, publish with its version"): the steps of a new policy.
// rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the four steps of a new policy; display only, the server checks and numbers it.
import type { WizardStep } from "@/components/ui/Wizard";
import { numberOf, type StudioContent, type StudioDefault, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { composedHtml, letterheadFor } from "@/lib/studioTemplates";
import { forPreview } from "@/lib/studioDesign";
import StudioContentEditor, { LetterheadPreview, ReliesOn } from "./StudioContent";
import PolicyWriter from "./PolicyWriter";
import PolicyVariables from "./PolicyVariables";
import { RuleChips, RulePicker } from "./PolicyRules";

const tokens = (html: string) => [...new Set([...html.matchAll(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi)].map((m) => m[1]))];

export function policySteps(p: { name: string; content: StudioContent; set: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void;
  publish: boolean; setPublish: (v: boolean) => void; defaults: StudioDefault[]; /** POLICY-RULE-VARIABLES: the compliance values the policy relies on (the second page) */ rules: string[]; setRules: (keys: string[]) => void }): WizardStep[] {
  const html = p.content.html ?? "";
  const parts = (Array.isArray((p.content as Record<string, unknown>).parts) ? (p.content as Record<string, unknown>).parts : []) as Array<{ role?: string; item?: string }>;
  const uses = parts.filter((x) => x.role === "includes" || x.role === "relies_on").map((x) => p.items.find((i) => i.id === x.item)?.name).filter((n): n is string => Boolean(n));
  // the letterhead it will take: the approved default that applies to it (the server puts it on; the same one is shown here)
  const lh = letterheadFor(p.defaults, p.versions); const lhVersion = p.versions.find((v) => v.id === lh?.version); const lhContent = lhVersion?.content;
  const lhName = p.items.find((i) => i.id === lh?.item)?.name;
  // the text with what it includes, for the details and the preview
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const draft = { id: "new-policy", item_id: "new-policy", kind: "policy", major: 1, minor: 0, patch: 0, revision: 0, state: "draft", content: p.content } as unknown as StudioVersion;
  let full = html; let problem = "";
  try { full = composedHtml([...p.versions, draft], { item: draft.item_id, version: draft.id }); } catch (e) { problem = e instanceof Error ? e.message : ""; }
  return [
    // VARIABLES-FIRST (owner 2027-01-02): the variables are asked first; the policy is then written with them
    // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
    { id: "rules", title: "Variables", body: <RulePicker value={p.rules} onChange={p.setRules} /> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "letterhead", title: "Letterhead", body: <div className="space-y-2 text-sm" data-testid="policy-step-letterhead">
      <p className="text-foreground-700">{lhName ? <>“{p.name}” prints on the letterhead in use, <strong>{lhName}</strong> <span className="font-mono">{lhVersion ? numberOf(lhVersion) : ""}</span>. It is connected by the system; when the letterhead changes, the policy's fourth digit moves.</> : <>No letterhead is in use yet, so “{p.name}” can be drafted but not published. Approve a letterhead and make it the default (Brand, Letterheads), then publish it.</>}</p>
      {lhContent ? <LetterheadPreview content={lhContent} versions={p.versions} /> : null}</div> },
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    { id: "inherit", title: "Included", body: <div className="space-y-2" data-testid="policy-step-inherit">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <p className="text-sm text-foreground-700">Does “{p.name}” include the wording of another policy or clause, or rely on one? Pick them here, or press Continue if not.</p>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <ReliesOn kind="policy" value={p.content} onChange={p.set} items={p.items} versions={p.versions} /></div> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "write", title: "Write", needs: html.replace(/<[^>]*>/g, "").trim() ? undefined : "Write the policy, or upload it", body: <div className="space-y-2" data-testid="policy-step-write">
      <RuleChips keys={p.rules} />
      <PolicyWriter name={p.name} uses={uses} ruleKeys={p.rules} html={html} onPick={(h, source) => p.set({ ...p.content, html: h, ...(source ? { source } : {}) })}
        /* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */
        editor={<StudioContentEditor kind="policy" bare value={p.content} onChange={p.set} items={p.items} versions={p.versions} onError={p.onError} />} /></div> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "variables", title: "Check variables", needs: problem || undefined, body: <PolicyVariables html={full} name={p.name} letterhead={lhContent} versions={p.versions} /> },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { id: "publish", title: "Preview and publish", needs: p.publish && !lhVersion ? "Approve a letterhead and make it the default first, or send this for approval" : undefined, body: <div className="space-y-2 text-sm" data-testid="policy-step-publish">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <ul className="list-disc space-y-1 pl-5"><li><strong>{p.name}</strong>, a policy</li>
        <li>{lhName ? `On the letterhead in use, ${lhName}: a new letterhead gives it a new version.` : "No letterhead is in use yet."}</li>
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <li>{uses.length ? `Includes or relies on: ${uses.join(", ")}.` : "Includes no other policy."}</li>
        <li>{tokens(full).length} variable{tokens(full).length === 1 ? "" : "s"}.</li></ul>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <label className="flex items-center gap-2"><input type="radio" checked={p.publish} onChange={() => p.setPublish(true)} data-testid="policy-publish-now" />Publish it now as version <strong className="font-mono">1.0.0.0</strong></label>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <label className="flex items-center gap-2"><input type="radio" checked={!p.publish} onChange={() => p.setPublish(false)} />Send it to someone else to approve first</label>
      {lhContent ? <div data-testid="policy-final-preview"><LetterheadPreview content={lhContent} versions={p.versions} body={forPreview(full)} /></div> : null}
    </div> },
  ];
}
