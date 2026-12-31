// Proves that the multi-tenant migrations run after main's, in their order, on a database that already holds records:
//   node scripts/multi-tenant/order-test.mjs <docker container> <database>
// The database must be a throwaway local lab copy at main's present state (main's migrations and nothing of this branch). Steps: made-up rows in every table
// (order-seed.sql), a count and fingerprint of every table, each migration of this branch in its own transaction, then the checks. Needs the lab, never a hosted project.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const [container, db] = process.argv.slice(2), DIR = "supabase/migrations";
if (!/^supabase_db_[\w-]+$/.test(container ?? "") || !/^\w+$/.test(db ?? "")) { console.error("Usage: order-test.mjs <supabase_db_... container> <database>"); process.exit(2); }
const psql = (input, stop = true) => spawnSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", db, "-q", "-At", "-F", "|", ...(stop ? ["-v", "ON_ERROR_STOP=1"] : [])], { input, encoding: "utf8", maxBuffer: 1 << 28 });
const ask = (sql) => { const r = psql(sql); if (r.status) { console.error(`FAIL: ${r.stderr.slice(0, 1500)}`); process.exit(1); } return r.stdout.trim(); };
const main = new Set(execFileSync("git", ["ls-tree", "--name-only", "live/main", `${DIR}/`], { encoding: "utf8" }).split("\n").map((f) => f.slice(DIR.length + 1)));
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql") && !main.has(f)).sort();
if (ask("select (select system_identifier from pg_control_system()) in (7692130048193495360, 7721814161810208152)") !== "f") { console.error("REFUSED: this is a hosted project"); process.exit(9); }
if (ask("select to_regnamespace('tenancy') is not null") === "t") { console.error("REFUSED: this database already has multi-tenant migrations; start from main's state"); process.exit(9); }
let failed = 0; const say = (ok, text) => { console.log(`${ok ? "PASS" : "FAIL"} ${text}`); if (!ok) failed++; };

ask(readFileSync("scripts/multi-tenant/order-seed.sql", "utf8"));
const seeded = ask("select count(*) filter (where rows = 2), count(*) filter (where rows < 2), count(*) from zz_order.seeded").split("|");
console.log(`Made-up rows: two in ${seeded[0]} of ${seeded[2]} tables; the others hold one settings row or cannot take a made-up one.`);
// what each table holds, without the owner column (it is the one thing that may change)
const HOLD = `create or replace function zz_order.hold(p_at text) returns void language plpgsql as $$ declare t record; n bigint; h text; begin
  create table if not exists zz_order.held(at text, table_name text, n bigint, h text);
  for t in select s.table_name from zz_order.seeded s union select x from unnest(array['public.agency_tenants']) x loop
    execute format('select count(*), md5(coalesce(string_agg(md5((to_jsonb(zz_row) - array[''tenant_id'',''rto_id'',''home_tenant_id'',''scope_key''])::text), '','' order by md5((to_jsonb(zz_row) - array[''tenant_id'',''rto_id'',''home_tenant_id'',''scope_key''])::text)), '''')) from %s zz_row', t.table_name) into n, h;
    insert into zz_order.held values (p_at, t.table_name, n, h); end loop; end $$;`;
ask(`${HOLD} select zz_order.hold('before');`);

