// axcelerateClient: the ONLY way Skyline talks to aXcelerate (AXCELERATE-IMPORT, owner 2026-11-28).
// Data flows one way, aXcelerate -> Skyline. aXcelerate has no read-only tokens, so Skyline enforces read-only here:
//   * HTTP GET only. Any other method throws AxcelerateBlocked (the caller logs a security event).
//   * Only the paths on AXCELERATE_ALLOWED. Anything else (enrol, contact create / update, notes, messages, verifyUSI, invoice
//     approve / void / unarchive, payment URLs and forms, report runs, user login / logout, portalConfig, webhooks ...) is refused.
//   * No report API, no webhook registration.
// Every request carries the headers `apitoken` and `wstoken`; the address is per college: https://{subdomain}.app.axcelerate.com/api
// (production) or https://{subdomain}.stg.axcelerate.com/api (staging). Rate limit 200 requests a minute (429 + Retry-After).
// Runtime-neutral (no Deno globals) so scripts/test-document-provider.ts checks it offline. The tokens stay inside this module's
// caller (an Edge Function holding the service role); they are never returned, logged or put in an error message.

export type AxcelerateFields = { environment: 'production' | 'staging'; subdomain: string; apiToken: string; wsToken: string };
export type AxcelerateRequest = { method: 'GET'; path: string; params: Record<string, string> };
export type AxcelerateAnswer = { status: number; data: unknown; truncated: boolean; retryAfter?: string };

const SUBDOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const ID = '[0-9]{1,12}';

/** The read endpoints Skyline may call (owner's Part 1 list). A trailing slash is accepted. Matched against the whole path. */
export const AXCELERATE_ALLOWED: readonly RegExp[] = [
  // Contacts
  '/contacts/search', `/contact/${ID}`, `/contact/enrolments/${ID}`, `/contact/notes/${ID}`, '/contact/portfolio', '/contact/portfolio/file',
  '/contact/enrolment/certificate',
  // Courses
  '/courses', '/course/detail', '/course/discounts', '/course/instances', '/course/instance/detail', '/course/instance/search',
  '/course/instance/attendance', '/course/calendar', '/course/deliveryLocations', '/venues', '/course/enrolments', '/enrolment/enrolmentInfo',
  // People and organisations
  `/trainer/${ID}`, '/trainer/availability', '/users', '/contactRoles', `/agent/${ID}`, '/organisations', `/organisation/${ID}`,
  `/organisation/${ID}/children`,
  // Finance (read only)
  '/accounting/invoice', `/accounting/invoice/${ID}`, `/accounting/creditnote/${ID}`, '/accounting/transaction', '/accounting/catalogueitem',
  // Other
  '/tasks', '/followUps', '/customFields', '/template/email', '/template/sms', '/portfolio/checklists', '/portfolio/types',
].map((p) => new RegExp(`^${p}/?$`));

/** The file reads that may be downloaded as bytes (AXCELERATE-DOCUMENTS); each is also on the read-only list above. */
  // rule-policy: technical axcelerate-documents 2026-11-28 owner (AXCELERATE-DOCUMENTS): imported document types, size limit and access; fixed, no configurable value.
export const AXCELERATE_FILE_PATHS: readonly string[] = ['/contact/portfolio/file', '/contact/enrolment/certificate'];
/** A downloaded file: bytes, or the JSON aXcelerate answered instead, or tooLarge. */
  // rule-policy: technical axcelerate-documents 2026-11-28 owner (AXCELERATE-DOCUMENTS): imported document types, size limit and access; fixed, no configurable value.
export type AxcelerateFile = { status: number; contentType: string; bytes?: Uint8Array; fileName?: string; data?: unknown; tooLarge?: boolean };

export type BlockReason = 'method_not_allowed' | 'path_not_allowed' | 'bad_request';
/** A call Skyline refused before anything left the server. Its message never contains a token. */
export class AxcelerateBlocked extends Error {
  constructor(public reason: BlockReason, public method: string, public path: string, message: string) { super(message); }
}

