import { useEffect, useState } from "react";
import MfaStepUp from "@/components/MfaStepUp";
import { staffMfaStatus, type StaffMfaStatus } from "@/lib/staffMfa";
import { inSwitchView } from "@/lib/viewAs";

/**
 * MFA (owner 2026-12-22, PRISMS-SECURITY part 2): agency users and students may set up two-step sign-in on their profile when the
 * setting "Two-step sign-in offered to agency users and students" is on. Optional; once set up, the code is asked at sign-in.
 * Not shown in Switch view (an admin viewing someone's screens never sets up their authenticator).
 */
// rule-policy: security portal-mfa-optional 2026-12-22 owner (MFA): optional for agency users and students; the setting decides if it is offered.
export default function PortalMfaSection() {
  const [status, setStatus] = useState<StaffMfaStatus | null>(null);
  useEffect(() => { void staffMfaStatus().then(setStatus); }, []);
  if (!status || status.staff || !status.portalOptional || inSwitchView()) return null;
  return <section className="mt-6 rounded-xl border border-background-200 bg-white p-6" data-testid="portal-mfa">
    <h2 className="text-base font-semibold text-foreground-950">Two-step sign-in (optional)</h2>
    {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
    <p className="mt-1 text-sm text-foreground-700">{status.enrolled
      ? "Two-step sign-in is on: you are asked for the code from your authenticator app when you sign in."
      : "Protect your account with an authenticator app (for example Microsoft or Google Authenticator). Once set up, you are asked for its code when you sign in."}</p>
    {/* // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA) */}
    {status.enrolled ? null : <div className="mt-3"><MfaStepUp compact title="Set up your authenticator app" doneText="Two-step sign-in is on." onDone={() => void staffMfaStatus().then(setStatus)} /></div>}
  </section>;
}
