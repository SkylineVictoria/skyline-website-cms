// LOGI-DESIGN (owner 2026-12-25: "Yes build with Logi"): Logi is the one chat for AI design. A design screen that is open (the Document
// Studio AI Design Assistant, the Replace wizard's "Pick a design" step) registers itself here; while it is registered, what the admin types
// to Logi (and a design idea picture) goes to that screen's designer, and the new options appear on the screen behind Logi.
// rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): Logi talks to the design screen that is open; no configurable value.
import { useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import { onRules, ruleBool } from "@/lib/businessRules";

export interface DesignTarget {
  /** What is being designed, shown in Logi ("Header", "Letter of offer"). */
  label: string;
  /** Sends one message (and the picture, if any) to the designer; resolves with the designer's reply. */
  send: (text: string, picture: string | null) => Promise<string>;
  /** Quick messages offered as chips. */
  suggestions: string[];
  /** The first thing Logi says when the screen opens. */
  greeting: string;
  /** Logi opens by itself when the screen opens (default); false: only from the "Design with Logi" sign. */
  autoOpen?: boolean;
}

// LOGI-DESIGN-PLACES (owner 2026-12-25): every place where a design is made, each switched on or off by an Admin (Business rules).
export const LOGI_PLACES = {
  studio_assistant: "design.logi_studio_assistant",
  new_version: "design.logi_new_version",
  document_editor: "design.logi_document_editor",
  studio_template: "design.logi_studio_template",
} as const;
export type LogiPlace = keyof typeof LOGI_PLACES;
/** Whether Logi design is on for a place (on until an Admin turns it off); follows Business rules as they load or change. */
export function useLogiPlace(place: LogiPlace): boolean {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onRules(bump), []);
  return ruleBool(LOGI_PLACES[place], true);
}

let current: DesignTarget | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Registers the open design screen (a stable object: its functions read the screen's latest state); returns the function that removes it (only if it is still the one registered). */
export function registerDesignTarget(t: DesignTarget): () => void {
  current = t; emit();
  return () => { if (current === t) { current = null; emit(); } };
}
export function getDesignTarget(): DesignTarget | null { return current; }
export function useDesignTarget(): DesignTarget | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => null);
}
/** The width Logi takes beside the screen (0 when it is not beside it): the screen's own drawers move left by it. */
let beside = 0;
const besideListeners = new Set<() => void>();
export function setLogiBeside(px: number) { if (px !== beside) { beside = px; besideListeners.forEach((l) => l()); } }
export function useLogiBeside(): number {
  return useSyncExternalStore((l) => { besideListeners.add(l); return () => besideListeners.delete(l); }, () => beside, () => 0);
}
/** The style that moves a right-side panel left of Logi (nothing when Logi is not beside it). */
export const besideStyle = (px: number) => (px ? { right: px, width: `calc(100vw - ${px}px)` } : {});
/** Opens Logi (the assistant drawer) from anywhere. */
export function openLogi() { window.dispatchEvent(new Event("logi:open")); }

/** A design-idea picture made small enough to send (longest side 1400 px, JPEG): a data address. Refuses anything that is not a picture. */
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): a design-idea picture is PNG, JPEG or WebP up to 15 MB, sent at most 1400 px; display only.
export async function ideaPicture(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Upload a PNG, JPEG or WebP picture of your design idea.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That picture is larger than 15 MB. Upload a smaller one.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That picture could not be opened.")); i.src = url; });
    const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext("2d");
    if (!g) throw new Error("That picture could not be opened.");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}


/** A text the AI designer redesigns in place (the document template editor, Document Studio's template text). */
export interface TextDesign {
  on: boolean;
  label: string;
  html: string;
  apply: (html: string) => void;
  /** Sends the redesign request; resolves with the new text and the exact prompt. */
  redesign: (req: { html: string; ask: { instruction: string; earlier: string[]; changing: boolean }; picture: string | null }) => Promise<{ html: string; prompt?: string }>;
}
/**
 * LOGI-DESIGN-PLACES: Logi as the designer of a text being edited. Each message changes the layout of the text as asked (every detail and
 * variable is kept and checked by the server); the change goes into the editor, to be checked and saved as usual, and can be undone.
 * Registered only while the place is switched on; Logi opens from the "Design with Logi" sign, not by itself.
 */
export function useLogiTextDesign(t: TextDesign): { undo: (() => void) | null; lastPrompt: string } {
  const latest = useRef(t); latest.current = t;
  const earlier = useRef<string[]>([]);
  const before = useRef<string | null>(null);
  const [state, setState] = useReducer((_: { undo: boolean; prompt: string }, n: { undo: boolean; prompt: string }) => n, { undo: false, prompt: "" });
  useEffect(() => t.on ? registerDesignTarget({
    label: t.label, autoOpen: false,
    greeting: `I'm your designer for "${t.label}". Tell me how the layout should change (headings, tables, spacing, what should stand out), or upload a picture of a document you like. I change the text in the editor and keep every detail and variable; you check it and save as usual.`,
    suggestions: ["Clearer headings and sections", "Put the key details in a table", "More formal and official", "Simpler, more white space"],
    send: async (text, picture) => {
      const cur = latest.current;
      if (!cur.html.replace(/<[^>]+>/g, "").trim()) throw new Error("Write some text first: I change the layout of what is there.");
      const out = await cur.redesign({ html: cur.html, ask: { instruction: text.trim(), earlier: earlier.current.slice(-8), changing: true }, picture });
      earlier.current = [...earlier.current, text.trim()].filter(Boolean);
      before.current = cur.html;
      cur.apply(out.html);
      setState({ undo: true, prompt: out.prompt ?? "" });
      return "Done: the text in the editor now has the new layout. Check it, then save as usual (or Undo Logi's change beside the sign).";
    },
  }) : undefined, [t.on, t.label]);
  const undo = state.undo ? () => { if (before.current !== null) latest.current.apply(before.current); before.current = null; setState({ undo: false, prompt: state.prompt }); } : null;
  return { undo, lastPrompt: state.prompt };
}
