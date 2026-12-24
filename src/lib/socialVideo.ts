// SOCIAL part 13 (owner 2026-12-23): the short video is made on this device, picture by picture, and saved as an MP4 without sound. The logo, RTO and
// CRICOS come from Website Settings and are on every part of it. The apps cover the top and the bottom of a tall video, so nothing important is there.
import type { Institution } from "./digitalId";
import { cover, fitWords, loadPicture, PAINT, type PosterLook } from "./socialPoster";

export const FILM = { w: 1080, h: 1920, seconds: 3, fps: 30 };
export interface Scene { text: string; photo?: HTMLImageElement | null; clip?: HTMLVideoElement | null }
export interface Film { scenes: Scene[]; look: PosterLook }
export const filmSeconds = (f: Film) => f.scenes.length * FILM.seconds;
/** Which part shows at a moment, and how far it is (0 to 3 seconds). The end stays on the last part. */
export function sceneAt(count: number, t: number): { index: number; at: number } { const index = Math.min(Math.max(count - 1, 0), Math.max(0, Math.floor(t / FILM.seconds + 1e-6))); return { index, at: Math.min(FILM.seconds, Math.max(0, t - index * FILM.seconds)) }; }

export function drawFrame(cv: HTMLCanvasElement, f: Film, t: number, inst: Institution | null, logo: HTMLImageElement | null) {
  const { w: W, h: H } = FILM; if (cv.width !== W) { cv.width = W; cv.height = H; }
  const g = cv.getContext("2d")!, c = PAINT[f.look], { index, at } = sceneAt(f.scenes.length, t), s = f.scenes[index], pad = 76, words = s?.text.trim() ?? "";
  g.globalAlpha = 1; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillStyle = c.bg; g.fillRect(0, 0, W, H);
  const pic = s?.photo ?? s?.clip ?? null, pw = s?.photo ? s.photo.naturalWidth : s?.clip?.videoWidth ?? 0, ph = s?.photo ? s.photo.naturalHeight : s?.clip?.videoHeight ?? 0;
  // a picture moves a little; a clip already moves
  if (pic && pw && ph) { const grow = s.photo ? 0.06 * (at / FILM.seconds) : 0; cover(g, pic, pw, ph, -W * grow / 2, -H * grow / 2, W * (1 + grow), H * (1 + grow)); }
  // the first part is there at once, because the apps use the first picture as the cover
  const seen = index === 0 ? 1 : Math.min(1, at / 0.35), ease = 1 - (1 - seen) ** 3, lift = (1 - ease) * 50;
  if (words) {
    g.globalAlpha = ease; g.fillStyle = c.bg;
    if (pic) { g.beginPath(); g.roundRect(pad - 16, 1010 + lift, W - pad * 2 + 32, 440, 40); g.fill(); g.fillStyle = c.bar; g.fillRect(pad + 30, 1056 + lift, 130, 12); g.fillStyle = c.ink; fitWords(g, words, pad + 30, 1090 + lift, W - pad * 2 - 60, 320, 104, 40); }
    else { g.fillStyle = c.bar; g.fillRect(pad, 560 + lift, 180, 16); g.fillStyle = c.ink; fitWords(g, words, pad, 620 + lift, W - pad * 2, 800, 168, 48); }
    g.globalAlpha = 1;
  }
  const top = 270, tall = 150, x = pad - 16, w = W - x * 2, right = x + w - 34; g.fillStyle = "#FFFFFF"; g.beginPath(); g.roundRect(x, top, w, tall, 30); g.fill();
  let from = x + 34; if (logo?.width) { const k = Math.min(96 / logo.height, 440 / logo.width); g.drawImage(logo, from, top + (tall - logo.height * k) / 2, logo.width * k, logo.height * k); from += logo.width * k + 30; }
  g.fillStyle = "#23282D"; if (!logo?.width && inst) { g.font = "800 34px Sora, Arial, sans-serif"; g.fillText(inst.name, from, top + 87, 520); from += 550; }
  g.textAlign = "right"; g.font = "600 32px Inter, Arial, sans-serif"; g.fillText(`RTO ${inst?.rto ?? ""}`, right, top + 66, right - from); g.fillText(`CRICOS ${inst?.cricos ?? ""}`, right, top + 110, right - from); g.textAlign = "left";
  // how far the video is
  f.scenes.forEach((_, i) => { const n = f.scenes.length, gap = 12, one = (w - gap * (n - 1)) / n, bx = x + i * (one + gap); g.fillStyle = c.ink; g.globalAlpha = 0.35; g.fillRect(bx, top + tall + 22, one, 8); g.globalAlpha = 1; g.fillRect(bx, top + tall + 22, one * (i < index ? 1 : i === index ? at / FILM.seconds : 0), 8); });
}

