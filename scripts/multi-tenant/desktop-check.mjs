// MULTI-TENANT phase 6: the desktop app's server side on the BRANCH with the demo organisations, in the exact requests of version 1.0.6 (made-up people only).
//   node scripts/multi-tenant/desktop-check.mjs      logins from <home>/skyline-multi-tenant-logins.txt, the public key from .env
import { createHash, randomBytes, randomUUID } from "node:crypto"; import fs from "node:fs"; import os from "node:os";
const REF = "aomupykvwxstqpzsumgl", URL_ = `https://${REF}.supabase.co`;
const env = fs.readFileSync(".env", "utf8"), key = /^VITE_[A-Z_]*(?:ANON|PUBLISHABLE)[A-Z_]*=\s*"?([^"\r\n]+)/m.exec(env)?.[1];
if (!env.includes(REF) || !key) { console.error("REFUSED: .env does not name the BRANCH"); process.exit(9); }
const logins = fs.readFileSync(`${os.homedir()}/skyline-multi-tenant-logins.txt`, "utf8");
let bad = 0; const check = (name, ok, more = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + JSON.stringify(more).slice(0, 300)}`); if (!ok) bad++; };
async function signIn(who, host) {
  const email = `zz.demo.${who}@blackhole.postmarkapp.com`, password = new RegExp("^" + email.replaceAll(".", "\\.") + "\\s+(\\S+)", "m").exec(logins)[1];
  const r = await (await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) })).json();
  if (!r.access_token) throw new Error(`${who} could not sign in`);
  const head = { apikey: key, Authorization: `Bearer ${r.access_token}`, "Content-Type": "application/json", "x-tenant-domain": host };
  return { rpc: async (name, args = {}) => { const a = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: "POST", headers: head, body: JSON.stringify(args) }); return { status: a.status, data: await a.json().catch(() => null) }; },
    files: async (body) => { const a = await fetch(`${URL_}/functions/v1/attendance-files`, { method: "POST", headers: head, body: JSON.stringify(body) }); return { status: a.status, data: await a.json().catch(() => null) }; } };
}
const newSecret = () => randomBytes(32).toString("base64url"), hash = (t) => createHash("sha256").update(t).digest("hex"), AGENT = `${URL_}/functions/v1/attendance-agent`;
// what 1.0.6 sends: no organisation, no new field
const agent = async (token, body) => { const r = await fetch(AGENT, { method: "POST", headers: { "x-device-token": token, "Content-Type": "application/json", "x-region": "ap-southeast-2" }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
const sync = (token, recording = false) => agent(token, { action: "sync", recording, version: "1.0.6", readyAge: 600, autostart: "on" });
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKAA/9k=", "base64");

const h = await signIn("harbour.trainer", "harbour.localhost"), o = await signIn("outback.trainer", "outback.localhost"), oa = await signIn("outback.admin", "outback.localhost"), ha = await signIn("harbour.admin", "harbour.localhost");
const token = newSecret(); let r;
r = await sync(token); check("a computer nobody linked is not linked", r.status === 401 && r.data.error === "not_linked", r);
r = await h.rpc("hr_att_device_link", { p_hash: hash(token), p_name: "ZZ TEST COMPUTER", p_os: "Windows", p_version: "1.0.6" }); check("the employee's computer is linked", r.data?.linked === true, r);
r = await sync(token); const asked = ["on", "state", "breaks", "agent", "shots", "shotSeconds", "idleSeconds", "sinceAge"];
check("1.0.6: the answer has every field it knows", r.status === 200 && asked.every((k) => k in r.data), r);
check("the name is the employee's organisation", /^Harbour/.test(r.data.organisation?.name ?? ""), r);
if (r.data.state !== "out") { if (r.data.state === "break") await agent(token, { action: "punch", id: randomUUID(), kind: "break_end", breakKey: null, lat: null, lng: null, accuracy: null, age: 0 }); await agent(token, { action: "punch", id: randomUUID(), kind: "out", breakKey: null, lat: null, lng: null, accuracy: null, age: 0 }); }
r = await o.rpc("hr_att_device_link", { p_hash: hash(token), p_name: "ZZ TEST COMPUTER", p_os: "Windows", p_version: "1.0.6" }); check("the same computer is refused at another organisation", r.data?.linked !== true, r);
r = await sync(token); check("and stays the first employee's", r.status === 200 && /^Harbour/.test(r.data.organisation?.name ?? ""), r);
const punch = (kind) => agent(token, { action: "punch", id: randomUUID(), kind, breakKey: null, lat: -32.9267, lng: 151.7789, accuracy: 15, age: 0 });
r = await punch("in"); const took = r; let state = (await sync(token, true)).data.state;
check("a punch from the tray is answered in words 1.0.6 knows", took.status === 200 && (state === "in" || typeof took.data.message === "string"), took);
check("punched in from the tray at the office", state === "in", took);
if (state === "in") {
  await new Promise((x) => setTimeout(x, 4000));
  r = await agent(token, { action: "activity", items: [{ id: randomUUID(), kind: "active", startAge: 3, endAge: 0 }] }); check("activity is kept", r.data.saved === 1, r);
  r = await (async () => { const a = await fetch(`${AGENT}?group=${randomUUID()}&screen=1&width=1&height=1&age=0`, { method: "POST", headers: { "x-device-token": token, "content-type": "image/jpeg" }, body: jpeg }); return { status: a.status, data: await a.json() }; })();
  check("a picture is taken", r.data.ok === true || r.data.skip === "too_soon", r);
  r = await agent(token, { action: "leave" }); check("the computer cannot leave while punched in", r.data.refused === "punched_in", r);
  await punch("out"); check("a punch out from the tray is taken", (await sync(token)).data.state === "out");
}
const mine = JSON.stringify((await ha.rpc("hr_att_board", { p_date: null })).data), theirs = JSON.stringify((await oa.rpc("hr_att_board", { p_date: null })).data);
const people = (t) => new Set([...t.matchAll(/"profileId":\s*"([0-9a-f-]{36})"/g)].map((m) => m[1]));
check("each organisation's board shows only its own people", people(mine).size > 0 && ![...people(mine)].some((p) => theirs.includes(p)), [mine.slice(0, 200), theirs.slice(0, 200)]);
r = await agent(token, { action: "update" }); check("asking for an update is answered", r.status === 200 && "update" in r.data, r);
r = await agent(token, { action: "leave" }); check("punched out, the computer can leave", r.data.ok === true, r);
r = await sync(token); check("the old secret is of no use after that", r.status === 401 && r.data.error === "cancelled", r);
const next = newSecret(); r = await o.rpc("hr_att_device_link", { p_hash: hash(next), p_name: "ZZ TEST COMPUTER", p_os: "Windows", p_version: "1.1.0" }); check("with a new secret it is linked at the other organisation", r.data?.linked === true, r);
r = await sync(next); check("and belongs there", /^Outback/.test(r.data.organisation?.name ?? ""), r); await agent(next, { action: "leave" });
console.log(bad ? `${bad} FAILED` : "all passed"); process.exit(bad ? 1 : 0);
