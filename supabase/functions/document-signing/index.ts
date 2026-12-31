// Documents & Signatures (SIGN-01, SIGN-02). verify_jwt stays on: an administrator calls with their session, a link holder with the public
// anon key plus the token of their emailed link, and the scheduled job with the service-role key. All logic is in core.ts.
import { currentRto, forTenant } from "../_shared/tenant.ts";
import { logoBytes } from "../_shared/rto-logo.ts";
import { findAuthUserByEmail } from "../_shared/invite-delivery.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { loadLetterhead } from "../_shared/letterhead.ts";
import { readHrMailConfig, selectHrMailProvider } from "../_shared/hr-mail.ts";
import { loadEmailBranding } from "../_shared/email-html.ts";
import { HR_MAIL_ENV } from "../_shared/hr-mail-drain.ts";
import { handleSigning, readSigningRequest, SigningError, type SigningPorts } from "./core.ts";
import { GEOSCAPE_URL, searchAddresses } from "../_shared/validation/address.ts";
import { isLocalSupabaseUrl } from "../_shared/captcha.ts";
import { isServiceCaller } from "../_shared/service-role.ts";
import { rtoEnv } from "../_shared/per-rto.ts";

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Type": "application/json" };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers });
const env: Record<string, string> = { SUPABASE_URL: Deno.env.get("SUPABASE_URL") ?? "" };
for (const key of HR_MAIL_ENV) env[key] = rtoEnv(key) ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
// REPLACE-WIZARD: the AI document designer (OpenAI Responses API; model EF_DOCUMENT_DESIGN_MODEL, default gpt-4.1-mini).
const OPENAI_KEY = () => rtoEnv("OPENAI_API_KEY") ?? "";
// rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
const DESIGN_MODEL = (rtoEnv("EF_DOCUMENT_DESIGN_MODEL") ?? "").trim() || "gpt-4.1-mini";
// One question to the model, with pictures of a scanned blank document's pages (DYNAMIC-DOCUMENTS). No person's data is ever in it.
// STUDIO-DESIGN: the AI Design Assistant uses a stronger model (EF_STUDIO_DESIGN_MODEL, default gpt-4.1) and asks for a JSON answer.
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the design assistant's model; set by the EF_ secret, no rule.
const STUDIO_DESIGN_MODEL = (rtoEnv("EF_STUDIO_DESIGN_MODEL") ?? "").trim() || "gpt-4.1";
async function askModel(prompt: string, pictures: string[] = [], model = DESIGN_MODEL, jsonAnswer = false): Promise<string> {
  const input = pictures.length ? [{ role: "user", content: [{ type: "input_text", text: prompt }, ...pictures.map((image_url) => ({ type: "input_image", image_url }))] }] : prompt;
  const res = await fetch("https://api.openai.com/v1/responses", { method: "POST", headers: { authorization: `Bearer ${OPENAI_KEY()}`, "content-type": "application/json" },
    body: JSON.stringify({ model, input, ...(jsonAnswer ? { text: { format: { type: "json_object" } } } : {}) }) });
  // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
  if (!res.ok) throw new Error(`model ${res.status}`);
  const out = await res.json() as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  return out.output_text ?? out.output?.flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text ?? "";
}
const mail = { provider: selectHrMailProvider(env), config: readHrMailConfig(env) };
// The F04 wizard address boxes: the SAME Geoscape key and helper as the address-search function (the key stays on the server).
const ADDRESS_KEY = () => rtoEnv("EF_ADDRESS_SEARCH_GEOSCAPE_KEY") ?? "";
// LAB ONLY: EF_ADDRESS_SEARCH_API_URL sends the lookup to a mock, and only when SUPABASE_URL is local; otherwise plain fetch.
const ADDRESS_MOCK = (rtoEnv("EF_ADDRESS_SEARCH_API_URL") ?? "").trim().replace(/\/+$/, "");
const addressFetch: typeof fetch = ADDRESS_MOCK && isLocalSupabaseUrl(env.SUPABASE_URL)
  ? ((input: string | URL | Request, init?: RequestInit) => fetch(String(input) === GEOSCAPE_URL ? `${ADDRESS_MOCK}/v1/verify/autocomplete/AU` : input, init)) as typeof fetch
  : fetch;
