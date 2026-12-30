import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import MfaStepUp from "@/components/MfaStepUp";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import MfaStageControl from "@/pages/admin/security/MfaStageControl";

/**
 * MFA (owner 2026-12-22, PRISMS-SECURITY part 2): Users & Permissions › Two-step sign-in. Who has set up an authenticator app and who
 * has not, the roll-out stage (MfaStageControl: the setting security.staff_mfa, also on All rules), set up your own, and reset a lost phone for someone else
 * (reason required, logged; nobody resets their own).
 */
interface Person { authUserId: string; name: string; email: string; kind: string; role: string; enrolled: boolean; since: string | null; lastReset: string | null }
interface Reset { at: string; name: string | null; by: string | null; reason: string; removed: number }
// rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
interface Overview { mode: "off" | "setup" | "required"; portalOptional: boolean; adminsReady: number; me: string; people: Person[]; resets: Reset[] }

const MODE_TEXT: Record<Overview["mode"], string> = {
  off: "Off: staff are not asked for a code.",
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  setup: "Set-up period: staff see a reminder to set up an authenticator app; not yet required.",
  required: brandText("Required: every SLIT admin and staff login needs the authenticator code."),
};
const day = (value: string | null) => value ? new Date(value).toLocaleDateString("en-AU", { timeZone: "Australia/Melbourne" }) : "";

// rule-policy: security staff-mfa 2026-12-22 owner (MFA): read-only overview; the stages and the two-admin minimum are enforced in the database.
export default function TwoStepSignInPanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [resetFor, setResetFor] = useState<Person | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetError, setResetError] = useState("");
  const load = useCallback(async () => {
    const { data: next, error: failed } = await supabase.rpc("staff_mfa_overview");
    if (failed) { setError(failed.message); return; }
    setError(""); setData(next as Overview);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const reset = async () => {
    if (!resetFor) return;
    setBusy(true); setResetError("");
    const { error: failed } = await supabase.rpc("staff_mfa_reset", { p_auth_user: resetFor.authUserId, p_reason: reason });
    setBusy(false);
    if (failed) { setResetError(failed.message); return; }
    setResetFor(null); setReason(""); void load();
  };

  if (error) return <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-600">Loading two-step sign-in…</p>;
  const meEnrolled = data.people.some((p) => p.authUserId === data.me && p.enrolled);
  const missing = data.people.filter((p) => !p.enrolled).length;
  return <section className="space-y-4" data-testid="mfa-panel">
    <div className="rounded-lg border border-background-200 bg-white p-4 text-sm">
      <p className="font-semibold text-foreground-950"><i className="ri-shield-keyhole-line mr-1" aria-hidden="true" />{MODE_TEXT[data.mode]}</p>
      {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
      <p className="mt-1 text-foreground-700">{data.people.length - missing} of {data.people.length} staff logins have set it up; {data.adminsReady} {brandText("SLIT admin")}{data.adminsReady === 1 ? "" : "s"}.
        {data.mode !== "required" ? (data.adminsReady >= 2 ? " It can now be required." : brandText(` It can be required once at least two SLIT admins have set it up (${2 - data.adminsReady} more).`)) : ""}</p>
      {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
      <MfaStageControl mode={data.mode} adminsReady={data.adminsReady} people={data.people} onChanged={() => void load()} />
      <p className="mt-3 text-foreground-600">Also on <Link className="font-semibold text-primary-700 underline" to="/admin/business-rules?q=Two-step">All rules › Two-step sign-in</Link> (with its history). Agency users and students: {data.portalOptional ? "may set it up on their profile." : "not offered (setting off)."}</p>
      {!meEnrolled ? <button type="button" className="mt-3 rounded bg-primary-600 px-3 py-1.5 font-semibold text-white" onClick={() => setSetupOpen(true)} data-testid="mfa-setup-mine">Set up mine</button>
        : <p className="mt-2 text-emerald-800"><i className="ri-checkbox-circle-line mr-1" aria-hidden="true" />You have set it up.</p>}
    </div>
    <div className="overflow-x-auto rounded-lg border border-background-200 bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-background-50 text-left text-xs uppercase text-foreground-600"><tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Login</th><th className="px-3 py-2">Two-step sign-in</th><th className="px-3 py-2">Last reset</th><th className="px-3 py-2" /></tr></thead>
        <tbody>{data.people.map((p) => <tr key={p.authUserId} className="border-t border-background-100">
          <td className="px-3 py-2"><span className="font-medium">{p.name}</span><br /><span className="text-xs text-foreground-600">{p.email}</span></td>
          <td className="px-3 py-2">{p.kind === "CMS" ? p.role : "Staff portal"}</td>
          {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
          <td className="px-3 py-2">{p.enrolled ? <span className="text-emerald-800">Set up {day(p.since)}</span> : <span className="text-amber-800">Not set up</span>}</td>
          <td className="px-3 py-2">{day(p.lastReset)}</td>
          <td className="px-3 py-2 text-right">{p.authUserId === data.me
            ? <span className="text-xs text-foreground-500" title={brandText("Another SLIT admin resets yours")}>Your own</span>
            // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
            : <button type="button" disabled={!p.enrolled} title={p.enrolled ? undefined : "Nothing to reset: not set up yet"} className="rounded border border-background-300 px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50" onClick={() => { setResetFor(p); setReason(""); setResetError(""); }} data-testid="mfa-reset-open">Reset (lost phone)</button>}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {data.resets.length ? <div className="rounded-lg border border-background-200 bg-white p-4 text-sm">
      <p className="font-semibold">Resets</p>
      <ul className="mt-2 space-y-1">{data.resets.map((r, i) => <li key={i}>{day(r.at)}: {r.name ?? "a login"}, reset by {r.by ?? "an admin"}: {r.reason}</li>)}</ul>
    </div> : null}
    {setupOpen ? <Drawer title="Set up two-step sign-in" width="narrow" onClose={() => { setSetupOpen(false); void load(); }} testId="mfa-setup-drawer">
      <MfaStepUp title="Set up your authenticator app" doneText="Two-step sign-in is set up." onDone={() => void load()} />
    </Drawer> : null}
    {resetFor ? <Drawer title={`Reset two-step sign-in: ${resetFor.name}`} width="narrow" onClose={() => setResetFor(null)} testId="mfa-reset-drawer"
      actions={<button type="button" disabled={busy || reason.trim().length < 5} className="rounded bg-red-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50" onClick={() => void reset()} data-testid="mfa-reset-confirm">Reset</button>}>
      <div className="space-y-3 text-sm">
        <p>Their authenticator app is removed. At the next sign-in they set up a new one. Use this only when you have confirmed who is asking (for example in person or by a call to their known number).</p>
        <label className="block"><span className="font-medium">Reason (kept in the log)</span>
          <textarea className="mt-1 w-full rounded border border-background-300 p-2" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="mfa-reset-reason" /></label>
        {reason.trim().length < 5 ? <p className="text-xs text-foreground-600">Give the reason to unlock Reset.</p> : null}
        {resetError ? <p className="text-red-800" role="alert">{resetError}</p> : null}
      </div>
    </Drawer> : null}
  </section>;
}
