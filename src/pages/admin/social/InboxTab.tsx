import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { invoke, messageOf, social, type SocialRole } from "./api";
import { Btn, Empty, input, Loading, Note, Problem } from "./kit";
import { LeadForm, type Options } from "./LeadsTab";
import ReviewsBar, { Stars } from "./Reviews";
import { fileUrl, platform, waited, type PlatformId } from "./model";

/** SOCIAL: the Inbox. Comments, private messages and reviews in one list; a person writes and sends every reply. */
type Kind = "comment" | "message" | "review";
interface Thread { id: string; kind: Kind; platform: PlatformId; name: string; words: string; waitingSince: string | null; lastAt: string; stars: number | null; leadId: string | null; stopped: boolean; hidden: boolean;
  no?: string | null; visa?: boolean; replyUntil?: string | null; testing?: boolean; post?: { title: string | null; words: string | null; path: string | null; url: string | null } | null;
  messages?: { id: string; way: "in" | "out"; name: string; words: string; by: string | null; at: string; state: string; error: string | null; hidden: boolean; removed: boolean }[] }
const KINDS: [Kind, string, string][] = [["comment", "Comments", "ri-chat-1-line"], ["message", "Messages", "ri-mail-line"], ["review", "Reviews", "ri-star-line"]];
const SHOW = [["waiting", "Needs a reply"], ["answered", "Answered"], ["all", "All"]] as const;
const when = (at: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short" }).format(new Date(at));
const who = (t: Thread) => t.name || `Someone on ${platform(t.platform).label}`;
const VISA = "Thank you for asking. We cannot give visa advice. Please ask the Department of Home Affairs (homeaffairs.gov.au) or a registered migration agent.";
/** Ready replies. A visa question gets only the safe one. */
function ready(t: Thread): string[] {
  if (t.visa) return [VISA];
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (t.kind === "review") return (t.stars ?? 5) >= 4 ? ["Thank you for your kind words!", "Thank you for taking the time to write this."] : ["Thank you for telling us. We are sorry to hear this. Please call us so we can help.", "Thank you for your honest words. We want to do better. Please call us."];
  const asked = (t.messages ?? []).filter((m) => m.way === "in").map((m) => m.words).join(" ").toLowerCase(), out: string[] = [];
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (/price|cost|fee|how much|\$/.test(asked)) out.push("Thank you for asking. The fees are on our website, on the page of each course. Would you like us to call you?");
  if (/when|start|date|intake/.test(asked)) out.push("Thank you for asking. The next start dates are on our website, on the page of each course.");
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (/bad|angry|refund|complain|problem|worst|sorry|disappoint/.test(asked)) out.push(t.kind === "message" ? "We are sorry to hear this. A person from our team will look into it. What is the best phone number to call you?" : "We are sorry to hear this. Please send us a private message so we can help.");
  out.push(t.kind === "message" ? "Thank you for your message. What would you like to know?" : "Thank you! Please send us a private message and we will help.");
  return out.slice(0, 3);
}
const draftKey = (id: string) => `social_reply_${id}`;
const inbox = async <T,>(body: Record<string, unknown>): Promise<T> => { const r = await invoke<T>("social-inbox", body); announceDataChanged(); return r; };
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => { const q = window.matchMedia("(min-width: 1024px)"), f = () => setWide(q.matches); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, []);
  return wide;
}

