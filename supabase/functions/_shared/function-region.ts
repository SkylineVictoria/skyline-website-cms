/**
 * AU-REGION (owner 2026-12-22, PRISMS-SECURITY): a function that calls another function, or gives a provider a webhook address,
 * pins it to Sydney (ap-southeast-2) so the work runs in Australia wherever the caller is. Same rule as src/lib/functionRegion.ts;
 * scripts/test-function-region.mjs fails on an Edge Function address that is not built here.
 */
// rule-policy: regulatory au-region 2026-12-22 owner (AU-REGION): personal data is processed in Australia, Privacy Act APP 8 https://www.oaic.gov.au/privacy/australian-privacy-principles
export const FUNCTION_REGION = "ap-southeast-2";

/** The address with forceFunctionRegion=ap-southeast-2 added when it is an Edge Function address that has no region yet. */
export function pinFunctionRegion(url: string): string {
  if (!url.includes("/functions/v1/") || /[?&]forceFunctionRegion=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}forceFunctionRegion=${FUNCTION_REGION}`;
}

/** The Sydney address of an Edge Function on this project: functionUrl(supabaseUrl, "portal-document-extract"). */
export function functionUrl(supabaseUrl: string, nameAndQuery: string): string {
  return pinFunctionRegion(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/${nameAndQuery.replace(/^\//, "")}`);
}
