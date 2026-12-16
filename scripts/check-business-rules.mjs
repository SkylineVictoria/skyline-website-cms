import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const manifest = JSON.parse(readFileSync(new URL("./business-rules-registry.json", import.meta.url), "utf8"));
const classified = JSON.parse(readFileSync(new URL("./business-rules-classifications.json", import.meta.url), "utf8"));
const exceptions = new Map();
for (const entry of classified) {
  if (!["business", "technical", "security", "regulatory"].includes(entry.type) || entry.reason.length < 12) {
    throw new Error("Every classification requires a reason and a supported type.");
  }
  if (entry.type === "business" && !Object.hasOwn(manifest, entry.id)) {
    throw new Error(`Unknown classified business rule ${entry.id}.`);
  }
  if (entry.type === "regulatory" && !entry.source?.startsWith("https://")) {
    throw new Error("A regulatory exception requires an authoritative HTTPS source.");
  }
  for (const fingerprint of entry.fingerprints) exceptions.set(fingerprint, entry);
}
let errors = 0;
function fail(message) {
  console.error(message);
  errors++;
}

for (const [id, item] of Object.entries(manifest)) {
  const registration = readFileSync(item.migration, "utf8");
  const enforcement = readFileSync(item.enforcement, "utf8");
  const test = readFileSync(item.test, "utf8");
  if (!registration.includes(id) || !registration.includes(item.menu) || !/\bbusiness_rule_register\(/.test(registration)) {
    fail(`${id}: add the menu and stable identifier to the database registration migration.`);
  }
  if (!enforcement.includes(id) || !/\bbusiness_rule_evaluate\(/.test(enforcement)) {
    fail(`${id}: wire server-side enforcement to the centralized evaluator.`);
  }
  if (!test.includes(id)) fail(`${id}: add an executable workflow regression test.`);
}

const compare = process.argv[2];
if (!compare) {
  fail("Pass a trusted Git base ref to scan added lines.");
} else {
  const patch = git("diff", "--no-color", "--unified=0", "--no-ext-diff", compare, "--", "src", "supabase/functions", "supabase/migrations", "api", "server", "ocr-service", "scripts", "vercel.json");
  const changes = new Map();
  let file = "";
  let line = 0;
  for (const text of patch.split("\n")) {
    if (text.startsWith("+++ b/")) file = text.slice(6);
    else if (text.startsWith("@@")) line = Number(text.match(/\+(\d+)/)?.[1] ?? 0);
    else if (text.startsWith("+") && !text.startsWith("+++")) {
      if (!changes.has(file)) changes.set(file, []);
      changes.get(file).push({ line, text: text.slice(1) });
      line++;
    }
  }

  const term = /(?:policy|threshold|deadline|(?:min|max)[_A-Z]|capacit|eligible|eligibility|require(?:d|s|ment)|allow(?:ed)?[_A-Z]|default|approv|refund|deposit|due[_A-Z]|days|hours|weeks|remind|attendance|enrol|status|stage|transition|price|commission|install?ment|schedule|limit)/i;
  const literal = /(?:\d+(?:\.\d+)?|\b(?:true|false)\b|["'`][^"'`]+["'`])/;
  const branch = /(?:\bif\b|\bcase\b|\bwhen\b|\bconst\b|\bdefault\b|\bcheck\b|[?:=<>]|\.includes\()/i;
  const classification = /(?:\/\/|--)\s*rule-policy:\s*(business|technical|security|regulatory)\s+(\S+)\s+(.{12,})$/;
  for (const [path, added] of changes) {
    if (!/\.(?:[cm]?[jt]sx?|sql|py|json|ya?ml)$/.test(path) || /(?:^|\/)(?:tests?|[^/]+_test\.[^/]+|test-[^/]+|check-business-rules\.mjs|business-rules-(?:registry|classifications)\.json)(?:\/|$)/.test(path)) continue;
    const allLines = readFileSync(path, "utf8").split("\n");
    for (const { line: number, text } of added) {
      const candidate = text.trim();
      if (!candidate || /^(?:import\b|\/\/|--|\/\*|\*)/.test(candidate) || !term.test(candidate) || !literal.test(candidate) || !branch.test(candidate)) continue;
      const tag = allLines.slice(Math.max(0, number - 3), number).reverse().map(line => line.match(classification)).find(Boolean);
      const fingerprint = createHash("sha256").update(path + "\n" + candidate).digest("hex");
      if (exceptions.has(fingerprint)) continue;
      if (!tag) {
        fail(`${path}:${number}: classify this possible operational rule with a rule-policy annotation.`);
      } else if (tag[1] === "regulatory" && !/https:\/\//.test(tag[3])) {
        fail(`${path}:${number}: regulatory classification requires an authoritative HTTPS source.`);
      } else if (tag[1] === "business" && !Object.hasOwn(manifest, tag[2])) {
        fail(`${path}:${number}: business rule ${tag[2]} is missing from the registry manifest.`);
      }
    }
  }
  // RULES-REGISTER (owner 2026-12-16, CLAUDE.md "Rules register"): a change that adds behaviour (a new migration, a new rule-policy
  // annotation or a new classification) records its rule in plain words in the same push: an entry added or changed in
  // src/pages/admin/businessRules/fixedRules.ts, or a business_rule_register(...) call in a migration. A change that alters no rule says so
  // on an added line: "rules-register: none <why>" or "rules-register: <TASK-TAG>" for a rule already in fixedRules.ts.
  const added = [...changes.values()].flat().map(item => item.text);
  const historyAdded = git("diff", "--no-color", "--unified=0", compare, "--", "docs/HISTORY.md").split("\n").filter(t => t.startsWith("+") && !t.startsWith("+++")).map(t => t.slice(1));
  const newFiles = git("diff", "--name-only", "--diff-filter=A", compare, "--", "supabase/migrations").split("\n").filter(Boolean);
  const newIds = (changes.get("scripts/business-rules-classifications.json") ?? []).map(item => item.text.match(/"id":\s*"([^"]+)"/)?.[1]).filter(Boolean);
  const newTags = added.map(text => text.match(classification)).filter(Boolean).map(tag => tag[2]);
  const triggers = [...newFiles.map(f => `new migration ${f}`), ...newIds.map(id => `new classification ${id}`), ...[...new Set(newTags)].map(id => `new rule-policy annotation ${id}`)];
  const fixedPath = "src/pages/admin/businessRules/fixedRules.ts";
  const fixedRefs = new Set([...readFileSync(fixedPath, "utf8").matchAll(/ref:\s*"([^"]+)"/g)].map(m => m[1]));
  const recorded = (changes.get(fixedPath) ?? []).some(item => /\bname:\s*"/.test(item.text))
    || added.some(text => /\bbusiness_rule_(?:register|add_setting)\(/.test(text));
  const marker = [...added, ...historyAdded].map(text => text.match(/rules-register:\s*(none\s+.{12,}|[A-Z][A-Z0-9-]{2,})/)).find(Boolean);
  if (triggers.length && !recorded) {
    if (!marker) {
      fail(`Rules register: this change adds behaviour (${triggers.slice(0, 3).join("; ")}${triggers.length > 3 ? "; ..." : ""}) but records no rule.
  Add the rule in plain words for a SLIT admin to ${fixedPath} (fixed rule) or register a business rule (changeable value).
  If it changes no rule, add a line "rules-register: none <why>" (or "rules-register: <TASK-TAG>" of a rule already listed) to the change or its docs/HISTORY.md entry.`);
    } else if (!/^none\s/.test(marker[1]) && !fixedRefs.has(marker[1])) {
      fail(`Rules register: "rules-register: ${marker[1]}" names no rule in ${fixedPath} (ref: "${marker[1]}"). Add the rule or use "rules-register: none <why>".`);
    }
  }
}
if (errors) process.exitCode = 1;
else console.log(`Business Rules check passed (${Object.keys(manifest).length} registered rule identifiers).`);
