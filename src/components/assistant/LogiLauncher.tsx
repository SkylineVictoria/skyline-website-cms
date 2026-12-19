// LOGI-DRAG (owner 2026-12-18): Logi's button can be dragged anywhere and snaps to the nearest screen edge; its place and whether it is
// minimised are kept per signed-in person (this browser); it steps aside along its edge so it never sits on top of a page's own button,
// link or field (checked again after scrolling, resizing and screen changes). A short drag is a drag, a tap opens Logi.
// rule-policy: technical logi-drag 2026-12-18 owner (LOGI-DRAG): where the button sits on the screen; no configurable value.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

type Edge = "left" | "right" | "top" | "bottom";
interface Place { edge: Edge; offset: number; min: boolean }
/** PHONE-APP (owner 2026-12-19): the visible width. On a phone window.innerWidth grows with a page that is momentarily too wide, which put the
 *  button off the screen and made the whole page scroll sideways; the document's client width is the screen's. */
const viewW = () => document.documentElement.clientWidth || window.innerWidth;
const GAP = 16; // distance from the screen edge (px)
const STEP = 12; // how far the button steps along its edge to find a free spot
const INTERACTIVE = "button, a[href], input, select, textarea, label, summary, [role=button], [role=tab], [role=link], [role=checkbox], [role=switch], [role=combobox], [contenteditable=true]";

const keyFor = (user: string) => `logi-launcher:${user}`;
function readPlace(user: string): Place | null {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(user)) ?? "null") as Place | null;
    return v && ["left", "right", "top", "bottom"].includes(v.edge) && Number.isFinite(v.offset) ? { edge: v.edge, offset: v.offset, min: Boolean(v.min) } : null;
  } catch { return null; }
}
function savePlace(user: string, p: Place) { try { localStorage.setItem(keyFor(user), JSON.stringify(p)); } catch { /* private mode: not kept */ } }

/** The fixed-position style of the button for a place, its size w x h. */
function styleFor(p: Place, w: number, h: number): CSSProperties {
  const vw = viewW(), vh = window.innerHeight;
  const gap = p.min ? 0 : GAP;
  if (p.edge === "left" || p.edge === "right") {
    const top = Math.min(Math.max(GAP, p.offset), Math.max(GAP, vh - h - GAP));
    return p.edge === "left" ? { left: gap, top } : { right: gap, top };
  }
  const left = Math.min(Math.max(GAP, p.offset), Math.max(GAP, vw - w - GAP));
  return p.edge === "top" ? { top: gap, left } : { bottom: gap, left };
}
function rectFor(p: Place, w: number, h: number) {
  const s = styleFor(p, w, h); const vw = viewW(), vh = window.innerHeight;
  const left = s.left != null ? Number(s.left) : vw - Number(s.right) - w;
  const top = s.top != null ? Number(s.top) : vh - Number(s.bottom) - h;
  return { left, top, right: left + w, bottom: top + h };
}
/** True when something the person can click or type into lies under the rectangle (the launcher itself and Logi's drawer aside). */
function coversSomething(r: { left: number; top: number; right: number; bottom: number }, self: HTMLElement | null) {
  const xs = [r.left + 3, (r.left + r.right) / 2, r.right - 3], ys = [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3];
  for (const x of xs) for (const y of ys) {
    if (x < 0 || y < 0 || x >= viewW() || y >= window.innerHeight) continue;
    for (const el of document.elementsFromPoint(x, y)) {
      if (self && self.contains(el)) continue;
      if (el instanceof HTMLElement && el.closest(INTERACTIVE)) return true;
    }
  }
  return false;
}
/** The nearest spot along the same edge (from the preferred one outwards) where the button covers nothing; the preferred one if none is free. */
function freeSpot(p: Place, w: number, h: number, self: HTMLElement | null): Place {
  const span = p.edge === "left" || p.edge === "right" ? window.innerHeight - h - 2 * GAP : viewW() - w - 2 * GAP;
  const start = Math.min(Math.max(GAP, p.offset), GAP + Math.max(0, span));
  for (let d = 0; d <= span; d += STEP) {
    for (const o of d === 0 ? [start] : [start - d, start + d]) {
      if (o < GAP || o > GAP + span) continue;
      const c = { ...p, offset: o };
      if (!coversSomething(rectFor(c, w, h), self)) return c;
    }
  }
  return { ...p, offset: start };
}