/** Opens a clip on this device. The whole file is read first, so it can be cut into pictures. */
export async function openClip(url: string): Promise<HTMLVideoElement> {
  const bad = "A clip could not be opened. Take it out and add it again.", r = await fetch(url).catch(() => null); if (!r?.ok) throw new Error(bad);
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(await r.blob());
  await new Promise<void>((ok, no) => { const t = window.setTimeout(() => no(new Error(bad)), 30000), end = (f: () => void) => () => { window.clearTimeout(t); f(); }; v.onloadeddata = end(ok); v.onerror = end(() => no(new Error(bad))); v.load(); }).catch((e) => { closeClip(v); throw e; });
  return v;
}
export const closeClip = (v: HTMLVideoElement) => { v.pause(); const u = v.src; v.onerror = null; v.removeAttribute("src"); if (u.startsWith("blob:")) URL.revokeObjectURL(u); };
export const openPhoto = async (url: string) => { const i = await loadPicture(url); if (!i) throw new Error("A photo could not be opened. Take it out and add it again."); return i; };
/** Moves a clip to a moment; a clip that is too short keeps its last picture. */
async function clipTo(v: HTMLVideoElement, at: number) {
  const to = Math.min(at, Math.max(0, (Number.isFinite(v.duration) ? v.duration : at) - 0.05)); if (Math.abs(v.currentTime - to) < 0.001) return;
  await new Promise<void>((ok) => { const t = window.setTimeout(ok, 3000); v.addEventListener("seeked", () => { window.clearTimeout(t); ok(); }, { once: true }); v.currentTime = to; });
}
export const NO_VIDEO = "This browser cannot make a video. Use a newer Chrome, Edge or Safari, or upload a finished video.";
/** Makes the MP4. tell gives how far it is, 0 to 100. */
export async function videoFile(f: Film, inst: Institution, tell: (percent: number) => void = () => undefined): Promise<File> {
  if (!inst.rto || !inst.cricos) throw new Error("Add our RTO and CRICOS numbers in Website Settings first.");
  if (!("VideoEncoder" in window)) throw new Error(NO_VIDEO);
  const { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } = await import("mediabunny"), bitrate = 6_000_000;
  if (!await canEncodeVideo("avc", { width: FILM.w, height: FILM.h, bitrate })) throw new Error(NO_VIDEO);
  await Promise.all([document.fonts.load("800 60px Sora"), document.fonts.load("600 30px Inter")]).catch(() => undefined);
  const logo = inst.logo ? await loadPicture(inst.logo) : null, cv = document.createElement("canvas"); cv.width = FILM.w; cv.height = FILM.h; f.scenes.forEach((s) => s.clip?.pause());
  const target = new BufferTarget(), out = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }), src = new CanvasSource(cv, { codec: "avc", bitrate, keyFrameInterval: 2 }), all = filmSeconds(f) * FILM.fps;
  try {
    out.addVideoTrack(src, { frameRate: FILM.fps }); await out.start();
    for (let i = 0; i < all; i++) { const t = i / FILM.fps, { index, at } = sceneAt(f.scenes.length, t), clip = f.scenes[index].clip; if (clip) await clipTo(clip, at); drawFrame(cv, f, t, inst, logo); await src.add(t, 1 / FILM.fps); if (i % 10 === 0) tell(Math.round(i / all * 100)); }
    await out.finalize();
  } catch (e) { await out.cancel().catch(() => undefined); console.error(e); throw new Error("The video could not be made. Please try again."); }
  if (!target.buffer) throw new Error("The video could not be made. Please try again."); tell(100); return new File([target.buffer], "slit-video.mp4", { type: "video/mp4" });
}