export default function InboxTab({ role }: { role: SocialRole }) {
  const [params, setParams] = useSearchParams(), wide = useWide(), openId = params.get("open"), kind = (KINDS.find(([k]) => k === params.get("in")) ?? KINDS[0])[0], show = (SHOW.find(([s]) => s === params.get("show")) ?? SHOW[0])[0];
  const [data, setData] = useState<{ of: string; waiting: Record<Kind, number>; rows: Thread[] } | null>(null), [error, setError] = useState(""), want = `${kind} ${show}`, now = useRef(want); now.current = want;
  const load = useCallback(() => social<{ waiting: Record<Kind, number>; rows: Thread[] }>("social_inbox_list", { p_kind: kind, p_show: show }).then((d) => { if (now.current === `${kind} ${show}`) { setData({ ...d, of: `${kind} ${show}` }); setError(""); } }).catch((e) => setError(messageOf(e))), [kind, show]);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60000); return () => window.clearInterval(t); }, [load]); useDataChanged(load);
  const go = (patch: Record<string, string | null>) => setParams((q) => { const n = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => { if (v === null) n.delete(k); else n.set(k, v); }); return n; }, { replace: true });
  if (!data) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the Inbox" />;
  const rows = data.of === want ? data.rows : null;
  const empty = kind === "review" ? ["ri-star-line", "No reviews yet", "Google reviews show here when Google Business is connected."] : show === "waiting" ? ["ri-checkbox-circle-line", "Nobody is waiting", "New comments and messages show here by themselves."] : ["ri-chat-3-line", "Nothing here yet", ""];
  const talk = openId ? <Conversation key={openId} id={openId} onGone={() => go({ open: null })} /> : null;
  return <div className="space-y-4" data-testid="inbox">
    {error ? <Problem message={error} retry={() => void load()} /> : null}
    <div className="flex flex-wrap gap-2"><div className="flex w-full gap-1 rounded-xl bg-white p-1 sm:w-auto" role="group" aria-label="What to show">{KINDS.map(([k, label, icon]) => <button key={k} type="button" aria-pressed={k === kind} data-testid={`inbox-${k}`} onClick={() => go({ in: k, open: null })}
        className={`flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold sm:px-4 sm:text-base ${k === kind ? "bg-[#23282D] text-white" : ""}`}><i className={`${icon} hidden sm:inline`} aria-hidden="true" />{label}{data.waiting[k] ? <span className="rounded-full bg-[#F58220] px-2 text-sm text-[#23282D]">{data.waiting[k]}</span> : null}</button>)}</div>
      <select className="min-h-[44px] w-full rounded-xl border border-[#8A9097] bg-white px-3 text-base sm:w-auto" aria-label="Filter" value={show} onChange={(e) => go({ show: e.target.value, open: null })} data-testid="inbox-show">{SHOW.map(([s, label]) => <option key={s} value={s}>{label}</option>)}</select></div>
    {kind === "review" ? <ReviewsBar role={role} /> : null}
    {!rows ? <Loading label="Loading" /> : !rows.length && !talk ? <Empty icon={empty[0]} title={empty[1]} note={empty[2] || undefined} />
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      : <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]"><ul className="m-0 list-none space-y-2 p-0">{rows.map((t) => <li key={t.id}><button type="button" aria-current={t.id === openId ? "true" : undefined} data-testid={`thread-${t.id}`} onClick={() => go({ open: t.id })} className={`w-full rounded-2xl bg-white p-3 text-left hover:outline hover:outline-2 hover:outline-[#F58220] ${t.id === openId ? "outline outline-2 outline-[#F58220]" : ""}`}>
          <span className="flex items-center gap-2 font-semibold"><i className={`${platform(t.platform).icon} text-lg`} style={{ color: platform(t.platform).color }} aria-label={platform(t.platform).label} /><span className="min-w-0 flex-1 truncate">{who(t)}</span></span>
          {t.stars ? <span className="block text-sm"><Stars n={t.stars} /></span> : null}<span className="mt-0.5 line-clamp-2 break-words text-sm text-[#4A4F55]">{t.words}</span>{t.hidden ? <span className="mt-1 block text-sm font-semibold">Hidden</span> : t.waitingSince ? <span className="mt-1 block text-sm font-semibold text-[#9A3412]">Waiting {waited(t.waitingSince)}</span> : null}</button></li>)}
          {!rows.length ? <li className="rounded-2xl bg-white p-4 text-center text-[#4A4F55]">Nobody is waiting</li> : null}</ul>
        {wide ? talk ? <section className="rounded-[20px] bg-white p-5">{talk}</section> : <div className="rounded-[20px] bg-white p-10 text-center text-[#4A4F55]">Choose a conversation</div> : null}</div>}
    {!wide && talk ? <Drawer title="Conversation" width="narrow" testId="inbox-drawer" onClose={() => go({ open: null })}><div className="py-4">{talk}</div></Drawer> : null}
  </div>;
}

