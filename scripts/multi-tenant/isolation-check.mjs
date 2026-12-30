// Isolation check, reused every phase: node scripts/multi-tenant/isolation-check.mjs  (runs isolation.sql on the BRANCH and rolls it back)
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REF = "aomupykvwxstqpzsumgl", SYSTEM_ID = "7721814161810208152";
const run = (args) => { try { return execFileSync("npx", ["supabase", "db", "query", `--remote=${REF}`, "--output-format", "json", ...args], { encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `${e.stdout ?? ""}${e.stderr ?? ""}`; } };
if (!run(["--read-only", '"select system_identifier::text s from pg_control_system()"']).includes(SYSTEM_ID)) { console.error("REFUSED: the target is not proven to be the BRANCH"); process.exit(9); }
const out = run(["--yes", "--file", `"${fileURLToPath(new URL("./isolation.sql", import.meta.url))}"`]);
const at = out.indexOf("ISOLATION ");
if (at < 0) { console.error("FAIL: the check did not finish\n" + out.slice(0, 1500)); process.exit(1); }
let text = out.slice(at + 10); for (let i = 0; i < 3 && text.includes('\\"'); i++) text = text.replace(/\\(["\\])/g, "$1");
const fails = Number(/"fail": (\d+)/.exec(text)?.[1] ?? 99), passes = Number(/"pass": (\d+)/.exec(text)?.[1] ?? 0);
console.log(`Isolation check: ${passes} pass, ${fails} fail`); if (fails) { console.log(text.slice(0, 3000)); process.exit(1); }
