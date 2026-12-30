import { brandText } from "@/lib/brandText";
import { buildSubmissionPdf, loadLogo, type LogoFormat } from "../../../../supabase/functions/_shared/notification/submission-pdf";
import type { ImageData } from "../../../../supabase/functions/_shared/notification/pdf-layout";
import { appendSignedPage, hasSignedParts, signedBy, type SignedParts } from "../../../../supabase/functions/_shared/notification/signed-page";
import { buildApplicationFormPdf, type ApplicationFormData, type ApplicationFormTemplate } from "../../../../supabase/functions/_shared/notification/application-form";
import { supabase } from "@/pages/admin/lib/supabase";
import { currentPortalScope } from "@/lib/portalScope";
import type { ApplicationDetail } from "@/pages/agency/lib/portalApplications";
import { isUnsignedStatus } from "@/lib/applicationStatuses";

/** The browser can turn a WebP, GIF or SVG logo into a PNG through a canvas (the Edge runtime cannot). null when it cannot be drawn. */
export async function rasteriseLogo(bytes: Uint8Array, format: LogoFormat): Promise<ImageData | null> {
  const type = format === "svg" ? "image/svg+xml" : format === "webp" ? "image/webp" : "image/gif";
  const url = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type }));
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error("decode")); img.src = url; });
    const scale = Math.min(1, 600 / Math.max(1, image.naturalWidth || image.width));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((image.naturalWidth || image.width || 300) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || image.height || 100) * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return png ? { bytes: new Uint8Array(await png.arrayBuffer()), type: "png" } : null;
  } catch {
    return null;
  } finally { URL.revokeObjectURL(url); }
}

/** The letterhead from Website Settings (name, logo, colour, timezone); anything missing only degrades the look, never the download. */
async function branding(): Promise<{ institution: string; logo: ImageData | null; primary: string | null; timezone: string | null }> {
  const fallback = { institution: currentPortalScope()?.name || brandText("Skyline Institute of Technology"), logo: null, primary: null, timezone: null };
  try {
    const { data, error } = await supabase.from("cms_settings").select("name, logo, primary_color, theme_configured, timezone").order("id", { ascending: true }).limit(1);
    const row = !error && Array.isArray(data) && data[0] ? data[0] as Record<string, unknown> : null;
    if (!row) return fallback;
    const logo = typeof row.logo === "string" && row.logo.trim() ? await loadLogo(row.logo, window.location.origin, fetch, window.location.protocol === "http:", rasteriseLogo) : null;
    return {
      institution: String(row.name ?? "").trim() || fallback.institution, logo,
      primary: row.theme_configured === true && typeof row.primary_color === "string" ? row.primary_color : null,
      timezone: typeof row.timezone === "string" ? row.timezone : null,
    };
  } catch {
    return fallback;
  }
}

