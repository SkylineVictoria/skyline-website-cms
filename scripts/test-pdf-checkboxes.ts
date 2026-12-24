// PDF-CHECKBOXES (2026-12-16): every PDF generator draws its tick boxes and Yes / No choices with the ONE shared vector helper
// (supabase/functions/_shared/pdf-checkbox.ts, re-exported by src/lib/pdfCheckbox.ts): a square of lines, a tick of two lines inside it,
// never a "☐" / "☑" / "☒" / "✓" glyph, "[X]" text or a "?" fallback. Each case renders a PDF offline, then reads the saved file's
// content streams back (a small operator interpreter: q / Q / cm, m / l / h / re and the paint operators) and checks the geometry.
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { createJiti } from "jiti";

const load = createJiti(import.meta.url, { alias: { "@": path.resolve("src") } });
const lib = await load.import<typeof import("pdf-lib")>("pdf-lib");
const { PDFDocument, PDFArray, PDFRawStream, StandardFonts, decodePDFRawStream } = lib;
const helper = await load.import<typeof import("../src/lib/pdfCheckbox.ts")>("../src/lib/pdfCheckbox.ts");
const stamp = await load.import<typeof import("../src/lib/assessment/pdfTemplate/stamp.ts")>("../src/lib/assessment/pdfTemplate/stamp.ts");
const docPdf = await load.import<typeof import("../supabase/functions/_shared/document-pdf.ts")>("../supabase/functions/_shared/document-pdf.ts");
const layout = await load.import<typeof import("../supabase/functions/_shared/notification/pdf-layout.ts")>("../supabase/functions/_shared/notification/pdf-layout.ts");
const signing = await load.import<typeof import("../supabase/functions/_shared/signing-pdf.ts")>("../supabase/functions/_shared/signing-pdf.ts");
const appForm = await load.import<typeof import("../supabase/functions/_shared/notification/application-form.ts")>("../supabase/functions/_shared/notification/application-form.ts");
const induction = await load.import<typeof import("../src/lib/inductionPdf.ts")>("../src/lib/inductionPdf.ts");

/* ------------------------------------------------------------- what pdf-lib was asked to print as text */
const texts: string[] = [];
const proto = lib.PDFPage.prototype as unknown as { drawText: (text: string, ...rest: unknown[]) => void };
const original = proto.drawText;
proto.drawText = function (text: string, ...rest: unknown[]) { texts.push(text); return original.call(this, text, ...rest); };
const GLYPHS = /[☐☑☒✓✔✗✘□■]/;
function assertNoGlyphText(from: number) {
  const drawn = texts.slice(from);
  for (const t of drawn) {
    assert.ok(!GLYPHS.test(t), `a box was printed as a character: ${JSON.stringify(t)}`);
    assert.ok(!t.includes("?"), `a "?" fallback was printed: ${JSON.stringify(t)}`);
    assert.ok(!/\[\s*[xX]?\s*\]/.test(t), `a box was printed as "[X]" text: ${JSON.stringify(t)}`);
  }
}

/* ------------------------------------------------------------- content stream geometry */
interface Sq { page: number; x: number; y: number; w: number; h: number }
interface Seg { page: number; x1: number; y1: number; x2: number; y2: number }
type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
const apply = (m: M, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

function tokens(src: string): string[] {
  const out: string[] = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "%") { while (i < src.length && src[i] !== "\n" && src[i] !== "\r") i++; continue; }
    if (c === "(") { let depth = 0, j = i; for (; j < src.length; j++) { if (src[j] === "\\") { j++; continue; } if (src[j] === "(") depth++; else if (src[j] === ")" && --depth === 0) break; } out.push(src.slice(i, j + 1)); i = j + 1; continue; }
    if (c === "<" && src[i + 1] === "<") { out.push("<<"); i += 2; continue; }
    if (c === ">" && src[i + 1] === ">") { out.push(">>"); i += 2; continue; }
    if (c === "<") { const j = src.indexOf(">", i); out.push(src.slice(i, j + 1)); i = j + 1; continue; }
    if (c === "[" || c === "]" || c === "{" || c === "}") { out.push(c); i++; continue; }
    let j = i + 1; while (j < src.length && !/[\s()<>[\]{}/%]/.test(src[j])) j++;
    out.push(src.slice(i, j)); i = j;
  }
  return out;
}

