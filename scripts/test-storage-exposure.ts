/**
 * DOCUMENT-ACCESS (owner 2026-12-22, PRISMS-SECURITY): stored documents stay private and their links stay short.
 * Fails when
 *  (a) the migrations leave a storage bucket public that is not on PUBLIC_BUCKETS (every insert / update of storage.buckets is replayed
 *      in version order, so a new migration that makes a bucket public, or an "on conflict do update" that flips one, is caught), or
 *  (b) a signed link to a stored file can last longer than 10 minutes (600 seconds): createSignedUrl / createSignedUrls with a longer
 *      literal, a helper that passes its own duration on (WRAPPERS) called with a longer one, an `expiresIn` above 600, a signed upload link
 *      (fixed at 2 hours by Supabase), or a duration the test cannot read, unless the place is on LONG_LINKS with its reason.
 * Offline: reads src/, supabase/functions/ and supabase/migrations/ under STORAGE_EXPOSURE_ROOT (default: the current folder).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { cleanPhoto, photoKind } from "../supabase/functions/_shared/board/photo";

const ROOT = process.env.STORAGE_EXPOSURE_ROOT || process.cwd();
const MAX_SECONDS = 600;

/** Buckets that may be public, with why. Anything else public fails. */
const PUBLIC_BUCKETS: Record<string, string> = {
  "cms-media": "website images (logos, flags, photos); checked 2026-12-22: no signatures or personal documents",
  "template-assets": "letter and template images; checked 2026-12-22: the 4 files are the Skyline logo, no signature",
  "tenant-public-media": "tenant website images (empty on 2026-12-22)",
  "compliance-policies-public": "COMPLIANCE-MODULE (2026-12-23): copies of approved, current SLIT policies shown on the public website; only a current version's own file can be placed there (storage rule), never student files",
};

/**
 * Helpers that pass their own duration to createSignedUrl: definition file, function / port name, the duration argument's position,
 * its default, and where it is called (files or folders). Their call sites are checked like createSignedUrl itself.
 */
const WRAPPERS: { def: string; name: string; index: number; fallback?: number; calledIn: string[] }[] = [
  { def: "src/lib/assessment/api.ts", name: "evidenceUrl", index: 1, fallback: 60, calledIn: ["src"] },
  { def: "src/lib/staffApi.ts", name: "staffDocumentUrl", index: 1, fallback: 300, calledIn: ["src"] },
  { def: "src/pages/agency/lib/portalApplications.ts", name: "getDocumentSignedUrl", index: 1, fallback: 300, calledIn: ["src"] },
  { def: "supabase/functions/document-signing/index.ts", name: "signedUrl", index: 1, calledIn: ["supabase/functions/document-signing"] },
  { def: "supabase/functions/staff-onboarding/index.ts", name: "signedUrl", index: 1, calledIn: ["supabase/functions/staff-onboarding"] },
  { def: "supabase/functions/notification-delivery/index.ts", name: "signDocument", index: 2, calledIn: ["supabase/functions/_shared/notification", "supabase/functions/notification-delivery"] },
];

/** Links allowed to last longer than 10 minutes ("file:what"), each with its reason. */
const LONG_LINKS: Record<string, string> = {
  "supabase/functions/_shared/notification/delivery.ts:linkSeconds":
    "TO SHORTEN: application-document links in emails to agents last comms.document_link_days (7 days; PDF_LINK_SECONDS); proposal: open them through the portal instead",
  "supabase/functions/attendance-files/index.ts:createSignedUploadUrl":
    "Settings › Attendance: an Admin uploads one installer to a path the database made; upload only (it opens nothing), and Supabase fixes it at 2 hours",
  "supabase/functions/unit-content-upload/index.ts:createSignedUploadUrl":
    "UPLOAD-DIRECT: an Admin / RTO Manager / the unit's trainer uploads one unit file (up to 500 MB) to a random incoming/ path the server picked; upload only (it opens nothing), the file is checked before it joins the unit, and Supabase fixes it at 2 hours",
};

let failures = 0;
const check = (ok: boolean, label: string) => { if (ok) console.log(`ok - ${label}`); else { failures += 1; console.error(`not ok - ${label}`); } };
const walk = (dir: string, ext: RegExp): string[] => {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    return statSync(path).isDirectory() ? walk(path, ext) : ext.test(name) ? [path] : [];
  });
};
const rel = (p: string) => relative(ROOT, p).replace(/\\/g, "/");
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;

