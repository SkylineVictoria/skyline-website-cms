import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import MfaStepUp from "@/components/MfaStepUp";
import PasswordInput from "@/components/account/PasswordInput";
import { changePassword, emailMyResetLink, passwordStatus, type PasswordStatus } from "@/lib/accountPassword";
import { loginUrl } from "@/lib/loginRouting";
import { passwordRules } from "@/lib/passwords";
import { staffMfaStatus, type StaffMfaStatus } from "@/lib/staffMfa";
import { inSwitchView } from "@/lib/viewAs";

const BUTTON = "inline-flex cursor-pointer items-center justify-center gap-2 rounded-md px-5 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60";
const LINK = "cursor-pointer text-left text-sm font-semibold text-primary-700 underline disabled:cursor-not-allowed disabled:opacity-60";

/**
 * CHANGE-PASSWORD (owner 2026-12-24): "Password and sign-in", the one section used in the Staff Portal, the student and agency portal and the
 * admin site. The person changes their own password and sees their two-step sign-in. In Switch view it is visible but locked.
 */
// rule-policy: security change-password 2026-12-24 owner (CHANGE-PASSWORD): the screen follows account-password and the database, which refuse the same; no configurable value here.
export default function PasswordSection({ className = "" }: { className?: string }) {
  const [status, setStatus] = useState<PasswordStatus | null>(null);
  const [mfa, setMfa] = useState<StaffMfaStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [again, setAgain] = useState("");
  const [busy, setBusy] = useState<"" | "change" | "link">("");
  const [error, setError] = useState<{ text: string; code?: string } | null>(null);
  const [done, setDone] = useState("");
  const [setup, setSetup] = useState(false);
  const rulesId = useId();

  const load = useCallback(async () => {
    const [mine, two] = await Promise.all([passwordStatus(), staffMfaStatus()]);
    setFailed(!mine); if (mine) setStatus(mine); setMfa(two);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const switched = inSwitchView() || !!status?.switched;
  const locked = switched || !!status?.inactive;
  const askCode = !!status?.mfa && !status.codeFresh && !locked;
  const rules = passwordRules(current);
  const matches = again !== "" && next === again;
  const ready = !!status && !locked && !askCode && current !== "" && rules.every((r) => r.ok(next)) && matches;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setError(null); setDone(""); setBusy("change");
    const answer = await changePassword(current, next);
    setBusy("");
    if (answer.ok) { setCurrent(""); setNext(""); setAgain(""); setDone("Your password was changed. You are still signed in here; your other devices were signed out."); void load(); return; }
    if (answer.code === "mfa_required") { void load(); }
    if (answer.code === "wrong_password") setCurrent("");
    setError({ text: answer.error ?? "Your password could not be changed.", code: answer.code });
  };
  const sendLink = async () => {
    if (busy) return;
    setError(null); setDone(""); setBusy("link");
    const answer = await emailMyResetLink();
    setBusy("");
    if (answer.ok) setDone(`A reset link was sent to ${answer.email ?? "your email"}. Open it to choose a new password.`);
    else setError({ text: answer.error ?? "The link could not be sent.", code: answer.code });
  };

  const tick = (ok: boolean, text: string, key: string) => <li key={key} data-ok={ok} className={`flex items-start gap-2 ${ok ? "text-emerald-700 dark:text-emerald-400" : "text-foreground-600"}`}>
    <i className={ok ? "ri-checkbox-circle-fill" : "ri-checkbox-blank-circle-line"} aria-hidden="true" /><span>{text}<span className="sr-only">{ok ? " (done)" : " (not yet)"}</span></span></li>;
  const twoStepOn = status?.mfa ?? mfa?.enrolled ?? false;
  const mayset = !!mfa && (mfa.staff || mfa.portalOptional) && !twoStepOn && !locked;

  return <section className={`rounded-card border border-background-200 bg-background-50 p-5 md:p-6 ${className}`} data-testid="password-section" aria-label="Password and sign-in">
    <h2 className="font-heading text-lg font-bold text-foreground-950">Password and sign-in</h2>
    {status ? <p className="mt-1 break-words text-sm text-foreground-600">You sign in with <strong className="break-all text-foreground-900">{status.email}</strong>.</p> : null}
    {failed && !status ? <p role="alert" className="mt-3 text-sm text-foreground-800">This could not be loaded. <button type="button" className={LINK} onClick={() => void load()}>Try again</button></p> : null}
    {locked ? <p className="mt-4 flex items-start gap-2 rounded-md border border-background-300 bg-background-100 px-3 py-2.5 text-sm text-foreground-800" role="status" data-testid="password-locked">
      <i className="ri-lock-line mt-0.5" aria-hidden="true" />{switched ? "Only the person can change their own password." : brandText("This login is inactive, so its password cannot be changed. Contact Skyline.")}</p> : null}

    {askCode ? <div className="mt-4" data-testid="password-code-first"><MfaStepUp title="Enter your authenticator code to change your password" doneText="Code confirmed." onDone={() => { setError(null); void load(); }} /></div>
      : status && !status.hasPassword && !locked ? <div className="mt-4 space-y-2 text-sm text-foreground-800"><p>You have no password yet. Choose one from a link sent to your email.</p>
        <button type="button" className={LINK} disabled={!!busy} onClick={() => void sendLink()}>{busy === "link" ? "Sending…" : "Email me a link"}</button></div>
      : <form onSubmit={(e) => void submit(e)} className="mt-4 max-w-xl space-y-4" aria-label="Change password">
        <PasswordInput label="Current password" value={current} onChange={(v) => { setCurrent(v); setError(null); }} autoComplete="current-password" disabled={locked || !status} invalid={error?.code === "wrong_password"} testId="password-current" />
        <div>
          <p className="text-sm font-medium text-foreground-800" id={rulesId}>Your new password needs:</p>
          <ul className="mt-1.5 space-y-1 text-sm" data-testid="password-rules">{rules.map((r) => tick(next !== "" && r.ok(next), r.label, r.id))}{tick(matches, "Both new passwords are the same", "match")}</ul>
        </div>
        <PasswordInput label="New password" value={next} onChange={(v) => { setNext(v); setError(null); }} autoComplete="new-password" disabled={locked || !status} describedBy={rulesId} testId="password-new" />
        <PasswordInput label="Confirm new password" value={again} onChange={(v) => { setAgain(v); setError(null); }} autoComplete="new-password" disabled={locked || !status} testId="password-again" />
        <p className="text-sm text-foreground-700" data-testid="password-devices"><i className="ri-information-line mr-1" aria-hidden="true" />Changing your password keeps you signed in here and signs out every other device, including Skyline Desktop.</p>
        <button type="submit" disabled={!ready || !!busy} className={`${BUTTON} w-full bg-primary-500 text-background-50 hover:bg-primary-600 sm:w-auto`} data-testid="password-save">{busy === "change" ? "Changing…" : "Change password"}</button>
      </form>}

    <div aria-live="polite">
      {error ? <p role="alert" className="mt-4 rounded-md border border-red-300 bg-red-50 px-3 py-2.5 text-sm text-red-900" data-testid="password-error">{error.text}{error.code === "session_expired" ? <> <a className="font-semibold underline" href={loginUrl(window.location.pathname, true)}>Sign in</a></> : null}</p> : null}
      {done ? <p role="status" className="mt-4 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900" data-testid="password-done">{done}</p> : null}
    </div>
    {status?.hasPassword && !locked ? <p className="mt-4 text-sm text-foreground-700">Forgot your current password? <button type="button" className={LINK} disabled={!!busy} onClick={() => void sendLink()} data-testid="password-forgot">{busy === "link" ? "Sending…" : "Email me a reset link"}</button></p> : null}

    {status ? <div className="mt-5 border-t border-background-200 pt-4" data-testid="two-step">
      <h3 className="text-sm font-semibold text-foreground-950">Two-step sign-in: {twoStepOn ? "On" : "Off"}</h3>
      <p className="mt-1 text-sm text-foreground-700">{twoStepOn ? brandText("You have an authenticator app set up. Lost your phone? A Skyline Admin can reset it.")
        : mayset ? "An authenticator app (for example Microsoft or Google Authenticator) gives you a code that protects your account." : locked ? "" : "It is not offered for your account at the moment."}</p>
      {mayset ? setup ? <div className="mt-3"><MfaStepUp compact title="Set up your authenticator app" doneText="Two-step sign-in is on." onDone={() => void load()} /></div>
        : <button type="button" className={`${BUTTON} mt-3 border border-background-300 text-foreground-900 hover:bg-background-100`} onClick={() => setSetup(true)} data-testid="two-step-setup"><i className="ri-shield-keyhole-line" aria-hidden="true" />Set up two-step sign-in</button> : null}
    </div> : null}
  </section>;
}
