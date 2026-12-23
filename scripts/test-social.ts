// SOCIAL: the posting worker and the sign-ins against a pretend platform (no real call is ever made).
import assert from "node:assert/strict";
import { runWork, type Work } from "../supabase/functions/_shared/social/work";
import { platforms } from "../supabase/functions/_shared/social/platforms";
import { metaAccounts } from "../supabase/functions/_shared/social/meta";
import { accountToken } from "../supabase/functions/_shared/social/tokens";
import { handleEnquiry } from "../supabase/functions/social-enquiry/core";
import { authorizeUrl, exchange, oauthConfig, oauthProviders, refreshToken } from "../supabase/functions/_shared/integrations/oauth";
let n = 0; const test = async (name: string, f: () => Promise<void> | void) => { try { await f(); n++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; } };
type Hit = { url: string; method: string; body: string; headers: Record<string, string> };
type Answer = { status?: number; body?: unknown; headers?: Record<string, string> } | "lost";
/** A pretend platform: the first rule whose words are in "METHOD address" answers; an unknown address fails the test. */
export function pretend(rules: [string, Answer | Answer[]][]) {
  const hits: Hit[] = []; const left = rules.map(([k, a]) => [k, Array.isArray(a) ? [...a] : a] as [string, Answer | Answer[]]);
  const request = (async (u: string | URL, i: RequestInit = {}) => {
    const url = String(u), method = i.method ?? "GET"; hits.push({ url, method, body: String(i.body ?? ""), headers: Object.fromEntries(new Headers(i.headers)) });
    const rule = left.find(([k]) => `${method} ${url}`.includes(k)); if (!rule) throw new assert.AssertionError({ message: `unexpected call ${method} ${url}` });
    const a = Array.isArray(rule[1]) ? (rule[1].length > 1 ? rule[1].shift()! : rule[1][0]) : rule[1]; if (a === "lost") throw new Error("socket closed");
    return new Response(a.body === undefined ? "{}" : JSON.stringify(a.body), { status: a.status ?? 200, headers: a.headers });
  }) as typeof fetch; return { request, hits };
}
export const work = (o: Partial<Work> = {}): Work => ({ target: "t1", lease: "l1", platform: "facebook", attempts: 0, container: null, kind: "post", title: "Oil", text: "Check your oil", alt: "A car", firstComment: "", link: null, media: null, account: { id: "a1", externalId: "101", connection: "c1", connector: "social_meta", version: "v" }, ...o });
export async function drive(w: Work, request: typeof fetch, go = true) {
  const calls: [string, Record<string, unknown>][] = [];
  const results = await runWork({ request, platforms, tokenOf: async () => "PAGE", fileUrl: async (p) => `https://files.test/${p}`, file: async () => new Blob(["x".repeat(20)]), wait: async () => undefined,
    rpc: async (name, args) => { calls.push([name, args]); return { data: name === "social_work_claim" ? [w] : name === "social_work_go" ? go : null, error: null }; } });
  return { result: results[0].result, done: calls.filter(([k]) => k === "social_work_done").map(([, a]) => a), calls };
}
const image = { path: "main/media/a.jpg", kind: "image" as const, mime: "image/jpeg", seconds: null }, clip = { path: "main/media/a.mp4", kind: "video" as const, mime: "video/mp4", seconds: 9 };

await test("Facebook words: sent once, with the link and the first comment", async () => {
  const p = pretend([["POST https://graph.facebook.com/v24.0/101/feed", { body: { id: "101_9" } }], ["101_9/comments", { body: { id: "c" } }], ["101_9?fields=permalink_url", { body: { permalink_url: "https://fb.test/9" } }]]);
  const r = await drive(work({ link: "https://s.test/go/1", firstComment: "Hi" }), p.request); assert.equal(r.result, "posted"); assert.equal(r.done[0].p_url, "https://fb.test/9");
  assert.equal(p.hits.filter((h) => h.url.endsWith("/feed")).length, 1); assert.match(p.hits[0].body, /link=https/); assert.ok(p.hits.every((h) => !h.url.includes("PAGE")), "the key is never in an address"); });
