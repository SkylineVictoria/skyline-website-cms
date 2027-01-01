import { rtoZone } from "@/lib/brandText";
/**
 * SWITCH-VIEW-READ-ONLY (owner 2026-12-02): what a student-only signing card shows in Switch view: no signature pad and no Sign button
 * (the database refuses them there), only whether the student has signed.
 */
export default function SwitchViewSignStatus({ signedAt, who = "the student" }: { signedAt?: string | null; who?: string }) {
  return <p className="rounded-xl border border-background-200 bg-background-50 p-3 text-sm text-foreground-700" data-testid="switch-view-sign-status">
    <i className={`${signedAt ? "ri-checkbox-circle-line text-green-700" : "ri-time-line text-primary-600"} mr-1`} aria-hidden="true" />
    {signedAt ? `Signed by ${who} on ${new Date(signedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}` : `Waiting for ${who} to sign`}
    <span className="mt-1 block text-xs text-foreground-500">Switch view is read-only for signatures: {who} signs in their own account.</span>
  </p>;
}
