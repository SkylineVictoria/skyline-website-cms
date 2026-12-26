// DOCUMENT-STUDIO stage 1: one component in a drawer over the Studio screen (?open=<id>): its content (check out, edit, check in),
// approval, versions (compare, restore, copy), Where used and history.
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the steps of changing a component (check out, check in, send for approval, approve or reject); the server enforces each step; no configurable value.
import HowTo from "@/components/ui/HowTo";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import StudioContentEditor from "./StudioContent";
import VersionLegend from "./VersionLegend";
import StudioRelations from "./StudioRelations";
import StudioComplianceTab from "./StudioComplianceTab";
import { RestoreWizard, UpdateWizard } from "./StudioFlowWizards";
import { StudioSharedContext, useStudioShared } from "@/lib/studioContext";
import { followConnections } from "@/lib/studioTemplates";
import {
  KIND_LABEL, STATE_LABEL, TEMPLATE_KINDS, byNumber, currentOf, loadEvents, numberOf, setDefault, studio, studioRel, unsetDefault, type ChangePlan,
  type ReleaseClass, type StudioContent, type StudioEvent, type Relations, type StudioItem, type StudioVersion, type WhereUsed,
} from "@/lib/studioApi";

const FIELD = "block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" }) : "");
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const STATE_STYLE: Record<string, string> = { draft: "bg-background-100 text-foreground-700", in_review: "bg-amber-100 text-amber-900", approved: "bg-sky-100 text-sky-900", rejected: "bg-red-100 text-red-800", published: "bg-green-100 text-green-800" };
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const CLASS_HELP: Record<ReleaseClass, string> = { major: "Major: a big or incompatible change", minor: "Minor: content, component or policy update", patch: "Patch: a small correction (spelling, formatting)" };
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const ACTION_LABEL: Record<string, string> = { ai_draft: "Drafted by Logi (a proposal)", compliance_decision: "Compliance decision recorded", compliance_context: "Who it is for was set", make_default: "Made a default", unset_default: "No longer a default", set_scope: "Department or document type set", create: "Made", copy: "Made as a copy", checkout: "Checked out", restore_started: "Restore started", checkin: "Checked in", release: "Check-out released", submit: "Sent for approval", reject: "Rejected", publish: "Published", rename: "Renamed", retire: "Retired", reactivate: "Brought back" };

/** Paragraph-level comparison: lines only in one version are marked. */
function textLines(c: StudioContent): string[] {
  if (c.html !== undefined) { const d = new DOMParser().parseFromString(c.html, "text/html"); return [...d.body.querySelectorAll("p, h1, h2, h3, h4, li, td, th")].map((e) => e.textContent?.trim() ?? "").filter(Boolean); }
  return JSON.stringify(c, null, 1).split("\n").map((l) => l.trim()).filter((l) => l && l !== "{" && l !== "}");
}

// rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): what inherits a changed item is updated with it (fixed rule NEW-VERSION-FIRST); the server makes and checks each new version.
/** After an item's new version is approved: everything that inherits it gets its own new version, all together or not at all. */
async function updateDependents(item: string, note: string, klass: ReleaseClass): Promise<string> {
  try {
    const plan = await studioRel<ChangePlan>("impact", { item });
    const others = plan.items.filter((x) => x.item !== item);
    const toReview = plan.review?.length ? ` Needs review (not updated): ${plan.review.map((x) => x.name).join(", ")}.` : "";
    if (!others.length) return toReview.trim();
    const blocked = others.filter((x) => x.blocked);
    if (blocked.length) return `Not updated yet: ${blocked.map((x) => `${x.name} (${x.blocked})`).join("; ")}. Open Relationships to review and update them.`;
    const p = await studioRel<{ set: string }>("prepare", { item, note });
    // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): next version and dependents update on Document Studio screens (fixed rules NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
    const r = await studioRel<{ made: Array<{ name: string; number: string }>; follow: string[] }>("approve", { set: p.set, class: klass, note });
    const said = (await Promise.all((r.follow ?? []).map((id) => followConnections(id)))).filter(Boolean).join(" ");
    return `Updated with it: ${r.made.map((m) => `${m.name} ${m.number}`).join(", ")}.${toReview}${said ? ` ${said}` : ""}`;
  } catch (e) { return `What inherits it was not updated: ${e instanceof Error ? e.message : "please try from Relationships"}`; }
}