async function geometry(bytes: Uint8Array): Promise<{ squares: Sq[]; lines: Seg[] }> {
  const doc = await PDFDocument.load(bytes);
  const squares: Sq[] = [], lines: Seg[] = [];
  doc.getPages().forEach((page, index) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
    const src = streams.map((s) => (s instanceof PDFRawStream ? new TextDecoder("latin1").decode(decodePDFRawStream(s).decode()) : "")).join("\n");
    let ctm: M = [1, 0, 0, 1, 0, 0]; const stack: M[] = [];
    let path: { x: number; y: number }[][] = []; let ops: string[] = [];
    for (const t of tokens(src)) {
      if (/^[-+.\d]/.test(t) || t.startsWith("/") || t.startsWith("(") || t.startsWith("<") || t === "[" || t === "]") { ops.push(t); continue; }
      const n = ops.map(Number);
      switch (t) {
        case "q": stack.push(ctm); break;
        case "Q": ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]; break;
        case "cm": ctm = mul(n.slice(-6) as M, ctm); break;
        case "m": path.push([apply(ctm, n[0], n[1])]); break;
        case "l": path[path.length - 1]?.push(apply(ctm, n[0], n[1])); break;
        case "re": { const [x, y, w, h] = n; path.push([apply(ctm, x, y), apply(ctm, x, y + h), apply(ctm, x + w, y + h), apply(ctm, x + w, y)]); break; }
        case "S": case "s": case "B": case "B*": case "b": case "b*": case "f": case "F": case "f*": {
          for (const p of path) {
            if (p.length === 2) lines.push({ page: index + 1, x1: p[0].x, y1: p[0].y, x2: p[1].x, y2: p[1].y });
            else if (p.length >= 4) {
              const xs = p.map((v) => v.x), ys = p.map((v) => v.y);
              const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
              if (w > 0 && Math.abs(w - h) < 0.01) squares.push({ page: index + 1, x, y, w, h });
            }
          }
          path = []; break;
        }
        case "n": path = []; break;
      }
      ops = [];
    }
  });
  return { squares, lines };
}
const inside = (l: Seg, s: Sq) => l.page === s.page && [l.x1, l.x2].every((x) => x >= s.x - 0.01 && x <= s.x + s.w + 0.01) && [l.y1, l.y2].every((y) => y >= s.y - 0.01 && y <= s.y + s.h + 0.01);
const ticksIn = (g: { lines: Seg[] }, s: Sq) => g.lines.filter((l) => inside(l, s)).length;
/** The small squares (tick boxes, not table cells), in reading order. */
const boxes = (g: { squares: Sq[] }) => g.squares.filter((s) => s.w < 16).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
const near = (a: number, b: number, tol = 0.05) => Math.abs(a - b) <= tol;

/* ------------------------------------------------------------- the cases */
test("helper: drawCheckbox draws a square at the given corner; the checked one has the two tick lines inside it, the empty one none", async () => {
  const doc = await PDFDocument.create(); const page = doc.addPage([595.28, 841.89]);
  const from = texts.length;
  helper.drawCheckbox(page, { x: 100, y: 700, size: 10, checked: true });
  helper.drawCheckbox(page, { x: 200, y: 700, size: 10, checked: false });
  const g = await geometry(await doc.save());
  const [on, off] = boxes(g);
  assert.ok(on && near(on.x, 100) && near(on.y, 700) && near(on.w, 10), `checked square at (100, 700) size 10, got ${JSON.stringify(on)}`);
  assert.ok(off && near(off.x, 200) && near(off.y, 700) && near(off.w, 10), `empty square at (200, 700) size 10, got ${JSON.stringify(off)}`);
  assert.equal(ticksIn(g, on), 2);
  assert.equal(ticksIn(g, off), 0);
  assert.equal(g.lines.length, 2, "no line outside the boxes");
  assertNoGlyphText(from);
});

