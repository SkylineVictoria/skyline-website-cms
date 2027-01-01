import { rtoZone } from "../brandText";
/**
 * ASM-RESULT-NOTICE (owner 2026-12-02): the student no longer acknowledges a result. They sign once, the declaration at submission; after
 * marking they are sent a notice (portal and email) with the result, the trainer's feedback and their appeal rights, and the date it was
 * sent is kept on the attempt (asm_attempts.result_notified_at) as the evidence they were informed. Acknowledgements signed before this
 * change are kept and still shown.
 */
export const RESULT_NOTICE_TEXT = "Your result, your trainer's feedback and your appeal rights were sent to you";

/** What the student's result view says about the notice: when it was sent, or that it follows (a final result waits for office use). */
export function resultNoticeLine(state: string, notifiedAt: string | null | undefined, finalising: boolean): string | null {
  if (state !== "returned" && state !== "final") return null;
  if (notifiedAt) return `${RESULT_NOTICE_TEXT} on ${new Date(notifiedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })} (in your portal notifications and by email).`;
  return finalising ? "You will be sent your result, your trainer's feedback and your appeal rights once the office has checked it." : null;
}

/**
 * SIGN-ONCE (owner 2026-12-02): the assessment summary sheet's student declaration, as printed on the workbook. The student's one
 * signature at submission covers it (shown on the review page with every other declaration) and it is printed in the summary
 * sheet's student box of each counted attempt.
 */
// rule-policy: technical asm-sign-once SIGN-ONCE (owner 2026-12-02): the summary sheet's printed student declaration; wording only, no configurable value.
export const SUMMARY_DECLARATION_TEXT = "I declare that I have been assessed in this unit, and I have been advised of my result. I also am aware of my appeal rights.";
