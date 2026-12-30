import { forTenant } from "../_shared/tenant.ts";
import { clean, CODE_PATTERN, mapCricos, RESOURCES, SITE_PROVIDER_CODE, toBoolean, toInteger, toMoney, toText, type RawCricos, type Row } from "./cricos.ts";
import { perRto, rtoCricos } from "../_shared/per-rto.ts";
import { SiteError, siteFind } from "./site.ts";

// Reads the public CRICOS register for one course code. Never writes to the database; the CMS saves the reviewed
// values through rto_course_cricos_save. JWT verification stays on (signed-in CMS users only).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const API = "https://data.gov.au/data/api/3/action/datastore_search";
const HOUR = 3_600_000;
// Kept per organisation: an answer says whether the course is under the organisation's own provider code.
const kept = perRto(() => new Map<string, { expires: number; body: unknown }>());

function json(body: unknown, status = 200, cached = false) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json",
      "Cache-Control": status === 200 ? "private, max-age=3600" : "no-store", "X-Cricos-Cache": cached ? "hit" : "miss" },
  });
}

class RegisterError extends Error {}
async function search(resource: string, filters: Record<string, string>, limit = 100): Promise<Row[]> {
  const url = `${API}?resource_id=${resource}&limit=${limit}&filters=${encodeURIComponent(JSON.stringify(filters))}`;
  let response: Response;
  try {
    response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Accept: "application/json" } });
  } catch { throw new RegisterError("data.gov.au did not respond."); }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new RegisterError(`data.gov.au returned HTTP ${response.status}.`); }
  const body = await response.json().catch(() => null) as { success?: boolean; result?: { records?: unknown } } | null;
  if (!body?.success || !Array.isArray(body.result?.records)) throw new RegisterError("data.gov.au returned an unexpected response.");
  return clean(body.result.records.filter((row): row is Row => !!row && typeof row === "object"));
}

/** The response for one register entry (raw rows kept in the snapshot so the CMS can reset a field without re-mapping). */
function entry(raw: RawCricos, source: string) {
  const mapped = mapCricos(raw);
  const fetchedAt = new Date().toISOString();
  return { ...mapped, source, fetched_at: fetchedAt, snapshot: { fetched_at: fetchedAt, source, raw, fields: mapped.fields, locations: mapped.locations } };
}
const PROVIDER = /^[0-9]{5}[A-Z]$/;
const SITE_NAME = "cricos.education.gov.au";

Deno.serve(forTenant(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const input = await req.json().catch(() => null) as { cricos_code?: unknown; provider_code?: unknown; vet_code?: unknown; course_name?: unknown } | null;
  // CRICOS-SITE (owner 2026-12-15): { provider_code, vet_code, course_name? }: the provider's course with that qualification code, read from
  // the CRICOS register itself (cricos.education.gov.au; the course name only orders the rows tried).
  if (typeof input?.provider_code === "string" && typeof input?.vet_code === "string") {
    const provider = input.provider_code.trim().toUpperCase(), vet = input.vet_code.trim().toUpperCase();
    if (!PROVIDER.test(provider)) return json({ error: "A CRICOS provider code is five digits and a letter, e.g. 04114B." }, 400);
    if (!/^[A-Z0-9]{3,12}$/.test(vet)) return json({ error: "Give the qualification code, e.g. CPC30326." }, 400);
    const key = `vet:${provider}:${vet}`, hit = kept.value.get(key);
    if (hit && hit.expires > Date.now()) return json(hit.body, 200, true);
    try {
      const raw = await siteFind(provider, r => String(r.courses[0]?.["VET National Code"] ?? "").toUpperCase() === vet, typeof input.course_name === "string" ? input.course_name : null);
      if (!raw) return json({ error: `${vet} is not on the CRICOS register under provider ${provider}.` }, 404);
      const body = entry(raw, SITE_NAME);
      kept.value.set(key, { expires: Date.now() + HOUR, body });
      return json(body);
    } catch (error) {
      return json({ error: `The CRICOS register could not be read: ${error instanceof Error ? error.message : "error"}` }, 502);
    }
  }
  // { provider_code }: every course this provider has on the CRICOS register (summary rows for the bulk sync).
  if (typeof input?.provider_code === "string") {
    const provider = input.provider_code.trim().toUpperCase();
    if (!/^[0-9]{5}[A-Z]$/.test(provider)) return json({ error: "A CRICOS provider code is five digits and a letter, e.g. 04114B." }, 400);
    try {
      const rows = await search(RESOURCES.courses, { "CRICOS Provider Code": provider }, 1000);
      return json({ provider_code: provider, courses: rows.map(row => ({
        cricos_course_code: toText(row["CRICOS Course Code"])?.toUpperCase() ?? null, vet_national_code: toText(row["VET National Code"]),
        course_name: toText(row["Course Name"]), duration_weeks: toInteger(row["Duration (Weeks)"]),
        total_cost: toMoney(row["Estimated Total Course Cost"]), expired: toBoolean(row.Expired) === true,
      })).filter(row => row.cricos_course_code) });
    } catch (error) {
      return json({ error: `The CRICOS register could not be read: ${error instanceof Error ? error.message : "error"}` }, 502);
    }
  }
  const code = typeof input?.cricos_code === "string" ? input.cricos_code.trim().toUpperCase() : "";
  if (!CODE_PATTERN.test(code)) return json({ error: "A CRICOS course code is six digits and a letter, e.g. 112739C." }, 400);

  const hit = kept.value.get(code);
  if (hit && hit.expires > Date.now()) return json(hit.body, 200, true);
  try {
    const courses = await search(RESOURCES.courses, { "CRICOS Course Code": code });
    if (!courses.length) return json({ error: `${code} was not found on the CRICOS register.` }, 404);
    const provider = String(courses[0]["CRICOS Provider Code"] ?? "").trim();
    const [courseLocations, institutions, locations] = await Promise.all([
      search(RESOURCES.courseLocations, { "CRICOS Course Code": code }),
      provider ? search(RESOURCES.institutions, { "CRICOS Provider Code": provider }) : Promise.resolve([]),
      provider ? search(RESOURCES.locations, { "CRICOS Provider Code": provider }) : Promise.resolve([]),
    ]);
    const raw: RawCricos = { courses, courseLocations, institutions, locations };
    const body = entry(raw, "data.gov.au");
    kept.value.set(code, { expires: Date.now() + HOUR, body });
    return json(body);
  } catch (error) {
    if (error instanceof RegisterError) {
      // CRICOS-SITE: data.gov.au down (scheduled maintenance answers 503): read the CRICOS site for the provider's course with this code
      const provider = typeof input?.provider_code === "string" && PROVIDER.test(input.provider_code.trim().toUpperCase()) ? input.provider_code.trim().toUpperCase() : rtoCricos(SITE_PROVIDER_CODE);
      try {
        const raw = await siteFind(provider, r => String(r.courses[0]?.["CRICOS Course Code"] ?? "").toUpperCase() === code);
        if (raw) { const body = entry(raw, SITE_NAME); kept.value.set(code, { expires: Date.now() + HOUR, body }); return json(body); }
        return json({ error: `${code} was not found on the CRICOS register under provider ${provider} (data.gov.au: ${error.message}).` }, 404);
      } catch (siteError) {
        return json({ error: `The CRICOS register could not be read: ${error.message} ${siteError instanceof SiteError ? siteError.message : ""}`.trim() }, 502);
      }
    }
    console.error("cricos-lookup unexpected error", error instanceof Error ? error.name : "unknown");
    return json({ error: "The CRICOS register could not be read." }, 502);
  }
}));
