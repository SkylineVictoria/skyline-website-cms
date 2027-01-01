// CERT-SIGNED-PDF (owner 2026-12-22): signs a PDF with SLIT's own certificate (PAdES baseline B: ETSI.CAdES.detached, RSA + SHA-256) and
// marks it as certified with "no changes allowed", so a PDF reader shows who signed it and whether anything was changed since.
// Only Web Crypto and pdf-lib; the few ASN.1 (DER) structures needed are written here. The private key never leaves the caller.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";

type Bytes = Uint8Array;
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const buffer = (b: Bytes) => b as unknown as ArrayBuffer;
export const sha256 = async (b: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest("SHA-256", buffer(b)));
export const toHex = (b: Bytes) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const toBase64 = (b: Bytes) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const text = (s: string) => new TextEncoder().encode(s);
export const concat = (...parts: Bytes[]): Bytes => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

// ---------------------------------------------------------------------------------------------------------------- DER
function der(tag: number, ...parts: Bytes[]): Bytes {
  const body = concat(...parts), n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  return concat(new Uint8Array([tag, ...size]), body);
}
const seq = (...p: Bytes[]) => der(0x30, ...p);
const setOf = (...p: Bytes[]) => der(0x31, ...p.sort((a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; }));
const int = (...bytes: number[]) => der(2, new Uint8Array(bytes[0] & 0x80 ? [0, ...bytes] : bytes));
const octets = (b: Bytes) => der(4, b);
const bits = (b: Bytes, unused = 0) => der(3, new Uint8Array([unused]), b);
const NULL = new Uint8Array([5, 0]);
export function oid(dotted: string): Bytes {
  const [a, b, ...rest] = dotted.split(".").map(Number), out = [a * 40 + b];
  for (const n of rest) { const chunk = [n & 127]; for (let v = Math.floor(n / 128); v; v = Math.floor(v / 128)) chunk.unshift((v & 127) | 128); out.push(...chunk); }
  return der(6, new Uint8Array(out));
}
const SHA256 = "2.16.840.1.101.3.4.2.1", RSA_SHA256 = "1.2.840.113549.1.1.11", DATA = "1.2.840.113549.1.7.1";
const algorithm = (id: string) => seq(oid(id), NULL);