test("helper: drawYesNo prints Yes / No as text with a box each on the baseline, only the chosen one ticked", async () => {
  for (const value of [true, false, null] as const) {
    const doc = await PDFDocument.create(); const page = doc.addPage([595.28, 841.89]); const font = await doc.embedFont(StandardFonts.Helvetica);
    const from = texts.length;
    helper.drawYesNo(page, { x: 72, y: 600, value, font, fontSize: 10 });
    const g = await geometry(await doc.save());
    const [yes, no] = boxes(g);
    assert.ok(yes && no && yes.x < no.x, "two boxes, Yes first");
    for (const b of [yes, no]) assert.ok(b.y < 600 && b.y + b.h > 600 && b.y + b.h <= 600 + 10 * 0.75, "box sits on the baseline, below the cap height");
    assert.equal(ticksIn(g, yes), value === true ? 2 : 0, `Yes ticked when ${value}`);
    assert.equal(ticksIn(g, no), value === false ? 2 : 0, `No ticked when ${value}`);
    assert.deepEqual(texts.slice(from), ["Yes", "No"]);
  }
});

test("assessment workbook (stamp.ts): drawBox is the shared empty box; office-use ticks are box + tick in their field", async () => {
  const doc = await PDFDocument.create(); const page = doc.addPage([595.28, 841.89]);
  assert.equal(stamp.drawBox(page, { x: 300, y: 400, w: 9, h: 9 }), true);
  const g1 = await geometry(await doc.save());
  const [box] = boxes(g1);
  assert.ok(box && near(box.x, 300) && near(box.y, 400) && near(box.w, 9));
  assert.equal(ticksIn(g1, box), 0);
  const from = texts.length;
  const out = await stamp.stampOfficeUse(await doc.save(), [{ id: "t", page: 1, x: 100 / 595.28, y: (841.89 - 510) / 841.89, w: 10 / 595.28, h: 10 / 841.89, key: "initial_tick" }], { initials: "AB", date: "16/12/2026" });
  const g2 = await geometry(out.bytes);
  const ticked = boxes(g2).find((s) => near(s.x, 100, 0.1) && near(s.y, 500, 0.1));
  assert.ok(ticked, "the office-use tick box is in its field");
  assert.equal(ticksIn(g2, ticked!), 2);
  assertNoGlyphText(from);
});

test("document engine (letters, offer letter, induction, application form): ☑ / ☐ / ☒ become vector boxes, never glyphs", async () => {
  const from = texts.length;
  const r = await docPdf.buildDocumentPdf({ title: "t", body: "<p>☑ Offer ACCEPTED</p><p>☐ Offer DECLINED</p><p>☒ Withdrawn</p><p>Done ✓</p>", values: {}, brackets: false, images: {} });
  assert.equal(r.unsupported, null);
  assert.deepEqual(r.boxes.map((b) => b.shape), ["box-tick", "box", "box-cross"]);
  const g = await geometry(r.bytes);
  const sq = (b: (typeof r.boxes)[number]) => ({ page: b.page, x: b.x * docPdf.DOC_PAGE_W, y: docPdf.DOC_PAGE_H - (b.y + b.h) * docPdf.DOC_PAGE_H, w: b.w * docPdf.DOC_PAGE_W, h: b.h * docPdf.DOC_PAGE_H });
  for (const b of r.boxes) {
    const s = sq(b);
    assert.ok(g.squares.some((q) => q.page === s.page && near(q.x, s.x) && near(q.y, s.y) && near(q.w, s.w)), `a square is drawn where the ${b.shape} is placed`);
    assert.equal(ticksIn(g, s), b.shape === "box" ? 0 : 2, `${b.shape} lines inside its square`);
  }
  assertNoGlyphText(from);
});

test("application PDF (pdf-layout.ts check paragraphs): a ticked choice is the shared box with the tick inside, on the text line", async () => {
  const writer = await layout.PdfWriter.create("Application", { primary: [0.92, 0.4, 0.1], tint: [0.99, 0.94, 0.92] });
  const from = texts.length;
  writer.section("Consent", [{ label: "Terms", paras: [{ spans: [{ text: "I agree to the terms" }], check: true }] }]);
  const g = await geometry(await writer.save());
  const ticked = boxes(g).filter((s) => ticksIn(g, s) === 2);
  assert.equal(ticked.length, 1, "one ticked box");
  assertNoGlyphText(from);
});

