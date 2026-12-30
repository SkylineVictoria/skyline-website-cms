// ACM-FR-12-03 (client 2026-12-10): financial actions of SLIT finance roles and agency financial users need two-step sign-in (Supabase
// TOTP, AAL2) once the Business Rule acm.mfa_required is on. This panel sets up an authenticator app (first time) or asks for its 6-digit
// code, which raises the session to AAL2; the action is then tried again by the person.
// rule-policy: technical acm-mfa 2026-12-10 client (ACM-FR-12-03): the step-up panel; whether it is required is the Business Rule acm.mfa_required.
import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

interface Factor { id: string; friendly_name?: string | null; factor_type: string; status: string }

// MFA (owner 2026-12-22): also the staff sign-in gate, the set-up reminder and the profile set-up (title / doneText).
// rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
export default function MfaStepUp({ onDone, compact = false, title = "Two-step sign-in is needed for financial actions.", doneText = "Two-step sign-in confirmed. Try the action again." }: { onDone?: () => void; compact?: boolean; title?: string; doneText?: string }) {
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [enrol, setEnrol] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  const load = async () => {
    const r = await supabase.auth.mfa.listFactors();
    if (r.error) { setError(r.error.message); return; }
    setFactors(((r.data?.all ?? []) as Factor[]).filter((f) => f.factor_type === "totp"));
  };
  useEffect(() => { void load(); }, []);
  const verified = factors?.find((f) => f.status === "verified") ?? null;
  const start = async () => {
    setBusy(true); setError("");
    try {
      // an unfinished set-up from before is removed first (Supabase keeps one unverified factor per name)
      for (const f of factors ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
      const r = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: brandText(`Skyline ${new Date().toISOString().slice(0, 10)}`) });
      if (r.error) throw r.error;
      setEnrol({ id: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret });
    } catch (e) { setError(e instanceof Error ? e.message : "The authenticator could not be set up."); } finally { setBusy(false); }
  };
  const verify = async () => {
    const factorId = enrol?.id ?? verified?.id;
    if (!factorId) return;
    setBusy(true); setError("");
    try {
      const r = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
      if (r.error) throw r.error;
      setDone(true); setEnrol(null); setCode(""); await load(); onDone?.();
    } catch (e) { setError(e instanceof Error ? e.message : "That code did not work."); } finally { setBusy(false); }
  };
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  if (done) return <p role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900" data-testid="mfa-done">{doneText}</p>;
  return <div className={`space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 ${compact ? "" : "max-w-xl"}`} data-testid="mfa-step-up">
    <p className="font-semibold">{title}</p>
    {factors === null ? <p>Checking your authenticator…</p> : enrol ? <>
      <p>Scan this code with an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…), then type the 6-digit code it shows.</p>
      <img src={enrol.qr} alt="Authenticator QR code" className="h-40 w-40 bg-white p-1" />
      <p className="text-xs">Or type this key: <code className="break-all">{enrol.secret}</code></p>
    </> : verified ? <p>Type the 6-digit code from your authenticator app.</p> : <>
      <p>You have no authenticator app set up yet.</p>
      <button type="button" className="rounded bg-amber-700 px-3 py-1.5 text-white disabled:opacity-50" disabled={busy} onClick={() => void start()} data-testid="mfa-enrol">Set up an authenticator</button>
    </>}
    {enrol || verified ? <div className="flex flex-wrap items-center gap-2">
      <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456"
        className="w-28 rounded border border-amber-400 px-2 py-1" aria-label="Authenticator code" data-testid="mfa-code" />
      <button type="button" className="rounded bg-amber-700 px-3 py-1.5 text-white disabled:opacity-50" disabled={busy || code.length !== 6} onClick={() => void verify()} data-testid="mfa-verify">Confirm</button>
    </div> : null}
    {error ? <p role="alert" className="text-red-700">{error}</p> : null}
  </div>;
}
