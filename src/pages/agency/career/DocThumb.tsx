import { useEffect, useRef, useState } from "react";
import type { CareerLetter, CareerMine } from "@/lib/careerProfile";
import { careerPdf, firstPage } from "@/lib/careerFiles";

/** CAREER-GUIDED step 3: the first page of the student's own resume or letter in one design, drawn once it comes into view. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): small pictures of the designs; no configurable value.
export default function DocThumb({ mine, design, colour, letter, width, label }: { mine: CareerMine; design: string; colour?: string; letter?: CareerLetter; width: number; label: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const [picture, setPicture] = useState("");
  const [failed, setFailed] = useState(false);
  const { profile, skyline } = mine;
  useEffect(() => {
    if (!box.current) return;
    const watch = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setSeen(true); watch.disconnect(); } }, { rootMargin: "200px" });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let on = true;
    setFailed(false);
    firstPage(() => careerPdf(profile, skyline, { design, colour, letter }), Math.round(width * Math.min(2.5, window.devicePixelRatio || 1))).then((p) => { if (on) setPicture(p); }).catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [seen, profile, skyline, design, colour, letter, width]);
  return <span ref={box} className="block shrink-0 overflow-hidden rounded-md bg-white shadow ring-1 ring-background-300" style={{ width, aspectRatio: "210 / 297" }}>
    {picture ? <img src={picture} alt={`${label} design`} className="block h-full w-full" /> : <span className={`flex h-full w-full items-center justify-center p-2 text-center text-xs text-foreground-600 ${failed ? "" : "animate-pulse bg-background-100"}`}>{failed ? label : ""}</span>}</span>;
}
