import { useCallback, useEffect, useRef, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { useSearchParams } from "react-router-dom";
import { messageOf, social, type SocialRole } from "./api";
import { Btn, Empty, input, Loading, Note, Panel, Problem } from "./kit";
import type { Kept, Library, Topic } from "./libraryModel";
import LibraryAi from "./LibraryAi";
import { usePlaces } from "./libraryModel";
import { BringIn, KeptForm } from "./LibraryForms";
import { clock } from "./model";
import { Thumb } from "./PlannerTab";

/** SOCIAL: after its own changes the tab loads again itself, since the shared signal rests after many quick saves. The Library: Topics with their posts, and the weekly times from which "Fill the planner" makes drafts. */
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], HOURS = Array.from({ length: 15 }, (_, i) => `${String(i + 7).padStart(2, "0")}:00`);
const PAINT = ["bg-[#F58220] text-[#23282D]", "bg-[#0F766E] text-white", "bg-[#23282D] text-white", "bg-[#1D4ED8] text-white", "bg-[#7E22CE] text-white", "bg-[#B91C1C] text-white", "bg-[#4D7C0F] text-white"];
const often = (k: Kept) => k.reuse === "once" ? "Once" : k.stop === "date" ? `Again, until ${k.stopOn?.split("-").reverse().join("/")}` : k.stop === "times" ? `Again, ${k.stopTimes} times` : "Again";

