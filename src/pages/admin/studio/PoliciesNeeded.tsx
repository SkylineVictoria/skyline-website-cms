// POLICIES-NEEDED (owner 2026-12-28: "create policy like brand and default and bring all default policies doc we need"):
// the policies an RTO with overseas students is expected to have, each shown as in place (opens it) or missing (Make it).
// rule-policy: technical policies-needed 2026-12-28 owner (POLICIES-NEEDED): the list of policies the college needs; display only, making one uses the policy wizard the server checks.
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/pages/admin/components/ui";
import { versionInUse, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { POLICIES_NEEDED, ALL_NEEDED, type Need } from "@/lib/policiesNeeded";
import { audienceOfDepartment } from "@/lib/formsNeeded";

// POLICIES-PAGE (owner 2026-12-28: "copy logo table view here for each policy its tree, edit and delete"; "Make it on the right side"):
// one Policies page: the count and Make another on top, the policy table (tree, edit, delete) from Document Studio, then what is still missing.
// rule-policy: technical departments-one 2026-12-29 owner (DEPARTMENTS-ONE): Forms and Policies filter the same way, by who it is for and department; display only.
export default function PoliciesNeeded({ items, versions, table, onMake, onOpen, query = "", onQuery, audience = "", making = "" }: { items: StudioItem[]; versions: StudioVersion[]; table: ReactNode; onMake: (name: string) => void; onOpen?: (id: string) => void; query?: string; onQuery?: (q: string) => void; /** POLICY-AI-CREATE: the policy being written */ making?: string; /** DEPARTMENTS-ONE: the audience picked in the table ("" = everyone) */ audience?: string }) {
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  const policies = useMemo(() => items.filter((i) => i.kind === "policy" && i.status === "active"), [items]);
  const found = (n: Need) => policies.find((p) => p.name.trim().toLowerCase() === n.name.toLowerCase()) ?? policies.find((p) => n.match.some((m) => p.name.toLowerCase().includes(m)));
  // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): conditional policies (department I) are not counted as needed until the college offers that service; display only.
  // the catalogue follows the audience picked above, as the Forms one does (a conditional policy shows for everyone)
  const forWho = (n: Need) => !audience || n.dept === "Conditional" || audienceOfDepartment(n.dept) === audience;
  const all = ALL_NEEDED.filter((n) => !n.only && forWho(n));
  const q = query.trim().toLowerCase();
  const hit = (n: Need) => !q || `${n.name} ${n.dept} ${n.why} ${n.forms.join(" ")}`.toLowerCase().includes(q);
  const [other, setOther] = useState("");
  const taken = policies.some((p) => p.name.trim().toLowerCase() === other.trim().toLowerCase());
  // rule-policy: technical studio-organised 2026-12-29 owner (STUDIO-ORGANISED): a needed policy counts only by where its Studio version stands: missing, draft, in review or published (fixed rule STUDIO-ORGANISED); display only.
  /* Where a needed policy stands. A name alone proves nothing: it counts as published only with an approved version in use; one found by a
     keyword and not by its exact name is marked, so a person checks it is the right policy. Regulatory verification is a separate step (Compliance). */
  const standing = (n: Need) => { const p = found(n); if (!p) return { state: "Missing" as const };
    const mine = versions.filter((v) => v.item_id === p.id); const exact = p.name.trim().toLowerCase() === n.name.toLowerCase();
    // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    return { state: versionInUse(versions, p.id) ? "Published" as const : mine.some((v) => v.state === "in_review") ? "In review" as const : "Draft" as const, item: p, exact }; };
  const rows = all.map((n) => ({ n, ...standing(n) }));
  const have = rows.filter((r) => r.state !== "Missing").length, published = rows.filter((r) => r.state === "Published").length, review = rows.filter((r) => r.state === "In review").length;
  const unfinished = rows.filter((r) => (r.state === "Draft" || r.state === "In review" || (r.state === "Published" && !r.exact)) && hit(r.n));
  // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): missing policies listed by department with the forms that go with each; display only.
  const missing = POLICIES_NEEDED.filter((g) => g.code !== "I").map((g) => ({ code: g.code, group: g.group, list: g.list.filter((n) => !found(n) && hit(n) && forWho(n)) })).filter((g) => g.list.length);
  const conditional = (POLICIES_NEEDED.find((g) => g.code === "I")?.list ?? []).filter((n) => !found(n) && hit(n) && forWho(n));
  return <div className="space-y-4" data-testid="policies-needed">
    <div className="flex flex-wrap items-center gap-3">
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      <p className="flex-1 text-sm text-foreground-700" data-testid="policies-count"><strong>{published} of {all.length}</strong> policies the college needs are published. {have - published - review} more {have - published - review === 1 ? "is a draft" : "are drafts"}, {review} in review, {all.length - have} missing. <span className="text-foreground-500">Published means an approved version is in use; checking each against the regulations is done under Compliance.</span></p>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      {onQuery ? <input type="search" className="w-56 rounded-md border border-background-300 px-3 py-1.5 text-sm" placeholder="Search policies and forms…" value={query} onChange={(e) => onQuery(e.target.value)} data-testid="policy-search" /> : null}
      <div className="flex items-center gap-2" data-testid="policy-other">
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <input className="w-64 rounded-md border border-background-300 px-3 py-1.5 text-sm" value={other} maxLength={120} placeholder="Another policy, e.g. Social Media Policy" onChange={(e) => setOther(e.target.value)} />
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <Button size="sm" icon="ri-add-line" disabled={other.trim().length < 3 || taken || !!making} title={taken ? "There is already a policy with that name" : other.trim().length < 3 ? "Type its name first" : undefined} onClick={() => { onMake(other.trim()); setOther(""); }}>Create policy</Button></div>
    </div>
    {policies.length ? table : null}
    {/* // rule-policy: technical studio-organised 2026-12-29 owner (STUDIO-ORGANISED): a needed policy counts only by where its Studio version stands: missing, draft, in review or published (fixed rule STUDIO-ORGANISED); display only. */}
    {unfinished.length ? <div className="space-y-1"><h3 className="text-sm font-semibold text-foreground-900">Not finished yet ({unfinished.length})</h3>
      <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm">{unfinished.map((r) => <li key={r.n.name} className="flex items-center gap-3 px-3 py-2" data-testid="policy-unfinished-row">
        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${r.state === "Published" ? "bg-green-100 text-green-800" : r.state === "In review" ? "bg-amber-100 text-amber-900" : "bg-background-100 text-foreground-700"}`}>{r.state}</span>
        {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
        <span className="min-w-0 flex-1"><span className="font-medium">{r.n.name}</span><span className="block text-xs text-foreground-500">{r.exact ? "" : `Found as “${r.item?.name}” by a word in its name: check it is this policy. `}{r.state === "Draft" ? "Publish it for it to count." : r.state === "In review" ? "Waiting for approval." : ""}</span></span>
        {r.item && onOpen ? <Button size="sm" variant="outline" icon="ri-edit-line" onClick={() => onOpen(r.item!.id)}>Edit</Button> : null}</li>)}</ul></div> : null}
    {missing.length ? <div className="space-y-3"><h3 className="text-sm font-semibold text-foreground-900">Missing ({all.length - have})</h3>
      {missing.map((g) => <section key={g.group}>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">{g.code}. {g.group} ({g.list.length})</h4>
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm">{g.list.map((n) => <li key={n.name} className="flex items-center gap-3 px-3 py-2" data-testid="policy-needed-row">
          {/* // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue rows; display only. */}
          <i className="ri-error-warning-line text-amber-600" aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="font-medium">{n.name}</span><span className="block text-xs text-foreground-500">{n.why}</span>{n.forms.length ? <span className="block text-xs text-foreground-400" data-testid="policy-needed-forms">Forms: {n.forms.join(", ")}</span> : null}</span>
          {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
          <Button size="sm" icon="ri-add-line" disabled={!!making} title="Makes the draft at once from its prepared wording; you check it, then Save and publish" onClick={() => onMake(n.name)} data-testid="policy-make">{making === n.name ? "Making the policy…" : "Create policy"}</Button>
        {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
        </li>)}</ul></section>)}</div> : <p className="text-sm text-green-800">{published === all.length ? "Every policy the college needs is published." : "Every policy the college needs has been started: finish the ones above."}</p>}
    {/* // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): conditional policies are listed apart and never counted as missing; display only. */}
    {conditional.length ? <div className="space-y-1" data-testid="policies-conditional"><h3 className="text-sm font-semibold text-foreground-900">Only if the college offers it ({conditional.length})</h3>
      {/* // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue rows; display only. */}
      <p className="text-xs text-foreground-500">These are not counted as missing. Make one only when the college offers that service.</p>
      <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm">{conditional.map((n) => <li key={n.name} className="flex items-center gap-3 px-3 py-2" data-testid="policy-conditional-row">
        <i className="ri-question-line text-foreground-400" aria-hidden="true" />
        <span className="min-w-0 flex-1"><span className="font-medium">{n.name}</span><span className="block text-xs text-foreground-500">Needed when {n.only}.</span></span>
        {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only. */}
        <Button size="sm" variant="outline" icon="ri-add-line" disabled={!!making} onClick={() => onMake(n.name)}>{making === n.name ? "Making the policy…" : "Create policy"}</Button></li>)}</ul></div> : null}
  </div>;
}
