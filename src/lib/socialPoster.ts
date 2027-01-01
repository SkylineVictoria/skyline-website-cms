// SOCIAL (owner 2026-12-23): Skyline draws the poster in the browser, on the share cards' pattern (src/lib/shareCard.ts). The logo, name, RTO
// and CRICOS always come from Website Settings and are always on it; AI never draws and never writes them.
import type { Institution } from "./digitalId";
import { cardLines } from "./certificateShareCore";
import { ownColour } from "./ownColour";

export type Shape = "4:5" | "1:1" | "9:16" | "16:9";
export const SHAPES: Record<Shape, { w: number; h: number; label: string }> = { "4:5": { w: 1080, h: 1350, label: "Tall" }, "1:1": { w: 1080, h: 1080, label: "Square" }, "9:16": { w: 1080, h: 1920, label: "Story" }, "16:9": { w: 1600, h: 900, label: "Wide" } };
// The first colour and the stripes are the organisation's own colour (orange is the first organisation's).
const OWN = ownColour();
export const PAINT = {
  orange: { bg: OWN.bg, ink: OWN.ink, bar: OWN.light ? "#23282D" : "#FFFFFF", barInk: OWN.light ? "#FFFFFF" : "#23282D" }, charcoal: { bg: "#23282D", ink: "#FFFFFF", bar: OWN.light ? OWN.bg : "#FFFFFF", barInk: "#23282D" },
  white: { bg: "#FFFFFF", ink: "#23282D", bar: OWN.bg, barInk: OWN.ink }, teal: { bg: "#0F766E", ink: "#FFFFFF", bar: "#23282D", barInk: "#FFFFFF" },
};
export type PosterLook = keyof typeof PAINT;
type Drawable = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement;
export interface Poster { words: string; detail?: string; next?: string; look: PosterLook; shape: Shape; photo?: HTMLImageElement | HTMLCanvasElement | null }

export const loadPicture = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const img = new Image(); img.crossOrigin = "anonymous"; img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src;
});
const logos = new Map<string, Promise<HTMLImageElement | null>>();
/** Our logo, loaded once. */
export const logoOf = (inst: Institution | null) => { if (!inst?.logo) return Promise.resolve(null); let l = logos.get(inst.logo); if (!l) logos.set(inst.logo, l = loadPicture(inst.logo)); return l; };
/** Fills the box with the picture, cut evenly at the edges. */
export function cover(g: CanvasRenderingContext2D, img: Drawable, iw: number, ih: number, x: number, y: number, w: number, h: number) {
  const k = Math.max(w / iw, h / ih), sw = w / k, sh = h / k; g.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}
/** Writes words as large as they fit in the box; answers where they end. */
export function fitWords(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, max: number, min: number, weight = "800"): number {
  let size = max, lines: string[] = [];
  for (; size >= min; size -= 4) { g.font = `${weight} ${size}px Sora, Arial, sans-serif`; lines = cardLines(text, 99, (t) => g.measureText(t).width <= w); if (lines.length * size * 1.14 <= h && lines.every((l) => g.measureText(l).width <= w)) break; }
  lines.forEach((l, i) => g.fillText(l, x, y + size * (0.95 + i * 1.14), w)); return y + lines.length * size * 1.14;
}

export function drawPoster(cv: HTMLCanvasElement, p: Poster, inst: Institution | null, logo: HTMLImageElement | null) {
  const { w: W, h: H } = SHAPES[p.shape], c = PAINT[p.look], g = cv.getContext("2d")!, pad = Math.round(Math.min(W, H) * 0.07), wide = p.shape === "16:9"; cv.width = W; cv.height = H;
  const foot = Math.round(Math.min(W, H) * 0.13), top = H - foot, words = p.words.trim();
  g.fillStyle = c.bg; g.fillRect(0, 0, W, H); g.textBaseline = "alphabetic";
  let area = { x: pad, y: pad, w: W - pad * 2, h: top - pad * 2 };
  if (p.photo) {
    const box = !words ? [0, 0, W, top] : wide ? [W * 0.5, 0, W * 0.5, top] : [0, 0, W, top * 0.52]; cover(g, p.photo, p.photo.width, p.photo.height, box[0], box[1], box[2], box[3]);
    area = wide ? { x: pad, y: pad, w: W * 0.5 - pad * 2, h: top - pad * 2 } : { x: pad, y: top * 0.52 + pad * 0.6, w: W - pad * 2, h: top * 0.48 - pad * 1.1 };
  } else { g.fillStyle = c.bar; g.fillRect(pad, pad, W * 0.16, 14); area.y += 50; area.h -= 50; }
  if (words) {
    g.fillStyle = c.ink; const small = Math.round(Math.min(W, H) * 0.042), rest = (p.detail ? small * 3 : 0) + (p.next ? small * 2.6 : 0);
    let y = fitWords(g, words, area.x, area.y, area.w, Math.max(area.h - rest, area.h * 0.4), Math.round(Math.min(W, H) * (p.photo ? 0.095 : 0.14)), 36) + small * 0.5;
    if (p.detail) y = fitWords(g, p.detail, area.x, y, area.w, small * 2.5, small, 22, "500");
    if (p.next) { g.font = `700 ${small}px Sora, Arial, sans-serif`; const nw = Math.min(g.measureText(p.next).width + small * 1.4, area.w), ny = area.y + area.h - small * 1.9; g.fillStyle = c.bar; g.beginPath(); g.roundRect(area.x, Math.max(ny, y + 6), nw, small * 1.9, small * 0.5); g.fill(); g.fillStyle = c.barInk; g.fillText(p.next, area.x + small * 0.7, Math.max(ny, y + 6) + small * 1.3, nw - small * 1.4); }
  }
  // the foot: always white, so the logo and the numbers are always readable
  g.fillStyle = "#FFFFFF"; g.fillRect(0, top, W, foot); g.fillStyle = OWN.bg; g.fillRect(0, top, W, 6);
  let right = pad; if (logo?.width) { const k = Math.min(foot * 0.6 / logo.height, W * 0.42 / logo.width); g.drawImage(logo, pad, top + (foot - logo.height * k) / 2 + 3, logo.width * k, logo.height * k); right += logo.width * k + pad * 0.5; }
  g.fillStyle = "#23282D"; g.textAlign = "right"; const f = Math.round(foot * 0.2);
  if (!logo?.width && inst) { g.textAlign = "left"; g.font = `800 ${f * 1.2}px Sora, Arial, sans-serif`; g.fillText(inst.name, pad, top + foot * 0.62, W * 0.55); g.textAlign = "right"; right = W * 0.6; }
  g.font = `600 ${f}px Inter, Arial, sans-serif`; g.fillText(`RTO ${inst?.rto ?? ""}`, W - pad, top + foot * 0.47, W - pad - right); g.fillText(`CRICOS ${inst?.cricos ?? ""}`, W - pad, top + foot * 0.76, W - pad - right); g.textAlign = "left";
}
export async function posterFile(p: Poster, inst: Institution): Promise<File> {
  const failed = "The picture could not be made. Please try again."; if (!inst.rto || !inst.cricos) throw new Error("Add our RTO and CRICOS numbers in Website Settings first.");
  await Promise.all([document.fonts.load("800 60px Sora"), document.fonts.load("600 30px Inter")]).catch(() => undefined);
  const cv = document.createElement("canvas"); drawPoster(cv, p, inst, inst.logo ? await loadPicture(inst.logo) : null);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/jpeg", 0.92)); if (!blob) throw new Error(failed); return new File([blob], "slit-poster.jpg", { type: "image/jpeg" });
}
