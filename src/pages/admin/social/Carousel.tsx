import { useEffect, useRef, useState } from "react";
import { zipSync } from "fflate";
import { useInstitution } from "@/lib/digitalId";
import { loadPicture, posterFile } from "@/lib/socialPoster";
import { saveFile } from "@/lib/certificateIssue";
import { useSearchParams } from "react-router-dom";
import { type BlogSource, type SocialRole, invoke, messageOf, social } from "./api";
import { Btn, Panel, input } from "./kit";
import { addMedia, fileUrl, type Account, type Post, type PlatformId } from "./model";
import Permissions from "./Permissions";
import { Thumb } from "./PlannerTab";
import Visual from "./Visual";

type Slide = { words: string; detail: string; path?: string; alt: string };
// rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): bounded carousel local renderer and export.
const empty = (): Slide => ({ words: "", detail: "", alt: "" });
export default function Carousel({ role }: { role: SocialRole }) {
  const inst = useInstitution();
  const [params, setParams] = useSearchParams(), id = params.get("post");
  const [saved, setSaved] = useState<Post | null>(null), [loaded, setLoaded] = useState(false);
  const [linkUrl,setLinkUrl]=useState<string|null>(null);
  const [caption, setCaption] = useState(""), [accounts, setAccounts] = useState<Account[]>([]), [places, setPlaces] = useState<PlatformId[]>([]);
  const [people, setPeople] = useState<Post["people"]>(null), [permissions, setPermissions] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setLoaded(false);
    void Promise.all([social<Account[]>("social_accounts_list"), id ? social<Post>("social_post_get", { p_id: id }) : Promise.resolve(null)]).then(([a, p]) => {
      if (!active) return;
      setAccounts(a.filter((x) => x.inUse && x.state === "connected" && ["facebook","instagram"].includes(x.platform)));
      if (p && p.kind !== "carousel") throw Error("This is not a carousel.");
      setSaved(p); setLinkUrl(p?.linkUrl ?? null); setCaption(p?.body ?? ""); setPlaces(p?.platforms ?? []); setPeople(p?.people ?? null); setPermissions(p?.permissionIds ?? []);
      setSlides(p ? p.lines.map(l => ({ words: l.text, detail: l.detail ?? "", path: l.background, alt: l.alt ?? "" })) : [empty(), empty(), empty()]);
      setLoaded(true);
    }).catch(e => { if (active) setError(messageOf(e)); });
    return () => { active = false; };
  }, [id]);
  const [slides, setSlides] = useState<Slide[]>([empty(), empty(), empty()]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const put = (i: number, p: Partial<Slide>) => setSlides((old) => old.map((s, n) => i === n ? { ...s, ...p } : s));
  const working = useRef(false);
  const run = async (job: () => Promise<void>) => { if (working.current) return; working.current = true; setBusy(true); setError(""); try { await job(); } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(false); } };
  const render = async (s: Slide) => {
    if (!inst) throw Error("Institution details are still loading.");
    const photo = s.path ? await loadPicture(await fileUrl(s.path)) : null;
    return posterFile({ words: s.words, detail: s.detail, shape: "4:5", look: "orange", photo }, inst);
  };
  const saveDraft = async () => {
    const lines = [];
    for (const s of slides) {
      const m = await addMedia(await render(s), { width: 1080, height: 1350 });
      lines.push({ text: s.words, detail: s.detail, alt: s.alt, path: m.path, mediaId: m.id, ...(s.path ? { background: s.path } : {}) });
    }
    const p = await social<Post>("social_post_save", { p: { ...(saved ? { id: saved.id, version: saved.version } : {}), kind: "carousel", title: slides[0].words, body: caption, linkUrl, alt: slides[0].alt, mediaId: lines[0].mediaId, lines, people, permissionIds: permissions, platforms: places } }, true);
    setParams({ tab: "planner", open: p.id });
  };
  const exportSlides = async () => {
    if (!inst) throw Error("Institution details are still loading.");
    const files: Record<string, Uint8Array> = {};
    for (const [i, s] of slides.entries()) {
      const f = await render(s);
      files[`slide-${i + 1}.jpg`] = new Uint8Array(await f.arrayBuffer());
    }
    saveFile(new Blob([zipSync(files) as unknown as ArrayBuffer], { type: "application/zip" }), "SLIT-carousel.zip");
  };
  // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): load existing draft before editing.
  if (!loaded) return <Panel title="Carousel">{error || "Opening editor…"}</Panel>;
  // rule-policy: technical social 2027-01-02 owner (SOCIAL-CAROUSEL): do not edit already posted versions.
  const locked = saved?.status === "posting" || saved?.status === "posted";
  return <Panel title="Carousel slides" note="Save a Facebook or Instagram carousel to review and schedule in the planner. You can also export the images.">
    {params.get("blog") && !saved && <Btn kind="quiet" disabled={busy} onClick={()=>void run(async()=>{const src=await social<BlogSource>("cms_blog_source",{p_id:params.get("blog")});if((caption||slides.some(s=>s.words))&&!window.confirm("Replace the current slides with blog headings?"))return;setCaption(src.caption||src.title);setLinkUrl(src.link);setSlides([src.title,...src.headings,"Read the full article"].map(words=>({words,detail:"",alt:words})));setPeople(null);})}>Import blog headings</Btn>}
    {linkUrl && <label className="block text-sm">Tracked blog link<input className={input} value={linkUrl} disabled={busy||locked} onChange={e=>setLinkUrl(e.target.value)} /></label>}
    <label className="block font-semibold">Caption<textarea className={input} value={caption} disabled={busy || locked} onChange={e => setCaption(e.target.value)} /></label>
    <Btn kind="quiet" disabled={busy || locked || !caption.trim()} onClick={() => void run(async () => { const r = await invoke<{ body: string }>("social-maker", { action: "rewrite", words: { message: caption } }); setCaption(r.body); })}>Rewrite caption with AI</Btn>
    <div className="flex flex-wrap gap-3">{accounts.map(a => <label key={a.id}><input type="checkbox" disabled={busy || locked} checked={places.includes(a.platform)} onChange={e => setPlaces(p => e.target.checked ? [...new Set([...p, a.platform])] : p.filter(x => x !== a.platform))} /> {a.platform}: {a.name}</label>)}</div>
    {!accounts.length ? <p>Connect Facebook or Instagram in Accounts before scheduling.</p> : null}
    {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    <div className="space-y-4">{slides.map((s, i) => <div className="rounded-xl border p-3" key={i}>
      <label className="block font-semibold">Slide {i + 1} headline<input className={input} value={s.words} disabled={busy || locked} onChange={(e) => put(i, { words: e.target.value })} /></label>
      <label className="block text-sm">Supporting text<textarea className={input} rows={2} value={s.detail} disabled={busy || locked} onChange={(e) => put(i, { detail: e.target.value })} /></label>
      {/* // rule-policy: security social 2027-01-02 owner (SOCIAL-WORKSPACE): paid AI generation reserved for approvers. */}
      {role !== "writer" ? <Visual disabled={busy || locked} run={(job) => void run(job)} onImage={(path) => put(i, { path, alt: "" })} /> : null}
      <label className="block text-sm">Image description for accessibility<input className={input} value={s.alt} disabled={busy || locked} onChange={e => put(i, { alt: e.target.value })} /></label>
      {s.path ? <Thumb media={{ id: "", path: s.path, kind: "image", width: null, height: null, seconds: null }} className="h-36" whole /> : null}
      {s.path ? <p className="text-sm">Background added. <button type="button" disabled={busy || locked} onClick={() => put(i, { path: undefined, alt: "" })} className="underline">Remove</button></p> : null}
    </div>)}</div>
    <label className="block text-sm">Does this post show or name a student? <select className={input} disabled={busy || locked} value={people ?? ""} onChange={e => setPeople(e.target.value === "yes" ? "yes" : e.target.value === "none" ? "none" : null)}><option value="">Choose</option><option value="none">No</option><option value="yes">Yes</option></select></label>
    {people === "yes" && !locked ? <Permissions picked={permissions} onPick={setPermissions} /> : null}
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): fixed local renderer resource limit, no configurable policy. */}
    <div className="mt-3 flex gap-2"><Btn kind="quiet" disabled={busy || locked || slides.length >= 10} onClick={() => setSlides((s) => [...s, empty()])}>Add slide</Btn><Btn kind="quiet" disabled={busy || locked || slides.length <= 2} onClick={() => setSlides((s) => s.slice(0, -1))}>Remove last slide</Btn><Btn disabled={busy || !inst || slides.some((s) => !s.words.trim())} onClick={() => void run(exportSlides)}>{busy ? "Working…" : "Export slides ZIP"}</Btn></div>
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-CAROUSEL): save through existing draft and review flow. */}
    <Btn disabled={busy || locked || !inst || !caption.trim() || !places.length || !people || (people === "yes" && !permissions.length) || slides.some(s => !s.words.trim() || !s.alt.trim())} onClick={() => void run(saveDraft)}>Save draft and review</Btn>
  </Panel>;
}
