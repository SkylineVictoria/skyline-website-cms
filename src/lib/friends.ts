// BRING-A-FRIEND (owner 2026-12-24): calls, words and the remembered invite. The database checks the switch, the person and every rule in
// each call; the screens only show what the answers allow.
import { brandText } from "./brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged, useDataVersion } from "@/lib/liveData";
import { centsToDollars } from "@/lib/financeAdmin";

export interface FriendState { on: boolean; role: "admin" | "rto" | "student" | null; canSwitch: boolean; waiting?: number }
// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
export type Stage = "joined" | "applied" | "enrolled" | "started";
// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
export const STAGES: { id: Stage; label: string }[] = [{ id: "joined", label: "Joined" }, { id: "applied", label: "Applied" }, { id: "enrolled", label: "Enrolled" }, { id: "started", label: "Started" }];
// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
export interface MyFriend { id: string; firstName: string; stage: Stage; amountCents: number; usedCents: number; credit: "later" | "checking" | "approved" | "used" | "none" }
export interface MyFriends {
  code: string; firstName: string; amountCents: number; friends: MyFriend[];
  savings: { savedCents: number; waitingCents: number; restCents: number; next: { number: string | null; dueDate: string | null; totalCents: number; toPayCents: number; creditCents: number } | null };
}
// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
export type CreditState = "waiting" | "ready" | "finance" | "approved" | "used" | "no_credit" | "cancelled" | "ended";
export interface FriendRow {
  id: string; name: string; phone: string | null; mayContact: boolean | null; leadId: string | null; inviterId: string; inviter: string; inviterNumber: string | null; friendStudentId: string | null; course: string | null;
  joinedAt: string; stage: Stage; state: CreditState; reason: string | null; reasonWords: string | null; checks: { started?: boolean; paid?: boolean; noAgent?: boolean; notBefore?: boolean; local?: boolean | null };
  joinedAmountCents: number; amountCents: number; usedCents: number; droppedCents: number; readyAt: string | null; approvedAt: string | null; lookReason: string | null; lookedBy: string | null; lookedAt: string | null;
}
export interface FriendDetail extends FriendRow {
  history: { what: string; words: string; oldCents: number | null; newCents: number | null; by: string | null; at: string }[];
  uses: { note: string | null; invoice: string | null; amountCents: number; at: string }[];
}
export interface FriendSettings {
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  role: "admin" | "rto"; canSign: boolean; on: boolean; amountCents: number | null; maxPerYear: number | null; who: "local" | "all"; rememberDays: number;
  updatedBy: string | null; lastRun: { at?: string; checked?: number; credits?: number; deleted?: number; failed?: string[] }; confirmation: { id: string; fileName: string; signedName: string; signedAt: string } | null;
}

/** One call. A lost connection says so and keeps the words on the screen; otherwise the database's own words. */
export async function friends<T>(fn: string, params: Record<string, unknown> = {}, write = false): Promise<T> {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) {
    const offline = !navigator.onLine || error.code === "NETWORK" || (!error.code && /fetch|network|load failed/i.test(error.message));
    throw Object.assign(new Error(offline ? "No internet connection. Try again when you are back online." : error.message || "That did not work. Please try again."), { code: error.code, offline });
  }
  if (write) announceDataChanged();
  return data as T;
}
export const wordsOf = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");

/** Loads data for a screen, again after every change, without clearing what is shown. */
export function useFriends<T>(fn: string, params: Record<string, unknown> = {}, ready = true) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<unknown>(null), [tick, setTick] = useState(0);
  const version = useDataVersion(), key = JSON.stringify(params);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    friends<T>(fn, JSON.parse(key) as Record<string, unknown>).then((d) => { if (live) { setData(d); setError(null); } }).catch((e: unknown) => { if (live) setError(e); });
    return () => { live = false; };
  }, [fn, key, ready, version, tick]);
  return { data, error, again: useCallback(() => { setError(null); setTick((t) => t + 1); }, []) };
}
/** Whether this person sees "Bring a friend". `null` while it is not known yet; off when it could not be read. */
export function useFriendState(ready = true): FriendState | null {
  const q = useFriends<FriendState>("friend_state", {}, ready);
  return q.data ?? (q.error ? { on: false, role: null, canSwitch: false } : null);
}

