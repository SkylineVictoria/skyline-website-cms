// SOCIAL part 9: the Results as a one-page A4 PDF, drawn in the browser. It holds counts and our own post titles only, no person's details.
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import { siteFonts, type FontLoader } from "@/lib/careerPdf";
import { block, BLOCKS, busiest, numbersOf, some, tiles, WEEK, type Results } from "./results";
const INK = rgb(0.137, 0.157, 0.176), SOFT = rgb(0.333, 0.349, 0.369), LINE = rgb(0.87, 0.88, 0.89), ORANGE = rgb(0.961, 0.51, 0.125), M = 40, W = 595.28, H = 841.89;
export async function resultsPdf(r: Results, name: string, period: string, place: (id: string) => string, fonts: FontLoader = siteFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit); const page = doc.addPage([W, H]);
  const [head, bold, text] = await Promise.all(["Sora-800", "Inter-700", "Inter-400"].map(async (n) => doc.embedFont(await fonts(n), { subset: true })));
  const has = new Set(text.getCharacterSet()), clean = (s: string) => [...s.replace(/\s+/g, " ")].filter((c) => has.has(c.codePointAt(0)!)).join("").trim();
  const fit = (s: string, f: PDFFont, size: number, w: number) => { let v = clean(s); if (f.widthOfTextAtSize(v, size) <= w) return v; while (v && f.widthOfTextAtSize(`${v}...`, size) > w) v = v.slice(0, -1); return `${v.trim()}...`; };
  const say = (s: string, x: number, y: number, size: number, f: PDFFont, w = W - M - x, color = INK) => page.drawText(fit(s, f, size, w), { x, y, size, font: f, color });
  const right = (s: string, x: number, y: number, size: number, f: PDFFont) => page.drawText(s, { x: x - f.widthOfTextAtSize(s, size), y, size, font: f, color: INK });
  page.drawRectangle({ x: 0, y: H - 92, width: W, height: 92, color: INK }); page.drawRectangle({ x: 0, y: H - 96, width: W, height: 4, color: ORANGE });
  say("Social results", M, H - 48, 22, head, 400, rgb(1, 1, 1)); say(`${name}  ·  ${period}`, M, H - 70, 11, text, W - 2 * M, rgb(1, 1, 1));
  let y = H - 126; const t = tiles(r), w = (W - 2 * M) / 3;
  t.forEach(([, label, value], i) => { const x = M + (i % 3) * w, at = y - Math.floor(i / 3) * 52; say(label, x, at, 9.5, text, w - 10, SOFT); say(value, x, at - 20, 17, head, w - 10); }); y -= 122;
  const title = (s: string) => { page.drawLine({ start: { x: M, y: y + 16 }, end: { x: W - M, y: y + 16 }, thickness: 0.8, color: LINE }); say(s, M, y - 4, 13, head); y -= 24; };
  title("Where leads come from"); const most = Math.max(1, ...r.platforms.map((p) => p.leads));
  if (!r.platforms.length) { say("Nothing yet.", M, y, 10, text); y -= 18; }
  for (const p of r.platforms.slice(0, 13)) { say(place(p.platform), M, y, 10, bold, 100); if (p.leads) page.drawRectangle({ x: M + 105, y: y - 2, width: (250 * p.leads) / most, height: 10, color: ORANGE }); say(`${some(p.leads, "lead")}, ${some(p.posts, "post")}, ${some(p.clicks, "link tap")}`, M + 365, y, 9, text); y -= 17; }
  y -= 16; title("Best posts"); if (!r.best.length) { say("No posts yet.", M, y, 10, text); y -= 18; }
  r.best.forEach((b, i) => { say(`${i + 1}. ${b.title}`, M, y, 10, bold); say(`${b.places.map(place).join(", ")}  ·  ${numbersOf(b)}`, M + 14, y - 13, 9, text, W - 2 * M - 14, SOFT); y -= 30; });
  y -= 12; title("When people are active"); if (!r.times.length) { say("Nothing yet.", M, y, 10, text); return await doc.save(); }
  say(busiest(r), M, y, 10, text); y -= 18; const cw = (W - 2 * M - 40) / 8, top = Math.max(...r.times.map((x) => x.n));
  BLOCKS.forEach((h, i) => say(block(h).replace(" to ", "-"), M + 40 + i * cw, y, 6.5, text, cw - 2, SOFT)); y -= 14;
  WEEK.forEach((d, i) => { say(d, M, y, 9, bold, 34); BLOCKS.forEach((h, j) => { const n = r.times.find((x) => x.weekday === i + 1 && x.hour === h)?.n ?? 0; page.drawRectangle({ x: M + 40 + j * cw, y: y - 4, width: cw - 2, height: 13, color: n ? ORANGE : rgb(0.925, 0.933, 0.941), opacity: n ? 0.25 + (0.75 * n) / top : 1 }); if (n) right(String(n), M + 40 + (j + 0.5) * cw + 3, y, 8, bold); }); y -= 15; });
  return await doc.save();
}
