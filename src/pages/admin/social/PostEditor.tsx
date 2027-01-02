import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { useInstitution } from "@/lib/digitalId";
import { loadPicture, posterFile, SHAPES, type Poster, type Shape } from "@/lib/socialPoster";
import { saveFile } from "@/lib/certificateIssue";
import { FILM, videoFile } from "@/lib/socialVideo";
import { supabase } from "@/pages/admin/lib/supabase";
import { Select, TextInput } from "@/pages/admin/components/ui";
import { invoke, messageOf, social, type BlogSource, type Brand, type Look, type SocialRole } from "./api";
import { Btn, input, Loading, LOOKS, Note, Panel, Problem } from "./kit";
import { addDays, addMedia, clock, dayName, fileUrl, melbourneDay, PLATFORMS, platform, putFile, videoSize, type Account, type Line, type PlatformId, type Post } from "./model";
import Visual from "./Visual";
import { FilmLines, FilmView } from "./Film";
import { useFilm } from "./useFilm";
import Permissions from "./Permissions";
import TipCheck from "./TipCheck";
import Preview, { type Shown } from "./Preview";

// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
type Words = Pick<Post, "title" | "body" | "bigWords" | "look" | "alt" | "firstComment" | "linkUrl" | "courseId" | "people" | "permissionIds" | "overrides" | "platforms"> & { shape: Shape; photo: string | null; video: { id: string; path: string } | null; /** Short only: the lines Skyline makes the video from; empty = an own video. madeOf = the words and files the video was made of. */ film: Line[] | null; madeOf?: string; detail?: string; next?: string; id?: string; version?: number; status?: Post["status"]; note?: string | null };
/** The tapped link brings the person here and the lead keeps which post it came from. */
const ENQUIRE = "https://skyline-website-cms.vercel.app/enquire";
const EMPTY: Words = { title: "", body: "", bigWords: "", look: "orange", alt: "", firstComment: "", linkUrl: null, courseId: null, people: null, permissionIds: [], overrides: {}, platforms: [], shape: "4:5", photo: null, video: null, film: null };
const BLANK: Line[] = [{ text: "" }, { text: "" }, { text: "" }], startOf = (kind: Exclude<Post["kind"], "carousel">): Words => (kind === "short" ? { ...EMPTY, film: BLANK } : EMPTY);
const madeKey = (look: Look, film: Line[]) => JSON.stringify([look, ...film.map((l) => [l.text.trim(), l.path ?? ""])]);
const KEY = { post: "social-post-draft", short: "social-short-draft" };
const kept = (kind: Exclude<Post["kind"], "carousel">, id: string): Words | null => { try { const w = JSON.parse(window.localStorage.getItem(KEY[kind]) ?? "null") as Words | null; return w && (w.id ?? "") === id ? { ...startOf(kind), ...w, ...(w.video && !w.film ? { film: null } : {}) } : null; } catch { return null; } };
const keep = (kind: Exclude<Post["kind"], "carousel">, w: Words | null) => { try { if (w) window.localStorage.setItem(KEY[kind], JSON.stringify(w)); else window.localStorage.removeItem(KEY[kind]); } catch { /* private mode: not kept */ } };
/** The smaller words of the picture (from Ask me) are kept in the first line of the post, so the [gap] check reads them too. */
const small = (t: string | undefined) => { const [detail, next = ""] = (t ?? "").split("\n"); return t ? { detail, next } : {}; };
const filmOf = (p: Post): Pick<Words, "film" | "madeOf"> => { if (p.kind !== "short") return { film: null }; const film = p.lines.some((l) => l.text || l.path) ? p.lines : null; return film ? { film, ...(p.media ? { madeOf: madeKey(p.look, film) } : {}) } : { film: p.media ? null : BLANK }; };
const fromPost = (p: Post): Words => ({ ...EMPTY, ...p, ...(p.kind === "post" ? small(p.lines[0]?.text) : {}), shape: (p.lines[0]?.shape as Shape) ?? "4:5", photo: p.kind === "short" ? null : p.lines[0]?.path ?? null, ...filmOf(p), video: p.media?.kind === "video" ? { id: p.media.id, path: p.media.path } : null });

