// COMPLIANCE-MODULE section 4 (owner 2026-12-23): the self-assurance pack PDF, made from a pack's snapshot (compliance_pack_source + the
// checks as Compliance › Overview showed them). Pure: the same snapshot always gives the same pages, so the CEO's approved copy is the
// ready copy plus the signature. Standard PDF fonts only (no font files). Never holds date of birth, passport, visa, USI, bank details
// or student names: the source holds counts for anything about students.
import { rtoShort } from "./per-rto.ts";
import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from "pdf-lib";

export type PackState = "ok" | "fix" | "watch" | "todo";
export interface PackCheck { id: string; qa: string; rule: string; source: string; state: PackState; detail: string; owner: string }
export interface PackSource {
  pack: { id: string; from: string; to: string; areas: string[]; includeClosed: boolean; notes: string | null; builtBy: string | null; builtOn: string };
  provider: { name: string; tradingName?: string | null; rto?: string | null; cricos?: string | null; abn?: string | null };
  reviews: Record<string, { on: string; by: string | null }>;
  scores: { day: string; ok: number; total: number }[];
  gaps: { title: string; date: string; owner: string | null; source: string; area: string | null }[];
  registers?: {
    governance: { kind: string; open: number; raised: number; closed: number; overdue: number }[];
    openItems: { kind: string; title: string; owner: string | null; due: string | null; status: string; rating: number | null }[];
    cases: { kind: string; opened: number; open: number; overdue: number; decided: number }[];
  };
  validation?: { code: string; name: string; last: string | null; due: string | null; risk?: string; inPeriod: number; state: string }[];
  policies?: { title: string; area: string | null; retired: boolean; current: { no: number; approvedOn: string; by: string | null; nextReview: string } | null; versions: { no: number; state: string; approvedOn: string | null }[] | null }[];
}
export interface PackSnapshot { source: PackSource; checks: PackCheck[] }
export interface PackSignOff { name: string; on: string; png: Uint8Array }

// rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): the pack's parts and words; no configurable value.
export const PACK_AREAS: { id: string; name: string; what: string }[] = [
  { id: "qa1", name: "Training and assessment", what: "Quality area 1, Outcome Standards for NVR RTOs 2025" },
  { id: "qa2", name: "Student support", what: "Quality area 2, Outcome Standards for NVR RTOs 2025" },
  { id: "qa3", name: "Workforce", what: "Quality area 3, Outcome Standards for NVR RTOs 2025" },
  { id: "qa4", name: "Governance", what: "Quality area 4, Outcome Standards for NVR RTOs 2025" },
  { id: "cricos", name: "CRICOS", what: "ESOS Act and National Code 2018" },
  { id: "req", name: "Registration, reporting and law", what: "Compliance Requirements 2025, Privacy Act, AVETMISS, USI" },
];
const STATE_WORD: Record<PackState, string> = { ok: "OK", watch: "To check", fix: "Fix now", todo: "Not checked" };
const STATE_COLOUR: Record<PackState, [number, number, number]> = { ok: [0.02, 0.47, 0.34], watch: [0.65, 0.42, 0.02], fix: [0.73, 0.11, 0.11], todo: [0.35, 0.35, 0.4] };
const KIND: Record<string, string> = {
  risk: "Risks", improvement: "Improvements", complaint: "Complaints", appeal: "Appeals", transfer_release: "Transfer requests",
  intervention: "Intervention cases", provider_notice: "Provider notices", data_breach: "Data breaches", privacy_request: "Privacy requests",
  critical_incident: "Critical incidents",
};
const SOURCE: Record<string, string> = {
  policy_review: "Policy review", policy_approval: "Policy approval", risk_review: "Risk review", improvement: "Improvement", conflicts: "Conflict declarations",
  validation: "Validation", trainer_currency: "Trainer currency", nat: "AVETMISS / NAT", qi: "Quality Indicators", case: "Complaint, appeal or CRICOS case",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec"];
/** "14 Jan 2027" */
export function packDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "-";
}
/** The pack's score: OK out of the checks that are built (as Compliance › Overview counts it). */
export function packScore(checks: { state: PackState }[]): { ok: number; total: number; pct: number } {
  const counted = checks.filter((c) => c.state !== "todo"), ok = counted.filter((c) => c.state === "ok").length;
  return { ok, total: counted.length, pct: counted.length ? Math.round((ok / counted.length) * 100) : 0 };
}
// Characters the standard fonts can print (WinAnsi); anything else becomes "?".
const EXTRA = new Set([..."‘’“”–—…•€™"]);
export const printable = (s: unknown) => String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/./gu, (c) => (c.charCodeAt(0) < 256 && c.charCodeAt(0) >= 32) || EXTRA.has(c) ? c : "?");