/** The elements directly inside a DER element, each with its header. */
function inside(b: Bytes): Bytes[] {
  const head = (at: number) => { const n = b[at + 1]; if (n < 128) return [2, n]; let v = 0; for (let i = 0; i < (n & 127); i++) v = v * 256 + b[at + 2 + i]; return [2 + (n & 127), v]; };
  const [start, size] = head(0), out: Bytes[] = [];
  for (let at = start; at < start + size;) { const [h, n] = head(at); out.push(b.subarray(at, at + h + n)); at += h + n; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- the key and its certificate
export interface MadeKey { certificate: string; publicJwk: JsonWebKey; privateKey: string }
export const pem = (label: string, b: Bytes) => `-----BEGIN ${label}-----\n${toBase64(b).replace(/(.{64})/g, "$1\n").trimEnd()}\n-----END ${label}-----\n`;
export const unpem = (s: string) => fromBase64(s.replace(/-----[^-]+-----|\s/g, ""));
export const importPrivateKey = (privateKey: string) => crypto.subtle.importKey("pkcs8", buffer(unpem(privateKey)), RSA, false, ["sign"]);
export const signBytes = async (key: CryptoKey, data: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.sign(RSA.name, key, buffer(data)));

/** Makes an RSA key and a certificate for it that names SLIT, signed by itself. */
export async function makeSigningKey(name: string, unit: string, now = new Date(), years = 20): Promise<MadeKey> {
  const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  const attr = (id: string, value: string, tag = 12) => der(0x31, seq(oid(id), der(tag, text(value))));
  const who = seq(attr("2.5.4.6", "AU", 19), attr("2.5.4.10", name.slice(0, 64)), attr("2.5.4.11", unit.slice(0, 64)), attr("2.5.4.3", name.slice(0, 64)));
  const day = (d: Date) => der(0x18, text(d.toISOString().replace(/[-:T]|\.\d+/g, "")));
  const until = new Date(now); until.setUTCFullYear(until.getUTCFullYear() + years);
  const serial = crypto.getRandomValues(new Uint8Array(16)); serial[0] = (serial[0] & 0x7f) | 0x40;
  const extension = (id: string, critical: boolean, value: Bytes) => seq(oid(id), ...(critical ? [new Uint8Array([1, 1, 255])] : []), octets(value));
  const keyId = (await sha256(spki)).slice(0, 20);
  const body = seq(der(0xa0, int(2)), int(...serial), algorithm(RSA_SHA256), who, seq(utc(now, day), utc(until, day)), who, spki, der(0xa3, seq(
    extension("2.5.29.19", true, seq()),
    extension("2.5.29.15", true, bits(new Uint8Array([0xc0]), 6)), // digital signature + non-repudiation
    extension("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.36"), oid("1.2.840.113583.1.1.5"))), // document signing (RFC 9336), Adobe PDF signing
    extension("2.5.29.14", false, octets(keyId)))));
  const certificate = seq(body, algorithm(RSA_SHA256), bits(await signBytes(pair.privateKey, body)));
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { certificate: pem("CERTIFICATE", certificate), publicJwk: { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", use: "sig" }, privateKey: pem("PRIVATE KEY", new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))) };
}
/** X.509: dates before 2050 are UTCTime, later ones GeneralizedTime. */
const utc = (d: Date, later: (d: Date) => Bytes) => d.getUTCFullYear() < 2050 ? der(0x17, text(d.toISOString().slice(2).replace(/[-:T]|\.\d+/g, ""))) : later(d);

/** The detached signature (CMS SignedData with the signing-certificate attribute PAdES asks for) over a SHA-256. */
async function cms(digest: Bytes, certificate: Bytes, key: CryptoKey): Promise<Bytes> {
  const tbs = inside(inside(certificate)[0]); // version, serial, algorithm, issuer, ...
  const attribute = (id: string, value: Bytes) => seq(oid(id), der(0x31, value));
  const signed = [attribute("1.2.840.113549.1.9.3", oid(DATA)), attribute("1.2.840.113549.1.9.4", octets(digest)),
    attribute("1.2.840.113549.1.9.16.2.47", seq(seq(seq(octets(await sha256(certificate))))))];
  const attributes = setOf(...signed);
  const signature = await signBytes(key, attributes);
  const inline = attributes.slice(); inline[0] = 0xa0;
  const signer = seq(int(1), seq(tbs[3], tbs[1]), algorithm(SHA256), inline, algorithm(RSA_SHA256), octets(signature));
  return seq(oid("1.2.840.113549.1.7.2"), der(0xa0, seq(int(1), setOf(algorithm(SHA256)), seq(oid(DATA)), der(0xa0, certificate), setOf(signer))));
}

// ---------------------------------------------------------------------------------------------------------------- the PDF
const ROOM = 8192; // bytes kept free for the signature
const find = (b: Bytes, what: string, from = 0): number => {
  const w = text(what);
  outer: for (let i = b.indexOf(w[0], from); i >= 0; i = b.indexOf(w[0], i + 1)) { for (let j = 1; j < w.length; j++) if (b[i + j] !== w[j]) continue outer; return i; }
  return -1;
};

/** The PDF with SLIT's signature inside. Refuses a file that is not a PDF, is protected, or is already signed. */
export async function signPdf(input: Bytes, key: { certificate: string; privateKey: string }, about: { name: string; reason: string; place?: string }, now = new Date()): Promise<Bytes> {
  const doc = await PDFDocument.load(input, { updateMetadata: false });
  const c = doc.context, catalog = doc.catalog, page = doc.getPage(0);
  if (catalog.get(PDFName.of("AcroForm")) || catalog.get(PDFName.of("Perms"))) throw new Error("this PDF already has a form or a signature");
  const wide = PDFNumber.of(9999999999);
  const range = PDFArray.withContext(c); [PDFNumber.of(0), wide, wide, wide].forEach((n) => range.push(n));
  const signature = c.obj({
    Type: "Sig", Filter: "Adobe.PPKLite", SubFilter: "ETSI.CAdES.detached", ByteRange: range, Contents: PDFHexString.of("0".repeat(ROOM * 2)),
    Name: PDFHexString.fromText(about.name), Reason: PDFHexString.fromText(about.reason), Location: PDFHexString.fromText(about.place ?? "Melbourne, Australia"),
    M: PDFString.of(`D:${now.toISOString().replace(/[-:T]|\.\d+Z/g, "")}Z`),
    Reference: [{ Type: "SigRef", TransformMethod: "DocMDP", TransformParams: { Type: "TransformParams", P: 1, V: PDFName.of("1.2") } }],
  }) as PDFDict;
  const signatureRef = c.register(signature);
  const field = c.register(c.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", T: PDFString.of("SkylineSignature"), V: signatureRef, Rect: [0, 0, 0, 0], F: 132, P: page.ref }));
  page.node.addAnnot(field);
  catalog.set(PDFName.of("AcroForm"), c.register(c.obj({ SigFlags: 3, Fields: [field] })));
  catalog.set(PDFName.of("Perms"), c.obj({ DocMDP: signatureRef }));
  const out = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });

  const open = find(out, `<${"0".repeat(ROOM * 2)}>`), close = open + ROOM * 2 + 2;
  const rangeAt = find(out, "9999999999"), rangeStart = out.lastIndexOf(0x5b, rangeAt), rangeEnd = out.indexOf(0x5d, rangeAt) + 1;
  if (open < 0 || rangeAt < 0 || rangeStart < 0) throw new Error("the signature could not be placed");
  const real = `[ 0 ${open} ${close} ${out.length - close}`;
  out.set(text(`${real.padEnd(rangeEnd - rangeStart - 1, " ")}]`), rangeStart);
  const digest = await sha256(concat(out.subarray(0, open), out.subarray(close)));
  const der = await cms(digest, unpem(key.certificate), await importPrivateKey(key.privateKey));
  if (der.length > ROOM) throw new Error("the signature is too large");
  out.set(text(toHex(der)), open + 1);
  return out;
}
