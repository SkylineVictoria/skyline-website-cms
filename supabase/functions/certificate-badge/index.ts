// certificate-badge (CERT-BADGE + CERT-SIGNED-PDF, owner 2026-12-22): the public facts any badge checker needs. Checkers are other
// companies' programs that send no key, so the gateway check is off; this function only reads, takes no input but the address below, and
// answers nothing about a person:
//   GET /issuer            -> who issues the badges         GET /keys/<id>          -> a public key (JWK; kept after it is retired)
//   GET /status            -> the signed list of cancelled places (Bitstring Status List)
//   GET /certificate       -> the public certificate that signs SLIT's PDFs (for Adobe's trusted list)
import { forTenant } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { badgeBase, signingKey } from "../_shared/certificate-keys.ts";
import { badgeAddress, issuerProfile, signCredential, statusCredential, type BadgeIssuer } from "../_shared/open-badge.ts";
import { perRto, rtoWords } from "../_shared/per-rto.ts";
import { importPrivateKey, signBytes } from "../_shared/pdf-signature.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "", serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const answer = (body: string, type: string, extra: Record<string, string> = {}) => new Response(body, { headers: { ...cors, "Content-Type": type, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", ...extra } });
// rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
const plain = (error: string, status: number) => Response.json({ error }, { status, headers: { ...cors, "Cache-Control": "no-store" } });
type Trust = { issuer: BadgeIssuer | null; keys: { id: string; kind: string; certificate: string; publicJwk: JsonWebKey; active: boolean }[]; revoked: number[] };
// One answer is kept for a minute, so many requests cost one database read.
const keptByRto = perRto<{ at: number; trust: Trust; status?: string } | null>(() => null);
/** Addresses without an RTO are the first RTO's (they are printed in badges already issued); the others start with rto/<id>/. */
const RTO_PART = /^.*\/certificate-badge\/rto\/([0-9a-f-]{36})(?=\/)/;
const ofAddress = (request: Request): [string, string] => { const id = RTO_PART.exec(new URL(request.url).pathname)?.[1]; return id ? ["id", id] : ["founding", ""]; };

Deno.serve(forTenant(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
  if (request.method !== "GET") return plain("Method not allowed.", 405);
  if (backendConfiguration(url, serviceKey)) return plain("Service unavailable.", 503);
  const [what, id, more] = new URL(request.url).pathname.replace(RTO_PART, "").replace(/^.*\/certificate-badge\/?|^\//, "").split("/");
  // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
  if (!["issuer", "keys", "status", "certificate"].includes(what) || more !== undefined || (what === "keys") !== (id !== undefined)) return plain("Not found.", 404);
  try {
    const base = badgeBase(url), kept = keptByRto.value;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    // A key or list not known yet may be brand new (the first badge): look again, at most every two seconds.
    // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): how long an answer is kept; no configurable value.
    const known = what === "issuer" || kept?.trust.keys.some((k) => what === "keys" ? k.id === id : k.kind === (what === "status" ? "badge" : "document"));
    let now = kept;
    if (!now || Date.now() - now.at > (known ? 60_000 : 2_000)) {
      const { data, error } = await admin.rpc("certificate_trust_public");
      if (error) throw new Error(`trust: ${error.code}`);
      now = keptByRto.value = { at: Date.now(), trust: data as Trust };
    }
    const { trust } = now, issuer = trust.issuer ?? { name: rtoWords("Skyline Institute of Technology"), website: null, rto: null };
    if (what === "issuer") return answer(JSON.stringify(issuerProfile(base, issuer)), "application/json");
    if (what === "keys") {
      const key = trust.keys.find((k) => k.id === id && k.kind === "badge");
      return key ? answer(JSON.stringify({ ...key.publicJwk, kid: badgeAddress(base, `keys/${key.id}`) }), "application/json") : plain("Not found.", 404);
    }
    if (what === "certificate") {
      const key = trust.keys.find((k) => k.kind === "document" && k.active);
      const certificate = key?.certificate ?? (await signingKey(admin, "document")).certificate; // made once, on first use
      return answer(certificate, "application/x-x509-ca-cert", { "Content-Disposition": 'attachment; filename="skyline-signing-certificate.cer"' });
    }
    if (!trust.keys.some((k) => k.kind === "badge" && k.active)) return plain("Not found.", 404); // no badge was made yet
    if (!now.status) {
      const key = await signingKey(admin, "badge"), privateKey = await importPrivateKey(key.privateKey);
      // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
      now.status = await signCredential(await statusCredential(base, issuer, trust.revoked), badgeAddress(base, `keys/${key.id}`), "vc+jwt", (d) => signBytes(privateKey, d));
    }
    return answer(now.status, "application/vc+jwt");
  } catch (error) {
    console.error(JSON.stringify({ event: "certificate_badge_failed", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return plain("This could not be read now. Please try again.", 500);
  }
}, { find: ofAddress }));
