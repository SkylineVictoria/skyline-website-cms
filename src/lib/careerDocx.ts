// CAREER-GUIDED step 3 (owner 2026-12-23: "Add Word download"): the same resume or letter as a Word file, in the matching design, easy to edit:
// real headings, real bullets, tables only for the header and the side panel, and fonts every computer has. Built in the browser.
import { strToU8, zipSync } from "fflate";
import type { CareerContent, Entry, LetterContent } from "./careerContent";
import { INK, MUTED, SECTION_LABEL, accentOf, palette, type Design, type SectionId } from "./careerDesigns";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): how the Word file is laid out; no configurable value.
const esc = (s: string) => [...s].filter((c) => c >= " " && c !== "\uFFFE" && c !== "\uFFFF").join("").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hx = (c: string) => c.replace("#", "").toUpperCase();
const PX = 595.28 / 794, tw = (px: number) => Math.round(px * PX * 20), half = (px: number) => Math.max(8, Math.round(px * PX * 2));
type RunStyle = { size?: number; color?: string; bold?: boolean; font?: string; fill?: string };
type ParaStyle = { style?: string; before?: number; after?: number; align?: "center" | "right"; tab?: number; bullet?: boolean; keep?: boolean; rule?: "top" | "bottom"; ruleColor?: string; ruleSize?: number; line?: number; fill?: string; indent?: number };
const run = (t: string, r: RunStyle = {}) => `<w:r><w:rPr>${r.font ? `<w:rFonts w:ascii="${r.font}" w:hAnsi="${r.font}" w:cs="${r.font}"/>` : ""}${r.bold ? "<w:b/>" : ""}${r.color ? `<w:color w:val="${hx(r.color)}"/>` : ""}${r.size ? `<w:sz w:val="${half(r.size)}"/><w:szCs w:val="${half(r.size)}"/>` : ""}${r.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${hx(r.fill)}"/>` : ""}</w:rPr>${t.split("\t").map((x) => `<w:t xml:space="preserve">${esc(x)}</w:t>`).join("<w:tab/>")}</w:r>`;
const para = (runs: string, p: ParaStyle = {}) => `<w:p><w:pPr>${p.style ? `<w:pStyle w:val="${p.style}"/>` : ""}${p.keep ? "<w:keepNext/>" : ""}${p.bullet ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ""}`
  + `${p.rule ? `<w:pBdr><w:${p.rule} w:val="single" w:sz="${p.ruleSize ?? 8}" w:space="4" w:color="${hx(p.ruleColor ?? "#9AA0A6")}"/></w:pBdr>` : ""}${p.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${hx(p.fill)}"/>` : ""}${p.tab ? `<w:tabs><w:tab w:val="right" w:pos="${p.tab}"/></w:tabs>` : ""}<w:spacing w:before="${p.before ?? 0}" w:after="${p.after ?? 0}"${p.line ? ` w:line="${p.line}" w:lineRule="auto"` : ""}/>${p.indent ? `<w:ind w:left="${p.indent}"/>` : ""}${p.align ? `<w:jc w:val="${p.align}"/>` : ""}</w:pPr>${runs}</w:p>`;
type Cell = { w: number; body: string; fill?: string; edge?: string; pad?: [number, number, number, number]; middle?: boolean };
const NONE = ["top", "left", "bottom", "right", "insideH", "insideV"].map((x) => `<w:${x} w:val="nil"/>`).join("");
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
const table = (cells: Cell[], o: { minHeight?: number; oneRow?: boolean } = {}) => `<w:tbl><w:tblPr><w:tblW w:w="${cells.reduce((n, c) => n + c.w, 0)}" w:type="dxa"/><w:tblBorders>${NONE}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cells.map((c) => `<w:gridCol w:w="${c.w}"/>`).join("")}</w:tblGrid><w:tr><w:trPr>${o.oneRow ? "<w:cantSplit/>" : ""}${o.minHeight ? `<w:trHeight w:val="${o.minHeight}" w:hRule="atLeast"/>` : ""}</w:trPr>`
  + cells.map((c) => `<w:tc><w:tcPr><w:tcW w:w="${c.w}" w:type="dxa"/>${c.edge ? `<w:tcBorders>${["top", "left", "bottom", "right"].map((x) => `<w:${x} w:val="single" w:sz="12" w:space="0" w:color="${hx(c.edge!)}"/>`).join("")}</w:tcBorders>` : ""}${c.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${hx(c.fill)}"/>` : ""}${c.pad ? `<w:tcMar><w:top w:w="${c.pad[0]}" w:type="dxa"/><w:left w:w="${c.pad[3]}" w:type="dxa"/><w:bottom w:w="${c.pad[2]}" w:type="dxa"/><w:right w:w="${c.pad[1]}" w:type="dxa"/></w:tcMar>` : ""}${c.middle ? '<w:vAlign w:val="center"/>' : ""}</w:tcPr>${c.body}</w:tc>`).join("") + "</w:tr></w:tbl>";
const TINY = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>';

export function buildCareerDocx(d: Design, colour: string | undefined, c: CareerContent, letter?: LetterContent): Uint8Array {
  const sp = d.spec, pal = palette(d, accentOf(d, colour)), side = sp.side, size = Math.min(Math.max(sp.size, 13.4), 14.6), HF = d.word.head, line = 252;
  const marginX = side || sp.rail ? 360 : tw(Math.max(sp.padX, 48)), page = 11906 - 2 * marginX, sideW = side ? tw(side.width) : 0, gutter = side ? tw(sp.padX * 0.75) : 0, W = side ? page - sideW - 2 * gutter : sp.rail ? page - tw(sp.rail.width) - tw(sp.rail.gap) - 340 : page;
  const nameSize = (width: number, max: number) => { const px = width / 20 / PX, longest = Math.max(...c.name.split(" ").map((x) => x.length), c.name.length > 26 ? 0 : c.name.length, 1); return Math.max(18, Math.min(max, px / (longest * (HF === "Arial Black" ? 0.74 : 0.6)))); };
  const name = (width: number, max: number, color: string, p: ParaStyle = {}) => para(run(c.name, { font: HF, bold: true, size: nameSize(width, max), color }), { style: "Title", ...p });
  const t = (x: string, r: RunStyle = {}, p: ParaStyle = {}) => para(run(x, { size, ...r }), { line, ...p });
  const contactLine = (color: string, p: ParaStyle = {}, bold = false) => t(c.contacts.map((x) => x.text).join("    "), { color, bold }, p);

  const heading = (id: SectionId) => {
    const text = sp.caps ? SECTION_LABEL[id].toUpperCase() : SECTION_LABEL[id], own = { style: "Heading1", keep: true, before: 220, after: 70 };
    if (sp.heading === "band" || sp.heading === "box") return para(run(` ${text}`, { font: HF, bold: true, size: sp.headSize, color: sp.heading === "box" ? pal.on : pal.text }), { ...own, fill: sp.heading === "box" ? pal.accent : pal.tint, line: 330 });
    if (sp.heading === "mark") return para(run(`\u00A0${text.replace(/ /g, "\u00A0")}\u00A0`, { font: HF, bold: true, size: sp.headSize, color: pal.on, fill: pal.accent }), own);
    if (sp.under) return para(run(text, { font: HF, bold: true, size: sp.headSize, color: sp.headAccent ? pal.text : INK }), { ...own, before: 150, after: 40, rule: "bottom", ruleColor: sp.under.hex, ruleSize: sp.under.w > 2 ? 18 : 6 });
    const ruled = sp.heading === "rule" || sp.heading === "label";
    return para(run(SECTION_LABEL[id], { font: HF, bold: true, size: sp.heading === "label" ? 16 : sp.headSize, color: sp.headAccent ? pal.text : INK }), { style: "Heading1", keep: true, before: 220, after: 60, ...(ruled ? { rule: "top" as const, ruleColor: sp.heading === "label" ? pal.accent : undefined } : {}) }); };
  const entry = (e: Entry, i: number) => { // the date sits at the right of the title, or of the line below when the title is long
    const when = e.when ? run(`\t${e.when}`, { bold: true, size: size * 0.94, color: MUTED }) : "", low = !!when && !!e.title && (e.title.length + e.when!.length + 3) * size * 0.54 * PX * 20 > W;
    return [e.title ? para(run(e.title, { bold: true, size, color: INK }) + (low ? "" : when), { tab: W, before: i ? 120 : 0, keep: true, line }) : "",
    e.place || low ? para(run(e.place ?? "", { size, color: MUTED }) + (low ? when : ""), { tab: low ? W : undefined, keep: !!e.lines.length, line }) : "", e.text ? t(e.text) : "", ...e.lines.map((x) => t(x, {}, { bullet: true }))].join(""); };
  const bullets = (list: string[]) => list.map((x) => t(x, {}, { bullet: true })).join("");
  const body = (id: SectionId) => id === "about" ? t(c.about) : id === "languages" ? t(c.languages.join(", ")) : id === "licences" ? bullets(c.licences)
    : id === "skills" ? (sp.skills === "chips" ? para(c.skills.map((x) => run(`\u00A0${x.replace(/ /g, "\u00A0")}\u00A0`, { size, bold: true, fill: pal.tint })).join(run("  ", { size })), { line: 320 })
      : c.skills.length > 3 ? table([0, 1].map((i) => { const n = Math.ceil(c.skills.length / 2); return { w: Math.floor(W / 2), body: bullets(i ? c.skills.slice(n) : c.skills.slice(0, n)) || TINY }; })) + TINY : bullets(c.skills))
    : c[id].map(entry).join("");
  const has = (id: SectionId) => id === "about" ? !!c.about : id === "referees" ? !!side || c.referees.some((x) => x.title) : id === "licences" && sp.header === "strip" ? false : c[id].length > 0;
  const content = letter ? [t(letter.date, {}, { after: 160 }), ...letter.to.map((x, i) => t(x, {}, { after: i === letter.to.length - 1 ? 160 : 0 })), t(letter.subject, { bold: true, size: size * 1.12, color: pal.text }, { after: 160 }), t("Dear Hiring Manager,", {}, { after: 160 }),
    ...letter.paragraphs.flatMap((x) => { const ls = x.split("\n"); return ls.map((y, i) => t(y, {}, { after: i === ls.length - 1 ? 160 : 0, line: 276 })); }), t("Kind regards,", {}, { after: 160, keep: true }), t(letter.name, { bold: true })].join("")
    : sp.order.filter(has).map((id) => heading(id) + body(id)).join("");

  // ---- the headers that go over both columns, or over the page
  const initials = c.name.split(/\s+/).filter(Boolean).map((x) => x[0]).slice(0, 2).join("").toUpperCase(), full = 11906 - 2 * marginX;
  const top = (): string => {
    const contacts = (color: string, align?: "right") => c.contacts.map((x) => t(x.text, { color, size: x.text.length > 34 ? size * 0.8 : size }, { align })).join("") || TINY, edge = 1.5 * 20;
    if (sp.header === "soft") return name(full - gutter, sp.nameSize, pal.text, { indent: gutter }) + t(c.headline, { size: 19, bold: true, color: INK }, { after: 200, indent: gutter });
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    if (sp.header === "initials") return table([{ w: 1600, fill: pal.accent, middle: true, body: para(run(initials, { font: HF, size: 54, color: pal.on }), { align: "center" }) }, { w: full - 1600, middle: true, pad: [0, 0, 0, 400], body: name(full - 2000, sp.nameSize, INK) + t(c.headline, { size: 17 }) }], { minHeight: 1600, oneRow: true }) + t("", { size: 14 });
    if (sp.header === "poster") return table([{ w: full, fill: pal.accent, pad: [260, 300, 200, 300], body: t(c.headline, { bold: true, color: pal.on }) + contactLine(pal.on, { after: 200 }, true) + name(full - 600, 120, pal.on) }], { oneRow: true }) + t("", { size: 8 });
    if (sp.header === "pill") return table([{ w: Math.round(full * 0.6), fill: pal.accent, middle: true, pad: [280, 100, 280, 300], body: name(full * 0.6 - 400, sp.nameSize, pal.on) + t(c.headline, { bold: true, size: 16, color: pal.on }, { before: 60 }) }, { w: full - Math.round(full * 0.6), fill: pal.accent, middle: true, pad: [280, 300, 280, 100], body: contacts(pal.on) }], { oneRow: true }) + t("", { size: 8 });
    if (sp.header === "cells") { const n = Math.max(1, c.contacts.length); return table([{ w: full, edge: pal.accent, pad: [220, 200, 180, 260], body: name(full - 460, sp.nameSize, INK) + t(c.headline, { bold: true, size: 16, color: pal.text }, { before: 40 }) }], { oneRow: true }) + (c.contacts.length ? TINY + table(c.contacts.map((x) => ({ w: Math.floor(full / n), edge: pal.accent, middle: true, pad: [110, 60, 110, Math.round(edge * 5)], body: t(x.text, { font: "Consolas", size: x.text.length > 80 / n ? 10.5 : 12.5 }) })), { oneRow: true }) : "") + t("", { size: 8 }); }
    return "";
  };
  let doc = "";
  if (sp.rail) { // the strip of colour is an empty cell beside everything else
    const strip = tw(sp.rail.width), inner = full - strip, gutterL = tw(sp.rail.gap);
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    doc = table([{ w: strip, fill: pal.accent, body: TINY }, { w: inner, pad: [340, 340, 200, gutterL], body: name(W, sp.nameSize, INK) + t(c.headline, { bold: true, color: pal.text }, { before: 60 }) + contactLine(MUTED, { after: letter ? 240 : 0 }) + content }], { minHeight: 16838 - 2 * 360 - 60 }) + TINY;
  } else if (side) {
    const inner = sideW - 2 * tw(side.padX * 0.8), ink = pal.panelInk, head = (x: string) => para(run(x, { font: HF, bold: true, size: side.headSize, color: pal.panelHead }), { style: "Heading1", keep: true, before: 260, after: 60 });
    const list = (x: string, items: string[]) => (items.length ? head(x) + items.map((i) => t(i, { color: ink }, { after: 50 })).join("") : "");
    const left = (side.nameInside ? name(inner, sp.nameSize, ink) + t(c.headline, { bold: true, color: ink }, { before: 60 }) : "") + (c.contacts.length && !side.noContact ? head("Contact") + c.contacts.map((x) => t(x.text, { color: pal.panelSoft, size: x.text.length > 24 ? size * 0.86 : size }, { after: 50 })).join("") : "") + list(SECTION_LABEL.skills, c.skills) + list(SECTION_LABEL.licences, c.licences) + list(SECTION_LABEL.languages, c.languages);
    const over = top(), first = side.nameInside || over ? "" : name(W, sp.nameSize, INK) + t(c.headline, { size: 19, color: pal.text }, { after: letter ? 240 : 0 });
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    const fill = sp.cards ? pal.tint : side.look === "clear" ? undefined : pal.panel, y = over ? (fill ? 240 : 120) : 300, edgeL = over && !fill ? (sp.header === "initials" ? 0 : 280) : tw(side.padX * 0.8);
    // a coloured panel reaches down the page: what the header leaves, counted on the safe side so no empty page follows
    const lines = Math.ceil((c.name.length * 0.6 * nameSize(full * 0.6, sp.nameSize) * PX * 20) / (full * 0.6)), tall = 16838 - 2 * 360 - 60 - (over ? 1500 + 1150 * Math.min(4, lines) : 0);
    const cells: Cell[] = [{ w: sideW, body: left || TINY, fill, pad: [y, over && !fill ? 160 : tw(side.padX * 0.8), 300, edgeL] }, { w: page - sideW, body: first + content, pad: [over ? 120 : 240, gutter, 200, gutter] }];
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    doc = over + table(side.right ? [cells[1], cells[0]] : cells, { minHeight: over && !fill ? undefined : tall }) + TINY;
  } else {
    if (sp.header === "split") doc = (sp.split?.lines ? para("", { rule: "top", ruleColor: pal.accent, ruleSize: 36 }) : "") + table([{ w: Math.round(W * 0.6), body: name(W * 0.6, sp.nameSize, sp.split?.ink ? INK : pal.text), middle: true }, { w: W - Math.round(W * 0.6), body: c.contacts.map((x) => t(x.text, { color: MUTED }, { align: "right" })).join("") || TINY }], { oneRow: true }) + t("", { size: 6 });
    else if (sp.header === "giant") doc = name(W, sp.nameSize, INK) + table([{ w: Math.round(W * 0.36), fill: pal.accent, middle: true, pad: [110, 80, 110, 160], body: t(c.headline, { bold: true, color: pal.on }) }, { w: W - Math.round(W * 0.36), fill: pal.accent, middle: true, pad: [110, 160, 110, 40], body: contactLine(pal.on, { align: "right" }, true) }], { oneRow: true }) + t("", { size: 6 });
    else if (sp.header === "frame") doc = table([{ w: Math.round(W * 0.66), edge: pal.accent, middle: true, pad: [200, 120, 200, 240], body: name(W * 0.66 - 360, sp.nameSize, pal.text) + t(c.headline, { bold: true, size: 16, color: pal.text }, { before: 60 }) }, { w: W - Math.round(W * 0.66), edge: pal.accent, middle: true, pad: [120, 100, 120, 200], body: c.contacts.map((x) => t(x.text, { font: HF, size: x.text.length > 26 ? 10.5 : 12.5, color: pal.text })).join("") || TINY }], { oneRow: true }) + t("", { size: 6 });
    else if (sp.header === "full" || sp.header === "strip") { const strip = sp.header === "strip", bg = strip ? INK : pal.accent, ink = strip ? "#FFFFFF" : pal.on;
      doc = table([{ w: W, fill: bg, pad: [200, 300, 180, 300], body: para(run(sp.caps ? c.name.toUpperCase() : c.name, { font: HF, bold: true, size: nameSize(W - 600, Math.min(sp.nameSize, 56)), color: ink }), { style: "Title" }) + t(c.headline, { bold: true, color: strip ? pal.glow : ink }, { before: 60, after: 40 }) + contactLine(ink) }], { oneRow: true })
        + (strip && c.licences.length && !letter ? TINY + table([{ w: W, fill: pal.accent, pad: [120, 300, 120, 300], body: t(c.licences.join("      "), { bold: true, color: pal.on }) }], { oneRow: true }) : "") + t("", { size: 6 }); }
    else if (sp.header === "stack") doc = name(W, sp.nameSize, INK) + t(c.headline, { bold: true, size: 18, color: pal.text }, { before: 40, after: 40 }) + contactLine(MUTED, { after: 60 });
    else if (sp.header === "mark") doc = para(run(`\u00A0${c.name}\u00A0`, { font: HF, bold: true, size: nameSize(W, sp.nameSize), color: pal.on, fill: pal.accent }), { style: "Title", after: 100 }) + para(run(c.headline, { bold: true, size }) + run(`     ${c.contacts.map((x) => x.text).join("     ")}`, { size }), { line, after: 60 });
    else if (sp.header === "centre") doc = name(W, sp.nameSize, INK, { align: "center" }) + t(c.headline, { size: 19, color: pal.text }, { align: "center" }) + t(c.contacts.map((x) => x.text).join("  \u00B7  "), {}, { align: "center", rule: "bottom", ruleColor: pal.accent, ruleSize: 12, after: 80 });
    else if (sp.header === "card") doc = table([{ w: W, fill: pal.tint, pad: [260, 300, 240, 300], body: name(W - 600, sp.nameSize, pal.text) + t(c.headline, { bold: true, color: INK }, { before: 40, after: 60 }) + contactLine(INK) }], { oneRow: true }) + t("", { size: 6 });
    else doc = name(W, sp.nameSize, INK) + contactLine(INK, { after: 40 });
    doc += (letter ? t("", { size: 10 }) : "") + content;
  }
  const BF = d.word.body, X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', PK = "http://schemas.openxmlformats.org/package/2006", OD = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const style = (id: string, label: string, extra = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${label}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>${extra}</w:style>`;
  return zipSync({
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    "[Content_Types].xml": strToU8(`${X}<Types xmlns="${PK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    "_rels/.rels": strToU8(`${X}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${OD}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${PK}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    "docProps/core.xml": strToU8(`${X}<cp:coreProperties xmlns:cp="${PK}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${letter ? "Cover letter" : "Resume"}</dc:title></cp:coreProperties>`),
    "word/_rels/document.xml.rels": strToU8(`${X}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${OD}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${OD}/numbering" Target="numbering.xml"/></Relationships>`),
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    "word/styles.xml": strToU8(`${X}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${BF}" w:hAnsi="${BF}" w:cs="${BF}" w:eastAsia="${BF}"/><w:color w:val="${hx(INK)}"/><w:sz w:val="${half(size)}"/><w:szCs w:val="${half(size)}"/><w:lang w:val="en-AU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style("Title", "Title")}${style("Heading1", "heading 1", '<w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr>')}</w:styles>`),
    "word/numbering.xml": strToU8(`${X}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="\u2022"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="260" w:hanging="200"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
    "word/document.xml": strToU8(`${X}<w:document ${NS}><w:body>${doc}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${side || sp.rail ? 360 : 600}" w:right="${marginX}" w:bottom="${side || sp.rail ? 340 : 560}" w:left="${marginX}" w:header="300" w:footer="300" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  }, { level: 6 });
}
