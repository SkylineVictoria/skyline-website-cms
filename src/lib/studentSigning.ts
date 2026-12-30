import { brandText } from "./brandText";
import { isUnsignedStatus } from "./applicationStatuses";

/**
 * SIGN-BUTTON-AWAITING (owner 2026-12-22): what the student reads above an application their consultant sent them, and whether
 * they may sign it now. The page's own rule decides the Sign button (detail/page.tsx: not signed, not with the consultant, not
 * waiting for the guardian); this names the reason in plain words so the student never meets a page with no way forward.
 */
// rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): wording per hand-off state; no configurable value.
export interface StudentSigningView { canSign: boolean; message: string }

/**
 * Who may edit the application page now (the database refuses the same, migrations 20261127020517 / 20261128015517).
 * signed: the student has signed (anything past an unsigned status, or the parent / guardian still to sign) — nobody edits it.
 * readOnly: signed, a status that is not editable, or the hand-off holds it (for the student: with the consultant, a change asked,
 * or the guardian to sign; for the consultant and staff: only the guardian to sign).
 */
export function applicationLock(input: { student: boolean; status: string; handoffState: string | null | undefined; editable: boolean }) {
  const state = input.handoffState ?? "";
  const handoffBlocks = input.student ? ["with_agent", "change_requested", "waiting_guardian"].includes(state) : state === "waiting_guardian";
  // rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
  const signed = !isUnsignedStatus(input.status) || state === "waiting_guardian";
  return { signed, readOnly: !input.editable || handoffBlocks || signed };
}

export function studentSigningView(input: {
  status: string;
  handoffState: string | null | undefined;
  signedAt?: string | null;
  changeNote?: string | null;
  formatDate?: (iso: string) => string;
}): StudentSigningView {
  const day = (iso?: string | null) => (iso && input.formatDate ? ` on ${input.formatDate(iso)}` : "");
  if (input.handoffState === "waiting_guardian") {
    return { canSign: false, message: "You have signed. It is submitted once your parent or guardian signs." };
  }
  // rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
  if (!isUnsignedStatus(input.status) || input.handoffState === "submitted") {
    return { canSign: false, message: brandText(`You signed this application${day(input.signedAt)}. To correct anything now, contact SLIT Admissions.`) };
  }
  if (input.handoffState === "with_agent") {
    return { canSign: false, message: "Your consultant is making changes. You will get an email when it is ready for you to sign." };
  }
  if (input.handoffState === "change_requested") {
    const note = (input.changeNote ?? "").trim();
    return { canSign: false, message: `${note ? `You asked your consultant: “${note}”. ` : "You asked your consultant for a change. "}They will send it back to you to sign.` };
  }
  return { canSign: true, message: "Check each part below and press Edit to change anything. When everything is correct, press Next: sign." };
}
