import { createClient } from "@supabase/supabase-js";
import { pageHost } from "@/lib/tenantHost";
import { reportFunctionError, reportIfFunctionFailed } from "@/lib/functionErrorReport";
import { FRIENDLY_ERROR, friendlyErrorBody, logTechnicalError } from "@/lib/dbErrors";
import { noteRequest } from "@/lib/liveData";
import { pinFunctionRegion } from "@/lib/functionRegion";

/**
 * Single shared Supabase client for the whole app (singleton).
 * Reads the project URL + anon key that the platform injects into .env.
 */
const supabaseUrl = import.meta.env.VITE_PUBLIC_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY as string;

if (!supabaseUrl || !supabaseAnonKey) {
  // Surfaced in the console only; the UI shows a friendly error state instead.
  console.error("Supabase environment variables are missing. Please reconnect the backend.");
}

/** Reports an Edge Function 5xx seen outside the shared client (raw fetch / XHR callers), as an anonymous or signed-in reporter. */
export function reportFunctionFailure(name: string, status: number, errorText: string, authorization?: string | null): void {
  reportFunctionError(name, status, errorText, { supabaseUrl, apikey: supabaseAnonKey, authorization });
}

/** FRIENDLY-ERRORS (2026-12-03): data, file and Edge Function answers get friendly error text (src/lib/dbErrors.ts); sign-in answers do not. */
const FRIENDLY_AREA = /\/(rest|storage|functions)\/v1\//;
// A page being left (reload, link, sign-out redirect) cuts its requests off: that is not a failure to report. Reset when it is shown again (back / forward cache).
let leavingPage = false;
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => { leavingPage = true; });
  window.addEventListener("beforeunload", () => { leavingPage = true; });
  window.addEventListener("pageshow", () => { leavingPage = false; });
}
const apiPath = (url: string) => { try { return new URL(url).pathname; } catch { return url.split("?")[0]; } };

/** A failed answer whose error text is system wording: the same status and headers, the body's message made friendly, the original logged. */
async function friendlyFailure(url: string, response: Response): Promise<Response> {
  if (!(response.headers.get("Content-Type") ?? "").includes("json")) {
    if (response.status < 500) return response;  // rule-policy: technical friendly-errors only gateway 5xx text pages are replaced
    // A gateway's HTML / text error page (502, 504): never shown as it is.
    logTechnicalError(`${response.status} ${apiPath(url)}`, await response.clone().text().catch(() => ""));  // rule-policy: technical friendly-errors the raw gateway page goes to the console
    return new Response(JSON.stringify({ code: `HTTP${response.status}`, message: FRIENDLY_ERROR, details: null, hint: null }), { status: response.status, statusText: response.statusText, headers: { "Content-Type": "application/json" } });  // rule-policy: technical friendly-errors the friendly body keeps the HTTP status
  }
  let body: unknown;
  try { body = await response.clone().json(); } catch { return response; }
  const friendly = friendlyErrorBody(body);
  if (!friendly) return response;
  logTechnicalError(`${response.status} ${apiPath(url)}`, body);
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  return new Response(JSON.stringify(friendly), { status: response.status, statusText: response.statusText, headers });
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: async (rawInput, init) => {
      // AU-REGION (owner 2026-12-22): every Edge Function call runs in Sydney (forceFunctionRegion; src/lib/functionRegion.ts).
      const input = typeof rawInput === "string" ? pinFunctionRegion(rawInput)
        : rawInput instanceof URL ? new URL(pinFunctionRegion(rawInput.href))
        : pinFunctionRegion(rawInput.url) === rawInput.url ? rawInput : new Request(pinFunctionRegion(rawInput.url), rawInput);
      const headers = new Headers(init?.headers);
      // The organisation comes from the page's own address, never from a query string, saved data or an ID in the request.
      // The database checks the person's membership of it separately.
      headers.set("x-tenant-domain", pageHost());
      // A sign-in renewal that never answers (a phone on a weak network, a tab woken from sleep) holds supabase-js's session lock,
      // and every other request then waits behind it: the app sat on Loading for ever. Give auth calls 20 seconds; the library
      // treats the abort as a network error and tries again later, so nobody is signed out by it.
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      let signal = init?.signal ?? undefined;
      if (rawUrl.includes("/auth/v1/") && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        const limit = AbortSignal.timeout(20000);
        signal = signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, limit]) : signal ?? limit;
      }
      const friendlyArea = FRIENDLY_AREA.test(rawUrl);
      let response: Response;
      try {
        response = await fetch(input, { ...init, headers, signal });
      } catch (cause) {
        // FRIENDLY-ERRORS: a dropped connection on a data call reads "Couldn't load this page..." instead of "TypeError: Failed to fetch".
        // Auth calls keep the network error (the library retries on it); a caller's own abort stays an abort.
        if (!friendlyArea || leavingPage || (cause instanceof DOMException && cause.name === "AbortError" && init?.signal?.aborted)) throw cause;
        logTechnicalError(`request failed: ${apiPath(rawUrl)}`, cause);
        return new Response(JSON.stringify({ code: "NETWORK", message: FRIENDLY_ERROR, details: null, hint: null, technical: String(cause) }),
          { status: 503, headers: { "Content-Type": "application/json" } });  // rule-policy: technical friendly-errors a dropped connection answers as a 503
      }
      // An Edge Function that answered 5xx / 546 is reported for the daily health check (2026-11-20), as the same signed-in person.
      reportIfFunctionFailed(rawUrl, response, { supabaseUrl, apikey: supabaseAnonKey, authorization: headers.get("Authorization") });
      // LIVE-DATA (owner 2026-12-10): a write that succeeded tells the open screens to load their data again (src/lib/liveData.ts).
      if (response.ok) noteRequest(rawUrl, init?.method ?? (input instanceof Request ? input.method : "GET"), init?.body);
      return friendlyArea && !response.ok ? friendlyFailure(rawUrl, response) : response;
    },
  },
  auth: {
    // Stay signed in until an explicit Log out: the session is kept in localStorage (the default) and renewed with the refresh
    // token, however long the app was closed. No time-box or inactivity limit is applied here; any such limit is a project setting.
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    // Implicit flow (the supabase-js default) returns the recovery token in the
    // URL hash, which the /reset-password page reads when a reset link opens.
    // Pinned explicitly so a future library default change can never silently
    // break the recovery landing experience.
    flowType: "implicit",
  },
});

