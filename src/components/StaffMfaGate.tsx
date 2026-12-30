import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import MfaStepUp from "@/components/MfaStepUp";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { portalMfaCodeDue, staffMfaStatus, type StaffMfaStatus } from "@/lib/staffMfa";
import { inSwitchView } from "@/lib/viewAs";

/**
 * MFA (owner 2026-12-22, PRISMS-SECURITY part 2): wraps the CMS and the staff portal. While two-step sign-in is required, a staff session
 * without the authenticator code sees only the code / set-up step (the database refuses everything else anyway); in the set-up period a
 * staff login without an authenticator gets a reminder bar with "Set up now" (a drawer). Portal screens use portal mode: an agency user or
 * student who chose to set up an authenticator is asked for its code, except in Switch view (an admin viewing their screens).
 */
// rule-policy: security staff-mfa 2026-12-22 owner (MFA): the screens follow the setting security.staff_mfa; the database enforces it.
export default function StaffMfaGate({ children, portal = false }: { children: ReactNode; portal?: boolean }) {
  const [status, setStatus] = useState<StaffMfaStatus | null>(null);
  const [portalDue, setPortalDue] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const load = useCallback(async () => {
    const next = await staffMfaStatus();
    setStatus(next);
    setPortalDue(portal && !inSwitchView() && !next?.staff ? await portalMfaCodeDue() : false);
  }, [portal]);
  useEffect(() => {
    void load();
    const { data } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_IN" || event === "MFA_CHALLENGE_VERIFIED" || event === "SIGNED_OUT") void load(); });
    return () => data.subscription.unsubscribe();
  }, [load]);

  if (status?.needed || portalDue) {
    return <main className="flex min-h-screen items-start justify-center bg-background-100 px-4 py-12" data-testid="mfa-gate">
      <section className="w-full max-w-lg space-y-4 rounded-xl border border-background-200 bg-white p-6 shadow-sm">
        <h1 className="font-heading text-xl font-semibold text-foreground-950">Two-step sign-in</h1>
        <p className="text-sm text-foreground-700">{portalDue
          ? "You turned on two-step sign-in. Type the code from your authenticator app to continue."
          : brandText("SLIT staff sign in with an authenticator app as well as the password. Type the code from your app to continue, or set the app up now if this is your first time.")}</p>
        {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
        <MfaStepUp title={status?.enrolled || portalDue ? "Enter your authenticator code" : "Set up your authenticator app"} doneText="Signed in with two-step sign-in." onDone={() => void load()} />
        <p className="text-xs text-foreground-600">{brandText("Lost your phone? Another SLIT admin can reset your two-step sign-in.")} <button type="button" className="font-semibold text-primary-700 underline" onClick={() => void supabase.auth.signOut()}>Sign out</button></p>
      </section>
    </main>;
  }
  return <>
    {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
    {status?.remind && !inSwitchView() ? <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950" role="status" data-testid="mfa-reminder">
      <span><i className="ri-shield-keyhole-line mr-1" aria-hidden="true" />{brandText("Two-step sign-in will soon be required for SLIT staff. Set up an authenticator app now (2 minutes).")}</span>
      <button type="button" className="rounded bg-amber-700 px-3 py-1 text-white" onClick={() => setSetupOpen(true)} data-testid="mfa-setup-open">Set up now</button>
    </div> : null}
    {children}
    {setupOpen ? <Drawer title="Two-step sign-in" width="narrow" onClose={() => { setSetupOpen(false); void load(); }} testId="mfa-setup-drawer">
      {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
      <MfaStepUp title="Set up your authenticator app" doneText="Two-step sign-in is set up. You will be asked for the code when it becomes required." onDone={() => void load()} />
    </Drawer> : null}
  </>;
}