/** Split a comma list at depth 0 (brackets, quotes and template strings respected). */
function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = "", quote = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) { cur += ch; if (ch === "\\") { cur += s[i + 1] ?? ""; i += 1; } else if (ch === quote) quote = ""; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; cur += ch; continue; }
    if ("([{".includes(ch)) depth += 1;
    if (")]}".includes(ch)) depth -= 1;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** The argument text of the call whose "(" is at `open`. */
function callArgs(text: string, open: number): string[] {
  let depth = 0, quote = "";
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { if (ch === "\\") i += 1; else if (ch === quote) quote = ""; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; continue; }
    if (ch === "(") depth += 1;
    if (ch === ")") { depth -= 1; if (depth === 0) return splitTop(text.slice(open + 1, i)); }
  }
  return [];
}
/** Seconds from a numeric expression or a const in the same file; null when it cannot be read. */
function seconds(expr: string, fileText: string): number | null {
  const e = expr.trim();
  if (/^[\d\s*+()_]+$/.test(e)) return Function(`"use strict"; return (${e.replace(/_/g, "")});`)() as number;
  const name = e.match(/^[A-Za-z_$][\w$]*$/)?.[0];
  if (name) {
    const c = fileText.match(new RegExp(`\\bconst\\s+${name}\\s*(?::\\s*number)?\\s*=\\s*([\\d\\s*+()_]+);`));
    if (c) return seconds(c[1], fileText);
  }
  return null;
}
const judge = (where: string, key: string, expr: string | undefined, fallback: number | undefined, text: string) => {
  const value = expr === undefined ? fallback ?? null : seconds(expr, text);
  if (Object.hasOwn(LONG_LINKS, key)) { console.log(`ok - ${where} is on the approved list: ${LONG_LINKS[key]}`); return; }
  check(value !== null && value <= MAX_SECONDS, value === null
    ? `${where}: the link duration "${expr}" cannot be read; use a number of seconds (max ${MAX_SECONDS}) or add it to LONG_LINKS with a reason`
    : `${where}: a signed link lasts ${value} s (max ${MAX_SECONDS})`);
};

// (a) Public buckets: replay every insert / update of storage.buckets in version order.
const publicState = new Map<string, boolean>();
const asBool = (v: string | undefined) => v === undefined ? undefined : /^(true|'t'|'true')$/i.test(v.trim()) ? true : /^(false|'f'|'false')$/i.test(v.trim()) ? false : undefined;
const unquote = (v: string) => v.trim().replace(/^'(.*)'$/s, "$1");
const migrations = walk(join(ROOT, "supabase/migrations"), /\.sql$/).sort();
check(migrations.length > 0, `migrations found (${migrations.length})`);
for (const file of migrations) {
  const sql = read(file).replace(/--[^\n]*/g, "");
  const statement = /(insert\s+into\s+storage\.buckets\s*\(([^)]*)\)\s*values\s*([\s\S]*?)(on\s+conflict[\s\S]*?)?;)|(update\s+storage\.buckets\s+set\s+([\s\S]*?)(?:\s+where\s+([\s\S]*?))?;)/gi;
  for (const m of sql.matchAll(statement)) {
    if (m[1]) {
      const cols = m[2].split(",").map((c) => c.trim().toLowerCase());
      const idAt = cols.indexOf("id"), pubAt = cols.indexOf("public");
      const conflict = (m[4] ?? "").toLowerCase();
      const updatesPublic = /do\s+update[\s\S]*\bpublic\s*=/.test(conflict);
      for (const tuple of splitTop(m[3])) {
        const values = splitTop(tuple.replace(/^\(|\)$/g, ""));
        const id = idAt >= 0 ? unquote(values[idAt] ?? "") : "";
        const pub = pubAt >= 0 ? asBool(values[pubAt]) : false;
        if (!id) continue;
        if (!publicState.has(id) || updatesPublic) publicState.set(id, pub ?? true);
      }
    } else if (m[5]) {
      const pub = m[6].match(/\bpublic\s*=\s*([^,\s]+)/i)?.[1];
      if (pub === undefined) continue;
      const ids = [...(m[7] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1]);
      const targets = ids.length ? ids : [...publicState.keys()];
      for (const id of targets) publicState.set(id, asBool(pub) ?? true);
    }
  }
}
const nowPublic = [...publicState].filter(([, p]) => p).map(([id]) => id).sort();
for (const id of nowPublic) check(Object.hasOwn(PUBLIC_BUCKETS, id), `bucket ${id} is public${Object.hasOwn(PUBLIC_BUCKETS, id) ? `: ${PUBLIC_BUCKETS[id]}` : " and is not on the approved list"}`);
check(publicState.size > 0, `buckets replayed from the migrations (${publicState.size}, public: ${nowPublic.join(", ") || "none"})`);

