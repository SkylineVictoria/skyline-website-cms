// USI Web Services v5 client (2026-11-23). A port of the owner's known-good docs/usi/usi-test.js (PASSED against 3PT on 2026-11-20):
// the same MAS-ST WS-Trust request signed with RSA-SHA256, the same exclusive-c14n-shaped XML written byte for byte, the same RSTR
// parsing (the encrypted SAML assertion is copied verbatim, the proof key is the plain BinarySecret) and the same HMAC-SHA1 signature
// over the WS-Security timestamp. Only the configuration moved out (no hard-coded credential, org code or URLs) and the operations
// LocateUSI, CreateUSI and GetCountries were added. Runs in Deno (Edge Functions) and Node (tests).
// Never log or return: the keystore, the password, the token, the proof key, or any personal / document data. redactUsiXml() strips
// all of them from a request / response kept for a failure report.
import { createHash, createHmac, createPrivateKey, createPublicKey, randomUUID, sign, X509Certificate, type KeyObject } from "node:crypto";
import { Buffer } from "node:buffer";
import { decryptPkcs12ShroudedKey } from "./pkcs12.ts";

export interface UsiConfig {
  environment: "test" | "production";
  keystoreXml: string;
  credentialId: string;
  password: string;
  orgCode: string;
  stsUrl: string;
  usiUrl: string;
}

const NS = {
  s: "http://www.w3.org/2003/05/soap-envelope",
  a: "http://www.w3.org/2005/08/addressing",
  u: "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd",
  o: "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd",
  ds: "http://www.w3.org/2000/09/xmldsig#",
  trust: "http://docs.oasis-open.org/ws-sx/ws-trust/200512",
  wsp: "http://schemas.xmlsoap.org/ws/2004/09/policy",
  wsid: "http://schemas.xmlsoap.org/ws/2005/05/identity",
  usi: "http://usi.gov.au/2022/ws",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
};
const C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
const X509 = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3";
const B64 = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary";
export const USI_ACTION_BASE = "http://usi.gov.au/2022/ws/";
const STS_ACTION = "http://docs.oasis-open.org/ws-sx/ws-trust/200512/RST/Issue";

/* Hosts per environment: a test configuration can never reach production and the other way round. */
const HOSTS = {
  test: { sts: ["softwareauthorisations.evte.ato.gov.au"], usi: ["3pt.portal.usi.gov.au"] },
  production: { sts: ["softwareauthorisations.ato.gov.au"], usi: ["portal.usi.gov.au"] },
};
export function checkUsiConfig(c: UsiConfig): string {
  if (c.environment !== "test" && c.environment !== "production") return "EF_USI_ENVIRONMENT must be test or production";
  if (!c.keystoreXml || !c.credentialId || !c.password || !/^[A-Za-z0-9]{1,6}$/.test(c.orgCode)) return "USI credentials are not configured";
  const host = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" ? x.hostname.toLowerCase() : ""; } catch { return ""; } };
  if (!HOSTS[c.environment].sts.includes(host(c.stsUrl))) return `EF_USI_STS_URL is not a ${c.environment} MAS-ST address`;
  if (!HOSTS[c.environment].usi.includes(host(c.usiUrl))) return `EF_USI_SERVICE_URL is not a ${c.environment} USI address`;
  return "";
}

/* ------------------------------------------------------------------ helpers */
export const xmlEscape = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const b64 = (buf: Uint8Array) => Buffer.from(buf).toString("base64");
const uuidUrn = () => "urn:uuid:" + randomUUID();
const isoNow = (offsetMin = 0) => new Date(Date.now() + offsetMin * 60000).toISOString();
// USI-TOKEN-REGION (2026-12-21): a signed timestamp's Created is set one minute back, so a server clock a little ahead of the ATO's never
// makes a fresh request look as if it came from the future (Expires stays five minutes from now).
// rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): one-minute clock margin on signed timestamps; no configurable value.
const CLOCK_SKEW_MIN = -1;

/* --------------------------------------------------------------- credential */
export interface UsiCredential { key: KeyObject; certDer: Buffer; validTo: string }

/** The keystore XML may arrive as the XML itself or base64 of it (a one-line secret). */
export function keystoreText(raw: string): string {
  const t = String(raw ?? "").trim();
  return t.startsWith("<") ? t : Buffer.from(t, "base64").toString("utf8");
}

