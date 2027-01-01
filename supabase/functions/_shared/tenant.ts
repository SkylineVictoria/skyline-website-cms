/**
 * MULTI-TENANT: the one place an Edge Function learns which RTO a request is for, and the one place its calls to our own backend are held to it.
 *
 *   Deno.serve(forTenant(handler))                       the RTO of the web address (x-tenant-domain, else the browser's Origin)
 *   Deno.serve(forTenant(handler, { find: ... }))        the RTO of a linked computer, a provider account or a key in the address
 *   Deno.serve(forTenant(handler, { platform: true }))   no RTO data: lookups on official data
 *
 * While the handler runs, every request it makes to this project is marked: a service-key call carries x-skyline-tenant, so the database runs it
 * as tenant_service, which row security holds to that RTO; a call made as the signed-in person carries the web address, so their role is
 * checked in that RTO. File calls with the service key are checked against the RTO first. A service-key call with no RTO is refused, never
 * answered for "everybody". The handler still proves the caller and the permission; this proves the RTO.
 *
 * It also answers per-rto.ts: another RTO never gets SLIT's service settings, addresses or name.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { isServiceCaller } from "./service-role.ts";
import { sayBuiltIn, sayFor, setRtoHook } from "./per-rto.ts";

export interface Rto { id: string; founding: boolean; name: string; short: string; prefix: string; emailDomain: string | null; website: string | null; mainHost: string | null; timezone?: string; cricos?: string; microsoft?: string | null; hosts: string[]; env: Record<string, string>; modulesOff?: string[]; inactive?: boolean }
type Store = { rto: Rto | null; host: string | null; site: string | null; platform: boolean; proven?: boolean };
export type PlatformRpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
/** Answers what the database is asked: ["device", hash], ["connection", id], ["stripe_account", id], ["founding", ""]. */
export type Finder = (request: Request) => Promise<[string, string] | null> | [string, string] | null;
export interface TenantOptions { find?: Finder; platform?: boolean; allowNone?: (request: Request) => boolean }

const scope = new AsyncLocalStorage<Store>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const env = (name: string) => { try { return Deno.env.get(name) ?? ""; } catch { return ""; } };
const realFetch: typeof fetch = globalThis.fetch.bind(globalThis);
/** Settings that belong to one organisation. The ones not named here belong to the platform (its app registrations, official lookups, switches). */
const OWN = /^(EF_(POSTMARK_SERVER_TOKEN|HR_EMAIL_FROM|HR_ADMIN_NOTIFY_TO|CLICKSEND_|MICROSOFT365_|SHAREPOINT_BACKUP_|USI_|AZURE_DOCUMENT_|DOCUMENT_EXTRACTION_(PROVIDER|ROUTES)|GOOGLE_MAPS_KEY|ADDRESS_SEARCH_GEOSCAPE_KEY|PAYMENT_RETURN_ORIGINS)|OPENAI_API_KEY)/;

/** The app an organisation connects its own account through is Skyline's, kept under its own names: the first organisation's keys are never used for another one. */
const PLATFORM_APP: Record<string, string> = { EF_STRIPE_CLIENT_ID: "EF_PLATFORM_STRIPE_CLIENT_ID", EF_STRIPE_CLIENT_SECRET: "EF_PLATFORM_STRIPE_CLIENT_SECRET" };
const MICROSOFT_APP: Record<string, string> = { EF_MICROSOFT365_CLIENT_ID: "EF_PLATFORM_MICROSOFT_CLIENT_ID", EF_MICROSOFT365_CLIENT_SECRET: "EF_PLATFORM_MICROSOFT_CLIENT_SECRET" };
function ownSetting(name: string, rto: Rto, store: Store | undefined): string {
  if (PLATFORM_APP[name]) return env(PLATFORM_APP[name]);
  if (name === "EF_STRIPE_CONNECT_SCOPE") return "read_write";
  if (name === "EF_INTEGRATIONS_OAUTH_REDIRECT_URI") return siteOf(store) ? `${siteOf(store)}/admin/integrations/credentials` : "";
  // Microsoft 365: all of the organisation's own app, or Skyline's app in the organisation that approved it. Never a mix.
  if (!rto.env.EF_MICROSOFT365_CLIENT_SECRET && rto.microsoft && (MICROSOFT_APP[name] || name === "EF_MICROSOFT365_TENANT_ID")) return MICROSOFT_APP[name] ? env(MICROSOFT_APP[name]) : rto.microsoft;
  return OWN.test(name) || rto.env[name] ? rto.env[name] ?? "" : env(name);
}

