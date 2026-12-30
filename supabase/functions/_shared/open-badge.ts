import { rtoWords, rtoShort } from "./per-rto.ts";
// CERT-BADGE (owner 2026-12-22): SLIT's digital badges, Open Badges 3.0 (1EdTech) credentials signed as a JSON Web Token (RS256) and kept
// inside a PNG picture. A cancelled badge is found through a signed Bitstring Status List (W3C). No imports: the browser uses this file too
// (it draws the picture, puts the badge in it, and checks a badge someone was given).

export interface BadgeFacts {
  id: string; kind: "certificate" | "statement"; certificateNo: string; verifyCode: string; holder: string; courseCode: string; courseName: string;
  issuedAt: string; unitCount: number; statusIndex: number; verifyUrl: string;
}
export interface BadgeIssuer { name: string; website: string | null; rto: string | null }
const CONTEXT = "https://www.w3.org/ns/credentials/v2";
// rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
/** An address of the function certificate-badge; `base` carries the Sydney region (AU-REGION), which stays at the end. */
// rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): how an address is written; no configurable value.
export const badgeAddress = (base: string, path: string) => base.replace(/(\?|$)/, `/${path}$1`);
export const LIST_BITS = 131072; // the smallest list the standard allows (16 KB), room for 131,072 documents

const utf8 = (s: string) => new TextEncoder().encode(s);
export const b64url = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The words of a course name on at most four short lines. */
export function badgeLines(name: string, width = 24): string[] {
  const lines = [""];
  for (const word of name.trim().split(/\s+/)) { const last = lines.length - 1; if (lines[last] && (lines[last] + " " + word).length > width) lines.push(word); else lines[last] = (lines[last] + " " + word).trim(); }
  return lines.length > 4 ? [...lines.slice(0, 3), `${lines[3]}…`] : lines;
}
export const documentName = (kind: BadgeFacts["kind"]) => (kind === "certificate" ? "Certificate" : "Statement of Attainment");

/** The badge picture (600 x 600). */
export function badgeSvg(kind: BadgeFacts["kind"], courseCode: string, courseName: string, rto: string | null): string {
  // The first RTO keeps its badge; another RTO's badge carries its own name.
  const name = rtoWords("Skyline Institute of Technology"), first = name === "Skyline Institute of Technology", owner = badgeLines(name).slice(0, 2);
  const lines = badgeLines(courseName), top = 352 - (lines.length - 1) * 17;
  const line = (y: number, size: number, weight: number, fill: string, s: string) => `<text x="300" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${xml(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><path d="M300 12 549 156v288L300 588 51 444V156Z" fill="${first ? "#ea6619" : "#1f4e79"}"/><path d="M300 34 530 167v266L300 566 70 433V167Z" fill="#fff"/><path d="M70 167 300 34l230 133v46H70Z" fill="#1f2937"/><g font-family="Arial,Helvetica,sans-serif" text-anchor="middle">${
    first ? line(140, 30, 700, "#fff", "SKYLINE") + line(178, 17, 400, "#fff", "Institute of Technology") : owner.map((l, i) => line(146 + i * 30, 22, 700, "#fff", l)).join("")}${line(258, 34, 700, first ? "#b64f13" : "#1f4e79", courseCode)}${
    lines.map((l, i) => line(top + i * 34, 26, 700, "#1f2937", l)).join("")}${line(452, 21, 400, "#374151", documentName(kind))}${rto ? line(482, 17, 400, "#6b7280", `RTO ${rto}`) : ""}</g></svg>`;
}

const issuerOf = (base: string, issuer: BadgeIssuer) => ({
  id: badgeAddress(base, "issuer"), type: ["Profile"], name: issuer.name, ...(issuer.website ? { url: issuer.website } : {}), ...(issuer.rto ? { description: `Registered Training Organisation ${issuer.rto} (Australia)` } : {}),
});
export const issuerProfile = (base: string, issuer: BadgeIssuer) => ({ "@context": [CONTEXT, "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"], ...issuerOf(base, issuer) });

