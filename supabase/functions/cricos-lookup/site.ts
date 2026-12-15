// CRICOS-SITE (owner 2026-12-15: "dont see CRICOS API getting called ... we need to call CRICOS also and grab data from it"; "its wrong"
// on "data.gov.au is down for maintenance"): the CRICOS register itself (cricos.education.gov.au), read when the data.gov.au copy cannot
// be (it was in scheduled maintenance on 15-16 Dec 2026) or when a course is looked up by its qualification code. The provider's page
// lists its courses; a row opens (ASP.NET postback -> 302) the course's public page (CourseDetails.aspx?CourseId=), whose labelled fields
// are turned into the same rows as data.gov.au's (Courses / Course Locations / Institutions), so mapCricos maps both the same way.
// Read only; nothing is written.
// rule-policy: technical cricos-site 2026-12-15 owner (CRICOS-SITE): source of the CRICOS register entry; no configurable value.
import type { RawCricos, Row } from "./cricos.ts";

export const SITE = "https://cricos.education.gov.au";
export class SiteError extends Error {}

const decode = (text: string) => text.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const plain = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** The hidden ASP.NET fields a postback must send back. */
export function hiddenFields(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"/g)) out[m[1]] = decode(m[2]);
  return out;
}

/** The provider page's course list: row index (the postback argument), name, level, weeks. */
export function parseCourseList(html: string): { index: number; name: string; level: string; weeks: string }[] {
  const out: { index: number; name: string; level: string; weeks: string }[] = [];
  for (const m of html.matchAll(/<tr[^>]*courseList\$gridSearchResults[^>]*click-(\d+)[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => plain(c[1]));
    if (cells[0]) out.push({ index: Number(m[1]), name: cells[0], level: cells[1] ?? "", weeks: cells[2] ?? "" });
  }
  return out;
}

/** A course page's labelled values (span id after ctl00_cphDefaultPage_ -> text; <br/> kept as "\n"). */
function spans(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<span id="ctl00_cphDefaultPage_([A-Za-z0-9_]+)"[^>]*>([\s\S]*?)<\/span>/g)) {
    out.set(m[1], decode(m[2].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"));
  }
  return out;
}

/** A course page as data.gov.au-shaped rows. */
export function parseCourseDetail(html: string): RawCricos {
  const s = spans(html);
  const get = (key: string) => s.get(`courseDetail_${key}`) ?? null;
  const find = (re: RegExp) => { for (const [k, v] of s) if (k.startsWith("courseDetail_") && re.test(k)) return v; return null; };
  const provider = html.match(/lnkProviderCode"[^>]*>([\s\S]*?)<\/a>/)?.[1];
  const providerCode = provider ? plain(provider) : null;
  const course: Row = {
    "CRICOS Course Code": get("lblCourseCode"), "Course Name": get("lblCourseName"), "VET National Code": get("lblVetNationalCode"),
    "CRICOS Provider Code": providerCode, "Course Level": get("lblCourseLevel"), "Course Language": get("lblCourseLanguage"),
    "Duration (Weeks)": get("lblDuration"), "Dual Qualification": get("lblDualQualification"), "Foundation Studies": get("lblFoundationStudies"),
    // the site lists registered courses only
    "Expired": "No",
    "Work Component": get("lblWorkComponent"),
    "Work Component Hours/Week": find(/WorkComponent.*(PerWeek|Week.*Hours|Hours.*Week)/i),
    "Work Component Weeks": find(/WorkComponent.*Weeks$/i),
    "Work Component Total Hours": find(/WorkComponent.*Total/i),
    "Tuition Fee": get("lblTuition"), "Non Tuition Fee": get("lblNonTuition"), "Estimated Total Course Cost": get("lblTotalCourseCost"),
    "Institution Name": s.get("institutionDetail_lblInstitutionName") ?? null,
  };
  for (const n of [1, 2]) for (const level of ["Broad", "Narrow", "Detailed"]) course[`Field of Education ${n} ${level} Field`] = get(`lblFieldOfEducation${level}${n}`);
  // postal address: lines, then city, then "State postcode"
  const lines = (s.get("institutionDetail_lblInstitutionPostalAddress") ?? "").split("\n").filter(Boolean);
  const last = lines.length >= 2 ? lines[lines.length - 1] : "", postcode = last.match(/(\d{4})$/)?.[1] ?? null;
  const institution: Row = {
    "CRICOS Provider Code": providerCode, "Institution Name": s.get("institutionDetail_lblInstitutionName") ?? null,
    "Trading Name": s.get("institutionDetail_lblInstitutionTradingName") ?? null, "Institution Type": s.get("institutionDetail_lblInstitutionType") ?? null,
    "Institution Capacity": s.get("institutionDetail_lblLocationCapacity") ?? null,
    "Postal Address City": lines.length >= 3 ? lines[lines.length - 2] : null,
    "Postal Address State": last ? last.replace(/\s*\d{4}$/, "").trim() || null : null, "Postal Address Postcode": postcode,
  };
  lines.slice(0, Math.max(0, lines.length - 2)).slice(0, 4).forEach((line, i) => { institution[`Postal Address Line ${i + 1}`] = line; });
  // "VIC - Skyline Institute of Technology - Location owned and operated by provider"
  const courseLocations: Row[] = [...s.entries()].filter(([k]) => /^courseLocationList_.*lblCourseLocations$/.test(k)).map(([, v]) => {
    const parts = v.split(" - ");
    return { "Location State": parts[0] ?? null, "Location Name": parts.length > 2 ? parts.slice(1, -1).join(" - ") : parts[1] ?? v, "Location City": null };
  });
  return { courses: [course], courseLocations, institutions: [institution], locations: [] };
}

type Jar = Map<string, string>;
async function call(url: string, jar: Jar, body?: Record<string, string>): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(20_000),
      headers: { Accept: "text/html", ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      body: body ? new URLSearchParams(body).toString() : undefined,
    });
  } catch { throw new SiteError("cricos.education.gov.au did not respond."); }
  for (const c of response.headers.getSetCookie?.() ?? []) { const [pair] = c.split(";"); const i = pair.indexOf("="); if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); }
  return response;
}

