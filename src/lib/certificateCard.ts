// CERT-CARD (owner 2026-12-23: "make sure it's not links while share, it's getting shared as card"): the card of one certificate. Its QR code
// opens SLIT's check page for the document.
import { brandText } from "./brandText";
import { unitsOnIt } from "./certificateShareCore";
import { kindName, shareDay, type CertificateShare } from "./certificateShare";
import { verifyCodeOf, verifyUrlFor } from "./certificateIssue";
import { drawShareCard } from "./shareCard";
import type { Institution } from "./digitalId";

export interface CardDocument {
  id: string; kind: "certificate" | "statement"; certificateNo: string; studentName: string; courseCode: string; courseName: string;
  units: Parameters<typeof unitsOnIt>[0]["units"]; issuedAt: string; isTest?: boolean;
}
export async function certificateCard(c: CardDocument, inst: Institution): Promise<File> {
  const code = await verifyCodeOf(c.id);
  // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): a card is made only with its check code; no configurable value.
  if (!code) throw new Error("This document has no check code yet. Please ask the college.");
  return drawShareCard({
    kind: kindName(c.kind), title: c.studentName, lead: c.kind === "certificate" ? "has completed" : `has achieved ${unitsOnIt(c)} from`,
    main: `${c.courseCode} ${c.courseName}`, details: [`Issued ${shareDay(c.issuedAt)}`, `No. ${c.certificateNo}`],
    url: verifyUrlFor(code), scan: "Scan to check it is real", fileName: c.certificateNo, isTest: c.isTest,
  }, inst);
}

/** SHARE-CARDS: the card of a private share: its QR code opens the full documents (with the PIN). It names the courses, not the student. */
export const PRIVATE_CARD_MESSAGE = brandText("My certificates from Skyline Institute of Technology. Scan the code on the card to open them.");
export async function privateCard(s: CertificateShare, inst: Institution): Promise<File> {
  // rule-policy: technical share-cards 2026-12-23 owner (SHARE-CARDS): a stopped share has no card; no configurable value.
  if (!s.link) throw new Error("This share is no longer working. Please make a new one.");
  return drawShareCard({
    kind: "Official documents", title: "Certificates to view", main: s.documents.map((d) => d.courseCode).join(", "),
    // rule-policy: technical share-cards 2026-12-23 owner (SHARE-CARDS): the words of a private card; no configurable value.
    details: [s.hasPin ? "You need the PIN to open them" : "", `Works until ${shareDay(s.expiresAt)}`].filter(Boolean), url: s.link, scan: "Scan to open", fileName: "Certificates",
  }, inst);
}
