// MULTI-TENANT phase 5: Stripe Connect and the Microsoft 365 approval with made-up answers; nothing leaves this computer (every address not listed fails).
//   deno run --no-lock -A scripts/multi-tenant/connections-mock.ts
// deno-lint-ignore-file no-explicit-any
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002", SECRET = "whsec_made_up_for_this_test";
for (const [k, v] of Object.entries({ SUPABASE_URL: "http://made-up.localhost", SUPABASE_SERVICE_ROLE_KEY: "made-up", SUPABASE_ANON_KEY: "made-up", EF_PLATFORM_STRIPE_WEBHOOK_SECRET: SECRET,
  EF_PLATFORM_STRIPE_CLIENT_ID: "ca_platform", EF_PLATFORM_STRIPE_CLIENT_SECRET: "platform-stripe-key", EF_STRIPE_CLIENT_ID: "ca_first", EF_STRIPE_CLIENT_SECRET: "first-stripe-key",
  EF_PLATFORM_MICROSOFT_CLIENT_ID: "platform-ms-app", EF_PLATFORM_MICROSOFT_CLIENT_SECRET: "platform-ms-secret", EF_MICROSOFT365_CLIENT_ID: "first-ms-app", EF_MICROSOFT365_CLIENT_SECRET: "first-ms-secret", EF_MICROSOFT365_TENANT_ID: "first-ms-org" })) Deno.env.set(k, v);
