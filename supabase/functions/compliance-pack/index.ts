// compliance-pack (COMPLIANCE-MODULE section 4, owner 2026-12-23). JWT on; the caller's own sign-in decides what they may do.
//   { action: "build", from, to, areas, includeClosed, notes, checks } -> an Admin / RTO Manager builds a self-assurance pack: the request
//        is recorded with the caller's sign-in (compliance_pack_request), the facts are read (compliance_pack_source), the PDF is made,
//        signed with SLIT's document key and stored in the private bucket compliance-packs under its SHA-256 name (compliance_pack_store).
//   { action: "retry", packId, checks }   -> a failed pack is built again (compliance_pack_retry, then the same steps).
//   { action: "approve", packId }         -> the CEO approves a ready pack: the same snapshot with the CEO's signature from Signing, signed
//                                            and stored as a new file (compliance_pack_approved_store); the ready copy is kept.
// `checks` are the checks as Compliance › Overview shows them (worked out in the browser from Skyline's records); they are checked for
// shape and length and kept in the pack's snapshot. Private keys and file contents are never logged or returned.
import { forTenant } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { signingKey } from "../_shared/certificate-keys.ts";
import { sha256, signPdf, toHex } from "../_shared/pdf-signature.ts";
import { buildPackPdf, packScore, type PackCheck, type PackSnapshot, type PackSource } from "../_shared/compliance-pack-pdf.ts";
import { rtoWords } from "../_shared/per-rto.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "", serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain", "Cache-Control": "no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const refusal = (e: { code?: string; message: string }) => ["23514", "42501", "P0002", "22023"].includes(e.code ?? "") ? reply({ error: e.message }, e.code === "42501" ? 403 : 400) : null;
const ASSET = /\/storage\/v1\/object\/public\/(template-assets|cms-media)\/([^?#]+)/;
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): at most 150 checks of known areas and states, each text cut to its length; no configurable value.
export function cleanChecks(input: unknown): PackCheck[] | null {
  if (!Array.isArray(input) || input.length > 150) return null;
  const out: PackCheck[] = [];
  for (const c of input as Record<string, unknown>[]) {
    const id = String(c?.id ?? ""), qa = String(c?.qa ?? ""), state = String(c?.state ?? "");
    if (!/^[a-z0-9-]{1,40}$/.test(id) || !["qa1", "qa2", "qa3", "qa4", "cricos", "req"].includes(qa) || !["ok", "fix", "watch", "todo"].includes(state)) return null;
    const cut = (v: unknown, n: number) => String(v ?? "").slice(0, n);
    out.push({ id, qa, state: state as PackCheck["state"], rule: cut(c.rule, 300), source: cut(c.source, 300), detail: cut(c.detail, 600), owner: cut(c.owner, 60) });
  }
  return out;
}

/** The provider's logo from Website Settings (SLIT's own storage, or an https picture of at most 2 MB); left out when it cannot be read. */
// deno-lint-ignore no-explicit-any
async function logoBytes(admin: any, logo: string | null | undefined): Promise<Uint8Array | null> {
  if (!logo) return null;
  try {
    const m = ASSET.exec(logo);
    if (m) { const { data } = await admin.storage.from(m[1]).download(decodeURIComponent(m[2])); return data ? new Uint8Array(await data.arrayBuffer()) : null; }
    if (!/^https:\/\//.test(logo)) return null;
    const r = await fetch(logo, { signal: AbortSignal.timeout(8000) });
    const b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    return b && b.length <= 2 * 1024 * 1024 ? b : null;
  } catch { return null; }
}

// deno-lint-ignore no-explicit-any
async function store(admin: any, packId: string, bytes: Uint8Array): Promise<string> {
  const sha = toHex(await sha256(bytes));
  const { error } = await admin.storage.from("compliance-packs").upload(`${packId}/${sha}.pdf`, bytes, { contentType: "application/pdf", upsert: false });
  if (error && !/exists|duplicate/i.test(error.message ?? "")) throw new Error("the pack file could not be stored");
  return sha;
}

Deno.serve(forTenant(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (backendConfiguration(url, serviceKey) || !anonKey) return reply({ error: "Service unavailable." }, 503);
  const authorization = request.headers.get("Authorization") ?? "", tenant = request.headers.get("x-tenant-domain");
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const caller = createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: authorization, ...(tenant ? { "x-tenant-domain": tenant } : {}) } } });
  const { data: { user } } = await caller.auth.getUser(authorization.replace(/^Bearer /i, ""));
  if (!user) return reply({ error: "Please sign in." }, 401);
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  let packId = "", checks: PackCheck[] = [];
  try {
    if (body.action === "approve") {
      packId = String(body.packId ?? "");
      if (!UUID.test(packId)) return reply({ error: "Pack not found." }, 400);
      const { data: check, error } = await caller.rpc("compliance_pack_approve_check", { p_pack: packId });
      if (error) { const r = refusal(error); if (r) return r; throw new Error(`approve check: ${error.code}`); }
      const { data: sig } = await caller.rpc("asm_my_signature");
      const png = String((sig as { signaturePng?: string } | null)?.signaturePng ?? "").replace(/^data:image\/png;base64,/, "");
      // rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): the CEO approves with the signature saved in Signing; no configurable value.
      if (!png) return reply({ error: "Save your signature in Signing first, then approve." }, 400);
      const snapshot = (check as { snapshot: PackSnapshot }).snapshot, name = String((check as { name?: string }).name ?? "CEO"), on = String((check as { on: string }).on);
      const { data: src } = await admin.from("cms_settings").select("logo").order("id").limit(1).maybeSingle();
      const made = await buildPackPdf(snapshot, await logoBytes(admin, src?.logo), { name, on, png: fromBase64(png) });
      const signed = await signPdf(made.bytes, await signingKey(admin, "document"), { name: rtoWords("Skyline Institute of Technology"), reason: rtoWords(`Self-assurance pack approved by ${name}`) });
      const sha = await store(admin, packId, signed);
      const { error: e2 } = await admin.rpc("compliance_pack_approved_store", { p_actor: user.id, p_pack: packId, p_name: name, p_on: on, p_sha256: sha, p_bytes: signed.length });
      if (e2) { const r = refusal(e2); if (r) return r; throw new Error(`approved store: ${e2.code}`); }
      return reply({ id: packId, state: "approved" });
    }

    if (body.action !== "build" && body.action !== "retry") return reply({ error: "Unknown action." }, 400);
    const clean = cleanChecks(body.checks);
    if (!clean) return reply({ error: "The compliance check could not be read. Open Compliance › Overview and try again." }, 400);
    checks = clean;
    if (body.action === "retry") {
      packId = String(body.packId ?? "");
      if (!UUID.test(packId)) return reply({ error: "Pack not found." }, 400);
      const { error } = await caller.rpc("compliance_pack_retry", { p_pack: packId });
      if (error) { const r = refusal(error); if (r) return r; throw new Error(`retry: ${error.code}`); }
    } else {
      const { data, error } = await caller.rpc("compliance_pack_request", { p: { from: body.from, to: body.to, areas: body.areas, includeClosed: body.includeClosed === true, notes: body.notes ?? null } });
      if (error) { const r = refusal(error); if (r) return r; throw new Error(`request: ${error.code}`); }
      packId = String(data);
    }
  } catch (e) {
    console.error("compliance-pack refused", (e as Error).message);
    return reply({ error: "The pack could not be started. Try again." }, 500);
  }

  // From here the pack exists: any problem marks it failed with the reason, so the list shows it and offers Try again.
  try {
    const { data: source, error } = await admin.rpc("compliance_pack_source", { p_pack: packId });
    if (error || !source) throw new Error("the pack's records could not be read");
    const s = source as PackSource & { provider: { logo?: string } };
    const snapshot: PackSnapshot = { source: s, checks };
    const made = await buildPackPdf(snapshot, await logoBytes(admin, s.provider.logo));
    const key = await signingKey(admin, "document");
    const signed = await signPdf(made.bytes, key, { name: rtoWords("Skyline Institute of Technology"), reason: rtoWords("Self-assurance pack built by Skyline") });
    const sha = await store(admin, packId, signed), score = packScore(checks);
    const { error: e2 } = await admin.rpc("compliance_pack_store", { p_actor: user.id, p_pack: packId, p_snapshot: snapshot, p_contents: made.contents, p_sha256: sha, p_bytes: signed.length,
      p_key: key.id, p_ok: score.ok, p_total: score.total });
    if (e2) throw new Error("the pack could not be recorded");
    return reply({ id: packId, state: "ready" });
  } catch (e) {
    const reason = /^the /.test((e as Error).message) ? `${(e as Error).message[0].toUpperCase()}${(e as Error).message.slice(1)}.` : "The PDF could not be made.";
    console.error("compliance-pack failed", reason);
    await admin.rpc("compliance_pack_fail", { p_actor: user.id, p_pack: packId, p_reason: reason });
    return reply({ id: packId, state: "failed", error: reason }, 200);
  }
}));
