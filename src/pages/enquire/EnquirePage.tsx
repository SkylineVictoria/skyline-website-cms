import { brandText } from "@/lib/brandText";
import { ownColour } from "@/lib/ownColour";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { PhoneInput } from "@/components/feature/applicationInputs";
import StaffCaptcha from "@/components/feature/StaffCaptcha";
import { supabase } from "@/pages/admin/lib/supabase";
import { PRIVACY_PATH } from "@/data/privacyPolicy";

/** SOCIAL (owner 2026-12-23): the public enquiry page, one address per campaign (/enquire/<code>). It makes a lead and says thank you. It is
 * closed while the Social module is off. The consent box always starts empty. */
const US = brandText("Skyline Institute of Technology");
interface PageInfo { open: boolean; name?: string; title?: string; courseId?: string | null; courses?: { id: string; name: string }[] }
const field = "mt-1 w-full font-normal rounded-xl border border-[#8A9097] bg-white px-3 py-3 text-base text-[#23282D]";
const label = "block text-base font-semibold text-[#23282D]";

export function Shell({ children, name = US }: { children: ReactNode; name?: string }) {
  return <div className="min-h-screen bg-[#ECEEF0] text-[#23282D]"><header className="bg-[#23282D] px-4 py-4 text-center"><Link to="/" className="font-heading text-lg font-bold text-white">{name}</Link></header>
    <main className="mx-auto max-w-lg px-4 py-6"><div className="rounded-[20px] bg-white p-5 sm:p-7">{children}</div></main></div>;
}