export function loadUsiCredential(keystoreXml: string, id: string, password: string): UsiCredential {
  const xml = keystoreText(keystoreXml);
  const block = xml.split("<credential ").slice(1).find((b) => b.includes(`id="${id}"`));
  if (!block) throw new Error("The USI credential is not in the keystore");
  const tag = (t: string) => (block.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] ?? "";
  const encrypted = Buffer.from(tag("protectedPrivateKey").replace(/\s/g, ""), "base64");
  const pkcs8 = decryptPkcs12ShroudedKey(encrypted, password);
  const key = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  // publicCertificate is a PKCS#7 bundle; pull out each embedded X.509 cert and pick the one matching the key (as usi-test.js).
  const p7 = Buffer.from(tag("publicCertificate").replace(/\s/g, ""), "base64");
  const pub = Buffer.from(createPublicKey(key).export({ type: "spki", format: "der" }) as Uint8Array);
  for (let i = 0; i < p7.length - 8; i++) {
    if (p7[i] === 0x30 && p7[i + 1] === 0x82 && p7[i + 4] === 0x30 && p7[i + 5] === 0x82) {
      const len = (p7[i + 2] << 8) + p7[i + 3] + 4;
      try {
        const der = Buffer.from(p7.subarray(i, i + len));
        const cert = new X509Certificate(der);
        if (Buffer.from(cert.publicKey.export({ type: "spki", format: "der" }) as Uint8Array).equals(pub)) return { key, certDer: der, validTo: cert.validTo };
      } catch { /* not a certificate at this offset */ }
    }
  }
  throw new Error("The keystore has no certificate for the USI credential");
}

/* -------------------------------------------------------------- XML signing */
// Elements are written directly in exclusive-c14n form (no whitespace, namespace decls first, explicit end tags), so the bytes we hash
// are the bytes we send (usi-test.js).
function timestampXml(id: string, created: string, expires: string) {
  return `<u:Timestamp xmlns:u="${NS.u}" u:Id="${id}"><u:Created>${created}</u:Created><u:Expires>${expires}</u:Expires></u:Timestamp>`;
}
function signedInfoXml(sigAlg: string, digestAlg: string, refId: string, digest: string) {
  return `<SignedInfo xmlns="${NS.ds}"><CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="${sigAlg}"></SignatureMethod><Reference URI="#${refId}"><Transforms>` +
    `<Transform Algorithm="${C14N}"></Transform></Transforms><DigestMethod Algorithm="${digestAlg}"></DigestMethod>` +
    `<DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;
}

/* ------------------------------------------------------------ MAS-ST request */
export function buildStsRequest(cred: UsiCredential, stsUrl: string, appliesTo: string): string {
  const tsId = "_0", bstId = "uuid-" + randomUUID() + "-1";
  const created = isoNow(CLOCK_SKEW_MIN), expires = isoNow(5);
  const ts = timestampXml(tsId, created, expires);
  const digest = b64(createHash("sha256").update(ts).digest());
  const si = signedInfoXml("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "http://www.w3.org/2001/04/xmlenc#sha256", tsId, digest);
  const sigVal = b64(sign("sha256", Buffer.from(si), cred.key));
  return `<s:Envelope xmlns:s="${NS.s}" xmlns:a="${NS.a}" xmlns:u="${NS.u}"><s:Header>` +
    `<a:Action s:mustUnderstand="1">${STS_ACTION}</a:Action>` +
    `<a:MessageID>${uuidUrn()}</a:MessageID>` +
    `<a:ReplyTo><a:Address>http://www.w3.org/2005/08/addressing/anonymous</a:Address></a:ReplyTo>` +
    `<a:To s:mustUnderstand="1">${stsUrl}</a:To>` +
    `<o:Security s:mustUnderstand="1" xmlns:o="${NS.o}">${ts}` +
    `<o:BinarySecurityToken u:Id="${bstId}" ValueType="${X509}" EncodingType="${B64}">${b64(cred.certDer)}</o:BinarySecurityToken>` +
    `<Signature xmlns="${NS.ds}">${si}<SignatureValue>${sigVal}</SignatureValue>` +
    `<KeyInfo><o:SecurityTokenReference><o:Reference URI="#${bstId}" ValueType="${X509}"/></o:SecurityTokenReference></KeyInfo></Signature>` +
    `</o:Security></s:Header><s:Body>` +
    `<trust:RequestSecurityToken xmlns:trust="${NS.trust}">` +
    `<wsp:AppliesTo xmlns:wsp="${NS.wsp}"><a:EndpointReference><a:Address>${appliesTo}</a:Address></a:EndpointReference></wsp:AppliesTo>` +
    `<trust:Claims Dialect="${NS.wsid}" xmlns:wsid="${NS.wsid}">` +
    `<wsid:ClaimType Uri="http://vanguard.ebusiness.gov.au/2008/06/identity/claims/abn"/>` +
    `<wsid:ClaimType Uri="http://vanguard.ebusiness.gov.au/2008/06/identity/claims/credentialtype"/>` +
    `</trust:Claims>` +
    `<trust:KeyType>http://docs.oasis-open.org/ws-sx/ws-trust/200512/SymmetricKey</trust:KeyType>` +
    `<trust:Lifetime><u:Created>${created}</u:Created><u:Expires>${isoNow(30)}</u:Expires></trust:Lifetime>` +
    `<trust:RequestType>http://docs.oasis-open.org/ws-sx/ws-trust/200512/Issue</trust:RequestType>` +
    `<trust:TokenType>http://docs.oasis-open.org/wss/oasis-wss-saml-token-profile-1.1#SAMLV2.0</trust:TokenType>` +
    `<trust:KeySize>256</trust:KeySize>` +
    `<trust:KeyWrapAlgorithm>http://www.w3.org/2001/04/xmlenc#rsa-oaep-mgf1p</trust:KeyWrapAlgorithm>` +
    `<trust:EncryptWith>http://www.w3.org/2001/04/xmlenc#aes256-cbc</trust:EncryptWith>` +
    `<trust:SignWith>http://www.w3.org/2000/09/xmldsig#hmac-sha1</trust:SignWith>` +
    `<trust:CanonicalizationAlgorithm>${C14N}</trust:CanonicalizationAlgorithm>` +
    `<trust:EncryptionAlgorithm>http://www.w3.org/2001/04/xmlenc#aes256-cbc</trust:EncryptionAlgorithm>` +
    `</trust:RequestSecurityToken></s:Body></s:Envelope>`;
}

