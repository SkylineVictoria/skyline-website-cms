// COMMS-TESTING-MODE (owner, 2026-12-01): while on, email / SMS leave only for the allow-list; the rest is held back and logged.
// Database: public.comms_testing_mode_admin (Admin only) and public.comms_testing_mode_status (any CMS staff member, for the banner).
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export interface TestingModeAudit { id: number; changed_at: string; actor_name: string | null; reason: string | null; before: Partial<TestingModeSettings> | null; after: Partial<TestingModeSettings> | null }
export interface TestingModeSettings {
  enabled: boolean;
  allow_domains: string[];
  allow_emails: string[];
  allow_phones: string[];
  updated_at: string;
}
// rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
export interface TestingModeOverview extends TestingModeSettings { suppressedTotal: number; suppressedLast7Days: number; audit: TestingModeAudit[] }
export interface SuppressedMessage { id: number; created_at: string; channel: "email" | "sms" | "whatsapp"; address: string | null; source: string; subject: string | null }

async function call<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const { data: out, error } = await supabase.rpc("comms_testing_mode_admin", { p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  return out as T;
}

export const testingModeOverview = () => call<TestingModeOverview>("get");
// rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
export const suppressedMessages = (limit = 100) => call<SuppressedMessage[]>("suppressed", { limit });
export const saveTestingMode = (data: { enabled?: boolean; confirm?: string; allowDomains?: string[]; allowEmails?: string[]; allowPhones?: string[]; reason: string }) =>
  call<TestingModeSettings & { suppressedNow: number }>("save", data);

/** One address per line or separated by commas / spaces. */
export const parseList = (text: string) => text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

/** Whether testing mode is on (null while loading or for someone who is not CMS staff). */
export function useTestingModeOn(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    // LIVE-CHECK (2026-12-26): asked only when someone is signed in; a signed-out visitor used to get a refused (401) request on every page.
    const refresh = () => supabase.auth.getSession().then(({ data: s }) => {
      if (!s.session) { if (live) setOn(null); return; }
      // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): the testing-mode banner asks only when someone is signed in; no configurable value.
      return supabase.rpc("comms_testing_mode_status").then(({ data }) => { if (live) setOn(data && typeof data === "object" ? (data as { enabled?: boolean }).enabled === true : null); });
    }).then(undefined, () => undefined);
    void refresh();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_IN" || event === "SIGNED_OUT") void refresh(); });
    window.addEventListener("testing-mode-changed", refresh);
    return () => { live = false; sub.subscription.unsubscribe(); window.removeEventListener("testing-mode-changed", refresh); };
  }, []);
  return on;
}

// ASM-NOTIFY-HOLD (owner 2026-12-01): assessment notifications held for review (public.comms_hold_admin, Admin only).
export interface HeldNotification { id: string; createdAt: string; event: string; role: string; email: string | null; title: string; body: string; assessment: string | null }
// rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
export interface HeldDecision { id: string; event: string; email: string | null; title: string; status: "released" | "discarded"; by: string | null; at: string; reason: string }
export interface HoldOverview { holdEvents: string[]; counts: Record<string, number>; held: HeldNotification[]; decided: HeldDecision[] }
async function hold<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const { data: out, error } = await supabase.rpc("comms_hold_admin", { p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  return out as T;
}
export const holdOverview = () => hold<HoldOverview>("get");
export const saveHoldEvents = (holdEvents: string[], reason: string) => hold<{ holdEvents: string[] }>("save_events", { holdEvents, reason });
export const releaseHeld = (ids: string[], reason: string) => hold<{ released: number }>("release", { ids, reason });
export const discardHeld = (ids: string[], reason: string) => hold<{ discarded: number }>("discard", { ids, reason });