/** The badge of a document. `base` is the public address of the function certificate-badge (issuer, keys, status list). */
export function badgeCredential(base: string, issuer: BadgeIssuer, f: BadgeFacts): Record<string, unknown> {
  const from = new Date(f.issuedAt).toISOString().replace(/\.\d+Z$/, "Z"), title = `${f.courseCode} ${f.courseName}`;
  const whole = f.kind === "certificate";
  return {
    "@context": [CONTEXT, "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"], id: `urn:uuid:${f.id}`, type: ["VerifiableCredential", "OpenBadgeCredential"],
    name: whole ? title : `Statement of Attainment: ${title}`, issuer: issuerOf(base, issuer), validFrom: from, awardedDate: from,
    credentialSubject: {
      id: `${f.verifyUrl}#holder`, type: ["AchievementSubject"], licenseNumber: f.certificateNo,
      identifier: [{ type: "IdentityObject", hashed: false, identityHash: f.holder, identityType: "name" }],
      achievement: {
        id: `tag:${rtoWords("@slit.edu.au").slice(1)},2026:achievement:${encodeURIComponent(f.courseCode)}:${f.kind}`, type: ["Achievement"], achievementType: whole ? "Certificate" : "Achievement",
        name: title, humanCode: f.courseCode,
        description: whole ? `Completed the qualification ${title}.` : `Achieved ${f.unitCount} unit${f.unitCount === 1 ? "" : "s"} of competency from ${title}. This is a partial completion of the qualification.`,
        criteria: { narrative: whole ? `Every unit of ${title} was achieved (competent, recognition of prior learning or credit transfer).` : "Each unit listed on the Statement of Attainment was achieved." },
        image: { id: `data:image/svg+xml;base64,${btoa(String.fromCharCode(...utf8(badgeSvg(f.kind, f.courseCode, f.courseName, issuer.rto))))}`, type: "Image", caption: title },
      },
    },
    evidence: [{ id: f.verifyUrl, type: ["Evidence"], name: `Check this document with ${rtoShort()}`, description: `Verification code ${f.verifyCode}` }],
    // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
    credentialStatus: { id: `${badgeAddress(base, "status")}#${f.statusIndex}`, type: "BitstringStatusListEntry", statusPurpose: "revocation", statusListIndex: String(f.statusIndex), statusListCredential: badgeAddress(base, "status") },
    credentialSchema: [{ id: "https://purl.imsglobal.org/spec/ob/v3p0/schema/json/ob_v3p0_achievementcredential_schema.json", type: "1EdTechJsonSchemaValidator2019" }],
  };
}

/** The signed list of cancelled badges: one bit per document, the first is the leftmost. */
export async function statusCredential(base: string, issuer: BadgeIssuer, revoked: number[], now = new Date()): Promise<Record<string, unknown>> {
  const bytes = new Uint8Array(LIST_BITS / 8);
  // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
  for (const i of revoked) { if (i < 0 || i >= LIST_BITS) throw new Error("the status list is full"); bytes[i >> 3] |= 0x80 >> (i & 7); }
  const zipped = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  return {
    // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
    "@context": [CONTEXT], id: badgeAddress(base, "status"), type: ["VerifiableCredential", "BitstringStatusListCredential"], issuer: issuerOf(base, issuer).id,
    validFrom: now.toISOString().replace(/\.\d+Z$/, "Z"),
    // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
    credentialSubject: { id: `${badgeAddress(base, "status")}#list`, type: "BitstringStatusList", statusPurpose: "revocation", encodedList: `u${b64url(zipped)}` },
  };
}

