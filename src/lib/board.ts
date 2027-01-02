// STUDENT-BOARD (owner 2026-12-23): calls, words and display of the Student board. The database checks the switch, the person and every
// rule in each call; the screens only show what the answers allow.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged, useDataVersion } from "@/lib/liveData";

// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
export type BoardRole = "admin" | "staff" | "student";
export interface BoardState {
  on: boolean; role: BoardRole | null; canSwitch: boolean; reason?: "off" | "under18" | "left" | "stopped" | "none" | null;
  unread?: { messages?: number; alerts?: number; news?: number; toApprove?: number };
}

/** One call of the board. A lost connection says so and keeps the words on the screen; otherwise the database's own words. */
export async function board<T>(fn: string, params: Record<string, unknown> = {}, write = false): Promise<T> {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) {
    const offline = !navigator.onLine || (!error.code && /fetch|network|load failed/i.test(error.message));
    const err = new Error(offline ? "No internet connection. Your words are kept. Try again when you are back online." : error.message || "That did not work. Please try again.");
    (err as Error & { code?: string; offline?: boolean }).code = error.code;
    (err as Error & { offline?: boolean }).offline = offline;
    throw err;
  }
  // board_* names are not seen as writes by the shared client, so the board announces its own writes
  if (write) announceDataChanged();
  return data as T;
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");
export const isOffline = (e: unknown) => Boolean((e as { offline?: boolean } | null)?.offline);
export const noAccess = (e: unknown) => (e as { code?: string } | null)?.code === "42501";

/** Whether this person sees the board. `null` while it is not known yet. */
export function useBoardState(ready = true): BoardState | null {
  const [state, setState] = useState<BoardState | null>(null);
  const version = useDataVersion();
  useEffect(() => {
    if (!ready) return;
    let live = true;
    board<BoardState>("board_state").then((s) => { if (live) setState(s); }).catch(() => { if (live) setState((s) => s ?? { on: false, role: null, canSwitch: false }); });
    return () => { live = false; };
  }, [ready, version]);
  return state;
}

/** Loads data for a screen, again after every change, without clearing what is shown. */
export function useBoardData<T>(fn: string, params: Record<string, unknown> | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const version = useDataVersion();
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (params === null) return;
    let live = true;
    setLoading(true);
    board<T>(fn, params).then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => { if (live) setError(e); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn, key, version, tick, ...deps]);
  const again = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, again, setData };
}