await test("a first comment that fails does not repeat the post", async () => {
  const p = pretend([["/feed", { body: { id: "9" } }], ["/comments", { status: 500 }], ["?fields=", { body: {} }]]); const r = await drive(work({ firstComment: "Hi" }), p.request); assert.equal(r.result, "posted"); assert.match(String(r.done[0].p_error), /first comment did not go/); });
await test("Facebook picture: address and description", async () => { const p = pretend([["/101/photos", { body: { id: "5", post_id: "101_5" } }], ["?fields=", { body: {} }]]); const r = await drive(work({ media: image }), p.request); assert.equal(r.done[0].p_external, "101_5"); assert.match(p.hits[0].body, /alt_text_custom=A\+car/); });
await test("a lost answer or a server error after sending is 'unknown', never sent twice", async () => { for (const a of ["lost", { status: 503 }] as Answer[]) { const p = pretend([["/feed", a]]); const r = await drive(work(), p.request); assert.equal(r.result, "unknown"); assert.equal(p.hits.length, 1); } });
await test("a clear no is 'failed' with the platform's words", async () => { const p = pretend([["/feed", { status: 400, body: { error: { message: "Bad words", code: 100 } } }]]); const r = await drive(work(), p.request); assert.equal(r.result, "failed"); assert.match(String(r.done[0].p_error), /Facebook said no: Bad words/); });
await test("a sign-in that ended marks the account", async () => { const p = pretend([["/feed", { status: 400, body: { error: { message: "x", code: 190 } } }]]); const r = await drive(work(), p.request); assert.ok(r.calls.some(([k, a]) => k === "social_account_problem" && a.p_account === "a1")); });
await test("nothing is sent when the last look says stop", async () => { const p = pretend([]); const r = await drive(work(), p.request, false); assert.equal(r.result, "stopped"); assert.equal(p.hits.length, 0); assert.equal(r.done.length, 0); });
await test("Instagram: box, ready, publish", async () => { const p = pretend([["/101/media_publish", { body: { id: "m1" } }], ["POST https://graph.facebook.com/v24.0/101/media", { body: { id: "box" } }], ["/box?fields", [{ body: { status_code: "IN_PROGRESS" } }, { body: { status_code: "FINISHED" } }]], ["m1?fields", { body: { permalink: "https://ig.test/1" } }]]);
  const r = await drive(work({ platform: "instagram", media: image }), p.request); assert.equal(r.result, "posted"); assert.equal(p.hits.filter((h) => h.url.endsWith("media_publish")).length, 1); });
await test("Instagram: a slow video waits and keeps its box; the next turn does not upload again", async () => { const p = pretend([["/box?fields", { body: { status_code: "IN_PROGRESS" } }], ["/101/media", { body: { id: "box" } }]]); const r = await drive(work({ platform: "instagram", media: clip, kind: "short" }), p.request); assert.equal(r.result, "later"); assert.equal(r.done[0].p_container, "box");
  const q = pretend([["/box?fields", { body: { status_code: "FINISHED" } }], ["/media_publish", { body: { id: "m1" } }], ["m1?fields", { body: {} }]]); const s = await drive(work({ platform: "instagram", media: clip, kind: "short", container: "box" }), q.request); assert.equal(s.result, "posted"); assert.ok(!q.hits.some((h) => h.url.endsWith("/101/media"))); });
await test("Facebook Reel: start, hand over the file, publish", async () => { const p = pretend([["/101/video_reels", [{ body: { video_id: "v1", upload_url: "https://rupload.test/v1" } }, { body: { success: true } }]], ["rupload.test", { body: { success: true } }], ["/v1?fields", { body: { status: { uploading_phase: { status: "complete" } } } }]]); const r = await drive(work({ kind: "short", media: clip }), p.request); assert.equal(r.result, "posted"); assert.equal(p.hits[1].headers.file_url, "https://files.test/main/media/a.mp4"); });
await test("a platform that is not approved yet, or not connected, says so", async () => { const p = pretend([]); assert.match(String((await drive(work({ account: null }), p.request)).done[0].p_error), /not connected/); assert.match(String((await drive(work({ platform: "nowhere" }), p.request)).done[0].p_error), /Waiting for approval/); });

