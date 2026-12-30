import { reportFunctionFailure, supabase } from "@/pages/admin/lib/supabase";
import { functionUrl } from "@/lib/functionRegion";
import { pageHost } from "@/lib/tenantHost";

/** One Australian address as the address-search Edge Function (Geoscape) returns it. */
export interface AddressPick { line: string; line2: string; suburb: string; state: string; postcode: string; /** HOME-ADDRESS-SEARCH: set for an address abroad. */ country?: string }
export type AddressLookup = { kind: "ok"; suggestions: AddressPick[] } | { kind: "unavailable" };
/** How a search is made. The default asks the address-search function with the signed-in person's session. */
export type AddressSearchFn = (q: string, signal: AbortSignal) => Promise<AddressLookup>;

/**
 * Called directly rather than through the shared client: a search that fails is shown under the field, not as a screen error.
 * The caller's session token authorises the request; the page's own address says which organisation it is for.
 */
export async function searchAddress(q: string, signal: AbortSignal, country = ""): Promise<AddressLookup> {
  const url = import.meta.env.VITE_PUBLIC_SUPABASE_URL as string;
  const anon = import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY as string;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!url || !anon || !token) return { kind: "unavailable" };
  const response = await fetch(functionUrl("address-search", url), {
    method: "POST",
    signal,
    headers: { Authorization: `Bearer ${token}`, apikey: anon, "x-tenant-domain": pageHost(), "Content-Type": "application/json" },
    body: JSON.stringify(country ? { q, country } : { q }),
  });
  // rule-policy: technical address-search 2026-12-11 owner (LOGI-QUICK-QUESTIONS): moved unchanged from AddressAutocomplete; a server fault is reported.
  if (response.status >= 500) reportFunctionFailure("address-search", response.status, await response.clone().text().catch(() => ""), `Bearer ${token}`);
  const body = (await response.json().catch(() => null)) as { ok?: boolean; suggestions?: AddressPick[] } | null;
  if (!response.ok || !body?.ok || !Array.isArray(body.suggestions)) return { kind: "unavailable" };
  return { kind: "ok", suggestions: body.suggestions };
}

/** HOME-ADDRESS-SEARCH (owner 2026-12-21): addresses in one other country (Google Maps through address-search). */
export const searchAddressIn = (country: string): AddressSearchFn => (q, signal) => searchAddress(q, signal, country);

/** An address as one line: unit, street, suburb state postcode. */
/** The unit and the street of a pick on one line, for a form with one street box (agency offices and branches, referees): "Unit 801, 200 Spencer St". */
export const streetOfPick = (pick: Pick<AddressPick, "line" | "line2">) => [pick.line2, pick.line].filter(Boolean).join(", ");
export const formatAddress = (pick: AddressPick) => [pick.line2, pick.line, `${pick.suburb} ${pick.state} ${pick.postcode}`].filter(Boolean).join(", ");
