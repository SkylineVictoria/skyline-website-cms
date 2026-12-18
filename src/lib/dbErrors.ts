/**
 * FRIENDLY-ERRORS (owner, 2026-12-03: "Never show raw database errors to users anywhere in the app"): a database, API or network
 * error that is not a message written for people (a schema-cache miss, a missing function or column, a raw constraint name, a
 * timeout, a dropped connection) is shown as FRIENDLY_ERROR and its technical text goes to the console only.
 *
 * The shared Supabase client (src/pages/admin/lib/supabase.ts) applies this to every REST / RPC, Storage and Edge Function answer,
 * so screens that show `error.message` show the friendly text. The error keeps its `code` (PGRST202, 23505, ...), and the raw text
 * stays in `technical` for code that maps a refusal to its own words (dbErrorText). Messages the database raises on purpose
 * (raise exception '...', the AVETMISS 23514 field messages, 42501 "Only staff ...") are left as they are.
 */
// NO-REFRESH (owner 2026-12-10: "it's a single page application"): the app never asks people to refresh; screens load again by themselves.
export const FRIENDLY_ERROR = "That didn't work just now. Try again in a moment, or contact IT if it keeps happening.";

/** Wordings Postgres, PostgREST, the gateway and the browser use; a message raised on purpose never starts like these. */
const RAW_TEXT: RegExp[] = [
  /schema cache/i,
  /^(function|procedure|relation|column|table|schema|type|operator|constraint|index|sequence|view|role|database|extension|trigger) .+ does not exist/i,
  /^column reference .+ is ambiguous/i,
  /^(function|operator) .+ is not unique/i,
  /^record ".+" has no field/i,
  /^there is no unique or exclusion constraint/i,
  /^permission denied for /i,
  /violates row-level security policy/i,
  /duplicate key value violates unique constraint/i,
  /violates (foreign key|not-null|check|exclusion) constraint/i,
  /^null value in column /i,
  /^invalid input (syntax|value) for /i,
  /^malformed (array|record|range) literal/i,
  /^value too long for type /i,
  /out of range for type /i,
  /^division by zero/i,
  /^syntax error at or near /i,
  /^structure of query does not match/i,
  /^(more than one row returned|query returned (no rows|more than one row))/i,
  /^cannot cast /i,
  /^canceling statement due to/i,
  /^could not (serialize access|connect|obtain lock|translate host)/i,
  /^deadlock detected/i,
  /^(remaining connection slots|too many connections|the database system is)/i,
  /\bJWT\b|^jwt /i,
  /^(TypeError|AbortError|FetchError|Error): /,
  /^(Failed to fetch|NetworkError when attempting to fetch|Load failed|fetch failed|Network request failed)/i,
  /^An invalid response was received from the upstream server/i,
  /^(internal server error|bad gateway|service unavailable|gateway time-?out|upstream request timeout)$/i,
];

/** SQLSTATE classes that only ever carry system wording: connection, feature, auth, catalog, resources, timeouts, internal. */
const SYSTEM_CLASS = /^(08|0A|26|28|3D|3F|42|53|54|57|58|XX)/;

export interface DbErrorLike { message?: unknown; code?: unknown; details?: unknown; hint?: unknown; technical?: unknown; cause?: unknown }

/** True when the message is system wording rather than a sentence written for the person using the app. */
export function isTechnicalMessage(message: unknown): boolean {
  const text = typeof message === "string" ? message.trim() : "";
  return !text || RAW_TEXT.some((re) => re.test(text));
}

/** True for a database / API error that must not be shown as it is. */
export function isTechnicalDbError(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  // SCOPE-END (owner 2026-12-18): the scope-ended refusals (hint scope_ended) are written for people: always shown as they are
  if (error.hint === "scope_ended" && typeof error.message === "string" && error.message.trim()) return false;
  const code = typeof error.code === "string" ? error.code : "";
  if (code.startsWith("PGRST")) return true;
  // 42501 is also how the app's own checks refuse ("Only staff see Hours delivered."): only the system wording counts.
  if (code !== "42501" && SYSTEM_CLASS.test(code)) return true;
  return isTechnicalMessage(error.message);
}

/** The text to match a refusal against: the shown message plus the technical text the client kept (and an Error's cause). */
export function dbErrorText(error: unknown): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  const e = error as DbErrorLike;
  const own = [e.message, e.technical].filter((part): part is string => typeof part === "string" && part !== "").join(" ");
  return e.cause && e.cause !== error ? `${own} ${dbErrorText(e.cause)}`.trim() : own;
}

/** A missing function / table / column (an update not applied yet): by code, or by the wording when the error came from elsewhere. */
export function isMissingDbObject(error: unknown, name?: string): boolean {
  const e = (error ?? {}) as DbErrorLike;
  const code = typeof e.code === "string" ? e.code : "";
  if (["PGRST202", "PGRST204", "PGRST205", "42883", "42P01", "42703"].includes(code)) return true;
  const text = dbErrorText(error);
  return /schema cache|does not exist/i.test(text) || (!!name && new RegExp(`\\b${name}\\b`, "i").test(text) && /function|relation|column/i.test(text));
}

/** For catch blocks and toasts: the error's own words when they are written for people, else FRIENDLY_ERROR (and the console gets the rest). */
export function userErrorMessage(error: unknown, context = "error"): string {
  const e = (typeof error === "string" ? { message: error } : error ?? {}) as DbErrorLike;
  if (!isTechnicalDbError(e)) return String(e.message).trim();
  if (!("technical" in e)) logTechnicalError(context, error);
  return FRIENDLY_ERROR;
}

/** One console line per technical error (the browser's console and any log collector reading it). */
export function logTechnicalError(context: string, detail: unknown): void {
  try { console.error(`[Skyline] ${context}`, detail); } catch { /* console unavailable */ }
}

type JsonObject = Record<string, unknown>;

/**
 * For the shared client's fetch: the body to hand to supabase-js instead of a failed answer's own, or null to keep it.
 * REST / RPC ({code, message, details, hint}), Storage ({statusCode, error, message}) and Edge Function ({error} / {message}) bodies.
 */
export function friendlyErrorBody(body: unknown): JsonObject | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as JsonObject;
  const message = typeof b.message === "string" ? b.message : typeof b.msg === "string" ? b.msg : undefined;
  const errorText = typeof b.error === "string" ? b.error : undefined;
  // A body with neither (an Edge Function's own {ok: false, reason}) is the caller's business.
  if (message === undefined && errorText === undefined) return null;
  const technical = isTechnicalDbError({ code: b.code, message: message ?? errorText })
    || (errorText !== undefined && errorText !== "" && isTechnicalMessage(errorText));
  if (!technical) return null;
  const raw = [message, errorText !== message ? errorText : undefined, typeof b.details === "string" ? b.details : undefined, typeof b.hint === "string" ? b.hint : undefined]
    .filter((part): part is string => !!part).join(" | ");
  // PGRST116 keeps its details: supabase-js's maybeSingle() reads "0 rows" there to answer null instead of an error.
  const out: JsonObject = { ...b, message: FRIENDLY_ERROR, details: b.code === "PGRST116" ? b.details ?? null : null, hint: null, technical: raw };
  if (typeof b.msg === "string") out.msg = FRIENDLY_ERROR;
  // An Edge Function's machine code in `error` (email_taken, ...) stays; a sentence there is replaced too.
  if (errorText !== undefined && /\s/.test(errorText)) out.error = FRIENDLY_ERROR;
  return out;
}
