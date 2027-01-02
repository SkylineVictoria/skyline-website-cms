// SOCIAL: the posting worker and the sign-ins against a pretend platform (no real call is ever made).
import assert from "node:assert/strict";
import { monthStart, monthEnd, moveMonth } from "../src/pages/admin/social/days";
import { runWork, type Work } from "../supabase/functions/_shared/social/work";
import { findAccounts, platformsFor } from "../supabase/functions/_shared/social/platforms";
import { answerReview, readReviews, runReviews, unanswerReview } from "../supabase/functions/_shared/social/google";
import { linkedinAccounts, littleText, pieces } from "../supabase/functions/_shared/social/others";
const platforms = platformsFor(() => "yes");
import { metaAccounts } from "../supabase/functions/_shared/social/meta";
import { accountToken } from "../supabase/functions/_shared/social/tokens";
import { fillNames, hideComment, listen, readMeta, runReply, signedByMeta, type Reply } from "../supabase/functions/_shared/social/inbox";
import { campaignName, KINDS, lastDay, makePlan, missing, NEXT, NONE, planDays, type Answers, type Facts } from "../src/pages/admin/social/campaignPlan";
import { firstWords, pagePost, picturePost, sheetPosts } from "../src/pages/admin/social/libraryImport";
import { busiest, inWords, nothing, numbersOf, type Results } from "../src/pages/admin/social/results";
import { filmGap, firstDraft, hasGap, push, START, step, TOPICS } from "../src/pages/admin/social/askMeFlow";
import { FILM, filmSeconds, sceneAt } from "../src/lib/socialVideo";
import { gaps, runMaker, VISA, type Context } from "../supabase/functions/_shared/social/maker";
import { readNumbers, runInsights } from "../supabase/functions/_shared/social/insights";
import { handleEnquiry } from "../supabase/functions/social-enquiry/core";
import { authorizeUrl, exchange, oauthConfig, oauthProviders, refreshToken } from "../supabase/functions/_shared/integrations/oauth";
import { generateMotion } from "../supabase/functions/_shared/social/motion";
import { generateVisual, isScene } from "../supabase/functions/_shared/social/visual";
let n = 0; const test = async (name: string, f: () => Promise<void> | void) => { try { await f(); n++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; } };
await test("planner month boundaries", () => {
  assert.equal(monthStart("2027-01-31"), "2027-01-01");
  assert.equal(monthEnd("2028-02-15"), "2028-02-29");
  assert.equal(moveMonth("2026-12-31", 1), "2027-01-01");
  assert.equal(moveMonth("2027-01-01", -1), "2026-12-01");
});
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
await test("friend page: the same human check, its own call, only its own fields, never says if a phone is known (BRING-A-FRIEND)", async () => {
  const calls: { f: string; p: Record<string, unknown> }[] = []; const ask = (ok: boolean, error: { code?: string; message?: string } | null = null) => handleEnquiry({ kind: "friend", name: "Zz", phone: "0400", courseId: "c", code: "BF00000000A1", local: true, agent: false, consent: true, captcha: "t", email: "x@example.test", tenant: "x", inviter: "me" }, null, { captcha: { verify: async () => (ok ? { ok: true } : { ok: false, reason: "failed" }) } as never, rpc: async (f, a) => { calls.push({ f, p: a.p as Record<string, unknown> }); return { data: { ok: true, known: true }, error }; } });
  assert.equal((await ask(false)).status, 400); assert.equal(calls.length, 0);
  assert.deepEqual((await ask(true)).body, { ok: true }); assert.deepEqual(calls[0], { f: "friend_join", p: { name: "Zz", phone: "0400", courseId: "c", code: "BF00000000A1", local: "true", agent: "false", consent: "true" } });
  assert.equal((await ask(true, { code: "P0002", message: "This page is not open." })).body.error, "This page is not open."); });
