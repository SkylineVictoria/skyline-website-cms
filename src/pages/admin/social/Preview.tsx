import { useEffect, useRef, useState } from "react";
import type { Institution } from "@/lib/digitalId";
import { drawPoster, logoOf, SHAPES, type Poster } from "@/lib/socialPoster";
import { platform, type PlatformId } from "./model";

/** The poster as it will be saved, drawn live. */
export function PosterView({ poster, inst, className = "" }: { poster: Poster; inst: Institution | null; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { let live = true; void Promise.all([logoOf(inst), document.fonts.load("800 60px Sora").catch(() => null), document.fonts.load("600 30px Inter").catch(() => null)]).then(([logo]) => { if (live && ref.current) drawPoster(ref.current, poster, inst, logo); }); return () => { live = false; }; }, [poster, inst]);
  const s = SHAPES[poster.shape]; return <canvas ref={ref} role="img" aria-label={poster.words || "Picture"} style={{ aspectRatio: `${s.w} / ${s.h}` }} className={`block w-full ${className}`} />;
}
export type Shown = { poster?: Poster; video?: string; image?: string };
function Pic({ media, inst }: { media: Shown | null; inst: Institution | null }) {
  if (media?.poster) return <PosterView poster={media.poster} inst={inst} />;
  if (media?.video) return <video src={media.video} controls playsInline className="block max-h-[480px] w-full bg-black" />;
  return media?.image ? <img src={media.image} alt="" className="block w-full" /> : null;
}
/** One platform's own shape: who posts, where the words sit, what is cut off. */
export default function Preview({ id, account, text, media, inst, changed, onChange, own }: { id: PlatformId; account: string; text: string; media: Shown | null; inst: Institution | null; own?: string; changed: boolean; onChange?: (text: string | null) => void }) {
  const p = platform(id), [open, setOpen] = useState(false), [more, setMore] = useState(false), under = id === "instagram" || id === "youtube" || id === "tiktok", cut = id === "instagram" ? 125 : id === "linkedin" ? 210 : id === "facebook" ? 400 : 9999;
  const words = <p className="m-0 whitespace-pre-wrap break-words px-3 py-2 text-[15px]">{under && id === "instagram" ? <b>{account} </b> : null}{more || text.length <= cut ? text || "Your words show here." : <>{text.slice(0, cut)}… <button type="button" className="text-[#55595E]" onClick={() => setMore(true)}>more</button></>}</p>;
  return <article className="overflow-hidden rounded-[20px] bg-white" data-testid={`preview-${id}`}>
    <header className="flex items-center gap-2 px-3 py-2"><span className="flex h-9 w-9 items-center justify-center rounded-full text-lg text-white" style={{ background: p.color }}><i className={p.icon} aria-hidden="true" /></span><span className="leading-tight"><b className="block text-sm">{account}</b><small className="text-[#55595E]">{p.label}</small></span>
      <span className={`ml-auto text-xs ${text.length > p.max ? "font-bold text-red-700" : "text-[#55595E]"}`}>{text.length} / {p.max}</span></header>
    {under ? null : words}<Pic media={media} inst={inst} />
    {id === "instagram" ? <p className="m-0 flex gap-4 px-3 pt-2 text-2xl" aria-hidden="true"><i className="ri-heart-line" /><i className="ri-chat-1-line" /><i className="ri-send-plane-line" /></p> : null}{under ? words : null}
    {onChange ? <footer className="border-t border-[#ECEEF0] p-2">{open || changed ? <label className="block text-sm font-semibold">Words for {p.label} only<textarea rows={4} className="mt-1 w-full rounded-xl border border-[#8A9097] p-2 text-base font-normal" value={own ?? ""} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="min-h-[40px] text-sm font-semibold underline" onClick={() => { onChange(null); setOpen(false); }}>Use the same words again</button></label> : <button type="button" className="min-h-[40px] w-full rounded-xl text-sm font-semibold hover:bg-[#ECEEF0]" onClick={() => setOpen(true)}>Change for this place only</button>}</footer> : null}
  </article>;
}
