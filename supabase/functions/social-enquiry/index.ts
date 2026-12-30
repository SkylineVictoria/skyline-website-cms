// SOCIAL part 5 (owner 2026-12-23): the public enquiry form of the Social module (the person has no account; the gateway checks
// the public key the browser sends). At most 20 tries from one address in ten minutes, then the human check, then social_enquiry_save with the service role;
// the logic lives in core.ts. Refuses while Social is off. Responses are never cached and send no referrer.
import { forTenant } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { selectCaptchaVerifier } from "../_shared/captcha.ts";
import { MAX_REQUEST_BYTES, handleEnquiry } from "./core.ts";
import { rtoEnv } from "../_shared/per-rto.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const captcha = selectCaptchaVerifier({ EF_CAPTCHA_SECRET_KEY: rtoEnv("EF_CAPTCHA_SECRET_KEY") ?? "", SUPABASE_URL });

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
  "Access-Control-Max-Age": "600",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  "Referrer-Policy": "no-referrer",
};
const hash = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const configuration = backendConfiguration(SUPABASE_URL, SERVICE_KEY);
  if (configuration) return json(configuration, 503);
  const length = Number(req.headers.get("content-length") ?? "0");
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (!Number.isFinite(length) || length > MAX_REQUEST_BYTES) return json({ error: "The form is too long." }, 413);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ error: "The form could not be read." }, 400); }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const ip = req.headers.get("cf-connecting-ip") ?? null;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const rate = await admin.rpc("guest_rate_hit", { p_bucket: `social:${await hash(ip ?? "unknown")}`, p_limit: 20, p_window_seconds: 600 });
  if (rate.error) return json({ error: "That did not send. Please try again." }, 503);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (rate.data !== true) return json({ error: "Too many tries. Please wait ten minutes." }, 429);
  const result = await handleEnquiry(body, ip, {
    captcha,
    rpc: async (name, args) => { const { data, error } = await admin.rpc(name, args); return { data, error }; },
  });
  return json(result.body, result.status);
}));
