// PDF-CHECKBOXES (2026-12-16): the ONE tick box every Skyline PDF draws (assessment workbooks, letters and forms from the document
// engine, the application PDF, the signed copies). A box is a square drawn with lines and a tick is two lines inside it: never a font
// glyph ("☐" / "☑" / "✓" are missing from Helvetica, Arimo and Noto Sans and printed "?" or a black block). The look is the assessment
// workbook's (VECTOR-BOXES 2026-12-02): white square, thin grey border, tick as a two-stroke check mark.
// Runtime-neutral (Deno functions and the browser, which re-exports it from src/lib/pdfCheckbox.ts); imports pdf-lib only.
import { rgb, type Color, type PDFFont, type PDFPage } from "pdf-lib";

/** The border of every box (the assessment workbook's grey) and the default ink of a tick. */
export const BOX_BORDER = rgb(0.35, 0.35, 0.38);
export const BOX_BORDER_WIDTH = 0.7;
export const TICK_INK = rgb(0.1, 0.1, 0.1);

/** A square: (x, y) is its BOTTOM-LEFT corner in PDF points, size its side. */
export interface Square { x: number; y: number; size: number }

/** The box's square for a box set in a line of text: `fontSize` text on `baseline` (sits from just under the baseline to the cap height). */
export function boxOnBaseline(x: number, baseline: number, fontSize: number): Square {
  return { x, y: baseline - fontSize * 0.04, size: fontSize * 0.7 };
}

/** A tick (two lines) inside the square (x, y) = bottom-left, side `size`. */
export function drawTickMark(page: PDFPage, sq: Square & { color?: Color }): void {
  const s = sq.size, cx = sq.x + s / 2, cy = sq.y + s / 2, color = sq.color ?? TICK_INK, thickness = Math.max(1, s * 0.12);
  const p1 = { x: cx - s * 0.32, y: cy }, p2 = { x: cx - s * 0.08, y: cy - s * 0.28 }, p3 = { x: cx + s * 0.38, y: cy + s * 0.34 };
  page.drawLine({ start: p1, end: p2, thickness, color });
  page.drawLine({ start: p2, end: p3, thickness, color });
}

/** A cross (two lines) inside the square (x, y) = bottom-left, side `size` (a "☒"). */
export function drawCrossMark(page: PDFPage, sq: Square & { color?: Color }): void {
  const s = sq.size, color = sq.color ?? TICK_INK, thickness = Math.max(1, s * 0.12);
  page.drawLine({ start: { x: sq.x + s * 0.22, y: sq.y + s * 0.22 }, end: { x: sq.x + s * 0.78, y: sq.y + s * 0.78 }, thickness, color });
  page.drawLine({ start: { x: sq.x + s * 0.22, y: sq.y + s * 0.78 }, end: { x: sq.x + s * 0.78, y: sq.y + s * 0.22 }, thickness, color });
}

export interface CheckboxOptions extends Square {
  /** Ticked (true) or empty (false). */
  checked: boolean;
  /** "cross" draws a ☒ instead of a tick when checked. */
  mark?: "tick" | "cross";
  /** The tick's ink (default near-black). */
  color?: Color;
  /** The border (default the grey of the assessment workbook). */
  borderColor?: Color;
}

/** A tick box: x, y = the BOTTOM-LEFT corner of the square, size = its side (PDF points). White square with a grey border, ticked when checked. */
export function drawCheckbox(page: PDFPage, o: CheckboxOptions): Square {
  page.drawRectangle({ x: o.x, y: o.y, width: o.size, height: o.size, color: rgb(1, 1, 1), borderColor: o.borderColor ?? BOX_BORDER, borderWidth: BOX_BORDER_WIDTH });
  if (o.checked) (o.mark === "cross" ? drawCrossMark : drawTickMark)(page, { x: o.x, y: o.y, size: o.size, color: o.color });
  return { x: o.x, y: o.y, size: o.size };
}

export interface YesNoOptions {
  /** Left edge of the Yes box. */
  x: number;
  /** The text BASELINE (the boxes sit on it, as boxOnBaseline). */
  y: number;
  /** Box side; default boxOnBaseline's (0.7 x fontSize). */
  size?: number;
  /** true = Yes ticked, false = No ticked, null = neither. */
  value: boolean | null;
  font: PDFFont; fontSize: number;
  color?: Color; textColor?: Color;
}

/** "[box] Yes  [box] No" on a text baseline with the chosen one ticked. Returns the x after "No". */
export function drawYesNo(page: PDFPage, o: YesNoOptions): number {
  const size = o.size ?? o.fontSize * 0.7, gap = o.fontSize * 0.3, text = o.textColor ?? rgb(0, 0, 0);
  let x = o.x;
  for (const [label, on] of [["Yes", o.value === true], ["No", o.value === false]] as const) {
    drawCheckbox(page, { ...boxOnBaseline(x, o.y, o.fontSize), size, checked: on, color: o.color });
    x += size + gap;
    page.drawText(label, { x, y: o.y, size: o.fontSize, font: o.font, color: text });
    x += o.font.widthOfTextAtSize(label, o.fontSize) + o.fontSize;
  }
  return x - o.fontSize;
}
