#!/usr/bin/env node
// MIGRATION-SYNC (owner, 2026-11-27): hosted's applied migration versions must equal the files in supabase/migrations.
// Every migration applied to hosted is committed to the repo in the same push, and nothing in the repo is left unapplied.
// Fails (exit 1) on any difference and lists it. Read-only: it only lists hosted's history.
//
//   SUPABASE_ACCESS_TOKEN=... node scripts/check-migration-sync.mjs        (CI: GitHub secret SUPABASE_ACCESS_TOKEN)
//   node scripts/check-migration-sync.mjs --hosted-file versions.json      (a saved list: [{version,name}] or {rows:[...]})
//
//   node scripts/check-migration-sync.mjs --hosted-cli                     (hosted's list read through the linked Supabase CLI, read-only)
//
// MIGRATION-COLLISION (owner, 2026-12-04: "two sessions picked the same migration version today; fail if a migration version already
// exists on live or in another branch"). Run right before naming, applying or pushing a migration:
//   node scripts/check-migration-sync.mjs --new [--hosted-cli | --hosted-file versions.json]
// checks only the repo's migrations hosted has not recorded yet (the ones about to be released): each version must sort after
// hosted's highest version and must not be used by a different file in any other git branch (local branches and every fetched
// remote branch, e.g. live/main) or in another session's worktree on this machine, committed or not. Run `git fetch --all` first.
//
// Only the approved project is read (xcpydisstlvtvcsqnjob); never the Submissions project.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROJECT_REF = "xcpydisstlvtvcsqnjob";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "supabase", "migrations");

function repoVersions() {
  const out = new Map();
  const problems = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const m = /^(\d{14}|\d{4})_(.+)\.sql$/.exec(file);
    if (!m) { problems.push(`not named <version>_<name>.sql (version: 14 digits, or the 4-digit 0001-0013 of the first release): ${file}`); continue; }
    if (out.has(m[1])) problems.push(`two files share version ${m[1]}: ${out.get(m[1])} and ${file}`);
    else out.set(m[1], file);
  }
  return { out, problems };
}

async function hostedVersions() {
  const i = process.argv.indexOf("--hosted-file");
  if (i > 0) {
    const j = JSON.parse(fs.readFileSync(process.argv[i + 1], "utf8"));
    return Array.isArray(j) ? j : j.rows;
  }
  if (process.argv.includes("--hosted-cli")) {
    const file = path.join(os.tmpdir(), `migration-sync-${process.pid}.sql`);
    fs.writeFileSync(file, "select version, name from supabase_migrations.schema_migrations order by version");
    const isWin = process.platform === "win32";
    const run = spawnSync(isWin ? "npx.cmd" : "npx", ["supabase", "db", "query", `--remote=${PROJECT_REF}`, "--read-only", "--output-format", "json", "--file", `"${file}"`],
      // rule-policy: technical migration-collision Output buffer and error excerpt sizes of a check script; no configurable value.
      { cwd: root, encoding: "utf8", shell: isWin, maxBuffer: 64 * 1024 * 1024 });
    fs.rmSync(file, { force: true });
    const text = run.stdout ?? "";
    const start = text.indexOf("{");
    // rule-policy: technical migration-collision Output buffer and error excerpt sizes of a check script; no configurable value.
    if (run.status !== 0 || start < 0) throw new Error(`the Supabase CLI could not read hosted's history: ${(run.stderr || text).trim().slice(0, 400)}`);
    return JSON.parse(text.slice(start)).rows;
  }
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN is not set (GitHub › Settings › Secrets › Actions).");
  const base = `https://api.supabase.com/v1/projects/${PROJECT_REF}`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const list = await fetch(`${base}/database/migrations`, { headers });
  if (list.ok) return await list.json();
  // Fallback: the same list through a read-only query.
  const q = await fetch(`${base}/database/query`, {
    method: "POST", headers,
    body: JSON.stringify({ query: "select version, name from supabase_migrations.schema_migrations order by version", read_only: true }),
  });
  // rule-policy: technical migration-sync-read Reports the HTTP status when hosted's migration history cannot be read.
  if (!q.ok) throw new Error(`could not read hosted's migration history: ${list.status} / ${q.status} ${await q.text()}`);
  return await q.json();
}