const env = (k: string) => ({ EF_SOCIAL_META_CLIENT_ID: "id", EF_SOCIAL_META_CLIENT_SECRET: "SECRET", EF_SOCIAL_X_CLIENT_ID: "x", EF_SOCIAL_X_CLIENT_SECRET: "s", EF_SOCIAL_TIKTOK_CLIENT_ID: "tk", EF_SOCIAL_TIKTOK_CLIENT_SECRET: "s", EF_SOCIAL_GOOGLE_CLIENT_ID: "g", EF_SOCIAL_GOOGLE_CLIENT_SECRET: "s" } as Record<string, string>)[k];
await test("sign-in: Meta's short key is swapped for the long one; the secret never goes to the browser", async () => { const c = oauthConfig("social_meta", env); assert.ok(!authorizeUrl(c, "st").includes("SECRET")); const p = pretend([["fb_exchange_token", { body: { access_token: "LONG" } }], ["POST https://graph.facebook.com/v24.0/oauth/access_token", { body: { access_token: "SHORT" } }]]); assert.equal((await exchange(c, "code", undefined, p.request)).access_token, "LONG"); });
await test("sign-in: X uses a one-time proof, TikTok its own id name, Google asks to stay signed in", async () => { assert.throws(() => authorizeUrl(oauthConfig("social_x", env), "s")); assert.match(authorizeUrl(oauthConfig("social_x", env), "s", "ch"), /code_challenge=ch/); assert.match(authorizeUrl(oauthConfig("social_tiktok", env), "s"), /client_key=tk/); assert.match(authorizeUrl(oauthConfig("social_google", env), "s"), /access_type=offline/);
  await assert.rejects(refreshToken(oauthConfig("social_google", env), { access_token: "a", refresh_token: "r", expires_at: 0 }, pretend([["oauth2.googleapis.com/token", { status: 400 }]]).request), /oauth_reconnect_required/); });
await test("the other sign-ins are unchanged", () => { assert.deepEqual(oauthProviders.slice(0, 5), ["docusign", "microsoft365", "xero", "calendly", "stripe"]); assert.throws(() => oauthConfig("social_threads", env), /oauth_configuration_missing/); });
await test("Meta: each page with its own key, and the Instagram joined to it", async () => { const p = pretend([["/me/accounts", { body: { data: [{ id: "1", name: "SLIT", access_token: "P1", instagram_business_account: { id: "2", username: "slit" } }, { id: "3", name: "No key" }] } }]]); assert.deepEqual((await metaAccounts("U", p.request)).map((a) => [a.platform, a.id, a.name]), [["facebook", "1", "SLIT"], ["instagram", "2", "@slit"]]);
  const rpc = async () => ({ data: JSON.stringify({ version: 1, token: { access_token: "U" }, pages: { 101: "P" } }), error: null }); assert.equal(await accountToken(work().account!, rpc, env, p.request), "P"); await assert.rejects(accountToken({ ...work().account!, externalId: "9" }, rpc, env, p.request), /connect again/); });
await test("enquiry: the human check comes first; only our own fields go on; nothing says if a person is known", async () => {
  const calls: Record<string, unknown>[] = []; const ask = (ok: boolean, error: { code?: string; message?: string } | null = null, reason = "failed") => handleEnquiry({ name: "Zz", phone: "0400", over18: true, consent: true, captcha: "t", tenant: "x", ownerId: "me" }, null, { captcha: { verify: async () => (ok ? { ok: true } : { ok: false, reason }) } as never, rpc: async (_f, a) => { calls.push(a.p as Record<string, unknown>); return { data: { ok: true, id: "secret" }, error }; } });
  assert.equal((await ask(false)).status, 400); assert.equal((await ask(false, null, "unavailable")).status, 503); assert.equal(calls.length, 0);
  assert.deepEqual((await ask(true)).body, { ok: true }); assert.equal(calls[0].consent, "true"); assert.ok(!("ownerId" in calls[0]) && !("tenant" in calls[0]));
  assert.equal((await ask(true, { code: "22023", message: "Write your name." })).body.error, "Write your name."); assert.equal((await ask(true, { code: "XX000", message: "inner words" })).body.error, "That did not send. Please try again."); });
console.log(`Social: ${n} checks passed.`);