// A server function that was stopped gives no message of its own, and the library then says "Edge Function returned a non-2xx status code": plain words instead.
// A screen with its own words for that step keeps them.
// rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): plain words when a server function was stopped; no configurable value.
{
  type Invoke = typeof supabase.functions.invoke;
  const shared = Object.getPrototypeOf(supabase.functions) as { invoke: Invoke }, original = shared.invoke;
  shared.invoke = (async function (this: unknown, ...args: Parameters<Invoke>) {
    const answer = await original.apply(this as never, args) as { error: unknown };
    if (answer.error instanceof Error && /^(Edge Function returned a non-2xx|Failed to send a request to the Edge Function|Relay Error)/.test(answer.error.message)) answer.error.message = FRIENDLY_ERROR;
    return answer;
  }) as Invoke;
}

// SIGN-OUT-ENDED-SESSION: when the server no longer has the session (403 session_not_found, e.g. a Switch view session that was
// ended), auth-js returns an error and keeps the old session in this browser, so the login page sent the person straight back
// in. A local or global sign-out always clears this browser's session; only "others" keeps it.
{
  type SignOut = typeof supabase.auth.signOut;
  const original: SignOut = supabase.auth.signOut.bind(supabase.auth);
  const auth = supabase.auth as unknown as { _removeSession?: () => Promise<void>; storageKey?: string };
  supabase.auth.signOut = (async (options?: Parameters<SignOut>[0]) => {
    const result = await original(options);
    if (!result.error || options?.scope === "others") return result;
    try { await auth._removeSession?.(); } catch { /* storage cleared below */ }
    try { if (auth.storageKey) window.localStorage.removeItem(auth.storageKey); } catch { /* storage unavailable */ }
    return { error: null };
  }) as SignOut;
}

// supabase-js already refreshes when a hidden tab becomes visible again; this also covers the network returning and a device
// waking from sleep, where the page can stay "visible" but its refresh timer was frozen. startAutoRefresh is safe to repeat.
if (typeof window !== "undefined") {
  const kick = () => { if (document.visibilityState === "visible") void supabase.auth.startAutoRefresh(); };
  window.addEventListener("online", kick);
  window.addEventListener("focus", kick);
  document.addEventListener("visibilitychange", kick);
}
