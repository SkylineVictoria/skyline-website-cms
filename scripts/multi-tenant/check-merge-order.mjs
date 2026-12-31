// Required right before any merge between this branch and main (docs/multi-tenant/CUTOVER_AND_ROLLBACK.md):
//   node scripts/multi-tenant/check-merge-order.mjs            fetches live/main first, then compares
//   node scripts/multi-tenant/check-merge-order.mjs <ref>      compares with another ref, without fetching
// Fails when two different migrations share a number, when a migration main already has was changed or is missing here,
// or when a migration that only this branch has is not later than main's latest (hosted would skip or misorder it).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const DIR = "supabase/migrations", given = process.argv[2], ref = given ?? "live/main";
const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
if (!given) git(["fetch", "--quiet", "live", "main"]);
const number = (f) => f.split("_")[0], content = (t) => createHash("sha256").update(t.replace(/\r\n/g, "\n").trim()).digest("hex");
const theirs = git(["ls-tree", "--name-only", ref, `${DIR}/`]).split("\n").map((f) => f.slice(DIR.length + 1)).filter((f) => f.endsWith(".sql")).sort();
const ours = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort() : [];
if (!theirs.length || !ours.length) { console.error("FAIL: no migrations were read; run this from the repository's root"); process.exit(1); }
const problems = [], mine = new Set(ours), main = new Set(theirs);
const byNumber = new Map();
for (const f of new Set([...theirs, ...ours])) byNumber.set(number(f), [...(byNumber.get(number(f)) ?? []), f]);
for (const [n, files] of byNumber) if (files.length > 1) problems.push(`Number ${n} is used by ${files.length} different migrations: ${files.join(", ")}`);
const missing = theirs.filter((f) => !mine.has(f));
for (const f of missing) problems.push(`Main has ${f} and this branch does not: merge main into the branch first`);
const changed = new Set(git(["diff", "--name-only", ref, "--", DIR]).split("\n").filter(Boolean).map((f) => f.slice(DIR.length + 1)));
for (const f of theirs) if (mine.has(f) && changed.has(f) && content(readFileSync(`${DIR}/${f}`, "utf8")) !== content(git(["show", `${ref}:${DIR}/${f}`]))) problems.push(`${f} is not the same as on main`);
const latest = number(theirs.at(-1)), only = ours.filter((f) => !main.has(f));
for (const f of only) if (number(f) <= latest) problems.push(`${f} is not later than main's latest (${latest})`);
console.log(`Compared with ${ref} ${git(["rev-parse", "--short", ref]).trim()}: main has ${theirs.length} migrations, latest ${theirs.at(-1)}; this branch adds ${only.length}${only.length ? `, first ${only[0]}` : ""}.`);
if (problems.length) { console.error(`FAIL: ${problems.length} problem(s)\n- ${problems.slice(0, 40).join("\n- ")}`); process.exit(1); }
console.log("Migration order: OK");
