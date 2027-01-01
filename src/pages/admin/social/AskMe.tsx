import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { saveFile } from "@/lib/certificateIssue";
import { useInstitution } from "@/lib/digitalId";
import { posterFile, SHAPES, type Poster, type Shape } from "@/lib/socialPoster";
import { videoFile, type Film } from "@/lib/socialVideo";
import { FilmView } from "./Film";
import { invoke, messageOf, social, type Brand, type Look } from "./api";
import { CHANGES, filmGap, firstDraft, hasGap, nextLook, push, START, startWords, step, TOPICS, type Course, type Draft, type Past, type TopicId } from "./askMeFlow";
import { Btn, input, Loading, Note, Panel, Problem } from "./kit";
import { LOOKS } from "./looks";
import { platform, type Account } from "./model";
import { PosterView } from "./Preview";

/** Create › Ask me: say it in your own words, or answer three questions. The poster is drawn while you answer; the AI only writes the words. */
interface Kept { idea: string; topic: TopicId | null; at: number; answers: string[]; courseId: string | null; look: Look | null; shape: Shape; past: Past; show: "poster" | "video" }
const KEY = "social-ask-draft", NONE: Kept = { idea: "", topic: null, at: 0, answers: [], courseId: null, look: null, shape: "4:5", past: START, show: "poster" };
const kept = (): Kept => { try { return { ...NONE, ...JSON.parse(window.localStorage.getItem(KEY) ?? "{}") }; } catch { return NONE; } };
const chip = "min-h-[44px] rounded-xl border border-[#8A9097] bg-white px-3 py-2 text-left font-semibold hover:bg-[#ECEEF0] disabled:opacity-50";
export default function AskMe() {
  const inst = useInstitution(), [, setParams] = useSearchParams(), [k, setK] = useState(kept), [facts, setFacts] = useState<{ courses: Course[]; look: Look } | null>(null), [error, setError] = useState(""), [lost, setLost] = useState("");
  const [busy, setBusy] = useState(""), [typed, setTyped] = useState(""), [wish, setWish] = useState(""), [full, setFull] = useState(false), working = useRef(false), run = useRef(0);
  const set = (p: Partial<Kept>) => setK((o) => { const n = { ...o, ...p }; try { window.localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* it stays on the screen */ } return n; });
  const load = useCallback(() => Promise.all([social<{ courses: Course[] }>("social_ask_options"), social<Brand>("social_brand_get")]).then(([o, b]) => { setFacts({ courses: o.courses, look: b.look }); setLost(""); }).catch((e) => setLost(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]);
  const topic = TOPICS.find((t) => t.id === k.topic), done = k.at > 2, draft = k.past.list[k.past.at] ?? (k.topic ? firstDraft(k.topic, k.answers) : null), look = k.look ?? facts?.look ?? "orange";
  const poster = useMemo<Poster | null>(() => (draft ? { words: draft.big, detail: draft.detail, next: draft.next, look, shape: k.shape } : null), [draft, look, k.shape]);
  const film = useMemo<Film | null>(() => (draft?.scenes.length ? { look, scenes: draft.scenes.map((text) => ({ text })) } : null), [draft, look]), [percent, setPercent] = useState(0), asVideo = k.show === "video";
  if (!facts) return lost ? <Problem message={lost} retry={() => void load()} /> : <Loading label="Opening Ask me" />;
  const ai = async (what: string, body: Record<string, unknown>, courseId = k.courseId) => {
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (working.current) return false; working.current = true; const mine = ++run.current; setBusy(what); setError("");
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    try { const r = await invoke<{ draft: Draft }>("social-maker", { ...body, courseId }); if (mine === run.current) setK((o) => { const n = { ...o, past: push(o.past, r.draft) }; try { window.localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* on the screen */ } return n; }); return true; }
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    catch (e) { if (mine === run.current) setError(messageOf(e)); return false; } finally { working.current = false; setBusy(""); } };
  const words = (answers: string[]) => ({ kind: topic?.label ?? "", main: answers[0] ?? "", detail: answers[1] ?? "", next: answers[2] ?? "" });
  const pickTopic = (id: TopicId) => { run.current++; setTyped(""); setError(""); set({ topic: id, at: 0, answers: [], courseId: null, past: START, idea: "" }); };
  const answer = (a: string, courseId = k.courseId) => { const v = a.trim(); if (!v || !topic) return; const answers = [...k.answers.slice(0, k.at), v], at = k.at + 1; setTyped(""); const first = firstDraft(topic.id, answers)!;
    set({ answers, at, courseId, ...(at > 2 ? { past: push(START, first) } : {}) }); if (at > 2) void ai("make", { action: "make", words: words(answers) }, courseId); };
  const free = () => { if (!k.idea.trim()) return; run.current++; set({ topic: null, at: 3, answers: [], courseId: null, past: START }); void ai("make", { action: "make", words: { idea: k.idea } }, null); };
  const change = (how: string, said = "") => void ai(how, { action: "change", how, words: { draft, change: said, ...(topic ? words(k.answers) : { idea: k.idea }) } }).then((ok) => { if (ok && said) setWish(""); });
  const hand = (f: keyof Draft, v: string) => { if (draft) set({ past: push(k.past, { ...draft, [f]: v, ...(f === "big" ? { alt: `A picture with the words: ${v}` } : {}) }, f) }); };
  const savePoster = async () => { if (!poster || !inst) return; setBusy("poster"); setError(""); try { const f = await posterFile(poster, inst); saveFile(f, f.name); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); } };
  const line = (i: number, v: string) => { if (draft) set({ past: push(k.past, { ...draft, scenes: draft.scenes.map((s, n) => (n === i ? v : s)) }, `line ${i}`) }); };
  const saveVideo = async () => { if (!film || !inst) return; setBusy("video"); setPercent(0); setError(""); try { const f = await videoFile(film, inst, setPercent); saveFile(f, f.name); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); } };
  const carry = async (sure = false) => { if (!draft) return;
    try { const old = JSON.parse(window.localStorage.getItem(asVideo ? "social-short-draft" : "social-post-draft") ?? "null") as { id?: string; body?: string; bigWords?: string; film?: { text: string }[] | null } | null; if (!sure && old && !old.id && (old.body?.trim() || old.bigWords?.trim() || old.film?.some((l) => l.text.trim()))) { setFull(true); return; } } catch { /* nothing kept */ }
    setBusy("carry"); let platforms: string[] = []; try { platforms = (await social<Account[]>("social_accounts_list")).filter((a) => a.inUse && a.state === "connected" && (asVideo ? platform(a.platform).short : !["x", "tiktok", "youtube"].includes(a.platform))).map((a) => a.platform); } catch { /* chosen on the next screen */ }
    try { window.localStorage.setItem(asVideo ? "social-short-draft" : "social-post-draft", JSON.stringify(asVideo ? { body: draft.body, alt: `A short video with the words: ${draft.scenes.join(". ")}`.slice(0, 200), look, film: draft.scenes.map((text) => ({ text })), courseId: k.courseId, platforms } : { title: draft.big, body: draft.body, bigWords: draft.big, detail: draft.detail, next: draft.next, alt: draft.alt, look, shape: k.shape === "9:16" ? "4:5" : k.shape, courseId: k.courseId, platforms })); setParams((q) => { const n = new URLSearchParams(q); n.set("make", asVideo ? "short" : "post"); n.delete("post"); return n; }, { replace: true }); }
    catch { setError(brandText("Your browser does not let Skyline keep the words. Copy them into Post by hand.")); setBusy(""); } };
  const gap = draft ? asVideo ? filmGap(draft) || draft.scenes.some((s) => !s.trim()) : hasGap(draft) : false, q = topic && !done ? topic.asks[k.at] : null, course = facts.courses.find((c) => c.id === k.courseId);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]" data-testid="ask-me">
    <div className="space-y-4">
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <Panel><label className="block font-heading text-lg font-bold">What do you want to post?<textarea rows={2} maxLength={1000} className={`${input} font-sans font-normal`} value={k.idea} onChange={(e) => set({ idea: e.target.value })} placeholder="Tell people our workshop has new tools" data-testid="ask-idea" /></label>
        <Btn className="mt-3" icon="ri-magic-line" disabled={!!busy || !k.idea.trim()} data-testid="ask-write" onClick={free}>{busy === "make" ? "Writing…" : "Write it"}</Btn>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">{TOPICS.map((t) => <button key={t.id} type="button" aria-pressed={k.topic === t.id} data-testid={`topic-${t.id}`} disabled={!!busy} onClick={() => pickTopic(t.id)} className={`flex min-h-[56px] items-center gap-2 rounded-2xl border-2 px-3 text-left font-semibold ${k.topic === t.id ? "border-[#F58220] bg-[#FFF4EA]" : "border-transparent bg-[#ECEEF0]"}`}><i className={`${t.icon} text-2xl`} aria-hidden="true" />{t.label}</button>)}</div></Panel>
      {q ? <Panel testId="ask-question"><p className="m-0 text-sm text-[#55595E]">Question {k.at + 1} of 3</p><h2 className="m-0 mt-1 font-heading text-lg font-bold">{q.ask}</h2>{q.note ? <p className="m-0 mt-1 text-sm">{q.note}</p> : null}
        <div className="mt-3 flex flex-col gap-2">{q.pick === "course" ? facts.courses.map((c) => <button key={c.id} type="button" className={chip} data-testid="ask-ready" onClick={() => answer(c.name, c.id)}>{c.name}</button>) : q.pick === "start" ? (course?.starts ?? []).map((d) => <button key={d} type="button" className={chip} data-testid="ask-ready" onClick={() => answer(startWords(d))}>{startWords(d)}</button>)
          : q.ready.map((r) => <button key={r} type="button" className={chip} data-testid="ask-ready" onClick={() => (/\[/.test(r) ? setTyped(r) : answer(r))}>{r}</button>)}</div>
        {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
        {q.pick === "course" && !facts.courses.length ? <Note bad>No course can be promoted now. A course must be published, on our scope, open, and have its CRICOS code.</Note> : q.pick === "start" && !course?.starts.length ? <Note bad>This course has no coming start date. Add one in Intakes first.</Note> : null}
        {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
        {q.pick ? null : <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); answer(typed); }}><input className={`${input} mt-0 min-w-0 flex-1 basis-56`} maxLength={600} value={typed} aria-label="Your own words" placeholder="Or write your own" onChange={(e) => setTyped(e.target.value)} data-testid="ask-own" /><Btn type="submit" disabled={!typed.trim()} data-testid="ask-next">Next</Btn></form>}
        {k.at ? <button type="button" className="mt-2 min-h-[44px] font-semibold underline" data-testid="ask-back" onClick={() => { setTyped(""); set({ at: k.at - 1, answers: k.answers.slice(0, k.at - 1) }); }}>Back</button> : null}</Panel> : null}
      {error ? <Note bad>{error}</Note> : null}
      {done && draft ? <>
        <Panel title="Tell me what to change" actions={<div className="flex gap-2"><Btn kind="quiet" icon="ri-arrow-go-back-line" aria-label="Undo" title="Undo" data-testid="ask-undo" disabled={!!busy || k.past.at < 1} onClick={() => set({ past: step(k.past, -1) })} /><Btn kind="quiet" icon="ri-arrow-go-forward-line" aria-label="Redo" title="Redo" data-testid="ask-redo" disabled={!!busy || k.past.at >= k.past.list.length - 1} onClick={() => set({ past: step(k.past, 1) })} /></div>}>
          {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (wish.trim()) change("text", wish); }}><input className={`${input} mt-0 min-w-0 flex-1 basis-56`} maxLength={400} value={wish} aria-label="What to change" placeholder="Say that beginners are welcome" onChange={(e) => setWish(e.target.value)} data-testid="ask-wish" /><Btn type="submit" disabled={!!busy || !wish.trim()} data-testid="ask-change">{busy === "text" ? "Changing…" : "Change it"}</Btn></form>
          <div className="mt-3 flex flex-wrap gap-2">{CHANGES.map(([id, label]) => <Btn key={id} kind="quiet" disabled={!!busy} data-testid={`ask-${id}`} onClick={() => change(id)}>{busy === id ? "Changing…" : label}</Btn>)}<Btn kind="quiet" data-testid="ask-look" onClick={() => set({ look: nextLook(look) })}>New look</Btn></div></Panel>
        <Panel title="The words"><div className="space-y-3">
          {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
          {asVideo ? draft.scenes.map((s, i) => <label key={i} className="block text-sm font-semibold">Video line {i + 1}<input className={input} maxLength={60} disabled={!!busy} value={s} onChange={(e) => line(i, e.target.value)} data-testid={`ask-line-${i}`} /></label>) : ([["big", "Big words", 70], ["detail", "Smaller words", 110], ["next", "What to do next", 32]] as const).map(([f, label, n]) => <label key={f} className="block text-sm font-semibold">{label}<input className={input} maxLength={n} disabled={!!busy} value={draft[f]} onChange={(e) => hand(f, e.target.value)} data-testid={`ask-${f}`} /></label>)}
          {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
          <label className="block text-sm font-semibold">Message<textarea rows={6} className={input} maxLength={3000} disabled={!!busy} value={draft.body} onChange={(e) => hand("body", e.target.value)} data-testid="ask-body" /></label></div></Panel></> : null}
    </div>
    <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start" aria-label="Poster and video">
      <div className="overflow-hidden rounded-[20px] bg-white p-3"><div role="group" aria-label="Poster or video" className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-[#ECEEF0] p-1">{(["poster", "video"] as const).map((v) => <button key={v} type="button" aria-pressed={k.show === v} data-testid={`ask-show-${v}`} onClick={() => { setFull(false); set({ show: v }); }} className={`min-h-[44px] rounded-xl font-semibold ${k.show === v ? "bg-[#23282D] text-white" : ""}`}>{v === "poster" ? "Poster" : "Video"}</button>)}</div>
        {asVideo && film ? <FilmView film={film} inst={inst} still={busy === "video"} /> : poster && !asVideo ? <PosterView poster={poster} inst={inst} className="rounded-xl" /> : <div className="flex aspect-[4/5] items-center justify-center rounded-xl bg-[#ECEEF0] p-6 text-center text-[#55595E]">Your {k.show} shows here while you answer.</div>}
        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Look">{(Object.keys(LOOKS) as Look[]).map((l) => <button key={l} type="button" aria-pressed={look === l} aria-label={LOOKS[l].label} data-testid={`ask-look-${l}`} onClick={() => set({ look: l })} style={{ background: LOOKS[l].bg }} className={`h-11 w-11 rounded-full border border-[#8A9097] ${look === l ? "outline outline-4 outline-offset-2 outline-[#23282D]" : ""}`} />)}</div>
        {asVideo ? null : <div className="mt-3 grid grid-cols-4 gap-1" role="group" aria-label="Size">{(Object.keys(SHAPES) as Shape[]).map((s) => <button key={s} type="button" aria-pressed={k.shape === s} data-testid={`ask-shape-${s.replace(":", "x")}`} onClick={() => set({ shape: s })} className={`min-h-[44px] rounded-xl text-sm font-semibold ${k.shape === s ? "bg-[#23282D] text-white" : "bg-[#ECEEF0]"}`}>{SHAPES[s].label}</button>)}</div>}</div>
      {done && draft ? <>{gap ? <p className="m-0 text-sm font-semibold">Fill in every {asVideo ? "line and every " : ""}[gap] before you save the {k.show}.</p> : null}
        <Btn className="w-full" icon="ri-send-plane-line" disabled={!!busy} data-testid="ask-carry" onClick={() => void carry()}>Choose where it goes</Btn>
        {full ? <div className="rounded-xl bg-white p-3" role="alert"><p className="m-0">There is an unfinished one in {asVideo ? "Short" : "Post"}. Replace it?</p><div className="mt-2 flex gap-2"><Btn data-testid="ask-replace" onClick={() => void carry(true)}>Replace it</Btn><Btn kind="quiet" onClick={() => setFull(false)}>No</Btn></div></div> : null}
        {asVideo ? <Btn kind="quiet" className="w-full" icon="ri-download-line" disabled={!!busy || gap || !inst} data-testid="ask-video" onClick={() => void saveVideo()}>{busy === "video" ? `Making the video, ${percent}%` : "Save video"}</Btn>
          : <Btn kind="quiet" className="w-full" icon="ri-download-line" disabled={!!busy || gap || !inst} data-testid="ask-poster" onClick={() => void savePoster()}>{busy === "poster" ? "Saving…" : "Save poster"}</Btn>}</> : null}
    </aside></div>;
}
