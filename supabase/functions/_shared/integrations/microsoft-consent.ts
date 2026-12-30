/**
 * MULTI-TENANT phase 5 (owner 2026-12-31): an organisation connects its own Microsoft 365 to Skyline's app, in three steps:
 *   1. an administrator of that Microsoft organisation signs in: Microsoft itself names the organisation (the ID token comes straight from Microsoft's
 *      token address, so its "tid" can be trusted) and the administrator roles ("wids"). A student or guest of another organisation is refused.
 *   2. the administrator approves the app for the organisation (Microsoft's admin consent page).
 *   3. Skyline signs in as the app to that organisation once. Only then is the organisation used.
 * The organisation named in an address is never believed: it must equal the one of step 1. Nothing here returns a token or a Microsoft answer.
 */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Microsoft's own fixed role ids: Global, Privileged Role, Cloud Application and Application Administrator. */
const ADMIN_ROLES = ["62e90394-69f5-4237-9190-012177145e10", "e8611ab8-c189-46e8-94e1-60213ab1f814", "158c047a-c907-4556-b7ef-446551a6b5f7", "9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3"];
/** Personal Microsoft accounts all share this organisation id. */
const PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";
export type ConsentApp = { clientId: string; clientSecret: string; redirect: string };
const LOGIN = "https://login.microsoftonline.com";

export function signInUrl(app: ConsentApp, state: string, challenge: string): string {
  const u = new URL(`${LOGIN}/organizations/oauth2/v2.0/authorize`);
  u.search = new URLSearchParams({ response_type: "code", client_id: app.clientId, redirect_uri: app.redirect, scope: "openid profile", state, prompt: "select_account", code_challenge: challenge, code_challenge_method: "S256" }).toString();
  return u.toString();
}
export function consentUrl(app: ConsentApp, organisation: string, state: string): string {
  if (!GUID.test(organisation)) throw Error("microsoft_organisation_invalid");
  const u = new URL(`${LOGIN}/${organisation}/v2.0/adminconsent`);
  u.search = new URLSearchParams({ client_id: app.clientId, redirect_uri: app.redirect, state, scope: "https://graph.microsoft.com/.default" }).toString();
  return u.toString();
}
function claims(token: unknown): Record<string, unknown> {
  const part = typeof token === "string" ? token.split(".")[1] ?? "" : "";
  const bytes = Uint8Array.from(atob(part.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
/** Step 1: which Microsoft organisation the person who just signed in administers. */
export async function organisationOf(app: ConsentApp, code: string, verifier: string, request: typeof fetch = fetch, now = Date.now()): Promise<{ organisation: string } | { error: "failed" | "personal" | "not_admin" }> {
  const response = await request(`${LOGIN}/organizations/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, redirect: "error", signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: app.redirect, code_verifier: verifier, scope: "openid profile" }) });
  if (!response.ok) { await response.body?.cancel(); return { error: "failed" }; }
  let c: Record<string, unknown>;
  try { c = claims((await response.json()).id_token); } catch { return { error: "failed" }; }
  const organisation = typeof c.tid === "string" ? c.tid.toLowerCase() : "";
  if (c.aud !== app.clientId || !GUID.test(organisation) || c.iss !== `${LOGIN}/${organisation}/v2.0` || !(Number(c.exp) * 1000 > now)) return { error: "failed" };
  if (organisation === PERSONAL) return { error: "personal" };
  if (!Array.isArray(c.wids) || !c.wids.some((r) => ADMIN_ROLES.includes(String(r).toLowerCase()))) return { error: "not_admin" };
  return { organisation };
}
/** Step 3: the app can really sign in to that organisation. */
export async function consentWorks(app: ConsentApp, organisation: string, request: typeof fetch = fetch): Promise<boolean> {
  if (!GUID.test(organisation)) return false;
  const response = await request(`${LOGIN}/${organisation}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, redirect: "error", signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: app.clientId, client_secret: app.clientSecret, scope: "https://graph.microsoft.com/.default" }) });
  if (!response.ok) { await response.body?.cancel(); return false; }
  return typeof (await response.json()).access_token === "string";
}
