/**
 * CERT-TEMPLATES (owner 2026-12-22): the stored certificate designs (public.cms_certificate_templates), and building a certificate PDF
 * from a template with the institution's details from Website Settings.
 */
import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { rasteriseLogo } from "@/pages/agency/lib/applicationPdf";
import { loadLogo } from "../../supabase/functions/_shared/notification/pdf-logo";
import type { CertificateData, CertificateDesign, CertificateLayout, CertImage } from "@/lib/certificatePdf";

export interface CertificateTemplate {
  id: string; name: string; layout: CertificateLayout; accent: string | null; dark: string | null;
  signer_name: string | null; signer_title: string | null; signature_image: string | null; nrt_logo_image: string | null;
  show_logo: boolean; show_qr: boolean; show_contact: boolean; is_default: boolean; built_in: boolean; updated_at: string;
}
// rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
export type CertificateTemplateDraft = Omit<CertificateTemplate, "id" | "is_default" | "built_in" | "updated_at">;

// rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
const COLUMNS = "id, name, layout, accent, dark, signer_name, signer_title, signature_image, nrt_logo_image, show_logo, show_qr, show_contact, is_default, built_in, updated_at";
// rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): who may change certificate templates (Admin, RTO Manager), as enforced in the database; no configurable value.
const NO_RIGHTS = "Only an Admin or an RTO Manager can change the certificate templates.";

export const draftOfCertificate = (t: CertificateTemplate): CertificateTemplateDraft => ({
  name: t.name, layout: t.layout, accent: t.accent, dark: t.dark, signer_name: t.signer_name, signer_title: t.signer_title,
  signature_image: t.signature_image, nrt_logo_image: t.nrt_logo_image, show_logo: t.show_logo, show_qr: t.show_qr, show_contact: t.show_contact,
});
export const designOf = (t: CertificateTemplateDraft): CertificateDesign => ({
  layout: t.layout, accent: t.accent, dark: t.dark, signerName: t.signer_name, signerTitle: t.signer_title,
  showLogo: t.show_logo, showQr: t.show_qr, showContact: t.show_contact,
});

export async function listCertificateTemplates(): Promise<CertificateTemplate[]> {
  const { data, error } = await supabase.from("cms_certificate_templates").select(COLUMNS)
    // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
    .order("is_default", { ascending: false }).order("built_in", { ascending: false }).order("name");
  if (error) throw new Error(friendlyDbError(error));
  return (data ?? []) as CertificateTemplate[];
}
const clean = (d: CertificateTemplateDraft): CertificateTemplateDraft => ({
  ...d, name: d.name.trim(), signer_name: d.signer_name?.trim() || null, signer_title: d.signer_title?.trim() || null,
});
export async function saveCertificateTemplate(id: string, draft: CertificateTemplateDraft): Promise<CertificateTemplate> {
  const { data, error } = await supabase.from("cms_certificate_templates").update(clean(draft)).eq("id", id).select(COLUMNS);
  if (error) throw new Error(/duplicate key/i.test(error.message) ? "A template with that name already exists." : friendlyDbError(error));
  if (!data?.length) throw new Error(NO_RIGHTS);
  return data[0] as CertificateTemplate;
}
export async function createCertificateTemplate(draft: CertificateTemplateDraft): Promise<CertificateTemplate> {
  const row = clean(draft);
  if (!row.name) throw new Error("Give the new template a name.");
  const { data, error } = await supabase.from("cms_certificate_templates").insert(row).select(COLUMNS);
  if (error) throw new Error(/duplicate key/i.test(error.message) ? "A template with that name already exists." : /row-level security/i.test(error.message) ? NO_RIGHTS : friendlyDbError(error));
  return (data ?? [])[0] as CertificateTemplate;
}
export async function setDefaultCertificateTemplate(id: string): Promise<void> {
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  const { error } = await supabase.rpc("cms_certificate_template_set_default", { p_id: id });
  if (error) throw new Error(friendlyDbError(error));
}
export async function deleteCertificateTemplate(id: string): Promise<void> {
  const { data, error } = await supabase.from("cms_certificate_templates").delete().eq("id", id).select("id");
  if (error) throw new Error(friendlyDbError(error));
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  if (!data?.length) throw new Error("The built-in designs and the default template cannot be deleted.");
}

