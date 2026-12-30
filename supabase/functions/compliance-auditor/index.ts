// compliance-auditor (COMPLIANCE-MODULE section 7, owner 2026-12-23): the auditor's read-only link (/audit/<link>). No account: the gateway
// verifies the anon JWT the browser sends. { action: open | code | verify | view | file, token, session?, code?, part?, id?, kind?, source? }.
// Everything shared, every code and every log line is decided in the database (compliance_auditor_public, service role only); this function
// hashes the link and the device session, rate-limits by address and signs 60-second file links. Answers are no-store and noindex.
import { forTenant } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { handle } from "./core.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

Deno.serve(forTenant(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (backendConfiguration(url, serviceKey)) return reply({ error: "Service unavailable." }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  try {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const address = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const answer = await handle(body, address, {
      rateOk: async (bucket) => {
        const code = bucket.startsWith("audcode:");
        const { data, error } = await admin.rpc("guest_rate_hit", { p_bucket: bucket, p_limit: code ? 10 : 300, p_window_seconds: code ? 3600 : 600 });
        if (error) throw new Error("rate limit unavailable");
        return data === true;
      },
      call: async (action, tokenHash, sessionHash, p) => {
        const { data, error } = await admin.rpc("compliance_auditor_public", { p_action: action, p_token_hash: tokenHash, p_session_hash: sessionHash, p });
        if (error) {
          // The database's own refusals (22023 / 42501) are plain sentences for the auditor; anything else is a generic failure.
          if (error.code === "22023" || error.code === "42501") return { error: error.message };
          throw new Error(`auditor call failed: ${error.code ?? "unknown"}`);
        }
        return (data ?? {}) as Record<string, unknown>;
      },
      sign: async (bucket, path, downloadName) => {
        const { data } = await admin.storage.from(bucket).createSignedUrl(path, 60, downloadName ? { download: downloadName } : undefined);
        return data?.signedUrl ?? null;
      },
      newSession: () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join(""),
    });
    return reply(answer.body, answer.status);
  } catch (error) {
    // never the link, the session or the code
    console.error(JSON.stringify({ event: "compliance_auditor_failed", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return reply({ error: "This page could not be opened now. Please try again." }, 500);
  }
}));