/* ------------------------------------------------------------ XML reading */
/** Find an element by local name (searching from `from`) and return its raw text plus its end index (usi-test.js). */
export function findElement(xml: string, localName: string, from = 0): { start: number; end: number; raw: string } | null {
  const open = new RegExp(`<([\\w.-]+:)?${localName}(?=[\\s>/])`, "g");
  open.lastIndex = from;
  const m = open.exec(xml);
  if (!m) return null;
  const qname = (m[1] || "") + localName;
  const re = new RegExp(`<(/?)${qname.replace(/\./g, "\\.")}(?=[\\s>/])[^>]*?(/?)>`, "g");
  re.lastIndex = m.index;
  let depth = 0, t: RegExpExecArray | null;
  while ((t = re.exec(xml))) {
    if (t[1]) depth--; else if (!t[2]) depth++;
    if (depth === 0) return { start: m.index, end: re.lastIndex, raw: xml.slice(m.index, re.lastIndex) };
  }
  return null;
}
/** Add namespace declarations an extracted element relies on (declared on ancestors in `doc`). */
function withAncestorNs(doc: string, el: string): string {
  const decls: Record<string, string> = {};
  for (const d of doc.matchAll(/xmlns:([\w.-]+)="([^"]*)"/g)) decls[d[1]] ??= d[2];
  const used = new Set([...el.matchAll(/<\/?([\w.-]+):/g), ...el.matchAll(/\s([\w.-]+):[\w.-]+=/g)]
    .map((x) => x[1]).filter((p) => p !== "xmlns" && p !== "xml"));
  const missing = [...used].filter((p) => decls[p] && !el.includes(`xmlns:${p}="`));
  return missing.length ? el.replace(/^<[\w.:-]+/, (s) => s + missing.map((p) => ` xmlns:${p}="${decls[p]}"`).join("")) : el;
}
const extractElement = (xml: string, name: string, from = 0) => { const e = findElement(xml, name, from); return e ? withAncestorNs(xml, e.raw) : null; };
const innerOf = (el: string) => el.replace(/^<[^>]*>/, "").replace(/<\/[^>]*>$/, "");
const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
export const textOf = (xml: string, name: string, from = 0): string | null => {
  const e = findElement(xml, name, from);
  if (!e || e.raw.endsWith("/>") && !e.raw.includes("</")) return e ? "" : null;
  return unescapeXml(innerOf(e.raw).trim());
};
/** Every element with this local name (direct text), in document order. */
function allOf(xml: string, name: string): string[] {
  const out: string[] = [];
  for (let at = 0; ;) { const e = findElement(xml, name, at); if (!e) break; out.push(e.raw); at = e.end; }
  return out;
}