/** A PNG or JPEG file as a data URL for the template (signature, NRT logo); other files and anything over 280 KB are refused. */
export async function imageFileToDataUrl(file: File): Promise<string> {
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): a signature / logo image is a PNG or JPEG up to 280 KB (the database allows about 300 KB); no configurable value.
  if (!["image/png", "image/jpeg"].includes(file.type)) throw new Error("Use a PNG or JPEG image.");
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  if (file.size > 280 * 1024) throw new Error("The image is too large: keep it under 280 KB.");
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${file.type};base64,${btoa(bin)}`;
}
const fromDataUrl = (url: string | null): CertImage | null => {
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(url ?? "");
  return m ? { type: m[1] === "png" ? "png" : "jpg", bytes: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) } : null;
};
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

let fontCache: Promise<{ sans: Uint8Array; sansBold: Uint8Array; serif: Uint8Array; serifBold: Uint8Array; serifItalic: Uint8Array }> | null = null;
const fonts = () => (fontCache ??= Promise.all([
  import("../../supabase/functions/_shared/pdf-fonts-arimo"), import("../../supabase/functions/_shared/pdf-fonts-tinos"),
]).then(([a, t]) => ({ sans: b64(a.ARIMO_REGULAR), sansBold: b64(a.ARIMO_BOLD), serif: b64(t.TINOS_REGULAR), serifBold: b64(t.TINOS_BOLD), serifItalic: b64(t.TINOS_ITALIC) })));

/** CERT-NRT-DEFAULT (owner 2026-12-23): the official Nationally Recognised Training logo (from the NRT logo specifications on training.gov.au),
 *  printed when a template has no logo file of its own. It must appear on AQF certificates and statements of attainment within SLIT's scope. */
// rule-policy: regulatory cert-nrt-default 2026-12-23 owner (CERT-NRT-DEFAULT): the official NRT logo is the default; source https://www.asqa.gov.au/node/1764; no configurable value.
export const NRT_LOGO_DEFAULT_URL = "/certificates/nrt-logo.png";
let nrtCache: Promise<CertImage | null> | null = null;
const defaultNrtLogo = () => (nrtCache ??= fetch(NRT_LOGO_DEFAULT_URL)
  .then(async (r) => (r.ok ? { type: "png" as const, bytes: new Uint8Array(await r.arrayBuffer()) } : null)).catch(() => null));

let brandCache: Promise<{ institution: CertificateData["institution"]; logo: CertImage | null }> | null = null;
/** Website Settings: the name, contact details, RTO / CRICOS / ABN and the logo printed on every certificate. */
export const certificateBrand = () => (brandCache ??= (async () => {
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  const { data } = await supabase.from("cms_settings").select("name, legal_name, address, phone, email, website, rto, cricos, abn, logo").order("id", { ascending: true }).limit(1);
  const s = ((data ?? [])[0] ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const logo = str(s.logo) ? await loadLogo(s.logo, window.location.origin, fetch, window.location.protocol === "http:", rasteriseLogo).catch(() => null) : null;
  return {
    logo: logo ? { bytes: logo.bytes, type: logo.type } : null,
    institution: { name: str(s.name) ?? brandText("Skyline Institute of Technology"), legalName: str(s.legal_name), address: str(s.address), phone: str(s.phone), email: str(s.email),
      website: str(s.website), rto: str(s.rto), cricos: str(s.cricos), abn: str(s.abn) },
  };
})());

/** The certificate PDF for a record with a template's design. */
export async function certificatePdf(data: Omit<CertificateData, "institution">, template: CertificateTemplateDraft): Promise<Uint8Array> {
  // rule-policy: regulatory cert-nrt-default 2026-12-23 owner (CERT-NRT-DEFAULT): the official NRT logo is the default; source https://www.asqa.gov.au/node/1764; no configurable value.
  const [{ buildCertificatePdf }, f, brand, nrtDefault] = await Promise.all([import("@/lib/certificatePdf"), fonts(), certificateBrand(),
    template.nrt_logo_image ? Promise.resolve(null) : defaultNrtLogo()]);
  return buildCertificatePdf({ ...data, institution: brand.institution }, designOf(template),
    // rule-policy: regulatory cert-nrt-default 2026-12-23 owner (CERT-NRT-DEFAULT): the official NRT logo is printed by default (Standards for RTOs, AQF certification documentation; https://www.asqa.gov.au/node/1764); no configurable value.
    { ...f, logo: brand.logo, signature: fromDataUrl(template.signature_image), nrtLogo: fromDataUrl(template.nrt_logo_image) ?? nrtDefault });
}