function Conversation({ id, onGone }: { id: string; onGone: () => void }) {
  const [t, setT] = useState<Thread | null>(null), [error, setError] = useState(""), [lost, setLost] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(""), [words, setWords] = useState(() => window.sessionStorage.getItem(draftKey(id)) ?? ""), [ask, setAsk] = useState(false), [options, setOptions] = useState<Options | null>(null), [picture, setPicture] = useState(""), [ideas, setIdeas] = useState<string[]>([]);
  // one key per written reply: a double tap or a retry sends it once
  const key = useRef(crypto.randomUUID()), working = useRef(false);
  const gone = useRef(false), load = useCallback(() => gone.current ? Promise.resolve() : social<Thread>("social_inbox_get", { p_id: id }).then((x) => { setT(x); setLost(""); }).catch((e) => setLost(messageOf(e))), [id]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const path = t?.post?.path; useEffect(() => { let live = true; if (path) void fileUrl(path).then((u) => { if (live) setPicture(u); }).catch(() => undefined); return () => { live = false; }; }, [path]);
  const write = (w: string) => { setWords(w); try { if (w) window.sessionStorage.setItem(draftKey(id), w); else window.sessionStorage.removeItem(draftKey(id)); } catch { /* it stays on the screen */ } };
  const run = async (what: string, f: () => Promise<void>) => { if (working.current) return; working.current = true; setBusy(what); setError(""); setNote(""); try { await f(); } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(""); } };
  const reply = () => run("reply", async () => {
    const r = await inbox<{ state: string; error?: string }>({ action: "reply", thread: id, key: key.current, words });
    key.current = crypto.randomUUID();
    if (r.state === "failed") { await load(); throw new Error(r.error ?? "It did not go out. Try again."); }
    write(""); await load(); if (r.state === "unknown") throw new Error(r.error ?? "We could not tell if this went out. Look at the page first."); setNote(r.state === "already" ? "See above how this reply went." : "Sent."); });
  if (!t) return lost ? <Problem message={lost} retry={() => void load()} /> : <Loading label="Opening" />;
  const said = (t.messages ?? []).filter((m) => m.way === "in").map((m) => m.words).join(" "), p = platform(t.platform);
  return <div className="space-y-4 text-base text-[#23282D]" data-testid="conversation">
    <header className="flex items-center gap-2"><i className={`${p.icon} text-2xl`} style={{ color: p.color }} aria-label={p.label} /><h2 className="m-0 min-w-0 flex-1 break-words font-heading text-lg font-bold">{who(t)}</h2>{t.stars ? <Stars n={t.stars} /> : null}</header>
    {t.post && (t.post.words || t.post.url) ? <div className="flex gap-3 rounded-xl bg-[#ECEEF0] p-3 text-sm">{picture ? <img src={picture} alt="" className="h-16 w-16 flex-none rounded-lg object-cover" /> : null}<div className="min-w-0"><b className="block">{t.post.title ?? "Our post"}</b><span className="line-clamp-2 break-words">{t.post.words}</span>{t.post.url ? <a href={t.post.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[32px] items-center font-semibold underline">See it on {p.label}</a> : null}</div></div> : null}
    <ul className="m-0 list-none space-y-2 p-0" data-testid="talk">{(t.messages ?? []).map((m) => <li key={m.id} className={`rounded-xl p-3 ${m.way === "in" ? "mr-6 bg-[#ECEEF0]" : "ml-6 bg-[#FFE4CC]"}`}>{m.way === "in" && t.kind === "comment" && m.name ? <b className="block text-sm">{m.name}</b> : null}
      <span className="whitespace-pre-wrap break-words">{m.removed ? "(Deleted)" : m.words}</span><span className="mt-1 block text-xs">{when(m.at)}{m.way === "out" ? ` · ${m.by ?? `Written on ${p.label}`} · ${{ sent: "Sent", queued: "Sending", sending: "Sending", failed: "Not sent", unknown: "Not sure" }[m.state] ?? ""}` : ""}{m.hidden ? " · Hidden" : ""}</span>{m.error ? <span className={`mt-1 block text-sm font-semibold ${m.state === "sent" ? "" : "text-red-800"}`}>{m.error}</span> : null}
      {t.kind === "comment" && m.way === "in" && !m.removed ? <button type="button" disabled={!!busy} data-testid={`hide-${m.id}`} className="mt-1 min-h-[36px] text-sm font-semibold underline disabled:opacity-50" onClick={() => void run(m.id, async () => { await inbox({ action: "hide", message: m.id, on: !m.hidden }); await load(); setNote(m.hidden ? "Everyone can see it again." : `Hidden on ${p.label}.`); })}>{busy === m.id ? "One moment…" : m.hidden ? "Show again" : "Hide"}</button> : null}
      {t.kind === "review" && m.way === "out" && !m.removed && (m.state === "sent" || m.state === "failed") ? <span className="mt-1 flex gap-4 text-sm font-semibold"><button type="button" disabled={!!busy || !!t.no} data-testid="review-edit" className="min-h-[36px] underline disabled:opacity-50" onClick={() => { write(m.words); setNote("Change the words below, then press Reply. It replaces our reply."); }}>Edit</button>
        {m.state === "sent" ? <button type="button" disabled={!!busy || !!t.no} data-testid="review-unreply" className="min-h-[36px] underline disabled:opacity-50" onClick={() => void run("unreply", async () => { await inbox({ action: "unreply", thread: id }); await load(); setNote("Our reply is deleted."); })}>{busy === "unreply" ? "One moment…" : "Delete our reply"}</button> : null}</span> : null}</li>)}</ul>
    {t.no ? <Note bad>{t.no}</Note> : <div className="space-y-2">
      {t.testing ? <Note bad>Testing mode is on. Nothing will be sent.</Note> : null}{t.replyUntil ? <p className="m-0 text-sm">Reply before {when(t.replyUntil)}.</p> : null}{t.kind !== "message" ? <p className="m-0 text-sm">Everyone can read this reply.</p> : null}
      <div className="flex flex-col gap-2" aria-label="Ready replies">{[...ideas, ...ready(t)].filter((r, i, a) => a.indexOf(r) === i).map((r, i) => <button key={r} type="button" data-testid={`ready-${i}`} disabled={!!busy} onClick={() => write(r)} className="min-h-[44px] rounded-xl border border-[#8A9097] bg-white px-3 py-2 text-left text-sm hover:bg-[#ECEEF0]">{r}</button>)}</div>
      {t.visa ? null : <Btn kind="quiet" icon="ri-magic-line" disabled={!!busy} data-testid="reply-ai" onClick={() => void run("ai", async () => { setIdeas((await invoke<{ replies: string[] }>("social-maker", { action: "replies", thread: id })).replies); })}>{busy === "ai" ? "Writing…" : "Suggest with AI"}</Btn>}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <label className="block text-sm font-semibold">Your reply<textarea className={input} rows={4} maxLength={t.kind === "message" ? 1000 : 2000} value={words} onChange={(e) => write(e.target.value)} data-testid="reply-words" /></label>
      <Btn className="w-full" icon="ri-send-plane-line" disabled={!!busy || !words.trim()} data-testid="reply-send" onClick={() => void reply()}>{busy === "reply" ? "Sending…" : "Reply"}</Btn></div>}
    {error || lost ? <Note bad>{error || lost}</Note> : null}{note ? <Note>{note}</Note> : null}
    <div className="flex flex-wrap gap-2 border-t border-[#DDE0E3] pt-4">
      {t.waitingSince ? <Btn kind="quiet" disabled={!!busy} data-testid="inbox-done" onClick={() => void run("done", async () => { setT(await social<Thread>("social_inbox_step", { p_id: id, p_step: "done" }, true)); })}>No reply needed</Btn> : null}
      {t.leadId ? <span className="inline-flex min-h-[44px] items-center gap-1 font-semibold"><i className="ri-check-line" aria-hidden="true" />In Leads</span> : <Btn kind="quiet" icon="ri-user-add-line" disabled={!!busy || t.stopped} title={t.stopped ? "This person asked us to stop." : undefined} data-testid="inbox-lead" onClick={() => void run("lead", async () => { setOptions(await social<Options>("social_lead_options")); })}>Add to Leads</Btn>}
      <Btn kind="danger" disabled={!!busy} data-testid="inbox-forget" onClick={() => setAsk(!ask)}>Delete</Btn></div>
    {ask ? <div className="rounded-xl bg-[#ECEEF0] p-3"><p className="m-0">{brandText("Delete the name and the words from Skyline? It stays on")} {p.label}.</p><div className="mt-2 flex gap-2"><Btn kind="danger" disabled={!!busy} data-testid="forget-yes" onClick={() => void run("forget", async () => { gone.current = true; try { await social("social_inbox_step", { p_id: id, p_step: "forget" }, true); } catch (e) { gone.current = false; throw e; } write(""); onGone(); })}>Yes, delete</Btn><Btn kind="quiet" onClick={() => setAsk(false)}>No</Btn></div></div> : null}
    {options ? <LeadForm options={options} start={{ name: t.name.replace(/^@/, ""), phone: said.match(/(?:\+?61|0)[2-478](?:[ -]?\d){8}/)?.[0] ?? "", email: said.match(/[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i)?.[0] ?? "", platform: t.platform }} onClose={() => setOptions(null)}
      onSaved={(l) => { setOptions(null); void run("lead", async () => { setT(await social<Thread>("social_inbox_step", { p_id: id, p_step: "lead", p_lead: l.id }, true)); setNote("Added to Leads."); }); }} /> : null}
  </div>;
}