let applied = 0;
for (const f of files) {
  let text = readFileSync(`${DIR}/${f}`, "utf8").replace(/\r\n/g, "\n");
  if (/pg_get_functiondef|prosrc/.test(text)) text = text.replaceAll("\\r\\n", "\\n"); // the lab keeps every function body with plain line ends
  const [version, name] = [f.slice(0, 14), f.slice(15, -4)];
  const r = psql(`begin; set local client_min_messages = warning; set local statement_timeout = 0;\n${text}\n;insert into supabase_migrations.schema_migrations(version, name) values ('${version}', '${name}'); commit;`);
  if (r.status) { say(false, `${f}\n     ${r.stderr.split("\n").filter((l) => !/NOTICE/.test(l)).slice(0, 6).join("\n     ")}`); break; }
  applied++;
}
say(applied === files.length, `${applied} of ${files.length} migrations of this branch ran, each in its own transaction, in this order: ${files[0].slice(0, 14)} to ${files.at(-1).slice(0, 14)}`);
if (applied === files.length) {
  const list = (sql) => ask(sql).split("\n").filter(Boolean);
  say(list(`select v from unnest(array[${files.map((f) => `'${f.slice(0, 14)}'`).join(",")}]) v except select version from supabase_migrations.schema_migrations`).length === 0, "none was skipped: every one is in the history");
  ask("select zz_order.hold('after');");
  const lost = list("select b.table_name || ' ' || b.n || ' -> ' || a.n from zz_order.held b join zz_order.held a on a.table_name = b.table_name and a.at = 'after' where b.at = 'before' and a.n < b.n order by 1");
  say(!lost.length, `no table lost a row${lost.length ? `: ${lost.join(", ")}` : ""}`);
  const more = list("select b.table_name || ' ' || b.n || ' -> ' || a.n from zz_order.held b join zz_order.held a on a.table_name = b.table_name and a.at = 'after' where b.at = 'before' and a.n > b.n order by 1");
  console.log(`     tables with rows added by the migrations: ${more.join(", ") || "none"}`);
  const other = list("select b.table_name from zz_order.held b join zz_order.held a on a.table_name = b.table_name and a.at = 'after' where b.at = 'before' and a.n = b.n and a.h <> b.h order by 1");
  console.log(`     tables whose rows hold something else than before (besides the owner): ${other.join(", ") || "none"}`);
  const slit = "(select id from public.tenants where is_founding)";
  say(ask("select count(*) from public.tenants") === "1" && ask("select slug from public.tenants where is_founding") === "slit", "there is one organisation, SLIT");
  const owned = ask(`create or replace function zz_order.owners() returns table(table_name text, n bigint, bad bigint, how text) language plpgsql as $$ declare r tenancy.tables; f uuid := ${slit}; begin
    for r in select * from tenancy.tables t where t.kind in ('owned', 'child', 'mixed') order by 1 loop
      if r.kind = 'child' then execute format('select count(*), count(*) filter (where tenancy.owner_of(%L, %L, x.%I::text) is distinct from $1) from %s x', r.parent_table, r.parent_key, r.parent_column, r.table_name) into n, bad using f;
      elsif r.kind = 'owned' then execute format('select count(*), count(*) filter (where x.%I is distinct from $1) from %s x', r.owner_column, r.table_name) into n, bad using f;
      else execute format('select count(*), count(*) filter (where x.%1$I is not null and x.%1$I <> $1) from %2$s x', r.owner_column, r.table_name) into n, bad using f; end if;
      table_name := r.table_name; how := r.kind; return next; end loop; end $$;
    create table zz_order.owned as select * from zz_order.owners(); select count(*) filter (where n > 0) || '|' || count(*) || '|' || sum(n) || '|' || sum(bad) from zz_order.owned`).split("|");
  say(owned[3] === "0", `every row belongs to SLIT: ${owned[2]} rows in ${owned[0]} of ${owned[1]} organisation tables checked, ${owned[3]} without it${owned[3] === "0" ? "" : `: ${list("select table_name || ' ' || bad || ' of ' || n || ' (' || how || ')' from zz_order.owned where bad > 0 order by 1").join(", ")}`}`);
  const unlisted = list("select s.nspname || '.' || c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'hr') and c.relkind in ('r', 'p') and not exists (select 1 from pg_depend x where x.objid = c.oid and x.deptype = 'e') and not exists (select 1 from tenancy.tables t where t.table_name = s.nspname || '.' || c.relname) order by 1");
  say(!unlisted.length, `every table is in the ownership list${unlisted.length ? `; missing: ${unlisted.join(", ")}` : ""}`);
  const open = list("select t.table_name from tenancy.tables t join pg_class c on c.oid = t.table_name::regclass where not c.relrowsecurity or (t.kind in ('owned', 'child', 'mixed') and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant_isolation' and not p.polpermissive)) order by 1");
  say(!open.length, `every table has row security, every organisation table its isolation rule${open.length ? `; missing: ${open.join(", ")}` : ""}`);
  const loose = list("select t.table_name from tenancy.tables t join pg_attribute a on a.attrelid = t.table_name::regclass and a.attname = t.owner_column where t.kind = 'owned' and not a.attnotnull");
  say(!loose.length, `every owner column is required${loose.length ? `; not: ${loose.join(", ")}` : ""}`);
  const unguarded = list("select t.table_name from tenancy.tables t where t.kind in ('owned', 'child') and not exists (select 1 from pg_trigger g where g.tgrelid = t.table_name::regclass and g.tgname = 'a0000_tenant' and g.tgenabled <> 'D')");
  say(!unguarded.length, `every organisation table has its guard${unguarded.length ? `; missing: ${unguarded.join(", ")}` : ""}`);
}
console.log(failed ? `Order test: ${failed} FAILED` : "Order test: all passed"); process.exit(failed ? 1 : 0);
