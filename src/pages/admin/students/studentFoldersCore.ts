// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the student record as four folders (Profile, Qualifications, Payments, Communications). The
// selected folder opens directly below its card with its records as sections that open and close; a section loads only when it is opened.
// The folder and the open section are kept in the address (?folder=&section=), so links and Back work; the old ?tab= links still land on
// the right folder and section. Layout only: every record, button, permission and rule is the one the old tabs had.
// rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): the student record's layout; recorded in fixedRules.ts; no configurable value.
import { useEffect, useState } from "react";
import { moduleOn } from "../../../lib/modules";

export type FolderId = "profile" | "qualifications" | "payments" | "communications";
export interface FolderDef { id: FolderId; label: string; icon: string; sections: { id: string; label: string }[] }

const ALL_FOLDERS: FolderDef[] = [
  { id: "profile", label: "Profile", icon: "ri-user-3-line", sections: [
    { id: "details", label: "Personal details, passport, visa and USI" }, { id: "history", label: "Change history" },
    { id: "applications", label: "Applications" }, { id: "files", label: "Files" }, { id: "signing", label: "Signing requests" },
    { id: "avetmiss", label: "AVETMISS details" }, { id: "office365", label: "Office 365" }, { id: "axcelerate", label: "aXcelerate record" },
  ] },
  { id: "qualifications", label: "Qualifications", icon: "ri-graduation-cap-line", sections: [
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    { id: "units", label: "Units and classes" }, { id: "assessments", label: "Assessments and results" }, { id: "attendance", label: "Attendance" },
    { id: "timeline", label: "Timeline" }, { id: "coe", label: "CoE / VoE exceptions" }, { id: "extended", label: "Course end and extended CoE / VoE" },
    { id: "certificate", label: "Certificate" },
  ] },
  { id: "payments", label: "Payments", icon: "ri-wallet-3-line", sections: [
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    { id: "plan", label: "Payment plan, instalments, invoices and receipts" }, { id: "other", label: "Other and aXcelerate invoices" },
    { id: "commission", label: "Commission" },
  ] },
  { id: "communications", label: "Communications", icon: "ri-mail-line", sections: [{ id: "all", label: "All communications" }] },
];

/** A folder or section that belongs to a part of Skyline this organisation has switched off is left out. */
const PART_OF: Record<string, string> = { payments: "finance", commission: "agencies", communications: "communication" };
const inUse = (id: string) => !PART_OF[id] || moduleOn(PART_OF[id]);
export const FOLDERS: FolderDef[] = ALL_FOLDERS.filter((f) => inUse(f.id)).map((f) => ({ ...f, sections: f.sections.filter((s) => inUse(s.id)) }));

/** The old tab names (links in emails, approvals and other screens) and where they land now. */
const OLD_TABS: Record<string, [FolderId, string]> = {
  profile: ["profile", "details"], details: ["profile", "details"], documents: ["profile", "files"], signing: ["profile", "signing"],
  axcelerate: ["profile", "axcelerate"], qualification: ["qualifications", "units"], units: ["qualifications", "units"],
  progress: ["qualifications", "assessments"], certificate: ["qualifications", "certificate"], payments: ["payments", "plan"],
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  fees: ["payments", "plan"], commission: ["payments", "commission"],
};

/** Where an address points: the folder and section, from ?folder=&section=, the old ?tab=, ?approval= or ?enrolment=. */
export function placeFromParams(params: URLSearchParams): { folder: FolderId; section: string; legacy: boolean } {
  const place = placeAsked(params);
  return FOLDERS.some((f) => f.id === place.folder && f.sections.some((s) => s.id === place.section)) ? place : { folder: "profile", section: "details", legacy: place.legacy };
}
function placeAsked(params: URLSearchParams): { folder: FolderId; section: string; legacy: boolean } {
  const first = (f: FolderId) => FOLDERS.find((x) => x.id === f)!.sections[0].id;
  const tab = params.get("tab");
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  if (params.get("approval")) return { folder: "payments", section: "plan", legacy: !!tab };
  if (tab && OLD_TABS[tab]) { const [folder, section] = OLD_TABS[tab]; return { folder, section, legacy: true }; }
  const folder = FOLDERS.find((x) => x.id === params.get("folder"))?.id;
  if (folder) {
    const section = FOLDERS.find((x) => x.id === folder)!.sections.find((s) => s.id === params.get("section"))?.id ?? first(folder);
    return { folder, section, legacy: false };
  }
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  if (params.get("enrolment")) return { folder: "qualifications", section: "units", legacy: false };
  return { folder: "profile", section: first("profile"), legacy: !!tab };
}

/** The open sections of the selected folder: the address's section (or the folder's first) starts open; others open on a click. */
export function useOpenSections(folder: FolderId, section: string, setSection: (s: string | null) => void) {
  const [open, setOpen] = useState<Set<string>>(() => new Set([section]));
  // another folder starts with only its address section (its first one) open; a link to another section of this folder opens it too
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setOpen(new Set([section])); }, [folder]);
  useEffect(() => { setOpen((cur) => cur.has(section) ? cur : new Set([...cur, section])); }, [section]);
  const toggle = (id: string, isOpen: boolean) => {
    const next = new Set(open);
    if (isOpen) next.add(id); else next.delete(id);
    setOpen(next);
    // the address names the section last opened; closing it names another open one (or stays, so Back and links still work)
    if (isOpen) setSection(id);
    else if (id === section && next.size) setSection([...next][next.size - 1]);
  };
  return { isOpen: (id: string) => open.has(id), toggle };
}

// rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
const MONEY = (cents: number) => (cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: cents % 100 ? 2 : 0 });
const DAY = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });

/** The Payments folder's line: what is overdue, else the next amount due and its date, else nothing due. */
export function paymentsLine(s: { overdueCents: number; dues: { dueDate: string | null; balanceCents: number; overdue: boolean }[] } | null): string {
  if (!s) return "Plan, invoices and receipts";
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  if (s.overdueCents > 0) return `${MONEY(s.overdueCents)} overdue`;
  const next = s.dues.filter((d) => d.balanceCents > 0 && d.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))[0];
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  return next ? `${MONEY(next.balanceCents)} due ${DAY(next.dueDate!)}` : "Nothing due";
}

/** "Last email 3 days ago" (Melbourne days are close enough for a line on a card). */
export function lastEmailLine(at: string | null | undefined, now = Date.now()): string {
  if (!at) return "No emails yet";
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  const days = Math.floor((now - new Date(at).getTime()) / 864e5);
  return `Last email ${days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`}`;
}