test("signed documents (signing-pdf.ts): a ticked checkbox field gets the shared tick inside its box; an unticked one nothing", async () => {
  const blank = await PDFDocument.create(); blank.addPage([595.28, 841.89]);
  const original = await blank.save();
  const field = (value: string, x: number) => ({ recipient_id: null, type: "checkbox", page: 1, x: x / 595.28, y: (841.89 - 310) / 841.89, w: 10 / 595.28, h: 10 / 841.89, value, done: true });
  const out = await signing.stampDocument(original, { reference: "T-1", title: "Test", fields: [field("true", 100), field("false", 200)], recipients: [] });
  const g = await geometry(out);
  assert.equal(ticksIn(g, { page: 1, x: 100, y: 300, w: 10, h: 10 }), 2);
  assert.equal(ticksIn(g, { page: 1, x: 200, y: 300, w: 10, h: 10 }), 0);
});

test("application form template: answers and declarations print the shared ticked box (no \"X\" cell, no \"Yes:\" prefix)", async () => {
  const data = appForm.sampleApplicationFormData();
  const body = appForm.declarationsHtml(data.signed);
  assert.ok(!/<strong>X<\/strong>/.test(body) && body.includes("☑"));
  const from = texts.length;
  const bytes = await appForm.buildApplicationFormPdf(appForm.DEFAULT_APPLICATION_FORM_TEMPLATE, data);
  const g = await geometry(bytes);
  const ticked = boxes(g).filter((s) => ticksIn(g, s) === 2);
  assert.ok(ticked.length >= data.signed!.declarations.length, `a ticked box per declaration (${ticked.length})`);
  assertNoGlyphText(from);
  assert.ok(!texts.slice(from).some((t) => t.trim() === "X" || t.startsWith("Yes: ")));
});

test("induction PDF: the checklist's Yes / No columns, the confirmation and the media consent Yes / No are vector boxes", async () => {
  const content = {
    instructionTitle: "Induction", afterSteps: [], importantInfo: [], checklistTitle: "Checklist",
    topics: [{ key: "a", label: "Campus tour" }, { key: "b", label: "Policies" }], checklistConfirm: "I confirm", checklistDeclaration: "Declared",
    enrolmentTitle: "Enrolment", enrolmentDeclaration: "True", mediaFormTitle: "Media", cctvTitle: "CCTV", cctvIntro: "Intro", cctvPoints: [], cctvStatement: "Statement",
    consentTitle: "Consent", consentIntro: "Intro", consentChoices: [{ key: "publications" as const, label: "Publications" }, { key: "events" as const, label: "Events" }], consentNote: "", consentWithdrawal: "Withdraw", footerLabel: "INDUCTION",
  };
  const pages = induction.inductionPages({
    form: { template: { version: 1, content, headerHtml: null, footerHtml: null }, letterValues: {}, details: induction.SAMPLE_DETAILS, initials: "SS", domestic: false },
    signedOn: "2026-12-16", signature: "", oshc: { provider: null, policyNumber: null, expiry: null }, media: { publications: true, events: false },
  });
  for (const html of pages) assert.ok(!/\[\s*X?\s*\]/.test(html), "no [X] / [  ] text boxes");
  const from = texts.length;
  const shapes: string[] = [];
  for (const body of [pages[1], pages[3]]) {
    const r = await docPdf.buildDocumentPdf({ title: "Induction", body, values: {}, brackets: false, images: {} });
    assert.equal(r.unsupported, null);
    const g = await geometry(r.bytes);
    for (const b of r.boxes) {
      const s = { page: b.page, x: b.x * docPdf.DOC_PAGE_W, y: docPdf.DOC_PAGE_H - (b.y + b.h) * docPdf.DOC_PAGE_H, w: b.w * docPdf.DOC_PAGE_W, h: b.h * docPdf.DOC_PAGE_H };
      assert.equal(ticksIn(g, s), b.shape === "box-tick" ? 2 : 0);
      shapes.push(b.shape);
    }
  }
  // checklist: per topic Yes ticked + No empty, then the confirmation; consent: publications Yes ticked / No empty, events Yes empty / No ticked
  assert.deepEqual(shapes, ["box-tick", "box", "box-tick", "box", "box-tick", "box-tick", "box", "box", "box-tick"]);
  assertNoGlyphText(from);
});

