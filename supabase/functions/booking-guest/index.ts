// PUBLIC-FUNCTION-HARDENING (owner 2026-12-22): a guest's booking from /book/<handle>/<type> (verify_jwt = false: guests have no
// sign-in). Runs the human check, then booking_create with the service role; the logic and its order of checks live in core.ts.
// Responses are never cached and send no referrer.
import { forTenant } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { selectCaptchaVerifier } from "../_shared/captcha.ts";
import { MAX_REQUEST_BYTES, handleGuestBooking } from "./core.ts";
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
  "Referrer-Policy": "no-referrer",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const configuration = backendConfiguration(SUPABASE_URL, SERVICE_KEY);
  if (configuration) return json(configuration, 503);
  const length = Number(req.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > MAX_REQUEST_BYTES) return json({ error: "The booking is too long." }, 413);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ error: "The booking could not be read." }, 400); }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const ip = req.headers.get("cf-connecting-ip") ?? null;
  const result = await handleGuestBooking(body, ip, {
    captcha,
    rpc: async (name, args) => { const { data, error } = await admin.rpc(name, args); return { data, error }; },
  });
  return json(result.body, result.status);
}));
