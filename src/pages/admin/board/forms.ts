// BOARD-STAFF-POSTS (owner 2026-12-24): what staff can post on the Student board, and the empty form of each.
import { brandText } from "@/lib/brandText";
import { newKey, type Ad, type Category } from "@/lib/board";

export type PostKind = "news" | "event" | "job" | "topic" | "ad";
export const POST_KINDS: { id: PostKind; label: string; hint: string; icon: string; soft: string; ink: string }[] = [
  { id: "news", label: "Announcement", hint: "News for everyone, one course or new students", icon: "ri-megaphone-line", soft: "#E3F1FB", ink: "#1D5C8A" },
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  { id: "event", label: "Event", hint: "Students tap “I am coming”", icon: "ri-calendar-event-line", soft: "#E2F5F3", ink: "#1E6B63" },
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  { id: "job", label: brandText("SLIT job"), hint: "Short student jobs with pay and hours", icon: "ri-briefcase-4-line", soft: "#FFF5D6", ink: "#7A5A00" },
  { id: "topic", label: "Discussion", hint: "Ask a question or share advice", icon: "ri-discuss-line", soft: "#F1E9FB", ink: "#5B3A8E" },
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  { id: "ad", label: "Ad", hint: "Books, rooms, rides, lost and found", icon: "ri-price-tag-3-line", soft: "#FDECDC", ink: "#9A4A06" },
];

export interface JobForm { id?: string; title: string; daysHours: string; pay: string; place: string; details: string; days: number; key: string }
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export const NO_JOB: JobForm = { title: "", daysHours: "", pay: "", place: "", details: "", days: 30, key: "" };

// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export interface NewsForm { id?: string; kind: string; heading: string; message: string; audience: string; courseId: string; when: "now" | "later"; startsAt: string; days: number; pinned: boolean; phoneAlert: boolean; slitOffer: boolean; key: string }
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export const NO_NEWS: NewsForm = { kind: "news", heading: "", message: "", audience: "all", courseId: "", when: "now", startsAt: "", days: 14, pinned: false, phoneAlert: false, slitOffer: false, key: "" };

// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export interface AdForm { id?: string; kind: "offer" | "need"; category: "" | Category; title: string; details: string; priceKind: Ad["priceKind"]; price: string; suburb: string; days: number; photo: string | null; key: string }
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export const newAd = (): AdForm => ({ kind: "offer", category: "", title: "", details: "", priceKind: "none", price: "", suburb: "", days: 0, photo: null, key: newKey() });
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export const adForm = (a: Ad): AdForm => ({ id: a.id, kind: a.kind === "need" ? "need" : "offer", category: a.category, title: a.title, details: a.details, priceKind: a.priceKind,
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  price: a.price != null ? String(a.price / 100) : "", suburb: a.suburb, days: a.showDays ?? 0, photo: a.photo, key: newKey() });