/** The saved details (the Vault document), or null when they are missing or malformed. */
export function axcelerateFields(secret: string | null | undefined): AxcelerateFields | null {
  if (!secret) return null;
  try {
    const f = (JSON.parse(secret) as { fields?: Record<string, unknown> }).fields ?? {};
    const environment = f.environment === 'staging' ? 'staging' : f.environment === 'production' ? 'production' : null;
    const subdomain = typeof f.subdomain === 'string' ? f.subdomain : '';
    const apiToken = typeof f.apiToken === 'string' ? f.apiToken : '';
    const wsToken = typeof f.wsToken === 'string' ? f.wsToken : '';
    if (!environment || !SUBDOMAIN.test(subdomain) || !apiToken || !wsToken) return null;
    return { environment, subdomain, apiToken, wsToken };
  } catch { return null; }
}

export function axcelerateBaseUrl(f: Pick<AxcelerateFields, 'environment' | 'subdomain'>): string {
  return `https://${f.subdomain}.${f.environment === 'staging' ? 'stg' : 'app'}.axcelerate.com/api`;
}

/** True when the path is on the allow-list (no query string, no "..", no host). */
export function axcelerateAllowed(path: string): boolean {
  return typeof path === 'string' && !path.includes('..') && !path.includes('//') && !path.includes('?') && AXCELERATE_ALLOWED.some((re) => re.test(path));
}

/** Checks a request; throws AxcelerateBlocked for anything that is not an allowed GET. */
export function axcelerateRequest(input: Record<string, unknown>): AxcelerateRequest {
  const method = String(input.method ?? 'GET').toUpperCase();
  const path = String(input.path ?? '').trim();
  if (method !== 'GET') throw new AxcelerateBlocked('method_not_allowed', method, path, 'Skyline only reads from aXcelerate: only GET requests are allowed.');
  if (!axcelerateAllowed(path)) throw new AxcelerateBlocked('path_not_allowed', method, path, 'This aXcelerate path is not on Skyline’s read-only list.');
  const raw = input.params ?? {};
  if (typeof raw !== 'object' || Array.isArray(raw) || raw === null) throw new AxcelerateBlocked('bad_request', method, path, 'Parameters must be name / value pairs.');
  const params: Record<string, string> = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 60) throw new AxcelerateBlocked('bad_request', method, path, 'Send at most 60 parameters.');
  for (const [name, value] of entries) {
    if (!/^[A-Za-z0-9_.[\]-]{1,80}$/.test(name)) throw new AxcelerateBlocked('bad_request', method, path, `"${name}" is not a valid parameter name.`);
    if (value === null || value === undefined || value === '') continue;
    const text = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value);
    if (text.length > 4000) throw new AxcelerateBlocked('bad_request', method, path, `The value of "${name}" is too long.`);
    params[name] = text;
  }
  return { method: 'GET', path, params };
}

/** The fetch() arguments for an allowed GET: parameters in the address, the two token headers, no body, no redirects. */
export function axcelerateFetchArgs(f: AxcelerateFields, r: AxcelerateRequest): { url: string; init: RequestInit } {
  if (r.method !== 'GET' || !axcelerateAllowed(r.path)) throw new AxcelerateBlocked(r.method !== 'GET' ? 'method_not_allowed' : 'path_not_allowed', r.method, r.path, 'Refused: not an allowed aXcelerate read.');
  const query = new URLSearchParams(r.params).toString();
  return {
    url: axcelerateBaseUrl(f) + r.path + (query ? `?${query}` : ''),
    init: { method: 'GET', headers: { apitoken: f.apiToken, wstoken: f.wsToken, Accept: 'application/json' }, redirect: 'error' },
  };
}

/** The answer: JSON when it is JSON, else text; cut at maxChars so a huge list cannot break the caller. */
export async function axcelerateAnswer(response: Response, maxChars = 1_500_000): Promise<AxcelerateAnswer> {
  const text = await response.text();
  const truncated = text.length > maxChars;
  let data: unknown = truncated ? text.slice(0, maxChars) : text;
  if (!truncated) { try { data = JSON.parse(text); } catch { /* keep text */ } }
  const retryAfter = response.headers.get('Retry-After') ?? undefined;
  return { status: response.status, data, truncated, ...(retryAfter ? { retryAfter } : {}) };
}