/** Words typed but not sent yet stay (in this browser tab) until they are sent, also when a drawer is closed or the connection drops. */
export function useDraft<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void, () => void] {
  const storeKey = `board-draft:${key}`;
  const [value, setValue] = useState<T>(() => {
    try { const raw = sessionStorage.getItem(storeKey); return raw ? { ...initial, ...JSON.parse(raw) } as T : initial; } catch { return initial; }
  });
  const set = useCallback((v: T | ((p: T) => T)) => {
    setValue((prev) => {
      const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v;
      try { sessionStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* full or blocked: the words stay on the screen */ }
      return next;
    });
  }, [storeKey]);
  const clear = useCallback(() => { try { sessionStorage.removeItem(storeKey); } catch { /* ignore */ } }, [storeKey]);
  return [value, set, clear];
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Words and colours
// ---------------------------------------------------------------------------------------------------------------------------------
export const ORANGE = "#F58220";
export const CHARCOAL = "#23282D";

export type Category = "rooms" | "buysell" | "books" | "rides" | "jobs" | "help" | "events" | "lost";
export const CATEGORIES: { id: Category; label: string; icon: string; soft: string; ink: string }[] = [
  { id: "rooms", label: "Rooms", icon: "ri-home-4-line", soft: "#FDECDC", ink: "#9A4A06" },
  { id: "buysell", label: "Buy and sell", icon: "ri-shopping-bag-3-line", soft: "#E3F1FB", ink: "#1D5C8A" },
  { id: "books", label: "Books and tools", icon: "ri-book-2-line", soft: "#EAF6E7", ink: "#2F6B2A" },
  { id: "rides", label: "Rides", icon: "ri-car-line", soft: "#F1E9FB", ink: "#5B3A8E" },
  { id: "jobs", label: "Jobs", icon: "ri-briefcase-4-line", soft: "#FFF5D6", ink: "#7A5A00" },
  { id: "help", label: "Help", icon: "ri-hand-heart-line", soft: "#FDE7EC", ink: "#9B2C48" },
  { id: "events", label: "Events", icon: "ri-calendar-event-line", soft: "#E2F5F3", ink: "#1E6B63" },
  { id: "lost", label: "Lost and found", icon: "ri-search-eye-line", soft: "#ECEEF1", ink: "#3D4652" },
];
export const categoryOf = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[7];

/** The safety tip each category shows on its ads. */
export const SAFETY_TIPS: Record<Category, string> = {
  rooms: "See the room before you pay. Ask for a written agreement and a receipt for every payment.",
  buysell: "Meet in a busy public place. Check the item before you pay. Never pay before you meet.",
  books: "Meet on campus or in a public place. Check the item before you pay.",
  rides: "Share your trip with a friend. Agree on the cost before you go.",
  jobs: "Check your visa work hours before you start. Know your pay rights at fairwork.gov.au.",
  help: "Never share passwords or pay before you meet. Never do an assessment for someone else.",
  events: "Meet in a public place and tell a friend where you are going.",
  lost: "Ask the owner to describe the item before you hand it over. Meet in a public place.",
};
export const JOB_NOTICE = "Check your visa work hours before you start. Know your pay rights at fairwork.gov.au.";
export const VISA_NOTICE = "Students can be wrong. Check homeaffairs.gov.au or ask a registered migration agent.";
export const SAFETY_NOTICE = "If you or someone else is in danger, call 000 now. To talk to someone at any time, call Lifeline on 13 11 14.";
export const mentionsVisa = (text: string) => /\b(visa|subclass|migration|migrate|permanent residen|immigration|home affairs|\bPR\b)/i.test(text);

/** The question the details step asks, by category. */
export const DETAIL_QUESTION: Record<Category, string> = {
  rooms: "Tell us about the room: who lives there, what is included, when it is free.",
  buysell: "What is it, and what condition is it in?",
  books: "Which book or tool, for which course, and what condition?",
  rides: "Where from, where to, and when?",
  jobs: "What is the job at your workplace, the days and hours, and how to apply?",
  help: "What help do you need, or what help can you give?",
  events: "What is the event, when and where?",
  lost: "What was lost or found, when and where?",
};

export type TopicId = "study" | "melbourne" | "work" | "transport" | "food" | "new" | "fun";
export const TOPICS: { id: TopicId; label: string; icon: string }[] = [
  { id: "study", label: "Study help", icon: "ri-book-open-line" },
  { id: "melbourne", label: "Life in Melbourne", icon: "ri-building-2-line" },
  { id: "work", label: "Work", icon: "ri-briefcase-line" },
  { id: "transport", label: "Transport", icon: "ri-bus-2-line" },
  { id: "food", label: "Food", icon: "ri-restaurant-line" },
  { id: "new", label: "New students", icon: "ri-user-smile-line" },
  { id: "fun", label: "Fun", icon: "ri-gamepad-line" },
];
export const topicOf = (id: string) => TOPICS.find((t) => t.id === id) ?? TOPICS[0];

export const REPORT_REASONS: { id: string; label: string }[] = [
  { id: "scam", label: "Looks like a scam or asks for money first" },
  { id: "unsafe", label: "Someone may not be safe" },
  { id: "rude", label: "Rude, unkind or unfair" },
  { id: "assessment", label: "Doing an assessment for someone" },
  { id: "wrong", label: "Wrong place or not allowed" },
  { id: "other", label: "Something else" },
];
export const reasonLabel = (id: string) => (id === "safety_words" ? "Safety words were found" : REPORT_REASONS.find((r) => r.id === id)?.label ?? id);

export const NEWS_KINDS: { id: "news" | "important" | "event" | "offer"; label: string; chip: string }[] = [
  { id: "news", label: "News", chip: "bg-sky-100 text-sky-800" },
  { id: "important", label: "Important", chip: "bg-red-100 text-red-800" },
  { id: "event", label: "Event", chip: "bg-emerald-100 text-emerald-800" },
  { id: "offer", label: "Offer", chip: "bg-amber-100 text-amber-800" },
];
export const newsKind = (id: string) => NEWS_KINDS.find((k) => k.id === id) ?? NEWS_KINDS[0];

/** An ad's status in plain words, for its writer. */
export function adStatusWords(a: { status?: string; live?: boolean; ended?: boolean; hidden?: boolean }): { label: string; chip: string } {
  if (a.status === "waiting") return { label: "Waiting for a SLIT Admin", chip: "bg-amber-100 text-amber-800" };
  if (a.status === "sent_back") return { label: "Sent back: please fix it", chip: "bg-orange-100 text-orange-800" };
  if (a.status === "removed") return { label: "Removed by SLIT", chip: "bg-red-100 text-red-800" };
  if (a.status === "gone") return { label: "Gone", chip: "bg-background-200 text-foreground-700" };
  if (a.ended) return { label: "Ended", chip: "bg-background-200 text-foreground-700" };
  if (a.hidden) return { label: "Hidden while SLIT checks it", chip: "bg-amber-100 text-amber-800" };
  return { label: "On the board", chip: "bg-emerald-100 text-emerald-800" };
}

export interface EmployerInfo { id: string; business: string; abn: string; abnEntity: string; abnOk: boolean | null; contact: string; phone: string; email: string; status: string }

export interface Ad {
  id: string; kind: "offer" | "need" | "job"; slit?: boolean; category: Category; title: string; details: string; extra: Record<string, unknown>;
  priceKind: "amount" | "free" | "ask" | "none"; price: number | null; suburb: string; endsOn: string; pinned: boolean; photo: string | null;
  createdAt: string; who: string; mine: boolean; live: boolean; status?: string; sendBackNote?: string | null; sendBackFields?: string[]; removedReason?: string | null;
  showDays?: number; hidden?: boolean; ended?: boolean; chats?: number; saved?: boolean; interested?: boolean; chatId?: string | null; reported?: boolean;
  studentName?: string | null; studentId?: string | null; staffName?: string | null; hiddenReason?: string | null; warningHits?: string[]; unsafe?: boolean; reports?: number;
  /** EMPLOYER-JOBS: true on an outside employer's job (its `who` is the business name); staff also get the employer's details. */
  employer?: boolean; employerInfo?: EmployerInfo | null;
  history?: { action: string; note: string; by: string | null; at: string }[] | null; reportList?: { reason: string; note: string; at: string }[];
  interestedList?: { studentId: string; name: string; at: string; invitedAt: string | null; chatId: string | null; replied?: boolean }[]; canEdit?: boolean;
}
export interface Topic {
  id: string; topic: TopicId; question: string; details: string; who: string; mine: boolean; open: boolean; pinned: boolean; guide: boolean; hideName?: boolean | null;
  createdAt: string; lastAt: string; replies: number; answered: boolean; status?: string; sendBackNote?: string | null; removedReason?: string | null;
  warningHits?: string[]; unsafe?: boolean; reports?: number; reportList?: { reason: string; note: string; at: string }[];
  replyList?: Reply[]; history?: { action: string; note: string; by: string | null; at: string }[] | null;
}
export interface Reply { id: string; body: string; at: string; helpful: number; correct: boolean; status?: string | null; voted: boolean; mine: boolean; slit: boolean; who: string; warningHits?: string[]; unsafe?: boolean }
export interface News { id: string; kind: string; heading: string; message: string; startsAt: string; endsOn: string; pinned: boolean; read?: boolean; coming?: boolean | null;
  audience?: string; courseId?: string | null; courseName?: string | null; phoneAlert?: boolean; status?: string; sendBackNote?: string | null; by?: string | null; mine?: boolean;
  state?: string; reads?: number }
export interface Chat { id: string; adId: string; adTitle: string; category: Category; kind: string; with: string; side: string; lastAt: string; unread: boolean; blocked: boolean;
  blockedByMe: boolean; reported: boolean; last: string | null; me?: string; studentName?: string | null; ownerName?: string | null;
  messages?: { id: string; from: string; mine: boolean; body: string; at: string }[] }
export interface Alert { id: string; kind: string; title: string; count: number; adId: string | null; topicId: string | null; chatId: string | null; read: boolean; at: string }

// ---------------------------------------------------------------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------------------------------------------------------------
const MEL = "Australia/Melbourne";
/** "14 Jan 2027" (Melbourne). */
export function day(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? undefined : MEL }).format(d);
}
/** "14 Jan 2027, 3:05 pm" (Melbourne). */
export function dayTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: MEL }).format(d);
}
export function priceWords(a: Pick<Ad, "priceKind" | "price" | "kind">): string {
  if (a.kind === "job") return "SLIT job";
  if (a.priceKind === "free") return "Free";
  if (a.priceKind === "ask") return "Ask";
  if (a.priceKind === "amount" && a.price != null) return `$${(a.price / 100).toLocaleString("en-AU", { minimumFractionDigits: a.price % 100 ? 2 : 0 })}`;
  return "";
}

