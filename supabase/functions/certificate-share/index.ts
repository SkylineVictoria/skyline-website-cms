// certificate-share (CERT-SHARE, owner 2026-12-22): opens a certificate link a student shared. The recipient has no account: the gateway
// verifies the anon JWT the browser sends, and the private token (and PIN) is checked in the database (certificate_share_open).
//   { action: "open", token, pin? }         -> the documents behind the link (no file paths, no database ids)
//   { action: "file", token, pin?, index }  -> that document's official PDF, as stored (the PIN is checked again)
// The files stay in the private bucket "certificates"; no address of a file ever leaves this function.
import { forTenant } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Cache-Control": "no-store" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
type Doc = { kind: string; certificateNo: string; holder: string; courseCode: string; courseName: string; issuedAt: string; verifyCode: string; revoked: boolean; path: string | null };

async function sha256Hex(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(forTenant(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (backendConfiguration(url, serviceKey)) return reply({ error: "Service unavailable." }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  try {
    // rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): 120 requests per address in 10 minutes; no configurable value.
    const address = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const { data: allowed, error: rateError } = await admin.rpc("guest_rate_hit", { p_bucket: `cert:${(await sha256Hex(address)).slice(0, 32)}`, p_limit: 120, p_window_seconds: 600 });
    if (rateError) throw new Error("rate limit unavailable");
    if (allowed !== true) return reply({ status: "busy" }, 200);

    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? ""), token = String(body.token ?? ""), pin = typeof body.pin === "string" ? body.pin.slice(0, 12) : null;
    if (action !== "open" && action !== "file") return reply({ error: "Request not understood." }, 400);
    if (!TOKEN.test(token)) return reply({ status: "gone" });
    const { data, error } = await admin.rpc("certificate_share_open", { p_token: token, p_pin: pin, p_count: action === "open" });
    if (error) throw new Error(`share lookup failed: ${error.code ?? "unknown"}`);
    const share = data as { status: string; expiresAt?: string; documents?: Doc[] };
    if (share.status !== "ok") return reply({ status: share.status });
    const documents = share.documents ?? [];
    if (action === "open") {
      return reply({ status: "ok", expiresAt: share.expiresAt, documents: documents.map(({ path, ...d }) => ({ ...d, available: !!path })) });
    }
    const index = Number(body.index);
    const path = Number.isInteger(index) ? documents[index]?.path : null;
    if (!path) return reply({ status: "gone" });
    const { data: file, error: fileError } = await admin.storage.from("certificates").download(path);
    if (fileError || !file) throw new Error("the stored copy could not be read");
    return new Response(await file.arrayBuffer(), { status: 200, headers: { ...headers, "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    // never the token or the PIN
    console.error(JSON.stringify({ event: "certificate_share_failed", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return reply({ error: "This could not be opened now. Please try again." }, 500);
  }
}));