export default function StudioItemDrawer({ item, items, versions, people, me, onClose, onChanged, onOpen }: {
  item: StudioItem; items: StudioItem[]; versions: StudioVersion[]; people: Record<string, string>; me: string | null; onClose: () => void; onChanged: () => Promise<void> | void; onOpen?: (id: string) => void;
}) {
  const [tab, setTab] = useState<"content" | "versions" | "used" | "compliance" | "history">("content");
  const shared = useStudioShared();
  const [flow, setFlow] = useState<"update" | "restore" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [followNote, setFollowNote] = useState("");
  const [draft, setDraft] = useState<StudioContent | null>(item.working_content);
  const [note, setNote] = useState("");
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const [klass, setKlass] = useState<ReleaseClass>(item.release_class ?? "minor");
  const [effective, setEffective] = useState("");
  const [used, setUsed] = useState<WhereUsed[] | null>(null);
  const [events, setEvents] = useState<StudioEvent[] | null>(null);
  const [relations, setRelations] = useState<Relations | null>(null);
  const [cascade, setCascade] = useState(true);
  const [reviewNote, setReviewNote] = useState("");
  const behind = (relations?.uses ?? []).filter((u) => u.role === "relies_on" && u.mode !== "pin" && u.update);
  const [compare, setCompare] = useState<string[]>([]);
  const [copyName, setCopyName] = useState<{ version: string; name: string } | null>(null);
  const [retireNote, setRetireNote] = useState<string | null>(null);
  const mine = useMemo(() => versions.filter((v) => v.item_id === item.id).sort(byNumber), [versions, item.id]);
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const latest = useMemo(() => [...mine].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null, [mine]);
  const current = currentOf(mine);
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const waiting = mine.find((v) => v.state === "in_review") ?? null;
  const holder = item.checked_out_by;
  const mineOut = Boolean(holder && holder === me);
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const published = mine.some((v) => v.state === "published");
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const openRelease = published && mine.some((v) => (v.state === "draft" || v.state === "rejected") && current && (v.major > current.major || (v.major === current.major && (v.minor > current.minor || (v.minor === current.minor && v.patch > current.patch)))));
  const who = (id: string | null) => (id ? people[id] ?? "Someone" : "");
  // STUDIO-DRAFT: Logi's notes on the draft it made (kept in the item's history)
  const aiDraft = events?.find((e) => e.action === "ai_draft") ?? null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

  useEffect(() => { setDraft(item.working_content); }, [item.working_content]);
  const loadSide = useCallback(async () => {
    try { const [u, e, r] = await Promise.all([studio<WhereUsed[]>("where_used", { item: item.id }), loadEvents(item.id), studioRel<Relations>("relations", { item: item.id })]); setUsed(u ?? []); setEvents(e); setRelations(r); } catch { /* shown as empty */ }
  }, [item.id]);
  useEffect(() => { void loadSide(); }, [loadSide, versions]);

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); await onChanged(); await loadSide(); if (done) setNotice(done); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); return false; } finally { setBusy(false); }
  };
  const checkout = (from?: string) => run(() => studio("checkout", { item: item.id, ...(from ? { from } : {}), ...(published && !openRelease ? { class: klass } : {}) }), from ? "The old version is in your working copy: check it in to make it a new version." : "Checked out: you can edit now.");

  const content = mineOut ? draft ?? {} : (latest?.content ?? {});
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const tabs: Array<[typeof tab, string]> = [["content", "Content"], ["versions", `Versions (${mine.length})`], ["used", `Relationships${relations ? ` (${relations.uses.length + relations.used_by.length})` : ""}`], ...(TEMPLATE_KINDS.includes(item.kind) ? [["compliance", "Compliance"] as [typeof tab, string]] : []), ["history", "History"]];
  const compared = compare.map((id) => mine.find((v) => v.id === id)).filter((v): v is StudioVersion => Boolean(v)).sort(byNumber).reverse();

  return <Modal open title={item.name} onClose={onClose} width={TEMPLATE_KINDS.includes(item.kind) ? "max-w-7xl" : "max-w-5xl"} footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
    <div className="space-y-4" data-testid="studio-item">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-700"><i className={`${KIND_LABEL[item.kind].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[item.kind].one}</span>
        <span className="text-foreground-700">In use: <strong data-testid="studio-current">{current ? numberOf(current) : "not published yet"}</strong></span>
        {latest && latest !== current ? <span className="text-foreground-600">· Latest: <strong>{numberOf(latest)}</strong> ({STATE_LABEL[latest.state].toLowerCase()})</span> : null}
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {item.status === "retired" ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Retired</span> : null}
        {item.copied_from_version ? <span className="text-xs text-foreground-500">Independent copy (does not follow the original)</span> : null}
        {/* STUDIO-RELATIONS: the default of its kind is what Document Studio fills in by itself */}
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): defaults (only an active published component; the most specific level wins), as the server enforces; no configurable value. */}
        {item.is_default ? <span className="rounded-full bg-primary-600 px-2 py-0.5 text-xs font-semibold text-white" data-testid="studio-default-badge"><i className="ri-star-fill mr-1" aria-hidden="true" />Default {KIND_LABEL[item.kind].one.toLowerCase()}</span> : null}
        {item.status === "active" ? (item.is_default
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          ? <button type="button" className="text-xs text-primary-700 underline disabled:text-foreground-400" disabled={busy} title="Documents that use the default then keep what they have until another default is set" onClick={() => void run(() => unsetDefault(item.kind), "It is no longer the default.")} data-testid="studio-unset-default">Stop being the default</button>
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          : <Button size="sm" variant="outline" icon="ri-star-line" disabled={busy || !current} title={current ? "Documents that say Use the default then use this one. For a department or a document type, open Relationships." : "Publish it first: only a published component can be the default"}
              /* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */
              onClick={() => void run(async () => { const r = await setDefault(item.id); if (r.set) { setTab("used"); throw new Error("Other documents use the current default: review them under Relationships (Make default there) to change them together."); } }, `“${item.name}” is now the default ${KIND_LABEL[item.kind].one.toLowerCase()}.`)} data-testid="studio-make-default">Make default</Button>) : null}
        {relations?.impact.items.length ? <button type="button" className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 hover:bg-amber-200" onClick={() => setTab("used")} data-testid="studio-updates-chip">{relations.impact.items.length} connected to update</button> : null}
      </div>
      {/* // rule-policy: technical studio-needs-review 2026-12-26 owner (STUDIO-NEEDS-REVIEW): wording that relies on changed wording is flagged for review, with a Still correct confirmation (fixed rule STUDIO-NEEDS-REVIEW); display and steps the server enforces. */}
      {behind.length && !mineOut ? <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="studio-needs-review">
        <p className="font-semibold text-amber-950"><i className="ri-eye-line mr-1" aria-hidden="true" />Needs review</p>
        <p className="text-amber-900">This {KIND_LABEL[item.kind].one.toLowerCase()} relies on {behind.map((b) => `${b.name} (written against ${b.number}, now ${b.latest ?? "newer"})`).join(", ")}. It was not updated automatically. Read it against the new wording, then confirm it is still correct, or check it out and edit it.</p>
        <div className="flex flex-wrap items-end gap-2">
          {/* // rule-policy: technical studio-needs-review 2026-12-26 owner (STUDIO-NEEDS-REVIEW): the Needs review mark and the Still correct confirmation (fixed rule STUDIO-NEEDS-REVIEW); display and steps the server enforces, no configurable value. */}
          <label className="min-w-[14rem] flex-1 text-xs text-amber-900">Note (optional)<input className={FIELD} value={reviewNote} maxLength={500} placeholder="e.g. Read by the compliance manager" onChange={(e) => setReviewNote(e.target.value)} data-testid="studio-review-confirm-note" /></label>
          <Button size="sm" icon="ri-check-double-line" disabled={busy} title="Records that you read it and it is still correct. Its wording stays; its second digit moves on." onClick={() => void run(async () => { const r = await studioRel<{ number: string }>("confirm", { item: item.id, note: reviewNote }); setReviewNote(""); setFollowNote(`Reviewed: still correct. It is now version ${r.number}.`); })} data-testid="studio-review-confirm">Still correct</Button>
        </div>
      </div> : null}
      {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="studio-error">{error}</p> : null}
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {notice ? <p role="status" className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900">{notice}</p> : null}
      {followNote ? <p role="status" className="rounded-md border border-sky-300 bg-sky-50 p-2 text-sm text-sky-900" data-testid="studio-follow-note">{followNote}</p> : null}
      <div className="flex gap-1 border-b border-background-200">{tabs.map(([id, label]) => <button key={id} type="button" onClick={() => setTab(id)} data-testid={`studio-tab-${id}`}
        className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === id ? "border-primary-600 font-semibold text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{label}</button>)}</div>

      {tab === "content" ? <div className="space-y-3">
        <HowTo testId="studio-item-help" title="How versions change"
          /* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */
          intro={<>The version in use changes only when a new version is approved. Editing alone never changes it. Steps: <strong>1</strong> Check out to edit · <strong>2</strong> change the content (by hand, with AI help or Logi) · <strong>3</strong> Check in: a draft appears as Latest (e.g. 1.0.1.1) · <strong>4</strong> Send for approval · <strong>5</strong> an approver approves: it becomes the version in use (1.0.1.0 for a correction, 1.1.0.0 for an update, 2.0.0.0 for a big change).</>}
          items={[{ name: "Check out to edit", does: "Locks it for you so nobody else edits at the same time. Pick first what kind of change it is (correction, update or big change)." },
            { name: "Save working copy", does: "Keeps your unfinished changes without making a version." },
            { name: "Discard changes", does: "Gives the lock back and throws away the working copy; no version is made." },
            { name: "Check in", does: "Makes a new draft version from your changes (say what changed first). The version in use stays the same." },
            // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
            { name: "Send for approval", does: "Asks an approver to review the latest draft." },
            // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
            { name: "Approve / Reject", does: "Approve makes the draft the version in use (now or from a date). Reject sends it back with your note." },
            { name: "Take back", does: "Releases someone else's check-out when they have left it locked (say why)." }]} />
        {/* the step that is possible now; the others are greyed with the step that unlocks them */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="studio-steps">
          {mineOut ? <>
            <span className="font-medium text-foreground-800">You have it checked out{item.release_class ? ` (${item.release_class} change)` : ""}.</span>
            <Button size="sm" variant="outline" disabled={busy || !draft} onClick={() => void run(() => studio("save", { item: item.id, content: draft }), "Working copy saved.")} title="Keeps your unfinished changes without making a version" data-testid="studio-save">Save working copy</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => studio("release", { item: item.id }), "Check-out released; nothing was versioned.")} title="Gives the lock back and throws away the working copy" data-testid="studio-discard">Discard changes</Button>
          </> : holder ? <>
            <span className="text-foreground-800"><i className="ri-lock-line mr-1" aria-hidden="true" />Checked out by {who(holder)} since {when(item.checked_out_at)}. Only they can edit and check in.</span>
            <input className="min-w-[14rem] flex-1 rounded-md border border-background-300 px-2 py-1 text-sm" placeholder="Why take it back (to release their check-out)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" variant="outline" disabled={busy || note.trim().length < 3} onClick={() => void run(() => studio("release", { item: item.id, note }), "Their check-out was released.").then((ok) => { if (ok) setNote(""); })} data-testid="studio-take-back">Take back</Button>
          // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
          </> : item.status === "retired" ? <span className="text-foreground-700">Retired: bring it back under Versions to edit it again.</span>
          // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
          : waiting ? <span className="text-foreground-800"><i className="ri-time-line mr-1" aria-hidden="true" />Version {numberOf(waiting)} is waiting for approval (below). It can be checked out again once it is approved or rejected.</span>
          : <>
            {published && !openRelease ? <span className="text-xs text-foreground-600" data-testid="studio-class">Your change will move the first digit.</span> : null}
            <Button size="sm" icon="ri-edit-line" disabled={busy} onClick={() => void checkout()} title="Locks it for you so you can edit; check in afterwards to make a new draft version" data-testid="studio-checkout">Check out to edit</Button>
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            {latest?.state === "draft" ? <Button size="sm" variant="outline" icon="ri-send-plane-line" disabled={busy} onClick={() => void run(() => studio("submit", { item: item.id }), `Version ${numberOf(latest)} was sent for approval.`)} title="Asks an approver to review this draft; once approved it becomes the version in use" data-testid="studio-submit">Send {numberOf(latest)} for approval</Button>
              // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
              : <Button size="sm" variant="outline" disabled title="Check out, edit and check in a new draft first">Send for approval</Button>}
          </>}
        </div>

        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {waiting && !mineOut ? <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3" data-testid="studio-review">
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <p className="text-sm font-semibold text-amber-900">Approve {numberOf(waiting)}: “{waiting.change_note}” by {who(waiting.created_by)}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {/* // rule-policy: technical studio-level-versions 2026-12-26 owner (STUDIO-LEVEL-VERSIONS): version digits by level on Document Studio screens (fixed rule STUDIO-LEVEL-VERSIONS); display and numbering the server enforces, no configurable value. */}
            <div className="text-xs text-foreground-700" data-testid="studio-review-class">{published ? "Approving publishes it with the first digit moved on: this item itself changed." : "First publication: 1.0.0.0"}</div>
            <label className="text-xs text-foreground-700">Takes effect (empty = now)<input type="datetime-local" className={FIELD} value={effective} onChange={(e) => setEffective(e.target.value)} data-testid="studio-review-when" /></label>
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            <label className="text-xs text-foreground-700">Note (needed to reject)<input className={FIELD} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} data-testid="studio-review-note" /></label>
          </div>
          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): approving a change also updates what inherits it, in the same step (fixed rule NEW-VERSION-FIRST); the server makes and checks each new version. */}
          {published ? <label className="flex items-start gap-2 rounded-md border border-primary-200 bg-primary-50/50 p-2 text-xs text-foreground-800" data-testid="studio-cascade">
            <input type="checkbox" className="mt-0.5" checked={cascade} onChange={(e) => setCascade(e.target.checked)} />
            {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): next version and dependents update on Document Studio screens (fixed rules NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
            <span><strong>Also update everything that inherits this.</strong> Each letterhead, brand kit or document that uses it by default or by "follow" gets its own new version with this change, in the same approval. Anything fixed to an exact version stays as it is. Wording that relies on this is not updated: it is flagged "Needs review" for a person to read.{effective ? " (Not with a later start time: update them from Relationships when it takes effect.)" : ""}</span>
          </label> : null}
          <div className="flex gap-2">
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            <Button size="sm" icon="ri-check-line" disabled={busy} onClick={() => void run(async () => { await studio("approve", { version: waiting.id, class: published ? klass : undefined, note, ...(effective ? { effective_from: new Date(effective).toISOString() } : {}) }); const said = TEMPLATE_KINDS.includes(item.kind) && !effective ? await followConnections(item.id) : ""; const moved = cascade && !effective ? await updateDependents(item.id, note, klass) : ""; if (said || moved) setFollowNote([moved, said].filter(Boolean).join(" ")); }, "Published.").then((ok) => { if (ok) { setNote(""); setEffective(""); } })} data-testid="studio-approve">Approve and publish</Button>
            <Button size="sm" variant="outline" disabled={busy || note.trim().length < 3} title={note.trim().length < 3 ? "Write why in the note first" : undefined} onClick={() => void run(() => studio("reject", { version: waiting.id, note }), "Rejected: check it out to work on it again.").then((ok) => { if (ok) setNote(""); })} data-testid="studio-reject">Reject</Button>
          </div>
        </div> : null}

        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; display and steps the server enforces); no configurable value. */}
        {mineOut && aiDraft ? <section className="space-y-1 rounded-md border border-purple-200 bg-purple-50/60 p-3 text-sm" data-testid="studio-ai-notes">
          <p className="font-semibold text-purple-950"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />Logi drafted this ({String(aiDraft.detail.sections ?? "")} sections). It is a proposal: read it, finish the Compliance tab, then check it in.</p>
          {list(aiDraft.detail.questions).length ? <p className="text-purple-950">Logi asks: {list(aiDraft.detail.questions).join(" · ")}</p> : null}
          {list(aiDraft.detail.missing).length ? <p className="text-amber-900" data-testid="studio-ai-missing">Missing information (no variable for it, left blank): {list(aiDraft.detail.missing).join("; ")}.</p> : null}
          {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
          {list(aiDraft.detail.uncovered).length ? <p className="text-amber-900" data-testid="studio-ai-uncovered">Requirements the draft does not cover yet: {list(aiDraft.detail.uncovered).join("; ")}.</p> : null}
          {list(aiDraft.detail.flags).map((f) => <p key={f} className="text-amber-900" data-testid="studio-ai-flag">{f}</p>)}
        </section> : null}
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        <StudioSharedContext.Provider value={{ ...shared, department: item.department ?? "", docType: item.doc_type ?? "" }}><StudioContentEditor itemId={item.id} kind={item.kind} value={content} onChange={(c) => setDraft(c)} readOnly={!mineOut} items={items} versions={versions} onError={setError} /></StudioSharedContext.Provider>

        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {mineOut ? <div className="flex flex-wrap items-end gap-2 rounded-md border border-primary-200 bg-primary-50 p-3">
          <label className="min-w-[16rem] flex-1 text-sm font-medium text-foreground-800">What changed
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a check-in says what changed (at least 3 characters, also checked by the server); no configurable value. */}
            <input className={FIELD} value={note} maxLength={2000} placeholder="e.g. Updated the refund period" onChange={(e) => setNote(e.target.value)} data-testid="studio-checkin-note" /></label>
          <Button icon="ri-upload-line" disabled={busy || note.trim().length < 3} title={note.trim().length < 3 ? "Say what changed first" : undefined}
            onClick={() => void run(() => studio("checkin", { item: item.id, note, content: draft }), "Checked in as a new draft version.").then((ok) => { if (ok) setNote(""); })} data-testid="studio-checkin">Check in</Button>
        </div> : null}
      </div> : null}

      {tab === "versions" ? <div className="space-y-3">
        <VersionLegend testId="studio-versions-legend" />
        {/* // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" icon="ri-guide-line" disabled={busy || mine.length < 2} title={mine.length < 2 ? "There is no earlier version to restore" : "Step by step: pick a version, compare it, see what uses it, restore it as a new version"} onClick={() => setFlow("restore")} data-testid="studio-restore-guide">Restore a version (guided)</Button></div>
        <HowTo testId="studio-versions-help" items={[{ name: "Tick two boxes", does: "Shows the two versions side by side: removed lines in red, added lines in green." },
          { name: "Restore", does: "Puts that old version in your working copy; checking it in makes a new version. Old versions never change." },
          { name: "Copy", does: "Makes a separate new component from that version; it does not follow this one any more." },
          { name: "Retire / Bring back", does: "Retire stops it being picked for new documents (nothing is deleted); Bring back makes it usable again." },
          // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
          { name: "IN USE", does: "The version documents use now. Drafts and versions waiting for approval are listed above it." }]} />
        <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-versions">
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2" /><th className="px-2 py-2">Version</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">What changed</th><th className="px-2 py-2">By</th><th className="px-2 py-2">When</th><th className="px-2 py-2" /></tr></thead>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <tbody className="divide-y divide-background-200">{mine.map((v) => <tr key={v.id} data-testid="studio-version-row">
            <td className="px-2 py-2"><input type="checkbox" checked={compare.includes(v.id)} disabled={!compare.includes(v.id) && compare.length >= 2} onChange={(e) => setCompare((c) => (e.target.checked ? [...c, v.id] : c.filter((x) => x !== v.id)))} aria-label={`Compare ${numberOf(v)}`} /></td>
            <td className="px-2 py-2 font-mono font-semibold">{numberOf(v)}{v.id === current?.id ? <span className="ml-1 rounded bg-green-600 px-1 text-[10px] font-sans text-white">IN USE</span> : null}</td>
            <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATE_STYLE[v.state]}`}>{STATE_LABEL[v.state]}</span>{v.state === "published" && v.effective_from && Date.parse(v.effective_from) > Date.now() ? <span className="ml-1 text-xs text-foreground-500">from {when(v.effective_from)}</span> : null}</td>
            <td className="px-2 py-2 text-foreground-700">{v.change_note.startsWith("Because ") ? <span className="mr-1 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-900" data-testid="studio-version-cause"><i className="ri-links-line mr-0.5" aria-hidden="true" />A part changed</span> : null}{v.change_note}{v.review_note ? <span className="block text-xs text-foreground-500">Review: {v.review_note}</span> : null}</td>
            <td className="px-2 py-2 text-foreground-600">{who(v.state === "published" ? v.reviewed_by : v.created_by)}</td>
            <td className="px-2 py-2 text-foreground-600">{when(v.created_at)}</td>
            <td className="px-2 py-2"><span className="flex justify-end gap-2 text-xs">
              {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
              <button type="button" className="text-primary-700 underline disabled:text-foreground-400 disabled:no-underline" disabled={busy || Boolean(holder) || Boolean(waiting) || item.status === "retired"} title={holder ? "Checked out: check in or release first" : waiting ? "A version is waiting for approval" : undefined} onClick={() => void checkout(v.id).then((ok) => { if (ok) setTab("content"); })} data-testid="studio-restore">Restore</button>
              <button type="button" className="text-primary-700 underline" disabled={busy} onClick={() => setCopyName({ version: v.id, name: `${item.name} (copy)` })} data-testid="studio-copy">Copy</button>
            </span></td>
          </tr>)}</tbody></table></div>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {copyName ? <form className="flex flex-wrap gap-2 rounded-md border border-background-200 p-3" onSubmit={(e) => { e.preventDefault(); void run(() => studio("copy", { version: copyName.version, name: copyName.name }), "Copied: the copy is a separate component that does not follow this one.").then((ok) => { if (ok) setCopyName(null); }); }}>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <span className="w-full text-sm text-foreground-700">Copy {numberOf(mine.find((v) => v.id === copyName.version)!)} as a new, independent {KIND_LABEL[item.kind].one.toLowerCase()}:</span>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <input className="flex-1 rounded-md border border-background-300 px-3 py-2 text-sm" value={copyName.name} maxLength={120} onChange={(e) => setCopyName({ ...copyName, name: e.target.value })} aria-label="Name of the copy" data-testid="studio-copy-name" />
          <Button size="sm" type="submit" disabled={busy || copyName.name.trim().length < 2} data-testid="studio-copy-save">Make the copy</Button><Button size="sm" variant="outline" onClick={() => setCopyName(null)}>Cancel</Button>
        </form> : null}
        {compared.length === 2 ? (() => { const [a, b] = compared; const la = textLines(a.content), lb = textLines(b.content); const inA = new Set(la), inB = new Set(lb);
          return <div className="grid gap-3 md:grid-cols-2" data-testid="studio-compare">{[[a, la, inB, "bg-red-50 line-through decoration-red-400"], [b, lb, inA, "bg-green-50"]].map(([v, lines, other, mark]) => <div key={(v as StudioVersion).id} className="rounded-md border border-background-200 p-3">
            <p className="mb-2 text-xs font-semibold text-foreground-700">{numberOf(v as StudioVersion)} · {STATE_LABEL[(v as StudioVersion).state]}</p>
            <ul className="space-y-1 text-sm">{(lines as string[]).map((l, i) => <li key={i} className={(other as Set<string>).has(l) ? "text-foreground-700" : `rounded px-1 ${mark as string}`}>{l}</li>)}</ul></div>)}</div>; })() : null}
        <div className="flex flex-wrap gap-2 border-t border-background-200 pt-3">
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          {item.status === "active" ? (retireNote === null ? <Button size="sm" variant="outline" icon="ri-archive-line" disabled={busy || Boolean(holder)} onClick={() => setRetireNote("")} title="Stops it being picked for new documents; nothing is deleted" data-testid="studio-retire">Retire</Button>
            // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
            : <form className="flex flex-1 flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => studio("retire", { item: item.id, note: retireNote }), "Retired.").then((ok) => { if (ok) setRetireNote(null); }); }}>
              <input autoFocus className="min-w-[14rem] flex-1 rounded-md border border-background-300 px-3 py-2 text-sm" placeholder="Why it is retired" value={retireNote} onChange={(e) => setRetireNote(e.target.value)} />
              <Button size="sm" variant="danger" type="submit" disabled={busy || retireNote.trim().length < 3}>Retire</Button><Button size="sm" variant="outline" onClick={() => setRetireNote(null)}>Cancel</Button></form>)
            : <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => studio("reactivate", { item: item.id }), "Brought back.")}>Bring back</Button>}
        </div>
      </div> : null}

      {tab === "compliance" ? <StudioComplianceTab item={item} people={people} onChanged={onChanged} onOpen={onOpen} /> : null}
      {/* // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
      {tab === "used" && relations?.impact.items.length ? <Button size="sm" variant="outline" icon="ri-guide-line" disabled={busy} title="Step by step: the change, what it affects, approve" onClick={() => setFlow("update")} data-testid="studio-update-guide">Guide me through the update</Button> : null}
      {flow === "update" && relations ? <UpdateWizard item={item} relations={relations} onClose={() => setFlow(null)} onDone={async (said) => { setFlow(null); await onChanged(); await loadSide(); setNotice(said); }} /> : null}
      {flow === "restore" ? <RestoreWizard item={item} versions={versions} relations={relations} onClose={() => setFlow(null)} onDone={async (said) => { setFlow(null); await onChanged(); await loadSide(); setNotice(said); }} /> : null}
      {tab === "used" ? <StudioRelations item={item} items={items} versions={versions} relations={relations} onOpen={onOpen} onChanged={async () => { await onChanged(); await loadSide(); }} /> : null}
      {tab === "used" && used?.length ? <h3 className="text-sm font-semibold text-foreground-900">Every place it is used (all levels)</h3> : null}
      {tab === "used" ? (!used ? <p className="text-sm text-foreground-500">Loading…</p> : used.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-where-used">
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Used by</th><th className="px-2 py-2">Its version</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Uses this version</th><th className="px-2 py-2">How</th></tr></thead>
        <tbody className="divide-y divide-background-200">{used.map((u) => <tr key={`${u.version}-${u.uses}`}><td className="px-2 py-2 font-medium">{u.name} <span className="text-xs text-foreground-500">{KIND_LABEL[u.kind].one}</span></td><td className="px-2 py-2 font-mono">{u.number}</td>
          <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATE_STYLE[u.state]}`}>{STATE_LABEL[u.state]}</span></td><td className="px-2 py-2 font-mono">{u.uses}</td><td className="px-2 py-2 text-foreground-600">{u.depth === 1 ? "Directly" : `Through ${u.depth - 1} other component${u.depth > 2 ? "s" : ""}`}</td></tr>)}</tbody></table></div>
        : <p className="text-sm text-foreground-500" data-testid="studio-not-used">Nothing uses this {KIND_LABEL[item.kind].one.toLowerCase()} yet.</p>) : null}

      {tab === "history" ? (!events ? <p className="text-sm text-foreground-500">Loading…</p> : <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-history">
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {events.map((e) => { const v = mine.find((x) => x.id === e.version_id); return <li key={e.id} className="flex flex-wrap gap-x-3 px-3 py-2"><span className="w-40 text-foreground-500">{when(e.at)}</span><span className="font-medium">{ACTION_LABEL[e.action] ?? e.action}{v ? ` ${numberOf(v)}` : ""}</span><span className="text-foreground-600">{who(e.actor)}</span>{e.note ? <span className="w-full text-foreground-700">{e.note}</span> : null}</li>; })}
      </ul>) : null}
    </div>
  </Modal>;
}