/** Create › Post: the words, the picture and the places on the left; each place as it will look on the right. */
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export default function PostEditor({ role, kind }: { role: SocialRole; kind: Exclude<Post["kind"], "carousel"> }) {
  const short = kind === "short", places = PLATFORMS.filter((p) => !short || p.short);
  const [params, setParams] = useSearchParams(), postId = params.get("post") ?? "", day = params.get("day");
  const inst = useInstitution();
  const [w, setW] = useState<Words | null>(null), [accounts, setAccounts] = useState<Account[] | null>(null), [brand, setBrand] = useState<Brand | null>(null), [courses, setCourses] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null), [video, setVideo] = useState(""), [busy, setBusy] = useState(""), [error, setError] = useState(""), [done, setDone] = useState(""), [step, setStep] = useState<"" | "later" | "now" | "ask">("");
  const spare = useRef<Pick<Words, "film" | "video" | "madeOf"> | null>(null), saved = useRef(""), [before, setBefore] = useState<string | null>(null), [tip, setTip] = useState("");
  const load = useCallback(async () => {
    try {
      setError(""); const [a, b] = await Promise.all([social<Account[]>("social_accounts_list"), social<Brand>("social_brand_get")]); setAccounts(a.filter((x) => x.inUse)); setBrand(b);
      // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
      const mine = kept(kind, postId); let next = mine; if (postId) { const p = fromPost(await social<Post>("social_post_get", { p_id: postId })); saved.current = JSON.stringify(p); next = mine && mine.version === p.version ? mine : p; }
      setW((old) => (old && (old.id ?? "") === postId ? old : next ?? { ...startOf(kind), look: b.look, platforms: a.filter((x) => x.inUse && x.state === "connected" && platform(x.platform).group !== "x").map((x) => x.platform).filter((x) => kind === "short" ? platform(x).short : x === "facebook" || x === "instagram" || x === "linkedin" || x === "google") }));
    } catch (e) { setError(messageOf(e)); }
  }, [postId, kind]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => { void social<Account[]>("social_accounts_list").then((a) => setAccounts(a.filter((x) => x.inUse))).catch(() => undefined); });
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): only published courses can be chosen; no configurable value.
  useEffect(() => { void supabase.from("cms_courses").select("id,name,slug,status").eq("status", "Published").order("name").then(({ data }) => setCourses(data ?? [])); }, []);
  useEffect(() => { let live = true; setPhoto(null); if (w?.photo) void fileUrl(w.photo).then(loadPicture).then((i) => { if (live) setPhoto(i); }).catch(() => undefined); return () => { live = false; }; }, [w?.photo]);
  useEffect(() => { let live = true; setVideo(""); if (w?.video) void fileUrl(w.video.path).then((u) => { if (live) setVideo(u); }).catch(() => undefined); return () => { live = false; }; }, [w?.video]);
  const poster = useMemo<Poster | null>(() => (w && !w.video && (w.bigWords.trim() || photo) ? { words: w.bigWords, detail: w.detail, next: w.next, look: w.look, shape: w.shape, photo } : null), [w, photo]);
  const movie = useFilm(w?.film ?? null, w?.look ?? "orange"), [percent, setPercent] = useState(0);
  if (!w || !accounts || !brand) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Opening the post" />;
  const set = (patch: Partial<Words>) => { setW((o) => { const n = { ...o!, ...patch }; keep(kind, n); return n; }); setDone(""); };
  const run = async (name: string, f: () => Promise<void>) => { setBusy(name); setError(""); try { await f(); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); } };
  const addFile = (file: File | undefined) => file && run("file", async () => {
    if (file.type.startsWith("video")) { const v = await addMedia(file, await videoSize(file)); set({ video: v, photo: null, film: null, madeOf: undefined }); }
    else if (short) throw new Error("Choose an MP4 video."); else { set({ photo: await putFile(file, "media"), video: null }); }
  });
  const course = courses.find((c) => c.id === w.courseId), linkLine = w.linkUrl ? `${window.location.origin.includes("127.0.0.1") ? "https://skyline-website-cms.vercel.app" : window.location.origin}/go/…` : "";
  const textOf = (id: PlatformId) => [(w.overrides[id] || w.body).trim(), linkLine, course && inst ? `${inst.name} | RTO ${inst.rto} | CRICOS Provider ${inst.cricos} | ${course.name}` : ""].filter(Boolean).join("\n\n");
  const media: Shown | null = w.film ? null : w.video ? (video ? { video } : null) : poster ? { poster } : null;
  const full = !!w.film?.every((l) => l.text.trim()), key = w.film ? madeKey(w.look, w.film) : "", made = w.video && (!w.film || w.madeOf === key) ? w.video : null;
  const makeFilm = async () => { if (!inst) throw new Error("Our details are still loading. Try again."); if (!full) throw new Error("Write every line first."); setPercent(0); return await videoFile(await movie.ready(), inst, setPercent); };
  /** Saves the words and the finished picture; answers the saved post with what still stops it. */
  const save = async (last = false): Promise<Post> => {
    let video = made; if (last && w.film && full && !made) { video = await addMedia(await makeFilm(), { width: FILM.w, height: FILM.h, seconds: w.film.length * FILM.seconds }); set({ video, madeOf: key }); }
    let mediaId: string | null = video?.id ?? null;
    if (poster) { if (!inst) throw new Error("Our details are still loading. Try again."); const s = SHAPES[w.shape]; mediaId = (await addMedia(await posterFile(poster, inst), { width: s.w, height: s.h })).id; }
    // words only: the words are the description; a photo or a clip needs a person to describe it
    const alt = w.alt.trim() || (w.film && full && !w.film.some((l) => l.path) ? `A short video with the words: ${w.film.map((l) => l.text.trim()).join(". ")}` : "");
    const lines: Line[] = short ? w.film ?? [] : [{ text: w.detail || w.next ? `${w.detail ?? ""}\n${w.next ?? ""}` : "", shape: w.shape, ...(w.photo ? { path: w.photo } : {}) }];
    const p = await social<Post>("social_post_save", { p: { ...w, kind, mediaId, lines, title: w.film ? w.film[0].text : w.title, alt } }, true);
    const next = { ...w, video, madeOf: w.film && video ? key : undefined, id: p.id, version: p.version, status: p.status }; saved.current = JSON.stringify(next); setW(next); keep(kind, next);
    if (p.id !== postId) setParams((q) => { const n = new URLSearchParams(q); n.set("post", p.id); return n; }, { replace: true }); return p;
  };
  const fresh = (words: string) => { keep(kind, null); saved.current = ""; setW({ ...startOf(kind), look: brand.look, platforms: w.platforms }); setStep(""); setBefore(null); setParams((q) => { const n = new URLSearchParams(q); n.delete("post"); n.delete("day"); return n; }, { replace: true }); setDone(words); };
  const swatches = (Object.keys(LOOKS) as Look[]).map((k) => <button key={k} type="button" aria-pressed={w.look === k} aria-label={LOOKS[k].label} data-testid={`post-look-${k}`} disabled={!!w.video && !w.film} onClick={() => set({ look: k })} style={{ background: LOOKS[k].bg }} className={`h-11 w-11 rounded-full border border-[#8A9097] disabled:opacity-40 ${w.look === k ? "outline outline-4 outline-offset-2 outline-[#23282D]" : ""}`} />);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const out = w.status === "posting" || w.status === "posted";
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]" data-testid={`${kind}-editor`}>
    <div className="space-y-4">
      {done ? <Note>{done}</Note> : null}{w.note ? <Note bad>{w.note}</Note> : null}{out ? <Note bad>This post is already out. Changes make a new one.</Note> : null}
      <Panel>
        <label className="block text-sm font-semibold">Message<textarea rows={6} className={input} value={w.body} onChange={(e) => set({ body: e.target.value })} placeholder="What do you want to say?" data-testid="post-body" /></label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn kind="quiet" icon="ri-hashtag" data-testid="add-hashtags" disabled={!brand.hashtags.length} title={brand.hashtags.length ? undefined : "Add your usual hashtags in Accounts › Brand kit"} onClick={() => { const add = brand.hashtags.filter((h) => !w.body.toLowerCase().includes(h.toLowerCase())); if (add.length) set({ body: `${w.body.trim()}\n\n${add.join(" ")}`.trim() }); }}>Add hashtags</Btn>
          {params.get("blog") && !postId && <Btn kind="quiet" disabled={!!busy} onClick={()=>void run("blog",async()=>{const src=await social<BlogSource>("cms_blog_source",{p_id:params.get("blog")});if((w.body||w.bigWords)&&!window.confirm("Replace the current words with the blog summary?"))return;set({title:src.title.slice(0,100),body:src.caption||src.title,bigWords:src.title.slice(0,120),linkUrl:src.link,people:null,...(short?{film:[{text:src.title},...src.headings.map(text=>({text})),{text:"Read the full article on our website"}],video:null,madeOf:undefined}: {})});})}>Import blog summary</Btn>}
          <Btn kind="quiet" icon="ri-link" data-testid="add-link" onClick={() => set({ linkUrl: w.linkUrl === null ? course ? `${window.location.origin}/courses/${course.slug}` : "https://" : null })}>{w.linkUrl === null ? "Add tracked link" : "Take the link out"}</Btn>
          <Btn kind="quiet" icon="ri-magic-line" data-testid="post-rewrite" disabled={!!busy || !w.body.trim()} onClick={() => void run("rewrite", async () => { const old = w.body, r = await invoke<{ body: string }>("social-maker", { action: "rewrite", words: { message: old } }); setBefore(old); set({ body: r.body }); })}>{busy === "rewrite" ? "Writing…" : "Rewrite with AI"}</Btn>{before !== null ? <Btn kind="quiet" icon="ri-arrow-go-back-line" data-testid="post-unwrite" onClick={() => { set({ body: before }); setBefore(null); }}>Put my words back</Btn> : null}</div>
        {w.linkUrl !== null ? <div className="mt-3"><label className="block text-sm font-semibold">Where the link goes<input className={input} value={w.linkUrl} onChange={(e) => set({ linkUrl: e.target.value })} data-testid="link-url" /><span className="font-normal text-[#55595E]">Skyline counts the taps for each place.</span></label><Btn kind="quiet" className="mt-2" data-testid="link-enquire" onClick={() => set({ linkUrl: ENQUIRE })}>Use our enquiry page</Btn></div> : null}
        <label className="mt-3 block text-sm font-semibold">About a course?<Select value={w.courseId ?? ""} onChange={(e) => set({ courseId: e.target.value || null })} aria-label="Course"><option value="">No</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
      </Panel>
      <Panel title={short ? "Your video" : "Picture or video"}>
        {short ? <><div role="group" aria-label="Which video" className="mb-3 inline-flex flex-wrap gap-1 rounded-2xl bg-[#ECEEF0] p-1">{([["film", "From three lines"], ["own", "Own video"]] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={(id === "film") === !!w.film} data-testid={`short-${id}`} disabled={!!busy} onClick={() => { if ((id === "film") === !!w.film) return; const back = spare.current; spare.current = { film: w.film, video: w.video, madeOf: w.madeOf }; set(back ?? { film: id === "film" ? BLANK : null, video: null, madeOf: undefined }); }} className={`min-h-[44px] rounded-xl px-3 font-semibold ${(id === "film") === !!w.film ? "bg-[#23282D] text-white" : ""}`}>{label}</button>)}</div>
          {/* // rule-policy: security social 2027-01-02 owner (SOCIAL-WORKSPACE): media generation requires approver or admin. */}
          {w.film ? <FilmLines allowAI={role !== "writer" && !out} lines={w.film} busy={busy} set={(film) => set({ film, alt: "" })} add={(n, f) => void run(n, f)} /> : <p className="m-0 text-[#55595E]">A finished tall video, 3 to 90 seconds, MP4.</p>}{w.film ? <p className="m-0 mt-3 text-sm text-[#55595E]">Each line shows for 3 seconds. The video has no sound.</p> : null}{w.film ? <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Colour">{swatches}</div> : null}</> : <>
        {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
        <label className="block text-sm font-semibold">Big words for the picture<input className={input} maxLength={120} disabled={!!w.video} value={w.bigWords} onChange={(e) => set({ bigWords: e.target.value })} placeholder="Check your oil before a long drive" data-testid="post-words" /></label>
        {w.detail !== undefined ? <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="block text-sm font-semibold">Smaller words<input className={input} maxLength={110} disabled={!!w.video} value={w.detail} onChange={(e) => set({ detail: e.target.value })} data-testid="post-detail" /></label><label className="block text-sm font-semibold">What to do next<input className={input} maxLength={32} disabled={!!w.video} value={w.next ?? ""} onChange={(e) => set({ next: e.target.value })} data-testid="post-next" /></label></div> : null}
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Colour">{swatches}
          <span className="mx-1 w-px bg-[#C9CDD1]" />{(["4:5", "1:1", "16:9"] as Shape[]).map((s) => <button key={s} type="button" disabled={!!w.video} aria-pressed={w.shape === s} onClick={() => set({ shape: s })} className={`min-h-[44px] rounded-xl px-3 font-semibold disabled:opacity-40 ${w.shape === s ? "bg-[#23282D] text-white" : "bg-[#ECEEF0]"}`}>{SHAPES[s].label}</button>)}</div></>}
        {!short && role !== "writer" && !out ? <Visual disabled={!!busy} run={(job) => void run("ai-image", job)} onImage={(path) => set({ photo: path, video: null, alt: "" })} /> : null}
        {w.film ? null : <div className="mt-3 flex flex-wrap items-center gap-2"><label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#8A9097] px-4 font-semibold focus-within:outline focus-within:outline-2"><i className="ri-image-add-line" aria-hidden="true" />{busy === "file" ? "Adding…" : short ? w.video ? "Choose another video" : "Upload a video" : "Own photo or video"}<input type="file" className="sr-only" accept={short ? "video/mp4" : "image/jpeg,image/png,video/mp4"} data-testid="post-file" disabled={!!busy} onChange={(e) => { void addFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {w.photo || w.video ? <Btn kind="quiet" onClick={() => set({ photo: null, video: null })}>Take it out</Btn> : null}</div>}
        {poster || w.video || w.film ? <label className="mt-3 block text-sm font-semibold">{short ? "Video description" : "Picture description"}<input className={input} value={w.alt} onChange={(e) => set({ alt: e.target.value })} placeholder="A trainer checks the oil of a white car" data-testid="post-alt" /><span className="font-normal text-[#55595E]">For people who cannot see it.</span></label> : null}
        <label className="mt-3 block text-sm font-semibold">First comment<input className={input} value={w.firstComment} onChange={(e) => set({ firstComment: e.target.value })} placeholder="You can leave this empty" /></label>
      </Panel>
      <Panel title="Where it goes"><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{places.map((p) => { const a = accounts.find((x) => x.platform === p.id), ready = a?.state === "connected", on = w.platforms.includes(p.id);
        return <button key={p.id} type="button" role="switch" aria-checked={on} disabled={!ready && !on} data-testid={`tile-${p.id}`} onClick={() => set({ platforms: on ? w.platforms.filter((x) => x !== p.id) : [...w.platforms, p.id] })}
          className={`flex min-h-[88px] flex-col items-start justify-between rounded-2xl border-2 p-3 text-left disabled:opacity-50 ${on ? "border-[#F58220] bg-[#FFF4EA]" : "border-transparent bg-[#ECEEF0]"}`}><span className="flex w-full justify-between"><i className={`${p.icon} text-2xl`} style={{ color: p.color }} aria-hidden="true" />{on ? <i className="ri-checkbox-circle-fill text-xl text-[#B45309]" aria-hidden="true" /> : null}</span><span className="text-sm font-semibold">{p.label}<small className="block font-normal text-[#55595E]">{ready ? a.name : a ? "Connect again" : "Not connected"}</small></span></button>; })}</div></Panel>
      {error ? <Note bad>{error}</Note> : null}
      <div className="flex flex-wrap gap-2 pb-2">
        {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
        {role === "writer" ? <Btn icon="ri-send-plane-line" data-testid="post-ask" disabled={!!busy || out} onClick={() => setStep("ask")}>Send for approval</Btn> : <><Btn icon="ri-calendar-line" data-testid="post-later" disabled={!!busy || out} onClick={() => setStep("later")}>Schedule</Btn><Btn kind="quiet" icon="ri-send-plane-fill" data-testid="post-now" disabled={!!busy || out} onClick={() => setStep("now")}>Post now</Btn></>}
        <Btn kind="quiet" data-testid="post-save" disabled={!!busy || out} onClick={() => void run("save", async () => { await save(); setDone("Draft saved."); })}>{busy === "save" ? "Saving…" : "Save draft"}</Btn>
        {short ? null : <Btn kind="quiet" icon="ri-user-follow-line" data-testid="post-tip" disabled={!!busy || out || !w.body.trim()} onClick={() => void run("tip", async () => { setTip((await save()).id); })}>Ask a trainer to check it</Btn>}
        {w.id || w.body ? <Btn kind="quiet" data-testid="post-new" onClick={() => fresh("")}>Start a new one</Btn> : null}</div>
    </div>
    <aside className="space-y-4" aria-label="Preview">{movie.film ? <div className="rounded-[20px] bg-white p-3"><FilmView film={movie.film} inst={inst} still={!!busy || !!step} />{movie.problem ? <Note bad>{movie.problem}</Note> : null}<Btn kind="quiet" className="mt-3 w-full" icon="ri-download-line" data-testid="short-save" disabled={!!busy || !full || !inst} title={full ? undefined : "Write every line first"} onClick={() => void run("video", async () => { const v = await makeFilm(); saveFile(v, v.name); })}>{busy === "video" ? `Making the video, ${percent}%` : "Save video"}</Btn></div> : null}{w.platforms.length ? places.filter((p) => w.platforms.includes(p.id)).map((p) => <Preview key={p.id} id={p.id} account={accounts.find((a) => a.platform === p.id)?.name ?? p.label} text={textOf(p.id)} media={media} inst={inst} own={w.overrides[p.id] ?? w.body} changed={!!w.overrides[p.id]}
      onChange={(t) => { const o = { ...w.overrides }; if (t === null || t === "") delete o[p.id]; else o[p.id] = t; set({ overrides: o }); }} />) : <Panel><p className="m-0 text-[#55595E]">Choose a place to see how it looks there.</p></Panel>}</aside>
    {tip ? <TipCheck postId={tip} onClose={() => setTip("")} /> : null}
    {step ? <LastStep mode={step} words={w} accounts={accounts} day={day} set={set} save={() => save(true)} doing={w.film && !made && full && !out ? `Making the video, ${percent}%` : "Working…"} onClose={() => setStep("")} onDone={fresh} /> : null}
  </div>;
}

/** Ten in the morning in Melbourne: today when that is still to come, else tomorrow. */
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const nextTen = () => (Number(new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hour: "2-digit", hourCycle: "h23" }).format(new Date())) < 10 ? melbourneDay() : addDays(melbourneDay(), 1));
/** The last step: names every account, asks about students, shows what still stops it, then schedules, posts or sends for approval. */
export function LastStep({ mode, words: w, accounts, day, set, save, doing = "Working…", onClose, onDone }: { mode: "later" | "now" | "ask"; words: Pick<Words, "platforms" | "people" | "permissionIds">; accounts: Account[]; day: string | null; set: (p: Partial<Pick<Words, "people" | "permissionIds">>) => void; save: () => Promise<Post>; doing?: string; onClose: () => void; onDone: (words: string) => void }) {
  const [on, setOn] = useState(() => day ?? nextTen()), [at, setAt] = useState("10:00"), [busy, setBusy] = useState(false), [problems, setProblems] = useState<string[]>([]);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const title = mode === "now" ? "Post now" : mode === "later" ? "Schedule" : "Send for approval";
  const go = async () => {
    setBusy(true); setProblems([]);
    try {
      const p = await save(); if (p.problems?.length) { setProblems(p.problems); return; }
      // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
      await social(mode === "ask" ? "social_post_send" : "social_post_schedule", { p_id: p.id, p_version: p.version, ...(mode === "now" ? {} : { p_day: on || null, p_time: at || null }) }, true);
      // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
      onDone(mode === "now" ? "It is going out now. See the result in the Planner." : `${mode === "ask" ? "Sent for approval" : "Scheduled"} for ${dayName(on, true)}, ${clock(at)}.`);
    } catch (e) { setProblems([messageOf(e)]); } finally { setBusy(false); }
  };
  return <Drawer title={title} width="narrow" testId="post-last" onClose={() => { if (!busy) onClose(); }}><div className="space-y-5 py-4 text-base text-[#23282D]">
    <div><p className="m-0 font-semibold">It goes to</p><ul className="m-0 mt-2 list-none space-y-2 p-0">{w.platforms.map((p) => <li key={p} className="flex items-center gap-2"><i className={`${platform(p).icon} text-xl`} style={{ color: platform(p).color }} aria-hidden="true" />{platform(p).label}: <b>{accounts.find((a) => a.platform === p)?.name ?? "not connected"}</b></li>)}{w.platforms.length ? null : <li>No place chosen.</li>}</ul></div>
    {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
    {mode === "now" ? null : <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold">Day<TextInput type="date" min={melbourneDay()} value={on} onChange={(e) => setOn(e.target.value)} data-testid="post-day" /></label><label className="text-sm font-semibold">Time<TextInput type="time" value={at} onChange={(e) => setAt(e.target.value)} data-testid="post-time" /></label><p className="col-span-2 m-0 text-sm text-[#55595E]">Melbourne time. It goes out within five minutes of this time.</p></div>}
    <fieldset className="m-0 border-0 p-0"><legend className="font-semibold">Is a student shown or named?</legend><div className="mt-2 grid grid-cols-2 gap-2">{([["none", "No"], ["yes", "Yes"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={w.people === k} data-testid={`people-${k}`} onClick={() => set({ people: k, ...(k === "none" ? { permissionIds: [] } : {}) })} className={`min-h-[48px] rounded-xl border-2 font-semibold ${w.people === k ? "border-[#F58220] bg-[#FFF4EA]" : "border-[#C9CDD1] bg-white"}`}>{l}</button>)}</div></fieldset>
    {w.people === "yes" ? <Permissions picked={w.permissionIds} onPick={(ids) => set({ permissionIds: ids })} /> : null}
    {problems.length ? <div role="alert" className="rounded-xl bg-red-50 p-3 text-red-800" data-testid="post-problems"><p className="m-0 font-semibold">Fix this first</p><ul className="m-0 mt-1 pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}
    <Btn className="w-full" data-testid="post-go" disabled={busy || !w.people} onClick={() => void go()}>{busy ? doing : title}</Btn>{w.people ? null : <p className="m-0 text-sm text-[#55595E]">Answer the student question first.</p>}
  </div></Drawer>;
}
