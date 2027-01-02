// WEBSITE-CMS-1: the visitor's choice of international or local student. Kept on the device; it changes which courses and fees show.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): remembers the visitor's audience choice on the device; no configurable value.
import { useSyncExternalStore } from "react";

export type Audience = "international" | "local";
const KEY = "site.audience";
const listeners = new Set<() => void>();

function read(): Audience {
  try { return window.localStorage.getItem(KEY) === "local" ? "local" : "international"; } catch { return "international"; }
}

export function setAudience(value: Audience) {
  try { window.localStorage.setItem(KEY, value); } catch { /* a private window: the choice lasts for this visit only */ }
  current = value;
  listeners.forEach((fn) => fn());
}

let current: Audience = typeof window === "undefined" ? "international" : read();

export function useAudience(): Audience {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => current, () => "international");
}
