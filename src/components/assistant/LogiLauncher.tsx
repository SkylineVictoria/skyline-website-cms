// LOGI-DRAG (owner 2026-12-18): Logi's button can be dragged anywhere and snaps to the nearest screen edge; its place and whether it is
// minimised are kept per signed-in person (this browser); it steps aside along its edge so it never sits on top of a page's own button,
// link or field (checked again after scrolling, resizing and screen changes). A short drag is a drag, a tap opens Logi.
// HR-SCREENS-FINISH (owner 2026-12-30: "must never cover a button or field"): every button, field and word near the button is measured (points were
// missed between them); while the page moves it hides as soon as something comes under it. In the CMS it has a place in the page header: always on a
// phone, and on a wide screen when it was dragged to the top (the header hid it there) or when nothing along its edge is free.
// rule-policy: technical logi-drag 2026-12-18 owner (LOGI-DRAG): where the button sits on the screen; no configurable value.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/pages/admin/lib/supabase";

type Edge = "left" | "right" | "top" | "bottom";
interface Place { edge: Edge; offset: number; min: boolean }
/** PHONE-APP (owner 2026-12-19): the visible width. On a phone window.innerWidth grows with a page that is momentarily too wide, which put the
 *  button off the screen and made the whole page scroll sideways; the document's client width is the screen's. */
const viewW = () => document.documentElement.clientWidth || window.innerWidth;
const GAP = 16; // distance from the screen edge (px)
const STEP = 12; // how far the button steps along its edge to find a free spot
const INTERACTIVE = "button, a[href], input, select, textarea, label, summary, [role=button], [role=tab], [role=link], [role=checkbox], [role=switch], [role=combobox], [contenteditable=true]";
// HR-PORTAL-TIDY (owner 2026-12-25: "the Logi button must never cover content"): a table or list marked as content counts as well. Where nothing along the
// edge is free, a small tab at the edge is shown instead; that is not kept as the person's choice, and it opens Logi at once.
const CONTENT = "table, .data-table-frame, [data-content], header, img, iframe, canvas";
const COVERED = `${INTERACTIVE}, ${CONTENT}`;
/** The place in the page header of the CMS (AdminLayout). */
const LOGI_DOCK = "logi-dock";
/** The small tab fits in the empty margin beside a page (24 px). */
const TAB = 24;

const keyFor = (user: string) => `logi-launcher:${user}`;
function readPlace(user: string): Place | null {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(user)) ?? "null") as Place | null;
    return v && ["left", "right", "top", "bottom"].includes(v.edge) && Number.isFinite(v.offset) ? { edge: v.edge, offset: v.offset, min: Boolean(v.min) } : null;
  } catch { return null; }
}
function savePlace(user: string, p: Place) { try { localStorage.setItem(keyFor(user), JSON.stringify(p)); } catch { /* private mode: not kept */ } }

const AIR = 6;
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
type Box = { left: number; top: number; right: number; bottom: number };
const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
/** Everything the person can click, type into or read inside the area (the launcher itself aside). */
function thingsIn(area: Box, self: HTMLElement | null): Box[] {
  const out: Box[] = [];
  const add = (el: Element) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && meets(b, area) ? b : null; };
  for (const el of document.querySelectorAll(COVERED)) {
    if (self?.contains(el)) continue;
    const b = add(el);
    if (b && el.checkVisibility({ visibilityProperty: true })) out.push(b);
  }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    if (!el || !node.textContent?.trim() || self?.contains(el)) continue;
    range.selectNodeContents(node);
    let near = false;
    for (const b of range.getClientRects()) if (b.width > 0 && meets(b, area)) { if (!near && !el.checkVisibility({ visibilityProperty: true })) break; near = true; out.push(b); }
  }
  return out;
}
const withAir = (r: Box, air: number): Box => ({ left: r.left - air, top: r.top - air, right: r.right + air, bottom: r.bottom + air });
/** The nearest spot along the same edge (from the preferred one outwards) where the button covers nothing; none when nothing is free. */
function freeSpot(p: Place, w: number, h: number, self: HTMLElement | null): Place | null {
  const side = p.edge === "left" || p.edge === "right", air = p.min ? 0 : AIR; // a little air around it, so it does not touch a button either
  const span = side ? window.innerHeight - h - 2 * GAP : viewW() - w - 2 * GAP;
  const start = Math.min(Math.max(GAP, p.offset), GAP + Math.max(0, span));
  const first = rectFor({ ...p, offset: GAP }, w, h);
  const things = thingsIn(withAir(side ? { ...first, top: 0, bottom: window.innerHeight } : { ...first, left: 0, right: viewW() }, air), self);
  for (let d = 0; d <= span; d += STEP) {
    for (const o of d === 0 ? [start] : [start - d, start + d]) {
      if (o < GAP || o > GAP + span) continue;
      const c = { ...p, offset: o }, r = withAir(rectFor(c, w, h), air);
      if (!things.some((b) => meets(b, r))) return c;
    }
  }
  return null;
}

