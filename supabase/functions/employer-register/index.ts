// employer-register (EMPLOYER-JOBS, owner 2027-01-02): an outside employer makes an account to post jobs for students. The person has
// no account yet, so the gateway checks only the public key the browser sends. Inside: at most 10 tries from one address in ten
// minutes and 5 for one email in an hour, the human check (EF_CAPTCHA_SECRET_KEY), the ABN's check digits and the public business
// register, then the sign-in and the employer record with the service role. The steps live in core.ts. Nothing is emailed.
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): sign-up limits against abuse; fixed; no configurable value.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { selectCaptchaVerifier } from "../_shared/captcha.ts";
import { lookupAgencyAbn } from "../_shared/validation/abn.ts";
import { findAuthUserByEmail } from "../_shared/invite-delivery.ts";
import { MAX_REQUEST_BYTES, handleRegister } from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const captcha = selectCaptchaVerifier({ EF_CAPTCHA_SECRET_KEY: Deno.env.get("EF_CAPTCHA_SECRET_KEY") ?? "", SUPABASE_URL });
const headers = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  "Access-Control-Max-Age": "600", "Content-Type": "application/json", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
};
const hash = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const configuration = backendConfiguration(SUPABASE_URL, SERVICE_KEY);
  if (configuration) return json(configuration, 503);
  const length = Number(req.headers.get("content-length") ?? "0");
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (!Number.isFinite(length) || length > MAX_REQUEST_BYTES) return json({ error: "The form is too long." }, 413);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ error: "The form could not be read." }, 400); }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const ip = req.headers.get("cf-connecting-ip") ?? null;
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  const rate = await admin.rpc("guest_rate_hit", { p_bucket: `employer:caller:${await hash(ip ?? "unknown")}`, p_limit: 10, p_window_seconds: 600 });
  if (rate.error) return json({ error: "Sign-up is not available right now. Please try again later." }, 503);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (rate.data !== true) return json({ error: "Too many tries. Please wait ten minutes." }, 429);
  // the lab (local human-check mock) never calls the real business register
  const local = (Deno.env.get("EF_CAPTCHA_SECRET_KEY") ?? "").trim() === "local-mock";
  const result = await handleRegister(body, ip, {
    captcha,
    lookupAbn: (abn) => local ? Promise.reject(new Error("not checked in the lab")) : lookupAgencyAbn(abn),
    findUser: async (email) => { const r = await findAuthUserByEmail(admin, email); return { exists: Boolean(r.user), error: r.error }; },
    createUser: async (email, password, name) => { const r = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name, kind: "employer" } }); return { id: r.data.user?.id ?? null, error: r.error?.message ?? null }; },
    deleteUser: async (id) => { await admin.auth.admin.deleteUser(id); },
    register: async (row) => { const { error } = await admin.rpc("board_employer_register", { p: row }); return { error: error ? { code: error.code, message: error.message } : null }; },
    // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    emailLimit: async (email) => { const r = await admin.rpc("guest_rate_hit", { p_bucket: `employer:email:${await hash(email)}`, p_limit: 5, p_window_seconds: 3600 }); return r.error ? null : r.data === true; },
  });
  return json(result.body, result.status);
});
