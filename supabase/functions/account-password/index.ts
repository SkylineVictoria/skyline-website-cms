/**
 * account-password (CHANGE-PASSWORD, owner 2026-12-24): a signed-in person changes their OWN password. verify_jwt = true.
 * - { action: "change", current, password } : My profile / My account. The current password is checked with the sign-in service.
 * - { action: "set", password }             : a page opened from an emailed link (reset, invitation), or a person told to choose a new password.
 * - { action: "reset", redirectTo }         : emails a reset link to the login's own email, never to an address in the request.
 * - { action: "switch", organisation }      : MULTI-TENANT, opens another organisation the person belongs to: a one-time sign-in for its own address.
 * The change is made with the person's own session, so this device stays signed in and the sign-in service ends every other session.
 * Refused in Switch view and for an inactive login; the database refuses the same for a call made straight to the sign-in service
 * (account_password_guard). A password is never logged, stored or returned.
 */
import { forTenant, ownAddress, provenPerson } from "../_shared/tenant.ts";
import "../_shared/rto-auth-mail.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { activationSite, sendAccountEmail } from "../_shared/activation-mail.ts";
import { loadRules, ruleNumber } from "../_shared/business-rules.ts";
import { heldBackMessage, sendAllowed } from "../_shared/testing-mode.ts";
import { institutionTimeZone, loadInstitutionTimeZone } from "../_shared/time-zone.ts";
import { changedEmail, currentPasswordRefusal, MESSAGES, newPasswordRefusal, saveRefusal, sessionRefusal, type PasswordState, type Refusal } from "./core.ts";
import { rtoEnvAll } from "../_shared/per-rto.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (r: Refusal) => json({ error: r.error, code: r.code }, r.status);
const URL_ = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function sessionId(token: string): string | null {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return (JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4))) as { session_id?: string }).session_id ?? null;
  } catch { return null; }
}
async function auth(path: string, method: string, bearer: string, body?: unknown) {
  const response = await fetch(`${URL_}/auth/v1/${path}`, { method, headers: { apikey: ANON, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000) });
  const answer = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { status: response.status, code: String(answer.error_code ?? ""), message: String(answer.msg ?? ""), answer };
}

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!URL_ || !ANON || !SERVICE) return json({ error: "Edge Function configuration is unavailable." }, 503);
  try {
    const header = req.headers.get("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    // The sign-in service answers for the session itself: one that was signed out is refused here.
    const who = token ? await auth("user", "GET", token) : null;
    const userId = typeof who?.answer.id === "string" ? who.answer.id : "";
    if (!who || who.status !== 200 || !userId) return refuse({ status: 401, code: "session_expired", error: MESSAGES.expired });

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = body.action;
    if (action !== "change" && action !== "set" && action !== "reset" && action !== "switch") return json({ error: "Unknown action." }, 400);

    const service = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
    const read = await service.rpc("account_password_state", { p_user: userId, p_session: sessionId(token) });
    if (read.error) return json({ error: MESSAGES.failed, code: "failed" }, 503);
    const state = read.data as PasswordState | null;
    const stopped = sessionRefusal(state, action);
    if (stopped || !state) return refuse(stopped ?? { status: 401, code: "session_expired", error: MESSAGES.expired });
    const note = async (event: string) => {
      const { error } = await service.rpc("account_password_note", { p_user: userId, p_event: event, p_actor: userId });
      if (error) console.warn("account-password: the log entry was not written", event, error.message);
      return !error;
    };

    if (action === "switch") {
      // The list is the person's own, read with their session: only active organisations they belong to, and never in Switch view.
      const own = createClient(URL_, ANON, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
      const { data: list } = await own.rpc("my_organisations");
      const to = (Array.isArray(list) ? list as { id: string; host: string; here: boolean }[] : []).find((o) => o.id === body.organisation && !o.here);
      if (!to) return json({ error: "You do not have access to that organisation.", code: "no_access" }, 403);
      const made = await provenPerson(() => service.auth.admin.generateLink({ type: "magiclink", email: state.email }));
      const code = made.data?.properties?.hashed_token;
      if (made.error || !code) return json({ error: "The other organisation could not be opened. Try again.", code: "failed" }, 502);
      await note("organisation_opened");
      return json({ ok: true, host: to.host, code });
    }
    if (action === "reset") {
      // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): nothing leaves for an address outside the testing-mode allow-list; no configurable value.
      if (!(await sendAllowed("email", state.email, "auth_reset"))) return json({ error: heldBackMessage(state.email), code: "held_back" }, 409);
      const anon = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error } = await anon.auth.resetPasswordForEmail(state.email, ownAddress(body.redirectTo) ? { redirectTo: ownAddress(body.redirectTo) } : undefined);
      if (error) return json({ error: error.status === 429 ? MESSAGES.asked : "The link could not be sent. Try again later.", code: error.status === 429 ? "too_many" : "failed" }, error.status === 429 ? 429 : 502);
      await note("reset_asked");
      return json({ ok: true, email: state.email });
    }

    const rules = await loadRules(service, ["auth.password_min_students_agents"]);
    const weak = newPasswordRefusal(body.password, Math.max(6, ruleNumber(rules, "auth.password_min_students_agents", 6)));
    if (weak) return refuse(weak);

    if (action === "change") {
      const checked = await auth("token?grant_type=password", "POST", ANON, { email: state.email, password: String(body.current ?? "") });
      const wrong = currentPasswordRefusal(checked.status, checked.code);
      if (wrong) {
        // Five wrong tries stop only when each one is counted, so an uncounted try is not answered as a normal one.
        if (wrong.code === "wrong_password" && !(await note("wrong"))) return json({ error: MESSAGES.failed, code: "failed" }, 503);
        return refuse(wrong);
      }
      // The check opened a session of its own: it is closed at once.
      if (typeof checked.answer.access_token === "string") await auth("logout?scope=local", "POST", checked.answer.access_token).catch(() => undefined);
      if (body.current === body.password) return refuse({ status: 400, code: "same_password", error: MESSAGES.same });
    }

    const ticket = await service.rpc("account_password_ticket", { p_user: userId });
    if (ticket.error) return json({ error: MESSAGES.failed, code: "failed" }, 503);
    const saved = await auth("user", "PUT", token, { password: body.password, ...(action === "change" ? { current_password: body.current } : {}) });
    const failed = saveRefusal(saved.status, saved.code, saved.message);
    if (failed) return refuse(failed);
    await note(action === "change" ? "changed" : "set");
    // The first password of a new login is not a change: no email.
    if (state.hasPassword) {
      EdgeRuntime.waitUntil((async () => {
        const env = rtoEnvAll();
        await loadInstitutionTimeZone(service);
        const sent = await sendAccountEmail(env, { to: state.email, ...changedEmail(state.name, new Date(), institutionTimeZone(), activationSite(env)) });
        if ("error" in sent) console.warn("account-password: the password-changed email was not sent", sent.error);
      })().catch(() => undefined));
    }
    return json({ ok: true });
  } catch (error) {
    console.error("account-password failed", error instanceof Error ? error.name : "error");
    return json({ error: MESSAGES.failed, code: "failed" }, 500);
  }
}));

// deno-lint-ignore no-explicit-any
declare const EdgeRuntime: { waitUntil: (p: Promise<any>) => void };
