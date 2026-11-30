import { normalizePhone } from "../../supabase/functions/_shared/validation/phone";

/** Digits for https://wa.me/<digits> (country code first, no +), or null when the stored number is not understood. */
export function whatsAppDigits(phone: string | null | undefined): string | null {
  const e164 = normalizePhone(phone);
  return e164 ? e164.slice(1) : null;
}
