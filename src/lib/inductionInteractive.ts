// INDUCTION-INTERACTIVE (owner 2026-12-22): the contact details a student updates on the induction form, the checklist topics they open and
// acknowledge, and the size of the student ID photo. Pure (no Supabase client), so the offline tests load it.
// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): the same checks as the database (induction_contact_save); fixed rules in fixedRules.ts; no configurable value.
import { addressProblems, emailProblem, emergencyContactProblems, mobileProblem } from "../../supabase/functions/_shared/validation/person";
import type { InductionTopic } from "@/lib/inductionPdf";

export interface InductionContact {
  street: string; line2: string; suburb: string; state: string; postcode: string;
  mobile: string; email: string; emergencyName: string; emergencyPhone: string; emergencyRelationship: string;
}
export const CONTACT_KEYS = ["street", "line2", "suburb", "state", "postcode", "mobile", "email", "emergencyName", "emergencyPhone", "emergencyRelationship"] as const;
export type ContactProblems = Partial<Record<keyof InductionContact, string>>;

const clean = (key: keyof InductionContact, value: string) => {
  const v = String(value ?? "").trim();
  return key === "email" ? v.toLowerCase() : key === "state" ? v.toUpperCase() : v;
};

/** Only the answers that changed (what is sent and logged). */
export function contactChanges(before: InductionContact, after: InductionContact): Partial<InductionContact> {
  return Object.fromEntries(CONTACT_KEYS.filter((k) => clean(k, after[k]) !== String(before[k] ?? "").trim()).map((k) => [k, clean(k, after[k])]));
}

/** Problems of the answers that changed; an old answer the student did not touch never blocks them. */
export function contactProblems(before: InductionContact, after: InductionContact): ContactProblems {
  const changed = contactChanges(before, after), out: ContactProblems = {};
  if (["street", "line2", "suburb", "state", "postcode"].some((k) => k in changed)) {
    const p = addressProblems({ street: after.street, line2: after.line2, suburb: after.suburb, state: after.state, postcode: after.postcode, country: "Australia" });
    Object.assign(out, { street: p.street, line2: p.line2, suburb: p.suburb, state: p.state, postcode: p.postcode });
  }
  if ("mobile" in changed) out.mobile = mobileProblem(after.mobile);
  if ("email" in changed) out.email = emailProblem(after.email);
  const e = emergencyContactProblems({ name: after.emergencyName, phone: after.emergencyPhone, relationship: after.emergencyRelationship }, "you");
  if ("emergencyName" in changed) out.emergencyName = e.name;
  if ("emergencyPhone" in changed) out.emergencyPhone = e.phone;
  if ("emergencyRelationship" in changed) out.emergencyRelationship = e.relationship;
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

export const contactAddress = (c: InductionContact) => [c.line2, c.street, [c.suburb, c.state, c.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/* ------------------------------------------------------------------ checklist */
export interface PublishedDocument { id: string; name: string; url: string; category?: string | null }
/** A document that can be opened: a real address, not the website's "under maintenance" page. */
export const canOpenDocument = (url: string | null | undefined) => /^https:\/\/[^\s]+$/.test(String(url ?? "")) && !/\/under-maintenance\/?$/i.test(String(url));

/** The links of a topic: its own link, its published documents, its other links; and the documents that are not online yet. */
export function topicLinks(topic: InductionTopic, documents: readonly PublishedDocument[]): { links: { label: string; url: string }[]; notOnline: string[] } {
  const found = (topic.documents ?? []).map((id) => documents.find((d) => d.id === id)).filter((d): d is PublishedDocument => !!d);
  const all = [
    ...(topic.link ? [{ label: topicName(topic.label), url: topic.link }] : []),
    ...found.filter((d) => canOpenDocument(d.url)).map((d) => ({ label: d.name, url: d.url })),
    ...(topic.links ?? []),
  ];
  return { links: all.filter((l, i) => all.findIndex((x) => x.url === l.url) === i), notOnline: found.filter((d) => !canOpenDocument(d.url)).map((d) => d.name) };
}
/** "10) Reassessment policy" -> "Reassessment policy" (the paper form's numbers skip; the printed form keeps them). */
export const topicName = (label: string) => label.replace(/^\s*\d+\)\s*/, "");
export const allAcknowledged = (topics: readonly InductionTopic[], done: ReadonlySet<string>) => topics.length > 0 && topics.every((t) => done.has(t.key));
/** The next topic still to acknowledge after this one (then from the top); null when all are done. */
export function nextTopic(topics: readonly InductionTopic[], done: ReadonlySet<string>, after: string): string | null {
  const i = topics.findIndex((t) => t.key === after);
  return [...topics.slice(i + 1), ...topics.slice(0, i + 1)].find((t) => !done.has(t.key))?.key ?? null;
}

/* ------------------------------------------------------------------ student ID photo */
/** The largest centred 3:4 portrait of a picture, and the size it is saved at (never enlarged). */
// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value.
export function photoCrop(width: number, height: number, maxHeight = 1200): { x: number; y: number; w: number; h: number; outW: number; outH: number } {
  const w = Math.min(width, Math.floor(height * 0.75)), h = Math.min(height, Math.floor(w / 0.75));
  const outH = Math.min(maxHeight, h);
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), w, h, outW: Math.round(outH * 0.75), outH };
}
/** What to do when the camera does not open, by the browser's error name. */
export function cameraProblem(name: string): string {
  // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value.
  if (name === "NotAllowedError" || name === "SecurityError") return "The camera is blocked. Allow the camera for this website in your browser's settings, then press Try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError" || name === "AbortError") return "Another app is using the camera. Close it, then press Try again.";
  return "The camera could not be opened on this device.";
}
