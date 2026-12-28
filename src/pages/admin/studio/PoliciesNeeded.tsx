// POLICIES-NEEDED (owner 2026-12-28: "create policy like brand and default and bring all default policies doc we need"):
// the policies an RTO with overseas students is expected to have, each shown as in place (opens it) or missing (Make it).
// rule-policy: technical policies-needed 2026-12-28 owner (POLICIES-NEEDED): the list of policies the college needs; display only, making one uses the policy wizard the server checks.
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/pages/admin/components/ui";
import type { StudioItem } from "@/lib/studioApi";
import { POLICIES_NEEDED, type Need } from "@/lib/policiesNeeded";

// POLICIES-PAGE (owner 2026-12-28: "copy logo table view here for each policy its tree, edit and delete"; "Make it on the right side"):
// one Policies page: the count and Make another on top, the policy table (tree, edit, delete) from Document Studio, then what is still missing.
export default function PoliciesNeeded({ items, table, onMake }: { items: StudioItem[]; table: ReactNode; onMake: (name: string) => void }) {
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  const policies = useMemo(() => items.filter((i) => i.kind === "policy" && i.status === "active"), [items]);
  const found = (n: Need) => policies.find((p) => p.name.trim().toLowerCase() === n.name.toLowerCase()) ?? policies.find((p) => n.match.some((m) => p.name.toLowerCase().includes(m)));
  const all = POLICIES_NEEDED.flatMap((g) => g.list);
  const [other, setOther] = useState("");
  const taken = policies.some((p) => p.name.trim().toLowerCase() === other.trim().toLowerCase());
  const have = all.filter((n) => found(n)).length;
  const missing = POLICIES_NEEDED.map((g) => ({ group: g.group, list: g.list.filter((n) => !found(n)) })).filter((g) => g.list.length);
  return <div className="space-y-4" data-testid="policies-needed">
    <div className="flex flex-wrap items-center gap-3">
      <p className="flex-1 text-sm text-foreground-700"><strong>{have} of {all.length}</strong> policies the college needs are in place.</p>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <div className="flex items-center gap-2" data-testid="policy-other">
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <input className="w-64 rounded-md border border-background-300 px-3 py-1.5 text-sm" value={other} maxLength={120} placeholder="Another policy, e.g. Social Media Policy" onChange={(e) => setOther(e.target.value)} />
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <Button size="sm" icon="ri-add-line" disabled={other.trim().length < 3 || taken} title={taken ? "There is already a policy with that name" : other.trim().length < 3 ? "Type its name first" : undefined} onClick={() => { onMake(other.trim()); setOther(""); }}>Make it</Button></div>
    </div>
    {policies.length ? table : null}
    {missing.length ? <div className="space-y-3"><h3 className="text-sm font-semibold text-foreground-900">Still needed ({all.length - have})</h3>
      {missing.map((g) => <section key={g.group}>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">{g.group}</h4>
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm">{g.list.map((n) => <li key={n.name} className="flex items-center gap-3 px-3 py-2" data-testid="policy-needed-row">
          <i className="ri-error-warning-line text-amber-600" aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="font-medium">{n.name}</span><span className="block text-xs text-foreground-500">{n.why}</span></span>
          {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
          <Button size="sm" icon="ri-add-line" onClick={() => onMake(n.name)} data-testid="policy-make">Make it</Button>
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        </li>)}</ul></section>)}</div> : <p className="text-sm text-green-800">Every policy the college needs is in place.</p>}
  </div>;
}