/**
 * The client. `get` is the only request method it has. `onCall` is told about every call (method, path, HTTP status) so the caller
 * can record it; it never receives the tokens. One retry after a 429, waiting what aXcelerate asks (at most 20 seconds).
 */
export function axcelerateClient(fields: AxcelerateFields, opts: { fetch?: typeof fetch; onCall?: (path: string, status: number | null) => Promise<void> | void; timeoutMs?: number } = {}) {
  const request = opts.fetch ?? fetch;
  async function get(path: string, params: Record<string, unknown> = {}): Promise<AxcelerateAnswer> {
    const r = axcelerateRequest({ method: 'GET', path, params });
    const { url, init } = axcelerateFetchArgs(fields, r);
    for (let attempt = 1; ; attempt++) {
      let answer: AxcelerateAnswer | null = null;
      try { answer = await axcelerateAnswer(await request(url, { ...init, signal: AbortSignal.timeout(opts.timeoutMs ?? 30000) })); }
      catch { answer = null; }
      await opts.onCall?.(r.path, answer?.status ?? null);
      if (!answer) throw new Error('aXcelerate could not be reached.');
      if (answer.status === 429 && attempt === 1) {
        await new Promise((res) => setTimeout(res, Math.min(20, Math.max(1, Number(answer!.retryAfter) || 5)) * 1000));
        continue;
      }
      return answer;
    }
  }
  /** Reads every page of a list (offset + displayLength, or offset + limit for /course/enrolments). Stops at maxRows. */
  async function getAll(path: string, params: Record<string, unknown> = {}, opt: { pageSize?: number; sizeParam?: 'displayLength' | 'limit'; maxRows?: number } = {}): Promise<Record<string, unknown>[]> {
    const size = opt.pageSize ?? 100, key = opt.sizeParam ?? 'displayLength', max = opt.maxRows ?? 20000;
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; rows.length < max; offset += size) {
      const a = await get(path, { ...params, offset, [key]: size });
      if (a.status < 200 || a.status >= 300) throw new Error(`aXcelerate answered HTTP ${a.status} for ${path}.`);
      const page = Array.isArray(a.data) ? a.data as Record<string, unknown>[] : [];
      rows.push(...page);
      if (page.length < size) break;
    }
    return rows.slice(0, max);
  }
  /**
   * Downloads one file (AXCELERATE-DOCUMENTS): only the file reads on the list (FILE_PATHS), GET as always, at most maxBytes. The bytes
   * are returned as they are (a text read would break a PDF or an image); a JSON answer (an error, or a file sent inside JSON) comes back
   * as data. The tokens never leave this function.
   */
  /** The student photo on aXcelerate's file server (no tokens sent; see axcelerateGetPhoto). */
  const getPhoto = (url: string) => axcelerateGetPhoto(url, { fetch: opts.fetch, timeoutMs: opts.timeoutMs });
  // rule-policy: technical axcelerate-documents 2026-11-28 owner (AXCELERATE-DOCUMENTS): imported document types, size limit and access; fixed, no configurable value.
  async function getFile(path: string, params: Record<string, unknown> = {}, maxBytes = 25 * 1024 * 1024): Promise<AxcelerateFile> {
    if (!AXCELERATE_FILE_PATHS.includes(path)) throw new AxcelerateBlocked('path_not_allowed', 'GET', path, 'Only aXcelerate file reads can be downloaded as files.');
    const r = axcelerateRequest({ method: 'GET', path, params });
    const { url, init } = axcelerateFetchArgs(fields, r);
    let res: Response | null = null;
    try { res = await request(url, { ...init, headers: { ...(init.headers as Record<string, string>), Accept: '*/*' }, signal: AbortSignal.timeout(opts.timeoutMs ?? 60000) }); }
    catch { res = null; }
    await opts.onCall?.(r.path, res?.status ?? null);
    if (!res) throw new Error('aXcelerate could not be reached.');
    const contentType = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    const fileName = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
    const declared = Number(res.headers.get('Content-Length') ?? '0');
  // rule-policy: technical axcelerate-documents 2026-11-28 owner (AXCELERATE-DOCUMENTS): imported document types, size limit and access; fixed, no configurable value.
    if (declared > maxBytes) { await res.body?.cancel(); return { status: res.status, contentType, tooLarge: true }; }
    if (contentType.includes('json') || res.status >= 300) {
      const a = await axcelerateAnswer(res, 200_000);
      return { status: a.status, contentType, data: a.data };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
  // rule-policy: technical axcelerate-documents 2026-11-28 owner (AXCELERATE-DOCUMENTS): imported document types, size limit and access; fixed, no configurable value.
    if (bytes.byteLength > maxBytes) return { status: res.status, contentType, tooLarge: true };
    return { status: res.status, contentType, bytes, ...(fileName ? { fileName: decodeURIComponent(fileName) } : {}) };
  }
  /** A portfolio file through the short-lived link aXcelerate itself sent with it (no tokens sent; see axcelerateGetLink). */
  async function getLink(url: string): Promise<AxcelerateFile> {
    let r: AxcelerateFile;
    try { r = await axcelerateGetLink(url, fields, { fetch: opts.fetch, timeoutMs: opts.timeoutMs }); }
    catch (e) { if (!(e instanceof AxcelerateBlocked)) await opts.onCall?.('/showDoc.cfm', null); throw e; }
    // rule-policy: technical axcelerate-document-ids 2026-12-23 owner (AXCELERATE-DOCUMENT-IDS): how an imported document is read (size, redirects, answers kept); fixed, no configurable value.
    await opts.onCall?.('/showDoc.cfm', r.status);
    return r;
  }
  return { get, getAll, getFile, getLink, getPhoto };
}