const A4: [number, number] = [595.28, 841.89], M = 50, INK = rgb(0.1, 0.1, 0.12), SOFT = rgb(0.4, 0.4, 0.45), LINE = rgb(0.85, 0.85, 0.88), BRAND = rgb(0.78, 0.33, 0.06);

class Writer {
  page!: PDFPage; y = 0; pages: PDFPage[] = [];
  constructor(readonly doc: PDFDocument, readonly font: PDFFont, readonly bold: PDFFont) {}
  add() { this.page = this.doc.addPage(A4); this.pages.push(this.page); this.y = A4[1] - M; return this.page; }
  room(h: number) { if (this.y - h < M + 20) this.add(); }
  lines(text: string, size: number, width: number, font = this.font): string[] {
    const out: string[] = [];
    {
      let line = "";
      for (const word of printable(text).split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
        if (line) out.push(line);
        line = word;
        while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
          let cut = line.length - 1; while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          out.push(line.slice(0, cut)); line = line.slice(cut);
        }
      }
      if (line) out.push(line);
    }
    return out.length ? out : [""];
  }
  text(text: string, o: { size?: number; bold?: boolean; colour?: ReturnType<typeof rgb>; x?: number; width?: number; gap?: number } = {}) {
    const size = o.size ?? 10, font = o.bold ? this.bold : this.font, x = o.x ?? M, width = o.width ?? A4[0] - M - x;
    for (const l of this.lines(text, size, width, font)) {
      this.room(size + 4);
      this.page.drawText(l, { x, y: this.y - size, size, font, color: o.colour ?? INK });
      this.y -= size + 4;
    }
    this.y -= o.gap ?? 2;
  }
  heading(text: string, what?: string) {
    this.room(60);
    this.text(text, { size: 16, bold: true, colour: BRAND, gap: 2 });
    if (what) this.text(what, { size: 9, colour: SOFT, gap: 4 });
    this.rule();
  }
  rule() { this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.6, color: LINE }); this.y -= 10; }
  /** A table: columns as [title, width share]; rows of cells. */
  table(cols: [string, number][], rows: string[][], size = 8.5) {
    const total = A4[0] - 2 * M, widths = cols.map(([, w]) => w * total);
    const row = (cells: string[], font: PDFFont, colour = INK) => {
      const wrapped = cells.map((c, i) => this.lines(c, size, widths[i] - 6, font));
      const h = Math.max(...wrapped.map((w) => w.length)) * (size + 3) + 4;
      this.room(h);
      let x = M;
      wrapped.forEach((w, i) => { w.forEach((l, j) => this.page.drawText(l, { x: x + 2, y: this.y - size - j * (size + 3), size, font, color: colour })); x += widths[i]; });
      this.y -= h;
      this.page.drawLine({ start: { x: M, y: this.y + 1 }, end: { x: A4[0] - M, y: this.y + 1 }, thickness: 0.4, color: LINE });
      this.y -= 2;
    };
    row(cols.map(([t]) => t.toUpperCase()), this.bold, SOFT);
    if (!rows.length) { this.text("None.", { size: 9, colour: SOFT }); return; }
    for (const r of rows) row(r, this.font);
    this.y -= 6;
  }
}