export default function EnquirePage() {
  const { code = "" } = useParams(), [params] = useSearchParams();
  const [page, setPage] = useState<PageInfo | null>(null), [failed, setFailed] = useState(false), [done, setDone] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", phone: "", email: "", courseId: "", guardian: "" }), [over18, setOver18] = useState<boolean | null>(null), [consent, setConsent] = useState(false), [captcha, setCaptcha] = useState(""), [again, setAgain] = useState(0);
  const load = () => { setFailed(false); void supabase.rpc("social_enquiry_page", { p_code: code || null }).then(({ data: d, error: e }) => { if (e) { setFailed(true); return; } const p = d as PageInfo; setPage(p); setForm((f) => ({ ...f, courseId: f.courseId || p.courseId || "" })); }); };
  useEffect(load, [code]);
  const name = page?.name || US;
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const wording = `Yes, ${name} may call, text or email me about courses. I can say stop at any time.`;
  const missing = !form.name.trim() ? "Write your name." : !form.phone.trim() && !form.email.trim() ? "Write your phone number or your email." : over18 === null ? "Tell us if you are 18 or over." : over18 === false && !form.guardian.trim() ? "Write your parent's or guardian's name." : !consent ? "Tick the box so we may contact you." : !captcha ? "Complete the check that you are not a robot." : "";

  // the warning goes as soon as the person changes something
  useEffect(() => setError(""), [form, over18, consent]);

  const send = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; if (missing) { setError(missing); return; }
    setBusy(true); setError("");
    const { data: d, error: problem } = await supabase.functions.invoke("social-enquiry", { body: { ...form, over18, consent, wording, code, from: params.get("from") ?? "", captcha } });
    let words = (d as { error?: string } | null)?.error ?? "";
    if (problem) { const r = (problem as { context?: unknown }).context; words = r instanceof Response ? ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "" : ""; words ||= navigator.onLine ? "That did not send. Please try again." : "No internet connection. Your words are kept. Try again when you are back online."; }
    setBusy(false);
    if (words) { setError(words); setCaptcha(""); setAgain((n) => n + 1); } else { setDone(true); window.scrollTo(0, 0); }
  };

  if (failed) return <Shell><p role="alert">The page could not load. Check your internet connection.</p><button type="button" className="mt-3 min-h-[44px] rounded-xl border border-[#8A9097] px-4 font-semibold" onClick={load}>Try again</button></Shell>;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (!page) return <Shell><p role="status">Opening…</p></Shell>;
  if (!page.open) return <Shell name={name}><h1 className="m-0 font-heading text-2xl font-bold">This page is closed</h1><p className="mt-2"><Link to="/our-courses" className="font-semibold underline">See our courses</Link> or <Link to="/contact" className="font-semibold underline">contact us</Link>.</p></Shell>;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (done) return <Shell name={name}><div data-testid="enquiry-done" role="status" className="text-center"><i className="ri-checkbox-circle-fill text-5xl text-[#0F766E]" aria-hidden="true" /><h1 className="m-0 mt-2 font-heading text-2xl font-bold">Thank you</h1><p className="mt-2 text-lg">A person from our team will contact you soon.</p><p className="mt-4"><Link to="/our-courses" className="font-semibold underline">See our courses</Link></p></div></Shell>;
  return <Shell name={name}>
    <h1 className="m-0 font-heading text-2xl font-bold">{page.title}</h1><p className="mt-1">Leave your details. We will contact you.</p>
    <form className="mt-5 space-y-4" noValidate onSubmit={(e) => void send(e)} data-testid="enquiry-form">
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <label className={label}>Your name<input className={field} value={form.name} maxLength={120} autoComplete="name" onChange={(e) => set("name")(e.target.value)} data-testid="enquiry-name" /></label>
      <fieldset className="m-0 border-0 p-0"><legend className={label}>Are you 18 or over?</legend><div className="mt-1 grid grid-cols-2 gap-3">{([[true, "Yes"], [false, "No"]] as const).map(([v, t]) => <button key={t} type="button" aria-pressed={over18 === v} data-testid={`enquiry-18-${t.toLowerCase()}`} onClick={() => setOver18(v)}
        className={`min-h-[48px] rounded-xl border-2 text-base font-semibold ${over18 === v ? "border-[#23282D] bg-[#23282D] text-white" : "border-[#8A9097] bg-white"}`}>{t}</button>)}</div></fieldset>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {over18 === false ? <label className={label}>Your parent&rsquo;s or guardian&rsquo;s name<input className={field} value={form.guardian} maxLength={120} onChange={(e) => set("guardian")(e.target.value)} data-testid="enquiry-guardian" /><span className="text-sm font-normal">Give their phone or email below. We talk to them first.</span></label> : null}
      <div><label htmlFor="enquiry-phone" className={label}>Phone</label><PhoneInput id="enquiry-phone" name="enquiry_phone" value={form.phone} onChange={set("phone")} testId="enquiry-phone" /></div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <label className={label}>Or email<input className={field} type="email" value={form.email} maxLength={254} autoComplete="email" onChange={(e) => set("email")(e.target.value)} data-testid="enquiry-email" /></label>
      <label className={label}>Course<select className={field} value={form.courseId} onChange={(e) => set("courseId")(e.target.value)} data-testid="enquiry-course"><option value="">I am not sure yet</option>{(page.courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="flex items-start gap-3 text-base"><input type="checkbox" className="mt-1 h-6 w-6 flex-none" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="enquiry-consent" /><span>{wording}</span></label>
      <p className="m-0 text-sm">How we keep your details safe: <Link to={PRIVACY_PATH} target="_blank" className="font-semibold underline">privacy notice</Link>.</p>
      <StaffCaptcha onToken={setCaptcha} resetKey={again} missing="This form cannot be sent right now. Please call us." />
      <p role="alert" className="m-0 min-h-[24px] font-semibold text-red-700" data-testid="enquiry-error">{error}</p>
      <button type="submit" disabled={busy} className="min-h-[52px] w-full rounded-xl text-lg font-bold disabled:opacity-60" style={{ backgroundColor: ownColour().bg, color: ownColour().ink }} data-testid="enquiry-send">{busy ? "Sending…" : "Send"}</button>
    </form></Shell>;
}

/** /stop/<code>: the stop link in every message to a lead. Stops calls, texts and emails together, and says nothing about who it is. */
export function StopPage() {
  const { code = "" } = useParams(), started = useRef(false), [state, setState] = useState<"ask" | "busy" | "done" | "failed">("ask");
  const stop = () => { if (started.current) return; started.current = true; setState("busy"); void supabase.rpc("social_stop", { p_code: code }).then(({ error }) => { setState(error ? "failed" : "done"); if (error) started.current = false; }); };
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return <Shell><div className="text-center">{state === "done" ? <div role="status" data-testid="stop-done"><h1 className="m-0 font-heading text-2xl font-bold">Done</h1><p className="mt-2 text-lg">We will not call, text or email you about courses any more.</p></div>
    : <><h1 className="m-0 font-heading text-2xl font-bold">Stop our messages?</h1><p className="mt-2 text-lg">No more calls, texts or emails about courses.</p>{state === "failed" ? <p role="alert" className="font-semibold text-red-700">That did not work. Please try again.</p> : null}
      <button type="button" onClick={stop} disabled={state === "busy"} className="mt-4 min-h-[52px] w-full rounded-xl text-lg font-bold disabled:opacity-60" style={{ backgroundColor: ownColour().bg, color: ownColour().ink }} data-testid="stop-go">Yes, stop</button></>}</div></Shell>;
}
