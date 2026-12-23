// digital-id-check (DIGITAL-ID, owner 2026-12-23): the public check behind an ID's QR (no account; the gateway verifies the anon JWT the
// browser sends). { code } -> { status: "valid", name, label, photo, checkedAt } | { status: "invalid" | "busy", checkedAt }.
// The code is checked in the database (digital_id_check, service role only); the signing secrets never leave the database.
// Rate limited per address; answers are no-store and noindex; a staff photo is a 60-second signed link, a student photo the induction image.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { checkCode } from "./core.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

async function sha256Hex(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (backendConfiguration(url, serviceKey)) return reply({ error: "Service unavailable." }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  try {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const address = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const answer = await checkCode(body.code, {
      // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): 60 checks per address in 10 minutes; no configurable value.
      rateOk: async () => {
        const { data, error } = await admin.rpc("guest_rate_hit", { p_bucket: `idcheck:${(await sha256Hex(address)).slice(0, 32)}`, p_limit: 60, p_window_seconds: 600 });
        // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
        if (error) throw new Error("rate limit unavailable");
        return data === true;
      },
      check: async (code) => {
        const { data, error } = await admin.rpc("digital_id_check", { p_code: code });
        if (error) throw new Error(`check failed: ${error.code ?? "unknown"}`);
        return data;
      },
      signPhoto: async (bucket, path) => {
        const { data } = await admin.storage.from(bucket).createSignedUrl(path, 60);
        return data?.signedUrl ?? null;
      },
    });
    return reply(answer);
  } catch (error) {
    // never the code
    console.error(JSON.stringify({ event: "digital_id_check_failed", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return reply({ error: "This ID could not be checked now. Please try again." }, 500);
  }
});