/* --------------------------------------------------------------------- faults */
/** A SOAP fault; detail* come from the USI ErrorInfo (e.g. 1002 Generic Validation "DVS document must be supplied ..."). */
export interface UsiFault { code: string; subcode: string; reason: string; detailCode: string; detailTitle: string; detailMessage: string }
export function parseFault(xml: string): UsiFault | null {
  if (!/:Fault[\s>]/.test(xml) && !/<Fault[\s>]/.test(xml)) return null;
  const strip = (s: string | null) => (s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const code = findElement(xml, "Code");
  const sub = findElement(xml, "Subcode");
  const info = findElement(xml, "ErrorInfo")?.raw ?? "";
  return {
    code: strip(code ? textOf(code.raw, "Value") : null) || strip(textOf(xml, "faultcode")),
    subcode: strip(sub ? textOf(sub.raw, "Value") : null),
    reason: strip(textOf(xml, "Text") ?? textOf(xml, "faultstring")).slice(0, 300),
    detailCode: strip(info ? textOf(info, "Code") : null).slice(0, 20),
    detailTitle: strip(info ? textOf(info, "Title") : null).slice(0, 100),
    detailMessage: strip(info ? textOf(info, "Message") : null).slice(0, 300),
  };
}
/** A fault the token caused (expired / not accepted): drop the cached token and try once more. */
export const isTokenFault = (f: UsiFault | null) => !!f && !f.detailCode && /security|authentication|expired|token/i.test(`${f.code} ${f.subcode} ${f.reason}`);
/** The fault in one line for staff and the audit log (codes and the Registry's message; never personal data). */
export const faultText = (f: UsiFault | null | undefined) => !f ? "" : [f.detailCode && `USI ${f.detailCode}`, f.detailTitle, f.detailMessage || f.reason, f.subcode].filter(Boolean).join(" · ").slice(0, 400);

/* ----------------------------------------------------------------- the RSTR */
export interface UsiToken { token: string; key: Buffer; str: string; expiresAt: number }
export function parseRstr(xml: string): UsiToken {
  const fault = parseFault(xml);
  if (fault) throw new UsiError("token", `MAS-ST refused the token request${fault.subcode ? ` [${fault.subcode}]` : ""}`, fault);
  const rst = findElement(xml, "RequestedSecurityToken");
  if (!rst) throw new UsiError("token", "No RequestedSecurityToken in the MAS-ST response");
  // The token is the first child element (EncryptedAssertion / EncryptedData / Assertion), copied verbatim.
  const openEnd = xml.indexOf(">", rst.start) + 1;
  const childLocal = (xml.slice(openEnd).match(/^\s*<(?:[\w.-]+:)?([\w.-]+)/) || [])[1];
  const token = childLocal ? extractElement(xml, childLocal, openEnd) : null;
  const proof = findElement(xml, "RequestedProofToken");
  const secret = proof && textOf(proof.raw, "BinarySecret");
  if (!token || !secret) throw new UsiError("token", "No token or proof key in the MAS-ST response");
  const att = findElement(xml, "RequestedAttachedReference");
  const str = att && extractElement(xml, "SecurityTokenReference", att.start);
  if (!str) throw new UsiError("token", "No SecurityTokenReference in the MAS-ST response");
  const life = findElement(xml, "Lifetime");
  const expires = life ? Date.parse(textOf(life.raw, "Expires") ?? "") : NaN;
  // The service says a token lasts 30 minutes; never trust more than that.
  const cap = Date.now() + 30 * 60_000;
  return { token, key: Buffer.from(secret, "base64"), str, expiresAt: Number.isFinite(expires) ? Math.min(expires, cap) : cap };
}

/* ---------------------------------------------------------------- USI request */
export function buildUsiRequest(op: string, bodyXml: string, tok: Pick<UsiToken, "token" | "key" | "str">, usiUrl: string): string {
  const tsId = "_0";
  const ts = timestampXml(tsId, isoNow(CLOCK_SKEW_MIN), isoNow(5));
  const digest = b64(createHash("sha1").update(ts).digest());
  const si = signedInfoXml("http://www.w3.org/2000/09/xmldsig#hmac-sha1", "http://www.w3.org/2000/09/xmldsig#sha1", tsId, digest);
  const sigVal = b64(createHmac("sha1", tok.key).update(si).digest());
  return `<s:Envelope xmlns:s="${NS.s}" xmlns:a="${NS.a}" xmlns:u="${NS.u}"><s:Header>` +
    `<a:Action s:mustUnderstand="1">${USI_ACTION_BASE}${op}</a:Action>` +
    `<a:MessageID>${uuidUrn()}</a:MessageID>` +
    `<a:ReplyTo><a:Address>http://www.w3.org/2005/08/addressing/anonymous</a:Address></a:ReplyTo>` +
    `<a:To s:mustUnderstand="1">${usiUrl}</a:To>` +
    `<o:Security s:mustUnderstand="1" xmlns:o="${NS.o}">${ts}${tok.token}` +
    `<Signature xmlns="${NS.ds}">${si}<SignatureValue>${sigVal}</SignatureValue><KeyInfo>${tok.str}</KeyInfo></Signature>` +
    `</o:Security></s:Header><s:Body>${bodyXml}</s:Body></s:Envelope>`;
}

/* ------------------------------------------------------------------- bodies */
const el = (name: string, value: unknown) => value === undefined || value === null || value === "" ? "" : `<${name}>${xmlEscape(value)}</${name}>`;

export interface UsiName { firstName?: string; middleName?: string; familyName?: string; singleName?: string }
const names = (n: UsiName, withMiddle: boolean) => n.singleName
  ? el("SingleName", n.singleName)
  : el("FirstName", n.firstName) + (withMiddle ? el("MiddleName", n.middleName) : "") + el("FamilyName", n.familyName);

export function verifyBody(orgCode: string, r: UsiName & { usi: string; dateOfBirth: string }): string {
  return `<VerifyUSI xmlns="${NS.usi}">${el("OrgCode", orgCode)}${el("USI", r.usi)}${names(r, false)}${el("DateOfBirth", r.dateOfBirth)}</VerifyUSI>`;
}

export interface UsiLocate extends UsiName { gender: "M" | "F" | "X"; dateOfBirth: string; townCityOfBirth?: string; email?: string; mobile?: string; userReference: string }
export function locateBody(orgCode: string, r: UsiLocate): string {
  return `<LocateUSI xmlns="${NS.usi}">${el("OrgCode", orgCode)}${el("UserReference", r.userReference)}` +
    `<PersonalDetails>${el("Gender", r.gender)}${names(r, true)}${el("DateOfBirth", r.dateOfBirth)}${el("TownCityOfBirth", r.townCityOfBirth)}</PersonalDetails>` +
    `<ContactDetails>${el("EmailAddress", r.email)}${r.mobile ? `<Phone>${el("Mobile", r.mobile)}</Phone>` : ""}</ContactDetails></LocateUSI>`;
}

export interface UsiAddress { address1: string; address2?: string; suburb: string; state: string; postcode: string }
export interface UsiCreate extends UsiName {
  requestId: string; applicationId: string; userReference: string;
  gender: "M" | "F" | "X"; dateOfBirth: string; countryOfBirthCode: string; townCityOfBirth: string;
  countryOfResidenceCode: string; email?: string; mobile?: string; homePhone?: string;
  nationalAddress?: UsiAddress; internationalAddress?: string;
  /** Required in every environment (owner, 2026-11-23): never the DVS override. Built by usiDocumentXml (validation/usi-documents.ts). */
  documentXml: string;
}
export function createBody(orgCode: string, r: UsiCreate): string {
  const phone = r.mobile || r.homePhone ? `<Phone>${el("Home", r.homePhone)}${el("Mobile", r.mobile)}</Phone>` : "";
  const address = r.nationalAddress
    ? `<NationalAddress>${el("Address1", r.nationalAddress.address1)}${el("Address2", r.nationalAddress.address2)}${el("SuburbTownCity", r.nationalAddress.suburb)}` +
      `${el("State", r.nationalAddress.state)}${el("PostCode", r.nationalAddress.postcode)}</NationalAddress>`
    : el("InternationalAddress", r.internationalAddress);
  return `<CreateUSI xmlns="${NS.usi}" xmlns:xsi="${NS.xsi}">${el("RequestId", r.requestId)}${el("OrgCode", orgCode)}<Application>` +
    `${el("ApplicationId", r.applicationId)}<DVSCheckRequired>true</DVSCheckRequired>${el("UserReference", r.userReference)}` +
    `<ContactDetails>${el("CountryOfResidenceCode", r.countryOfResidenceCode)}${el("EmailAddress", r.email)}${phone}${address}</ContactDetails>` +
    `<PersonalDetails>${el("Gender", r.gender)}${names(r, true)}${el("DateOfBirth", r.dateOfBirth)}${el("CountryOfBirthCode", r.countryOfBirthCode)}` +
    `${el("TownCityOfBirth", r.townCityOfBirth)}<IsPreferredName>false</IsPreferredName></PersonalDetails>` +
    `${r.documentXml}</Application></CreateUSI>`;
}
/** Create without any identity document: only for the self-test, to show the service itself refuses it (DVSCheckRequired stays true). */
export const createBodyWithoutDocument = (orgCode: string, r: Omit<UsiCreate, "documentXml">) => createBody(orgCode, { ...r, documentXml: "" });

export const countriesBody = (orgCode: string) => `<GetCountries xmlns="${NS.usi}">${el("OrgCode", orgCode)}</GetCountries>`;

/* ----------------------------------------------------------------- responses */
export type MatchResult = "Match" | "NoMatch" | null;
export interface VerifyResult { usiStatus: "Valid" | "Invalid" | "Deactivated" | string; firstName: MatchResult; familyName: MatchResult; singleName: MatchResult; dateOfBirth: MatchResult }
export function parseVerify(xml: string): VerifyResult {
  const body = findElement(xml, "VerifyUSIResponse")?.raw ?? "";
  if (!body) throw new UsiError("response", "No VerifyUSIResponse in the reply");
  const m = (n: string) => { const v = textOf(body, n); return v === "Match" || v === "NoMatch" ? v : null; };
  return { usiStatus: textOf(body, "USIStatus") ?? "", firstName: m("FirstName"), familyName: m("FamilyName"), singleName: m("SingleName"), dateOfBirth: m("DateOfBirth") };
}
export interface UsiErrorItem { code: string; message: string }
const errorsOf = (xml: string): UsiErrorItem[] => allOf(xml, "Error").map((e) => ({ code: (textOf(e, "Code") ?? "").slice(0, 60), message: (textOf(e, "Message") ?? "").slice(0, 300) }))
  .filter((e) => e.code || e.message);
export interface LocateResult { result: string; usi: string | null; message: string | null; errors: UsiErrorItem[] }
export function parseLocate(xml: string): LocateResult {
  const body = findElement(xml, "LocateUSIResponse")?.raw ?? "";
  if (!body) throw new UsiError("response", "No LocateUSIResponse in the reply");
  return { result: textOf(body, "Result") ?? "", usi: textOf(body, "USI") || null, message: textOf(body, "ContactDetailsMessage") || null, errors: errorsOf(body) };
}
export interface CreateResult { result: string; usi: string | null; identityDocumentVerified: string | null; errors: UsiErrorItem[] }
export function parseCreate(xml: string): CreateResult {
  const body = findElement(xml, "CreateUSIResponse")?.raw ?? "";
  if (!body) throw new UsiError("response", "No CreateUSIResponse in the reply");
  return { result: textOf(body, "Result") ?? "", usi: textOf(body, "USI") || null, identityDocumentVerified: textOf(body, "IdentityDocumentVerified") || null, errors: errorsOf(body) };
}
export interface Country { code: string; name: string; current: boolean }
export function parseCountries(xml: string): Country[] {
  return allOf(xml, "CountryDetails").map((c) => ({ code: textOf(c, "CountryCode") ?? "", name: textOf(c, "Name") ?? "", current: (textOf(c, "IsCurrent") ?? "true") !== "false" }))
    .filter((c) => c.code && c.name);
}

/* ----------------------------------------------------------------- redaction */
// Elements whose text is personal, document or secret data. A failure report keeps the structure and codes only.
const REDACT = ["FirstName", "MiddleName", "FamilyName", "SingleName", "DateOfBirth", "TownCityOfBirth", "EmailAddress", "Home", "Mobile",
  "Address1", "Address2", "SuburbTownCity", "PostCode", "InternationalAddress", "USI", "PreferredFirstName", "PreferredFamilyName", "PreferredSingleName",
  "LicenceNumber", "CardNumber", "DocumentNumber", "PassportNumber", "ImmiCardNumber", "MedicareCardNumber", "IndividualRefNumber", "NameLine1", "NameLine2",
  "NameLine3", "NameLine4", "CRN", "Name", "StockNumber", "RegistrationNumber", "CertificateNumber", "AcquisitionDate", "RegistrationDate", "DatePrinted",
  "ExpiryDate", "UserReference", "ContactDetailsMessage", "BinarySecret", "CipherValue", "SignatureValue", "DigestValue", "BinarySecurityToken",
  "KeyIdentifier"];
export function redactUsiXml(xml: string): string {
  let out = String(xml ?? "");
  for (const n of REDACT) out = out.replace(new RegExp(`(<(?:[\\w.-]+:)?${n}(?:\\s[^>]*)?>)([^<]*)(</(?:[\\w.-]+:)?${n}>)`, "g"), (_m, a, t, c) => `${a}${t ? "[redacted]" : ""}${c}`);
  return out;
}

/* ------------------------------------------------------------------ the client */
/**
 * USI-TOKEN-REGION (2026-12-21): what a failure means for the people using it. ato_unavailable: the ATO / USI Registry is down, in
 * maintenance or not answering (search again later); credential_error: the ATO refused Skyline's own sign-in (machine credential,
 * keystore, endpoint or where the call comes from), which an Admin has to look at. Registry answers (not found, mismatch) are results.
 */
export type UsiFailureKind = "ato_unavailable" | "credential_error";
export class UsiError extends Error {
  /** ato_unavailable / credential_error when known; step: the ATO sign-in (sts) or the USI service itself (usi); attempts made. */
  kind?: UsiFailureKind; step?: "sts" | "usi"; attempts?: number;
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  constructor(public stage: "config" | "token" | "http" | "fault" | "response", message: string, public fault?: UsiFault | null, public httpStatus?: number,
    extra: { kind?: UsiFailureKind; step?: "sts" | "usi"; attempts?: number } = {}) {
    super(message);
    this.kind = extra.kind; this.step = extra.step; this.attempts = extra.attempts;
  }
}
export interface UsiExchange { request: string; response: string; status: number }
/** One failed attempt, for the function's log: codes, status and timing only (never the token, the key, a request or personal data). */
export interface UsiAttemptLog {
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  op: string; step: "sts" | "usi"; attempt: number; httpStatus: number | null; kind: UsiFailureKind; retry: boolean; ms: number;
  faultCode?: string; faultSubcode?: string; faultReason?: string; detailCode?: string; body?: string; error?: string;
}

/* ----------------------------------------------------------- failure reading */
const looksXml = (t: string) => /^\s*(<\?xml|<([\w.-]+:)?Envelope[\s>])/.test(t);
/** The first words of a page that is not SOAP (an HTML block or maintenance page), digits removed, at most 80 characters. */
export function pageSnippet(text: string): string {
  const t = String(text ?? "");
  if (!t.trim() || looksXml(t)) return "";
  return t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\d/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
}
const MAINTENANCE = /maintenance|unavailable|outage|temporarily|try again later|scheduled/i;
/** A MAS-ST fault about the sign-in itself (the credential, its signature or its timestamps). */
const STS_AUTH = /FailedAuthentication|InvalidSecurity|FailedCheck|SecurityTokenUnavailable|UnsupportedSecurityToken|MessageExpired|InvalidRequest|RequestFailed|authenticat|certificate|credential|signature|expired|revoked|not trusted|timestamp/i;
/**
 * USI-TOKEN-REGION (2026-12-21): what a MAS-ST (ATO sign-in) answer without a token means, and whether to ask again. A server-side fault,
 * HTTP 5xx / 408 / 429 or a maintenance page is the ATO being unavailable; a sign-in fault (FailedAuthentication, InvalidSecurity,
 * MessageExpired ...) or an HTTP 401 / 403 page (e.g. the ATO edge blocking the caller) is Skyline's side. Everything is asked again
 * with fresh timestamps; 404 / other 4xx (wrong address) is not.
 */
export function classifyStsFailure(status: number | null, text: string, fault: UsiFault | null): { kind: UsiFailureKind; retry: boolean } {
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (status === null) return { kind: "ato_unavailable", retry: true };                    // network error or timeout
  if (fault) {
    const all = `${fault.code} ${fault.subcode} ${fault.reason}`;
    if (/Receiver|Server/i.test(fault.code) && !STS_AUTH.test(`${fault.subcode} ${fault.reason}`)) return { kind: "ato_unavailable", retry: true };
    return { kind: STS_AUTH.test(all) || /Sender|Client/i.test(fault.code) ? "credential_error" : "ato_unavailable", retry: true };
  }
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (status >= 500 || status === 408 || status === 429) return { kind: "ato_unavailable", retry: true };
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (status === 401 || status === 403) return { kind: "credential_error", retry: true };
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (status >= 400) return MAINTENANCE.test(pageSnippet(text)) ? { kind: "ato_unavailable", retry: true } : { kind: "credential_error", retry: false };
  // HTTP 2xx / 3xx without a token: a maintenance or error page (the 2026-12-18 evening failures).
  return { kind: "ato_unavailable", retry: true };
}
/** The same for the USI service step: its faults are answered by the caller (results), so this is about HTTP and network only. */
function classifyUsiHttp(status: number | null): UsiFailureKind {
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (status === null || status >= 500 || status === 408 || status === 429) return "ato_unavailable";
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  return status === 401 || status === 403 || status === 404 ? "credential_error" : "ato_unavailable";
}
/** Pauses before asking the ATO again: about 1 s, then 3 s. */
const RETRY_DELAYS_MS = [1000, 3000];
const STS_TIMEOUT_MS = 15_000;
const USI_TIMEOUT_MS = 30_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const errorName = (e: unknown) => `${(e as Error)?.name ?? "Error"}: ${String((e as Error)?.message ?? e).replace(/\d{6,}/g, "#").slice(0, 120)}`;

/**
 * One configured connection. The MAS-ST token is kept in memory and reused until two minutes before it expires (never stored anywhere),
 * fetched again once if the USI service rejects it. `onExchange` sees every request / response (for a redacted failure report).
 */
export class UsiClient {
  private tok: UsiToken | null = null;
  private cred: UsiCredential | null = null;
  /** The operation the next token request is made for (for the log only). */
  private forOp = "Token";
  constructor(private cfg: UsiConfig, private fetcher: typeof fetch = fetch, private onExchange?: (op: string, x: UsiExchange) => void,
    private onFailure?: (x: UsiAttemptLog) => void) {
    const problem = checkUsiConfig(cfg);
    if (problem) throw new UsiError("config", problem, null, undefined, { kind: "credential_error" });
  }
  get environment() { return this.cfg.environment; }
  get orgCode() { return this.cfg.orgCode; }
  get tokenCached() { return !!this.tok && this.tok.expiresAt - Date.now() > 120_000; }
  /** USI-TOKEN-REGION: "Search again" drops the kept token, so the next call signs in to the ATO afresh. */
  dropToken() { this.tok = null; }

  private async post(url: string, xml: string, action: string, op: string, timeoutMs = USI_TIMEOUT_MS) {
    const res = await this.fetcher(url, {
      method: "POST",
      headers: { "Content-Type": `application/soap+xml; charset=utf-8; action="${action}"` },
      body: xml,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    this.onExchange?.(op, { request: xml, response: text, status: res.status });
    return { status: res.status, text };
  }

  private credential(): UsiCredential {
    if (!this.cred) {
      try { this.cred = loadUsiCredential(this.cfg.keystoreXml, this.cfg.credentialId, this.cfg.password); }
      catch (e) {
        // A keystore / password / credential id that does not open is our configuration (never the ATO).
        throw new UsiError("config", `The USI machine credential could not be opened (${errorName(e)})`, null, undefined, { kind: "credential_error", step: "sts" });
      }
    }
    const until = Date.parse(this.cred.validTo);
    if (Number.isFinite(until) && until <= Date.now()) {
      throw new UsiError("config", `The USI machine credential expired on ${new Date(until).toISOString().slice(0, 10)}`, null, undefined, { kind: "credential_error", step: "sts" });
    }
    return this.cred;
  }

  async token(): Promise<UsiToken> {
    if (this.tok && this.tok.expiresAt - Date.now() > 120_000) return this.tok;
    this.tok = null;
    const cred = this.credential();
    // USI-TOKEN-RETRY (owner 2026-12-18) and USI-TOKEN-REGION (owner 2026-12-21, "USI lookup failing: fix the cause, not only the
    // message"): an answer from MAS-ST without a token is asked again with fresh timestamps, up to twice (about 1 s, then 3 s later)
    // when it may pass (ATO unavailable, a sign-in fault, an HTTP 401 / 403 page); every failed attempt is logged with its step, HTTP
    // status, SOAP fault code / text and the first words of a non-SOAP page. The error then says which kind it is: ato_unavailable (the
    // ATO is down or in maintenance) or credential_error (the ATO refused Skyline's sign-in). The token request carries no student data.
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): the ATO sign-in is asked up to three times, then ATO unavailable or USI connection needs attention; no configurable value.
    for (let attempt = 1; ; attempt++) {
      const started = Date.now();
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      let status: number | null = null, text = "", netError = "";
      try {
        const res = await this.post(this.cfg.stsUrl, buildStsRequest(cred, this.cfg.stsUrl, this.cfg.usiUrl), STS_ACTION, "Token", STS_TIMEOUT_MS);
        status = res.status; text = res.text;
      } catch (e) { netError = errorName(e); }
      let fault: UsiFault | null = null, message = "";
      if (status !== null) {
        try { this.tok = parseRstr(text); return this.tok; }
        catch (e) { fault = e instanceof UsiError ? e.fault ?? null : null; message = e instanceof UsiError ? e.message : errorName(e); }
      } else message = `The ATO sign-in (MAS-ST) did not answer (${netError})`;
      const { kind, retry } = classifyStsFailure(status, text, fault);
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      const maxAttempts = kind === "ato_unavailable" ? 1 + RETRY_DELAYS_MS.length : 2;
      const again = retry && attempt < maxAttempts;
      const snippet = pageSnippet(text);
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      this.onFailure?.({ op: this.forOp, step: "sts", attempt, httpStatus: status, kind, retry: again, ms: Date.now() - started,
        faultCode: fault?.code || undefined, faultSubcode: fault?.subcode || undefined, faultReason: fault?.reason ? fault.reason.slice(0, 200) : undefined,
        body: snippet || undefined, error: netError || undefined });
      if (again) { await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 3000); continue; }
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      const seen = status === null ? "" : ` (HTTP ${status}${snippet ? `: ${snippet}` : fault ? "" : ", no token in the answer"})`;
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      throw new UsiError("token", `${message}${seen}`, fault, status ?? undefined, { kind, step: "sts", attempts: attempt });
    }
  }

  /** Calls one operation; returns the reply XML of a 200, throws UsiError otherwise. */
  async call(op: string, bodyXml: string): Promise<string> {
    // A token refused by the USI service is fetched again once; a network error / 5xx is asked again once, except CreateUSI (never twice).
    let tokenRetried = false, httpRetried = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      this.forOp = op;
      const tok = await this.token();
      const started = Date.now();
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      let status: number | null = null, text = "", netError = "";
      try {
        const res = await this.post(this.cfg.usiUrl, buildUsiRequest(op, bodyXml, tok, this.cfg.usiUrl), USI_ACTION_BASE + op, op);
        status = res.status; text = res.text;
      } catch (e) { netError = errorName(e); }
      const fault = status === null ? null : parseFault(text);
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      if (status === 200 && !fault) return text;
      if (!tokenRetried && isTokenFault(fault)) {
        tokenRetried = true; this.tok = null;
        // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
        this.onFailure?.({ op, step: "usi", attempt, httpStatus: status, kind: "credential_error", retry: true, ms: Date.now() - started,
          faultCode: fault?.code || undefined, faultSubcode: fault?.subcode || undefined });
        continue;
      }
      // A fault with the Registry's own error (e.g. 1002 validation) is its answer: the caller shows it.
      if (fault && fault.detailCode) {
        // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
        throw new UsiError("fault", faultText(fault) || "The USI service returned a fault", fault, status ?? undefined, { kind: fault.detailCode === "2006" ? "ato_unavailable" : undefined, step: "usi", attempts: attempt });
      }
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      const kind: UsiFailureKind = isTokenFault(fault) ? "credential_error" : fault ? (/Receiver|Server/i.test(fault.code) ? "ato_unavailable" : "credential_error") : classifyUsiHttp(status);
      const again = !httpRetried && kind === "ato_unavailable" && op !== "CreateUSI";
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      this.onFailure?.({ op, step: "usi", attempt, httpStatus: status, kind, retry: again, ms: Date.now() - started,
        faultCode: fault?.code || undefined, faultSubcode: fault?.subcode || undefined, body: pageSnippet(text) || undefined, error: netError || undefined });
      if (again) { httpRetried = true; await sleep(RETRY_DELAYS_MS[0]); continue; }
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      const message = fault ? (faultText(fault) || "The USI service returned a fault") : status === null ? `The USI service did not answer (${netError})` : `The USI service answered HTTP ${status}`;
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      throw new UsiError(fault ? "fault" : "http", message, fault, status ?? undefined, { kind, step: "usi", attempts: attempt });
    }
    throw new UsiError("http", "The USI service could not be reached", null, undefined, { kind: "ato_unavailable", step: "usi" });
  }

  verify(r: Parameters<typeof verifyBody>[1]) { return this.call("VerifyUSI", verifyBody(this.cfg.orgCode, r)).then(parseVerify); }
  locate(r: UsiLocate) { return this.call("LocateUSI", locateBody(this.cfg.orgCode, r)).then(parseLocate); }
  create(r: UsiCreate) {
    if (!r.documentXml) throw new UsiError("config", "An identity document is required to create a USI");
    return this.call("CreateUSI", createBody(this.cfg.orgCode, r)).then(parseCreate);
  }
  countries() { return this.call("GetCountries", countriesBody(this.cfg.orgCode)).then(parseCountries); }
}
