import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { VIEW_LABELS, clearViewAs, onViewedAttempt, readViewAs, returnToAdmin, switchView, type ViewAsState, type ViewKind } from "@/lib/viewAs";
import { markAccessAs, markingPath, type MarkAccess } from "@/lib/assessment/markAccess";
import SearchableSelect from "@/components/ui/SearchableSelect";

/** Shown on every page while an administrator is looking at a workspace as its test account: says so, and offers the way back. */
// VIEW-AS-MOVABLE (owner 2026-12-11: "make admin view at bottom movable"): the bar is dragged by its handle (or moved with the arrow keys
// on it) and stays where it was left in this browser.
const PLACE_KEY = "skyline-view-as-place";
type Place = { x: number; y: number };
const readPlace = (): Place => {
  try { const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null"); if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return p; } catch { /* no storage */ }
  return { x: 0, y: 0 };
};
const savePlace = (p: Place) => { try { localStorage.setItem(PLACE_KEY, JSON.stringify(p)); } catch { /* no storage */ } };

export default function ViewAsBanner() {
  const [state, setState] = useState<ViewAsState | null>(null);
  const [place, setPlace] = useState<Place>(readPlace);
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; startY: number; from: Place } | null>(null);
  // rule-policy: technical view-as-movable 2026-12-11 owner (VIEW-AS-MOVABLE): screen-edge limits of the movable bar; no configurable value.
  // Keeps the whole bar on screen (its resting spot is centred, 12px from the bottom).
  const clamp = (p: Place): Place => {
    const el = barRef.current;
    if (!el) return p;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    // rule-policy: technical view-as-movable 2026-12-11 owner (VIEW-AS-MOVABLE): screen-edge limits of the movable bar; no configurable value.
    const maxX = Math.max(0, (vw - w) / 2), maxUp = Math.max(0, vh - h - 24);
    // rule-policy: technical view-as-movable 2026-12-11 owner (VIEW-AS-MOVABLE): screen-edge limits of the movable bar; no configurable value.
    return { x: Math.min(maxX, Math.max(-maxX, p.x)), y: Math.min(0, Math.max(-maxUp, p.y)) };
  };
  const onDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startX: e.clientX, startY: e.clientY, from: place };
  };
  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d) setPlace(clamp({ x: d.from.x + e.clientX - d.startX, y: d.from.y + e.clientY - d.startY }));
  };
  const onUp = () => { if (drag.current) { drag.current = null; setPlace((p) => { savePlace(p); return p; }); } };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    // rule-policy: technical view-as-movable 2026-12-11 owner (VIEW-AS-MOVABLE): arrow-key step of the movable bar; no configurable value.
    const step = e.shiftKey ? 80 : 20;
    const by: Record<string, Place> = { ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step }, ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 } };
    const m = by[e.key];
    if (!m) return;
    e.preventDefault();
    setPlace((p) => { const n = clamp({ x: p.x + m.x, y: p.y + m.y }); savePlace(n); return n; });
  };
  useEffect(() => {
    const fit = () => setPlace((p) => clamp(p));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const check = async () => {
      const v = readViewAs();
      if (!v || !v.testUserId) { if (active) setState(null); return; }
      const { data: { session } } = await supabase.auth.getSession();
      // Signed out, or signed in as anyone but the test account: the kept admin session must not stay around.
      if (!session || session.user.id !== v.testUserId) { clearViewAs(); if (active) setState(null); return; }
      if (active) setState(v);
    };
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") { clearViewAs(); setState(null); } else void check();
    });
    const onStorage = () => void check();
    window.addEventListener("storage", onStorage);
    return () => { active = false; sub.subscription.unsubscribe(); window.removeEventListener("storage", onStorage); };
  }, []);

  // MARK-FROM-ADMIN (owner 2026-12-02): on a student's submitted attempt, "Mark this submission" goes Back to admin and opens it in
  // marking; asked with the admin's kept session, so it shows only when the admin could mark it (else the reason).
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [mark, setMark] = useState<MarkAccess | null>(null);
  useEffect(() => onViewedAttempt(setAttemptId), []);
  useEffect(() => {
    let off = false; setMark(null);
    if (state && attemptId) void markAccessAs(attemptId, state.access).then((a) => { if (!off) setMark(a); });
    return () => { off = true; };
  }, [state, attemptId]);

  if (!state) return null;
  const shift = { transform: `translate(${place.x}px, ${place.y}px)` };
  const run =(job: () => Promise<void>) => { setBusy(true); setError(""); void job().catch((e) => { setError(e instanceof Error ? e.message : "That did not work. Try again."); setBusy(false); }); };
  return (
    // rule-policy: technical view-as-movable 2026-12-11 owner (VIEW-AS-MOVABLE): the bar's resting spot (centred, 12px from the bottom); no configurable value.
    <div ref={barRef} role="status" data-testid="view-as-banner" style={shift} className="fixed inset-x-0 bottom-3 z-[1000] mx-auto flex w-fit max-w-[95vw] flex-wrap items-center gap-2 rounded-full border border-primary-300 bg-foreground-950 px-4 py-2 text-sm text-background-50 shadow-lg">
      <button type="button" data-testid="view-as-move" aria-label="Move this bar (drag, or use the arrow keys)" title="Drag to move"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
        className="-ml-2 cursor-grab touch-none rounded-full px-1 text-base text-background-50/80 hover:text-background-50 active:cursor-grabbing">
        <i className="ri-draggable" aria-hidden="true" />
      </button>
      <i className="ri-eye-line" aria-hidden="true" />
      <span>{state.personName ? <>Signed in as <b>{state.personName}</b> ({VIEW_LABELS[state.kind].toLowerCase()})</> : <>Viewing as <b>Test {VIEW_LABELS[state.kind]}</b></>}</span>
      {/* // rule-policy: technical view-as-guard VIEW-AS-GUARD (owner 2026-12-01): says what Switch view refuses (the database enforces it); no value of its own. */}
      <span className="text-xs text-background-50/80" data-testid="view-as-blocked">Signing, marking, sign-off and office use are blocked here.</span>
      <label className="sr-only" htmlFor="view-as-switch">Switch view</label>
      <SearchableSelect id="view-as-switch" disabled={busy} value={state.personName ? "" : state.kind} onChange={(e) => run(() => switchView(e.target.value as ViewKind))}
        className="rounded-md border border-background-50/30 bg-foreground-900 px-2 py-1 text-sm text-background-50">
        {state.personName ? <option value="" disabled>Switch to a test account…</option> : null}
        {(Object.keys(VIEW_LABELS) as ViewKind[]).map((k) => <option key={k} value={k}>Test {VIEW_LABELS[k].toLowerCase()}</option>)}
      </SearchableSelect>
      <button type="button" disabled={busy} onClick={() => run(returnToAdmin)} className="rounded-md bg-primary-500 px-3 py-1 font-semibold text-background-50 hover:bg-primary-600 disabled:opacity-60">
        {busy ? "Switching…" : "Back to admin"}
      </button>
      {attemptId && mark && mark.kind !== "no" ? <button type="button" disabled={busy} data-testid="view-as-mark" onClick={() => run(() => returnToAdmin(markingPath(attemptId)))}
        className="rounded-md border border-background-50/40 px-3 py-1 font-semibold text-background-50 hover:bg-foreground-900 disabled:opacity-60">Mark this submission</button> : null}
      {attemptId && mark?.kind === "no" ? <span className="basis-full text-center text-xs text-background-50/80" data-testid="view-as-mark-reason">{mark.message}</span> : null}
      {error ? <span className="basis-full text-center text-xs text-primary-200">{error}</span> : null}
    </div>
  );
}
