#!/usr/bin/env node
// AVETMISS compliance gate (CI, no database): node scripts/check-avetmiss.mjs <base-commit>
// Fails when a change (1) drops or disables an AVETMISS guard (trigger, constraint or avetmiss_* function) without the line
// comment `-- avetmiss-reviewed: <reason>`, or (2) adds a column to a NAT source table without changing an AVETMISS test suite
// (supabase/tests/avetmiss_*.sql), or (3) creates a table in public / hr without the Switch view write log. Rules: CLAUDE.md "AVETMISS compliance" and docs/compliance/AVETMISS.md.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const base = process.argv[2] || "HEAD^";
const changed = execFileSync("git", ["diff", "--name-only", "--diff-filter=AM", `${base}...HEAD`], { encoding: "utf8" })
  .split("\n").filter(Boolean);
const migrations = changed.filter((f) => /^supabase\/migrations\/.*\.sql$/.test(f));
const testsChanged = changed.some((f) => /^supabase\/tests\/avetmiss_.*\.sql$/.test(f));
const NAT_TABLES = /alter\s+table\s+(if\s+exists\s+)?(public\.)?(enrollment_students|enrollment_applications|intake_enrolments|lms_unit_students|cms_course_units|cms_courses|locations|course_completions|student_disabilities|student_prior_education|cms_settings)\b[^;]*\badd\s+column/i;
const WEAKEN = /(drop\s+trigger|disable\s+trigger|drop\s+constraint|drop\s+function|drop\s+table)[^;\n]*avetmiss|disable\s+trigger\s+all/i;
const problems = [];
for (const file of migrations) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (WEAKEN.test(line) && !/--\s*avetmiss-reviewed:\s*\S/.test(line) && !/^\s*--/.test(line)) {
      // `drop ... if exists` immediately followed by its re-creation is the normal replace pattern.
      const next = lines.slice(i + 1, i + 4).join("\n");
      const name = line.match(/(trigger|constraint|function)\s+(if\s+exists\s+)?([\w.]+)/i)?.[3]?.split(".").pop();
      if (!(name && new RegExp(`create\\s+(or\\s+replace\\s+)?(constraint\\s+)?(trigger|function)?[^\\n]*\\b${name}\\b|add\\s+constraint\\s+${name}\\b`, "i").test(next)))
        problems.push(`${file}:${i + 1}: removes or disables an AVETMISS guard: ${line.trim()}`);
    }
  });
  const text = lines.join("\n");
  if (NAT_TABLES.test(text) && !testsChanged)
    problems.push(`${file}: adds a column to a NAT source table; add or update a case in supabase/tests/avetmiss_*.sql`);
}
// (3) VIEW-AS-GUARD (owner 2026-12-01): every table of public and hr logs writes made in Switch view. A migration from 20261201140000
// that creates a table there calls public.admin_view_attach('<schema.table>') for it (or is the "-- view-guard: every table" migration);
// the database side is checked by supabase/tests/avetmiss_no_junk.sql. Dropping or disabling zzz_admin_view_write needs a reviewed comment.
// The attach may also be in a later migration of the folder (owner 2026-12-03: a guard added in a later file counts, e.g. 20261203180000
// creates two tables and 20261203181000 attaches them); a table that no file from its own on attaches is still a gap.
const MIGRATIONS_DIR = "supabase/migrations";
const folder = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();
const laterText = (version) => folder.filter((f) => f.slice(0, 14) > version).map((f) => fs.readFileSync(`${MIGRATIONS_DIR}/${f}`, "utf8")).join("\n");
for (const file of migrations) {
  const version = file.match(/migrations\/(\d{14})_/)?.[1] ?? "";
  if (version < "20261201140000") continue;
  const text = fs.readFileSync(file, "utf8");
  const everyTable = /--\s*view-guard:\s*every table/i.test(text);
  for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:public|hr)\.\w+)/gi)) {
    const table = m[1].toLowerCase();
    if (everyTable || /^public\.admin_view_(writes|events)$/.test(table)) continue;
    // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
    const attach = new RegExp(`admin_view_attach\\(\\s*'${table.replace(".", "\\.")}'`, "i");
    if (!attach.test(text) && !attach.test(laterText(version)))
      // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
      problems.push(`${file}: creates ${table} without select public.admin_view_attach('${table}') (Switch view write log)`);
  }
  text.split("\n").forEach((line, i) => {
    // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
    if (/(disable\s+trigger|drop\s+trigger)[^;\n]*zzz_admin_view_write/i.test(line) && !/--\s*view-guard-reviewed:\s*\S/.test(line) && !/format\('drop trigger if exists zzz_admin_view_write on %s', p_table\)/.test(line))
      problems.push(`${file}:${i + 1}: removes the Switch view write log: ${line.trim()}`);
  });
}if (problems.length) { console.error(`AVETMISS gate FAILED:\n${problems.join("\n")}`); process.exit(1); }
console.log(`AVETMISS gate passed (${migrations.length} migration file(s) checked against ${base}).`);
