// POLICY-LINK (owner 2026-12-29): the wording of a register policy is its Document Studio policy. A person links the two (nothing is matched by
// name), sees the Studio version in use, and where both hold an approved wording records which one stands. Nothing is merged or overwritten.
// rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's; the register keeps owner, review and approval (fixed rules POLICY-LINK); display and steps the server enforces, no configurable value.
import { useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import type { PolicyStudioState } from "@/lib/policyStudio";

// rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
const call = async (action: string, p: Record<string, unknown>) => { const { error } = await supabase.rpc("compliance_policy_studio", { p_action: action, p }); if (error) throw new Error(error.message); };
// rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
const BTN = "rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40";

export default function PolicyStudioLink({ policy, title, hasFile, state, canEdit, noRights, onChanged }: { policy: string; title: string; /** an approved file is on the register */ hasFile: boolean; state: PolicyStudioState | null; canEdit: boolean; noRights: string; onChanged: () => unknown }) {
  const link = state?.by_policy[policy] ?? null;
  // the Studio policy with the same name is offered first; the person still chooses
  const free = [...(state?.free ?? [])].sort((a, b) => Number(b.name.trim().toLowerCase() === title.trim().toLowerCase()) - Number(a.name.trim().toLowerCase() === title.trim().toLowerCase()) || a.name.localeCompare(b.name));
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = (work: () => Promise<void>) => { setBusy(true); setError(""); void work().then(() => { setNote(""); setPick(""); return onChanged(); }, (e: Error) => setError(e.message)).finally(() => setBusy(false)); };
  // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  return <section data-testid="policy-studio">
    <h3 className="font-semibold text-foreground-950">Wording (Document Studio)</h3>
    {error ? <p role="alert" className="mt-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
    {!state ? <p className="mt-1 text-foreground-600">Loading…</p> : link ? <div className="mt-1 space-y-2">
      {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
      <p data-testid="policy-studio-linked">The wording of this policy is <strong>{link.name}</strong> in Document Studio{link.number ? <>, version <span className="font-mono">{link.number}</span> in use</> : ": not published there yet"}.
        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
        {link.authority === "file" ? " The approved wording is the uploaded file below." : link.authority === "studio" ? " That version is the approved wording." : ""}</p>
      {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
      {link.conflict ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="policy-studio-conflict">
        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
        <p className="font-medium text-amber-950">Two approved wordings exist: the uploaded file on this register and version {link.number} in Document Studio. Read both, then record which one is the approved wording. Neither is changed and both stay on file.</p>
        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
        <label className="mt-2 block text-xs text-amber-950">Why<input className="mt-1 block w-full rounded-md border border-amber-300 px-2 py-1.5 text-sm" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} data-testid="policy-studio-why" /></label>
        <div className="mt-2 flex flex-wrap gap-2">{([["studio", "The Document Studio version"], ["file", "The uploaded file"]] as const).map(([id, label]) => <button key={id} type="button" className={`${BTN} border-amber-500 bg-white text-amber-950`}
          // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
          disabled={!canEdit || busy || note.trim().length < 3} title={!canEdit ? noRights : note.trim().length < 3 ? "Say why first" : undefined} onClick={() => run(() => call("authority", { policy, authority: id, note }))} data-testid={`policy-studio-authority-${id}`}>{label}</button>)}</div>
      </div> : null}
      {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
      <div className="flex flex-wrap items-end gap-2"><label className="min-w-[14rem] flex-1 text-xs text-foreground-700">To unlink, say why<input className="mt-1 block w-full rounded-md border border-background-300 px-2 py-1.5 text-sm" value={link.conflict ? "" : note} maxLength={500} disabled={link.conflict}
        // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
        onChange={(e) => setNote(e.target.value)} data-testid="policy-studio-unlink-why" /></label>
        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
        <button type="button" className={`${BTN} border-background-300 bg-white text-foreground-800`} disabled={!canEdit || busy || link.conflict || note.trim().length < 3} title={!canEdit ? noRights : link.conflict ? "Settle which wording is approved first" : note.trim().length < 3 ? "Say why first" : undefined}
          // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
          onClick={() => run(() => call("unlink", { policy, note }))} data-testid="policy-studio-unlink">Unlink</button></div>
    </div> : <div className="mt-1 space-y-2">
      {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
      <p className="text-foreground-700" data-testid="policy-studio-none">Not linked. Its wording {hasFile ? "is the uploaded file below" : "has not been approved yet"}. Link it to its policy in Document Studio so there is one wording and one version history.</p>
      {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
      {free.length ? <div className="flex flex-wrap items-end gap-2"><label className="min-w-[14rem] flex-1 text-xs text-foreground-700">Its policy in Document Studio<select className="mt-1 block w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="policy-studio-pick">
        <option value="">Choose</option>{free.map((f) => <option key={f.item} value={f.item}>{f.name}</option>)}</select></label>
        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value. */}
        <button type="button" className={`${BTN} border-primary-500 bg-primary-50 text-primary-900`} disabled={!canEdit || busy || !pick} title={!canEdit ? noRights : !pick ? "Choose the policy first" : "Links them. Neither the file nor the Studio policy changes."} onClick={() => run(() => call("link", { policy, item: pick }))} data-testid="policy-studio-link">Link</button></div>
        // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
        : <p className="text-xs text-foreground-600">Every policy in Document Studio is linked already. Write this one there first (Document Studio › Policies).</p>}
    </div>}
  </section>;
}