const MS = "11111111-2222-3333-4444-555555555555";
const org = (id: string, more = {}) => ({ id, founding: false, name: id === A ? "Made-up A" : "Made-up B", short: "X", prefix: "X", emailDomain: null, website: null, mainHost: `${id.slice(0, 1)}.localhost`, hosts: [], env: {}, ...more });
const orgs: Record<string, any> = { [A]: org(A, { microsoft: MS }), [B]: org(B) };
const first = { ...org("cccccccc-0000-4000-8000-000000000003"), founding: true };
const accounts: Record<string, string> = { acct_AAAAAAAA: A, acct_BBBBBBBB: B };
const calls: { url: string; tenant: string | null; body: any }[] = [];
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = (async (input: any, init: any = {}) => {
  const request = new Request(input, init), url = new URL(request.url), text = await request.clone().text();
  let body: any = null; try { body = JSON.parse(text); } catch { body = text; }
  if (url.hostname !== "made-up.localhost") throw new Error(`refused: ${url.hostname}`);
  if (url.pathname.endsWith("/tenant_open")) {
    if (body.p_kind === "stripe_account") return reply(orgs[accounts[body.p_value]] ?? null);
    if (body.p_kind === "id") return reply(orgs[body.p_value] ?? (body.p_value === first.id ? first : null));
    return reply(null);
  }
  const tenant = request.headers.get("x-skyline-tenant") ?? request.headers.get("x-tenant-id");
  calls.push({ url: url.pathname + url.search, tenant, body });
  if (url.pathname.endsWith("/integration_connections")) {
    const t = /tenant_id=eq\.([0-9a-f-]+)/.exec(url.search)?.[1];
    return reply(t ? [{ id: t.replace(/^......../, "dddddddd"), status: "connected", connector_id: "stripe", webhook_configured: false }] : []);
  }
  if (url.pathname.endsWith("/integration_webhook_events")) return request.method === "GET" ? reply([]) : reply([]);
  return reply(null);
}) as typeof fetch;
let handler: any = null;
(Deno as any).serve = (h: any) => { handler = h; };
let bad = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (!ok) bad++; };
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sign(raw: string, secret = SECRET, at = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `t=${at},v1=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${at}.${raw}`)))}`;
}

// ---- payment news of connected Stripe accounts
await import("../../supabase/functions/integrations-webhook/index.ts");
const event = (account: unknown, extra = {}) => JSON.stringify({ id: "evt_madeup1", type: "checkout.session.completed", account, data: { object: { id: "cs_1", metadata: { tenant_id: B } } }, ...extra });
const send = async (raw: string, signature: string) => { calls.length = 0; return (await handler(new Request("http://made-up.localhost/functions/v1/integrations-webhook?source=stripe-connect", { method: "POST", body: raw, headers: { "stripe-signature": signature } }))).status; };
const applied = () => calls.filter((c) => c.url.includes("payment_apply_stripe")).map((c) => c.body?.p_connection);
const good = event("acct_AAAAAAAA", { tenant_id: B });
check("a signed message goes to the organisation of the account", await send(good, await sign(good)) === 200 && applied().join() === A.replace(/^......../, "dddddddd"));
check("the organisation id inside the message is ignored", !JSON.stringify(applied()).includes(B.slice(9)) || A.slice(9) === B.slice(9));
check("a message signed with another secret is refused and changes nothing", await send(good, await sign(good, "whsec_other")) === 401 && !applied().length);
check("a changed message is refused", await send(event("acct_BBBBBBBB"), await sign(good)) === 401 && !applied().length);
check("an old signature is refused", await send(good, await sign(good, SECRET, Math.floor(Date.now() / 1000) - 4000)) === 401 && !applied().length);
const nobody = event("acct_ZZZZZZZZ"); check("an account nobody connected changes nothing", await send(nobody, await sign(nobody)) === 200 && !applied().length);
const plain = event(undefined); check("a message without an account changes nothing", await send(plain, await sign(plain)) === 200 && !applied().length);

// ---- whose app is used
const { asTenant } = await import("../../supabase/functions/_shared/tenant.ts"), { rtoEnv } = await import("../../supabase/functions/_shared/per-rto.ts"), { oauthConfig, authorizeUrl } = await import("../../supabase/functions/_shared/integrations/oauth.ts");
const E = (n: string) => rtoEnv(n);
await asTenant(A, async () => {
  const c = oauthConfig("stripe", E), u = new URL(authorizeUrl(c, "s"));
  check("Stripe: the platform's app, payments allowed, back to the organisation's own address", c.clientSecret === "platform-stripe-key" && u.searchParams.get("client_id") === "ca_platform" && u.searchParams.get("scope") === "read_write" && c.redirect === "https://a.localhost/admin/integrations/credentials");
  check("Microsoft: the platform's app in the approved organisation", E("EF_MICROSOFT365_TENANT_ID") === MS && E("EF_MICROSOFT365_CLIENT_SECRET") === "platform-ms-secret");
});
await asTenant(B, async () => check("Microsoft: nothing at all before the approval, never the first organisation's", !E("EF_MICROSOFT365_TENANT_ID") && !E("EF_MICROSOFT365_CLIENT_ID") && !E("EF_MICROSOFT365_CLIENT_SECRET")));
await asTenant(first.id, async () => { const c = oauthConfig("stripe", E); check("the first organisation keeps its own apps and read-only Stripe sign-in", c.clientSecret === "first-stripe-key" && c.scope === "read_only" && E("EF_MICROSOFT365_TENANT_ID") === "first-ms-org"); });

// ---- the Microsoft approval
const { organisationOf, consentUrl, consentWorks, signInUrl } = await import("../../supabase/functions/_shared/integrations/microsoft-consent.ts");
const app = { clientId: "platform-ms-app", clientSecret: "x", redirect: "https://a.example.edu.au/admin/integrations/credentials" }, ADMIN = "62e90394-69f5-4237-9190-012177145e10";
const answer = (claims: Record<string, unknown>, status = 200) => (async () => reply({ id_token: `h.${btoa(JSON.stringify({ aud: app.clientId, tid: MS, iss: `https://login.microsoftonline.com/${MS}/v2.0`, exp: Date.now() / 1000 + 600, wids: [ADMIN], ...claims })).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}.s` }, status)) as unknown as typeof fetch;
const ask = async (claims: Record<string, unknown>, status = 200) => JSON.stringify(await organisationOf(app, "code", "v".repeat(64), answer(claims, status)));
check("an administrator's sign-in names the organisation", await ask({}) === JSON.stringify({ organisation: MS }));
check("a person who is not an administrator is refused", (await ask({ wids: ["b79fbf4d-3ef9-4689-8143-76b194e85509"] })).includes("not_admin") && (await ask({ wids: undefined })).includes("not_admin"));
check("a personal account is refused", (await ask({ tid: "9188040d-6c67-4c5b-b112-36a304b66dad", iss: "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0" })).includes("personal"));
check("a token for another app, of another issuer, expired or refused is not used", (await Promise.all([ask({ aud: "other" }), ask({ iss: "https://evil.example/v2.0" }), ask({ exp: 1 }), ask({}, 400)])).every((x) => x.includes("failed")));
check("the approval page is for that one organisation", consentUrl(app, MS, "s").startsWith(`https://login.microsoftonline.com/${MS}/v2.0/adminconsent?`) && signInUrl(app, "s", "c").includes("code_challenge_method=S256"));
check("the approval counts only when the app can sign in", await consentWorks(app, MS, (async () => reply({ access_token: "t" })) as any) && !await consentWorks(app, MS, (async () => reply({}, 400)) as any) && !await consentWorks(app, "common", (async () => reply({ access_token: "t" })) as any));
console.log(bad ? `${bad} FAILED` : "all passed"); Deno.exit(bad ? 1 : 0);