/** The RTO in hand, or null in platform work. */
export const currentRto = (): Rto | null => scope.getStore()?.rto ?? null;
/** Where a PDF says it was signed: the first organisation's city stays as it is; another organisation's is its country. */
export const signedIn = (): string | undefined => (currentRto()?.founding === false ? "Australia" : undefined);
export const currentTenant = (): string | null => currentRto()?.id ?? null;
/** Platform work that is not about one RTO: finding which RTO an account belongs to. */
export const asPlatform = <T>(work: () => Promise<T>): Promise<T> => scope.run({ rto: null, host: null, site: null, platform: true }, work);
/** Work for one RTO at a time, e.g. messages about several accounts. The id must come from the database, never from a message. */
export async function asTenant<T>(tenant: string, work: () => Promise<T>): Promise<T> {
  const rto = await openRto("id", tenant);
  if (!rto || rto.inactive) throw new Error("No organisation");
  return await scope.run({ rto, host: null, site: null, platform: false }, work);
}

const siteOf = (store: Store | undefined): string | null => store?.site ?? (store?.rto?.mainHost ? `https://${store.rto.mainHost}` : null);
function words(text: string): string {
  const store = scope.getStore(), rto = store?.rto;
  return !rto || rto.founding ? text : sayFor(text, { ...rto, site: siteOf(store) });
}
setRtoHook({
  key: () => currentRto()?.id ?? "platform",
  env: (name) => {
    const store = scope.getStore(), rto = store?.rto;
    if (name === "EF_HR_PUBLIC_SITE_URL") return (!rto || rto.founding ? env(name) : siteOf(store)) || undefined;
    return (rto && !rto.founding ? ownSetting(name, rto, store) : env(name)) || undefined;
  },
  words,
  short: () => { const rto = currentRto(); return !rto || rto.founding ? "Skyline" : rto.short; },
  cricos: () => { const rto = currentRto(); return !rto || rto.founding ? null : rto.cricos ?? ""; },
  builtIn: (text) => { const store = scope.getStore(), rto = store?.rto; return !rto || rto.founding ? text : sayBuiltIn(text, { ...rto, site: siteOf(store), zone: rto.timezone }); },
  zone: () => { const rto = currentRto(); return !rto || rto.founding ? null : rto.timezone ?? null; },
  site: () => siteOf(scope.getStore()),
  path: () => { const rto = currentRto(); return !rto || rto.founding ? "" : `/rto/${rto.id}`; },
});
/** Work on the sign-in of the person who asked for it, after a link or code sent to their own email proved it is them. */
export const provenPerson = <T>(work: () => Promise<T>): Promise<T> => { const store = scope.getStore(); return store ? scope.run({ ...store, proven: true }, work) : work(); };
/** An address the browser asked to be sent back to, kept only when it is one of this RTO's own. */
export function ownAddress(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try { return (currentRto()?.hosts ?? []).includes(new URL(value).hostname) ? value : undefined; } catch { return undefined; }
}

/** Hostname as the database keeps it, or null when it is not one. */
export function cleanHost(value: string | null): string | null {
  const host = (value ?? "").trim().toLowerCase().replace(/\.$/, "");
  return host && host.length <= 253 && /^[a-z0-9.-]+$/.test(host) && host.split(".").every((p) => p && p.length < 64 && !p.startsWith("-") && !p.endsWith("-")) ? host : null;
}
/** The web address a request names. The agency portal names the RTO it is working with while it stays on its own address, so the header may
 * differ from Origin; naming an RTO gives no access, the database checks the person's membership in it. */