/** Builds the application PDF in the browser from the loaded record (the same branded builder as the submission email) and saves it. */
export async function downloadApplicationPdf(application: ApplicationDetail): Promise<void> {
  const brand = await branding();
  const bytes = (await houseStylePdf(application, brand)) ?? await buildSubmissionPdf({
    reference: application.reference || "Draft",
    institution: brand.institution,
    version: application.version,
    submittedAt: application.submittedAt,
    snapshot: { ...application.data, courses: application.courses },
    branding: { primary: brand.primary, logo: brand.logo, timezone: brand.timezone },
  });
  const url = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `application-${(application.reference || application.id).replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
  document.body.appendChild(link); // some browsers ignore a click on a detached link
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Records an administrator opening or exporting application data. The audit log accepts no direct client writes, so this goes through
 * portal_log_admin_access, which only administrators may call. A failed log stops the download; the one exception is a database that
 * does not have the function yet (not released), where downloads keep working unlogged.
 */
export async function logAdminAccess(applicationId: string, action: "document_viewed" | "document_downloaded" | "pdf_exported", detail: Record<string, unknown> = {}): Promise<void> {
  const { error } = await supabase.rpc("portal_log_admin_access", { p_application_id: applicationId, p_action: action, p_detail: detail });
  if (!error) return;
  if (error.code === "PGRST202" || error.code === "42883") return;
  throw new Error(`The access could not be logged, so nothing was opened. ${error.message}`);
}

/**
 * SIGNED-APPLICATION (owner 2026-11-27): what was signed (public.application_signed_copy): the drawn signatures, the declarations with the
 * wording the student agreed to (stored with its version, not today's text), the parent / guardian, the submission snapshot, and the
 * signed copy the portal keeps (made by the submission email). No signing certificate details (IP, signing key, user agent, hashes)
 * ever reach the page or the PDF: they stay in the database.
 */
export interface SignedCopy extends SignedParts {
  declarations: (SignedParts["declarations"][number] & { key: string; version: string | null; guardian: string | null; guardianRelationship: string | null })[];
  handoff: { state: string | null; signedAt: string | null; signedBy: string | null } | null;
  storedCopy: { version: number; fileName: string; createdAt: string } | null;
  submission: { reference: string | null; submittedAt: string | null; version: number | null; snapshot: Record<string, unknown> } | null;
  /** APPLICATION-FORM-TEMPLATES: the Application form template recorded when the student signed, and the institute's details. */
  formTemplate?: (ApplicationFormTemplate & { id: string | null; version: number | null; name: string }) | null;
  institute?: { name?: string; legalName?: string; address?: string; phone?: string; email?: string; website?: string; rto?: string; cricos?: string; abn?: string; logoUrl?: string | null } | null;
}

export async function getSignedCopy(applicationId: string): Promise<SignedCopy | null> {
  const { data, error } = await supabase.rpc("application_signed_copy", { p_application: applicationId });
  if (error) return null;
  // APPLICATION-DATES (owner 2026-12-16): after an Admin corrected the submitted date, the dates printed beside the signatures follow it
  // (the signing record itself keeps the real time). 0 when nothing was corrected (or before the release).
  const shift = await supabase.rpc("application_signed_date_shift", { p_application: applicationId });
  const days = !shift.error && typeof shift.data === "number" ? shift.data : 0;
  return days ? shiftSignedCopy(data as SignedCopy, days, false) : data as SignedCopy;
}

/** The same Melbourne time of day, `days` days later / earlier (the signed parts of a corrected application). */
const shiftDay = (iso: string | null | undefined, days: number): string | null => {
  if (!iso || !days) return iso ?? null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const wall = (t: number) => {
    const p = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(t));
    const g = (k: string) => Number(p.find((x) => x.type === k)?.value ?? 0);
    return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
  };
  const frac = ((ms % 1000) + 1000) % 1000, base = ms - frac, target = wall(base) + days * 86_400_000;
  let guess = target - (wall(base) - base);
  guess = target - (wall(guess) - guess);
  return new Date(guess + frac).toISOString();
};
/** The signed copy with its signing dates moved by `days` days (withSubmitted: the submission date too). */
export function shiftSignedCopy(copy: SignedCopy, days: number, withSubmitted: boolean): SignedCopy {
  if (!days) return copy;
  return {
    ...copy,
    signatures: copy.signatures.map((s) => ({ ...s, signedAt: shiftDay(s.signedAt, days) ?? s.signedAt })),
    declarations: copy.declarations.map((d) => ({ ...d, at: shiftDay(d.at, days) ?? d.at })),
    guardian: copy.guardian ? { ...copy.guardian, at: shiftDay(copy.guardian.at, days) ?? copy.guardian.at } : copy.guardian,
    signedAt: shiftDay(copy.signedAt, days),
    handoff: copy.handoff ? { ...copy.handoff, signedAt: shiftDay(copy.handoff.signedAt, days) } : copy.handoff,
    submission: copy.submission && withSubmitted ? { ...copy.submission, submittedAt: shiftDay(copy.submission.submittedAt, days) } : copy.submission,
  };
}

/** Who signed and when, for the card ("Signed by <student> on <date>"). */
export function signedSummary(copy: SignedCopy, fallbackName: string): { name: string; at: string | null } {
  const who = signedBy(copy, fallbackName);
  return { name: who.name, at: who.at || copy.handoff?.signedAt || copy.submission?.submittedAt || null };
}

/** The portal's stored signed copy (made by the submission email), or null when there is none yet. */
async function storedSignedCopy(applicationId: string): Promise<Uint8Array | null> {
  const { data, error } = await supabase.rpc("application_signed_copy_file", { p_application: applicationId });
  if (error || !data || typeof (data as { content?: unknown }).content !== "string") return null;
  return Uint8Array.from(atob((data as { content: string }).content), (c) => c.charCodeAt(0));
}

/**
 * The signed application: the stored copy when the portal has one; otherwise built here the same way the email worker builds it
 * (the submitted form from the submission snapshot, then the signature page from the shared builder).
 */
export async function buildSignedApplicationPdf(application: ApplicationDetail, copy: SignedCopy): Promise<Uint8Array> {
  if (copy.storedCopy) {
    const stored = await storedSignedCopy(application.id);
    if (stored) return stored;
  }
  return renderSignedApplicationPdf(application, copy);
}

/** The signed application built here from what was signed (never the stored copy): the way the email worker builds it. */
export async function renderSignedApplicationPdf(application: ApplicationDetail, copy: SignedCopy): Promise<Uint8Array> {
  const brand = await branding();
  const submission = copy.submission;
  const reference = submission?.reference || application.reference || "Draft";
  // The Application form template recorded at signing prints the whole document, the same as the emailed copy.
  if (copy.formTemplate) return buildApplicationFormPdf(copy.formTemplate, await formData(application, copy, brand));
  const form = await buildSubmissionPdf({
    reference, institution: brand.institution, version: submission?.version ?? application.version,
    submittedAt: submission?.submittedAt ?? application.submittedAt,
    snapshot: submission?.snapshot ?? { ...application.data, courses: application.courses },
    branding: { primary: brand.primary, logo: brand.logo, timezone: brand.timezone },
  });
  return hasSignedParts(copy) ? appendSignedPage(form, copy, { reference, studentName: application.studentName || "", timezone: brand.timezone }) : form;
}

const dataUrlOf = (image: ImageData | null) => {
  if (!image) return null;
  let binary = "";
  for (let i = 0; i < image.bytes.length; i += 0x8000) binary += String.fromCharCode(...image.bytes.subarray(i, i + 0x8000));
  return `data:image/${image.type === "jpg" ? "jpeg" : "png"};base64,${btoa(binary)}`;
};
/** What the Application form template prints for this application: the submission, what was signed, the institute (logo as a picture). */
async function formData(application: ApplicationDetail, copy: SignedCopy, brand: Awaited<ReturnType<typeof branding>>): Promise<ApplicationFormData> {
  const submission = copy.submission;
  const institute = copy.institute ?? {};
  return {
    reference: submission?.reference || application.reference || "Draft", submittedAt: submission?.submittedAt ?? application.submittedAt,
    institution: institute.name || brand.institution, timezone: brand.timezone, snapshot: submission?.snapshot ?? { ...application.data, courses: application.courses },
    signed: copy, studentName: application.studentName || "",
    institute: { ...institute, name: institute.name || brand.institution, logo: dataUrlOf(brand.logo) },
  };
}

/** The template editor's preview: a template (as being edited) printed for an application, or for the sample application. */
export async function previewApplicationForm(template: ApplicationFormTemplate, applicationId: string | null, fields?: { form: unknown; answers: Record<string, string> }): Promise<Uint8Array> {
  const { sampleApplicationFormData } = await import("../../../../supabase/functions/_shared/notification/application-form");
  const brand = await branding();
  if (!applicationId) {
    const sample = sampleApplicationFormData();
    // DYNAMIC-DOCUMENTS: the made-up answers of the version's own fields
    if (fields?.form) { const snap = sample.snapshot as { values?: Record<string, unknown> }; sample.snapshot = { ...snap, values: { ...snap.values, ...fields.answers }, form: { fields: fields.form } }; }
    const { data } = await supabase.from("cms_settings").select("name, legal_name, address, phone, email, website, rto, cricos, abn").order("id", { ascending: true }).limit(1);
    const row = (Array.isArray(data) && data[0] ? data[0] : {}) as Record<string, string | null>;
    return buildApplicationFormPdf(template, { ...sample, institution: row.name || brand.institution, timezone: brand.timezone,
      institute: { name: row.name ?? undefined, legalName: row.legal_name ?? undefined, address: row.address ?? undefined, phone: row.phone ?? undefined, email: row.email ?? undefined,
        website: row.website ?? undefined, rto: row.rto ?? undefined, cricos: row.cricos ?? undefined, abn: row.abn ?? undefined, logo: dataUrlOf(brand.logo) } });
  }
  const copy = await getSignedCopy(applicationId);
  if (!copy || !copy.submission) throw new Error("That application has no submission to print yet.");
  // Only these columns are readable from the browser (20261123165817); the rest comes from the authorised signed copy.
  // rule-policy: technical student-page-fixes 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.4): fallback to the signed copy's own values; fixed, no configurable value.
  const { data: app } = await supabase.from("enrollment_applications").select("id, reference, submitted_at").eq("id", applicationId).maybeSingle();
  const detail = { id: applicationId, reference: app?.reference ?? copy.submission.reference ?? "", studentName: "", submittedAt: app?.submitted_at ?? copy.submission.submittedAt ?? null, version: copy.submission.version ?? 1, data: {}, courses: [] } as unknown as ApplicationDetail;
  return buildApplicationFormPdf(template, await formData(detail, copy, brand));
}

/**
 * HOUSE-STYLE (owner 2026-11-28: every form in the same design): the application as the Application form prints it. A signed one prints
 * from the form recorded at signing (with its signature); one not signed yet from today's default form, with "Not signed yet".
 * null when there is no Application form (the earlier built-in layout is used then).
 */
async function houseStylePdf(application: ApplicationDetail, brand: Awaited<ReturnType<typeof branding>>): Promise<Uint8Array | null> {
  try {
    const copy = await getSignedCopy(application.id);
    // rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
    const signedNow = !!copy && (copy.signatures.length > 0 || copy.declarations.length > 0) && !isUnsignedStatus(application.status);
    if (copy && signedNow && copy.formTemplate) return await buildApplicationFormPdf(copy.formTemplate, await formData(application, copy, brand));
    const { data, error } = await supabase.rpc("application_form_default", { p_application: application.id });
    if (error || !data) return null;
    const live = { ...(copy ?? { signatures: [], declarations: [], guardian: null, handoff: null, storedCopy: null }), submission: null, formTemplate: null,
      institute: (data as { institute?: SignedCopy["institute"] }).institute ?? copy?.institute ?? null } as SignedCopy;
    const formInput = await formData(application, live, brand);
    return await buildApplicationFormPdf(data as ApplicationFormTemplate, { ...formInput, signed: null, submittedAt: application.submittedAt ?? null });
  } catch {
    return null;
  }
}
