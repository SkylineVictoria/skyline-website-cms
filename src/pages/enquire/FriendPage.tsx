import { brandText } from "@/lib/brandText";
import { ownColour } from "@/lib/ownColour";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { PhoneInput } from "@/components/feature/applicationInputs";
import StaffCaptcha from "@/components/feature/StaffCaptcha";
import { supabase } from "@/pages/admin/lib/supabase";
import { PRIVACY_PATH } from "@/data/privacyPolicy";
import { rememberInvite } from "@/lib/friends";
import { Shell } from "./EnquirePage";

/** BRING-A-FRIEND (owner 2026-12-24): the friend's page, one address per student (/friend/<code>). It shows only the student's first name, makes a
 * lead and says thank you: the same words for a new or a known number. Closed while the switch is off. */
interface Page { open: boolean; firstName?: string; wording?: string; courses?: { id: string; name: string }[]; rememberDays?: number }
const field = "mt-1 w-full font-normal rounded-xl border border-[#8A9097] bg-white px-3 py-3 text-base text-[#23282D]";
const label = "block text-base font-semibold text-[#23282D]";

function YesNo({ legend, value, onChange, testId }: { legend: string; value: boolean | null; onChange: (v: boolean) => void; testId: string }) {
  return <fieldset className="m-0 border-0 p-0"><legend className={label}>{legend}</legend><div className="mt-1 grid grid-cols-2 gap-3">{([[true, "Yes"], [false, "No"]] as const).map(([v, t]) => <button key={t} type="button" aria-pressed={value === v} data-testid={`${testId}-${t.toLowerCase()}`} onClick={() => onChange(v)}
    className={`min-h-[48px] rounded-xl border-2 text-base font-semibold ${value === v ? "border-[#23282D] bg-[#23282D] text-white" : "border-[#8A9097] bg-white"}`}>{t}</button>)}</div></fieldset>;
}

export default function FriendPage() {
  const { code = "" } = useParams();
  const [page, setPage] = useState<Page | null>(null), [failed, setFailed] = useState(false), [done, setDone] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", phone: "", courseId: "" }), [local, setLocal] = useState<boolean | null>(null), [agent, setAgent] = useState<boolean | null>(null), [consent, setConsent] = useState(false), [captcha, setCaptcha] = useState(""), [again, setAgain] = useState(0);
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  const load = () => { setFailed(false); void supabase.rpc("friend_page", { p_code: code }).then(({ data, error: e }) => { if (e) { setFailed(true); return; } const p = data as Page; setPage(p); if (p.open) rememberInvite(code, p.firstName ?? "", p.rememberDays ?? 90); }); };
  useEffect(load, [code]);
  useEffect(() => setError(""), [form, local, agent, consent]);
  const missing = !form.name.trim() ? "Write your name." : !form.phone.trim() ? "Write your mobile number." : local === null ? "Tell us if you are an Australian citizen or permanent resident." : agent === null ? "Tell us if you have an agent." : !consent ? "Tick the box so we may contact you." : !captcha ? "Complete the check that you are not a robot." : "";

  const send = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; if (missing) { setError(missing); return; }
    setBusy(true); setError("");
    const { data, error: problem } = await supabase.functions.invoke("social-enquiry", { body: { kind: "friend", ...form, local, agent, consent, code, captcha } });
    let words = (data as { error?: string } | null)?.error ?? "";
    if (problem) { const r = (problem as { context?: unknown }).context; const answer = r instanceof Response ? ((await r.json().catch(() => null)) as { error?: string; code?: string } | null) : null; words = answer?.error ?? ""; words ||= navigator.onLine && answer?.code !== "NETWORK" ? "That did not send. Please try again." : "No internet connection. Your words are kept. Try again when you are back online."; }
    setBusy(false);
    if (words) { setError(words); setCaptcha(""); setAgain((n) => n + 1); } else { setDone(true); window.scrollTo(0, 0); }
  };

  if (failed) return <Shell><p role="alert">The page could not load. Check your internet connection.</p><button type="button" className="mt-3 min-h-[44px] rounded-xl border border-[#8A9097] px-4 font-semibold" onClick={load}>Try again</button></Shell>;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if (!page) return <Shell><p role="status">Opening…</p></Shell>;
  if (!page.open) return <Shell><div data-testid="friend-closed"><h1 className="m-0 font-heading text-2xl font-bold">This page is not open</h1><p className="mt-2 text-lg">You can still <Link to="/our-courses" className="font-semibold underline">see our courses</Link> or <Link to="/contact" className="font-semibold underline">contact us</Link>.</p></div></Shell>;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if (done) return <Shell><div data-testid="friend-done" role="status" className="text-center"><i className="ri-checkbox-circle-fill text-5xl text-[#0F766E]" aria-hidden="true" /><h1 className="m-0 mt-2 font-heading text-2xl font-bold">Thank you</h1><p className="mt-2 text-lg">A person from our team will contact you soon.</p>
    {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
    <Link to="/login?mode=enroll" className="mt-5 flex min-h-[52px] items-center justify-center rounded-xl text-lg font-bold" style={{ backgroundColor: ownColour().bg, color: ownColour().ink }}>Apply now</Link><p className="mt-4"><Link to="/our-courses" className="font-semibold underline">See our courses</Link></p></div></Shell>;
  return <Shell>
    <h1 className="m-0 font-heading text-2xl font-bold" data-testid="friend-title">{page.firstName} {brandText("invited you to study at SLIT.")}</h1><p className="mt-1">Leave your details. We will contact you.</p>
    <form className="mt-5 space-y-4" noValidate onSubmit={(e) => void send(e)} data-testid="friend-form">
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <label className={label}>Your name<input className={field} value={form.name} maxLength={120} autoComplete="name" onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} data-testid="friend-name" /></label>
      <div><label htmlFor="friend-phone" className={label}>Mobile</label><PhoneInput id="friend-phone" name="friend_phone" value={form.phone} onChange={(v: string) => setForm((f) => ({ ...f, phone: v }))} testId="friend-phone" /></div>
      <label className={label}>Course<select className={field} value={form.courseId} onChange={(e) => setForm((f) => ({ ...f, courseId: e.target.value }))} data-testid="friend-course"><option value="">I am not sure yet</option>{(page.courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <YesNo legend="Are you an Australian citizen or permanent resident?" value={local} onChange={setLocal} testId="friend-local" />
      <YesNo legend="Do you have an education agent?" value={agent} onChange={setAgent} testId="friend-agent" />
      <label className="flex items-start gap-3 text-base"><input type="checkbox" className="mt-1 h-6 w-6 flex-none" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="friend-consent" /><span>{page.wording}</span></label>
      <p className="m-0 text-sm">How we keep your details safe: <Link to={PRIVACY_PATH} target="_blank" className="font-semibold underline">privacy notice</Link>.</p>
      <StaffCaptcha onToken={setCaptcha} resetKey={again} missing="This form cannot be sent right now. Please call us." />
      <p role="alert" className="m-0 min-h-[24px] font-semibold text-red-700" data-testid="friend-error">{error}</p>
      <button type="submit" disabled={busy} className="min-h-[52px] w-full rounded-xl text-lg font-bold disabled:opacity-60" style={{ backgroundColor: ownColour().bg, color: ownColour().ink }} data-testid="friend-send">{busy ? "Sending…" : "Send"}</button>
    </form></Shell>;
}
