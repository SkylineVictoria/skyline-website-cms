/**
 * COURSE-FLYER-FILL (owner 2026-12-22: "For those if u find from flyer fill all stuff if not call cricos and training.gov and fill
 * other stuff"): the course details printed on a course flyer. Each value is null when the flyer does not state it; the CRICOS
 * register and Training.gov.au then fill it.
 */
export interface FlyerDetails {
  cricosCode: string | null;
  durationWeeks: number | null;
  tuitionFee: number | null;
  nonTuitionFee: number | null;
  totalCost: number | null;
  /** The course's delivery mode as the course screens store it ("Face to Face"), when the flyer says classroom / face-to-face. */
  mode: string | null;
}

const money = (value: string | undefined) => {
  if (!value) return null;
  const n = Number(value.replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 && n < 1_000_000 ? n : null;
};

export function readFlyerDetails(raw: string): FlyerDetails {
  // One line of text, single spaces: pdf.js splits words over items and lines.
  const text = raw.replace(/\s+/g, " ");
  const cricos = text.match(/CRICOS\s+COURSE\s+CODE\s*[:\-]?\s*(\d{6}[A-Z])\b/i)?.[1]
    ?? text.match(/\bCRICOS\s+CODE\s*[:\-]?\s*(\d{6}[A-Z])\b/i)?.[1] ?? null;
  // "36 Weeks of Course duration", "Total Duration: 36 weeks", "Course duration: 52 weeks".
  // rule-policy: technical course-flyer-fill 2026-12-22 owner (COURSE-FLYER-FILL): how a flyer value is read; no configurable value.
  const weeks = text.match(/(\d{1,3})\s*weeks?\s+of\s+course\s+duration/i)?.[1]
    // rule-policy: technical course-flyer-fill 2026-12-22 owner (COURSE-FLYER-FILL): how a flyer value is read; no configurable value.
    ?? text.match(/(?:total\s+)?(?:course\s+)?duration\s*[:\-]?\s*(\d{1,3})\s*weeks?/i)?.[1] ?? null;
  // rule-policy: technical course-flyer-fill 2026-12-22 owner (COURSE-FLYER-FILL): how a flyer value is read; no configurable value.
  const durationWeeks = weeks && Number(weeks) > 0 && Number(weeks) <= 260 ? Number(weeks) : null;
  const AMOUNT = "(?:AUD\\s*)?\\$\\s*([\\d,]+(?:\\.\\d{1,2})?)";
  const nonTuitionFee = money(text.match(new RegExp(`non[\\s-]*tuition[^$]{0,60}?${AMOUNT}`, "i"))?.[1]);
  // "Tuition: $9,000.00", not the "tuition" inside "Non-tuition".
  const tuitionFee = money(text.match(new RegExp(`(?<![a-z-])tuition(?:\\s+fees?)?\\s*[:\\-]?\\s*${AMOUNT}`, "i"))?.[1]);
  const totalCost = money(text.match(new RegExp(`total\\s+(?:course\\s+)?(?:cost|fees?)\\s*[:\\-]?\\s*${AMOUNT}`, "i"))?.[1])
    ?? (tuitionFee !== null && nonTuitionFee !== null ? tuitionFee + nonTuitionFee : null);
  const mode = /classroom[\s-]*based|face[\s-]*to[\s-]*face/i.test(text) ? "Face to Face" : null;
  return { cricosCode: cricos ? cricos.toUpperCase() : null, durationWeeks, tuitionFee, nonTuitionFee, totalCost, mode };
}
