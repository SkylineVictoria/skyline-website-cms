import { useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { useInstitution } from "@/lib/digitalId";
import { Select } from "@/pages/admin/components/ui";
import { invoke, messageOf } from "./api";
import type { Draft } from "./askMeFlow";
import { Btn, input, LOOKS, Note } from "./kit";
import { keepPost, type Topic } from "./libraryModel";
import type { PlatformId } from "./model";
import { PosterView } from "./Preview";

/** Let AI write them: one post at a time. A person keeps it, skips it, or asks for other words. */
const PAINT = ["orange", "charcoal", "teal", "white"] as const;
export default function LibraryAi({ topics, topicId, seen, places, onClose }: { topics: Topic[]; topicId: string; seen: string[]; places: PlatformId[]; onClose: () => void }) {
  const inst = useInstitution(), [topic, setTopic] = useState(topicId), [about, setAbout] = useState(""), [d, setD] = useState<Draft | null>(null), [busy, setBusy] = useState(""), [error, setError] = useState(""), [kept, setKept] = useState(0), all = useRef(seen.slice(0, 40)), id = useRef(""), n = useRef(0), working = useRef(false);
  const [quantity, setQuantity] = useState(1), [queue, setQueue] = useState<Draft[]>([]), [batch, setBatch] = useState(false);
  const name = topics.find((t) => t.id === topic)?.name ?? "", look = PAINT[n.current % 4];
  const run = async (what: string, f: () => Promise<void>) => { if (working.current) return; working.current = true; setBusy(what); setError(""); try { await f(); } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(""); } };
  const write = async (again?: Draft) => { const r = await invoke<{ draft: Draft }>("social-maker", again ? { action: "change", how: "different", words: { topic: name, about, draft: again } } : { action: "library", words: { topic: name, about, seen: all.current } }); if (!again) { n.current++; id.current = crypto.randomUUID(); } all.current = [r.draft.big, ...all.current].slice(0, 40); setD(r.draft); };
  const advance = () => { const next = queue[0]; if (next) { setD(next); setQueue(q => q.slice(1)); n.current++; id.current = crypto.randomUUID(); } else { setD(null); setBatch(false); } };
  const start = () => run("start", async () => {
    if (quantity === 1) { await write(); return; }
    setBatch(true); const made: Draft[] = [];
    try {
      for (let i = 0; i < quantity; i++) {
        setBusy(`Writing ${i + 1} of ${quantity}`);
        const r = await invoke<{ draft: Draft }>("social-maker", { action: "library", words: { topic: name, about, seen: all.current } });
        all.current = [r.draft.big, ...all.current].slice(0, 40); made.push(r.draft);
      }
    } finally {
      if (made.length) { n.current++; id.current = crypto.randomUUID(); setD(made[0]); setQueue(made.slice(1)); }
      else setBatch(false);
    }
  });
  const keep = () => run("keep", async () => { if (!d) return; await keepPost({ id: id.current, topicId: topic, reuse: "again", stop: "never", stopOn: null, stopTimes: null, post: { title: d.big, body: d.body, bigWords: d.big, alt: d.alt, courseId: null, linkUrl: null, people: "none", permissionIds: [], platforms: places, lines: [], look } }, inst, null); setKept((x) => x + 1); if (batch) advance(); else { setD(null); await write(); } });
  return <Drawer title="Let AI write them" width="narrow" testId="library-ai" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-base text-[#23282D]">
    <label className="block text-sm font-semibold">Topic<Select value={topic} disabled={!!busy || batch} onChange={(e) => { setTopic(e.target.value); setD(null); }} aria-label="Topic">{topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <label className="block text-sm font-semibold">What about?<input className={input} maxLength={300} disabled={!!busy || batch} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="You can leave this empty" data-testid="ai-about" /></label>
    {!d ? <label className="block text-sm font-semibold">Number of drafts<Select value={String(quantity)} disabled={!!busy} onChange={e => setQuantity(Number(e.target.value))}>{[1, 3, 5, 10].map(n => <option key={n} value={n}>{n}</option>)}</Select><span className="block text-sm font-normal">Each draft uses the existing AI service and must be reviewed before keeping it.</span></label> : batch ? <Note>{queue.length + 1} drafts left to review.</Note> : null}
    {kept ? <Note>{kept} {kept === 1 ? "post is" : "posts are"} in the Library.</Note> : null}{error ? <Note bad>{error}</Note> : null}
    {d ? <><div className="mx-auto max-w-[260px] overflow-hidden rounded-xl"><PosterView poster={{ words: d.big, look, shape: "4:5" }} inst={inst} /></div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <label className="block text-sm font-semibold">Big words<input className={input} maxLength={70} disabled={!!busy} value={d.big} onChange={(e) => setD({ ...d, big: e.target.value, alt: `A picture with the words: ${e.target.value}` })} data-testid="ai-big" /></label>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <label className="block text-sm font-semibold">Message<textarea rows={6} className={input} maxLength={3000} disabled={!!busy} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} data-testid="ai-body" /></label>
      {/\[[^\]]*\]/.test(d.big + d.body) ? <p className="m-0 text-sm font-semibold">It is not used until every [gap] is filled in.</p> : null}
      <div className="grid grid-cols-2 gap-2"><Btn disabled={!!busy || !d.body.trim() || !inst} data-testid="ai-keep" onClick={() => void keep()}>{busy === "keep" ? "Keeping…" : "Keep"}</Btn><Btn kind="quiet" disabled={!!busy} data-testid="ai-skip" onClick={() => batch ? advance() : void run("skip", () => write())}>{busy === "skip" ? "Writing…" : "Skip"}</Btn><Btn kind="quiet" className="col-span-2" disabled={!!busy} data-testid="ai-again" onClick={() => void run("again", () => write(d))}>{busy === "again" ? "Writing…" : "Write it another way"}</Btn></div>
      <span className="sr-only">{LOOKS[look].label}</span></>
      : <Btn className="w-full" icon="ri-magic-line" disabled={!!busy} data-testid="ai-start" onClick={() => void start()}>{busy || (quantity === 1 ? "Write one" : `Generate ${quantity} drafts`)}</Btn>}
  </div></Drawer>;
}