// The scheduled signing tick (pg_cron, vault signing_service_role_key) is the project's service-role JWT; SUPABASE_SERVICE_ROLE_KEY may hold
// a newer sb_secret_ key that no JWT equals (2026-11-20: every tick was refused with 403). One rule with the other workers: _shared/service-role.ts.

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const service = createClient(env.SUPABASE_URL, serviceKey, { auth: { persistSession: false } });
  // The branded email layout (logo, colour, footer from Website settings; cached for five minutes per isolate).
  await loadEmailBranding(service);
  const authorization = req.headers.get("authorization") ?? "";
  const caller = createClient(env.SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY") ?? "", { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const bucket = service.storage.from("signing-documents");
  const assets = service.storage.from("template-assets");
  // deno-lint-ignore no-explicit-any
  const unwrap = (result: { data: any; error: { message: string; code?: string } | null }) => { if (result.error) throw { message: result.error.message, code: result.error.code }; return result.data; };
  const ports: SigningPorts = {
    service: async (action, args = {}) => unwrap(await service.rpc("signing_service", { p_action: action, p_hash: args.hash ?? null, p_id: args.id ?? null, p_data: args.data ?? {} })),
    admin: async (action, id = null, data = {}) => unwrap(await caller.rpc("signing_admin", { p_action: action, p_id: id, p_data: data })),
    callerRpc: async (name, args) => unwrap(await caller.rpc(name, args)),
    serviceRpc: async (name, args) => unwrap(await service.rpc(name, args)),
    assets: {
      download: async (path) => { const { data, error } = await assets.download(path); return error || !data ? null : new Uint8Array(await data.arrayBuffer()); },
    },
    storage: {
      download: async (path) => { const { data, error } = await bucket.download(path); return error || !data ? null : new Uint8Array(await data.arrayBuffer()); },
      upload: async (path, bytes, type) => !(await bucket.upload(path, bytes, { contentType: type ?? "application/pdf", upsert: false })).error,
      remove: async (paths) => { await bucket.remove(paths); },
      signedUrl: async (path, seconds, name) => { const { data, error } = await bucket.createSignedUrl(path, seconds, name ? { download: name } : undefined); return error || !data ? null : data.signedUrl; },
    },
    files: {
      // only the two Document Studio buckets
      download: async (name, path) => { if (name !== "studio-assets") return null; const { data, error } = await service.storage.from(name).download(path); return error || !data ? null : new Uint8Array(await data.arrayBuffer()); },
      upload: async (name, path, bytes, type) => name === "studio-issued" && !(await service.storage.from(name).upload(path, bytes, { contentType: type, upsert: false })).error,
    },
    letterhead: () => loadLetterhead(service),
    ownDetails: async () => {
      const rto = currentRto();
      if (!rto || rto.founding) return null;
      const s = unwrap(await service.from("cms_settings").select("name, short_name, legal_name, abn, rto, cricos, address, email, phone, website, primary_color, logo").eq("tenant_id", rto.id).maybeSingle()) ?? {};
      const of = (v: unknown, or = "") => String(v ?? "").replace(/\s+/g, " ").trim() || or;
      return { name: of(s.name, rto.name), short: of(s.short_name, rto.short), legal: of(s.legal_name), abn: of(s.abn), rto: of(s.rto), cricos: of(s.cricos), address: of(s.address), email: of(s.email), phone: of(s.phone), website: of(s.website, rto.website ?? ""), color: of(s.primary_color), logo: await logoBytes(service, s.logo) };
    },
    portalAccount: {
      create: async (email, name, password) => {
        const found = await findAuthUserByEmail(service, email);
        if (found.error) throw new Error(found.error);
        if (found.user) return "exists";
        const { error } = await service.auth.admin.createUser({ email, password, email_confirm: true,
          user_metadata: { name, portal_password_set_at_signing: new Date().toISOString() } });
        if (error) { if (/already|exists|registered/i.test(error.message)) return "exists"; throw new Error(error.message); }
        return "created";
      },
      setAtSigning: async (email) => {
        const found = await findAuthUserByEmail(service, email.toLowerCase());
        if (!found.user) return false;
        const { data } = await service.auth.admin.getUserById(found.user.id);
        return !!(data?.user?.user_metadata as Record<string, unknown> | undefined)?.portal_password_set_at_signing;
      },
      changeEmail: async (authUserId, email) => {
        const { error } = await service.auth.admin.updateUserById(authUserId, { email, email_confirm: true });
        if (error) throw new Error(/already|registered|exists/i.test(error.message)
          ? "This email already signs in to another account, so the agency admin's login could not be moved to it."
          : `The sign-in email could not be changed: ${error.message}`);
      },
    },
    mail,
    abr: { guid: rtoEnv("EF_ABR_GUID") || rtoEnv("ABR_GUID") || "" },
    // Fallback only: the Google Maps key saved in Integrations > Connections (Vault) wins (core.ts placesKey).
    places: { key: rtoEnv("EF_GOOGLE_MAPS_KEY") || "" },
    ...(OPENAI_KEY() ? { designer: (prompt: string) => askModel(prompt), studioDesigner: (prompt: string, pictures: string[]) => askModel(prompt, pictures, STUDIO_DESIGN_MODEL, true), designerModel: { provider: "openai", model: STUDIO_DESIGN_MODEL }, reader: (prompt: string, pictures: string[]) => askModel(prompt, pictures) } : {}),
    address: (query) => searchAddresses(query, ADDRESS_KEY(), addressFetch),
    isServiceCaller: isServiceCaller(authorization, serviceKey, env.SUPABASE_URL),
    uuid: () => crypto.randomUUID(),
    later: (work) => {
      // deno-lint-ignore no-explicit-any
      const runtime = (globalThis as any).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(work.catch(() => undefined)); else return work.then(() => undefined, () => undefined);
    },
  };
  try {
    const { body, upload } = await readSigningRequest(req);
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 64) || null;
    return json(await handleSigning({ body, upload, ip, userAgent: (req.headers.get("user-agent") ?? "").slice(0, 400) || null }, ports));
  } catch (error) {
    return error instanceof SigningError ? json({ error: error.message }, error.status) : json({ error: "The signing request could not be completed." }, 400);
  }
}));
