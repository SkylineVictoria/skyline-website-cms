// ACM (SLIT-ACM-001..009, client 2026-12-10): Agent Commission Management RPCs. Every rule (roles, agency isolation, amounts, GST,
// rounding, eligibility, batching, locking, payments, Standard 4 / 7) is enforced in the database; these are thin calls and the screens
// show the database's message as it is. A financial action may need two-step sign-in (AAL2) when the Business Rule acm.mfa_required is on:
// the error then carries hint "mfa_required" (see MfaStepUp).
// rule-policy: technical acm-ui 2026-12-10 client (ACM): labels of database values; no configurable value.
import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged } from "@/lib/liveData";

export type Json = Record<string, unknown>;

/** An RPC error with the database's hint (agreement_blocked, mfa_required, stale_revision, ...). */
export class AcmError extends Error {
  hint: string | null; code: string | null;
  constructor(message: string, hint: string | null, code: string | null) { super(message); this.hint = hint; this.code = code; }
}

/** Calls public.<fn>(args); a write announces the change so open screens load again in place. */
export async function acm<T = Json>(fn: string, args: Json = {}, write = false): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) throw new AcmError(r.error.message, (r.error as { hint?: string }).hint ?? null, r.error.code ?? null);
  if (write) announceDataChanged();
  return r.data as T;
}
/** A write (the screens reload after it). */
export const acmDo = <T = Json>(fn: string, args: Json = {}) => acm<T>(fn, args, true);
export const isMfaError = (e: unknown) => e instanceof AcmError && e.hint === "mfa_required";

// ---------------------------------------------------------------------------------------------------------------- labels
type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";
export const AGREEMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "success" }, expiring: { label: "Expiring", tone: "warn" }, renewal: { label: "Renewal in progress", tone: "accent" },
  expired: { label: "Expired", tone: "secondary" }, suspended: { label: "Suspended", tone: "secondary" }, terminated: { label: "Terminated", tone: "secondary" },
  draft: { label: "Not in force (draft)", tone: "muted" }, superseded: { label: "Superseded", tone: "muted" },
};
export const BATCH_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "muted" }, submitted: { label: "Waiting for agency approval", tone: "warn" }, disputed: { label: "Disputed", tone: "accent" },
  cancelled: { label: "Cancelled", tone: "muted" }, locked: { label: "Locked", tone: "success" },
};
export const PAYMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  not_payable: { label: "Not payable", tone: "muted" }, awaiting_invoice: { label: "Waiting for the invoice", tone: "warn" }, invoice_mismatch: { label: "Invoice mismatch", tone: "secondary" },
  invoice_received: { label: "Invoice received", tone: "accent" }, ready: { label: "Ready to pay", tone: "primary" }, initiated: { label: "Payment started", tone: "accent" },
  paid: { label: "Paid", tone: "success" }, needs_bank_confirmation: { label: "Needs bank confirmation", tone: "warn" }, reconciled: { label: "Reconciled", tone: "success" },
  closed: { label: "Closed", tone: "success" }, on_hold: { label: "On hold", tone: "secondary" }, uncertain: { label: "Uncertain: check the bank", tone: "secondary" },
};
export const ELIGIBILITY: Record<string, { label: string; tone: Tone }> = {
  eligible: { label: "Commissionable", tone: "success" }, ineligible: { label: "Not commissionable", tone: "muted" }, held: { label: "Held", tone: "warn" },
};
export const VARIATION_STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: "Proposed", tone: "muted" }, internal_review: { label: brandText("SLIT approval"), tone: "warn" }, submitted: { label: "Waiting for the agency", tone: "warn" },
  agency_approved: { label: "Agency approved", tone: "success" }, agency_disputed: { label: "Agency disputed", tone: "accent" }, rejected: { label: "Rejected", tone: "secondary" },
  returned: { label: "Returned", tone: "accent" }, cancelled: { label: "Cancelled", tone: "muted" }, applied: { label: "Applied", tone: "success" },
};
export const RECOVERY: Record<string, string> = { deduction: "Deduction from future commission", direct_repayment: "Direct repayment", both: "Deduction or direct repayment",
  unclear: "Unclear (pending review)" };
export const FREQUENCY: Record<string, string> = { monthly: "Monthly (default)", weekly: "Weekly", fortnightly: "Fortnightly", quarterly: "Quarterly", half_yearly: "Half-yearly",
  annual: "Annual", custom: "Every N days", manual: "Manual", rolling_30: "Rolling 30 days" };
