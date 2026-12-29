// STUDIO-ONE-ENGINE (owner 2026-12-28): what the Document Studio tables and drawers show about one version: what it is made of, what
// uses it, how they are related, and where it stands. Read from the stored versions; the numbers themselves only ever come from the server.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): how relationships and statuses are shown (fixed rules STUDIO-ONE-ENGINE); display only, the server enforces them.
import { includesOf, isQuestionForm, letterheadOf, sameWording, statesVersion } from "@/lib/studioAssembly";
import { versionInUse, numberOf, type Ref, type RefMode, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

export interface Link { role: string; mode: RefMode; item: string; version: string }
export interface LinkRow extends Link { name: string; kind: StudioKind | null; number: string; depth: number }

/** Every direct link of a content, with the part it plays ("block" for a linked component in the text). */
export function linksOf(content: unknown): Link[] {
  const out: Link[] = [];
  const find = (v: unknown, role: string) => {
    if (Array.isArray(v)) { v.forEach((x) => find(x, role)); return; }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (typeof o.item === "string" && typeof o.version === "string") { out.push({ role: typeof o.role === "string" ? o.role : role, mode: (o.mode as RefMode) ?? "follow", item: o.item, version: o.version }); return; }
    for (const [k, x] of Object.entries(o)) find(x, k === "part" || k === "blocks" ? "block" : k === "overrides" ? role : k);
  };
  find(content, "");
  return out;
}
/** What the link means, in the words used everywhere in Document Studio. */
export function relation(l: Pick<Link, "role" | "mode">): string {
  if (l.role === "relies_on") return l.mode === "pin" ? "Relies on it (fixed version)" : "Needs review when it changes";
  if (l.mode === "pin") return "Fixed version";
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (l.mode === "inherit") return "Inherits the default";
  return /^(includes?|part|block)$/.test(l.role) ? "Includes its content" : "Follows it";
}
export const roleName = (role: string) => (({ block: "Content", includes: "Content", include: "Content", part: "Content", relies_on: "Relies on", header_later: "Header (later pages)" } as Record<string, string>)[role] ?? role.replace(/^override_/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));

/** What a version is made of, its parts and theirs, each at the exact version linked. A part no longer on file is listed as such. */
export function madeOf(content: unknown, items: StudioItem[], versions: StudioVersion[], self = ""): LinkRow[] {
  const out: LinkRow[] = [];
  const walk = (c: unknown, depth: number, trail: string[]) => {
    for (const l of linksOf(c)) {
      const it = items.find((x) => x.id === l.item); const v = versions.find((x) => x.id === l.version);
      out.push({ ...l, depth, name: it?.name ?? "A deleted component", kind: it?.kind ?? v?.kind ?? null, number: v ? numberOf(v) : "not on file" });
      if (v && l.role !== "relies_on" && depth < 6 && !trail.includes(l.item)) walk(v.content, depth + 1, [...trail, l.item]);
    }
  };
  walk(content, 1, [self]);
  return out;
}
/** What uses an item now: each active item whose version in use links it, with the version it uses. */
export function usersOf(id: string, items: StudioItem[], versions: StudioVersion[]): LinkRow[] {
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  return items.filter((o) => o.id !== id && o.status === "active").flatMap((o) => {
    const v = versionInUse(versions, o.id);
    const l = v ? linksOf(v.content).find((x) => x.item === id) : undefined;
    return v && l ? [{ role: l.role, mode: l.mode, item: o.id, version: v.id, depth: 1, name: o.name, kind: o.kind, number: numberOf(v) }] : [];
  });
}
/** The letterhead a version prints on, as linked in that version. */
export function letterheadLink(kind: StudioKind, content: StudioContent | undefined): (Ref & { mode?: RefMode }) | undefined {
  if (!content) return undefined;
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (kind === "policy") return letterheadOf(content);
  const l = (content as { letterhead?: Ref & { mode?: RefMode } }).letterhead;
  return l?.item ? l : undefined;
}
/** Kinds that print on a page and so need a letterhead (emails do not). */
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export const PRINTED: StudioKind[] = ["policy", "form_template", "document_template"];
// a form that keeps its own pages, or prints its answers on the letterhead in use, has no letterhead of its own to miss
export const lacksLetterhead = (kind: StudioKind, content: StudioContent | undefined) => PRINTED.includes(kind) && !isQuestionForm((content as { form_kind?: string } | undefined)?.form_kind) && !letterheadLink(kind, content)
  && !linksOf((content as { overrides?: unknown } | undefined)?.overrides).length;
/** A linked part that follows its component and is behind it. */
export const behind = (content: unknown, versions: StudioVersion[]) => linksOf(content).filter((l) => {
  if (l.mode === "pin" || l.role === "relies_on") return false;
  const now = versionInUse(versions, l.item); const at = versions.find((v) => v.id === l.version);
  return Boolean(now && at && !sameWording(now, at));
});
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export type RecordStatus = "Published" | "Draft" | "Needs review" | "Missing letterhead" | "Update available" | "Checked out" | "Waiting for approval" | "Retired";
export const STATUS_TONE: Record<RecordStatus, string> = {
  Published: "bg-green-100 text-green-800", Draft: "bg-background-100 text-foreground-700", "Needs review": "bg-amber-100 text-amber-900", "Missing letterhead": "bg-red-100 text-red-800",
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  "Update available": "bg-sky-100 text-sky-900", "Checked out": "bg-amber-100 text-amber-900", "Waiting for approval": "bg-amber-100 text-amber-900", Retired: "bg-background-200 text-foreground-600",
};
/** Where a record stands: the one thing that needs doing first. */
export function statusOf(i: StudioItem, versions: StudioVersion[], needsReview: boolean): RecordStatus {
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (i.status === "retired") return "Retired";
  // STUDIO-SIMPLE (owner 2026-12-29: "dont have checked out, published only"): being edited is not a status; the list shows Published or Draft
  const mine = versions.filter((v) => v.item_id === i.id);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (mine.some((v) => v.state === "in_review")) return "Waiting for approval";
  const cur = versionInUse(versions, i.id);
  if (!cur) return "Draft";
  if (lacksLetterhead(i.kind, cur.content)) return "Missing letterhead";
  if (needsReview) return "Needs review";
  return behind(cur.content, versions).length ? "Update available" : "Published";
}
/** What an earlier version cannot show because it was not recorded with it, said plainly ("" when it is complete). */
export function limits(kind: StudioKind, v: StudioVersion, items: StudioItem[], versions: StudioVersion[]): string {
  const gone = madeOf(v.content, items, versions, v.item_id).filter((l) => l.number === "not on file");
  const said = [
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    kind === "policy" && !letterheadOf(v.content) ? "no letterhead was recorded with it, so it is shown without one" : "",
    gone.length ? `${gone.length} linked part${gone.length === 1 ? " is" : "s are"} no longer on file and cannot be shown` : "",
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    kind === "policy" && v.content.html && !statesVersion(v.content.html) ? "its text does not state a version, so the number shown is from its version record" : "",
  ].filter(Boolean);
  return said.length ? `${numberOf(v)} is shown as it was saved: ${said.join("; ")}.` : "";
}
export const includedCount = (c: StudioContent | undefined) => includesOf(c).length;
