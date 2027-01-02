// The database part of the move (docs/multi-tenant/CUTOVER_AND_ROLLBACK.md, "On the day", steps 3 to 7), timed:
//   node scripts/multi-tenant/move.mjs <project ref> [--check]
// Applies every migration this branch has and main does not, in order, each in one transaction with its history row; stops at the first
// error. --check only proves the target and lists what would run. It can be started again: what is in the history is skipped.
// Prints names, counts and times only, never a record.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ref = process.argv[2], only = process.argv.includes("--check"), DIR = "supabase/migrations";
const MAIN = "xcpydisstlvtvcsqnjob", MAIN_ID = "7692130048193495360", SUBMISSIONS = "qoylrmorezlqdvufonmx";
if (!/^[a-z]{20}$/.test(ref ?? "") || ref === SUBMISSIONS) { console.error("REFUSED: give the ref of the project to move"); process.exit(9); }
if (ref === MAIN && process.env.MOVE_MAIN !== MAIN_ID) { console.error("REFUSED: moving MAIN needs the owner's go; then set MOVE_MAIN to MAIN's system identifier"); process.exit(9); }
const tmp = mkdtempSync(join(tmpdir(), "move-")), started = Date.now(), seconds = (ms) => (ms / 1000).toFixed(1);
// an error can quote a value: the message is kept up to the first quoted or bracketed part, with the names of the objects
const plain = (t) => (/ERROR:[^\n]*/.exec(t.replace(/\\n/g, "\n"))?.[0] ?? t.slice(0, 200)).replace(/\(([^)]*)\)=\([^)]*\)/g, "($1)=(...)").slice(0, 400);
function query(sql, write = true) {
  const file = join(tmp, "q.sql"); writeFileSync(file, sql);
  const r = spawnSync("npx", ["supabase", "db", "query", `--remote=${ref}`, write ? "--yes" : "--read-only", "--output-format", "json", "--file", `"${file}"`], { encoding: "utf8", shell: true, maxBuffer: 1 << 28 });
  if (r.status) throw new Error(plain(r.stdout + r.stderr));
  return JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))).rows;
}
const finish = (code) => { rmSync(tmp, { recursive: true, force: true }); process.exit(code); };
try {
  const theirs = new Set(execFileSync("git", ["ls-tree", "--name-only", "live/main", `${DIR}/`], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").map((f) => f.slice(DIR.length + 1)));
  const files = readdirSync(DIR).filter((f) => f.endsWith(".sql") && !theirs.has(f)).sort(), last = [...theirs].filter((f) => f.endsWith(".sql")).sort().at(-1).split("_")[0];
  const [at] = query(`select (select system_identifier::text from pg_control_system()) id, (select json_agg(version) from supabase_migrations.schema_migrations where version >= '${last}') versions, to_regclass('tenancy.tables') is not null moved`, false);
  if ((ref === MAIN) !== (at.id === MAIN_ID)) throw new Error("REFUSED: the ref and the database do not belong together");
  if (!at.versions?.includes(last)) throw new Error(`REFUSED: main's last migration ${last} is not applied here`);
  const done = new Set(at.versions), todo = files.filter((f) => !done.has(f.split("_")[0]));
  if (at.moved !== files.length > todo.length) throw new Error("REFUSED: the tables and the history do not agree about how far the move is");
  console.log(`Target ${ref}: main's last migration ${last} is there, ${files.length - todo.length} of ${files.length} migrations of the move are done, ${todo.length} to go.`);
  if (only) finish(0);
  // small migrations travel together (the connection takes longer than the work); each still is its own transaction with its own history row
  const calls = []; let size = Infinity;
  for (const f of todo) { const n = readFileSync(join(DIR, f)).length; if (size + n > 250000 || calls.at(-1).length >= 10) { calls.push([]); size = 0; } calls.at(-1).push(f); size += n; }
  let server = 0;
  for (const call of calls) {
    const t = Date.now(), id = (f) => f.split("_")[0];
    const one = (f) => { const sql = readFileSync(join(DIR, f), "utf8").replace(/\r\n/g, "\n"), q = "$mig_" + Math.random().toString(36).slice(2) + "$", v = id(f);
      return `begin; set local statement_timeout = 0; set local lock_timeout = '20s'; select set_config('move.start', clock_timestamp()::text, false);\n${sql}\n;insert into supabase_migrations.schema_migrations(version, name, statements) values ('${v}', '${f.slice(15, -4)}', array[${q}${sql}${q}]);\nselect set_config('move.m${v}', round(extract(epoch from clock_timestamp() - current_setting('move.start')::timestamptz) * 1000)::text, false);\ncommit;\n`; };
    try {
      const [r] = query(call.map(one).join("") + `select ${call.map((f) => `current_setting('move.m${id(f)}') "${id(f)}"`).join(", ")};`);
      for (const f of call) { server += Number(r[id(f)]); console.log(`ok ${f}  ${seconds(Number(r[id(f)]))} s`); }
      console.log(`   ${call.length} applied, ${seconds(Date.now() - t)} s with the connection`);
    } catch (e) {
      const [{ v }] = query(`select json_agg(version) v from supabase_migrations.schema_migrations where version >= '${last}'`, false), bad = call.find((f) => !v.includes(id(f)));
      console.log(`FAILED ${bad ?? "after " + call.at(-1)}: ${e.message}\nNothing of this migration was kept; ${files.filter((f) => v.includes(id(f))).length} of ${files.length} are applied. Correct it, or undo, and start again.`); finish(1);
    }
  }
  let t = Date.now(); query("set statement_timeout = 0; analyze; select 1 as ok;"); console.log(`ok analyze  ${seconds(Date.now() - t)} s`);
  const [c] = query(`select (select count(*) from tenancy.backfill_log) tables, (select coalesce(sum(rows_set),0)::text from tenancy.backfill_log) filled, (select coalesce(sum(without_owner_after),0)::text from tenancy.backfill_log) without_owner, (select count(*) from tenancy.backfill_log where rows_before <> rows_after) changed,
    (select count(*) from public.tenants) organisations, (select count(*) from pg_class k join pg_namespace n on n.oid = k.relnamespace where k.relkind in ('r','p') and n.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private') and not k.relrowsecurity) without_rules,
    (select count(*) from (select n.nspname || '.' || k.relname from pg_class k join pg_namespace n on n.oid = k.relnamespace where k.relkind in ('r','p') and n.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private') except select table_name from tenancy.tables) x) not_listed`, false);
  const good = c.without_owner === "0" && !Number(c.changed) && Number(c.organisations) === 1 && !Number(c.without_rules) && !Number(c.not_listed);
  console.log(`${good ? "PASS" : "FAIL"} checks: ${c.tables} tables looked at, ${c.filled} rows got their owner, ${c.without_owner} without an owner, ${c.changed} tables with another count, ${c.organisations} organisation, ${c.without_rules} tables without row security, ${c.not_listed} tables not in the ownership list`);
  console.log(`Total ${seconds(Date.now() - started)} s, of which the database worked ${seconds(server)} s.`); finish(good ? 0 : 1);
} catch (e) { console.error(e.message); finish(9); }