export const dollars = (cents: number) => centsToDollars(cents).replace(/\.00$/, "");
export const friendLink = (code: string, origin = window.location.origin) => `${origin}/friend/${code}`;
export const inviteWords = (code: string, origin?: string) => brandText(`Hi! I study at SLIT in Melbourne. Have a look and leave your number if you want to study here too: ${friendLink(code, origin)} (I may get money off my fees if you join.)`);
/** Opens WhatsApp on the student's own phone with the message ready; nothing is sent by SLIT. */
export const whatsAppLink = (words: string) => `https://wa.me/?text=${encodeURIComponent(words)}`;

/** The friend's credit in plain words, for the student. Never says why a friend gives no credit. */
export function creditWords(f: Pick<MyFriend, "credit" | "amountCents" | "usedCents">): string {
  if (f.credit === "used") return `${dollars(f.usedCents)} came off your fees`;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if (f.credit === "approved") return f.usedCents > 0 ? `${dollars(f.usedCents)} came off your fees. The rest comes off your next invoice` : `${dollars(f.amountCents)} comes off your next invoice`;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if (f.credit === "checking") return `${dollars(f.amountCents)} is waiting for approval`;
  if (f.credit === "none") return "No credit for this friend";
  return `${dollars(f.amountCents)} when your friend starts class and pays the first fee`;
}

export const STATE_WORDS: Record<CreditState, { label: string; tone: "muted" | "accent" | "success" | "secondary" }> = {
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  waiting: { label: "Not ready", tone: "muted" }, ready: { label: "Ready to approve", tone: "accent" }, finance: { label: "With the CEO", tone: "accent" }, approved: { label: "Approved", tone: "success" },
  used: { label: "Used", tone: "success" }, no_credit: { label: "No credit", tone: "secondary" }, cancelled: { label: "Cancelled", tone: "secondary" }, ended: { label: "Ended", tone: "secondary" },
};
const REASONS: Record<string, string> = {
  self: "It is the student's own details", known: brandText("SLIT already knew this friend"), other_first: "Another student invited this friend first", agent: "The friend has an agent", overseas: "The friend is not a citizen or permanent resident",
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  limit: "The student reached the most friends for this year", insider: "The student is also staff or an agent", left: "The friend left", refunded: "The friend's fee was refunded", unpaid: "The friend's first fee is not paid any more",
  student_left: brandText("The student left SLIT with unused credit"), admin: "An Admin said no", finance: "The CEO said no",
};
export const reasonWords = (r: string | null | undefined, extra?: string | null) => (r ? `${REASONS[r] ?? r}${extra ? `: ${extra}` : ""}` : "");

// ------------------------------------------------------------------ the invite this browser remembers (the enrolment form's referral code)
const KEY = "slit-friend-invite";
export function rememberInvite(code: string, firstName: string, days: number, now = Date.now()): void {
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  try { localStorage.setItem(KEY, JSON.stringify({ code: code.toUpperCase(), firstName, until: now + days * 86_400_000 })); } catch { /* private window: the phone number still links the friend */ }
}
export function rememberedInvite(now = Date.now()): { code: string; firstName: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as { code?: string; firstName?: string; until?: number } | null;
    if (!v?.code || !/^BF[0-9A-F]{10}$/.test(v.code) || !v.until) return null;
    if (v.until < now) { localStorage.removeItem(KEY); return null; }
    return { code: v.code, firstName: v.firstName ?? "" };
  } catch { return null; }
}
export function forgetInvite(): void { try { localStorage.removeItem(KEY); } catch { /* nothing kept */ } }
