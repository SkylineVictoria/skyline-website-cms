/**
 * EMPLOYER-JOBS (owner, 2027-01-02: "external people post a job ... employers only, students only, free to post").
 * An employer's sign-up: their business, ABN, contact and a password. The server checks a person is filling it in, the ABN's check
 * digits and the business register, then makes the sign-in. The employer is signed in and taken to their workspace.
 */
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): words and steps of the employer job board; the database decides who may do what; no configurable value.
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import StaffCaptcha from "@/components/feature/StaffCaptcha";
import { supabase } from "@/pages/admin/lib/supabase";
import { PRIVACY_PATH } from "@/lib/paths";
import { abnLooksValid, registerEmployer, type SignUp } from "@/lib/employerApi";

const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-base text-foreground-950";
const EMPTY: SignUp = { businessName: "", abn: "", contactName: "", phone: "", email: "", password: "", agreed: false, captchaToken: "", website: "" };

export default function EmployerSignUpPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState<SignUp>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ error: string; field?: string } | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const set = <K extends keyof SignUp>(key: K, value: SignUp[K]) => setForm((f) => ({ ...f, [key]: value }));
  const problems: Partial<Record<keyof SignUp, string>> = {
    businessName: form.businessName.trim().length < 2 ? "Enter your business name." : "",
    abn: !abnLooksValid(form.abn) ? "Enter your 11-digit ABN." : "",
    contactName: form.contactName.trim().length < 2 ? "Enter your name." : "",
    email: !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim()) ? "Enter your email address." : "",
    password: form.password.length < 8 ? "Choose a password of at least 8 characters." : "",
    agreed: !form.agreed ? "Tick the box to agree." : "", captchaToken: !form.captchaToken ? "Tick the box to show you are a person." : "",
  };
  const first = Object.values(problems).find(Boolean) ?? "";
  const [tried, setTried] = useState(false);
  const show = (key: keyof SignUp) => (tried && problems[key]) || (error?.field === key ? error.error : "");
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setTried(true); setError(null);
    if (first) return;
    setBusy(true);
    const result = await registerEmployer(form);
    if (result.error) { setError(result); setBusy(false); set("captchaToken", ""); setCaptchaKey((k) => k + 1); return; }
    const signIn = await supabase.auth.signInWithPassword({ email: form.email.trim(), password: form.password });
    setBusy(false);
    navigate(signIn.error ? "/login?next=/employer" : "/employer", { replace: true });
  };
  const field = (key: keyof SignUp, label: string, props: Record<string, unknown> = {}, hint = "") => (
    <label className="block text-sm font-medium text-foreground-900">{label}
      <input {...props} value={form[key] as string} onChange={(e) => set(key, e.target.value as never)} aria-invalid={Boolean(show(key))} className={`${input} mt-1`} data-testid={`employer-${key}`} />
      {hint ? <span className="mt-1 block text-xs font-normal text-foreground-600">{hint}</span> : null}
      {show(key) ? <span role="alert" className="mt-1 block text-sm font-normal text-red-700">{show(key)}</span> : null}
    </label>
  );
  return (
    <main className="mx-auto w-full max-w-xl px-5 py-10" data-testid="employer-sign-up">
      <h1 className="font-heading text-3xl font-bold text-foreground-950">Post jobs for our students</h1>
      <p className="mt-2 text-base text-foreground-700">Free for employers. Make an account, post a job with the interview times you offer, and the college checks it before students see it.</p>
      <form onSubmit={(e) => void submit(e)} noValidate className="mt-6 space-y-4">
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {field("businessName", "Business name", { maxLength: 120, autoComplete: "organization" })}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {field("abn", "ABN", { inputMode: "numeric", maxLength: 14, placeholder: "11 digits" }, "We check it against the Australian Business Register.")}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {field("contactName", "Your name", { maxLength: 120, autoComplete: "name" })}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {field("phone", "Phone (optional)", { type: "tel", maxLength: 40, autoComplete: "tel" })}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {field("email", "Email", { type: "email", maxLength: 200, autoComplete: "email" }, "You sign in with this email.")}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {field("password", "Password", { type: "password", maxLength: 72, autoComplete: "new-password" }, "At least 8 characters.")}
        <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={(e) => set("website", e.target.value)} className="absolute left-[-9999px] h-0 w-0 opacity-0" />
        <label className="flex min-h-[44px] items-start gap-3 text-sm text-foreground-900">
          <input type="checkbox" checked={form.agreed} onChange={(e) => set("agreed", e.target.checked)} className="mt-0.5 h-5 w-5" data-testid="employer-agreed" />
          {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
          <span>I post only real, paid jobs that follow Australian workplace law, and I agree to the <Link to={PRIVACY_PATH} className="font-semibold underline">Privacy Policy</Link>.
            {show("agreed") ? <span role="alert" className="block text-red-700">{show("agreed")}</span> : null}</span>
        </label>
        <StaffCaptcha onToken={(token) => set("captchaToken", token)} resetKey={captchaKey} missing="Employer sign-up is not available right now. Please try again later." />
        {show("captchaToken") ? <p role="alert" className="text-sm text-red-700">{show("captchaToken")}</p> : null}
        {error && !error.field ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="employer-error">{error.error}</p> : null}
        <button type="submit" disabled={busy} className="min-h-[48px] w-full rounded-lg bg-primary-600 px-5 text-base font-semibold text-white hover:bg-primary-700 disabled:bg-primary-200" data-testid="employer-submit">{busy ? "Making your account…" : "Make my employer account"}</button>
        <p className="text-sm text-foreground-700">Already have an account? <Link to="/login?next=/employer" className="font-semibold underline">Sign in</Link></p>
      </form>
    </main>
  );
}
