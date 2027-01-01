/**
 * MULTI-TENANT: what shared code may ask about the RTO in hand, without knowing how it was found. No imports, so the website and the offline
 * tests can use the files that import this. tenant.ts (Edge Functions) and src/lib/brand.ts (website) supply the answers.
 */
export interface RtoHook {
  /** A key that differs for every RTO. */
  key(): string;
  env(name: string): string | undefined;
  /** SLIT's name, short name and addresses in a built-in text, said for the RTO in hand. */
  words(text: string): string;
  /** The short name an organisation is called by; "Skyline" for the first RTO. */
  short?(): string;
  /** The organisation's own CRICOS provider code; null for the first RTO. */
  cricos?(): string | null;
  /** words() for a text written in the code, where "Skyline" alone is the organisation as well. */
  builtIn?(text: string): string;
  site(): string | null;
  /** "" for the first RTO, "/rto/<id>" for the others: public addresses that name the RTO. */
  path(): string;
  /** The RTO's time zone. */
  zone?(): string | null;
  /** The RTO's own main colour (#rrggbb); undefined for the first RTO. */
  colour?(): string | null | undefined;
  /** The parts of Skyline that are switched off for the RTO. */
  off?(): string[];
}
type Holder = { __skylineRto?: RtoHook };
export const setRtoHook = (hook: RtoHook) => { (globalThis as Holder).__skylineRto = hook; };
const hook = () => (globalThis as Holder).__skylineRto;

/** A kept value (settings read once, a cache) that is separate for every RTO. */
export function perRto<T>(make: () => T): { value: T } {
  const kept = new Map<string, T>();
  const key = () => hook()?.key() ?? "one";
  return {
    get value() { const k = key(); if (!kept.has(k)) kept.set(k, make()); return kept.get(k) as T; },
    set value(next: T) { kept.set(key(), next); },
  };
}
/** The institution named in a built-in text: SLIT's own words for SLIT, the RTO's name for another RTO. */
export const rtoWords = (text: string): string => hook()?.words(text) ?? text;
/** The organisation's short name in a built-in sentence ("the Skyline portal"). */
export const rtoShort = (): string => hook()?.short?.() ?? "Skyline";
/** The CRICOS provider code of the organisation in hand; first is the first RTO's. "" when it has none yet. */
export const rtoCricos = (first: string): string => { const own = hook()?.cricos?.(); return own === null || own === undefined ? first : own; };
/** rtoWords for a whole built-in form or list. */
export function rtoWordsIn<T>(value: T): T {
  if (typeof value === "string") return rtoWords(value) as T;
  if (Array.isArray(value)) return value.map(rtoWordsIn) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rtoWordsIn(v)])) as T;
  return value;
}
/** A server setting. Settings that belong to one organisation (its email, Microsoft, USI and reading accounts) are only ever its own. */
export function rtoEnv(name: string): string | undefined {
  const h = hook();
  if (h) return h.env(name);
  const d = (globalThis as { Deno?: { env: { get(n: string): string | undefined } } }).Deno;
  try { return d?.env.get(name); } catch { return undefined; }
}
/** All server settings as one object, read when asked (see rtoEnv). missing is the answer for a setting that is not there. */
export const rtoEnvAll = (missing?: string): Record<string, string> => new Proxy({} as Record<string, string>, { get: (_, name) => typeof name === "string" ? rtoEnv(name) ?? missing : undefined, has: (_, name) => typeof name === "string" && rtoEnv(name) !== undefined });
/** The RTO's own website address (no slash at the end), or null when it is not known. */
export const rtoSite = (): string | null => hook()?.site() ?? null;
/** The time zone every date of the RTO is said and compared in (its Settings; the first RTO: Melbourne). */
export const rtoZone = (): string => hook()?.zone?.() || "Australia/Melbourne";
/** The main colour another RTO chose, null when it has not chosen one; undefined for the first RTO. */
export const rtoColour = (): string | null | undefined => hook()?.colour?.();
/** False for a part of Skyline that is switched off for this organisation. */
export const moduleOn = (key: string): boolean => !hook()?.off?.().includes(key);
export const rtoPath = (): string => hook()?.path() ?? "";
/** The same words for another institution. Used by the server, the website and the desktop pages. */
export function sayFor(text: string, to: { name: string; short: string; prefix?: string; emailDomain?: string | null; website?: string | null; site?: string | null }): string {
  if (!/SLIT|Skyline Institute|slit\.edu\.au|skyline-website-cms\.vercel\.app/i.test(text)) return text;
  const web = (to.website || to.site || "").replace(/\/+$/, "");
  return text
    .replace(/https:\/\/skyline-website-cms\.vercel\.app/g, to.site || web || "https://address-not-set.invalid")
    .replace(/(?:https?:\/\/)(?:www\.)?slit\.edu\.au/g, web || "https://address-not-set.invalid")
    .replace(/@slit\.edu\.au/g, `@${to.emailDomain || "address-not-set.invalid"}`)
    .replace(/(?:www\.)?slit\.edu\.au/g, web.replace(/^https?:\/\//, "") || to.emailDomain || "address-not-set.invalid")
    .replace(/(?:Skyline Institute|SKYLINE INSTITUTE)(?: [Oo]f Technology| OF TECHNOLOGY)?(?: Pty Ltd)?(?: \(SLIT\))?/g, to.name)
    .replace(/\bhear about slit\b/g, `hear about ${to.short}`)
    .replace(/\bSLIT(?=-)/g, to.prefix || to.short)
    .replace(/\bSLIT\b/g, to.short);
}
/** sayFor for a text written in the code, where "Skyline" alone is the organisation or its system. The desktop app keeps its name, Skyline Desktop. Never used on people's own text: a street may be called Skyline. */
export const sayBuiltIn = (text: string, to: Parameters<typeof sayFor>[1] & { zone?: string | null; town?: string | null }): string => sayFor(text, to).replace(/(?<=\bin )Melbourne\b(?! time)|(?<=, )Melbourne$/g, (said) => to.town || said).replace(/(?<!\/)\bMelbourne\b(?=[ )]time|\)| business days|$)|(?<=\bin )Melbourne\b/g, to.zone?.split("/").pop()?.replace(/_/g, " ") || "Melbourne").replace(/(?<![\w@.-])Skyline(?![\w-]|\.\w| Desktop| app\b| Backup| Lab)/g, to.short);
