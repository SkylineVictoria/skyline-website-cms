import Visual from "./Visual";
import { useEffect, useRef, useState } from "react";
import type { Institution } from "@/lib/digitalId";
import { logoOf } from "@/lib/socialPoster";
import { drawFrame, FILM, filmSeconds, type Film } from "@/lib/socialVideo";
import { Btn, input } from "./kit";
import { putFile, videoSize, type Line } from "./model";

/** A phone that plays the video as it will be saved. still = stop, because the video is being made. */
export function FilmView({ film, inst, still = false }: { film: Film; inst: Institution | null; still?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null), at = useRef(0), [on, setOn] = useState(false), long = filmSeconds(film), playing = on && !still;
  useEffect(() => {
    let live = true, raf = 0, last = 0, part = -1;
    const stop = () => film.scenes.forEach((s) => s.clip?.pause());
    const draw = (logo: HTMLImageElement | null) => { if (ref.current) drawFrame(ref.current, film, at.current, inst, logo); };
    void Promise.all([logoOf(inst), document.fonts.load("800 60px Sora").catch(() => null), document.fonts.load("600 30px Inter").catch(() => null)]).then(([logo]) => {
      if (!live) return; draw(logo); if (!playing) return;
      const turn = (now: number) => { if (!live) return; at.current += last ? (now - last) / 1000 : 0; last = now;
        if (at.current >= long) { at.current = 0; draw(logo); setOn(false); return; }
        const i = Math.floor(at.current / FILM.seconds); if (i !== part) { stop(); part = i; const c = film.scenes[i]?.clip; if (c) { c.currentTime = 0; void c.play().catch(() => undefined); } }
        draw(logo); raf = requestAnimationFrame(turn); };
      raf = requestAnimationFrame(turn); });
    return () => { live = false; cancelAnimationFrame(raf); if (playing) stop(); };
  }, [film, inst, playing, long]);
  return <div className="relative mx-auto w-full max-w-[280px] overflow-hidden rounded-[28px] border-[6px] border-[#23282D]" data-testid="film"><canvas ref={ref} role="img" aria-label={`Video: ${film.scenes.map((s) => s.text).filter(Boolean).join(". ") || "no words yet"}`} style={{ aspectRatio: `${FILM.w} / ${FILM.h}` }} className="block w-full" />
    <button type="button" disabled={still} aria-label={playing ? "Stop" : "Play"} data-testid="film-play" onClick={() => { if (!on) at.current = 0; setOn(!on); }} className="absolute bottom-3 left-1/2 flex h-14 w-14 -translate-x-1/2 items-center justify-center rounded-full border-2 border-white bg-[#23282D] text-3xl text-white disabled:opacity-50"><i className={playing ? "ri-stop-fill" : "ri-play-fill"} aria-hidden="true" /></button></div>;
}

const fileButton = "inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#8A9097] px-3 text-sm font-semibold focus-within:outline focus-within:outline-2";
/** The lines of a Short: words, and a photo or a clip for each. */
export function FilmLines({ lines, set, busy, add, allowAI }: { allowAI?: boolean; lines: Line[]; set: (l: Line[]) => void; busy: string; add: (name: string, f: () => Promise<void>) => void }) {
  const now = useRef(lines); now.current = lines;
  const put = (i: number, p: Partial<Line>) => set(now.current.map((l, n) => (n === i ? { ...l, ...p } : l)));
  const file = (i: number, f: File | undefined) => { if (f) add(`line-${i}`, async () => { const kind = f.type.startsWith("video") ? "video" as const : "image" as const; if (kind === "video") await videoSize(f); put(i, { path: await putFile(f, "media"), kind }); }); };
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return <ol className="m-0 list-none space-y-4 p-0">{lines.map((l, i) => <li key={i}><label className="block text-sm font-semibold">Line {i + 1}<input className={input} maxLength={60} value={l.text} placeholder={["Check your oil", "Pull the stick, wipe it, look", "Ask us a question", "Call us"][i]} onChange={(e) => put(i, { text: e.target.value })} data-testid={`line-${i}`} /></label>
    <div className="mt-2 flex flex-wrap items-center gap-2"><label className={fileButton}><i className={l.path ? l.kind === "video" ? "ri-film-line" : "ri-image-line" : "ri-image-add-line"} aria-hidden="true" />{busy === `line-${i}` ? "Adding…" : l.path ? l.kind === "video" ? "Change the clip" : "Change the photo" : "Add a photo or clip"}<input type="file" className="sr-only" accept="image/jpeg,image/png,video/mp4" disabled={!!busy} data-testid={`line-file-${i}`} onChange={(e) => { file(i, e.target.files?.[0]); e.target.value = ""; }} /></label>
      {/* // rule-policy: security social 2027-01-02 owner (SOCIAL-WORKSPACE): paid generation is available only to approvers or admins. */}
      {l.path ? <Btn kind="quiet" data-testid={`line-out-${i}`} onClick={() => put(i, { path: undefined, kind: undefined })}>Take it out</Btn> : null}</div>{allowAI ? <Visual disabled={!!busy} run={(job) => add(`ai-line-${i}`, job)} onImage={(path) => put(i, { path, kind: "image" })} onVideo={(path) => put(i, { path, kind: "video" })} /> : null}</li>)}</ol>;
}
