// SOCIAL (owner 2026-12-23): calls of the Social module. The database checks the switch and the person's role in every one.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged, useDataVersion } from "@/lib/liveData";

// rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value.
export type SocialRole = "admin" | "approver" | "writer";
export interface SocialState { on: boolean; role: SocialRole | null; canSwitch: boolean }
export type Look = "orange" | "charcoal" | "white" | "teal";
export interface Brand { tagline: string; voice: string; hashtags: string[]; avoidWords: string[]; look: Look; name: string; logo: string; rto: string; cricos: string; website: string; phone: string }
export interface TeamRow { id: string; name: string; email: string; role: SocialRole | null; fixed: boolean }

export async function social<T>(fn: string, params: Record<string, unknown> = {}, write = false): Promise<T> {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) {
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): words for a lost connection; the database's own words otherwise; no configurable value.
    const offline = !navigator.onLine || (!error.code && /fetch|network|load failed/i.test(error.message));
    throw new Error(offline ? "No internet connection. Your words are kept. Try again when you are back online." : error.message || "That did not work. Please try again.");
  }
  if (write) announceDataChanged();
  return data as T;
}
/** Calls one of Social's functions; answers its own plain words when it says no. */
export async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) { let m = navigator.onLine ? "That did not work. Your words are kept. Please try again." : "No internet connection. Your words are kept. Try again when you are back online."; if (error.context instanceof Response) { try { m = (await error.context.clone().json()).error || m; } catch { /* keep the words above */ } } throw new Error(m); }
  return data as T;
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");

/** Whether this person sees Social. `null` while it is not known yet. */
export function useSocialState(ready = true): SocialState | null {
  const [state, setState] = useState<SocialState | null>(null);
  const version = useDataVersion();
  useEffect(() => {
    if (!ready) return;
    let live = true;
    social<SocialState>("social_state").then((s) => { if (live) setState(s); }).catch(() => { if (live) setState((s) => s ?? { on: false, role: null, canSwitch: false }); });
    return () => { live = false; };
  }, [ready, version]);
  return state;
}

export interface BlogSource { title: string; caption: string; link: string; headings: string[] }