export default function LibraryTab({ role }: { role: SocialRole }) {
  const [query, setQuery] = useState(""), [ai, setAi] = useState(false), places = usePlaces(), [params, setParams] = useSearchParams(), lead = role !== "writer", [lib, setLib] = useState<Library | null>(null), [courses, setCourses] = useState<{ id: string; name: string }[]>([]), [error, setError] = useState(""), [part, setPart] = useState<"posts" | "times">(params.get("part") === "times" ? "times" : "posts"), [bring, setBring] = useState(false), [add, setAdd] = useState(false);
  const load = useCallback(() => social<Library>("social_library_get").then((r) => { setLib(r); setError(""); }).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); void social<{ courseId?: string; title: string }[]>("social_our_pages").then((p) => setCourses(p.flatMap((x) => (x.courseId ? [{ id: x.courseId, name: x.title }] : [])))).catch(() => undefined); }, [load]); useDataChanged(load);
  const go = (patch: Record<string, string | null>) => setParams((q) => { const n = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => { if (v === null) n.delete(k); else n.set(k, v); }); return n; }, { replace: true });
  if (!lib) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Opening the Library" />;
  const topic = lib.topics.find((t) => t.id === params.get("topic")) ?? lib.topics[0], posts = lib.posts.filter((p) => p.topicId === topic.id), visible = posts.filter(p => `${p.post.title} ${p.post.body} ${p.post.bigWords}`.toLowerCase().includes(query.toLowerCase().trim())), open = lib.posts.find((p) => p.id === params.get("open")) ?? null;
  return <div className="space-y-4" data-testid="library">{error ? <Problem message={error} retry={() => void load()} /> : null}
    <div className="flex flex-wrap items-center gap-2"><div role="group" aria-label="Part" className="inline-flex gap-1 rounded-2xl bg-white p-1">{([["posts", "Posts"], ["times", "Posting times"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={part === k} data-testid={`library-${k}`} onClick={() => setPart(k)} className={`min-h-[44px] rounded-xl px-4 font-semibold ${part === k ? "bg-[#23282D] text-white" : ""}`}>{l}</button>)}</div>
      {part === "posts" ? <><Btn icon="ri-add-line" data-testid="library-add" onClick={() => setAdd(true)}>Add a post</Btn><Btn kind="quiet" icon="ri-upload-2-line" data-testid="library-bring" onClick={() => setBring(true)}>Bring in many</Btn><Btn kind="quiet" icon="ri-magic-line" data-testid="library-write" onClick={() => setAi(true)}>Let AI write them</Btn></> : null}</div>
    {part === "times" ? <Times lib={lib} lead={lead} load={load} onSeen={() => go({ tab: "planner", open: null, topic: null })} /> : <>
      <Topics topics={lib.topics} at={topic.id} lead={lead} load={load} onPick={(id) => go({ topic: id })} />
      <label className="block text-sm font-semibold">Search library<input className={input} value={query} onChange={e => setQuery(e.target.value)} placeholder="Title or caption" /></label>
      {visible.length ? <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5" data-testid="kept-posts">{visible.map((k) => <button key={k.id} type="button" data-testid={`kept-${k.id}`} onClick={() => go({ open: k.id })} className="min-w-0 rounded-[20px] bg-white p-3 text-left hover:outline hover:outline-2 hover:outline-[#F58220]"><Thumb media={k.media} className="aspect-[4/5]" /><b className="mt-2 block break-words">{k.post.title || k.post.body.slice(0, 60)}</b><span className="block text-sm">{often(k)}{k.used ? ` · used ${k.used} ${k.used === 1 ? "time" : "times"}` : ""}</span>{k.why ? <span className="mt-1 inline-block rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">{k.why}</span> : null}</button>)}</div>
        : <Empty icon="ri-archive-line" title={`No posts in ${topic.name}`} note="Add one, or bring in many at once." />}</>}
    {ai ? <LibraryAi topics={lib.topics} topicId={topic.id} seen={posts.map((p) => p.post.bigWords).filter(Boolean)} places={places} onClose={() => { setAi(false); void load(); }} /> : null}
    {add ? <KeptForm start={null} topics={lib.topics} topicId={topic.id} courses={courses} onClose={() => { setAdd(false); void load(); }} /> : null}{open && !add ? <KeptForm key={open.id} start={open} topics={lib.topics} topicId={open.topicId} courses={courses} onClose={() => { go({ open: null }); void load(); }} /> : null}{bring ? <BringIn topics={lib.topics} topicId={topic.id} onClose={() => { setBring(false); void load(); }} /> : null}</div>;
}

function Topics({ topics, at, lead, load, onPick }: { topics: Topic[]; at: string; lead: boolean; load: () => Promise<void>; onPick: (id: string) => void }) {
  const [edit, setEdit] = useState<{ id: string | null; name: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), now = topics.find((t) => t.id === at)!;
  const save = async (id: string | null, name: string, paused: boolean) => { setBusy(true); setError(""); try { const n = await social<string>("social_topic_save", { p_id: id, p_name: name, p_paused: paused }, true); await load(); setEdit(null); if (!id) onPick(n); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  return <div className="space-y-3"><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{topics.map((t) => <button key={t.id} type="button" aria-pressed={t.id === at} data-testid={`topic-${t.name}`} onClick={() => { onPick(t.id); setEdit(null); }} className={`min-h-[72px] min-w-0 rounded-2xl border-2 p-3 text-left ${t.id === at ? "border-[#F58220] bg-[#FFF4EA]" : "border-transparent bg-white"}`}><b className="block break-words">{t.name}</b><span className="text-sm">{t.paused ? "Paused" : `${t.posts} ${t.posts === 1 ? "post" : "posts"}`}</span></button>)}</div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {lead ? <div className="flex flex-wrap items-end gap-2">{edit ? <><label className="min-w-0 flex-1 basis-56 text-sm font-semibold">Name of the topic<input className={input} maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} data-testid="topic-name" /></label><Btn disabled={busy || !edit.name.trim()} data-testid="topic-save" onClick={() => void save(edit.id, edit.name, edit.id ? now.paused : false)}>Save</Btn><Btn kind="quiet" onClick={() => setEdit(null)}>Close</Btn></>
      : <><Btn kind="quiet" data-testid="topic-add" onClick={() => setEdit({ id: null, name: "" })}>Add a topic</Btn><Btn kind="quiet" data-testid="topic-rename" onClick={() => setEdit({ id: now.id, name: now.name })}>Rename {now.name}</Btn><Btn kind="quiet" disabled={busy} data-testid="topic-pause" onClick={() => void save(now.id, now.name, !now.paused)}>{now.paused ? "Use it again" : "Pause it"}</Btn></>}</div> : null}{error ? <Note bad>{error}</Note> : null}</div>;
}

function Times({ lib, lead, load, onSeen }: { lib: Library; lead: boolean; load: () => Promise<void>; onSeen: () => void }) {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const [topic, setTopic] = useState(lib.topics[0].id), [weeks, setWeeks] = useState(2), [busy, setBusy] = useState(""), [error, setError] = useState(""), [made, setMade] = useState<{ made: number; empty: Record<string, number> } | null>(null), working = useRef(false);
  const paint = (id: string) => PAINT[Math.max(0, lib.topics.findIndex((t) => t.id === id)) % PAINT.length], at = (d: number, h: string) => lib.slots.find((s) => s.weekday === d && s.at === h), nameOf = (id?: string) => lib.topics.find((t) => t.id === id)?.name ?? "";
  const run = async (what: string, f: () => Promise<void>) => { if (working.current) return; working.current = true; setBusy(what); setError(""); try { await f(); await load(); } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(""); } };
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return <Panel title="Posting times" note={lead ? "Pick a topic, then tap the times. Melbourne time." : "Melbourne time. An Admin or an Approver chooses them."} testId="posting-times">
    <div className="mb-3 flex flex-wrap gap-2">{lib.topics.map((t) => <button key={t.id} type="button" disabled={!lead} aria-pressed={topic === t.id} data-testid={`paint-${t.name}`} onClick={() => setTopic(t.id)} className={`min-h-[44px] rounded-xl px-3 text-sm font-semibold ${paint(t.id)} ${topic === t.id && lead ? "outline outline-4 outline-offset-2 outline-[#8A9097]" : ""}`}>{t.name}{t.paused ? " (paused)" : ""}</button>)}</div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <div className="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] gap-1 text-center text-xs"><span />{DAYS.map((d) => <b key={d}>{d}</b>)}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {HOURS.map((h) => <div key={h} className="contents"><span className="self-center text-right">{clock(h).replace(":00", "")}</span>{DAYS.map((d, i) => { const s = at(i + 1, h); return <button key={d} type="button" disabled={!lead || !!busy} aria-pressed={!!s} aria-label={`${d} ${clock(h)}${s ? `, ${nameOf(s.topicId)}` : ""}`} title={s ? nameOf(s.topicId) : undefined} data-testid={`slot-${i + 1}-${h.slice(0, 2)}`} onClick={() => void run("slot", () => social("social_slot_set", { p_weekday: i + 1, p_at: h, p_topic: s?.topicId === topic ? null : topic }, true))} className={`h-11 min-w-0 rounded-lg font-bold ${s ? paint(s.topicId) : "bg-[#ECEEF0]"} ${lead ? "hover:outline hover:outline-2 hover:outline-[#F58220]" : ""}`}>{s ? nameOf(s.topicId).slice(0, 2) : ""}</button>; })}</div>)}</div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {lead ? <div className="mt-5 flex flex-wrap items-center gap-2"><div role="group" aria-label="For how long" className="inline-flex gap-1 rounded-2xl bg-[#ECEEF0] p-1">{[1, 2, 4].map((w) => <button key={w} type="button" aria-pressed={weeks === w} onClick={() => setWeeks(w)} className={`min-h-[44px] rounded-xl px-3 font-semibold ${weeks === w ? "bg-[#23282D] text-white" : ""}`}>{w} {w === 1 ? "week" : "weeks"}</button>)}</div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <Btn icon="ri-calendar-check-line" data-testid="library-fill" disabled={!!busy || !lib.slots.length} onClick={() => void run("fill", async () => setMade(await social("social_fill", { p_weeks: weeks }, true)))}>{busy === "fill" ? "Filling…" : "Fill the planner"}</Btn>{lib.slots.length ? null : <span className="text-sm text-[#55595E]">Tap a time first.</span>}</div> : null}
    {error ? <div className="mt-3"><Note bad>{error}</Note></div> : null}
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {made ? <div className="mt-3 space-y-2" data-testid="fill-result"><Note>{made.made ? `${made.made} ${made.made === 1 ? "draft is" : "drafts are"} in the Planner. Each one waits for approval.` : "No new drafts."}</Note>{Object.entries(made.empty).map(([t, n]) => <Note key={t} bad>{t}: {n} {n === 1 ? "time has" : "times have"} no post ready. Add more posts.</Note>)}{made.made ? <Btn kind="quiet" onClick={onSeen}>Open the Planner</Btn> : null}</div> : null}</Panel>;
}