export default function LogiLauncher({ label, raised, onOpen, children }: { label: string; raised: boolean; onOpen: () => void; children: ReactNode }) {
  const [user, setUser] = useState("anon");
  const [pref, setPref] = useState<Place | null>(null); // where the person put it
  const [shown, setShown] = useState<Place | null>(null); // where it is shown (stepped aside when needed)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [dock, setDock] = useState<HTMLElement | null>(null); // shown in the page header instead
  const [away, setAway] = useState(false); // something came under it: hidden until it has a free spot again
  const wrap = useRef<HTMLDivElement>(null);
  const full = useRef({ w: 120, h: 48 });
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
    if (!pref || start.current?.moved) return;
    const slot = document.getElementById(LOGI_DOCK);
    const show = (spot: Place | null) => { setDock(spot ? null : slot); setShown(spot); setAway(false); };
    // rule-policy: technical hr-screens-finish 2026-12-30 owner (HR-SCREENS-FINISH): in the header on screens under 1024 px; layout only, no configurable value.
    if (slot && (viewW() < 1024 || pref.edge === "top")) { show(null); return; }
    // the full button is measured by its usual size, so the small tab grows back as soon as there is room
    const self = wrap.current;
    if (!pref.min) { const r = self?.dataset.min === "false" ? self.getBoundingClientRect() : null; if (r?.width) full.current = { w: r.width, h: r.height }; }
    const spot = pref.min ? null : freeSpot(pref, full.current.w, full.current.h, self);
    if (spot) { show(spot); return; }
    const tab: Place = { ...pref, min: true }, side = tab.edge === "left" || tab.edge === "right";
    show(freeSpot(tab, side ? TAB : 48, side ? 48 : TAB, self) ?? (slot ? null : tab));
  }, [pref]);
  useLayoutEffect(() => { place(); }, [place]);
  useEffect(() => {
    let settle = 0, frame = 0;
    // moving: look every frame whether something came under it. Still: find its spot again (at the latest after 200 ms, so a busy page cannot hold it up).
    const look = () => { frame = 0; const el = wrap.current; if (!el || el.dataset.docked === "true" || start.current?.moved) return; const r = el.getBoundingClientRect(); if (r.width && thingsIn(r, el).length) setAway(true); };
    const later = () => { if (!frame) frame = window.requestAnimationFrame(look); if (!settle) settle = window.setTimeout(() => { settle = 0; place(); }, 200); };
    const mine = (n: Node) => Boolean(wrap.current?.contains(n));
    const mo = new MutationObserver((list) => { if (list.some((m) => !mine(m.target))) later(); });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "open", "hidden"] });
    const ro = new ResizeObserver(later); ro.observe(document.body);
    const moved = (e: Event) => { if (!(e.target instanceof Node) || !mine(e.target)) later(); };
    window.addEventListener("resize", later);
    for (const name of ["scroll", "load", "transitionend", "animationend"]) window.addEventListener(name, moved, true);
    return () => { window.clearTimeout(settle); window.cancelAnimationFrame(frame); mo.disconnect(); ro.disconnect(); window.removeEventListener("resize", later); for (const name of ["scroll", "load", "transitionend", "animationend"]) window.removeEventListener(name, moved, true); };
  }, [place]);

  const keep = (p: Place) => { setPref(p); savePlace(user, p); };
  // followed on the window: the button leaves the header while it is dragged
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = wrap.current!.getBoundingClientRect(), docked = Boolean(dock), id = e.pointerId;
    const s = { x: e.clientX, y: e.clientY, dx: docked ? full.current.w / 2 : e.clientX - r.left, dy: docked ? full.current.h / 2 : e.clientY - r.top, moved: false };
    start.current = s;
    const stop = () => { start.current = null; setDrag(null); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", stop); };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id || (!s.moved && Math.hypot(m.clientX - s.x, m.clientY - s.y) < 6)) return;
      if (docked && viewW() < 1024) return; // on a phone its place is the header
      s.moved = true;
      setDrag({ x: m.clientX - s.dx, y: m.clientY - s.dy });
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== id) return;
      const moved = s.moved; stop();
      if (!moved) { if (Math.hypot(u.clientX - s.x, u.clientY - s.y) < 6) onOpen(); return; }
      const { w, h } = size(), vw = viewW(), vh = window.innerHeight, x = u.clientX - s.dx, y = u.clientY - s.dy;
      const dist: [Edge, number][] = [["left", x], ["right", vw - (x + w)], ["top", y], ["bottom", vh - (y + h)]];
      const edge = dist.sort((a, b) => a[1] - b[1])[0][0];
      keep({ edge, offset: edge === "left" || edge === "right" ? y : x, min: docked ? false : pref?.min ?? false });
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", stop);
  };
  const toggleMin = () => { if (pref) keep({ ...pref, min: !pref.min }); };

  if (dock && !drag) return createPortal(<div ref={wrap} data-testid="assistant-launcher" data-docked="true">
    <button type="button" onPointerDown={down} onClick={(e) => { if (e.detail === 0) onOpen(); /* keyboard or screen reader */ }} aria-label={`Open ${label}, the assistant`} title={label} data-testid="assistant-open"
      className="flex h-9 w-9 cursor-pointer touch-none items-center justify-center rounded-full bg-gradient-to-br from-primary-500 to-primary-700 text-white transition hover:brightness-105"><i className="ri-robot-2-line text-lg" aria-hidden="true" /></button>
  </div>, dock);
  const p = shown ?? pref;
  if (!p) return null;
  const { w, h } = size();
  const style: CSSProperties = drag ? { left: drag.x, top: drag.y } : { ...styleFor(p, w, h), ...(away ? { visibility: "hidden" } : {}) };
  const vertical = p.edge === "left" || p.edge === "right";
  if (p.min && !drag) {
    const round = p.edge === "right" ? "rounded-l-full" : p.edge === "left" ? "rounded-r-full" : p.edge === "top" ? "rounded-b-full" : "rounded-t-full";
    return <div ref={wrap} className="fixed z-30" style={style} data-testid="assistant-launcher" data-edge={p.edge} data-min="true" data-docked="false">
      <button type="button" onClick={pref?.min ? toggleMin : onOpen} aria-label={pref?.min ? `Show ${label}, the assistant` : `Open ${label}, the assistant`} title={pref?.min ? `Show ${label}` : `Open ${label}`} data-testid="assistant-restore"
        className={`inline-flex items-center justify-center bg-gradient-to-br from-primary-500 to-primary-700 text-white shadow-lg ${round} ${vertical ? "h-12 w-6" : "h-6 w-12"}`}>
        <i className="ri-robot-2-line text-base" aria-hidden="true" /></button>
    </div>;
  }
  return <div ref={wrap} className={`group fixed z-30 ${drag ? "cursor-grabbing select-none" : ""}`} style={style} data-testid="assistant-launcher" data-edge={p.edge} data-min="false" data-docked="false">
    <button type="button" onPointerDown={down}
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