/** The button a student taps on something SLIT posted (SLIT then invites them to talk). */
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export const interestWords = (a: Pick<Ad, "kind" | "category">) => (a.kind === "need" ? "I can help" : a.category === "lost" ? "This is mine" : "I am interested");

const photoCache = new Map<string, { url: string; until: number }>();
/** A short-lived link to a private photo (5 minutes; a new one after that). */
export async function photoUrl(path: string): Promise<string | null> {
  const hit = photoCache.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from("board-photos").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return null;
  photoCache.set(path, { url: data.signedUrl, until: Date.now() + 240000 });
  return data.signedUrl;
}

/** Shrinks a photo in the browser (also drops its hidden details) before it is sent; the server checks and cleans it again. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Use a JPEG, PNG or WebP photo.");
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("This photo could not be read. Try another one.");
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
  if (!blob) throw new Error("This photo could not be read. Try another one.");
  if (blob.size > 5 * 1024 * 1024) throw new Error("The photo is too big. Use one under 5 MB.");
  return blob;
}

/** Sends a photo for an ad through the board-photo function (which checks the person, the type and the size). */
export async function uploadPhoto(adId: string, file: File): Promise<string> {
  const blob = await shrinkPhoto(file);
  const form = new FormData();
  form.append("adId", adId);
  form.append("file", new File([blob], "photo.jpg", { type: "image/jpeg" }));
  const { data, error } = await supabase.functions.invoke("board-photo", { body: form });
  if (error) {
    let msg = "The photo could not be saved. Please try again.";
    try { const body = await (error as { context?: Response }).context?.json(); if (body?.error) msg = body.error; } catch { /* keep the plain words */ }
    throw new Error(!navigator.onLine ? "No internet connection. Try again when you are back online." : msg);
  }
  announceDataChanged();
  return (data as { photo: string }).photo;
}

/** A new key for one form, so a double tap never makes two of anything. */
export const newKey = () => crypto.randomUUID();
