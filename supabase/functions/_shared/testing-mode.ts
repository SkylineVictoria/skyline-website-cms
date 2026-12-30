// =====================================================================
// COMMS-TESTING-MODE (owner, 2026-12-01): while testing mode is on (Integrations › Testing mode; OFF on hosted by default), no email or
// text leaves for an address outside the allow-list. Every place that sends directly (Postmark, Microsoft Graph sendMail, a Supabase Auth
// invite or reset email) asks the database first: public.comms_send_check(channel, address, source, subject, ref) answers
// {allowed, enabled} and logs a held-back message in comms_suppressed. The delivery queues (notification_deliveries /
// notification_sms_deliveries) are also held back by the database itself.
// When the check cannot be made (owner 2026-12-01): FAIL OPEN while testing mode is off, FAIL CLOSED while it is on. The isolate remembers
// "enabled" from the last answer; with no answer yet it reads the settings row once more and, when that fails too, sends (testing mode is
// off on hosted unless an Admin turned it on; every failure is logged). Outside an Edge Function (offline Node tests: no Deno or no
// SUPABASE_URL) there is no database to ask and sending code runs against mocks, so the check answers true.
// No imports on purpose: small functions use it too (see _shared/service-role.ts).
// =====================================================================
import { perRto } from "./per-rto.ts";

export type SendChannel = "email" | "sms";

function edgeEnv(name: string): string {
  // deno-lint-ignore no-explicit-any
  const d = (globalThis as any).Deno;
  return d?.env?.get ? String(d.env.get(name) ?? "") : "";
}

/** Whether testing mode was on at the last answer this isolate got (null: not known yet). */
const lastKnownEnabledKept = perRto<boolean | null>(() => null);
/** For tests: set or forget the remembered state. */
export function resetTestingModeMemory(value: boolean | null = null): void { lastKnownEnabledKept.value = value; }

/** The decision when the check could not be made: closed only while testing mode is (or was last seen) on. */
async function whenUnknown(url: string, key: string, source: string, request: typeof fetch): Promise<boolean> {
  if (lastKnownEnabledKept.value === null && url && key) {
    try {
      const r = await request(`${url}/rest/v1/comms_testing_mode?select=enabled&id=eq.true`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5_000) });
      if (r.ok) { const rows = await r.json() as { enabled?: boolean }[]; if (typeof rows?.[0]?.enabled === "boolean") lastKnownEnabledKept.value = rows[0].enabled; }
    } catch { /* still unknown */ }
  }
  // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): fail open while testing mode is off, closed while on; no configurable value.
  const allow = lastKnownEnabledKept.value !== true;
  console.error(`[testing-mode] check failed for ${source}; testing mode ${lastKnownEnabledKept.value === true ? "ON: nothing sent" : lastKnownEnabledKept.value === false ? "OFF: sent" : "unknown: sent"}`);
  return allow;
}

/** True when the message may go to `address`; false (and logged as suppressed) in testing mode for an address outside the list. */
export async function sendAllowed(channel: SendChannel, address: string, source: string, subject?: string | null, ref?: string | null,
  request: typeof fetch = fetch, env: (name: string) => string = edgeEnv): Promise<boolean> {
  const url = env("SUPABASE_URL").replace(/\/+$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url) return true; // not inside an Edge Function (offline tests): nothing real can be sent
  if (!key) return whenUnknown(url, key, `${source} (no service key)`, request);
  try {
    const response = await request(`${url}/rest/v1/rpc/comms_send_check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ p_channel: channel, p_address: address, p_source: source.slice(0, 120), p_subject: subject ?? null, p_ref: ref ?? null }),
      signal: AbortSignal.timeout(10_000),
    });
    // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    if (!response.ok) return whenUnknown(url, key, `${source} (${response.status})`, request);
    const answer = await response.json() as { allowed?: boolean; enabled?: boolean } | null;
    // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    if (typeof answer?.enabled === "boolean") lastKnownEnabledKept.value = answer.enabled;
    if (typeof answer?.allowed !== "boolean") return whenUnknown(url, key, `${source} (no answer)`, request);
    return answer.allowed;
  } catch (e) {
    return whenUnknown(url, key, `${source}: ${e instanceof Error ? e.message : String(e)}`, request);
  }
}

/** The words shown to staff when a send was held back. */
export function heldBackMessage(address: string): string {
  return `Testing mode is on: nothing was sent to ${address} (not on the allow-list). An Admin can add it under Integrations › Testing mode.`;
}

/** Error code recorded for a message held back by testing mode. */
export const TESTING_MODE_CODE = "testing_mode";
