// MULTI-TENANT (owner 2026-12-31): the three agency documents shipped with the site (F04, F05, P06) are the first organisation's own files.
// This makes the neutral copy of each for every other organisation: its words, logo, watermark, links and file details are taken out of the PDF
// (not covered), and each removed line is listed in supabase/functions/_shared/agent-blank-lines.ts with a token where a detail stood; the
// installer prints the organisation's own details there. Run again when one of the three files changes: node scripts/multi-tenant/neutral-blanks.mjs
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString, decodePDFRawStream } from "pdf-lib";

const DOCS = { form: ["agent_application_form", [/^\/Im[012]$/]], referee: ["agent_referee_check_form", [/^\/Im[012]$/]], agreement: ["agent_agreement", [/^\/Im[0-3]$/]] };
const OWN = /skyline|\bslit\b|slit\.edu|indo ?pacific|45989|04114|king st|melbourne|9125|643 760|state of victoria|hardik|dhaval/i;
/** The first organisation's details, longest first, and what stands for them. */
const TOKENS = [
  [/INDOPACIFIC GLOBAL PTY LTD T\/A SKYLINE INSTITUTE OF TECHNOLOGY/g, "{trading}"],
  [/\(Level 8, 310 King Street in the State of Victoria Australia/g, "({address}"],
  [/Level 8, 310 King Street,? Melbourne,? (Victoria|VIC),? 3000/g, "{address}"],
  [/^Level 8, 310 King Street$/g, "{address1}"], [/^Melbourne VIC [–-] ?3000$/g, "{address2}"],
  [/Skyline Institute Pty Ltd|INDOPACIFIC GLOBAL PTY LTD/g, "{legal}"], [/SKYLINE INSTITUTE OF TECHNOLOGY/g, "{NAME}"], [/Skyline Institute of Technology/g, "{name}"],
  [/20 643 760 721/g, "{abn}"], [/04114B/g, "{cricos}"], [/45989 ?(?=CRICOS)/g, "{rto} "], [/45989/g, "{rto}"],
  [/the State of Victoria/g, "{state}"], [/State of Victoria/g, "{state}"],
  [/[A-Za-z]+@slit\.edu\.au/g, "{email}"], [/https:\/\/slit\.edu\.au\/?/g, "{website}"],
  [/(\+61 3|03) 9125 1661/g, "{phone}"], [/Hardik Amin|Dhaval Patel/g, "{short}"], [/\bSLIT\b/g, "{short}"],
];

/** The operators of a content stream: [start, end, operator, operands]. */
function operators(s) {
  const out = []; let i = 0, args = [], start = -1;
  const ws = /[\s\0]/, delim = /[\s\0()<>[\]{}/%]/;
  const value = () => {
    const c = s[i];
    if (c === "(") { let d = 0; const a = i; do { if (s[i] === "\\") i++; else if (s[i] === "(") d++; else if (s[i] === ")") d--; i++; } while (d); return s.slice(a, i); }
    if (c === "<" && s[i + 1] !== "<") { const a = i; i = s.indexOf(">", i) + 1; return s.slice(a, i); }
    if (c === "<") { const a = i; i += 2; while (s.slice(i, i + 2) !== ">>") { if (ws.test(s[i])) i++; else value(); } i += 2; return s.slice(a, i); }
    if (c === "[") { const a = i; i++; while (s[i] !== "]") { if (ws.test(s[i])) i++; else value(); } i++; return s.slice(a, i); }
    const a = i; i++; while (i < s.length && !delim.test(s[i])) i++; return s.slice(a, i);
  };
  while (i < s.length) {
    if (ws.test(s[i])) { i++; continue; }
    if (s[i] === "%") { while (i < s.length && !/[\r\n]/.test(s[i])) i++; continue; }
    if (start < 0) start = i;
    const v = value();
    if (/^[A-Za-z'"*][A-Za-z0-9*'"]*$/.test(v) && !["true", "false", "null"].includes(v)) {
      if (v === "BI") throw new Error("inline pictures are not handled");
      out.push([start, i, v, args]); args = []; start = -1;
    } else args.push(v);
  }
  return out;
}
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

/** The lines of a page that name the first organisation, as groups of words standing together. */
async function ownLines(doc, number) {
  const page = await doc.getPage(number);
  await page.getOperatorList();
  const rows = [];
  for (const it of (await page.getTextContent()).items) {
    if (!it.str) continue;
    const [x, y] = [it.transform[4], it.transform[5]], size = Math.hypot(it.transform[2], it.transform[3]);
    let row = rows.find((r) => Math.abs(r.y - y) < 1.2); if (!row) rows.push(row = { y, items: [] });
    row.items.push({ x, w: it.width, s: it.str, size, font: it.fontName });
  }
  const found = [];
  for (const row of rows) {
    const items = row.items.sort((a, b) => a.x - b.x), groups = [];
    for (const it of items) { if (!it.s.trim()) { const g = groups.at(-1); if (g && it.x < g.end + 1) g.end = Math.max(g.end, it.x + it.w); continue; } const g = groups.at(-1), mark = /^[Ø•▪§]$/.test(it.s.trim()) || (g && g.items.map((o) => o.s).join("").trim() === "Email Contact"); // a list mark stays; the same words printed twice are two groups
      if (g && !g.mark && !mark && it.x - g.end < 13 && it.x > g.end - 6) { g.items.push(it); g.end = Math.max(g.end, it.x + it.w); } else groups.push({ x: it.x, end: it.x + it.w, items: [it], mark: mark && it.s.trim().length < 2 }); }
    groups.forEach((g, k) => {
      let t = "", end = null; for (const it of g.items) { if (end !== null && it.x - end > 0.9 && !/\s$/.test(t) && !/^\s/.test(it.s)) t += " "; t += it.s; end = it.x + it.w; }
      t = t.replace(/\s+/g, " ").trim();
      const long = g.items.reduce((a, b) => (a.s.length > b.s.length ? a : b)), font = page.commonObjs.get(long.font);
      g.text = t; g.size = long.size; g.bold = /bold|black/i.test(font?.name ?? "") || font?.bold === true; g.y = row.y; g.next = groups.slice(k + 1).find((o) => o.x > g.end)?.x ?? null; g.again = groups.slice(0, k).some((o) => o.text === t);
    });
    found.push(...groups);
  }
  // a name broken over two lines: "... for the Skyline" / "Institute of Technology ..."
  const all = found.sort((a, b) => b.y - a.y);
  all.forEach((g) => { if (/Skyline$/.test(g.text)) { const n = all.find((o) => o.y < g.y && g.y - o.y < 20 && /^Institute of Technology/.test(o.text)); if (n) { g.text = g.text.replace(/Skyline$/, "Skyline Institute of Technology"); if (/^Institute of Technology,/.test(n.text)) g.text += ","; n.text = n.text.replace(/^Institute of Technology,? ?/, ""); n.hit = true; } } });
  return all.filter((g) => g.hit || OWN.test(g.text));
}

const lines = {}, sums = {};
for (const [which, [file, pictures]] of Object.entries(DOCS)) {
  const bytes = readFileSync(`public/templates/${file}_template_blank.pdf`);
  const view = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, fontExtraProperties: true }).promise;
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  lines[which] = [];
  for (const [index, page] of pdf.getPages().entries()) {
    const own = await ownLines(view, index + 1);
    const contents = page.node.Contents(), parts = contents instanceof PDFArray ? contents.asArray().map((r) => pdf.context.lookup(r)) : [contents];
    const s = parts.map((p) => Buffer.from(p instanceof PDFRawStream ? decodePDFRawStream(p).decode() : p.getUnencodedContents?.() ?? p.getContents()).toString("latin1")).join("\n");
    let ctm = [1, 0, 0, 1, 0, 0], tm = ctm, line = ctm, leading = 0, box = null, path = null; const saved = [], cut = [];
    const inOwn = (x, y, dy = 1.5) => own.some((g) => Math.abs(g.y - y) < dy && x >= g.x - 2.5 && x <= g.end + 1);
    const move = (x, y) => { line = mul([1, 0, 0, 1, x, y], line); tm = line; };
    for (const [a, b, op, args] of operators(s)) {
      const n = args.map(Number);
      if (op === "q") saved.push(ctm); else if (op === "Q") ctm = saved.pop() ?? ctm; else if (op === "cm") ctm = mul(n, ctm);
      else if (op === "BT") tm = line = [1, 0, 0, 1, 0, 0]; else if (op === "Tm") tm = line = n; else if (op === "TL") leading = n[0];
      else if (op === "Td") move(n[0], n[1]); else if (op === "TD") { leading = -n[1]; move(n[0], n[1]); } else if (op === "T*") move(0, -leading);
      else if (op === "Tj" || op === "TJ") { const at = mul(tm, ctm); if (inOwn(at[4], at[5])) cut.push([a, b]); }
      else if (op === "'" || op === '"') throw new Error(`operator ${op} is not handled`);
      else if (op === "re") { const p = mul([1, 0, 0, 1, n[0], n[1]], ctm); box = Math.abs(n[3]) < 1.3 && own.some((g) => g.y - p[5] > 0 && g.y - p[5] < 3.2 && p[4] >= g.x - 1 && p[4] + n[2] <= g.end + 2) ? [a, b] : null; if (box) cut.push(box); }
      // an underline drawn as a shape goes with its words
      else if (op === "m") { const p = mul([1, 0, 0, 1, n[0], n[1]], ctm); path = path ?? { a, x: [], y: [] }; path.x.push(p[4]); path.y.push(p[5]); }
      else if (op === "l" && path) { const p = mul([1, 0, 0, 1, n[0], n[1]], ctm); path.x.push(p[4]); path.y.push(p[5]); }
      else if (/^([fFBSsn]|f\*|B\*|b|b\*|W|W\*)$/.test(op)) {
        if (path && /^(f|f\*|S|s)$/.test(op)) { const [x0, x1, y0, y1] = [Math.min(...path.x), Math.max(...path.x), Math.min(...path.y), Math.max(...path.y)]; if (y1 - y0 < 1.3 && own.some((g) => g.y - y1 > -0.5 && g.y - y0 < 3.2 && x0 >= g.x - 1 && x1 <= g.end + 2)) cut.push([path.a, b]); }
        path = null;
      }
      else if (op === "Do" && pictures.some((r) => r.test(args[0]))) cut.push([a, b]);
      // words kept beside the text for screen readers
      else if (op === "BDC" && /ActualText|\/Alt/.test(args.join(" "))) cut.push([a, b, "/Span BMC"]);
    }
    let out = "", at = 0; for (const [a, b, by = ""] of cut) { out += s.slice(at, a) + by; at = b; } out += s.slice(at);
    page.node.set(PDFName.of("Contents"), pdf.context.register(pdf.context.flateStream(Uint8Array.from(Buffer.from(out, "latin1")))));
    // the page has its own list of pictures from here on: the first organisation's are not in the file any more
    const res = page.node.Resources().clone(); page.node.set(PDFName.of("Resources"), res);
    const kept = res.lookup(PDFName.of("XObject"), PDFDict).clone(); for (const k of kept.keys()) if (pictures.some((r) => r.test(k.toString()))) kept.delete(k); res.set(PDFName.of("XObject"), kept);
    const annots = page.node.Annots();
    if (annots) for (let k = annots.size() - 1; k >= 0; k--) if (annots.lookup(k, PDFDict).get(PDFName.of("Subtype")) === PDFName.of("Link")) annots.remove(k);
    for (const k of ["StructParents", "Metadata", "PieceInfo", "Thumb"]) page.node.delete(PDFName.of(k));
    for (const g of own) {
      let t = g.text; for (const [r, by] of TOKENS) t = t.replace(r, by);
      if (OWN.test(t)) throw new Error(`${which} page ${index + 1}: "${t}" still names the first organisation`);
      if (g.again) continue;
      t = t.replace(/:\{/g, ": {");
      const right = g.next !== null ? g.next - 6 : which === "form" && index === 0 && g.x < 100 ? 353 : 559; // the F04's questions stand in a column
      // how it stood: 1 = as wide as its paragraph, 2 = against the right margin (the address at the top), 3 = in the middle of the page
      const as = g.y > 760 && g.x > 400 ? 2 : g.x > 150 && g.y < 65 ? 3 : g.end > 545 && g.x < 120 ? 1 : 0;
      if (t) lines[which].push([index + 1, as === 2 ? 392 : as === 3 ? 40 : +g.x.toFixed(1), +g.y.toFixed(1), as === 2 ? 168 : as === 3 ? 515 : +Math.max(g.end - g.x, right - g.x).toFixed(1), +g.size.toFixed(1), g.bold ? 1 : 0, as, t]);
    }
  }
  for (const k of ["StructTreeRoot", "MarkInfo", "Metadata", "Outlines", "PieceInfo", "Names", "OpenAction", "AA", "PageLabels", "Dests"]) pdf.catalog.delete(PDFName.of(k));
  const info = pdf.context.lookup(pdf.context.trailerInfo.Info); if (info instanceof PDFDict) for (const k of info.keys()) info.delete(k);
  // what nothing points to any more leaves the file
  const reached = new Set(), walk = [pdf.context.trailerInfo.Root, pdf.context.trailerInfo.Info];
  while (walk.length) { const o = walk.pop(); if (o instanceof PDFRef) { if (reached.has(o)) continue; reached.add(o); walk.push(pdf.context.lookup(o)); } else if (o instanceof PDFDict) walk.push(...o.values()); else if (o instanceof PDFArray) walk.push(...o.asArray()); else if (o?.dict) walk.push(o.dict); }
  for (const [ref, o] of pdf.context.enumerateIndirectObjects()) {
    if (!reached.has(ref)) { pdf.context.delete(ref); continue; }
    // a box's description is said neutrally; its own name stays (the installer finds the boxes by name, and they leave the file with it)
    const look = (d) => { for (const [k, v] of d.entries()) {
      if ((v instanceof PDFString || v instanceof PDFHexString) && k !== PDFName.of("T") && OWN.test(v.decodeText())) {
        if (k !== PDFName.of("TU")) throw new Error(`${which}: ${k} says "${v.decodeText()}"`);
        d.set(k, PDFHexString.fromText(v.decodeText().replace(/skyline institute of technology|\bslit\b|skyline/gi, "the college")));
      }
      if (v instanceof PDFDict) look(v);
    } };
    if (o instanceof PDFDict) look(o);
  }
  const made = await pdf.save({ useObjectStreams: true, updateFieldAppearances: false });
  writeFileSync(`public/templates/${file}_neutral.pdf`, made);
  sums[which] = createHash("sha256").update(made).digest("hex");
  console.log(which, lines[which].length, "lines,", made.length, "bytes");
}
writeFileSync("supabase/functions/_shared/agent-blank-lines.ts", `// Made by scripts/multi-tenant/neutral-blanks.mjs: do not edit. What stood in the neutral agency documents, with a token for each detail of the organisation.
/** The checksum of each neutral document in public/templates. */
export const NEUTRAL_SHA256: Readonly<Record<string, string>> = ${JSON.stringify(sums)};
/** [page, x, baseline, room, size, bold, how it stands (0 left, 1 as wide as its paragraph, 2 right, 3 middle), words] in points from the page's bottom left. */
export type BlankLine = readonly [number, number, number, number, number, number, number, string];
export const BLANK_LINES: Readonly<Record<string, readonly BlankLine[]>> = {
${Object.entries(lines).map(([k, v]) => `  ${k}: [\n${v.map((l) => `    ${JSON.stringify(l)},`).join("\n")}\n  ],`).join("\n")}
};
`);