export const TAX_TREATMENT: Record<string, string> = { exclusive: "GST exclusive", inclusive: "GST inclusive", na: "Not GST registered" }; // the F04 wording (owner 2026-12-11)
export const COMPONENT: Record<string, string> = { tuition: "Tuition", enrolment: "Enrolment fee", material: "Materials" };
export const REG_OUTCOME: Record<string, { label: string; tone: Tone }> = {
  not_applicable: { label: "Not applicable", tone: "muted" }, not_engaged: { label: "Restriction not engaged", tone: "success" }, hold: { label: "Compliance hold", tone: "warn" },
  permitted_exception: { label: "Permitted exception", tone: "success" }, prohibited: { label: "Prohibited (NC01)", tone: "secondary" },
};
export const THREAD_TOPICS: Record<string, string> = { commission_batch: "Commission batch", commission_invoice: "Invoice", commission_payment: "Payment", agreement: "Agreement",
  compliance: "Compliance", bank_details: "Bank details", commission_general: "General commission question" };
export const AGENCY_ROLE: Record<string, string> = { agency_admin: "Agency administrator", agency_accountant: "Agency accountant", agent: "Consultant" };

// ACM-UI-CLEANUP (owner 2026-12-11: "no raw keys or lower-case codes anywhere"): every code a Commissions screen shows goes through say();
// the names below read better than the code turned into words, anything else becomes "Sentence case" (never a raw snake_case key).
const LABELS: Record<string, string> = {
  aud: "AUD", f04: "Signed F04 / P06", seed_test: "Test set-up", crm: "CRM", cron: "Scheduled job", rcti: brandText("RCTI (issued by SLIT)"), supplier: "Agency invoice",
  agency_invoice: "Agency invoice", manual_transfer: "Manual bank transfer", bank_api: "Banking API", stripe_payout: "Stripe payout", within_agency: "Within the agency",
  cross_agency: "To another agency", rolling_30: "Rolling 30 days", half_yearly: "Half-yearly", agency_admin: "Agency administrator", agency_accountant: "Agency accountant",
  agent: "Consultant", consultant: "Consultant", rto_manager: "RTO Manager", ceo: "CEO", accountant: "Accountant", admin: "Admin", slit_admin: brandText("SLIT admin"),
  agency_finance: "Agency administrator and accountant", financial: "Financial users", internal: brandText("SLIT only"), agency_financial: brandText("SLIT + agency administrator / accountant"),
  agency_all: brandText("SLIT + all agency users (own rows)"), new: "New enrolments", existing: "Existing and new enrolments", selected: "Selected enrolments",
  full: "Full", proportional: "Proportional", engine: "Rule engine", documented: "Documented decision", rate_contract: "Rate or contract", loo: "Letter of Offer",
  coe_voe: "CoE / VoE", prisms_agent_details: "PRISMS agent details", prisms_commission: "PRISMS commission", tps: "TPS", invoice_validated: "A valid invoice",
  batch_locked: "The batch is locked", failed_validation: "Failed validation", already_locked: "Already locked", not_required: "Not required",
  tuition: "Tuition", enrolment: "Enrolment fee", material: "Materials", qualification: "Qualification", instalment: "Instalment", unbatched: "Not batched",
  reserved: "In a draft batch", final: "In a locked batch", corrective_action: "Corrective action", pending_review: "Pending review", na: "GST not applicable",
};
/** A code as words people read: known names first, else "Sentence case" ("pending_review" -> "Pending review", "acm_rate_version" -> "Rate version"). */
export function say(v: unknown): string {
  const s = String(v ?? "").trim(); if (!s) return "—";
  if (LABELS[s]) return LABELS[s];
  if (/^[A-Z0-9_\-]+$/.test(s) || /\s/.test(s) && /[A-Z]/.test(s[0])) return s.replace(/_/g, " ");
  const words = s.replace(/^acm_/, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.replace(/^./, (c) => c.toUpperCase());
}

/** $1,234.50 from a numeric (dollars) value. */
export function aud(value: unknown): string {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString("en-AU", { style: "currency", currency: "AUD" }) : "—";
}
export const statusOf = (map: Record<string, { label: string; tone: Tone }>, s: unknown) =>
  map[String(s ?? "")] ?? { label: say(s), tone: "muted" as Tone };

// ---------------------------------------------------------------------------------------------------------------- reports
export interface AcmReport { code: string; title: string; columns: string[]; rows: (string | number | null)[][]; error?: string; id?: string; sha256?: string; createdAt?: string }
export interface CatalogEntry { code: string; title: string; audience: string; description: string | null }

/** A report snapshot as CSV (the same snapshot the XLSX and PDF are made from). */
export function snapshotCsv(r: AcmReport): string {
  const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [r.columns, ...r.rows].map((row) => row.map(esc).join(",")).join("\r\n");
}
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileBase = (r: AcmReport) => `${r.code}-${(r.title || "report").replace(/[^A-Za-z0-9]+/g, "-")}-${(r.sha256 ?? "").slice(0, 8)}`;
export function downloadCsv(r: AcmReport) { save(new Blob([snapshotCsv(r)], { type: "text/csv;charset=utf-8" }), `${fileBase(r)}.csv`); }
export async function downloadXlsx(r: AcmReport) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const cell = (v: unknown) => (v == null ? null : typeof v === "number" ? { type: Number, value: v } : { type: String, value: String(v) });
  await writeXlsxFile([{ sheet: r.code, data: [r.columns.map((value) => ({ value, fontWeight: "bold" as const })), ...r.rows.map((row) => row.map(cell))],
    columns: r.columns.map((c) => ({ width: Math.min(Math.max(c.length + 4, 12), 40) })) }]).toFile(`${fileBase(r)}.xlsx`);
}
/** A plain PDF of the snapshot (landscape A4 table) with its fingerprint in the footer. */
export async function downloadPdf(r: AcmReport) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842, H = 595, M = 30, size = 7; const colW = (W - 2 * M) / Math.max(r.columns.length, 1);
  const clip = (s: string, f = font) => { let t = s.replace(/[^\x20-\x7E]/g, "?"); while (t && f.widthOfTextAtSize(t, size) > colW - 4) t = t.slice(0, -1); return t; };
  let page = doc.addPage([W, H]); let y = H - M;
  const header = () => {
    page.drawText(clip(`${r.code} ${r.title}`, bold), { x: M, y, size: 11, font: bold }); y -= 16;
    r.columns.forEach((c, i) => page.drawText(clip(c, bold), { x: M + i * colW, y, size, font: bold })); y -= 11;
  };
  const footer = (n: number) => page.drawText(`Snapshot ${r.id ?? ""} · SHA-256 ${r.sha256 ?? ""} · ${r.createdAt ?? ""} · page ${n}`, { x: M, y: 14, size: 6, font, color: rgb(0.4, 0.4, 0.4) });
  let n = 1; header();
  for (const row of r.rows) {
    if (y < 30) { footer(n); page = doc.addPage([W, H]); y = H - M; n += 1; header(); }
    row.forEach((v, i) => page.drawText(clip(v == null ? "" : String(v)), { x: M + i * colW, y, size, font })); y -= 10;
  }
  footer(n);
  save(new Blob([await doc.save()], { type: "application/pdf" }), `${fileBase(r)}.pdf`);
}

// ---------------------------------------------------------------------------------------------------------------- documents
const ACM_BUCKET = "acm-documents";
/** Uploads an invoice / evidence / library file (PDF, JPG or PNG) under <agency>/<kind>/ (library files under library/); returns its path. */
export async function uploadAcmDocument(folder: string, kind: "invoices" | "evidence" | "library", file: File): Promise<string> {
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) throw new Error("Upload a PDF, JPG or PNG file.");
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80);
  const path = kind === "library" ? `library/${crypto.randomUUID()}-${safe}` : `${folder}/${kind}/${crypto.randomUUID()}-${safe}`;
  const r = await supabase.storage.from(ACM_BUCKET).upload(path, file, { upsert: false, contentType: file.type || undefined });
  if (r.error) throw new Error(r.error.message);
  return path;
}
/** Opens a stored commission document in a new tab (a short-lived signed link; the storage policy checks the agency). */
export async function openAcmDocument(path: string): Promise<void> {
  const r = await supabase.storage.from(ACM_BUCKET).createSignedUrl(path, 120);
  if (r.error || !r.data?.signedUrl) throw new Error(r.error?.message ?? "The document could not be opened.");
  window.open(r.data.signedUrl, "_blank", "noopener");
}
