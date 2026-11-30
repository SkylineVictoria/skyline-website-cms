import { isMobilePhone } from "../../supabase/functions/_shared/validation/phone";

/** A usable mobile for a text message: a valid mobile number (Australian when written without a country code). */
export const textableMobile = (e164: string) => isMobilePhone(e164);
