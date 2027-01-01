// certificate-sign (CERT-SIGNED-PDF + CERT-BADGE, owner 2026-12-22). JWT on; the caller's own sign-in decides what they may do.
//   form: file, completionId, templateId?, reason?  -> an Admin / RTO Manager stores an official copy: signed with SLIT's key, put in the
//                                                      private bucket "certificates" and recorded (certificate_signed_copy_record)
//   { action: "badge", completionId }               -> the digital badge of a document, for its student or staff
//   { action: "completion_letter", completionId, fill?, reason? } -> COMPLETION-LETTER (owner 2026-12-23): an Admin / RTO Manager makes the
//                                                      completion letter of a valid Certificate, signed with SLIT's document key and stored
//                                                      on the Qualification (completion_letter_store)
// Private keys and file contents are never logged or returned.
import { forTenant, signedIn } from "../_shared/tenant.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { badgeBase, signingKey } from "../_shared/certificate-keys.ts";
import { badgeAddress, badgeCredential, signCredential, type BadgeFacts, type BadgeIssuer } from "../_shared/open-badge.ts";
import { importPrivateKey, sha256, signBytes, signPdf, toHex } from "../_shared/pdf-signature.ts";
import { buildStudentLetterPdf, studentLetterImages, type StudentLetterSource } from "../_shared/student-letter.ts";
import { stampLetter } from "../_shared/letter-stamp.ts";
import { rtoWords } from "../_shared/per-rto.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "", serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain", "Cache-Control": "no-store" };
// rule-policy: technical cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): file format, request check or display; no configurable value.
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Refusals written for people (check, not allowed, not found) are shown as they are. */
const refusal = (e: { code?: string; message: string }) => ["23514", "42501", "P0002", "22023"].includes(e.code ?? "") ? reply({ error: e.message }, e.code === "42501" ? 403 : 400) : null;
const ASSET_PATH = /\/template-assets\/([^?#]+)/;
const toBase64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

/** The letterhead's pictures: template-assets from storage, other https pictures fetched (one that cannot be read is left out). */
// deno-lint-ignore no-explicit-any
async function letterImages(admin: any, urls: string[]): Promise<Record<string, Uint8Array>> {
  const images: Record<string, Uint8Array> = {};
  await Promise.all(urls.map(async (url) => {
    try {
      const path = ASSET_PATH.exec(url)?.[1];
      if (path) {
        const { data } = await admin.storage.from("template-assets").download(decodeURIComponent(path));
        if (data) images[url] = new Uint8Array(await data.arrayBuffer());
      } else if (/^https:\/\//.test(url)) {
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const bytes = response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
        // rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): a letterhead picture of at most 2 MB; no configurable value.
        if (bytes?.length && bytes.length <= 2 * 1024 * 1024) images[url] = bytes;
      }
    } catch { /* left out */ }
  }));
  return images;
}

Deno.serve(forTenant(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  // rule-policy: technical cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): file format, request check or display; no configurable value.
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (backendConfiguration(url, serviceKey) || !anonKey) return reply({ error: "Service unavailable." }, 503);
  const authorization = request.headers.get("Authorization") ?? "", tenant = request.headers.get("x-tenant-domain");
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const caller = createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: authorization, ...(tenant ? { "x-tenant-domain": tenant } : {}) } } });
  try {
    const { data: { user } } = await caller.auth.getUser(authorization.replace(/^Bearer /i, ""));
    if (!user) return reply({ error: "Please sign in." }, 401);

    if (!(request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      const body = await request.json().catch(() => ({})) as Record<string, unknown>, id = String(body.completionId ?? "");
      const requestId = String(body.requestId ?? "");
      if (body.action === "student_letter" && UUID.test(requestId)) {
        // STUDENT-LETTERS (owner 2026-12-23): the caller's own sign-in reads the source: student_letter_data lets in the letter's own student
        // (an approved request) or staff, and refuses anyone else.
        const { data, error } = await caller.rpc("student_letter_data", { p_request: requestId });
        if (error) { const r = refusal(error); if (r) return r; throw new Error(`student letter data: ${error.code}`); }
        const source = data as StudentLetterSource & { missing: string[]; letterNo: string; checkCode: string; checkUrl: string; isTest?: boolean };
        // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): a missing value stops the letter and is named for staff; no configurable value.
        if (source.missing?.length) return reply({ error: "Some details are missing, so SLIT staff will finish this letter.", missing: source.missing }, 400);
        const made = await buildStudentLetterPdf(source, await letterImages(admin, studentLetterImages(source)));
        if (made.missing.length || made.unsupported) return reply({ error: "Some details are missing, so SLIT staff will finish this letter.", missing: made.missing }, 400);
        // The check address comes from the database (the site's own address), never from the request.
        const stamped = await stampLetter(made.bytes, source.letterNo, source.checkUrl);
        const key = await signingKey(admin, "document");
        const signed = await signPdf(stamped, key, { name: rtoWords("Skyline Institute of Technology"), place: signedIn(), reason: rtoWords(`Letter ${source.letterNo} issued by Skyline Institute of Technology`) });
        const stored = await admin.rpc("student_letter_store", { p_actor: user.id, p_request: requestId, p_content: toBase64(signed), p_sha256: toHex(await sha256(signed)), p_key: key.id });
        if (stored.error) { const r = refusal(stored.error); if (r) return r; throw new Error(`student letter store: ${stored.error.code}`); }
        return reply(stored.data);
      }
      if (body.action === "completion_letter" && UUID.test(id)) {
        // The caller's own sign-in reads the source: completion_letter_data refuses anyone but an Admin / RTO Manager, and any document
        // that is not an issued, valid Certificate.
        const fill = body.fill && typeof body.fill === "object" ? body.fill : {};
        const { data, error } = await caller.rpc("completion_letter_data", { p_completion: id, p_fill: fill });
        if (error) { const r = refusal(error); if (r) return r; throw new Error(`letter data: ${error.code}`); }
        const source = data as StudentLetterSource & { missing: string[] };
        // rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): a missing value is named; staff may type it for this letter only; no configurable value.
        if (source.missing?.length) return reply({ error: `Add the missing details first: ${source.missing.join(", ")}.`, missing: source.missing }, 400);
        const made = await buildStudentLetterPdf(source, await letterImages(admin, studentLetterImages(source)));
        if (made.missing.length || made.unsupported) return reply({ error: made.missing.length ? `Add the missing details first: ${made.missing.join(", ")}.` : "Some characters cannot be printed.", missing: made.missing }, 400);
        const key = await signingKey(admin, "document");
        const signed = await signPdf(made.bytes, key, { name: rtoWords("Skyline Institute of Technology"), place: signedIn(), reason: rtoWords("Completion letter issued by Skyline Institute of Technology") });
        const stored = await admin.rpc("completion_letter_store", { p_actor: user.id, p_completion: id, p_content: toBase64(signed), p_sha256: toHex(await sha256(signed)), p_key: key.id,
          p_reason: typeof body.reason === "string" ? body.reason.slice(0, 300) : null });
        if (stored.error) { const r = refusal(stored.error); if (r) return r; throw new Error(`letter store: ${stored.error.code}`); }
        return reply(stored.data);
      }
      if (body.action !== "badge" || !UUID.test(id)) return reply({ error: "Request not understood." }, 400);
      const { data, error } = await caller.rpc("certificate_badge_data", { p_completion: id });
      if (error) { const r = refusal(error); if (r) return r; throw new Error(`badge data: ${error.code}`); }
      const facts = data as BadgeFacts & { issuer: string; rto: string | null; isTest?: boolean };
      // rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): a test document's badge says "TEST: not a real certificate"; no configurable value.
      if (facts.isTest) facts.courseName = `TEST: not a real certificate. ${facts.courseName}`;
      // rule-policy: technical cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): file format, request check or display; no configurable value.
      if (!Number.isInteger(facts.statusIndex)) throw new Error("the document has no place in the status list");
      const trust = await admin.rpc("certificate_trust_public");
      if (trust.error) throw new Error(`issuer: ${trust.error.code}`);
      const issuer = trust.data.issuer as BadgeIssuer ?? { name: facts.issuer, website: null, rto: facts.rto };
      const key = await signingKey(admin, "badge"), base = badgeBase(url), privateKey = await importPrivateKey(key.privateKey);
      const badge = await signCredential(badgeCredential(base, issuer, facts), badgeAddress(base, `keys/${key.id}`), "JWT", (d) => signBytes(privateKey, d));
      return reply({ badge, facts: { kind: facts.kind, courseCode: facts.courseCode, courseName: facts.courseName, certificateNo: facts.certificateNo, rto: issuer.rto } });
    }

    // rule-policy: security cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): Admins and RTO Managers store official copies; no configurable value.
    const { data: allowed, error: roleError } = await caller.rpc("certificate_copy_writer");
    if (roleError) throw new Error(`role check: ${roleError.code}`);
    // rule-policy: technical cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): file format, request check or display; no configurable value.
    if (allowed !== true) return reply({ error: "Only an Admin or an RTO Manager can store the official certificate copy." }, 403);
    const form = await request.formData().catch(() => null);
    const file = form?.get("file"), id = String(form?.get("completionId") ?? ""), template = String(form?.get("templateId") ?? ""), reason = String(form?.get("reason") ?? "");
    // rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a PDF of at most 20 MB; no configurable value.
    if (!(file instanceof File) || !UUID.test(id) || (template && !UUID.test(template)) || file.size > 19_000_000) return reply({ error: "The PDF could not be read." }, 400);
    const pdf = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") return reply({ error: "The PDF could not be read." }, 400);
    const key = await signingKey(admin, "document");
    const signed = await signPdf(pdf, key, { name: rtoWords("Skyline Institute of Technology"), place: signedIn(), reason: rtoWords("Official document issued by Skyline Institute of Technology") });
    const sha = toHex(await sha256(signed)), path = `${id}/${sha}.pdf`;
    const up = await admin.storage.from("certificates").upload(path, signed, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error("the signed PDF could not be stored");
    const { data, error } = await admin.rpc("certificate_signed_copy_record", { p_actor: user.id, p_completion: id, p_sha256: sha, p_bytes: signed.length, p_key: key.id, p_template: template || null, p_reason: reason || null });
    if (error) {
      await admin.storage.from("certificates").remove([path]); // the file just made, which no record points to
      const r = refusal(error); if (r) return r;
      throw new Error(`record: ${error.code}`);
    }
    return reply(data);
  } catch (error) {
    console.error(JSON.stringify({ event: "certificate_sign_failed", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return reply({ error: "This could not be done now. Please try again." }, 500);
  }
}));
