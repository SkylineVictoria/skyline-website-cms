// LOGI-DESIGN (owner 2026-12-25: "Yes build with Logi"): Logi is the one chat for AI design. A design screen that is open (the Document
// Studio AI Design Assistant, the Replace wizard's "Pick a design" step) registers itself here; while it is registered, what the admin types
// to Logi (and a design idea picture) goes to that screen's designer, and the new options appear on the screen behind Logi.
// rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): Logi talks to the design screen that is open; no configurable value.
import { useSyncExternalStore } from "react";

export interface DesignTarget {
  /** What is being designed, shown in Logi ("Header", "Letter of offer"). */
  label: string;
  /** Sends one message (and the picture, if any) to the designer; resolves with the designer's reply. */
  send: (text: string, picture: string | null) => Promise<string>;
  /** Quick messages offered as chips. */
  suggestions: string[];
  /** The first thing Logi says when the screen opens. */
  greeting: string;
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

