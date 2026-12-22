/**
 * AU-REGION (owner 2026-12-22, PRISMS-SECURITY): every Edge Function runs in Sydney (ap-southeast-2), wherever the person is, so
 * student, staff, agent and payment data is processed in Australia. Supabase otherwise runs a function in the region nearest the
 * caller. The region is pinned in the address (forceFunctionRegion), not with the x-region header, which the functions' CORS rules
 * refuse. The shared client pins every functions.invoke call (src/pages/admin/lib/supabase.ts); a direct fetch builds its address
 * with functionUrl(). scripts/test-function-region.mjs fails on any call that is not pinned.
 */
// rule-policy: regulatory au-region 2026-12-22 owner (AU-REGION): personal data is processed in Australia, Privacy Act APP 8 https://www.oaic.gov.au/privacy/australian-privacy-principles
export const FUNCTION_REGION = "ap-southeast-2";

/** The address with forceFunctionRegion=ap-southeast-2 added when it is an Edge Function address that has no region yet. */
export function pinFunctionRegion(url: string): string {
  if (!url.includes("/functions/v1/") || /[?&]forceFunctionRegion=/.test(url)) return url;
  const hash = url.indexOf("#");
  const base = hash < 0 ? url : url.slice(0, hash);
  const rest = hash < 0 ? "" : url.slice(hash);
  return `${base}${base.includes("?") ? "&" : "?"}forceFunctionRegion=${FUNCTION_REGION}${rest}`;
}

/** The Sydney address of an Edge Function: functionUrl("address-search") or with a query, functionUrl("integrations-webhook?connection=..."). */
export function functionUrl(nameAndQuery: string, base: string = String(import.meta.env.VITE_PUBLIC_SUPABASE_URL ?? "")): string {
  return pinFunctionRegion(`${base.replace(/\/$/, "")}/functions/v1/${nameAndQuery.replace(/^\//, "")}`);
}
