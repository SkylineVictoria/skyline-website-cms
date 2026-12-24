import type { SigningTemplate } from "@/lib/signingApi";
import { SIGN_CATEGORIES } from "../../supabase/functions/_shared/signing";
import { TEMPLATE_TYPES } from "../../supabase/functions/_shared/hr-template";

// DOCUMENT-CENTRE (owner 2026-12-24, the versioning brief's "Compliance checks"): what needs attention in the documents.
// rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only checks of the documents; no configurable value.
export interface Finding { level: "fix" | "check"; doc?: SigningTemplate; text: string; todo: string }

const kindLabel = (category: string) => SIGN_CATEGORIES[category]?.label ?? TEMPLATE_TYPES.find((x) => x.type === category)?.label ?? category.replace(/_/g, " ");

export function documentFindings(templates: SigningTemplate[], inUse: (t: SigningTemplate) => boolean): Finding[] {
  const out: Finding[] = [];
  // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
  const active = templates.filter((t) => t.status === "active");
  // the printed application form: one must be the default
  // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
  if (active.some((t) => t.category === "application_form") && !active.some((t) => t.category === "application_form" && t.is_default)) {
    // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
    out.push({ level: "fix", text: "No application form is set to print new applications.", todo: "Open Students & Admissions and make one application form the default." });
  }
  for (const t of active) {
    const roles = (t.roles ?? []).filter((r) => r.required);
    if (t.kind === "pdf") {
      if (!(t.fields ?? []).length) out.push({ level: "fix", doc: t, text: "This PDF has no boxes, so nothing is filled in or signed on it.", todo: "Edit it and place the boxes, or upload a new version." });
      for (const r of roles) {
        if (!(t.fields ?? []).some((f) => f.role === r.key && f.type === "signature")) out.push({ level: "fix", doc: t, text: `${r.label || r.key} has no signature box on this PDF.`, todo: "Edit it and add a signature box for them." });
      }
    } else if (!(t.body_html ?? t.body ?? "").replace(/<[^>]+>/g, "").trim()) {
      out.push({ level: "fix", doc: t, text: "This document has no text.", todo: "Edit it and write the letter, or archive it." });
    }
    if (t.kind === "email" && !(t.subject ?? "").trim()) out.push({ level: "fix", doc: t, text: "This email has no subject.", todo: "Edit it and add a subject." });
    if (t.payment_enabled && !roles.length) out.push({ level: "check", doc: t, text: "It takes a payment but nobody signs it.", todo: "Check who should sign and pay." });
  }
  // two documents of the same kind with the same name are easily mixed up
  const seen = new Map<string, SigningTemplate>();
  for (const t of active) {
    const k = `${t.category}|${t.name.trim().toLowerCase()}`;
    const first = seen.get(k);
    if (first) out.push({ level: "check", doc: t, text: `Another ${kindLabel(t.category)} has the same name.`, todo: "Rename one, or archive the one not used." });
    else seen.set(k, t);
  }
  // kinds with documents but none in use
  const kinds = new Set(active.map((t) => t.category));
  for (const k of kinds) if (k !== "application_form" && !active.some((t) => t.category === k && inUse(t))) out.push({ level: "check", text: `No ${kindLabel(k)} is in use.`, todo: "Make one active, or archive the kind's documents." });
  return out;
}

