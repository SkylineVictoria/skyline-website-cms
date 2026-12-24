// SOCIAL part 5 (owner 2026-12-23): the public enquiry form. The human check runs first, then social_enquiry_save with the service role
// (which refuses while Social is off). The answer never says whether the phone or email is already known. Tested offline in scripts/test-social.ts.
import type { CaptchaVerifier } from "../_shared/captcha.ts";

// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const MAX_REQUEST_BYTES = 8192;
export interface EnquiryDeps {
  captcha: CaptchaVerifier;
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
}
const FIELDS: [string, number][] = [["name", 121], ["phone", 32], ["email", 254], ["courseId", 100], ["guardian", 120], ["code", 20], ["from", 20], ["wording", 500]];

/** BRING-A-FRIEND: the friend's page uses the same human check; it has its own switch and works while Social is off. */
const FRIEND_FIELDS: [string, number][] = [["name", 121], ["phone", 32], ["courseId", 100], ["code", 20]];
const yesNo = (v: unknown) => (v === true ? "true" : v === false ? "false" : "");

export async function handleEnquiry(body: unknown, ip: string | null, deps: EnquiryDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: { error: "The form could not be read." } };
  const b = body as Record<string, unknown>;
  const check = await deps.captcha.verify(b.captcha, ip);
  if (!check.ok) {
    return check.reason === "unavailable"
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      ? { status: 503, body: { error: "The check that you are not a robot is not working right now. Please try again later.", field: "captcha" } }
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      : { status: 400, body: { error: "Complete the check that you are not a robot, then send.", field: "captcha" } };
  }
  const friend = b.kind === "friend";
  const p: Record<string, unknown> = Object.fromEntries((friend ? FRIEND_FIELDS : FIELDS).map(([k, max]) => [k, typeof b[k] === "string" ? (b[k] as string).slice(0, max) : ""]));
  if (friend) { p.local = yesNo(b.local); p.agent = yesNo(b.agent); } else p.over18 = yesNo(b.over18);
  p.consent = b.consent === true ? "true" : "false";
  const { error } = await deps.rpc(friend ? "friend_join" : "social_enquiry_save", { p });
  if (error) {
    const shown = (error.code === "22023" || error.code === "P0002") && error.message;
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    return { status: shown ? 400 : 500, body: { error: shown ? error.message : "That did not send. Please try again." } };
  }
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return { status: 200, body: { ok: true } };
}
