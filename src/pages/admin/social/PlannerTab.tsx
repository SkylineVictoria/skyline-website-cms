import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { TextInput } from "@/pages/admin/components/ui";
import { messageOf, social, type SocialRole } from "./api";
import { Btn, input, Loading, Note, Problem } from "./kit";
import { addDays, clock, dayName, fileUrl, melbourneDay, mondayOf, platform, STATUS, type Media, type Post } from "./model";

export function Thumb({ media, className = "h-28", whole = false }: { media: Media | null; className?: string; whole?: boolean }) {
  const [url, setUrl] = useState(""), path = media?.path;
  useEffect(() => { let live = true; setUrl(""); if (path) void fileUrl(path).then((u) => { if (live) setUrl(u); }).catch(() => undefined); return () => { live = false; }; }, [path]);
  if (!media) return null; const fit = `h-full w-full ${whole ? "object-contain" : "object-cover"}`;
  return <span className={`block w-full overflow-hidden rounded-xl bg-[#ECEEF0] ${className}`}>{url ? media.kind === "video" ? <video src={url} muted playsInline preload="metadata" controls={whole} className={fit} /> : <img src={url} alt="" loading="lazy" className={fit} /> : null}</span>;
}
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
const Tag = ({ post }: { post: Post }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[post.status].tone}`}>{STATUS[post.status].label}</span>;
const nameOf = (p: Post) => p.title || p.bigWords || p.body.slice(0, 60) || "No words yet";
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
const ACTION: Record<string, string> = { sent_for_approval: "Sent for approval", scheduled: "Approved and scheduled", back: "Sent back", move: "Moved", cancel: "Cancelled", retry: "Tried again", was_posted: "Checked: it is out", back_to_draft: "Edited, needs approval again", result: "Result" };

function Card({ post, open }: { post: Post; open: () => void }) {
  return <button type="button" onClick={open} data-testid={`plan-${post.id}`} className="w-full rounded-2xl bg-white p-2 text-left hover:outline hover:outline-2 hover:outline-[#F58220]"><Thumb media={post.media} /><span className="mt-2 block break-words text-sm font-semibold">{nameOf(post)}</span>
    <span className="mt-1 block text-xs text-[#55595E]">{post.kind === "short" ? "Short" : "Post"}{post.time ? ` · ${clock(post.time)}` : ""}</span><span className="mt-1 flex gap-1 text-lg">{post.platforms.map((p) => <i key={p} className={platform(p).icon} style={{ color: platform(p).color }} title={platform(p).label} aria-label={platform(p).label} />)}</span><span className="mt-1 block"><Tag post={post} /></span></button>;
}

export default function PlannerTab({ role }: { role: SocialRole }) {
  const [params, setParams] = useSearchParams(), today = melbourneDay(), week = mondayOf(/^\d{4}-\d\d-\d\d$/.test(params.get("week") ?? "") ? params.get("week")! : today), openId = params.get("open");
  const [posts, setPosts] = useState<Post[] | null>(null), [error, setError] = useState("");
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const load = useCallback(() => social<Post[]>("social_posts_list", { p_from: week, p_to: addDays(week, 6) }).then((r) => { setPosts(r); setError(""); }).catch((e) => setError(messageOf(e))), [week]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  // SOCIAL-AUTO-FILL (owner 2027-01-02: "social to write automatic ... schedule post"; a person approves): once a week, when an Approver
  // or Admin opens the planner, the next two weeks are filled from the library into the chosen posting times, as drafts to read and
  // approve. Nothing is posted by this; with no posting times chosen it does nothing.
  // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server; no configurable value.
  const [filled, setFilled] = useState("");
  useEffect(() => {
    if (role === "writer") return;
    const key = "social.autofill", last = Number(window.localStorage.getItem(key) ?? 0);
    if (Date.now() - last < 6 * 86_400_000) return;
    window.localStorage.setItem(key, String(Date.now()));
    // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server (fixed rules WEBSITE-REMAINING); no configurable value.
    social<{ made: number }>("social_fill", { p_weeks: 2 }, true).then((r) => { if (r.made > 0) { setFilled(`The planner was filled for the next two weeks from the library: ${r.made} draft${r.made === 1 ? "" : "s"} to read and approve.`); void load(); } }).catch(() => undefined);
  }, [role, load]);
  const go = (patch: Record<string, string | null>) => setParams((q) => { const n = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => { if (v === null) n.delete(k); else n.set(k, v); }); return n; }, { replace: true });
  if (!posts) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the week" />;
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)), loose = posts.filter((p) => !p.day);
  return <div className="space-y-4" data-testid="planner">{error ? <Problem message={error} retry={() => void load()} /> : null}
    {/* // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server (fixed rules WEBSITE-REMAINING); no configurable value. */}
    {filled ? <p role="status" className="rounded-xl bg-[#E5F4EA] p-3 text-sm font-medium text-[#1D5B33]" data-testid="planner-filled">{filled}</p> : null}
    {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
    <div className="flex flex-wrap items-center gap-2"><Btn kind="quiet" aria-label="Week before" icon="ri-arrow-left-s-line" data-testid="week-back" onClick={() => go({ week: addDays(week, -7) })} /><h2 className="m-0 min-w-[190px] text-center font-heading text-lg font-bold">{dayName(week)} to {dayName(days[6])}</h2><Btn kind="quiet" aria-label="Week after" icon="ri-arrow-right-s-line" data-testid="week-next" onClick={() => go({ week: addDays(week, 7) })} />{week !== mondayOf(today) ? <Btn kind="quiet" onClick={() => go({ week: null })}>This week</Btn> : null}</div>
    {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
    <div className="grid gap-3 md:grid-cols-7">{days.map((d) => { const here = posts.filter((p) => p.day === d); return <section key={d} aria-label={dayName(d, true)} className={`rounded-[20px] p-2 ${d === today ? "bg-[#FFE4CC]" : "bg-[#DDE0E3]"}`}><h3 className="m-0 px-1 pb-2 text-sm font-bold">{dayName(d)}</h3><div className="space-y-2">{here.map((p) => <Card key={p.id} post={p} open={() => go({ open: p.id })} />)}
      {d >= today ? <button type="button" data-testid={`add-${d}`} onClick={() => go({ tab: "create", day: d, post: null, open: null })} className="min-h-[44px] w-full rounded-xl border-2 border-dashed border-[#8A9097] text-sm font-semibold hover:bg-white">+ Add</button> : null}</div></section>; })}</div>
    {loose.length ? <section><h2 className="m-0 mb-2 font-heading text-lg font-bold">Drafts without a day</h2><div className="grid grid-cols-2 gap-3 md:grid-cols-5">{loose.map((p) => <Card key={p.id} post={p} open={() => go({ open: p.id })} />)}</div></section> : null}
    {openId ? <PostDrawer id={openId} role={role} onClose={() => go({ open: null })} onEdit={(p) => go({ tab: "create", make: p.kind, post: p.id, open: null })} /> : null}
  </div>;
}

function PostDrawer({ id, role, onClose, onEdit }: { id: string; role: SocialRole; onClose: () => void; onEdit: (p: Post) => void }) {
  const [p, setP] = useState<Post | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [day, setDay] = useState(""), [time, setTime] = useState(""), [note, setNote] = useState(""), [ask, setAsk] = useState<"" | "back" | "cancel">("");
  const show = (x: Post) => { setP(x); setDay(x.day ?? melbourneDay()); setTime(x.time ?? "10:00"); };
  const load = useCallback(() => social<Post>("social_post_get", { p_id: id }).then((x) => { show(x); setError(""); }).catch((e) => setError(messageOf(e))), [id]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const run = async (f: () => Promise<Post>, close = false) => { setBusy(true); setError(""); try { show(await f()); setAsk(""); setNote(""); if (close) onClose(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const step = (s: string, more: Record<string, unknown> = {}, close = false) => run(() => social<Post>("social_post_step", { p_id: id, p_step: s, ...more }, true), close);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const boss = role !== "writer", early = p && ["draft", "waiting", "scheduled"].includes(p.status), can = early && (boss || p.status !== "scheduled");
  return <Drawer title={p ? nameOf(p) : "Post"} width="narrow" testId="plan-drawer" onClose={onClose}><div className="space-y-4 py-4 text-base text-[#23282D]">
    {error ? <Note bad>{error}</Note> : null}{!p ? error ? null : <Loading label="Opening the post" /> : <>
      <div className="flex items-center gap-2"><Tag post={p} /><span className="text-sm text-[#55595E]">{p.day ? `${dayName(p.day, true)}, ${clock(p.time)}` : "No day yet"}{p.by ? ` · by ${p.by}` : ""}{p.campaign ? ` · ${p.campaign}` : ""}</span></div>
      {p.note ? <Note bad>{p.note}</Note> : null}<Thumb media={p.media} className="h-72" whole /><p className="m-0 whitespace-pre-wrap break-words">{p.body}</p>
      {p.problems?.length && early ? <div className="rounded-xl bg-amber-50 p-3 text-amber-950"><b>Still to do</b><ul className="m-0 mt-1 pl-5">{p.problems.map((x) => <li key={x}>{x}</li>)}</ul></div> : null}
      <ul className="m-0 list-none space-y-2 p-0">{p.targets.map((t) => <li key={t.platform} className="rounded-xl bg-[#ECEEF0] p-3"><span className="flex items-center gap-2 font-semibold"><i className={`${platform(t.platform).icon} text-xl`} style={{ color: platform(t.platform).color }} aria-hidden="true" />{platform(t.platform).label}
        {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
        <span className="ml-auto text-sm">{{ posted: "Posted", failed: "Failed", unknown: "Not sure", posting: "Going out", preparing: "Getting ready", pending: p.status === "scheduled" || p.status === "posting" ? "Waiting for its time" : "", cancelled: "Cancelled" }[t.state]}</span></span>
        {t.error ? <p className={`m-0 mt-1 text-sm ${t.state === "posted" ? "" : "text-red-800"}`}>{t.error}</p> : null}{t.url ? <a className="mt-1 inline-block text-sm font-semibold underline" href={t.url} target="_blank" rel="noopener noreferrer">See it</a> : null}{t.clicks ? <span className="ml-3 text-sm">{t.clicks} taps on the link</span> : null}
        {boss && (t.state === "failed" || t.state === "unknown") ? <div className="mt-2 flex flex-wrap gap-2">{t.state === "unknown" ? <Btn kind="quiet" disabled={busy} onClick={() => void step("was_posted", { p_platform: t.platform })}>It is there</Btn> : null}<Btn kind="quiet" disabled={busy} data-testid={`retry-${t.platform}`} onClick={() => void step("retry", { p_platform: t.platform })}>{t.state === "unknown" ? "Not there, try again" : "Try again"}</Btn></div> : null}</li>)}</ul>
      {can ? <><div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold">Day<TextInput type="date" min={melbourneDay()} value={day} onChange={(e) => setDay(e.target.value)} data-testid="plan-day" /></label><label className="text-sm font-semibold">Time (Melbourne)<TextInput type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="plan-time" /></label></div>
        <div className="flex flex-wrap gap-2">
          {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
          {boss && p.status !== "scheduled" ? <Btn data-testid="plan-approve" disabled={busy || !!p.problems?.length} onClick={() => void run(() => social<Post>("social_post_schedule", { p_id: p.id, p_version: p.version, p_day: day || null, p_time: time || null }, true))}>Approve</Btn> : null}
          {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
          {!boss && p.status === "draft" ? <Btn data-testid="plan-send" disabled={busy || !!p.problems?.length} onClick={() => void run(() => social<Post>("social_post_send", { p_id: p.id, p_version: p.version, p_day: day || null, p_time: time || null }, true))}>Send for approval</Btn> : null}
          <Btn kind="quiet" data-testid="plan-move" disabled={busy || (day === p.day && time === p.time)} onClick={() => void step("move", { p_day: day || null, p_time: time || null })}>Save new time</Btn>
          <Btn kind="quiet" data-testid="plan-edit" disabled={busy} onClick={() => onEdit(p)}>Edit</Btn>
          {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
          {boss && p.status !== "draft" ? <Btn kind="quiet" data-testid="plan-back" onClick={() => setAsk("back")}>Send back</Btn> : null}<Btn kind="danger" data-testid="plan-cancel" onClick={() => setAsk("cancel")}>Cancel post</Btn></div></> : null}
      {ask === "back" ? <div className="rounded-xl bg-[#ECEEF0] p-3"><label className="block text-sm font-semibold">Note for the writer<textarea className={input} rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="back-note" /></label><Btn className="mt-2" data-testid="back-go" disabled={busy || !note.trim()} onClick={() => void step("back", { p_note: note })}>Send back</Btn></div> : null}
      {ask === "cancel" ? <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#ECEEF0] p-3"><span className="flex-1">Cancel this post? It leaves the Planner.</span><Btn kind="danger" data-testid="cancel-go" disabled={busy} onClick={() => void step("cancel", {}, true)}>Yes, cancel it</Btn><Btn kind="quiet" onClick={() => setAsk("")}>No</Btn></div> : null}
      {p.history?.length ? <details><summary className="cursor-pointer font-semibold">History</summary><ul className="m-0 mt-2 list-none space-y-1 p-0 text-sm">{p.history.map((h, i) => <li key={i}>{new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short" }).format(new Date(h.at))} · {ACTION[h.action] ?? h.action}{h.by ? ` · ${h.by}` : ""}{typeof h.detail.platform === "string" ? ` · ${platform(h.detail.platform)?.label ?? ""}` : ""}</li>)}</ul></details> : null}
    </>}</div></Drawer>;
}
