// PDF-CHECKBOXES (2026-12-16): the browser's tick box helper is the Edge Functions' one (runtime-neutral, pdf-lib only), so a box drawn
// in the browser (assessment workbook, induction, letters) and one drawn by a function look the same. See the file it re-exports.
export { BOX_BORDER, BOX_BORDER_WIDTH, TICK_INK, boxOnBaseline, drawCheckbox, drawCrossMark, drawTickMark, drawYesNo,
  type CheckboxOptions, type Square, type YesNoOptions } from "../../supabase/functions/_shared/pdf-checkbox";