// (b) Signed links last at most 10 minutes.
const codeFiles = [...walk(join(ROOT, "src"), /\.(ts|tsx)$/), ...walk(join(ROOT, "supabase/functions"), /\.ts$/)];
const wrapperDefs = new Set(WRAPPERS.map((w) => `${w.def}:${w.name}`));
for (const file of codeFiles) {
  const text = read(file), f = rel(file);
  for (const m of text.matchAll(/\.(createSignedUrls?|createSignedUploadUrl)\s*\(/g)) {
    const at = m.index! + m[0].length - 1, where = `${f}:${lineOf(text, at)}`;
    if (m[1] === "createSignedUploadUrl") { judge(where, `${f}:createSignedUploadUrl`, "7200", undefined, text); continue; }
    const expr = callArgs(text, at)[1];
    // A helper's own parameter: allowed only for the helpers on WRAPPERS (their call sites are checked below).
    const enclosing = [...text.slice(0, at).matchAll(/(?:function\s+([A-Za-z_$][\w$]*)\s*\(|([A-Za-z_$][\w$]*)\s*:\s*async\s*\(|const\s+([A-Za-z_$][\w$]*)\s*=\s*async\s*\()/g)].pop();
    const fn = enclosing ? enclosing[1] ?? enclosing[2] ?? enclosing[3] : "";
    if (expr && /^[A-Za-z_$][\w$]*$/.test(expr) && seconds(expr, text) === null && wrapperDefs.has(`${f}:${fn}`)) { console.log(`ok - ${where}: ${fn} passes its caller's duration (checked at its calls)`); continue; }
    judge(where, `${f}:${expr ?? ""}`, expr, undefined, text);
  }
  for (const m of text.matchAll(/\bexpiresIn\s*:\s*([^,}\n]+)/g)) {
    const v = seconds(m[1], text);
    if (v !== null) judge(`${f}:${lineOf(text, m.index!)} (expiresIn)`, `${f}:expiresIn`, m[1], undefined, text);
  }
}
for (const w of WRAPPERS) {
  const defText = (() => { try { return read(join(ROOT, w.def)); } catch { return ""; } })();
  check(defText.length > 0 && new RegExp(`\\b${w.name}\\b`).test(defText), `${w.def}: helper ${w.name} still exists (update WRAPPERS when it moves)`);
  const callFiles = codeFiles.filter((file) => w.calledIn.some((dir) => rel(file) === dir || rel(file).startsWith(`${dir}/`)));
  for (const file of callFiles) {
    const text = read(file), f = rel(file);
    for (const m of text.matchAll(new RegExp(`\\b${w.name}\\s*\\(`, "g"))) {
      const before = text.slice(Math.max(0, m.index! - 40), m.index!);
      if (/(function\s+|async\s+)$/.test(before) || /:\s*$/.test(before) || /\b(export\s+)?(async\s+)?function\s+$/.test(before)) continue;
      const lineText = text.slice(text.lastIndexOf("\n", m.index!) + 1, text.indexOf("\n", m.index!));
      if (/^\s*(\/\/|\*)/.test(lineText) || new RegExp(`\\b${w.name}\\s*\\([^)]*\\)\\s*:\\s*Promise`).test(lineText)) continue;
      const at = m.index! + m[0].length - 1, args = callArgs(text, at);
      if (args.length === 0 && w.fallback === undefined) continue;
      judge(`${f}:${lineOf(text, at)} (${w.name})`, `${f}:${args[w.index] ?? ""}`, args[w.index], w.fallback, text);
    }
  }
}

// STUDENT-BOARD (owner 2026-12-23): a board photo is checked from its own bytes and its hidden details (location, camera, text) are taken out.
{
  const ok = (cond: boolean, name: string) => { if (cond) console.log(`ok - ${name}`); else { failures++; console.error(`not ok - ${name}`); } };
  const has = (b: Uint8Array, text: string) => Buffer.from(b).includes(Buffer.from(text, "latin1"));
  const seg = (marker: number, body: string | number[]) => { const data = typeof body === "string" ? [...Buffer.from(body, "latin1")] : body; return [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data]; };
  const jpeg = Uint8Array.from([0xff, 0xd8, ...seg(0xe0, "JFIF\0\x01\x01"), ...seg(0xe1, "Exif\0\0GPS-LATITUDE-37.8"), ...seg(0xe2, "ICC_PROFILE\0data"), ...seg(0xed, "Photoshop 3.0 IPTC"), ...seg(0xfe, "my phone 0400"),
    ...seg(0xdb, [0, 1, 2]), ...seg(0xda, [0, 1]), 0x11, 0x22, 0xff, 0xd9]);
  const j = cleanPhoto(jpeg);
  ok(j.ok && j.kind === "jpg", "board photo: a JPEG is accepted");
  ok(j.ok && !has(j.bytes, "GPS-LATITUDE") && !has(j.bytes, "Photoshop") && !has(j.bytes, "my phone"), "board photo: JPEG location, IPTC and comment are taken out");
  ok(j.ok && has(j.bytes, "JFIF") && has(j.bytes, "ICC_PROFILE") && j.bytes[j.bytes.length - 1] === 0xd9, "board photo: the JPEG picture and its colours stay");
  const crcless = (type: string, data: string) => { const d = Buffer.from(data, "latin1"); const len = Buffer.alloc(4); len.writeUInt32BE(d.length); return [...len, ...Buffer.from(type, "latin1"), ...d, 0, 0, 0, 0]; };
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...crcless("IHDR", "0123456789abc"), ...crcless("tEXt", "Author\0Secret Name"), ...crcless("eXIf", "GPS"), ...crcless("IDAT", "pixels"), ...crcless("IEND", "")]);
  const pn = cleanPhoto(png);
  ok(pn.ok && pn.kind === "png" && !has(pn.bytes, "Secret Name") && !has(pn.bytes, "eXIf") && has(pn.bytes, "IDAT") && has(pn.bytes, "IEND"), "board photo: PNG text and EXIF chunks are taken out");
  const chunk = (type: string, data: string) => { const d = Buffer.from(data, "latin1"); const len = Buffer.alloc(4); len.writeUInt32LE(d.length); return [...Buffer.from(type, "latin1"), ...len, ...d, ...(d.length % 2 ? [0] : [])]; };
  const body = [...Buffer.from("WEBP", "latin1"), ...chunk("VP8X", "\x0c\0\0\0\0\0\0\0\0\0"), ...chunk("VP8 ", "frame"), ...chunk("EXIF", "GPS here"), ...chunk("XMP ", "<x:creator>Me</x:creator>")];
  const size = Buffer.alloc(4); size.writeUInt32LE(body.length);
  const webp = Uint8Array.from([...Buffer.from("RIFF", "latin1"), ...size, ...body]);
  const w = cleanPhoto(webp);
  ok(w.ok && w.kind === "webp" && !has(w.bytes, "GPS here") && !has(w.bytes, "creator") && has(w.bytes, "VP8 ") && (w.bytes[20] & 0x0c) === 0, "board photo: WebP EXIF and XMP are taken out and their flags cleared");
  ok(w.ok && Buffer.from(w.bytes).readUInt32LE(4) === w.bytes.length - 8, "board photo: the WebP size is corrected");
  ok(photoKind(Buffer.from("<svg onload=alert(1)>", "latin1")) === null && !cleanPhoto(Buffer.from("GIF89a....", "latin1")).ok, "board photo: anything but JPEG, PNG or WebP is refused, whatever its name");
  ok(!cleanPhoto(new Uint8Array(5 * 1024 * 1024 + 1).fill(0xff)).ok, "board photo: a photo over 5 MB is refused");
  ok(!cleanPhoto(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])).ok, "board photo: a broken JPEG is refused, not stored");
}

if (failures) { console.error(`\n${failures} storage exposure check(s) failed.`); process.exit(1); }
console.log("\nStorage exposure: no unexpected public bucket and no signed link longer than 10 minutes.");