export function hostOf(request: Request): { host: string | null; bad: boolean } {
  const named = request.headers.get("x-tenant-domain"), origin = request.headers.get("origin");
  if (named?.trim()) { const host = cleanHost(named); return { host, bad: !host }; }
  if (origin?.trim() && origin !== "null") { try { const host = cleanHost(new URL(origin).hostname); return { host, bad: !host }; } catch { return { host: null, bad: true }; } }
  return { host: null, bad: false };
}

const isServiceKey = (headers: Headers) => {
  const token = (headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim() || (headers.get("apikey") ?? "");
  return !!token && [env("SUPABASE_SERVICE_ROLE_KEY"), env("SUPABASE_SECRET_KEY")].includes(token);
};
const platformRpc: PlatformRpc = async (name, args = {}) => {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const answer = await realFetch(`${env("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(args),
  });
  if (!answer.ok) { await answer.body?.cancel(); throw new Error(`${name} answered ${answer.status}`); }
  return await answer.json();
};
const openRto = async (kind: string, value: string) => await platformRpc("tenant_open", { p_kind: kind, p_value: value }) as Rto | null;
/** Whether a login may be shown to this RTO: its own people, and for the first RTO also logins that belong nowhere. */
export const loginsShownHere = async (users: string[]) => new Set(currentTenant() ? await platformRpc("tenant_logins_shown", { p_tenant: currentTenant(), p_users: users }) as string[] : []);
/** Which RTOs own these social accounts. */
export const socialOwners = async (external: string[]) => await platformRpc("tenant_social_owners", { p_external: external }) as { external_id: string; tenant_id: string }[];

/** Sign-in emails of an RTO other than the first (rto-auth-mail.ts). */
export interface AuthMail { url: URL; path: string; email: string; body: Record<string, unknown>; hosts: string[]; send: typeof fetch }
let authMailer: ((mail: AuthMail) => Promise<Response>) | null = null;
export const setAuthMailer = (mailer: (mail: AuthMail) => Promise<Response>) => { authMailer = mailer; };
const authAnswer = (status: number, msg: string) => new Response(JSON.stringify({ code: status, msg }), { status, headers: { "Content-Type": "application/json" } });

/** Bucket and paths a Storage call touches, or null when it touches no file (reading a bucket's settings). */
async function filesOf(url: URL, method: string, init: RequestInit | undefined, input: RequestInfo | URL): Promise<{ bucket: string; paths: string[]; write: boolean } | null> {
  const body = async () => {
    const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
    try { return typeof raw === "string" ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { return {}; }
  };
  const parts = (url.pathname.split("/storage/v1/")[1] ?? "").split("/").map(decodeURIComponent);
  if (parts[0] === "bucket") return null;
  if (parts[0] === "upload") return { bucket: "", paths: ["?"], write: true };
  if (parts[0] === "render") parts.splice(0, 2);
  else if (parts[0] === "object") parts.shift();
  if (["copy", "move"].includes(parts[0])) {
    const b = await body();
    return { bucket: String(b.bucketId ?? ""), paths: [String(b.sourceKey ?? ""), String(b.destinationKey ?? "")], write: true };
  }
  if (parts[0] === "list" || parts[0] === "list-v2") { const b = await body(); return { bucket: parts[1] ?? "", paths: [`${String(b.prefix ?? "").replace(/\/+$/, "")}/`], write: false }; }
  let write = ["POST", "PUT"].includes(method.toUpperCase());
  if (parts[0] === "upload") { parts.splice(0, 2); write = true; }
  else if (["sign", "public", "authenticated", "info"].includes(parts[0])) { const kind = parts.shift(); if (kind === "info" && ["public", "authenticated"].includes(parts[0])) parts.shift(); write = false; }
  const bucket = parts.shift() ?? "";
  if (parts.length && parts.join("/")) return { bucket, paths: [parts.join("/")], write };
  const b = await body(), many = (b.paths ?? b.prefixes) as unknown;
  return { bucket, paths: Array.isArray(many) ? many.map(String) : ["?"], write: false };
}

/** Every request this isolate makes goes through here. Requests to our own project are held to the RTO; a message to an outside service
 * (email, text, AI) says the RTO's name, never SLIT's. */
async function scopedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const store = scope.getStore();
  const base = env("SUPABASE_URL").replace(/\/$/, "");
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!store || !base) return await realFetch(input, init);
  if (!href.startsWith(`${base}/`)) return await realFetch(input, store.rto && !store.rto.founding && typeof init?.body === "string" ? { ...init, body: words(init.body) } : init);
  const url = new URL(href), area = url.pathname.split("/")[1];
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.delete("x-skyline-tenant");
  if (area === "auth" && store.rto) {
    const rto = store.rto, raw = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
    let body: Record<string, unknown> = {}; try { body = typeof raw === "string" && raw ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { /* not JSON */ }
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase(), path = url.pathname.replace(/^\/auth\/v1/, ""), email = String(body.email ?? "").trim().toLowerCase();
    const user = /^\/admin\/users\/([0-9a-f-]{36})$/i.exec(path)?.[1] ?? null;
    // A link, a new password, a new sign-in email or a deletion, for a person who also signs in at another RTO (or runs the platform): only that person.
    if (!store.proven && ((user && ["PUT", "DELETE"].includes(method)) || path === "/admin/generate_link") && await platformRpc("tenant_login_elsewhere", { p_tenant: rto.id, p_user: user, p_email: user ? null : email }) !== false) {
      return authAnswer(403, "This person also signs in at another organisation, so only they can change their sign-in.");
    }
    if (!rto.founding && ["/invite", "/recover", "/otp"].includes(path)) return authMailer && email ? await authMailer({ url, path, email, body, hosts: rto.hosts, send: realFetch }) : authAnswer(503, "Email is not set up for this organisation yet.");
  }
  if (isServiceKey(headers)) {
    const rto = store.rto;
    if (!store.platform && !rto && area !== "auth") throw new Error("This work names no organisation");
    if (rto && ["rest", "functions"].includes(area)) headers.set("x-skyline-tenant", rto.id);
    if (rto && area === "storage") {
      const files = await filesOf(url, init?.method ?? (input instanceof Request ? input.method : "GET"), init, input);
      if (files && await platformRpc("tenant_files_allowed", { p_tenant: rto.id, p_bucket: files.bucket, p_paths: files.paths, p_write: files.write }) !== true) {
        return new Response(JSON.stringify({ statusCode: "404", error: "not_found", message: "Object not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
    }
  } else if (store.host && !headers.has("x-tenant-domain")) headers.set("x-tenant-domain", store.host);
  return await realFetch(input, { ...init, headers });
}
if (typeof Deno !== "undefined") globalThis.fetch = scopedFetch as typeof fetch;

const refused = (message: string, status: number, request: Request) => new Response(JSON.stringify({ error: message }), {
  status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": request.headers.get("origin") ?? "*", Vary: "Origin" },
});
/** The database's queue starts and our own functions name the RTO by id: with the service key, or the worker secret two functions use. */
function ownServer(request: Request): boolean {
  if (isServiceCaller(request.headers.get("authorization"), env("SUPABASE_SERVICE_ROLE_KEY"), env("SUPABASE_URL"))) return true;
  const secret = request.headers.get("x-worker-secret") ?? "";
  return secret.length >= 16 && [env("DOCUMENT_EXTRACTION_WORKER_SECRET"), env("PUBLIC_ASSISTANT_WORKER_SECRET")].includes(secret);
}

/** The part of Skyline a function belongs to; an organisation without that part gets no answer from it. */
const PART: Record<string, string> = {
  "attendance-agent": "attendance", "attendance-files": "attendance", "board-photo": "board", "booking-guest": "bookings", "calendly-admin": "bookings", "career-writer": "career",
  "compliance-auditor": "compliance", "compliance-pack": "compliance", "digital-id-check": "digital_id", "intake-groups": "communication", "public-assistant": "assistant", "public-assistant-index": "assistant",
  "social-enquiry": "social", "social-inbox": "social", "social-insights": "social", "social-maker": "social", "social-publish": "social", "social-webhook": "social", "support-ticket-mail": "support", "xero-push": "hr",
  "portal-self-register": "agencies", "omara-discovery": "agencies",
};
const partOf = (request: Request) => { const path = new URL(request.url).pathname.split("/").filter(Boolean); return PART[path[path.indexOf("v1") + 1] ?? ""] ?? null; };

/** Wraps a function's handler. See the top of this file. */
export function forTenant(handler: (request: Request) => Response | Promise<Response>, options: TenantOptions = {}) {
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") {
      const answer = await handler(request), headers = new Headers(answer.headers), allowed = headers.get("Access-Control-Allow-Headers");
      if (allowed && allowed !== "*" && !/x-tenant-domain/i.test(allowed)) headers.set("Access-Control-Allow-Headers", `${allowed}, x-tenant-domain`);
      return new Response(answer.body, { status: answer.status, headers });
    }
    let rto: Rto | null = null, host: string | null = null;
    try {
      const named = request.headers.get("x-skyline-tenant");
      if (named) {
        if (!UUID.test(named) || !ownServer(request)) return refused("Not allowed", 403, request);
        rto = await openRto("id", named);
        if (!rto || rto.inactive) return refused("This organisation is not active", 403, request);
      }
      if (!rto && options.find) { const asked = await options.find(request.clone()); if (asked) rto = await openRto(...asked); }
      if (!rto && !options.find) {
        const from = hostOf(request);
        if (from.bad) return refused("Website unavailable for this address", 400, request);
        if (from.host) rto = await openRto("host", host = from.host);
      }
      // 503 for a computer or a provider: they keep what they have and try again, so nothing is lost while an RTO is suspended.
      if (rto?.inactive) return refused("This organisation is not active", options.find ? 503 : 403, request);
      const part = partOf(request);
      if (rto && part && rto.modulesOff?.includes(part)) return refused("This part of Skyline is switched off for your organisation.", options.find ? 503 : 403, request);
    } catch (cause) {
      console.error("tenant:", cause instanceof Error ? cause.message : "failed");
      return refused("Something went wrong on our side. Please try again.", 503, request);
    }
    if (!rto && options.platform) return await scope.run({ rto: null, host: null, site: null, platform: true }, async () => await handler(request));
    if (!rto && !options.allowNone?.(request)) return refused("Website unavailable for this address", 403, request);
    let site: string | null = null;
    try { const origin = new URL(request.headers.get("origin") ?? ""); if (rto?.hosts.includes(origin.hostname)) site = origin.origin; } catch { /* no browser */ }
    const store: Store = { rto, host, site, platform: false };
    const answer = await scope.run(store, async () => await handler(request));
    if (!rto || rto.founding || !answer.body || !/^(application\/json|text\/(plain|html))/i.test(answer.headers.get("Content-Type") ?? "")) return answer;
    const headers = new Headers(answer.headers); headers.delete("Content-Length");
    const to = { ...rto, site: siteOf(store), zone: rto.timezone }, said = sayFor(await answer.text(), to);
    // An error is always the code's own sentence, so "Skyline" in it is the organisation's system.
    return new Response(answer.ok ? said : said.replace(/"error"\s*:\s*"(?:[^"\\]|\\.)*"/g, (part) => sayBuiltIn(part, to)), { status: answer.status, headers });
  };
}
