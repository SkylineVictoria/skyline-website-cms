import { supabase } from "@/pages/admin/lib/supabase";
import { social, type Look } from "./api";
export type PlatformId = "facebook" | "instagram" | "threads" | "linkedin" | "tiktok" | "youtube" | "x" | "google";
/** group = the sign-in it uses; soon = built, waiting for the platform's approval (or the owner's go for its cost). */
export const PLATFORMS: { id: PlatformId; label: string; icon: string; color: string; group: string; short: boolean; max: number; soon?: string }[] = [
  { id: "facebook", label: "Facebook", icon: "ri-facebook-fill", color: "#1877F2", group: "meta", short: true, max: 5000 },
  { id: "instagram", label: "Instagram", icon: "ri-instagram-line", color: "#C13584", group: "meta", short: true, max: 2200 },
  { id: "threads", label: "Threads", icon: "ri-threads-fill", color: "#000000", group: "threads", short: false, max: 500 },
  { id: "linkedin", label: "LinkedIn", icon: "ri-linkedin-fill", color: "#0A66C2", group: "linkedin", short: false, max: 3000 },
  { id: "tiktok", label: "TikTok", icon: "ri-tiktok-fill", color: "#000000", group: "tiktok", short: true, max: 2200 },
  { id: "youtube", label: "YouTube", icon: "ri-youtube-fill", color: "#CC0000", group: "google", short: true, max: 5000 },
  { id: "x", label: "X", icon: "ri-twitter-x-fill", color: "#000000", group: "x", short: false, max: 280 },
  { id: "google", label: "Google Business", icon: "ri-google-fill", color: "#1A73E8", group: "google", short: false, max: 1500 },
];
export const platform = (id: string) => PLATFORMS.find((p) => p.id === id)!;
export interface Account { id: string; platform: PlatformId; name: string; inUse: boolean; state: "connected" | "problem"; error: string | null; checkedAt: string | null }
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export type Status = "draft" | "waiting" | "scheduled" | "posting" | "posted" | "failed" | "cancelled";
export const STATUS: Record<Status, { label: string; tone: string }> = {
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  draft: { label: "Draft", tone: "bg-[#ECEEF0] text-[#23282D]" }, waiting: { label: "Waiting for approval", tone: "bg-amber-100 text-amber-950" }, scheduled: { label: "Scheduled", tone: "bg-sky-100 text-sky-950" }, posting: { label: "Going out", tone: "bg-sky-100 text-sky-950" },
  posted: { label: "Posted", tone: "bg-emerald-100 text-emerald-950" }, failed: { label: "Failed", tone: "bg-red-100 text-red-900" }, cancelled: { label: "Cancelled", tone: "bg-[#ECEEF0] text-[#23282D]" } };
export interface Line { text: string; path?: string; kind?: "image" | "video"; shape?: string; mediaId?: string }
export interface Target { platform: PlatformId; state: string; url: string | null; error: string | null; postedAt: string | null; account: string | null; clicks: number }
export interface Media { id: string; path: string; kind: "image" | "video"; width: number | null; height: number | null; seconds: number | null }
export interface Post { id: string; kind: "post" | "short"; title: string; body: string; bigWords: string; look: Look; alt: string; firstComment: string; lines: Line[]; courseId: string | null; linkUrl: string | null; people: "none" | "yes" | null; permissionIds: string[];
  overrides: Record<string, string>; platforms: PlatformId[]; status: Status; goAt: string | null; day: string | null; time: string | null; version: number; note: string | null; by: string | null; media: Media | null; targets: Target[];
  problems?: string[]; texts?: Record<string, string>; history?: { at: string; by: string | null; action: string; detail: Record<string, unknown> }[] }
export interface Permission { id: string; name: string; under18: boolean; guardian: string | null; givenOn: string; takenBackAt: string | null; path: string; live: number }

const BUCKET = "social-media";
const OK: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4", "application/pdf": "pdf" };
/** Puts a file in the module's private store. Answers its path. */
export async function putFile(file: File, folder: "media" | "permissions"): Promise<string> {
  const ext = OK[file.type];
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): file kinds and sizes the platforms take; no configurable value.
  if (!ext) throw new Error("Use a JPG or PNG picture, an MP4 video, or a PDF form."); if (file.size > 100 * 1048576) throw new Error("The file is larger than 100 MB.");
  const tenant = (await import("@/lib/tenantSite")).currentTenantSite()?.tenantId ?? "main", path = `${tenant}/${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type }); if (error) throw new Error("The file could not be saved. Check your internet and try again."); return path;
}
const cache = new Map<string, Promise<string>>();
export function fileUrl(path: string): Promise<string> {
  let u = cache.get(path); if (!u) { u = supabase.storage.from(BUCKET).createSignedUrl(path, 600).then(({ data, error }) => { if (error) { cache.delete(path); throw new Error("The file could not be opened."); } return data.signedUrl; }); cache.set(path, u); window.setTimeout(() => cache.delete(path), 540000); } return u;
}
export async function addMedia(file: File, size?: { width: number; height: number; seconds?: number }): Promise<{ id: string; path: string }> {
  const path = await putFile(file, "media"); const id = await social<string>("social_media_add", { p_path: path, p_kind: file.type.startsWith("video") ? "video" : "image", p_mime: file.type, p_width: size?.width ?? null, p_height: size?.height ?? null, p_seconds: size?.seconds ?? null }); return { id, path };
}
/** Reads a video's length and shape on this device. */
export const videoSize = (file: File) => new Promise<{ width: number; height: number; seconds: number }>((resolve, reject) => {
  const v = document.createElement("video"), url = URL.createObjectURL(file), end = () => { window.clearTimeout(t); URL.revokeObjectURL(url); }, bad = () => { end(); reject(new Error("This video could not be read. Save it as MP4 and try again.")); }, t = window.setTimeout(bad, 20000);
  v.preload = "metadata"; v.muted = true; v.onerror = bad; v.onloadedmetadata = () => { const r = { width: v.videoWidth, height: v.videoHeight, seconds: Math.round(v.duration * 10) / 10 }; if (!r.width || !Number.isFinite(r.seconds)) bad(); else { end(); resolve(r); } }; v.src = url;
});
/** Melbourne's day today, whatever clock the computer has. */
export const melbourneDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
export const dayName = (day: string, long = false) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: long ? "long" : "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00Z`));
export const clock = (time: string | null) => { if (!time) return ""; const [h, m] = time.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
/** How long someone has been waiting, in plain words. */
export function waited(since: string, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000));
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (m < 60) return m < 2 ? "just now" : `${m} minutes`;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const h = Math.floor(m / 60); if (h < 24) return h === 1 ? "1 hour" : `${h} hours`;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const d = Math.floor(h / 24); return d === 1 ? "1 day" : `${d} days`;
}