const { out: repo, problems } = repoVersions();
let hosted;
try { hosted = await hostedVersions(); } catch (e) { console.error(`Migration sync: ${e.message}`); process.exit(2); }
const hostedMap = new Map(hosted.map((r) => [String(r.version), r.name ?? ""]));

if (process.argv.includes("--new")) {
  const highest = [...hostedMap.keys()].sort().at(-1) ?? "";
  const pending = [...repo].filter(([v]) => !hostedMap.has(v));
  // Every other branch's migration files: version -> [ "<branch>: <file>" ] (same version, other name = a collision).
  // rule-policy: technical migration-collision Output buffer size of a check script; no configurable value.
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const current = git("rev-parse", "--abbrev-ref", "HEAD").trim();
  const refs = git("for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes").split("\n").map((r) => r.trim())
    .filter((r) => r && r !== current && !r.endsWith("/HEAD"));
  const elsewhere = new Map();
  for (const ref of refs) {
    let names = "";
    try { names = git("ls-tree", "--name-only", `${ref}:supabase/migrations`); } catch { continue; } // a branch without the folder
    for (const line of names.split("\n")) {
      const m = /^(\d{14})_(.+)\.sql$/.exec(line.trim());
      if (m) elsewhere.set(m[1], [...(elsewhere.get(m[1]) ?? []), `${ref}: ${line.trim()}`]);
    }
  }
  // Other sessions' worktrees as they are on disk: a migration a session has written but not committed yet counts too.
  const here = path.resolve(root).toLowerCase();
  let trees = 0;
  for (const line of git("worktree", "list", "--porcelain").split("\n")) {
    if (!line.startsWith("worktree ")) continue;
    const tree = line.slice("worktree ".length).trim();
    const folder = path.join(tree, "supabase", "migrations");
    if (path.resolve(tree).toLowerCase() === here || !fs.existsSync(folder)) continue;
    trees++;
    for (const name of fs.readdirSync(folder)) {
      const m = /^(\d{14})_(.+)\.sql$/.exec(name);
      if (m) elsewhere.set(m[1], [...(elsewhere.get(m[1]) ?? []), `worktree ${tree}: ${name}`]);
    }
  }
  const clashes = [];
  for (const [version, file] of pending) {
    // rule-policy: technical migration-collision Version format of a migration file name; no configurable value.
    if (/^\d{14}$/.test(version) && version <= highest) clashes.push(`${file}: version is not after hosted's highest ${highest}_${hostedMap.get(highest)}; rename it to a later version`);
    for (const other of elsewhere.get(version) ?? []) if (!other.endsWith(`: ${file}`)) clashes.push(`${file}: version ${version} is also used by ${other}`);
  }
  console.log(`Migration versions: ${pending.length} not on hosted yet; hosted's highest ${highest}; ${refs.length} other branches and ${trees} other worktrees read.`);
  for (const p of problems) console.log(`  REPO: ${p}`);
  for (const c of clashes) console.log(`  CLASH: ${c}`);
  if (problems.length || clashes.length) {
    console.log("FAIL: re-read hosted's highest version and the other branches (git fetch --all), then rename the new migration to a free later version.");
    process.exit(1);
  }
  console.log(`PASS: ${pending.map(([, f]) => f).join(", ") || "no new migration"}: after hosted's highest version and used by no other branch.`);
  process.exit(0);
}

const hostedOnly = [...hostedMap].filter(([v]) => !repo.has(v));
const repoOnly = [...repo].filter(([v]) => !hostedMap.has(v));

console.log(`Migration sync: hosted ${hostedMap.size} versions, repo ${repo.size} files.`);
for (const p of problems) console.log(`  REPO: ${p}`);
for (const [v, n] of hostedOnly) console.log(`  HOSTED ONLY (applied on hosted, no file in supabase/migrations): ${v}_${n}`);
for (const [, f] of repoOnly) console.log(`  REPO ONLY (file not applied / not recorded on hosted): ${f}`);
if (problems.length || hostedOnly.length || repoOnly.length) {
  console.log("FAIL: commit every migration hosted ran (same version, the SQL hosted ran), and apply + record every repo migration, in the same push.");
  process.exit(1);
}
console.log("PASS: every hosted version has its file and every file is on hosted.");