/** Reads the provider's courses from the CRICOS site, opening rows (best name match first) until `want` accepts one. */
export async function siteFind(providerCode: string, want: (raw: RawCricos) => boolean, nameHint?: string | null): Promise<RawCricos | null> {
  const jar: Jar = new Map();
  const page = `${SITE}/Institution/InstitutionDetails.aspx?ProviderCode=${encodeURIComponent(providerCode)}`;
  const first = await call(page, jar);
  if (!first.ok) { await first.body?.cancel().catch(() => {}); throw new SiteError(`cricos.education.gov.au returned HTTP ${first.status}.`); }
  const html = await first.text();
  const rows = parseCourseList(html), hidden = hiddenFields(html);
  if (!rows.length) return null;
  const hint = (nameHint ?? "").trim().toLowerCase();
  const order = hint ? [...rows.filter((r) => r.name.toLowerCase() === hint), ...rows.filter((r) => r.name.toLowerCase() !== hint)] : rows;
  for (const row of order.slice(0, 40)) {
    const post = await call(page, jar, { ...hidden, __EVENTTARGET: "ctl00$cphDefaultPage$courseList$gridSearchResults", __EVENTARGUMENT: `click-${row.index}` });
    const to = post.headers.get("location"); await post.body?.cancel().catch(() => {});
    const id = to?.match(/CourseId=(\d+)/)?.[1];
    if (!id) continue;
    const detail = await call(`${SITE}/Course/CourseDetails.aspx?CourseId=${id}`, jar);
    if (!detail.ok) { await detail.body?.cancel().catch(() => {}); continue; }
    const raw = parseCourseDetail(await detail.text());
    if (want(raw)) return raw;
  }
  return null;
}
