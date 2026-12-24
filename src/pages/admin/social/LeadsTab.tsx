import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { useDataChanged } from "@/lib/liveData";
import { TextInput } from "@/pages/admin/components/ui";
import { messageOf, social } from "./api";
import { Btn, Empty, input, Loading, Note, Problem } from "./kit";
import { dayName, melbourneDay, addDays, PLATFORMS, waited } from "./model";

/** SOCIAL: Leads. The board (New, Called, Interested, Enrolling, Enrolled), a lead's drawer, and adding a lead by hand. */
export interface Lead {
  id: string; name: string; courseId: string | null; course: string | null; platform: string; stage: string; lostReason: string | null; waitingSince: string | null; callOn: string | null; createdAt: string; ownerId: string | null; owner: string | null;
  campaign: string | null; canContact: boolean; stopped: boolean; agency: string | null; studentId: string | null; find?: string; joined?: boolean;
  phone?: string | null; email?: string | null; over18?: boolean; guardian?: string | null; removeOn?: string; consents?: { kind: string; how: string; wording: string; by: string | null; at: string }[]; history?: { what: string; words: string; by: string | null; at: string }[];
  messages?: { id: string; way: string; channel: string; subject: string; body: string; by: string | null; at: string; state: string }[];
}
export interface Options { courses: { id: string; name: string }[]; staff: { id: string; name: string }[]; page: string; directAgency: string | null; testing: boolean }
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const STAGES = [["new", "New"], ["called", "Called"], ["interested", "Interested"], ["enrolling", "Enrolling"], ["enrolled", "Enrolled"]] as const;
const OTHER_PLACES = [["website", "Website", "ri-global-line"], ["phone", "Phone call", "ri-phone-line"], ["visit", "Visit", "ri-map-pin-user-line"], ["event", "Event", "ri-calendar-event-line"], ["other", "Other", "ri-more-line"]] as const;
const PLACES = [...PLATFORMS.map((p) => ({ id: p.id as string, label: p.label, icon: p.icon })), ...OTHER_PLACES.map(([id, label, icon]) => ({ id: id as string, label: label as string, icon: icon as string }))];
const place = (id: string) => PLACES.find((p) => p.id === id) ?? PLACES[PLACES.length - 1];
const HAPPENED = [["no_answer", "No answer"], ["left_message", "Left a message"], ["talked", "We talked"], ["interested", "Interested"], ["call_back", "Call back on a day"], ["wrong_number", "Wrong number"]] as const;
const REASONS = ["Too expensive", "Dates do not fit", "Chose another school", "Not the right course", "No answer after many tries", "Other"];
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const WHAT: Record<string, string> = { added: "Added by hand", enquired: "Sent the enquiry form", asked_again: "Asked again", thanked: "Thank you email", corrected: "Corrected", no_answer: "Called: no answer", left_message: "Called: left a message", talked: "Called: we talked", interested: "Interested", call_back: "Call back", wrong_number: "Wrong number", note: "Note", move: "Moved", enrol: "Enrolment form started", enrolled: "Enrolled", lost: "Not interested", stopped: "Asked us to stop", consent: "Said yes to contact", text_sent: "Text sent", email_sent: "Email sent", inbox: "Wrote to us on", brought_back: "Brought back by" };
const when = (at: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short" }).format(new Date(at));
function Card({ lead, open }: { lead: Lead; open: () => void }) {
  const p = place(lead.platform);
  return <button type="button" onClick={open} data-testid={`lead-${lead.id}`} className="w-full rounded-2xl bg-white p-3 text-left hover:outline hover:outline-2 hover:outline-[#F58220]">
    <span className="flex items-center gap-2 font-semibold"><span className="min-w-0 flex-1 break-words">{lead.name}</span><i className={`${p.icon} text-lg`} title={p.label} aria-label={p.label} /></span>
    <span className="mt-0.5 block text-sm text-[#55595E]">{lead.course ?? "No course yet"}</span>
    {lead.stopped ? <span className="mt-1 block text-sm font-semibold text-red-700">Do not contact</span> : lead.waitingSince ? <span className="mt-1 block text-sm font-semibold text-[#9A3412]">Waiting {waited(lead.waitingSince)}</span> : lead.callOn ? <span className="mt-1 block text-sm font-semibold">Call {dayName(lead.callOn)}</span> : null}</button>;
}

export default function LeadsTab() {
  const [params, setParams] = useSearchParams(), openId = params.get("open"), closed = params.get("closed") === "1";
  const [leads, setLeads] = useState<Lead[] | null>(null), [options, setOptions] = useState<Options | null>(null), [error, setError] = useState(""), [find, setFind] = useState(""), [course, setCourse] = useState(""), [from, setFrom] = useState(""), [owner, setOwner] = useState(""), [adding, setAdding] = useState(false), [copied, setCopied] = useState(false);
  const load = useCallback(() => Promise.all([social<Lead[]>("social_leads_list", { p_closed: closed }), social<Options>("social_lead_options")]).then(([l, o]) => { setLeads(l); setOptions(o); setError(""); }).catch((e) => setError(messageOf(e))), [closed]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const go = (patch: Record<string, string | null>) => setParams((q) => { const n = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => { if (v === null) n.delete(k); else n.set(k, v); }); return n; }, { replace: true });
  const digits = find.replace(/\D/g, ""), words = find.trim().toLowerCase();
  const shown = useMemo(() => (leads ?? []).filter((l) => (!words || (l.find ?? "").includes(words) || (digits.length > 3 && (l.find ?? "").includes(digits))) && (!course || l.courseId === course) && (!from || l.platform === from) && (!owner || l.ownerId === owner)), [leads, words, digits, course, from, owner]);
  if (!leads || !options) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the leads" />;
  const select = "min-h-[44px] w-full min-w-0 rounded-xl border border-[#8A9097] bg-white px-3 text-base md:w-auto";
  return <div className="space-y-4" data-testid="leads">
    {error ? <Problem message={error} retry={() => void load()} /> : null}
    <div className="grid grid-cols-2 items-center gap-2 md:flex md:flex-wrap">
      <input className={`${select} col-span-2 min-w-0 md:flex-1 md:basis-52`} placeholder="Find a name, phone or email" aria-label="Find a lead" value={find} onChange={(e) => setFind(e.target.value)} data-testid="lead-find" />
      <select className={`${select} max-w-full`} aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)} data-testid="lead-course-filter"><option value="">All courses</option>{options.courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select className={select} aria-label="Came from" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">All places</option>{PLACES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
      <select className={select} aria-label="Staff member" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">All staff</option>{options.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <Btn icon="ri-add-line" data-testid="lead-add" onClick={() => setAdding(true)}>Add a lead</Btn>
    </div>
    <div className="grid grid-cols-2 gap-2 md:flex"><Btn kind="quiet" aria-pressed={closed} data-testid="lead-closed" onClick={() => go({ closed: closed ? null : "1" })}>{closed ? "Back to the board" : "Not interested"}</Btn>
      <Btn kind="quiet" icon="ri-link" data-testid="lead-page" onClick={() => { void navigator.clipboard?.writeText(options.page).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }).catch(() => undefined); }}>{copied ? "Copied" : "Copy enquiry page"}</Btn></div>
    {!leads.length ? <Empty icon="ri-user-heart-line" title={closed ? "Nobody here" : "No leads yet"} note={closed ? undefined : "People who send the enquiry page show here. You can also add one by hand."} />
      : !shown.length ? <Empty icon="ri-search-line" title="Nobody matches" />
      : closed ? <div className="grid gap-3 md:grid-cols-4">{shown.map((l) => <div key={l.id}><Card lead={l} open={() => go({ open: l.id })} /><p className="m-0 mt-1 px-3 text-sm">{l.lostReason}</p></div>)}</div>
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      : <div className="grid gap-3 md:grid-cols-5">{STAGES.map(([id, label]) => { const here = shown.filter((l) => l.stage === id); return <section key={id} aria-label={label} className="rounded-[20px] bg-[#DDE0E3] p-2" data-testid={`stage-${id}`}><h3 className="m-0 px-1 pb-2 text-sm font-bold">{label} <span className="font-normal">{here.length}</span></h3><div className="space-y-2">{here.map((l) => <Card key={l.id} lead={l} open={() => go({ open: l.id })} />)}</div></section>; })}</div>}
    {adding ? <LeadForm options={options} onClose={() => setAdding(false)} onSaved={(l) => { setAdding(false); go({ open: l.id }); }} /> : null}
    {openId ? <LeadDrawer key={openId} id={openId} options={options} onClose={() => go({ open: null })} /> : null}
  </div>;
}