/* ------------------------------------------------------------- DYNAMIC-DOCUMENTS: the fields of a document version */
process.env.VITE_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1"; process.env.VITE_PUBLIC_SUPABASE_ANON_KEY ??= "x";
const df = await load.import<typeof import("../supabase/functions/_shared/document-form.ts")>("../supabase/functions/_shared/document-form.ts");
const dr = await load.import<typeof import("../supabase/functions/_shared/document-read.ts")>("../supabase/functions/_shared/document-read.ts");
const F = (key: string, label: string, type: string, o: object = {}) => ({ key, label, type, required: false, step: "study", by: "student", ...o }) as import("../supabase/functions/_shared/document-form.ts").AddedField;
const NOW = [{ name: "mobile", label: "Mobile", type: "text", required: true }, { name: "dob", label: "Date of Birth", type: "date", required: true }, { name: "last_name", label: "Surname", type: "text", required: true },
  { name: "x_size", label: "Shirt size", type: "text", required: false }, { name: "hear_about", label: "How did you hear about us?", type: "choice", required: true }] as import("../supabase/functions/_shared/document-form.ts").CurrentField[];

test("DYNAMIC-DOCUMENTS compare: same, new, removed, renamed, type, required and wording changed; a doubtful pair is asked", () => {
  const same = NOW.map((c) => ({ label: c.label, type: c.type, required: c.required }));
  assert.ok(df.compareForm(NOW, same).every((r) => r.kinds.join() === "same"));
  const rows = df.compareForm(NOW, [{ label: "Phone number", type: "text", required: true }, { label: "DOB", type: "text", required: true }, { label: "Family name", type: "text", help: "As in the passport" }, { label: "T shirt size", type: "number", matches: "x_size", sure: false }, { label: "Own laptop", type: "yes_no" }]);
  const of = (name: string) => rows.find((r) => r.current?.name === name)!.kinds.join();
  assert.equal(of("mobile"), "renamed"); assert.equal(of("dob"), "renamed,type"); assert.equal(of("last_name"), "renamed,wording"); assert.equal(of("x_size"), "unsure"); assert.equal(of("hear_about"), "removed");
  // two phone questions: the renamed one is not swapped with the one that has those words already
  const two = [NOW[0], { ...NOW[0], name: "agent_phone", label: "Phone Number" }];
  const phones = df.compareForm(two, [{ label: "Phone number", type: "text", matches: "mobile", sure: true }, { label: "Phone Number", type: "text", matches: "agent_phone", sure: true }]);
  assert.deepEqual(phones.map((r) => [r.current!.name, r.kinds.join()]), [["mobile", "renamed"], ["agent_phone", "same"]]);
  assert.deepEqual(rows.filter((r) => r.kinds[0] === "new").map((r) => r.read!.label), ["Own laptop"]);
});

test("DYNAMIC-DOCUMENTS the AI's answer is checked: made-up matches, types and steps are dropped; a filled document and a missing tick are refused", async () => {
  const body = { blank: true, text: "ZZ made-up blank form with enough text", current: NOW, steps: [{ id: "study", label: "Study" }], who: ["student"] };
  const read = await dr.readDocument(body, () => Promise.resolve('Here: {"filled":false,"fields":[{"label":"Laptop?*","type":"choice","choices":["Yes","No"],"matches":"nothing","step":"fees","by":"staff"},{"label":"Laptop?","type":"text"},{"label":"","type":"text"}]}'));
  assert.equal(read.fields.length, 1); assert.deepEqual([read.fields[0].type, read.fields[0].matches, read.fields[0].step, read.fields[0].by], ["yes_no", null, "study", "student"]);
  await assert.rejects(dr.readDocument(body, () => Promise.resolve('{"filled":true,"fields":[]}')), /Use the blank one/);
  await assert.rejects(dr.readDocument({ ...body, blank: false }, () => Promise.resolve("{}")), /blank/);
  await assert.rejects(dr.readDocument(body, () => Promise.resolve("sorry")), /by hand/);
});

test("DYNAMIC-DOCUMENTS two editors: my changes go on top of theirs; what both changed is named; undo puts a question back", () => {
  const base = { removed: [], changed: {}, added: [F("x_a", "A", "text")] };
  const mine = df.changeField(df.removeField(base, "hear_about"), "x_a", { label: "Mine" }), theirs = df.changeField({ ...base, added: [...base.added, F("x_b", "B", "date")] }, "x_a", { required: true });
  const m = df.mergeForms(base, mine, theirs);
  assert.deepEqual(m.form.added.map((f) => f.label), ["Mine", "B"]); assert.deepEqual(m.form.removed, ["hear_about"]); assert.deepEqual(m.both, ["x_a"]);
  assert.deepEqual(df.resetField(m.form, base, "hear_about").removed, []);
  assert.equal(df.isMajor(df.describeChange(base, df.changeField(base, "x_a", { label: "B" }), String)), false); assert.equal(df.isMajor(df.describeChange(base, theirs, String)), true);
});

