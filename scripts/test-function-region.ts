/**
 * AU-REGION (owner 2026-12-22, PRISMS-SECURITY): every Edge Function call runs in Sydney (ap-southeast-2). Fails when a call is not
 * pinned: a browser address to /functions/v1/ not built with functionUrl() / pinFunctionRegion(), a second Supabase client in src,
 * a function calling another function without the shared helper, or a migration that calls a function from the database without
 * public.cron_http_post / public.function_region_pin.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pinFunctionRegion } from "../src/lib/functionRegion";
import { pinFunctionRegion as pinEdge } from "../supabase/functions/_shared/function-region";

let failures = 0;
const check = (ok: boolean, label: string) => { if (ok) console.log(`ok - ${label}`); else { failures += 1; console.error(`not ok - ${label}`); } };
const walk = (dir: string, ext: RegExp): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (name === "node_modules" || name.startsWith(".")) return [];
  return statSync(path).isDirectory() ? walk(path, ext) : ext.test(name) ? [path] : [];
});
const rel = (p: string) => relative(process.cwd(), p).replace(/\\/g, "/");
const isComment = (line: string) => /^\s*(\/\/|\*|\/\*|--)/.test(line);
const PINNED = /functionUrl\(|pinFunctionRegion\(|forceFunctionRegion=ap-southeast-2/;

// The pinning itself.
for (const [name, pin] of [["browser", pinFunctionRegion], ["edge", pinEdge]] as const) {
  check(pin("https://x.supabase.co/functions/v1/usi-service") === "https://x.supabase.co/functions/v1/usi-service?forceFunctionRegion=ap-southeast-2", `${name}: a function address is pinned to Sydney`);
  check(pin("https://x.supabase.co/functions/v1/integrations-webhook?connection=1") === "https://x.supabase.co/functions/v1/integrations-webhook?connection=1&forceFunctionRegion=ap-southeast-2", `${name}: an address with a query keeps it`);
  check(pin("https://x.supabase.co/functions/v1/usi-service?forceFunctionRegion=ap-southeast-2") === "https://x.supabase.co/functions/v1/usi-service?forceFunctionRegion=ap-southeast-2", `${name}: pinned once only`);
  check(pin("https://x.supabase.co/rest/v1/rpc/x") === "https://x.supabase.co/rest/v1/rpc/x", `${name}: data and sign-in addresses are not changed`);
}

// Browser: one shared client, and it pins every functions.invoke call.
const srcFiles = walk("src", /\.(ts|tsx)$/);
const clients = srcFiles.filter((f) => /\bcreateClient\(/.test(readFileSync(f, "utf8")));
check(clients.length === 1 && rel(clients[0]) === "src/pages/admin/lib/supabase.ts", `src has one Supabase client (found: ${clients.map(rel).join(", ") || "none"})`);
check(/pinFunctionRegion\(/.test(readFileSync("src/pages/admin/lib/supabase.ts", "utf8")), "the shared client pins every Edge Function call");
const looseSrc = srcFiles.filter((f) => rel(f) !== "src/lib/functionRegion.ts").flatMap((f) => readFileSync(f, "utf8").split("\n")
  .map((line, i) => ({ f, i, line })).filter(({ line }) => line.includes("functions/v1/") && !isComment(line) && !PINNED.test(line)));
check(looseSrc.length === 0, `src builds every direct function address with functionUrl() ${looseSrc.map(({ f, i }) => `${rel(f)}:${i + 1}`).join(" ")}`);

// Edge Functions: a call to another function (or a webhook address) goes through _shared/function-region.ts.
const edgeFiles = walk("supabase/functions", /\.ts$/).filter((f) => !/_test\.ts$|\/tests?\//.test(rel(f)) && rel(f) !== "supabase/functions/_shared/function-region.ts");
const looseEdge = edgeFiles.flatMap((f) => readFileSync(f, "utf8").split("\n").map((line, i) => ({ f, i, line }))
  .filter(({ line }) => (line.includes("functions/v1/") || /\.functions\.invoke\(/.test(line)) && !isComment(line) && !PINNED.test(line)));
check(looseEdge.length === 0, `Edge Functions pin every function address ${looseEdge.map(({ f, i }) => `${rel(f)}:${i + 1}`).join(" ")}`);

// Database: from AU-REGION on, a migration that calls a function does it through cron_http_post or function_region_pin.
const FIRST = "20261222180000";
const migrations = readdirSync("supabase/migrations").filter((n) => n.endsWith(".sql")).sort();
const looseSql: string[] = [];
for (const name of migrations.filter((n) => n.slice(0, 14) >= FIRST)) {
  const text = readFileSync(join("supabase/migrations", name), "utf8").split("\n").filter((line) => !isComment(line)).join("\n");
  for (const chunk of text.split(/(?=create or replace function|create function|\bdo \$)/i)) {
    if (!/functions\/v1|net\.http_post\(/i.test(chunk)) continue;
    if (/public\.cron_http_post\s*\(/i.test(chunk) && /create or replace function public\.cron_http_post/i.test(chunk) && !/function_region_pin/.test(chunk)) looseSql.push(`${name}: cron_http_post without function_region_pin`);
    else if (!/cron_http_post|function_region_pin/i.test(chunk)) looseSql.push(`${name}: ${chunk.slice(0, 60).replace(/\s+/g, " ")}`);
  }
}
check(looseSql.length === 0, `migrations call functions only through cron_http_post / function_region_pin ${looseSql.join(" | ")}`);
const lastCronHttp = migrations.filter((n) => /create or replace function public\.cron_http_post/i.test(readFileSync(join("supabase/migrations", n), "utf8"))).pop() ?? "";
check(lastCronHttp >= FIRST && /function_region_pin\(url\)/.test(readFileSync(join("supabase/migrations", lastCronHttp), "utf8")), `the latest cron_http_post pins the region (${lastCronHttp})`);

if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("function region: all checks passed");