export default function LogiLauncher({ label, raised, onOpen, children }: { label: string; raised: boolean; onOpen: () => void; children: ReactNode }) {
  const [user, setUser] = useState("anon");
  const [pref, setPref] = useState<Place | null>(null); // where the person put it
  const [shown, setShown] = useState<Place | null>(null); // where it is shown (stepped aside when needed)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => { if (live) setUser(data.session?.user?.id ?? "anon"); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const fallback: Place = { edge: "right", offset: window.innerHeight - (raised ? 160 : 80) - 48, min: false };
    setPref(readPlace(user) ?? fallback);
  }, [user, raised]);

  const size = () => { const r = wrap.current?.getBoundingClientRect(); return { w: r?.width || 120, h: r?.height || 48 }; };
  const place = useCallback(() => {
    if (!pref) return;
    const { w, h } = size();
    setShown(freeSpot(pref, w, h, wrap.current));
  }, [pref]);
  useLayoutEffect(() => { place(); }, [place]);
  useEffect(() => {
    let t = 0;
    const later = () => { window.clearTimeout(t); t = window.setTimeout(place, 250); };
    window.addEventListener("resize", later); window.addEventListener("scroll", later, true);
    const mo = new MutationObserver(later); mo.observe(document.body, { childList: true, subtree: true });
    return () => { window.clearTimeout(t); window.removeEventListener("resize", later); window.removeEventListener("scroll", later, true); mo.disconnect(); };
  }, [place]);

  const keep = (p: Place) => { setPref(p); savePlace(user, p); };
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = wrap.current!.getBoundingClientRect();
    start.current = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = start.current; if (!s) return;
    if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
    s.moved = true;
    setDrag({ x: e.clientX - s.dx, y: e.clientY - s.dy });
  };
  const up = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = start.current; start.current = null;
    if (!s) return;
    if (!s.moved) { onOpen(); return; }
    e.preventDefault();
    const { w, h } = size(); const vw = viewW(), vh = window.innerHeight;
    const x = e.clientX - s.dx, y = e.clientY - s.dy;
    const dist: [Edge, number][] = [["left", x], ["right", vw - (x + w)], ["top", y], ["bottom", vh - (y + h)]];
    const edge = dist.sort((a, b) => a[1] - b[1])[0][0];
    setDrag(null);
    keep({ edge, offset: edge === "left" || edge === "right" ? y : x, min: pref?.min ?? false });
  };
  const toggleMin = () => { if (pref) keep({ ...pref, min: !pref.min }); };

  const p = shown ?? pref;
  if (!p) return null;
  const { w, h } = size();
  const style: CSSProperties = drag ? { left: drag.x, top: drag.y } : styleFor(p, w, h);
  const vertical = p.edge === "left" || p.edge === "right";
  if (p.min && !drag) {
    const round = p.edge === "right" ? "rounded-l-full" : p.edge === "left" ? "rounded-r-full" : p.edge === "top" ? "rounded-b-full" : "rounded-t-full";
    return <div ref={wrap} className="fixed z-30" style={style} data-testid="assistant-launcher" data-edge={p.edge} data-min="true">
      <button type="button" onClick={toggleMin} aria-label={`Show ${label}, the assistant`} title={`Show ${label}`} data-testid="assistant-restore"
        className={`inline-flex items-center justify-center bg-gradient-to-br from-primary-500 to-primary-700 text-white shadow-lg ${round} ${vertical ? "h-12 w-7" : "h-7 w-12"}`}>
        <i className="ri-robot-2-line text-base" aria-hidden="true" /></button>
    </div>;
  }
  return <div ref={wrap} className={`group fixed z-30 ${drag ? "cursor-grabbing select-none" : ""}`} style={style} data-testid="assistant-launcher" data-edge={p.edge} data-min="false">
    <button type="button" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDrag(null); }}
      onClick={(e) => { if (e.detail === 0) onOpen(); /* keyboard or screen reader */ }}
      aria-label={`Open ${label}, the assistant (drag to move)`} title="Drag to move" data-testid="assistant-open"
      className={`touch-none ${drag ? "cursor-grabbing" : "cursor-grab"} inline-flex min-h-[48px] items-center gap-2 rounded-full bg-gradient-to-br from-primary-500 to-primary-700 py-1.5 pl-1.5 pr-4 text-sm font-semibold text-white shadow-lg ring-4 ring-white/70 transition hover:shadow-xl hover:brightness-105`}>
      {children}
    </button>
    <button type="button" onClick={toggleMin} aria-label={`Minimise ${label}`} title="Minimise" data-testid="assistant-minimise"
      className="absolute -right-1 -top-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-background-300 bg-white text-xs text-foreground-600 opacity-0 shadow transition-opacity hover:text-foreground-900 focus:opacity-100 group-hover:opacity-100">
      <i className="ri-subtract-line" aria-hidden="true" /></button>
  </div>;
}