await test("webhook: only Meta's own signature over the exact bytes is read", async () => {
  const raw = new TextEncoder().encode('{"object":"page","t":"\\u00e4"}'), key = await crypto.subtle.importKey("raw", new TextEncoder().encode("SECRET"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), hex = Buffer.from(await crypto.subtle.sign("HMAC", key, raw)).toString("hex");
  assert.equal(await signedByMeta(raw, `sha256=${hex}`, "SECRET"), true); assert.equal(await signedByMeta(raw, `sha256=${hex}`, "OTHER"), false); assert.equal(await signedByMeta(new Uint8Array([...raw, 32]), `sha256=${hex}`, "SECRET"), false);
  for (const h of [null, "", hex, "sha256=", `sha1=${hex}`]) assert.equal(await signedByMeta(raw, h, "SECRET"), false); assert.equal(await signedByMeta(raw, `sha256=${hex}`, ""), false); });
await test("webhook: comments and messages of both platforms, our own marked, the rest left out", () => {
  const fb = readMeta({ object: "page", entry: [{ id: "PG", time: 1, changes: [{ field: "feed", value: { item: "comment", verb: "add", comment_id: "c1", post_id: "p", parent_id: "p", from: { id: "u", name: "Ana" }, message: "Hi", created_time: 1766500000 } }, { field: "feed", value: { item: "comment", verb: "add", comment_id: "c2", post_id: "p", parent_id: "c1", from: { id: "PG" }, message: "Yo" } }, { field: "feed", value: { item: "reaction", verb: "add" } }, { field: "feed", value: { item: "comment", verb: "remove", comment_id: "c1" } }],
    messaging: [{ sender: { id: "u" }, recipient: { id: "PG" }, timestamp: 1766500000000, message: { mid: "m1", text: "Hello" } }, { sender: { id: "PG" }, recipient: { id: "u" }, message: { mid: "m2", text: "Hi", is_echo: true } }, { sender: { id: "u" }, recipient: { id: "PG" }, read: {} }] }] });
  assert.deepEqual(fb.map((e) => [e.id, e.what, e.own, e.parent ?? null, e.personId]), [["c1", "add", false, null, "u"], ["c2", "add", true, "c1", "PG"], ["c1", "remove", false, null, ""], ["m1", "add", false, null, "u"], ["m2", "add", true, null, "u"]]); assert.equal(fb[0].at, fb[3].at);
  const ig = readMeta({ object: "instagram", entry: [{ id: "IG", time: 1766500000, changes: [{ field: "comments", value: { comment_id: "i1", text: "Wow", from: { id: "s", username: "ben" }, media: { id: "md" } } }], messaging: [{ sender: { id: "s" }, recipient: { id: "IG" }, message: { mid: "x", attachments: [{}] } }, { sender: { id: "s" }, recipient: { id: "IG" }, message: { mid: "x", is_deleted: true } }] }] });
  assert.deepEqual(ig.map((e) => [e.id, e.what, e.kind, e.personName]), [["i1", "add", "comment", "@ben"], ["x", "add", "message", ""], ["x", "remove", "message", ""]]); assert.match(ig[1].words, /picture/); assert.deepEqual(readMeta({ object: "user", entry: [{}] }), []); assert.deepEqual(readMeta(null), []); });
const answerWith = async (request: typeof fetch, r: Partial<Reply> | null) => { const calls: [string, Record<string, unknown>][] = []; const out = await runReply("k", { request, tokenOf: async () => "PAGE", rpc: async (n, a) => { calls.push([n, a]); return { data: n === "social_inbox_claim" ? (r && { id: "k", kind: "comment", platform: "facebook", to: "c1", words: "Hi", account: work().account!, ...r }) : null, error: null }; } }); return { out, sent: calls.filter(([n]) => n === "social_inbox_sent").map(([, a]) => a), calls }; };
await test("reply: each kind goes to its own address, once", async () => { for (const [r, url, id] of [[{}, "POST https://graph.facebook.com/v24.0/c1/comments", "id"], [{ platform: "instagram" }, "/c1/replies", "id"], [{ kind: "message", to: "u" }, "/me/messages", "message_id"]] as [Partial<Reply>, string, string][]) { const p = pretend([[url, { body: { [id]: "n1" } }]]); const a = await answerWith(p.request, r); assert.equal(a.out.state, "sent"); assert.equal(a.sent[0].p_external, "n1"); assert.equal(p.hits.length, 1); assert.ok(!p.hits[0].url.includes("PAGE")); } });
await test("reply: taken already = nothing is sent; no answer = we could not tell, once; a clear no = failed", async () => { const none = pretend([]); assert.equal((await answerWith(none.request, null)).out.state, "already"); assert.equal(none.hits.length, 0);
  for (const a of ["lost", { status: 503 }, { body: {} }] as Answer[]) { const p = pretend([["/comments", a]]); const r = await answerWith(p.request, {}); assert.equal(r.out.state, "unknown"); assert.equal(p.hits.length, 1); }
  const no = pretend([["/comments", { status: 400, body: { error: { message: "Outside the window", code: 190 } } }]]); const r = await answerWith(no.request, {}); assert.equal(r.out.state, "failed"); assert.ok(r.calls.some(([n]) => n === "social_account_problem")); });
await test("hide, listen and names", async () => { const p = pretend([["/c1", { body: { success: true } }], ["/PG/subscribed_apps", { body: { success: true } }], ["/u?fields=first_name", { body: { first_name: "Ana", last_name: "Zz" } }]]); await hideComment("facebook", "c1", true, "T", p.request); await hideComment("instagram", "c1", false, "T", p.request); await listen("PG", "T", p.request);
  assert.match(p.hits[0].body, /is_hidden=true/); assert.match(p.hits[1].body, /^hide=false/); assert.match(p.hits[2].body, /feed%2Cmessages/); const named: unknown[] = []; const d = { request: p.request, tokenOf: async () => "T", rpc: async (_n: string, a: Record<string, unknown>) => { named.push(a.p_name); return { data: null, error: null }; } };
  await fillNames([{ thread: "t", platform: "facebook", person: "u", account: work().account }, { thread: "t2", platform: "facebook", person: "gone", account: work().account }], d); assert.deepEqual(named, ["Ana Zz"]); });
const facts: Facts = { course: "Zz Course", phone: "03 0000 0000", address: "1 Zz Street", today: "2027-01-04", now: "09:00", platforms: ["facebook"] };
const base = (k: Answers["kind"], p: Partial<Answers> = {}): Answers => ({ ...NONE, kind: k, courseId: "c", startDate: "2027-03-01", audience: "career", reason: "Learn by doing.", date: "2027-02-20", place: "Zz Hall", news: "We moved. Come and see.", permissionIds: ["p"], start: "2027-01-04", next: "enquire", ownerId: "o", agreed: true, ...p });
await test("campaign: posts fall on the right days, inside its time, never in the past", () => {
  assert.deepEqual(planDays(base("intake", { weeks: 2, perWeek: 3 }), facts), ["2027-01-04", "2027-01-06", "2027-01-08", "2027-01-11", "2027-01-13", "2027-01-15"]);
  assert.equal(planDays(base("intake", { weeks: 2, perWeek: 3 }), { ...facts, now: "17:30" })[0], "2027-01-06"); assert.equal(lastDay(base("intake", { startDate: "2027-01-10" })), "2027-01-09"); assert.ok(planDays(base("intake", { startDate: "2027-01-10" }), facts).every((d) => d < "2027-01-10"));
  const o = planDays(base("open_day", { start: "2027-02-10" }), facts); assert.equal(o[o.length - 1], "2027-02-19"); assert.equal(planDays(base("bring_back"), facts).length, 4); assert.deepEqual(planDays(base("news"), facts), ["2027-01-04"]);
  assert.equal(planDays(base("intake", { start: "2027-01-07", startDate: "2027-01-08", perWeek: 1 }), facts).length, 1); assert.equal(planDays(base("intake", { weeks: 8, perWeek: 3 }), facts).length, 24); });
await test("campaign: honest words. No [gap] except a student's own words, no price, no promise", () => { for (const k of KINDS) for (const next of Object.keys(NEXT) as (keyof typeof NEXT)[]) { const plan = makePlan(base(k.id, { next, weeks: 8, perWeek: 3 }), facts); assert.ok(plan.length > 0 && plan.length <= 60);
  for (const p of plan) { assert.equal(/\[/.test(p.body), k.id === "stories"); assert.doesNotMatch(p.bigWords, /\[/); assert.ok(p.bigWords && p.alt.includes(p.bigWords)); assert.equal(p.people, k.id === "stories" ? "yes" : "none"); assert.equal(p.enquire, next === "enquire"); assert.doesNotMatch(p.body, /\$|guarantee|visa|\bPR\b|undefined|NaN|\.\./i); } } });
await test("campaign: each question says what is missing", () => { for (const k of KINDS) for (const q of k.asks) assert.equal(missing(q, base(k.id), facts, 5), "", `${k.id} ${q}`);
  assert.ok(missing("course", base("intake", { startDate: "" }), facts, 0)); assert.ok(missing("start", base("intake", { start: "2027-03-01" }), facts, 0)); assert.ok(missing("start", base("news", { start: "2027-01-03" }), facts, 0)); assert.ok(missing("place", base("open_day", { date: "2027-01-04" }), facts, 0)); assert.ok(missing("people", base("bring_back"), facts, 0)); assert.ok(missing("people", base("bring_back", { agreed: false }), facts, 3)); assert.ok(missing("permission", base("stories", { permissionIds: [] }), facts, 0)); assert.ok(campaignName(base("intake"), facts).includes("Zz Course")); });
await test("library: a sheet becomes posts; empty, double and nameless rows are told", () => { const r = sheetPosts([[], ["Topic", "MESSAGE", "Use"], ["Courses", "Learn to fix brakes. It is fun.", "once"], ["", "", ""], ["Courses", "", "again"], ["", "learn to fix brakes. it is fun.", ""], ["", "Second", ""]]);
  assert.equal(r.posts.length, 2); assert.equal(r.posts[0].bigWords, "Learn to fix brakes"); assert.equal(r.posts[0].once, true); assert.equal(r.posts[1].once, false); assert.deepEqual(r.problems, ["Row 5 has no message.", "Row 6 is there twice."]);
  assert.match(sheetPosts([["Name"], ["x"]]).problems[0], /Message/); assert.match(sheetPosts([]).problems[0], /empty/); assert.equal(sheetPosts([["Message"], ...Array.from({ length: 250 }, (_, i) => [`m${i}`])]).posts.length, 200); });
await test("library: a picture asks for its words, a page uses its own", () => { assert.match(picturePost({ name: "a.jpg" } as File, "1").body, /^\[.*\]$/); const p = pagePost({ id: "c", title: "AUR30620 Certificate III", link: "https://x.au/courses/a", courseId: "c" }); assert.equal(p.bigWords, "Certificate III"); assert.equal(p.courseId, "c"); assert.ok(firstWords("a ".repeat(100)).length <= 90); });
const page = (f: (u: string) => [number, unknown]) => (async (u: string | URL | Request) => { const [s, b] = f(String(u)); return new Response(JSON.stringify(b), { status: s }); }) as typeof fetch;
await test("numbers: a Facebook post, a Reel and Instagram are read; a missing part stays empty", async () => {
  assert.deepEqual(await readNumbers("facebook", "1_2", "t", page((u) => (assert.match(u, /reactions.*shares/), [200, { reactions: { summary: { total_count: 7 } }, comments: { summary: { total_count: 2 } } }]))), { likes: 7, comments: 2, shares: 0, views: null });
  assert.deepEqual(await readNumbers("facebook", "9", "t", page((u) => (assert.doesNotMatch(u, /shares/), [200, { likes: { summary: { total_count: 3 } } }]))), { likes: 3, comments: null, shares: null, views: null });
  assert.deepEqual(await readNumbers("instagram", "9", "t", page((u) => u.includes("insights") ? [200, { data: [{ name: "views", values: [{ value: 50 }] }, { name: "shares", values: [{ value: 1 }] }] }] : [200, { like_count: 4, comments_count: 0 }])), { likes: 4, comments: 0, shares: 1, views: 50 });
  assert.deepEqual(await readNumbers("instagram", "9", "t", page((u) => u.includes("insights") ? [400, { error: { message: "no" } }] : [200, { like_count: 4, comments_count: 0 }])), { likes: 4, comments: 0, shares: null, views: null }); });
await test("numbers: one post without an answer does not stop the others", async () => { const saved: unknown[] = [], account = { id: "a" };
  const r = await runInsights({ request: page((u) => u.includes("bad") ? [500, {}] : [200, { like_count: 1, comments_count: 1 }]), tokenOf: async () => "t", rpc: async (n, a) => { if (n === "social_insights_save") saved.push(a.p_target); return { data: n === "social_insights_claim" ? [{ target: "1", platform: "instagram", id: "bad", account }, { target: "2", platform: "instagram", id: "ok", account }] : null, error: null }; } });
  assert.deepEqual(r, { asked: 2, saved: 1 }); assert.deepEqual(saved, ["2"]); });
await test("results: plain words, and a number we do not have is never shown as 0", () => {
  const b = { id: "1", title: "x", at: "", places: ["facebook"], leads: 1, clicks: 2, likes: null, comments: 0, shares: null, views: null };
  assert.equal(numbersOf(b), "1 lead · 2 link taps · 0 comments"); assert.deepEqual([null, 0, 45, 60, 300, 3000].map(inWords), ["None yet", "1 min", "45 min", "1 hour", "5 hours", "2 days"]);
  const r: Results = { from: "2026-12-01", to: "2026-12-24", posts: 0, leads: 0, called: 0, enrolled: 0, clicks: 0, platforms: [], best: [], times: [], replies: 0, replyMinutes: null, reviews: 0, stars: null };
  assert.ok(nothing(r)); assert.equal(busiest(r), ""); assert.equal(busiest({ ...r, times: [{ weekday: 1, hour: 9, n: 1 }, { weekday: 4, hour: 21, n: 5 }] }), "Busiest: Thu, 9 pm to 12 am."); });
const ctx = (words: Record<string, unknown> = {}, talk: Context["talk"] = {}): Context => ({ words, brand: { voice: "", tagline: "", avoid: [] }, course: null, talk, left: 9 });
const DRAFT = { big: "Check your oil", detail: "It takes a minute", next: "Ask us", body: "Check your oil before a long drive. Ask us how.", alt: "A hand with a dipstick", scenes: ["Stop the car", "Check the oil", "Ask us"] };
await test("AI never invents: a date, price, number, quote or offer it was not told becomes a [gap]", () => {
  const f = "Next start 1 March 2027. Costs $500. Bring 2 photos. Open on Saturdays from 9 am. He said I love it here";
  for (const [a, b] of [["Start on 1 March 2027 for $500.", "Start on 1 March 2027 for $500."], ["Start on 5 April 2027.", "Start on [date] 2027."], ["It costs $450 now.", "It costs [price] now."], ["Save 20% today.", "Save [number] today."], ["Join 300 students.", "Join [number] students."], ["It takes twelve weeks.", "It takes [number] weeks."],
    ["Bring two photos on Saturday at 9:00.", "Bring two photos on Saturday at 9:00."], ["Come on Friday.", "Come on [day]."], ["See you tomorrow.", "See you [day]."], ["Sam says \"This changed my life\".", "Sam says [their own words]."], ["He says \"I love it here\".", "He says \"I love it here\"."], ["The course is free.", "The course is [price]."], ["Feel free to ask.", "Feel free to ask."],
    ["We are the best college in Melbourne.", "We are the [can we prove this?]."], ["1. Stop the car\n2. Lift the bonnet", "1. Stop the car\n2. Lift the bonnet"], ["Drive a 4x4 or a V8.", "Drive a 4x4 or a V8."], ["Ask us.\nRTO 12345 | CRICOS 0999Z", "Ask us."], ["Keep [price] here.", "Keep [price] here."], ["We start in May.", "We start in [date]."], ["You may ask us.", "You may ask us."]]) assert.equal(gaps(a, f), b); });
await test("AI: refused words are tried once more, then it says no; people are never spoken to by where they come from", async () => {
  let n = 0; const bad = await runMaker({ action: "make" }, ctx(), async () => { n++; return DRAFT; }, async () => "It promised a job."); assert.equal(n, 2); assert.match((bad as { error: string }).error, /promised a job/);
  const ok = await runMaker({ action: "make" }, ctx(), async () => DRAFT, async () => null); assert.equal((ok as { draft: { big: string } }).draft.big, "Check your oil");
  assert.ok("error" in await runMaker({ action: "make" }, ctx(), async () => ({ ...DRAFT, body: "For Indian students in Melbourne." }), async () => null)); });
await test("AI: a visa question gets only the safe reply and the AI is not asked", async () => { let asked = false; const r = await runMaker({ action: "replies" }, ctx({}, { kind: "message", visa: true, said: "Them: visa?" }), async () => { asked = true; return null; }, async () => null); assert.deepEqual(r, { replies: [VISA] }); assert.equal(asked, false); });
await test("AI: of two replies only the good one is shown", async () => { const r = await runMaker({ action: "replies" }, ctx({}, { kind: "comment", said: "Them: hi" }), async () => ({ replies: ["Thank you for studying with us", "Thank you! Ask us anything."] }), async (w) => w.includes("studying") ? "It hinted." : null); assert.deepEqual(r, { replies: ["Thank you! Ask us anything."] }); });
await test("Ask me: every topic makes a full draft from its ready answers, and what we do not know stays a [gap]", () => {
  for (const t of TOPICS) { assert.equal(t.asks.length, 3); const a = t.id === "intake" ? ["Automotive Servicing", "1 March 2027", "Call us"] : t.asks.map((q) => q.ready[0]); assert.ok(t.id === "intake" || t.asks.every((q) => q.ready.length)); const d = firstDraft(t.id, a)!; assert.ok(d.big && d.body && d.next && d.scenes.length === 3); assert.equal(hasGap(d), ["open_day", "story", "trainer", "news"].includes(t.id)); }
  assert.ok(hasGap(firstDraft("tip", [`${"word ".repeat(12)}[a gap that is cut in the middle]`])!));
  assert.equal(firstDraft("tip", []), null); assert.match(firstDraft("intake", ["Cars", "1 March 2027"])!.body, /next start is 1 March 2027/); });
await test("Ask me: Undo and Redo; typing in one box is one step", () => { const d = (big: string) => ({ ...firstDraft("tip", ["x"])!, big }); let p = push(START, d("a")); p = push(p, d("b"), "big"); p = push(p, d("bc"), "big"); assert.equal(p.list.length, 2);
  p = step(p, -1); assert.equal(p.list[p.at].big, "a"); p = step(p, 1); assert.equal(p.list[p.at].big, "bc"); p = step(step(p, -1), -1); assert.equal(p.at, 0); p = push(p, d("z")); assert.equal(p.list.length, 2); assert.equal(step(p, 1), p); });
// ---- Google and the other platforms
const auto = (platform: string, o: Partial<Work> = {}): Work => work({ platform, account: { ...work().account!, externalId: platform === "google" ? "accounts/1/locations/2" : "101" }, ...o });
const only = async (platform: string, rules: [string, Answer | Answer[]][], o: Partial<Work> = {}, go = true) => { const p = pretend(rules), r = await drive(auto(platform, o), p.request, go); return { ...r, hits: p.hits, note: String(r.done[0]?.p_error ?? "") }; };
await test("Google: words, one picture and one button; the review place is found; YouTube still works when Business waits for approval", async () => {
  const r = await only("google", [["/accounts/1/locations/2/localPosts", { body: { name: "accounts/1/locations/2/localPosts/9", state: "PROCESSING", searchUrl: "https://g.test/9" } }]], { media: image, link: "https://s.test/go/1", firstComment: "Hi" }), b = JSON.parse(r.hits[0].body);
  assert.equal(r.result, "posted"); assert.equal(b.callToAction.url, "https://s.test/go/1"); assert.equal(b.media[0].mediaFormat, "PHOTO"); assert.match(r.note, /checking.*first comment was left out/);
  assert.equal((await only("google", [["localPosts", { body: { name: "x", state: "REJECTED" } }]])).result, "failed"); assert.equal((await only("google", [], { media: clip, kind: "short" })).result, "failed"); assert.equal((await only("google", [["localPosts", "lost"]])).result, "unknown");
  const yt: [string, Answer] = ["youtube/v3/channels", { body: { items: [{ id: "UC1", snippet: { title: "Zz" } }] } }], acc: [string, Answer] = ["mybusinessaccountmanagement", { body: { accounts: [{ name: "accounts/1" }] } }], loc: [string, Answer] = ["accounts/1/locations?", { body: { locations: [{ name: "locations/2", title: "Zz SLIT", metadata: { newReviewUri: "https://g.test/r" } }] } }];
  assert.deepEqual(await findAccounts("social_google", "K", pretend([yt, acc, loc]).request), [{ platform: "youtube", id: "UC1", name: "Zz" }, { platform: "google", id: "accounts/1/locations/2", name: "Zz SLIT", link: "https://g.test/r" }]);
  assert.equal((await findAccounts("social_google", "K", pretend([yt, ["mybusinessaccountmanagement", { status: 403, body: { error: { message: "x" } } }]]).request)).length, 1); await assert.rejects(findAccounts("social_google", "K", pretend([["googleapis", { status: 403 }]]).request)); });
await test("Google reviews: stars, no words, no name, our answer; all pages; one place that fails does not stop the others", async () => {
  const row = (i: number, o = {}) => ({ name: `accounts/1/locations/2/reviews/r${i}`, starRating: "TWO", comment: "Slow", updateTime: "2026-12-01T00:00:00Z", reviewer: { displayName: "Ana" }, ...o });
  const p = pretend([["pageToken=n2", { body: { reviews: [row(2, { starRating: "FIVE", comment: undefined, reviewer: { isAnonymous: true, displayName: "x" } })] } }], ["reviews?", { body: { averageRating: 3.5, totalReviewCount: 2, nextPageToken: "n2", reviews: [row(1, { reviewReply: { comment: "Sorry", updateTime: "2026-12-02T00:00:00Z", reviewReplyState: "PENDING" } }), row(3, { starRating: "STAR_RATING_UNSPECIFIED" })] } }]]);
  const got = await readReviews("accounts/1/locations/2", "K", p.request); assert.equal(got.complete, true); assert.equal(got.average, 3.5); assert.deepEqual(got.rows.map((r) => [r.stars, r.words, r.name, r.reply?.state]), [[2, "Slow", "Ana", "PENDING"], [5, "", "", undefined]]);
  const calls: string[] = []; const place = (id: string) => ({ ...work().account!, id, externalId: `accounts/1/locations/${id}` });
  const r = await runReviews({ request: pretend([["locations/7/", { status: 500 }], ["locations/8/", { body: {} }]]).request, tokenOf: async () => "K", rpc: async (n, a) => { calls.push(`${n} ${a.p_account ?? ""}`); return { data: n === "social_reviews_claim" ? [place("7"), place("8")] : 1, error: null }; } }); assert.equal(r.news, 1); assert.deepEqual(calls, ["social_reviews_claim ", "social_reviews_save 8"]); });
await test("Google: one answer, written over or taken away; only at a real review address", async () => { const id = "accounts/1/locations/2/reviews/r1", p = pretend([["PUT https://mybusiness.googleapis.com/v4/" + id + "/reply", { body: {} }], ["DELETE https://mybusiness.googleapis.com/v4/" + id + "/reply", { body: {} }]]);
  assert.equal(await answerReview(id, "Thank you", "K", p.request), `${id}/reply`); await unanswerReview(id, "K", p.request); assert.equal(p.hits.length, 2); await assert.rejects(answerReview("../x", "a", "K", p.request)); });
await test("Threads: box, ready, publish, then the first comment", async () => { const box: [string, Answer] = ["?fields=status", { body: { status: "FINISHED" } }], r = await only("threads", [["/threads_publish", [{ body: { id: "m1" } }, { body: { id: "m2" } }]], ["POST https://graph.threads.net/v1.0/101/threads", { body: { id: "box" } }], box, ["fields=permalink", { body: { permalink: "https://t.test/1" } }]], { media: image, firstComment: "Hi" });
  assert.equal(r.result, "posted"); assert.equal(r.done[0].p_url, "https://t.test/1"); assert.equal(r.hits.filter((h) => h.url.endsWith("threads_publish")).length, 2); assert.match(r.hits.at(-3)!.body, /reply_to_id=m1/); assert.ok(r.hits.every((h) => !h.url.includes("PAGE")));
  assert.equal((await only("threads", [["/101/threads", { body: { id: "box" } }], box], {}, false)).result, "stopped"); });
await test("LinkedIn: the picture goes up first, signs are made safe, the post is sent once", async () => {
  assert.equal(littleText("Hi (all) #cars_now a_b @x"), "Hi \\(all\\) {hashtag|\\#|cars}\\_now a\\_b \\@x");
  const r = await only("linkedin", [["images?action", { body: { value: { uploadUrl: "https://up.test/1", image: "urn:li:image:1" } } }], ["PUT https://up.test/1", {}], ["GET https://api.linkedin.com/rest/images/", { body: { status: "AVAILABLE" } }], ["/comments", { status: 403 }], ["rest/posts", { status: 201, headers: { "x-restli-id": "urn:li:share:7" } }]], { media: image, firstComment: "Hi" });
  assert.equal(r.result, "posted"); assert.match(r.note, /first comment did not go/); assert.equal(r.hits.filter((h) => h.url.endsWith("/posts")).length, 1); assert.equal(r.hits[0].headers["linkedin-version"], "202611");
  const v = await only("linkedin", [["videos?action=init", { body: { value: { video: "urn:li:video:1", uploadToken: "", uploadInstructions: [{ uploadUrl: "https://up.test/a", firstByte: 0, lastByte: 9 }, { uploadUrl: "https://up.test/b", firstByte: 10, lastByte: 19 }] } } }], ["up.test", { headers: { etag: '"e"' } }], ["videos?action=fin", {}], ["rest/videos/", { body: { status: "PROCESSING" } }]], { media: clip }); assert.equal(v.result, "later"); assert.match(v.hits[3].body, /"uploadedPartIds":\["e","e"\]/);
  assert.deepEqual(await linkedinAccounts("K", pretend([["organizationAcls", { body: { elements: [{ organization: "urn:li:organization:5" }] } }], ["organizations/5", { body: { localizedName: "Zz" } }]]).request), [{ platform: "linkedin", id: "5", name: "Zz" }]); });
await test("TikTok: a draft in the app; big files in pieces; nothing is started again without an answer", async () => { const MB = 1048576; assert.deepEqual([pieces(20), pieces(64 * MB), pieces(105 * MB)], [{ chunk: 20, count: 1 }, { chunk: 64 * MB, count: 1 }, { chunk: 10 * MB, count: 10 }]);
  const init: [string, Answer] = ["video/init", { body: { data: { publish_id: "p1", upload_url: "https://up.test/t" }, error: { code: "ok" } } }], r = await only("tiktok", [init, ["up.test/t", { status: 201 }], ["status/fetch", { body: { data: { status: "SEND_TO_USER_INBOX" }, error: { code: "ok" } } }]], { media: clip }); assert.equal(r.result, "posted"); assert.match(r.note, /Open TikTok/); assert.equal(r.hits[1].headers["content-range"], "bytes 0-19/20");
  assert.equal((await only("tiktok", [init, ["up.test/t", "lost"]], { media: clip })).result, "unknown"); assert.equal((await only("tiktok", [["video/init", { status: 403, body: { error: { code: "spam_risk_too_many_pending_share", message: "Too many" } } }]], { media: clip })).result, "failed"); assert.equal((await only("tiktok", [], { media: image })).result, "failed"); });
await test("YouTube: the file goes up once; a private video is said", async () => { const r = await only("youtube", [["uploadType=resumable", { headers: { location: "https://up.test/y" } }], ["PUT https://up.test/y", { status: 201, body: { id: "v1", status: { privacyStatus: "private" } } }]], { media: clip, kind: "short", title: "Oil <b>" }); assert.equal(r.done[0].p_url, "https://www.youtube.com/shorts/v1"); assert.match(r.note, /keeps it private/); assert.equal(JSON.parse(r.hits[0].body).snippet.title, "Oil b"); });
await test("X: off until the owner says yes to the cost, also when its keys are there", async () => { assert.ok(!platformsFor(() => undefined).x); assert.ok(!platformsFor((k) => (k === "EF_SOCIAL_X_CLIENT_ID" ? "a" : undefined)).x); assert.ok(platforms.x);
  const r = await only("x", [["media/metadata", { status: 500 }], ["2/media/upload", { body: { data: { id: "55" } } }], ["2/tweets", { status: 201, body: { data: { id: "77" } } }]], { media: image }); assert.equal(r.result, "posted"); assert.deepEqual(JSON.parse(r.hits.at(-1)!.body).media.media_ids, ["55"]);
  const v = await only("x", [["upload/initialize", { body: { data: { id: "56" } } }], ["/append", {}], ["/finalize", { body: { data: { processing_info: { state: "pending" } } } }]], { media: clip }); assert.equal(v.result, "later"); });
await test("every platform: a sign-in that ended marks the account, and 'stop' sends nothing", async () => { for (const [p, k] of [["google", "localPosts"], ["threads", "/threads"], ["linkedin", "/posts"], ["x", "/tweets"]] as const) { const r = await only(p, [[k, { status: 401 }]]); assert.equal(r.result, "failed", p); assert.ok(r.calls.some(([n]) => n === "social_account_problem"), p); }
  for (const p of ["google", "linkedin", "x"]) assert.equal((await only(p, [], {}, false)).result, "stopped", p); });
await test("the video: three seconds for each line, and the last picture stays", () => { assert.equal(filmSeconds({ look: "orange", scenes: [{ text: "a" }, { text: "b" }, { text: "c" }] }), 9); assert.deepEqual(sceneAt(3, 0), { index: 0, at: 0 }); assert.equal(sceneAt(3, 2.99).index, 0); assert.deepEqual(sceneAt(3, 3), { index: 1, at: 0 }); assert.equal(sceneAt(3, 9).index, 2); assert.equal(sceneAt(0, 1).index, 0);
  const parts = Array.from({ length: 9 * FILM.fps }, (_, i) => sceneAt(3, i / FILM.fps).index); assert.deepEqual([0, 1, 2].map((p) => parts.filter((x) => x === p).length), [90, 90, 90]); });
await test("a [gap] in a video line stops the video, not the poster", () => { const d = firstDraft("tip", ["Check your oil", "Read the book", "Call us"])!; assert.equal(filmGap(d), false); const g = { ...d, scenes: ["Check your oil", "On [date]", "Call us"] }; assert.equal(filmGap(g), true); assert.equal(hasGap(g), false); });

await test("AI backgrounds use only fixed scenes and validate image responses", async () => {
  assert.equal(isScene("workshop"), true);
  assert.equal(isScene("constructor"), false);
  assert.equal(isScene("student name"), false);
  const jpg = "/9j/AA==";
  const mock = (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.prompt, /unoccupied vocational automotive workshop/);
    assert.equal(body.n, 1);
    assert.equal(body.model, "mock");
    return new Response(JSON.stringify({ data: [{ b64_json: jpg }] }));
  }) as typeof fetch;
  assert.equal(await generateVisual("workshop", "fake", "mock", mock), jpg);
  await assert.rejects(generateVisual("workshop", "fake", "mock", (async () => new Response(JSON.stringify({ data: [{ b64_json: "YWJj" }] }))) as typeof fetch));
});
const slides = [{ path: "main/media/one.jpg", alt: "One" }, { path: "main/media/two.jpg", alt: "Two" }];
await test("Facebook carousel uploads unpublished children, then sends one feed post in order", async () => {
  const p = pretend([["/photos", [{ body: { id: "one" } }, { body: { id: "two" } }]], ["/feed", { body: { id: "post" } }], ["?fields=", { body: {} }]]);
  const r = await drive(work({ kind: "carousel", media: image, slides }), p.request);
  assert.equal(r.result, "posted");
  assert.equal(new URLSearchParams(p.hits[0].body).get("published"), "false");
  const form = new URLSearchParams(p.hits[2].body);
  assert.equal(form.get("attached_media[0]"), '{"media_fbid":"one"}');
  assert.equal(form.get("attached_media[1]"), '{"media_fbid":"two"}');
});
await test("Instagram carousel creates ordered children and one parent before publishing", async () => {
  const p = pretend([["POST https://graph.facebook.com/v24.0/101/media", [{ body: { id: "one" } }, { body: { id: "two" } }, { body: { id: "parent" } }, { body: { id: "post" } }]], ["status_code", { body: { status_code: "FINISHED" } }], ["permalink", { body: {} }]]);
  const r = await drive(work({ kind: "carousel", platform: "instagram", media: image, slides }), p.request);
  assert.equal(r.result, "posted");
  assert.equal(new URLSearchParams(p.hits[0].body).get("is_carousel_item"), "true");
  assert.equal(new URLSearchParams(p.hits[2].body).get("children"), "one,two");
  assert.equal(new URLSearchParams(p.hits[4].body).get("creation_id"), "parent");
});
await test("Carousel cannot publish when stopped and unsupported platforms never receive a cover-only post", async () => {
  const p = pretend([["/photos", { body: { id: "one" } }]]);
  assert.equal((await drive(work({ kind: "carousel", media: image, slides }), p.request, false)).result, "stopped");
  assert.equal(p.hits.length, 2);
  const none = pretend([]);
  assert.equal((await drive(work({ kind: "carousel", media: image, slides, platform: "linkedin" }), none.request)).result, "failed");
  assert.equal(none.hits.length, 0);
});
await test("Motion sends fixed fictional prompts and rejects invalid outputs", async () => {
  const bytes = btoa("\0\0\0\x18ftypmp42");
  const mock = (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.input, /no audio, speech or music/);
    assert.equal(body.response_format.duration, "3s");
    return new Response(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: bytes }] }] }));
  }) as typeof fetch;
  assert.equal(await generateMotion("workshop", "fake", "mock", mock), bytes);
  await assert.rejects(generateMotion("workshop", "fake", "mock", (async () => new Response(JSON.stringify({ output_video: { data: btoa("not video") } }))) as typeof fetch));
});

await test("Blog structured draft rejects external links and incomplete captions", async () => {
  const { validateBlog, writeBlog } = await import("../supabase/functions/_shared/social/blog");
  const c = { words: {topic:"Study"}, brand: {}, article:"", links:[{title:"About",path:"/about"}], courses:[] };
  const raw = {title:"Study", seoTitle:"Study",seoDescription:"Learn more",slug:"Study Guide",keywords:["study"],intro:"Introduction",sections:[{heading:"A topic",paragraphs:["A useful paragraph"]}],links:["/about","https://evil.invalid","/admin"],topics:["Next"],captions:["a","b","c","d","e"]};
  const checked=validateBlog(raw,c);
  assert.equal(checked.slug,"study-guide"); assert.deepEqual(checked.links,["/about"]);
  assert.throws(()=>validateBlog({...raw,captions:["a"]},c));
  await assert.rejects(()=>writeBlog(c,async()=>raw,async()=>"prohibited claim"));
  assert.equal((await writeBlog(c,async()=>raw,async()=>null)).title,"Study");
});

console.log(`Social: ${n} checks passed.`);