export function LeadForm({ lead, start, options, onClose, onSaved }: { lead?: Lead; start?: { name: string; phone: string; email: string; platform: string }; options: Options; onClose: () => void; onSaved: (l: Lead) => void }) {
  const [f, setF] = useState({ name: lead?.name ?? start?.name ?? "", phone: lead?.phone ?? start?.phone ?? "", email: lead?.email ?? start?.email ?? "", courseId: lead?.courseId ?? "", ownerId: lead?.ownerId ?? "", platform: lead?.platform ?? start?.platform ?? "phone", over18: lead?.over18 ?? true, guardian: lead?.guardian ?? "", consent: false, consentHow: "", note: "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v })), t = "block text-sm font-semibold";
  const save = async () => { setBusy(true); setError(""); try { onSaved(await social<Lead>("social_lead_save", { p: { ...f, id: lead?.id ?? null } }, true)); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  // a course that is closed now stays on the lead
  const courses = lead?.courseId && !options.courses.some((c) => c.id === lead.courseId) ? [{ id: lead.courseId, name: lead.course ?? "" }, ...options.courses] : options.courses;
  return <Drawer title={lead ? "Correct the details" : "Add a lead"} width="narrow" testId="lead-form" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-base text-[#23282D]">
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <label className={t}>Name<input className={input} maxLength={120} value={f.name} onChange={(e) => set("name", e.target.value)} data-testid="lead-name" /></label>
    <div><label htmlFor="lead-phone" className={t}>Phone</label><PhoneInput id="lead-phone" name="lead_phone" value={f.phone} onChange={(v) => set("phone", v)} testId="lead-phone" /></div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <label className={t}>Email<input className={input} type="email" maxLength={254} value={f.email} onChange={(e) => set("email", e.target.value)} data-testid="lead-email" /></label>
    <label className={t}>Course<select className={input} value={f.courseId} onChange={(e) => set("courseId", e.target.value)} data-testid="lead-course"><option value="">Not sure yet</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label className={t}>Who follows up<select className={input} value={f.ownerId} onChange={(e) => set("ownerId", e.target.value)} data-testid="lead-owner"><option value="">Nobody yet</option>{options.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    {!lead ? <label className={t}>Where they came from<select className={input} value={f.platform} onChange={(e) => set("platform", e.target.value)}>{PLACES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label> : null}
    <label className="flex items-center gap-3"><input type="checkbox" className="h-5 w-5" checked={!f.over18} onChange={(e) => set("over18", !e.target.checked)} data-testid="lead-child" />Under 18</label>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {!f.over18 ? <label className={t}>Parent or guardian<input className={input} maxLength={120} value={f.guardian} onChange={(e) => set("guardian", e.target.value)} data-testid="lead-guardian" /></label> : null}
    {!lead ? <><label className="flex items-start gap-3"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={f.consent} onChange={(e) => set("consent", e.target.checked)} data-testid="lead-consent" />They said yes to calls, texts and emails from us</label>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {f.consent ? <label className={t}>How did they say yes?<input className={input} maxLength={300} value={f.consentHow} placeholder="For example: on the phone today" onChange={(e) => set("consentHow", e.target.value)} data-testid="lead-consent-how" /></label> : null}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <label className={t}>Note<textarea className={input} rows={2} maxLength={2000} value={f.note} onChange={(e) => set("note", e.target.value)} /></label></> : null}
    {error ? <Note bad>{error}</Note> : null}<Btn className="w-full" disabled={busy || !f.name.trim() || (!f.phone.trim() && !f.email.trim())} data-testid="lead-save" onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Btn></div></Drawer>;
}

type Ask = "" | "happened" | "sms" | "email" | "lost" | "remove" | "stop" | "consent";
function LeadDrawer({ id, options, onClose }: { id: string; options: Options; onClose: () => void }) {
  const navigate = useNavigate(), [l, setL] = useState<Lead | null>(null), [error, setError] = useState(""), [lost, setLost] = useState(""), [busy, setBusy] = useState(false), [ask, setAsk] = useState<Ask>(""), [fixing, setFixing] = useState(false);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const [note, setNote] = useState(""), [words, setWords] = useState(""), [subject, setSubject] = useState(""), [message, setMessage] = useState(""), [reason, setReason] = useState(""), [day, setDay] = useState(addDays(melbourneDay(), 1)), [callBack, setCallBack] = useState(false);
  // one key per written message: a double tap or a retry sends it once
  const key = useRef(crypto.randomUUID());
  const load = useCallback(() => social<Lead>("social_lead_get", { p_id: id }).then((x) => { setL(x); setLost(""); }).catch((e) => setLost(messageOf(e))), [id]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const run = async (f: () => Promise<Lead>, then?: () => void) => { if (busy) return; setBusy(true); setError(""); try { setL(await f()); setAsk(""); setWords(""); setCallBack(false); then?.(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const step = (s: string, w = "", d: string | null = null, then?: () => void) => run(() => social<Lead>("social_lead_step", { p_id: id, p_step: s, p_words: w, p_day: d }, true), then);
  const send = () => run(() => social<Lead>("social_lead_send", { p_id: id, p_key: key.current, p_channel: ask, p_subject: subject, p_body: message }, true), () => { key.current = crypto.randomUUID(); setSubject(""); setMessage(""); });
  const no = !l ? "" : l.stopped ? "This person asked us to stop. Do not call, text or email." : !l.canContact ? "This person has not said yes yet. Do not call, text or email." : "";
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const over = l?.stage === "enrolled", box = "rounded-xl bg-[#ECEEF0] p-3";
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const enrol = () => { if (!l) return; if (l.studentId) { navigate(`/admin/students/${l.studentId}`); return; } const q = new URLSearchParams({ add: "1", lead: l.id }); if (options.directAgency) q.set("business", options.directAgency); navigate(`/admin/applications/new?${q}`); };
  return <><Drawer title={l?.name ?? "Lead"} width="narrow" testId="lead-drawer" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-base text-[#23282D]">
    {!l ? lost ? <Problem message={lost} retry={() => void load()} /> : <Loading label="Opening the lead" /> : <>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Stage">{STAGES.map(([s, label]) => <button key={s} type="button" aria-pressed={l.stage === s} data-testid={`lead-stage-${s}`} disabled={busy || over || s === "enrolled"} title={s === "enrolled" ? "Fills by itself when the student is enrolled" : undefined} onClick={() => void step("move", s)}
        // rule-policy: technical social SOCIAL: fixed; no configurable value.
        className={`min-h-[40px] flex-1 rounded-lg px-1 text-xs font-semibold sm:text-sm ${l.stage === s ? "bg-[#23282D] text-white" : "bg-[#ECEEF0] disabled:text-[#6B7178]"}`}>{label}</button>)}</div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {l.stage === "lost" ? <Note bad>Not interested: {l.lostReason}</Note> : null}{no ? <Note bad>{no}</Note> : null}
      {l.agency ? <p role="alert" className="m-0 rounded-xl bg-amber-50 px-3 py-2 font-semibold text-amber-950" data-testid="lead-agency">This person already has an agent: {l.agency}. Keep that agent.</p> : null}
      <div className="grid grid-cols-3 gap-2">
        {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
        {no || !l.phone || over ? <Btn icon="ri-phone-line" disabled title={no || (over ? "This person is enrolled." : "No phone number")}>Call</Btn> : <a href={`tel:${l.phone}`} data-testid="lead-call" onClick={() => setAsk("happened")} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#F58220] px-4 font-semibold text-[#23282D]"><i className="ri-phone-line" aria-hidden="true" />Call</a>}
        <Btn kind="quiet" icon="ri-message-2-line" disabled={!!no || !l.phone || busy} title={no || (l.phone ? undefined : "No phone number")} data-testid="lead-text" onClick={() => setAsk("sms")}>Text</Btn>
        <Btn kind="quiet" icon="ri-mail-line" disabled={!!no || !l.email || busy} title={no || (l.email ? undefined : "No email")} data-testid="lead-mail" onClick={() => setAsk("email")}>Email</Btn>
      </div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {ask === "sms" || ask === "email" ? <div className={box}>{options.testing ? <Note bad>Testing mode is on. Nothing will be sent.</Note> : null}{ask === "email" ? <label className="mt-2 block text-sm font-semibold">Subject<input className={input} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="lead-subject" /></label> : null}
        {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
        <label className="mt-2 block text-sm font-semibold">{ask === "sms" ? "Text message" : "Email"}<textarea className={input} rows={4} maxLength={ask === "sms" ? 450 : 3500} value={message} onChange={(e) => setMessage(e.target.value)} data-testid="lead-message" /></label><p className="m-0 mt-1 text-sm">Our name and a stop link are added.</p>
        <div className="mt-2 flex gap-2"><Btn disabled={busy || !message.trim() || (ask === "email" && !subject.trim())} data-testid="lead-send" onClick={() => void send()}>{busy ? "Sending…" : "Send"}</Btn><Btn kind="quiet" onClick={() => setAsk("")}>Close</Btn></div></div> : null}
      {over ? null : <Btn kind="quiet" className="w-full" disabled={!!no} title={no || undefined} aria-expanded={ask === "happened"} data-testid="lead-happened" onClick={() => setAsk(ask === "happened" ? "" : "happened")}>What happened?</Btn>}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {ask === "happened" && !no ? <div className={box}><label className="block text-sm font-semibold">Note (you can leave it empty)<input className={input} value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} data-testid="happened-words" /></label>
        <div className="mt-2 grid grid-cols-2 gap-2">{HAPPENED.map(([s, label]) => <Btn key={s} kind="quiet" disabled={busy} data-testid={`happened-${s}`} onClick={() => { if (s === "call_back" && !callBack) { setCallBack(true); return; } void step(s, words, s === "call_back" ? day : null); }}>{label}</Btn>)}</div>
        {callBack ? <div className="mt-2 flex items-end gap-2"><label className="flex-1 text-sm font-semibold">Day<TextInput type="date" min={melbourneDay()} value={day} onChange={(e) => setDay(e.target.value)} data-testid="happened-day" /></label><Btn disabled={busy || !day} data-testid="happened-day-go" onClick={() => void step("call_back", words, day)}>Save</Btn></div> : null}</div> : null}
      {l.callOn ? <p className="m-0 font-semibold">Call on {dayName(l.callOn, true)}</p> : null}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {over ? null : <><Btn className="w-full" icon="ri-file-user-line" data-testid="lead-enrol" onClick={enrol}>{l.studentId ? "Open the student" : "Start enrolment form"}</Btn>
        {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
        {l.stage !== "lost" ? <Btn kind="quiet" className="w-full" data-testid="lead-lost" onClick={() => setAsk("lost")}>Not interested</Btn> : null}</>}
      {ask === "lost" ? <div className={box}><p className="m-0 font-semibold">Why?</p><div className="mt-2 grid grid-cols-2 gap-2">{REASONS.map((r) => <Btn key={r} kind="quiet" aria-pressed={reason === r} className={reason === r ? "ring-2 ring-[#23282D]" : ""} data-testid={`why-${REASONS.indexOf(r)}`} onClick={() => setReason(r)}>{r}</Btn>)}</div>
        {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
        {reason === "Other" ? <input className={input} aria-label="The reason" maxLength={200} value={words} onChange={(e) => setWords(e.target.value)} data-testid="why-words" /> : null}<Btn className="mt-2" disabled={busy || !reason || (reason === "Other" && !words.trim())} data-testid="lost-go" onClick={() => void step("lost", reason === "Other" ? words : reason)}>Save</Btn></div> : null}
      {error || lost ? <Note bad>{error || lost}</Note> : null}
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1" data-testid="lead-details">{([["Course", l.course ?? "Not sure yet"], ["Phone", l.phone], ["Email", l.email], ["Parent or guardian", l.over18 ? null : l.guardian], ["Came from", place(l.platform).label], ["Campaign", l.campaign], ["Follows up", l.owner ?? "Nobody yet"], ["First asked", when(l.createdAt)], ["Contact", l.stopped ? "Stopped" : l.canContact ? `Said yes, ${when(l.consents?.find((c) => c.kind === "given")?.at ?? l.createdAt)}` : "No yes yet"]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-[#55595E]">{k}</dt><dd className="m-0 min-w-0 break-words font-semibold">{v}</dd></div>)}</dl>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <div className="flex gap-2"><input className={`${input} mt-0 min-w-0 flex-1`} aria-label="Write a note" placeholder="Write a note" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="lead-note" /><Btn kind="quiet" disabled={busy || !note.trim()} data-testid="lead-note-add" onClick={() => void step("note", note, null, () => setNote(""))}>Add</Btn></div>
      {l.messages?.length ? <section><h3 className="m-0 text-base font-bold">Messages</h3><ul className="m-0 mt-2 list-none space-y-2 p-0">{l.messages.map((m) => <li key={m.id} className={`rounded-xl p-3 ${m.way === "in" ? "mr-6 bg-[#ECEEF0]" : "ml-6 bg-[#FFE4CC]"}`}>{m.subject ? <b className="block">{m.subject}</b> : null}<span className="whitespace-pre-wrap break-words">{m.body}</span><span className="mt-1 block text-xs">{when(m.at)}{m.way === "out" ? ` · ${{ sent: "Sent", delivered: "Delivered", pending: "Sending", sending: "Sending", suppressed: "Not sent (testing mode)" }[m.state] ?? "Not sent"}` : ""}</span></li>)}</ul></section> : null}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <details open><summary className="cursor-pointer font-semibold">History</summary><ul className="m-0 mt-2 list-none space-y-2 p-0 text-sm" data-testid="lead-history">{(l.history ?? []).map((h, i) => <li key={i}><b>{WHAT[h.what] ?? h.what}</b>{h.words ? `: ${h.what === "move" ? STAGES.find(([s]) => s === h.words)?.[1] ?? h.words : h.words}` : ""}<span className="block text-[#55595E]">{when(h.at)}{h.by ? ` · ${h.by}` : ""}</span></li>)}</ul></details>
      <div className="flex flex-wrap gap-2 border-t border-[#DDE0E3] pt-4"><Btn kind="quiet" data-testid="lead-fix" onClick={() => setFixing(true)}>Correct</Btn>{l.canContact ? <Btn kind="quiet" data-testid="lead-stop" onClick={() => setAsk("stop")}>They said stop</Btn> : <Btn kind="quiet" data-testid="lead-yes" onClick={() => setAsk("consent")}>They said yes</Btn>}<Btn kind="danger" data-testid="lead-remove" onClick={() => setAsk("remove")}>Delete details</Btn></div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {ask === "consent" ? <div className={box}><label className="block text-sm font-semibold">How did they say yes?<input className={input} maxLength={300} value={words} onChange={(e) => setWords(e.target.value)} data-testid="yes-how" /></label><Btn className="mt-2" disabled={busy || !words.trim()} data-testid="yes-go" onClick={() => void step("consent", words)}>Save</Btn></div> : null}
      {ask === "stop" ? <div className={box}><p className="m-0">No more calls, texts or emails to this person?</p><div className="mt-2 flex gap-2"><Btn disabled={busy} data-testid="stop-yes" onClick={() => void step("stop")}>Yes, stop</Btn><Btn kind="quiet" onClick={() => setAsk("")}>No</Btn></div></div> : null}
      {ask === "remove" ? <div className={box}><p className="m-0">Delete the name, phone, email, notes and messages? It cannot be undone. A student record is not touched.</p><div className="mt-2 flex gap-2"><Btn kind="danger" disabled={busy} data-testid="remove-go" onClick={() => { setBusy(true); social("social_lead_erase", { p_id: id }, true).then(onClose).catch((e) => { setError(messageOf(e)); setBusy(false); }); }}>Yes, delete</Btn><Btn kind="quiet" onClick={() => setAsk("")}>No</Btn></div></div> : null}
      {l.removeOn ? <p className="m-0 text-sm text-[#55595E]">These details are removed on {dayName(l.removeOn, true)} if there is no more contact.</p> : null}
    </>}</div></Drawer>
    {fixing && l ? <LeadForm lead={l} options={options} onClose={() => setFixing(false)} onSaved={(x) => { setL(x); setFixing(false); }} /> : null}</>;
}