test("DYNAMIC-DOCUMENTS the details a document keeps are the same list on the screen and in the database", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync("supabase/migrations/20261225150000_dynamic_documents.sql", "utf8");
  for (const [words, why] of df.DETAIL_REASONS) assert.ok(sql.includes(`~ '${words}' then '${why}'`), why);
  assert.equal(df.detailReason("{{institute.name}}"), ""); assert.equal(df.detailReason("[Weather]"), ""); assert.notEqual(df.detailReason("[Course]"), "");
});

test("DYNAMIC-DOCUMENTS the printed form: unchanged without field changes; a new field prints whole in its section, a removed one does not", async () => {
  const sample = appForm.sampleApplicationFormData(), snap = sample.snapshot as { values: Record<string, unknown> };
  const html = (form: unknown, values: object = {}) => appForm.answersHtml({ ...sample, snapshot: { ...snap, values: { ...snap.values, hear_about: "Agent", ...values }, form: { fields: form } } });
  assert.equal(html(null), appForm.answersHtml({ ...sample, snapshot: { ...snap, values: { ...snap.values, hear_about: "Agent" } } }));
  const long = "Zz words. ".repeat(398) + "The very end";
  const out = html({ removed: ["hear_about"], changed: {}, added: [F("x_laptop", "Own laptop?", "yes_no"), F("x_story", "Your story", "long_text")] }, { x_laptop: "Yes", x_story: long });
  assert.match(out, /Own laptop\?/); assert.match(out, /The very end/); assert.doesNotMatch(out, /hear about/i); assert.match(html(null), /hear about/i);
});

/* release 3: the agent documents */
const af = await load.import<typeof import("../supabase/functions/_shared/agent-form.ts")>("../supabase/functions/_shared/agent-form.ts");
const sp = await load.import<typeof import("../supabase/functions/_shared/signing-pdf.ts")>("../supabase/functions/_shared/signing-pdf.ts");
const A = (key: string, label: string, type: string, o: object = {}) => F(key, label, type, { required: true, step: "agency", by: "agent", ...o });
test("DYNAMIC-DOCUMENTS agents: no added question, no added page; the longest answers stay in their boxes and on their page", async () => {
  assert.deepEqual(af.layoutAdded("form", null, 3, "agent").pages, []); assert.equal(af.requestForm(af.readAgentForm(null)), null);
  const words = "Mmmm wwww ".repeat(200), choice = words.slice(0, 200).trim();
  const form = af.readAgentForm({ removed: [], changed: {}, added: [...Array.from({ length: 30 }, (_, i) => A(`x_t_${"abcdefghijklmnopqrstuvwxyzabcd"[i]}${i > 25 ? "z" : "y"}`, "Zz question ".repeat(1 + (i % 9)), "text")), A("x_l", "Plan", "long_text"), A("x_c", "One", "choice", { choices: [choice, "B"] })] })!;
  const page = af.layoutAdded("form", form, 3, "agent"), { PDFDocument, StandardFonts } = await import("pdf-lib"), font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  assert.ok(page.pages.length > 1); assert.equal(page.fields.length, 32);
  for (const f of page.fields) {
    assert.ok(f.y > 0.15 && f.y + f.h < 0.95 && f.page >= 3 && f.page < 3 + page.pages.length, f.key);
    const text = f.key === "x_l" ? "Zz words of an answer. ".repeat(43).trim() : f.key === "x_c" ? choice : "Zz words of an answer ".repeat(7).slice(0, 150).trim(), w = f.w * af.PAGE_W - 2, h = f.h * af.PAGE_H;
    const t = sp.layoutText(font, text, w, h); assert.ok(t.lines.every((l) => font.widthOfTextAtSize(l, t.size) <= w) && t.lines.length * t.size * 1.2 <= h + 0.01, `${f.key}: ${t.size}, ${t.lines.length} lines`);
  }
});
test("DYNAMIC-DOCUMENTS agents: what is asked, of whom, and what is refused", () => {
  const form = af.readRequestForm({ added: [A("x_ins", "Insured?", "yes_no"), A("x_no", "Policy", "number", { showIf: { field: "x_ins", equals: ["Yes"] } }), A("x_slit", "Region", "text", { by: "staff" })], labels: {}, help: {} });
  assert.deepEqual(af.askedOf(form).map((f) => f.key), ["x_ins", "x_no"]);
  assert.deepEqual(Object.keys(af.addedProblems(af.askedOf(form), {})), ["x_ins"]); assert.deepEqual(Object.keys(af.addedProblems(af.askedOf(form), { x_ins: "Yes", x_no: "abc" })), ["x_no"]);
  assert.deepEqual(af.addedProblems(af.askedOf(form), { x_ins: "No" }), {});
  assert.notEqual(af.agentAnswerProblem(A("x_a", "A", "text"), "a".repeat(151)), ""); assert.equal(af.agentAnswerProblem(A("x_a", "A", "text"), "a".repeat(150)), "");
  assert.equal(af.printAdded("x_when", "2027-02-15"), "15/02/2027"); assert.equal(af.printAdded("agent_abn", "2027-02-15"), "2027-02-15");
});