/**
 * A student's photo (AXCELERATE-STUDENT-EXTRAS): the PHOTO address on an aXcelerate contact points at aXcelerate's file server, not the API.
 * Only that one shape is fetched (https://fs.axcelerate.com.au/images/<account>/students/<contact>.<jpg|jpeg|png|gif|webp>), GET, no
 * redirects, at most 5 MB, an image answer only; the tokens are never sent there.
 */
export const AXCELERATE_PHOTO = /^(?:https:)?\/\/fs\.axcelerate\.com\.au\/images\/[0-9]{1,12}\/students\/[0-9]{1,12}\.(jpg|jpeg|png|gif|webp)$/i;
export async function axcelerateGetPhoto(url: string, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<AxcelerateFile> {
  const m = AXCELERATE_PHOTO.exec(String(url ?? '').trim());
  // rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  if (!m) throw new AxcelerateBlocked('path_not_allowed', 'GET', String(url ?? '').slice(0, 200), 'Only an aXcelerate student photo can be downloaded from the file server.');
  const full = String(url).trim().startsWith('//') ? `https:${String(url).trim()}` : String(url).trim();
  let res: Response | null = null;
  try { res = await (opts.fetch ?? fetch)(full, { method: 'GET', redirect: 'error', headers: { Accept: 'image/*' }, signal: AbortSignal.timeout(opts.timeoutMs ?? 30000) }); }
  catch { res = null; }
  if (!res) throw new Error('The aXcelerate file server could not be reached.');
  const contentType = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  // rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): student photos up to 5 MB, images only; fixed, no configurable value.
  const max = 5 * 1024 * 1024;
  if (Number(res.headers.get('Content-Length') ?? '0') > max) { await res.body?.cancel(); return { status: res.status, contentType, tooLarge: true }; }
  // rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  if (res.status >= 300 || !contentType.startsWith('image/')) { await res.body?.cancel(); return { status: res.status, contentType }; }
  const bytes = new Uint8Array(await res.arrayBuffer());
  // rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  if (bytes.byteLength > max) return { status: res.status, contentType, tooLarge: true };
  return { status: res.status, contentType, bytes, fileName: `photo.${m[1].toLowerCase()}` };
}

/** Where a portfolio file link may lead: aXcelerate's own servers, or its Amazon file storage. */
// rule-policy: security axcelerate-document-ids 2026-12-23 owner (AXCELERATE-DOCUMENT-IDS): the only servers an imported document may come from; fixed, no configurable value.
const LINK_HOSTS = /^([a-z0-9-]+\.)+(axcelerate\.com|axcelerate\.com\.au|amazonaws\.com)$/;
/**
 * A portfolio file through its TEMPORARYACCESSURL (AXCELERATE-DOCUMENT-IDS): the link aXcelerate sends with each file, valid for about 30
 * minutes. Only https://{subdomain}.app.axcelerate.com/showDoc.cfm (or .stg.) of this connection is opened, GET, at most 3 redirects and
 * only to LINK_HOSTS, at most maxBytes. The API tokens are never sent there, and the link (it holds an access code) is never in an error.
 */
// rule-policy: technical axcelerate-document-ids 2026-12-23 owner (AXCELERATE-DOCUMENT-IDS): how an imported document is read (size, redirects, answers kept); fixed, no configurable value.
export async function axcelerateGetLink(url: string, f: Pick<AxcelerateFields, 'environment' | 'subdomain'>, opts: { fetch?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {}): Promise<AxcelerateFile> {
  const refuse = (why: string) => new AxcelerateBlocked('path_not_allowed', 'GET', '/showDoc.cfm', why);
  let at: URL;
  try { at = new URL(String(url ?? '').trim()); } catch { throw refuse('The aXcelerate file link is not a valid address.'); }
  if (at.origin !== new URL(axcelerateBaseUrl(f)).origin || at.pathname !== '/showDoc.cfm' || at.username || at.password) throw refuse('Only this college’s own aXcelerate file link can be opened.');
  // rule-policy: technical axcelerate-documents 2026-11-28 owner (AXCELERATE-DOCUMENTS): imported document types, size limit and access; fixed, no configurable value.
  const max = opts.maxBytes ?? 25 * 1024 * 1024;
  for (let hop = 0; ; hop++) {
    let res: Response;
    try { res = await (opts.fetch ?? fetch)(at.href, { method: 'GET', redirect: 'manual', headers: { Accept: '*/*' }, signal: AbortSignal.timeout(opts.timeoutMs ?? 60000) }); }
    catch { throw new Error('The aXcelerate file link could not be reached.'); }
    // rule-policy: technical axcelerate-document-ids 2026-12-23 owner (AXCELERATE-DOCUMENT-IDS): how an imported document is read (size, redirects, answers kept); fixed, no configurable value.
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null;
    if (next) {
      await res.body?.cancel();
      if (hop >= 3) throw refuse('The aXcelerate file link redirects too many times.');
      try { at = new URL(next, at); } catch { throw refuse('The aXcelerate file link leads to an address that is not valid.'); }
      if (at.protocol !== 'https:' || at.port || at.username || at.password || !LINK_HOSTS.test(at.hostname)) throw refuse(`The aXcelerate file link leads to another server (${at.hostname.slice(0, 100)}).`);
      continue;
    }
    const contentType = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    // rule-policy: technical axcelerate-document-ids 2026-12-23 owner (AXCELERATE-DOCUMENT-IDS): how an imported document is read (size, redirects, answers kept); fixed, no configurable value.
    if (res.status >= 300) { await res.body?.cancel(); return { status: res.status, contentType }; }
    if (Number(res.headers.get('Content-Length') ?? '0') > max) { await res.body?.cancel(); return { status: res.status, contentType, tooLarge: true }; }
    const bytes = new Uint8Array(await res.arrayBuffer());
    // rule-policy: technical axcelerate-document-ids 2026-12-23 owner (AXCELERATE-DOCUMENT-IDS): how an imported document is read (size, redirects, answers kept); fixed, no configurable value.
    if (bytes.byteLength > max) return { status: res.status, contentType, tooLarge: true };
    return { status: res.status, contentType, bytes };
  }
}
