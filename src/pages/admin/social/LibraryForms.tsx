import { useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { useInstitution } from "@/lib/digitalId";
import { loadPicture } from "@/lib/socialPoster";
import { Select, TextInput } from "@/pages/admin/components/ui";
import { messageOf, social, type Look } from "./api";
import { Btn, input, LOOKS, Note } from "./kit";
import { firstWords, pagePost, picturePost, readPosts, type Incoming } from "./libraryImport";
import { keepPost, usualPlaces, type Kept, type Saving, type Topic, type Words } from "./libraryModel";
import { fileUrl, melbourneDay, PLATFORMS, putFile, type Account, type PlatformId } from "./model";
import Permissions from "./Permissions";

const usePlaces = () => { const [p, setP] = useState<PlatformId[]>(["facebook", "instagram"]); useEffect(() => { void social<Account[]>("social_accounts_list").then((a) => setP(usualPlaces(a))).catch(() => undefined); }, []); return p; };
const label = "block text-sm font-semibold";
const Choice = ({ on, children, ...rest }: { on: boolean; children: string; onClick: () => void; "data-testid"?: string }) => <button type="button" aria-pressed={on} className={`min-h-[44px] rounded-xl border-2 px-3 font-semibold ${on ? "border-[#F58220] bg-[#FFF4EA]" : "border-[#C9CDD1] bg-white"}`} {...rest}>{children}</button>;

/** One post of the Library: its words, its picture, and how long it is used. */
export function KeptForm({ start, topics, topicId, courses, onClose }: { start: Kept | null; topics: Topic[]; topicId: string; courses: { id: string; name: string }[]; onClose: () => void }) {
  const inst = useInstitution(), places = usePlaces(), id = useRef(start?.id ?? crypto.randomUUID()).current, working = useRef(false);
  const [k, setK] = useState<Omit<Saving, "id">>(start ?? { topicId, post: { title: "", body: "", bigWords: "", alt: "", courseId: null, linkUrl: null, people: "none", permissionIds: [], platforms: [], lines: [], look: "orange" }, reuse: "again", stop: "never", stopOn: null, stopTimes: null });
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [sure, setSure] = useState(false), p = k.post, path = p.lines[0]?.path, set = (x: Partial<Words>) => setK((o) => ({ ...o, post: { ...o.post, ...x } }));
  const run = async (what: string, f: () => Promise<void>) => { if (working.current) return; working.current = true; setBusy(what); setError(""); try { await f(); } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(""); } };
  const save = () => run("save", async () => { const photo = path ? await loadPicture(await fileUrl(path)) : null; if (path && !photo) throw new Error("The picture could not be opened. Try again.");
    await keepPost({ ...k, id, stopOn: k.stop === "date" ? k.stopOn : null, stopTimes: k.stop === "times" ? k.stopTimes : null, post: { ...p, title: p.bigWords || firstWords(p.body), platforms: p.platforms.length ? p.platforms : places } }, inst, photo); onClose(); });
  const places2 = p.platforms.length ? p.platforms : places;
  return <Drawer title={start ? "Change this post" : "Add a post"} width="narrow" testId="library-form" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-base text-[#23282D]">
    {start?.why ? <Note bad>Not used now: {start.why}</Note> : null}
    <label className={label}>Topic<Select value={k.topicId} onChange={(e) => setK({ ...k, topicId: e.target.value })} aria-label="Topic">{topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <label className={label}>Message<textarea rows={5} className={input} maxLength={6000} value={p.body} onChange={(e) => set({ body: e.target.value })} data-testid="kept-body" /></label>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <label className={label}>Big words for the picture<input className={input} maxLength={120} value={p.bigWords} onChange={(e) => set({ bigWords: e.target.value })} data-testid="kept-big" /></label>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Colour">{(Object.keys(LOOKS) as Look[]).map((l) => <button key={l} type="button" aria-pressed={p.look === l} aria-label={LOOKS[l].label} onClick={() => set({ look: l })} style={{ background: LOOKS[l].bg }} className={`h-11 w-11 rounded-full border border-[#8A9097] ${p.look === l ? "outline outline-4 outline-offset-2 outline-[#23282D]" : ""}`} />)}</div>
    <div className="flex flex-wrap gap-2"><label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#8A9097] px-4 font-semibold focus-within:outline focus-within:outline-2"><i className="ri-image-add-line" aria-hidden="true" />{busy === "file" ? "Adding…" : path ? "Choose another photo" : "Own photo"}<input type="file" className="sr-only" accept="image/jpeg,image/png" data-testid="kept-photo" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void run("file", async () => { const x = await putFile(f, "media"); set({ lines: [{ text: "", path: x }] }); }); }} /></label>{path ? <Btn kind="quiet" onClick={() => set({ lines: [] })}>Take it out</Btn> : null}</div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {p.bigWords.trim() || path ? <label className={label}>Picture description<input className={input} maxLength={1000} value={p.alt} onChange={(e) => set({ alt: e.target.value })} data-testid="kept-alt" /><span className="font-normal text-[#55595E]">For people who cannot see it.</span></label> : null}
    <label className={label}>About a course?<Select value={p.courseId ?? ""} onChange={(e) => set({ courseId: e.target.value || null })} aria-label="Course"><option value="">No</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
    <fieldset className="m-0 border-0 p-0"><legend className={label}>Is a student shown or named?</legend><div className="mt-2 flex gap-2"><Choice on={p.people === "none"} onClick={() => set({ people: "none", permissionIds: [] })}>No</Choice><Choice on={p.people === "yes"} data-testid="kept-people" onClick={() => set({ people: "yes" })}>Yes</Choice></div></fieldset>{p.people === "yes" ? <Permissions picked={p.permissionIds} onPick={(permissionIds) => set({ permissionIds })} /> : null}
    <fieldset className="m-0 border-0 p-0"><legend className={label}>Where it goes</legend><div className="mt-2 flex flex-wrap gap-2">{PLATFORMS.filter((x) => !["tiktok", "youtube"].includes(x.id)).map((x) => { const on = places2.includes(x.id); return <button key={x.id} type="button" aria-pressed={on} aria-label={x.label} title={x.label} onClick={() => { const n = on ? places2.filter((y) => y !== x.id) : [...places2, x.id]; if (n.length) set({ platforms: n }); }} className={`h-11 w-11 rounded-xl border-2 text-xl ${on ? "border-[#F58220] bg-[#FFF4EA]" : "border-[#C9CDD1] bg-white opacity-60"}`}><i className={x.icon} style={{ color: x.color }} aria-hidden="true" /></button>; })}</div></fieldset>
    <fieldset className="m-0 border-0 p-0"><legend className={label}>How often?</legend><div className="mt-2 flex gap-2"><Choice on={k.reuse === "again"} data-testid="reuse-again" onClick={() => setK({ ...k, reuse: "again" })}>Use it again</Choice><Choice on={k.reuse === "once"} data-testid="reuse-once" onClick={() => setK({ ...k, reuse: "once", stop: "never" })}>Use it once</Choice></div></fieldset>
    {k.reuse === "again" ? <fieldset className="m-0 border-0 p-0"><legend className={label}>When does it stop?</legend><div className="mt-2 flex flex-wrap gap-2"><Choice on={k.stop === "never"} onClick={() => setK({ ...k, stop: "never" })}>Never</Choice><Choice on={k.stop === "date"} data-testid="stop-date" onClick={() => setK({ ...k, stop: "date" })}>On a date</Choice><Choice on={k.stop === "times"} data-testid="stop-times" onClick={() => setK({ ...k, stop: "times", stopTimes: k.stopTimes ?? 3 })}>After some times</Choice></div>
      {k.stop === "date" ? <label className={`mt-2 ${label}`}>Last day<TextInput type="date" min={melbourneDay()} value={k.stopOn ?? ""} onChange={(e) => setK({ ...k, stopOn: e.target.value || null })} data-testid="stop-on" /></label> : k.stop === "times" ? <label className={`mt-2 ${label}`}>How many times<TextInput type="number" min={1} max={100} value={String(k.stopTimes ?? "")} onChange={(e) => setK({ ...k, stopTimes: Number(e.target.value) || null })} data-testid="stop-count" /></label> : null}</fieldset> : null}
    {error ? <Note bad>{error}</Note> : null}
    <div className="flex flex-wrap gap-2"><Btn data-testid="kept-save" disabled={!!busy || !p.body.trim() || (k.stop === "date" && !k.stopOn) || (k.stop === "times" && !k.stopTimes)} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save"}</Btn>
      {start ? <Btn kind="danger" disabled={!!busy} data-testid="kept-remove" onClick={() => setSure(!sure)}>Take it out</Btn> : null}</div>
    {sure && start ? <div className="rounded-xl bg-[#ECEEF0] p-3"><p className="m-0">Take it out of the Library? Posts already in the Planner stay.</p><div className="mt-2 flex gap-2"><Btn kind="danger" disabled={!!busy} data-testid="kept-remove-yes" onClick={() => void run("remove", async () => { await social("social_library_remove", { p_id: id }, true); onClose(); })}>Yes</Btn><Btn kind="quiet" onClick={() => setSure(false)}>No</Btn></div></div> : null}
  </div></Drawer>;
}

/** Bring in many: a sheet, many pictures, or our own website pages. Everything is shown first; only the ticked ones come in. */
type Way = "sheet" | "pictures" | "pages";
const WAYS: { id: Way; label: string; icon: string }[] = [{ id: "sheet", label: "Spreadsheet", icon: "ri-file-excel-2-line" }, { id: "pictures", label: "Many pictures", icon: "ri-image-2-line" }, { id: "pages", label: "Website pages", icon: "ri-global-line" }];
export function BringIn({ topics, topicId, onClose }: { topics: Topic[]; topicId: string; onClose: () => void }) {
  const inst = useInstitution(), places = usePlaces(), working = useRef(false), ids = useRef(new Map<string, string>()), ready = useRef(new Set<string>());
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const [way, setWay] = useState<Way | "">(""), [rows, setRows] = useState<Incoming[]>([]), [off, setOff] = useState<Set<string>>(new Set()), [notes, setNotes] = useState<string[]>([]), [topic, setTopic] = useState(topicId), [busy, setBusy] = useState(""), [error, setError] = useState(""), [done, setDone] = useState(0);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const show = (list: Incoming[], problems: string[] = [], none = false) => { ids.current.clear(); ready.current.clear(); setRows(list); setNotes(problems); setOff(new Set(none ? list.map((r) => r.key) : [])); setDone(0); setError(""); };
  const pick = (w: Way) => { setWay(w); show([]); if (w === "pages") { setBusy("Looking"); void social<Parameters<typeof pagePost>[0][]>("social_our_pages").then((p) => show(p.map(pagePost), [], true)).catch((e) => setError(messageOf(e))).finally(() => setBusy("")); } };
  const on = rows.filter((r) => !off.has(r.key));
  const bring = async () => {
    if (working.current) return; working.current = true; setError(""); let n = 0;
    try { for (const r of on) { n++; if (ready.current.has(r.key)) continue; setBusy(`Adding ${n} of ${on.length}`); if (!ids.current.has(r.key)) ids.current.set(r.key, crypto.randomUUID());
      let path = "", photo: HTMLImageElement | null = null; if (r.file) { path = await putFile(r.file, "media"); photo = await loadPicture(await fileUrl(path)); if (!photo) throw new Error(`${r.file.name} could not be opened.`); }
      await keepPost({ id: ids.current.get(r.key)!, topicId: topics.find((t) => t.name.toLowerCase() === r.topic.toLowerCase())?.id ?? topic, reuse: r.once ? "once" : "again", stop: "never", stopOn: null, stopTimes: null,
        post: { title: r.bigWords || firstWords(r.body), body: r.body, bigWords: r.bigWords, alt: r.alt, courseId: r.courseId ?? null, linkUrl: r.linkUrl ?? null, people: r.photo ? null : "none", permissionIds: [], platforms: places, lines: path ? [{ text: "", path }] : [], look: (["orange", "charcoal", "teal", "white"] as const)[n % 4] } }, inst, photo); ready.current.add(r.key); }
      setDone(on.length); setRows([]);
    } catch (e) { setError(`${ready.current.size ? `${ready.current.size} are in. ` : ""}${messageOf(e)}`); } finally { working.current = false; setBusy(""); }
  };
  return <Drawer title="Bring in many" width="narrow" testId="bring-in" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-base text-[#23282D]">
    <div className="grid grid-cols-3 gap-2">{WAYS.map((w) => <button key={w.id} type="button" aria-pressed={way === w.id} disabled={!!busy} data-testid={`way-${w.id}`} onClick={() => pick(w.id)} className={`min-h-[80px] rounded-2xl border-2 p-2 text-sm font-semibold ${way === w.id ? "border-[#F58220] bg-[#FFF4EA]" : "border-transparent bg-[#ECEEF0]"}`}><i className={`${w.icon} block text-2xl`} aria-hidden="true" />{w.label}</button>)}</div>
    {way === "sheet" ? <p className="m-0 text-sm">The first row names the columns: <b>Message</b>, Big words, Topic, Use (again or once), Picture description. Only Message is needed.</p> : null}
    {way === "pictures" ? <p className="m-0 text-sm">Each picture becomes a post. You write what it shows before it is used.</p> : null}
    {way === "sheet" || way === "pictures" ? <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-[#F58220] px-4 font-semibold focus-within:outline focus-within:outline-2"><i className="ri-upload-2-line" aria-hidden="true" />{way === "sheet" ? "Choose the sheet" : "Choose the pictures"}<input type="file" className="sr-only" multiple={way === "pictures"} accept={way === "sheet" ? ".xlsx,.csv" : "image/jpeg,image/png"} data-testid="bring-file" disabled={!!busy}
      onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (!f.length) return; if (way === "sheet") void readPosts(f[0]).then((r) => show(r.posts, r.problems)); else show(f.slice(0, 50).map((x, i) => picturePost(x, String(i))), f.length > 50 ? ["Only the first 50 pictures are used."] : []); }} /></label> : null}
    {notes.length ? <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{notes.slice(0, 8).map((n) => <p key={n} className="m-0">{n}</p>)}{notes.length > 8 ? <p className="m-0">And {notes.length - 8} more.</p> : null}</div> : null}
    {rows.length ? <><label className={label}>Topic{way === "sheet" ? ", when the row names none" : ""}<Select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic">{topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>
      <ul className="m-0 max-h-[45vh] list-none space-y-2 overflow-y-auto p-0" data-testid="bring-rows">{rows.map((r) => <li key={r.key}><label className="flex min-h-[48px] items-start gap-3 rounded-xl bg-[#ECEEF0] p-3"><input type="checkbox" className="mt-1 h-5 w-5 flex-none" checked={!off.has(r.key)} disabled={!!busy} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(r.key)) n.add(r.key); return n; })} /><span className="min-w-0"><b className="block break-words">{r.file?.name ?? r.bigWords}</b>{r.file ? null : <span className="line-clamp-2 text-sm">{r.body}</span>}</span></label></li>)}</ul></> : null}
    {way === "pages" && !rows.length && !busy && !error && !done ? <p className="m-0">No page is ready to use.</p> : null}{error ? <Note bad>{error}</Note> : null}{done ? <Note>{done} {done === 1 ? "post is" : "posts are"} in the Library.</Note> : null}
    {rows.length ? <Btn data-testid="bring-go" disabled={!!busy || !on.length} onClick={() => void bring()}>{busy || `Bring in ${on.length}`}</Btn> : done ? <Btn data-testid="bring-close" onClick={onClose}>Done</Btn> : null}
  </div></Drawer>;
}