/* release 4: letters */
const lq = await load.import<typeof import("../supabase/functions/_shared/letter-questions.ts")>("../supabase/functions/_shared/letter-questions.ts");
const LETTER = '<h1>Offer</h1><p style="a>b">Dear {{student.full_name}},</p><table><tr><td><p>One</p></td></tr></table><p>{{#each courses}}</p><p>{{course.name}}</p><p>{{/each}}</p><p>Your bay is {{x_bay}} from Monday.</p><hr><p>Yours sincerely</p><p>SLIT</p>';
test("DYNAMIC-DOCUMENTS letters: a letter without questions keeps its wording to the letter; a question's line comes, moves, is renamed and goes", () => {
  for (const html of [LETTER, "plain words", "", "<p>a</p>\n<p>b<br></p> tail"]) { assert.equal(lq.topBlocks(html).join(""), html); assert.equal(lq.placeQuestions(html, null, null), html); }
  const parts = lq.partsOf(LETTER, null).map((p) => p.label);
  assert.ok(parts.includes("Offer") && !parts.includes("{{course.name}}") && !parts.some((p) => p.startsWith("Yours")), parts.join("; "));
  const q = (o: object = {}) => F("x_desk", "Desk", "text", { required: true, by: "staff", step: lq.partsOf(LETTER, null)[1].id, ...o }), of = (...added: unknown[]) => ({ removed: [], changed: {}, added }) as never;
  const one = lq.placeQuestions(LETTER, null, of(q()));
  assert.match(one, /Dear \{\{student\.full_name\}\},<\/p><p><strong>Desk:<\/strong> \{\{x_desk\}\}<\/p>/);
  assert.equal(lq.placedForm(one, of(q({ step: "gone" }))).form.added[0].step, q().step);
  assert.match(lq.placeQuestions(one, of(q()), of(q({ label: "Which desk?", step: "after 1" }))), /<h1>Offer<\/h1><p><strong>Which desk\?<\/strong> \{\{x_desk\}\}/);
  assert.equal(lq.placeQuestions(one, of(q()), null), LETTER);
  assert.throws(() => lq.placeQuestions(LETTER, of(F("x_bay", "Bay", "text")), null), /inside a sentence/);
});
test("DYNAMIC-DOCUMENTS letters: an open question is named, never printed empty; answers print as typed by staff", () => {
  const form = { added: [F("x_day", "Start day", "date", { required: true }), F("x_bay", "Bay", "number", { required: true })] };
  assert.deepEqual(lq.letterAnswers(form, { x_day: "2027-02-15" }), { values: { x_day: "15/02/2027" }, problems: { x_bay: lq.letterAnswers(form, {}).problems.x_bay }, missing: ["Bay"] });
  assert.equal(lq.takesQuestions({ kind: "text", category: "scholarship_letter" }), false); assert.equal(lq.takesQuestions({ kind: "email", category: "rejection" }), false); assert.equal(lq.takesQuestions({ kind: "text", category: "offer_letter" }), true);
  assert.deepEqual(lq.questionVariables(form).map((v) => [v.key, v.sourceKind, v.required]), [["x_day", "question", true], ["x_bay", "question", true]]);
});
