import { brandText } from "@/lib/brandText";
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import type { Definition, Rule, Snapshot } from "@/pages/admin/businessRules/model";

/**
 * MFA-SETTING-VISIBLE (owner 2026-12-22): the stage of two-step sign-in for SLIT staff, chosen on Users & Permissions › Two-step sign-in
 * (admins only): Off / Set-up period / Required, with a reason and a confirmation. Required is greyed out until two SLIT admins have set it
 * up (the database refuses it too); before Required is confirmed, the staff who have not set it up are listed (they cannot work until they do).
 * Saved as a new published version of the setting security.staff_mfa (business_rules_admin save + publish, the same as All rules).
 */
// rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
export type MfaStage = "off" | "setup" | "required";
interface Person { authUserId: string; name: string; email: string; kind: string; enrolled: boolean }

// rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): the three stages of setting security.staff_mfa; required needs two admins (database).
const STAGES: { id: MfaStage; label: string; text: string }[] = [
  { id: "off", label: "Off", text: "Staff are not asked for a code." },
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
  { id: "setup", label: "Set-up period", text: "Staff see a reminder to set up an authenticator app. Nobody is stopped." },
  { id: "required", label: "Required", text: brandText("No SLIT admin or staff login works without the authenticator code.") },
];
const melbourneToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
// rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
const ADMINS_NEEDED = 2;

async function publishStage(stage: MfaStage, reason: string): Promise<void> {
  const list = async () => {
    const { data, error } = await supabase.rpc("business_rules_admin", { p_command: "list" });
    if (error) throw error;
    const rule = (data as Snapshot).rules.find((r) => r.identifier === "security.staff_mfa");
    if (!rule) throw new Error(brandText("The setting Two-step sign-in for SLIT staff is not registered."));
    return rule;
  };
  const rule: Rule = await list();
  const today = melbourneToday();
  const live = rule.versions.filter((v) => v.state === "published" && v.definition.starts_on <= today)
    .sort((a, b) => b.definition.starts_on.localeCompare(a.definition.starts_on) || b.version - a.version)[0] ?? rule.versions[0];
  const definition: Definition = { ...live.definition, value: stage, starts_on: today, ends_on: "" };
  const saved = await supabase.rpc("business_rules_admin", { p_command: "save", p_payload: { rule_id: rule.id, expected_version: rule.versions[0].id, reason, definition } });
  if (saved.error) throw saved.error;
  const draft = (await list()).versions[0];
  if (draft.state !== "draft") throw new Error("The change could not be prepared. Try again.");
  const published = await supabase.rpc("business_rules_admin", { p_command: "publish", p_payload: { rule_id: rule.id, expected_version: draft.id, reason, definition: draft.definition } });
  if (published.error) throw published.error;
}

export default function MfaStageControl({ mode, adminsReady, people, onChanged }: { mode: MfaStage; adminsReady: number; people: Person[]; onChanged: () => void }) {
  const [target, setTarget] = useState<MfaStage | null>(null);
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requiredAllowed = adminsReady >= ADMINS_NEEDED;
  const notSetUp = people.filter((p) => !p.enrolled);
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
  const open = (stage: MfaStage) => { setTarget(stage); setReason(""); setUnderstood(false); setError(""); };
  const confirm = async () => {
    if (!target) return;
    setBusy(true); setError("");
    try { await publishStage(target, reason.trim()); setTarget(null); onChanged(); }
    catch (e) { setError((e as { message?: string }).message ?? "The change was not saved."); }
    finally { setBusy(false); }
  };
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
  const ready = reason.trim().length >= 5 && (target !== "required" || (understood && requiredAllowed));

  // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
  return <div className="mt-3" data-testid="mfa-stage">
    <p className="text-xs font-semibold uppercase tracking-wide text-foreground-600">Stage</p>
    {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database) */}
    <div className="mt-1 grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Two-step sign-in stage">
      {STAGES.map((s) => {
        const current = s.id === mode;
        // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database)
        const locked = s.id === "required" && !requiredAllowed && !current;
        return <button key={s.id} type="button" role="radio" aria-checked={current} disabled={current || locked}
          /* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database) */
          onClick={() => open(s.id)} data-testid={`mfa-stage-${s.id}`}
          className={`rounded-lg border p-3 text-left ${current ? "border-primary-500 bg-primary-50" : "border-background-300 bg-white hover:border-primary-300"} disabled:cursor-not-allowed ${locked ? "opacity-60" : ""}`}>
          <span className="block font-semibold text-foreground-950">{current ? <i className="ri-checkbox-circle-fill mr-1 text-primary-600" aria-hidden="true" /> : locked ? <i className="ri-lock-line mr-1" aria-hidden="true" /> : null}{s.label}{current ? " (now)" : ""}</span>
          <span className="mt-0.5 block text-xs text-foreground-700">{s.text}</span>
          {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): Required is locked until two SLIT admins have set it up. */}
          {locked ? <span className="mt-1 block text-xs font-medium text-amber-800" data-testid="mfa-required-locked">{adminsReady} of {ADMINS_NEEDED} {brandText("SLIT admins set up. Two admins press Set up mine to unlock.")}</span> : null}
        </button>;
      })}
    </div>
    {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database) */}
    {target ? <Drawer title={`Change two-step sign-in to: ${STAGES.find((s) => s.id === target)?.label}`} width="narrow" onClose={() => setTarget(null)} testId="mfa-stage-drawer"
      actions={<button type="button" disabled={busy || !ready} onClick={() => void confirm()} data-testid="mfa-stage-confirm"
        /* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database) */
        className={`rounded px-3 py-1.5 font-semibold text-white disabled:opacity-50 ${target === "required" ? "bg-red-700" : "bg-primary-600"}`}>{busy ? "Saving…" : "Confirm change"}</button>}>
      <div className="space-y-3 text-sm">
        <p>{STAGES.find((s) => s.id === target)?.text} The change applies at once, for everyone.</p>
        {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): before Required, list the staff who will be stopped until they set it up. */}
        {target === "required" ? <div className="rounded border border-red-200 bg-red-50 p-3" data-testid="mfa-required-impact">
          {notSetUp.length ? <>
            <p className="font-semibold text-red-900">{notSetUp.length} staff login{notSetUp.length === 1 ? " has" : "s have"} not set it up and will not be able to work until they do (they are asked to set it up at their next sign-in):</p>
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-red-900">{notSetUp.map((p) => <li key={p.authUserId}>{p.name} <span className="text-xs">({p.kind === "CMS" ? "CMS" : "staff portal"}, {p.email})</span></li>)}</ul>
          </> : <p className="font-semibold text-red-900">Every staff login has set it up.</p>}
          {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database) */}
          <label className="mt-3 flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} data-testid="mfa-required-understood" />
            <span>I understand that these staff cannot work until they set up an authenticator app.</span></label>
        </div> : null}
        <label className="block"><span className="font-medium">Reason (kept in the rule history)</span>
          {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA-SETTING-VISIBLE): stage choice for setting security.staff_mfa; required needs two admins (database) */}
          <textarea className="mt-1 w-full rounded border border-background-300 p-2" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="mfa-stage-reason" /></label>
        {!ready ? <p className="text-xs text-foreground-600">{reason.trim().length < 5 ? "Give the reason (at least 5 characters)" : "Tick the box above"} to unlock Confirm change.</p> : null}
        {error ? <p className="text-red-800" role="alert">{error}</p> : null}
      </div>
    </Drawer> : null}
  </div>;
}
