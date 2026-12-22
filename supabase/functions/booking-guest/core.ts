// PUBLIC-FUNCTION-HARDENING (owner 2026-12-22: "booking_create: confirm the email and add the human check"): a guest's booking
// (not signed in). The human check (Cloudflare Turnstile, _shared/captcha.ts) runs first; then booking_create (service role) makes
// the booking, which waits for the guest to confirm it from the email. The emailed link is never returned here. Pure and injectable
// so it is tested offline (scripts/test-staff-registration.ts).
import type { CaptchaVerifier } from "../_shared/captcha.ts";

export const MAX_REQUEST_BYTES = 8192;
export interface GuestBookingDeps {
  captcha: CaptchaVerifier;
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
}
export interface GuestBookingResult { status: number; body: Record<string, unknown> }

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
// The database's own messages a guest may see (validation, slot taken, page busy, sign-in needed); anything else stays generic.
const SHOWN = new Set(["P0002", "22023", "23514", "42501"]);

export async function handleGuestBooking(body: unknown, ip: string | null, deps: GuestBookingDeps): Promise<GuestBookingResult> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: { error: "The booking could not be read." } };
  const b = body as Record<string, unknown>;
  // rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a guest booking needs a passed human check first.
  const check = await deps.captcha.verify(b.captcha, ip);
  if (!check.ok) {
    return check.reason === "unavailable"
      ? { status: 503, body: { error: "The check that you are not a robot is not available right now. Please try again later, or sign in to book.", field: "captcha" } }
      : { status: 400, body: { error: "Complete the check that you are not a robot, then book.", field: "captcha" } };
  }
  const { data, error } = await deps.rpc("booking_create", {
    p_handle: text(b.handle, 60), p_type: text(b.type, 80), p_start: text(b.start, 40), p_name: text(b.name, 200), p_email: text(b.email, 300),
    p_phone: text(b.phone, 60), p_note: text(b.note, 1200), p_timezone: text(b.timezone, 64) || null,
  });
  if (error) {
    const shown = error.code && SHOWN.has(error.code) && error.message;
    return { status: shown ? 400 : 500, body: { error: shown ? error.message : "The booking could not be made. Please try again." } };
  }
  const row = { ...(data as Record<string, unknown>) };
  delete row.token;
  return { status: 200, body: { ok: true, booking: row } };
}