/** Signs a credential as a compact JWT; `sign` is RSA with SHA-256. */
export async function signCredential(credential: Record<string, unknown>, kid: string, typ: string, sign: (data: Uint8Array) => Promise<Uint8Array>): Promise<string> {
  const subject = credential.credentialSubject as { id: string }, issuer = credential.issuer as string | { id: string };
  const claims = { ...credential, iss: typeof issuer === "string" ? issuer : issuer.id, jti: credential.id, sub: subject.id, nbf: Math.floor(Date.parse(credential.validFrom as string) / 1000) };
  const body = `${b64url(utf8(JSON.stringify({ alg: "RS256", kid, typ })))}.${b64url(utf8(JSON.stringify(claims)))}`;
  return `${body}.${b64url(await sign(utf8(body)))}`;
}

// ------------------------------------------------------------------------------------------------------------ the badge inside a PNG
const KEYWORD = "openbadgecredential", PNG = [137, 80, 78, 71, 13, 10, 26, 10];
function crc32(b: Uint8Array): number { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; }
export const isPng = (b: Uint8Array) => PNG.every((x, i) => b[i] === x);
/** The PNG with the badge in it (an iTXt part straight after the header). */
export function bakePng(png: Uint8Array, jwt: string): Uint8Array {
  if (!isPng(png)) throw new Error("not a PNG");
  const data = utf8(`iTXt${KEYWORD}\0\0\0\0\0${jwt}`), chunk = new Uint8Array(data.length + 8), view = new DataView(chunk.buffer);
  view.setUint32(0, data.length - 4); chunk.set(data, 4); view.setUint32(data.length + 4, crc32(data));
  const at = 8 + 25, out = new Uint8Array(png.length + chunk.length); // signature + IHDR
  out.set(png.subarray(0, at)); out.set(chunk, at); out.set(png.subarray(at), at + chunk.length);
  return out;
}
/** The badge inside a PNG, or null. */
export function badgeOfPng(png: Uint8Array): string | null {
  if (!isPng(png)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength), read = new TextDecoder();
  for (let at = 8; at + 12 <= png.length;) {
    const size = view.getUint32(at), body = png.subarray(at + 4, at + 8 + size);
    if (at + 12 + size > png.length) return null;
    if (read.decode(body.subarray(0, 4)) === "iTXt") { const parts = read.decode(body.subarray(4)); if (parts.startsWith(`${KEYWORD}\0\0\0\0\0`)) return parts.slice(KEYWORD.length + 5); }
    at += 12 + size;
  }
  return null;
}

/**
 * The verification code inside a badge that SLIT really signed and nobody changed, else null. The key is read only from SLIT's own address
 * (`base`), never from an address the badge names. Whether the document was cancelled is asked with the code afterwards.
 */
export async function verifiedBadge(jwt: string, base: string, getKey: (url: string) => Promise<JsonWebKey | null>): Promise<{ code: string; number: string; holder: string } | null> {
  try {
    const [head, body, signature, more] = jwt.split(".");
    if (!signature || more !== undefined) return null;
    const header = JSON.parse(new TextDecoder().decode(unb64url(head))) as { alg?: string; kid?: string };
    // rule-policy: security cert-badge 2026-12-22 owner (CERT-BADGE): only SLIT's own keys and RS256 are accepted; no configurable value.
    if (header.alg !== "RS256" || header.kid !== badgeAddress(base, `keys/${/\/keys\/([0-9a-f-]{36})(\?|$)/.exec(header.kid ?? "")?.[1]}`)) return null;
    const jwk = await getKey(header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64url(signature) as unknown as ArrayBuffer, utf8(`${head}.${body}`) as unknown as ArrayBuffer)) return null;
    const c = JSON.parse(new TextDecoder().decode(unb64url(body)));
    const code = /^Verification code ([A-Z0-9-]{14})$/.exec(c.evidence?.[0]?.description ?? "")?.[1];
    return code ? { code, number: c.credentialSubject.licenseNumber, holder: c.credentialSubject.identifier[0].identityHash } : null;
  } catch { return null; }
}
