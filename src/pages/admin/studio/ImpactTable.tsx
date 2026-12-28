// STUDIO-ONE-ENGINE (owner 2026-12-28): what a change does, before it is approved: each component affected, its version now, the version
// it gets, why, and whether it can go ahead. Worked out by the server functions that then make the change; nothing is counted here.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): the effect of a change as the server works it out (fixed rules STUDIO-ONE-ENGINE); display only.
import { KIND_LABEL, type ChangePlan, type PublishPreview, type StudioKind } from "@/lib/studioApi";

// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export default function ImpactTable({ plan, own, rowTestId = "studio-impact-row" }: { plan: ChangePlan; own?: { name: string; kind: StudioKind; preview: PublishPreview }; rowTestId?: string }) {
  const none = !plan.items.length && !own;
  return <div className="space-y-2" data-testid="studio-impact">
    {none ? <p className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="flow-plan-none">Nothing else has to change.</p>
    : <div className="overflow-x-auto rounded-md border border-background-200 bg-white"><table className="w-full text-left text-sm">
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Affected component</th><th className="px-2 py-2">Current version</th><th className="px-2 py-2">New version</th><th className="px-2 py-2">Reason</th><th className="px-2 py-2">Status</th></tr></thead>
      <tbody className="divide-y divide-background-200">
        {own ? <tr data-testid="studio-impact-own"><td className="px-2 py-1.5"><span className="font-medium">{own.name}</span> <span className="text-xs text-foreground-500">{KIND_LABEL[own.kind].one}</span></td>
          <td className="px-2 py-1.5 font-mono">{own.preview.from_number ?? "New"}</td><td className="px-2 py-1.5 font-mono font-semibold" data-testid="studio-version-next">{own.preview.changed ? own.preview.number : "No change"}</td>
          <td className="px-2 py-1.5 text-xs">{own.preview.reason}</td><td className="px-2 py-1.5 text-xs text-foreground-600">This one</td></tr> : null}
        {plan.items.map((i) => <tr key={i.item} data-testid={rowTestId}><td className="px-2 py-1.5"><span className="font-medium">{i.name}</span> <span className="text-xs text-foreground-500">{KIND_LABEL[i.kind].one}</span></td>
          <td className="px-2 py-1.5 font-mono">{i.from_number}</td><td className="px-2 py-1.5 font-mono font-semibold">{i.to_number}</td><td className="px-2 py-1.5 text-xs">{i.reason}</td>
          <td className="px-2 py-1.5 text-xs">{i.blocked ? <span className="text-red-700">{i.blocked}</span> : i.automations.length ? <span className="text-green-700">Ready, workflow follows: {i.automations.map((a) => a.replace(/_/g, " ")).join(", ")}</span> : <span className="text-green-700">Ready</span>}</td></tr>)}</tbody></table></div>}
    {plan.pinned.length ? <p className="text-xs text-foreground-700" data-testid="studio-change-pinned">Fixed to their version, so left as they are: {plan.pinned.map((p) => p.name).join(", ")}.</p> : null}
    {plan.review?.length ? <p className="text-xs text-amber-900" data-testid="studio-change-to-review">Not updated, a person reviews them: {plan.review.map((p) => p.name).join(", ")}.</p> : null}
    <p className="text-xs text-foreground-600">All of them get their new version together, or none does. Versions in use today stay on file; documents already made or signed never change.</p>
  </div>;
}