/** The pack's pages. `logo` is the provider's logo (PNG or JPEG bytes, optional); `signOff` the CEO's approval (optional). */
export async function buildPackPdf(snapshot: PackSnapshot, logo?: Uint8Array | null, signOff?: PackSignOff | null): Promise<{ bytes: Uint8Array; contents: { title: string; page: number }[] }> {
  const { source: s, checks } = snapshot, areas = new Set(s.pack.areas);
  const doc = await PDFDocument.create();
  // Fixed dates and producer, so the same snapshot gives the same file apart from the signature.
  const when = new Date(`${s.pack.builtOn}T00:00:00Z`);
  doc.setTitle(printable(`Self-assurance pack ${packDate(s.pack.from)} to ${packDate(s.pack.to)}`)); doc.setAuthor(printable(s.provider.name));
  doc.setProducer(rtoShort()); doc.setCreator(rtoShort()); doc.setCreationDate(when); doc.setModificationDate(when);
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  const score = packScore(checks);

  // Cover
  w.add();
  if (logo?.length) {
    try {
      const img = logo[0] === 0x89 ? await doc.embedPng(logo) : logo[0] === 0xff ? await doc.embedJpg(logo) : null;
      if (img) { const d = img.scaleToFit(180, 80); w.page.drawImage(img, { x: M, y: w.y - d.height, width: d.width, height: d.height }); w.y -= d.height + 24; }
    } catch { /* a logo that cannot be read is left out */ }
  }
  w.y -= 60;
  w.text("Self-assurance pack", { size: 30, bold: true, colour: BRAND, gap: 8 });
  w.text(s.provider.name, { size: 16, bold: true, gap: 4 });
  if (s.provider.tradingName && s.provider.tradingName !== s.provider.name) w.text(`Trading as ${s.provider.tradingName}`, { size: 11, colour: SOFT });
  w.text([s.provider.rto ? `RTO ${s.provider.rto}` : "", s.provider.cricos ? `CRICOS ${s.provider.cricos}` : "", s.provider.abn ? `ABN ${s.provider.abn}` : ""].filter(Boolean).join("   ·   ") || " ", { size: 11, gap: 24 });
  const facts: [string, string][] = [
    ["Period", `${packDate(s.pack.from)} to ${packDate(s.pack.to)}`], ["Built by", s.pack.builtBy ?? rtoShort()], ["Built on", packDate(s.pack.builtOn)],
    ["Score", `${score.pct}% (${score.ok} of ${score.total} checks OK)`],
    ["Includes", [...PACK_AREAS.filter((a) => areas.has(a.id)).map((a) => a.name), areas.has("registers") ? "Registers" : "", areas.has("validation") ? "Validation plan" : "", areas.has("policies") ? "Policies" : ""].filter(Boolean).join(", ")],
    ["Closed items", s.pack.includeClosed ? "Included" : "Left out"],
    ["Approval", signOff ? `Approved by ${signOff.name} (CEO) on ${packDate(signOff.on)}` : "Awaiting CEO approval"],
  ];
  for (const [k, v] of facts) { const top = w.y; w.text(k, { size: 10, bold: true, colour: SOFT, width: 110 }); const after = w.y; w.y = top; w.text(v, { size: 10, x: M + 120 }); w.y = Math.min(after, w.y); }
  if (s.pack.notes) { w.y -= 12; w.text("Notes", { size: 10, bold: true, colour: SOFT }); w.text(s.pack.notes, { size: 10 }); }
  w.y = M + 40; w.text(`Built from ${rtoShort()}'s own records. Student details appear only as counts.`, { size: 8, colour: SOFT });

  const contents: { title: string; page: number }[] = [];
  const section = (title: string, what?: string) => { w.add(); contents.push({ title, page: w.pages.length }); w.heading(title, what); };

  // One section per quality area
  for (const a of PACK_AREAS.filter((x) => areas.has(x.id))) {
    const list = checks.filter((c) => c.qa === a.id);
    section(a.name, a.what);
    const sc = packScore(list);
    w.text(`${list.length} ${list.length === 1 ? "check" : "checks"}: ${sc.ok} OK, ${list.filter((c) => c.state === "fix").length} to fix now, ${list.filter((c) => c.state === "watch").length} to check.`, { size: 10, gap: 8 });
    if (!list.length) w.text("No checks in this area yet.", { size: 9, colour: SOFT });
    for (const c of list) {
      w.room(80);
      w.text(c.rule, { size: 10.5, bold: true, gap: 1 });
      const r = s.reviews[c.id];
      w.text(STATE_WORD[c.state], { size: 9, bold: true, colour: rgb(...STATE_COLOUR[c.state]), gap: 1 });
      w.text(`Evidence: ${c.detail || "-"}`, { size: 9 });
      w.text(`Source: ${c.source || "-"}`, { size: 8.5, colour: SOFT });
      w.text(`Owner: ${c.owner || "-"}   ·   Last reviewed: ${r ? `${packDate(r.on)}${r.by ? ` by ${r.by}` : ""}` : "not reviewed yet"}`, { size: 8.5, colour: SOFT, gap: 6 });
      w.rule();
    }
  }

  // Open gaps and actions
  section("Open gaps and actions", "Checks that need work and dates that are overdue, as at the day the pack was built");
  const open = checks.filter((c) => c.state === "fix" || c.state === "watch");
  w.text("Checks to act on", { size: 11, bold: true, gap: 4 });
  w.table([["Check", 0.45], ["State", 0.12], ["Owner", 0.18], ["Evidence", 0.25]], open.map((c) => [c.rule, STATE_WORD[c.state], c.owner, c.detail]));
  w.text("Overdue dates", { size: 11, bold: true, gap: 4 });
  w.table([["Date", 0.14], ["What", 0.46], ["Source", 0.2], ["Owner", 0.2]], s.gaps.map((g) => [packDate(g.date), g.title, SOURCE[g.source] ?? g.source.replace(/_/g, " "), g.owner ?? "-"]));

  if (areas.has("registers") && s.registers) {
    section("Registers summary", `Counts for ${packDate(s.pack.from)} to ${packDate(s.pack.to)}; complaints, appeals and cases are counts only`);
    w.table([["Register", 0.36], ["Open", 0.16], ["Raised in period", 0.16], ["Closed in period", 0.16], ["Overdue", 0.16]],
      s.registers.governance.map((g) => [KIND[g.kind] ?? g.kind, String(g.open), String(g.raised), String(g.closed), String(g.overdue)]));
    w.table([["Cases", 0.36], ["Opened in period", 0.16], ["Open", 0.16], ["Overdue", 0.16], ["Decided in period", 0.16]],
      s.registers.cases.map((c) => [KIND[c.kind] ?? c.kind, String(c.opened), String(c.open), String(c.overdue), String(c.decided)]));
    w.text(s.pack.includeClosed ? "Open risks and improvements, and those closed in the period" : "Open risks and improvements", { size: 11, bold: true, gap: 4 });
    w.table([["Kind", 0.14], ["Title", 0.42], ["Owner", 0.18], ["Due", 0.14], ["State", 0.12]],
      s.registers.openItems.map((i) => [i.kind === "risk" ? `Risk${i.rating ? ` (${i.rating})` : ""}` : "Improvement", i.title, i.owner ?? "-", packDate(i.due), i.status]));
  }
  if (areas.has("validation") && s.validation) {
    section("Validation plan", "Each course is validated on a cycle set by its risk, and at least once every five years");
    w.table([["Course", 0.42], ["Risk", 0.08], ["Last validated", 0.15], ["Next due", 0.15], ["In period", 0.1], ["State", 0.1]],
      s.validation.map((v) => [`${v.code} ${v.name}`, v.risk ? v.risk[0].toUpperCase() + v.risk.slice(1) : "-", v.last ? packDate(v.last) : "Never", v.due ? packDate(v.due) : "Now", String(v.inPeriod), v.state === "ok" ? "OK" : "Overdue"]));
  }
  if (areas.has("policies") && s.policies) {
    section("Policies", "Every policy with its current version and the versions before it");
    w.table([["Policy", 0.38], ["Current", 0.12], ["Approved", 0.18], ["Next review", 0.14], ["Versions", 0.18]],
      s.policies.map((p) => [`${p.title}${p.retired ? " (retired)" : ""}`, p.current ? `Version ${p.current.no}` : "None", p.current ? `${packDate(p.current.approvedOn)}${p.current.by ? `, ${p.current.by}` : ""}` : "-",
        p.current ? packDate(p.current.nextReview) : "-", (p.versions ?? []).map((v) => `v${v.no} ${v.state}`).join(", ") || "-"]));
  }

  // Score history chart
  section("Score history", "The daily compliance score over the 12 months to the end of the period");
  const pts = s.scores.filter((d) => d.total > 0).map((d) => ({ day: d.day, pct: Math.round((d.ok / d.total) * 100) }));
  if (pts.length < 2) w.text(pts.length ? `One day recorded: ${packDate(pts[0].day)}, ${pts[0].pct}%.` : "No daily scores were recorded in these 12 months.", { size: 10, colour: SOFT });
  else {
    const x0 = M + 30, x1 = A4[0] - M, top = w.y - 10, h = 220, base = top - h;
    const t0 = Date.parse(pts[0].day), span = Math.max(1, Date.parse(pts[pts.length - 1].day) - t0);
    for (const g of [0, 25, 50, 75, 100]) {
      const y = base + (g / 100) * h;
      w.page.drawLine({ start: { x: x0, y }, end: { x: x1, y }, thickness: 0.4, color: LINE });
      w.page.drawText(`${g}%`, { x: M, y: y - 3, size: 7, font: w.font, color: SOFT });
    }
    let prev: { x: number; y: number } | null = null;
    for (const p of pts) {
      const pt = { x: x0 + ((Date.parse(p.day) - t0) / span) * (x1 - x0), y: base + (p.pct / 100) * h };
      if (prev) w.page.drawLine({ start: prev, end: pt, thickness: 1.6, color: BRAND });
      prev = pt;
    }
    w.page.drawText(packDate(pts[0].day), { x: x0, y: base - 14, size: 7, font: w.font, color: SOFT });
    const last = packDate(pts[pts.length - 1].day);
    w.page.drawText(last, { x: x1 - w.font.widthOfTextAtSize(last, 7), y: base - 14, size: 7, font: w.font, color: SOFT });
    w.y = base - 30;
    w.text(`Lowest ${Math.min(...pts.map((p) => p.pct))}%, highest ${Math.max(...pts.map((p) => p.pct))}%, last ${pts[pts.length - 1].pct}% on ${last}.`, { size: 9, colour: SOFT });
  }

  // Sign-off
  section("Sign-off", "Chief Executive Officer");
  w.text(`I have reviewed this self-assurance pack for ${packDate(s.pack.from)} to ${packDate(s.pack.to)}, built from ${rtoShort()}'s records on ${packDate(s.pack.builtOn)}.`, { size: 11, gap: 30 });
  if (signOff) {
    try {
      const img = await doc.embedPng(signOff.png), d = img.scaleToFit(200, 70);
      w.page.drawImage(img, { x: M, y: w.y - d.height, width: d.width, height: d.height }); w.y -= d.height + 4;
    } catch { w.y -= 70; }
  } else w.y -= 74;
  w.page.drawLine({ start: { x: M, y: w.y }, end: { x: M + 240, y: w.y }, thickness: 0.8, color: INK }); w.y -= 14;
  w.text(signOff ? `${signOff.name}, CEO` : "CEO signature (awaiting approval)", { size: 10, bold: true });
  w.text(`Date: ${signOff ? packDate(signOff.on) : "________________"}`, { size: 10 });

  // Contents (page 2), then page numbers
  const tocPage = doc.insertPage(1, A4);
  w.pages.splice(1, 0, tocPage);
  const toc = contents.map((c) => ({ ...c, page: c.page + 1 }));
  let y = A4[1] - M;
  tocPage.drawText("Contents", { x: M, y: y - 16, size: 16, font: w.bold, color: BRAND }); y -= 40;
  for (const c of toc) {
    tocPage.drawText(printable(c.title), { x: M, y, size: 11, font: w.font, color: INK });
    const n = String(c.page); tocPage.drawText(n, { x: A4[0] - M - w.font.widthOfTextAtSize(n, 11), y, size: 11, font: w.font, color: INK });
    y -= 20;
  }
  const n = doc.getPageCount();
  doc.getPages().forEach((p, i) => {
    const t = `${printable(s.provider.name)}  ·  Self-assurance pack ${packDate(s.pack.from)} to ${packDate(s.pack.to)}  ·  Page ${i + 1} of ${n}`;
    p.drawText(t, { x: M, y: 24, size: 7, font: w.font, color: SOFT });
  });
  return { bytes: await doc.save({ useObjectStreams: false }), contents: toc };
}
