// DOCUMENT-STUDIO stage 1: one component in a drawer over the Studio screen (?open=<id>): its content (check out, edit, check in),
// approval, versions (compare, restore, copy), Where used and history.
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the steps of changing a component (check out, check in, send for approval, approve or reject); the server enforces each step; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { FormPoliciesTab, FormPreviewTab, FormQuestionsTab, FormBodyTab, FormPublishStep, FormWorkspaceStep } from "./StudioFormTabs";
import { WorkflowConnections } from "./StudioWorkflows";
import { defaultLetterheadRef, isFillInForm, isQuestionForm, type TemplateContent } from "@/lib/studioTemplates";
import { FillInPublish, FillInResponses } from "./StudioFillIn";
import { publishToWorkspaces } from "@/lib/fillInPublish";
import { departmentName } from "@/lib/departments";
import HowTo from "@/components/ui/HowTo";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import StudioContentEditor, { HeaderLook, LetterheadPreview, Picture, ReliesOn } from "./StudioContent";
import { PolicyAsk } from "./PolicyWriter";
import { forPreview } from "@/lib/studioDesign";
import VersionLegend from "./VersionLegend";
import DefaultPreview from "./DefaultPreview";
import StudioRelations from "./StudioRelations";
import ImpactTable from "./ImpactTable";
import { usePublishPreview } from "@/lib/studioPreview";
import { LinksTable } from "./LinksDrawer";
import LetterheadLine from "./LetterheadLine";
import PolicyLook from "./PolicyLook";
import { limits, madeOf, PRINTED } from "@/lib/studioRecords";
import StudioComplianceTab from "./StudioComplianceTab";
import { RestoreWizard, UpdateWizard } from "./StudioFlowWizards";
import { StudioSharedContext, useStudioShared } from "@/lib/studioContext";
import { connectLetterhead, followConnections, makeDefault, updateDependents } from "@/lib/studioTemplates";
import {
  KIND_LABEL, ONE_IN_USE, STATE_LABEL, TEMPLATE_KINDS, byNumber, currentOf, defaultOf, loadEvents, numberOf, studio, studioRel, unsetDefault,
  type ReleaseClass, type StudioContent, type StudioEvent, type Relations, type StudioItem, type StudioVersion, type WhereUsed,
  shortNote,
} from "@/lib/studioApi";

const FIELD = "block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() }) : "");
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const STATE_STYLE: Record<string, string> = { draft: "bg-background-100 text-foreground-700", in_review: "bg-amber-100 text-amber-900", approved: "bg-sky-100 text-sky-900", rejected: "bg-red-100 text-red-800", published: "bg-green-100 text-green-800" };
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const CLASS_HELP: Record<ReleaseClass, string> = { major: "Major: a big or incompatible change", minor: "Minor: content, component or policy update", patch: "Patch: a small correction (spelling, formatting)" };
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const ACTION_LABEL: Record<string, string> = { ai_draft: "Drafted by Logi (a proposal)", compliance_decision: "Compliance decision recorded", compliance_context: "Who it is for was set", make_default: "Made a default", unset_default: "No longer a default", set_scope: "Department or document type set", create: "Made", copy: "Made as a copy", checkout: "Editing started", restore_started: "Restore started", checkin: "Saved as a draft", release: "Editing cancelled", review_confirmed: "Reviewed: still correct", set_translation: "Recorded as a translation", unset_translation: "No longer a translation", submit: "Sent for approval", reject: "Rejected", publish: "Published", rename: "Renamed", retire: "Retired", reactivate: "Brought back" };

/** Paragraph-level comparison: lines only in one version are marked. */
function textLines(c: StudioContent): string[] {
  if (c.html !== undefined) { const d = new DOMParser().parseFromString(c.html, "text/html"); return [...d.body.querySelectorAll("p, h1, h2, h3, h4, li, td, th")].map((e) => e.textContent?.trim() ?? "").filter(Boolean); }
  return JSON.stringify(c, null, 1).split("\n").map((l) => l.trim()).filter((l) => l && l !== "{" && l !== "}");
}

// rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): what inherits a changed item is updated with it (fixed rule NEW-VERSION-FIRST); the server makes and checks each new version.
/** After an item's new version is approved: everything that inherits it gets its own new version, all together or not at all. */
async function updateAll(item: string, note: string): Promise<string> {
  try {
    const r = await updateDependents(item, note);
    const toReview = r.review.length ? ` Needs review (not updated): ${r.review.join(", ")}.` : "";
    if (r.blocked) return `Not updated yet: ${r.blocked}. Open Relationships to review and update them.${toReview}`;
    return `${r.made.length ? `Updated with it: ${r.made.map((m) => `${m.name} ${m.number}`).join(", ")}.` : ""}${toReview}${r.said ? ` ${r.said}` : ""}`.trim();
  } catch (e) { return `What inherits it was not updated: ${e instanceof Error ? e.message : "please try from Relationships"}`; }
}

export default function StudioItemDrawer({ item, items, versions, people, me, onClose, onChanged, onOpen, onNotice, startEditing, versionId, onVersion }: {
  item: StudioItem; items: StudioItem[]; versions: StudioVersion[]; people: Record<string, string>; me: string | null; onClose: () => void; onChanged: () => Promise<void> | void; onOpen?: (id: string, version?: string) => void; onNotice?: (message: string) => void;
  /** Opened from a row's Edit button: opens it for editing straight away (when it can be edited). */
  startEditing?: boolean;
  /** The exact version to show (an earlier one opened from a list, a link or the address); null is the one in use. */
  versionId?: string | null; onVersion?: (id: string | null) => void;
}) {
  const [tab, setTab] = useState<"content" | "questions" | "policies" | "body" | "publish" | "workspace" | "relies" | "connections" | "preview" | "versions" | "used" | "compliance" | "history" | "responses">(item.kind === "form_template" ? "questions" : "content");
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
  // RETIRED-VIEW (owner 2026-12-28): a retired item is shown as one final version, with only "Make it the default" (it is brought back for that)
  // rule-policy: technical retired-view 2026-12-28 owner (LOGO-WIZARD): a retired item shows only its final version and Make it the default; display only, the server still checks it.
  const retired = item.status === "retired";
  const finalVersion = current ?? latest;
  // rule-policy: technical default-preview 2026-12-28 owner (LOGO-WIZARD): the default change is shown before it is made, approval is one click; the server makes and checks it.
  const [previewDefault, setPreviewDefault] = useState(false);
  // ONE-IN-USE (owner 2026-12-28: "make header, footer and rest all like logo"): never edited; a new one replaces it
  const oneInUse = ONE_IN_USE.includes(item.kind);
  // POLICY-LOOK (owner 2026-12-28: "same style as logo"): a policy shows how it reads on the letterhead, and its version history; Edit is on its row
  // rule-policy: technical studio-tabs 2026-12-28 owner (STUDIO-TABS): the Document Studio tabs (Brand first; Policies, Forms, Emails, Certificates, Other); display only.
  const lookOnly = oneInUse || item.kind === "policy";
  const kindName = KIND_LABEL[item.kind].one.toLowerCase();
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const waiting = mine.find((v) => v.state === "in_review") ?? null;
  // a change waiting for approval shows only the change and Approve / Reject (no tabs)
  // EXACT-VERSION: an earlier version is shown as it was saved, with the exact parts linked in it; it is only looked at
  const viewing = versionId && versionId !== current?.id ? mine.find((v) => v.id === versionId) ?? null : null;
  // rule-policy: technical form-no-design 2026-12-29 owner (FORM-NO-DESIGN): a form has no Design tab; its PDF takes the letterhead in use and is seen in Preview; display only.
  const view = viewing ? null : retired ? null : waiting ? "content" : tab === "content" && (item.kind === "form_template" || "form_kind" in ((latest?.content ?? {}) as object)) ? "questions" : tab;
  const holder = item.checked_out_by;
  const mineOut = Boolean(holder && holder === me);
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const published = mine.some((v) => v.state === "published");
  // a first version is saved as the first version: nothing to type
  useEffect(() => { if (!published && !note) setNote("First version"); }, [published, note]);
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const openRelease = published && mine.some((v) => (v.state === "draft" || v.state === "rejected") && current && (v.major > current.major || (v.major === current.major && (v.minor > current.minor || (v.minor === current.minor && v.patch > current.patch)))));
  const who = (id: string | null) => (id ? people[id] ?? "Someone" : "");
  // STUDIO-DRAFT: Logi's notes on the draft it made (kept in the item's history)
  const aiDraft = events?.find((e) => e.action === "ai_draft") ?? null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

  // what is being typed stays when the page loads its data again: only another saved text replaces it
  const saved = JSON.stringify(item.working_content ?? null);
  useEffect(() => { setDraft(JSON.parse(saved) as StudioContent | null); }, [saved]);
  const loadSide = useCallback(async () => {
    try { const [u, e, r] = await Promise.all([studio<WhereUsed[]>("where_used", { item: item.id }), loadEvents(item.id), studioRel<Relations>("relations", { item: item.id })]); setUsed(u ?? []); setEvents(e); setRelations(r); } catch { /* shown as empty */ }
  }, [item.id]);
  useEffect(() => { void loadSide(); }, [loadSide, versions]);

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); await onChanged(); await loadSide(); if (done) setNotice(done); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); return false; } finally { setBusy(false); }
  };
  // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish in one step; plain words for the editing steps (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
  /** One step: save what was edited (when editing), then publish it and update what inherits it. If a check refuses, the draft is kept. */
  const publishNow = (editing: boolean) => run(async () => {
    const why = note;
    try {
      if (editing) await studio("checkin", { item: item.id, note: why, content: draft });
      await studio("submit", { item: item.id });
      // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
      await studio("approve", { item: item.id, note: why });
    } catch (e) { throw new Error(`${e instanceof Error ? e.message : "It could not be published."} Your change is kept as a draft.`); }
    const said = TEMPLATE_KINDS.includes(item.kind) ? await followConnections(item.id) : "";
    const moved = await updateAll(item.id, why);
    // a fill-in form of a department goes straight to its people's workspaces
    const placed = fillIn ? await publishToWorkspaces(item).catch((e: Error) => `Published, but it could not be put in the workspaces: ${e.message}`) : "";
    setNote("");
    if (said || moved || placed) setFollowNote([placed, moved, said].filter(Boolean).join(" "));
  }, "Published. It is now the version in use.");
  // ROW-EDIT (owner 2026-12-28: "Edit should go with each item"): the row's Edit opens the drawer already editing
  // rule-policy: technical row-edit 2026-12-28 owner (ROW-EDIT): Edit on each row starts the same edit the drawer's Edit button starts; the server still checks it.
  // a ref, not state: the edit starts once even when the effect runs twice
  const autoEdited = useRef(false);
  useEffect(() => {
    if (!startEditing || autoEdited.current) return;
    autoEdited.current = true;
    // rule-policy: technical row-edit 2026-12-28 owner (ROW-EDIT): New opens the guide and Edit sits on each row; display and steps the server enforces, no configurable value.
    if (item.status === "active" && !oneInUse && !item.checked_out_by && !waiting) void checkout();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when opened from a row's Edit
  }, [startEditing]);
  const checkout = (from?: string) => run(() => studio("checkout", { item: item.id, ...(from ? { from } : {}), ...(published && !openRelease ? { class: klass } : {}) }), from ? "The old version is in front of you: change it if needed, then press Save and publish." : "You can edit now.");

  // FORM-STEPS (owner 2026-12-29: "edit should open full form which we are editing"): until the working copy arrives, Edit shows the version it was opened from
  const content = mineOut ? draft ?? (latest?.content ?? {}) : (latest?.content ?? {});
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  // STUDIO-FORMS: a form (or a document with questions) has its questions, its policies, its connections and a preview of both sides
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const isForm = item.kind === "form_template" || (item.kind === "document_template" && "form_kind" in content);
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value.
  const questionsOnly = isForm && isQuestionForm((content as TemplateContent).form_kind);
  // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
  const fillIn = isForm && isFillInForm((content as TemplateContent).form_kind);
  // FULL-FORM: a fill-in form opens on its Full Form
  const firstTab = useRef(false);
  useEffect(() => { if (!firstTab.current && fillIn) { firstTab.current = true; if (tab === "questions") setTab("body"); } }, [fillIn]); // eslint-disable-line react-hooks/exhaustive-deps
  const formTabs: Array<[typeof tab, string]> = fillIn ? [["policies", "Policies"], ["preview", "Preview"]] : isForm ? [["policies", "Policies"] as [typeof tab, string], ["preview", "Preview"], ["connections", "Publish & Use"]] : [];
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
  const tabs: Array<[typeof tab, string]> = [...(fillIn ? [["body", "Full Form"] as [typeof tab, string]] : []), ...(isForm ? [["questions", "Form Builder"] as [typeof tab, string]] : []), ...(isForm ? [] : [["content", item.kind === "policy" ? "Policy" : "Content"] as [typeof tab, string]]), ...(item.kind === "policy" && published ? [["relies", "Relies on"] as [typeof tab, string]] : []), ...formTabs, ["versions", `Versions (${mine.length})`], ["used", `Relationships${relations ? ` (${relations.uses.length + relations.used_by.length})` : ""}`], ...(TEMPLATE_KINDS.includes(item.kind) && item.kind !== "email_template" && !isForm ? [["compliance", "Compliance"] as [typeof tab, string]] : []), ["history", "History"]];
  // FORM-STEPS (owner 2026-12-29: "make wizard publish doc alike this"): a fill-in form is made in steps, Full Form > Form Builder > Policies > Preview > Publish,
  // with Next between them; versions, relationships and history sit aside as small links.
  // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): a fill-in form is made step by step, published from its last step; display only.
  const steps: Array<[typeof tab, string]> = fillIn ? [["body", "Full Form"], ["questions", "Form Builder"], ["policies", "Policies"], ["preview", "Preview"], ["workspace", "Workspace"], ["publish", "Publish"]] : [];
  const stepAt = steps.findIndex(([id]) => id === tab);
  const nextStep = stepAt >= 0 && stepAt < steps.length - 1 ? steps[stepAt + 1] : null;
  // the number and everything else a publication changes, worked out by the server that then does it
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const { preview, error: previewError } = usePublishPreview(item.id, mineOut ? draft : (waiting ?? latest)?.content, item.status === "active" && !viewing && (mineOut || Boolean(waiting) || latest?.state === "draft"), versions.length);
  const nextNumber = preview?.changed ? preview.number : "";
  const nothingNew = preview && !preview.changed ? `Nothing changed since version ${preview.from_number}: there is nothing to publish` : "";
  const compared = compare.map((id) => mine.find((v) => v.id === id)).filter((v): v is StudioVersion => Boolean(v)).sort(byNumber).reverse();

  // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
  return <Modal open title={item.name} onClose={onClose} width={TEMPLATE_KINDS.includes(item.kind) ? "max-w-7xl" : "max-w-5xl"} footer={viewing ? <><Button variant="outline" icon="ri-arrow-left-line" onClick={() => onVersion?.(null)} data-testid="studio-view-back">Back to the one in use</Button><Button variant="outline" onClick={onClose}>Close</Button></> : mineOut && (view === "content" || view === "questions" || view === "policies" || view === "body" || view === "preview" || view === "workspace" || view === "publish")
      ? <div className="flex w-full flex-wrap items-end gap-2" data-testid="studio-save-bar">
          {stepAt > 0 ? <Button size="sm" variant="outline" icon="ri-arrow-left-line" onClick={() => setTab(steps[stepAt - 1][0])} data-testid="form-step-back">Back</Button> : null}
          {/* // rule-policy: technical policy-steps 2026-12-29 owner (POLICY-STEPS): a first version needs no "what changed": it is recorded as the first version; display only. */}
          {!published ? <p className="flex-1 self-center text-sm text-foreground-700" data-testid="studio-first-version">First version: it becomes <strong className="font-mono">1.0.0.0</strong> when you publish it.</p> : <label className="min-w-[12rem] flex-1 text-left text-sm font-medium text-foreground-800">What changed
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a check-in says what changed (at least 3 characters, also checked by the server); no configurable value. */}
            <input className={FIELD} value={note} maxLength={2000} placeholder="e.g. Updated the refund period" onChange={(e) => setNote(e.target.value)} data-testid="studio-checkin-note" /></label>}
          {/* VERSION-PICK (owner 2026-12-28): the admin picks which digit moves; only the numbers this item can still take are offered (a first version is always 1.0.0.0) */}
          {/* // rule-policy: technical version-pick 2026-12-28 owner (LOGO-WIZARD): the next version number is picked from the free ones; the server makes the number. */}
          {published && nextNumber ? <p className="self-center text-sm text-foreground-700" data-testid="studio-version-next">New version: <strong className="font-mono">{nextNumber}</strong></p> : null}
          {/* // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish in one step; plain words for the editing steps (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step. */}
          {nextStep ? <Button size="sm" icon="ri-arrow-right-line" onClick={() => setTab(nextStep[0])} data-testid="form-step-next">Next: {nextStep[1]}</Button>
          : <Button size="sm" icon="ri-check-double-line" disabled={busy || note.trim().length < 3 || Boolean(nothingNew)} title={nothingNew || (note.trim().length < 3 ? "Say what changed first" : "Saves it and makes it the version in use, and updates what inherits it")} onClick={() => void publishNow(true)} data-testid="studio-publish-now">Save and publish</Button>}
          <Button size="sm" variant="outline" icon="ri-save-line" disabled={busy || note.trim().length < 3} title={note.trim().length < 3 ? "Say what changed first" : "Keeps it as a draft: publish it later, or send it to someone else to approve"}
            onClick={() => void run(() => studio("checkin", { item: item.id, note, content: draft }), "Saved as a draft. It is not published yet.").then((ok) => { if (ok) setNote(""); })} data-testid="studio-checkin">Save as a draft</Button>
        </div>
      : <Button variant="outline" onClick={onClose}>Close</Button>}>
    {/* // rule-policy: technical default-preview 2026-12-28 owner (LOGO-WIZARD): the default change is shown before it is made, approval is one click; the server makes and checks it. */}
    {previewDefault ? <DefaultPreview item={item} items={items} versions={versions} before={waiting ? () => studio("approve", { version: waiting.id, note }) : undefined} onClose={() => setPreviewDefault(false)} onDone={(m) => { setPreviewDefault(false); onNotice?.(m); void onChanged(); onClose(); }} /> : null}
    <div className="space-y-4" data-testid="studio-item">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-700"><i className={`${KIND_LABEL[item.kind].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[item.kind].one}</span>
        {retired ? null
          : <span className="text-foreground-700">In use: <strong data-testid="studio-current">{current ? numberOf(current) : "not published yet"}</strong></span>}
        {!retired && latest && latest !== current ? <span className="text-foreground-600">· Latest: <strong>{numberOf(latest)}</strong> ({STATE_LABEL[latest.state].toLowerCase()})</span> : null}
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {item.status === "retired" ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Retired</span> : null}
        {item.copied_from_version ? <span className="text-xs text-foreground-500">Independent copy (does not follow the original)</span> : null}
        {/* STUDIO-RELATIONS: the default of its kind is what Document Studio fills in by itself */}
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): defaults (only an active published component; the most specific level wins), as the server enforces; no configurable value. */}
        {item.is_default ? <span className="rounded-full bg-primary-600 px-2 py-0.5 text-xs font-semibold text-white" data-testid="studio-default-badge"><i className="ri-star-fill mr-1" aria-hidden="true" />Default {KIND_LABEL[item.kind].one.toLowerCase()}</span> : null}
        {item.status === "active" && !waiting && !(oneInUse && item.is_default) && item.kind !== "policy" && item.kind !== "form_template" ? (item.is_default
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          ? <button type="button" className="text-xs text-primary-700 underline disabled:text-foreground-400" disabled={busy} title="Documents that use the default then keep what they have until another default is set" onClick={() => void run(() => unsetDefault(item.kind), "It is no longer the default.")} data-testid="studio-unset-default">Stop being the default</button>
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          : <Button size="sm" variant="outline" icon="ri-star-line" disabled={busy || !current} title={current ? "Documents that say Use the default then use this one. For a department or a document type, open Relationships." : "Publish it first: only a published component can be the default"}
              /* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */
              onClick={() => setPreviewDefault(true)} data-testid="studio-make-default">Make default</Button>) : null}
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
      {retired && !viewing ? <div className="space-y-3" data-testid="studio-retired">
        <p className="text-sm text-foreground-700">Retired{(() => { const at = events?.filter((e) => e.action === "retire").map((e) => e.at).sort().pop(); return at ? ` ${when(at)}` : ""; })()}. It is not picked for new documents; its history is kept below.</p>
        {finalVersion ? <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">How it last looked</p> : null}
        {finalVersion ? <StudioSharedContext.Provider value={{ ...shared, department: item.department ?? "", docType: item.doc_type ?? "" }}><StudioContentEditor itemId={item.id} kind={item.kind} value={finalVersion.content} onChange={() => undefined} readOnly items={items} versions={versions} onError={setError} /></StudioSharedContext.Provider> : null}
        <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-retired-history">
          <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Version history</th><th className="px-2 py-2">What changed</th><th className="px-2 py-2">By</th><th className="px-2 py-2">When</th></tr></thead>
          {/* // rule-policy: technical retired-view 2026-12-28 owner (LOGO-WIZARD): a retired item shows its version history read-only and Make it the default; display only, the server still checks it. */}
          <tbody className="divide-y divide-background-200">{mine.filter((v) => v.state === "published").map((v) => <tr key={v.id}><td className="px-2 py-2 font-mono"><button type="button" className="text-primary-700 hover:underline" onClick={() => onVersion?.(v.id)} data-testid="studio-open-version">{numberOf(v)}</button></td><td className="px-2 py-2 text-foreground-700">{v.change_note}</td><td className="px-2 py-2 text-foreground-600">{who(v.reviewed_by ?? v.created_by)}</td><td className="px-2 py-2 text-foreground-600">{when(v.created_at)}</td></tr>)}</tbody></table></div>
        {/* // rule-policy: technical retired-view 2026-12-28 owner (LOGO-WIZARD): the only action on a retired item is to make it the default again (it is brought back for that); the server still checks it. */}
        <Button size="sm" icon="ri-star-line" disabled={busy || !current} title={current ? "Brings it back and makes it the default" : "It was never published, so it cannot be the default"} data-testid="studio-retired-default"
          onClick={() => void run(async () => { await studio("reactivate", { item: item.id, note: "Made the default again" }); await makeDefault(item.id, "organisation", "", "Made the default again"); }, "It is back and is now the default.")}>Make it the default</Button>
      </div> : null}
      {viewing ? <div className="space-y-3" data-testid="studio-exact-version">
        <p className="rounded-md border border-sky-300 bg-sky-50 p-2 text-sm text-sky-950">You are looking at version <strong className="font-mono">{numberOf(viewing)}</strong> ({STATE_LABEL[viewing.state].toLowerCase()}, {when(viewing.reviewed_at ?? viewing.created_at)}), with the exact parts it was saved with. {current ? <>In use now: <span className="font-mono">{numberOf(current)}</span>.</> : null}</p>
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {limits(item.kind, viewing, items, versions) ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="studio-version-limits">{limits(item.kind, viewing, items, versions)}</p> : null}
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {item.kind === "policy" ? <PolicyLook item={item} version={viewing} items={items} versions={versions} onNotice={setNotice} onError={setError} />
          : <StudioSharedContext.Provider value={{ ...shared, department: item.department ?? "", docType: item.doc_type ?? "" }}><StudioContentEditor itemId={item.id} kind={item.kind} value={viewing.content} onChange={() => undefined} readOnly items={items} versions={versions} onError={setError} /></StudioSharedContext.Provider>}
        <h3 className="text-sm font-semibold text-foreground-900">Made of</h3>
        <LinksTable rows={madeOf(viewing.content, items, versions, item.id)} onOpen={onOpen} empty="This version links no other part." />
      </div> : null}
      {/* // rule-policy: technical form-steps 2026-12-29 owner (FORM-STEPS): a fill-in form is made step by step, published from its last step; display only. */}
      {steps.length && !(retired || waiting || viewing) ? <div className="flex flex-wrap items-center justify-between gap-2 border-b border-background-200 pb-2" data-testid="form-steps">
        <ol className="flex flex-wrap items-center gap-1">{steps.map(([id, label], i) => <li key={id} className="flex items-center gap-1">
          {i ? <i className="ri-arrow-right-s-line text-foreground-400" aria-hidden="true" /> : null}
          <button type="button" onClick={() => setTab(id)} data-testid={`studio-tab-${id}`} className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-sm ${view === id ? "bg-primary-600 font-semibold text-white" : i < stepAt ? "bg-primary-50 text-primary-800" : "text-foreground-600 hover:bg-background-100"}`}>
            <span className={`grid h-5 w-5 place-items-center rounded-full text-xs ${view === id ? "bg-white text-primary-700" : "bg-background-200 text-foreground-700"}`}>{i < stepAt ? <i className="ri-check-line" aria-hidden="true" /> : i + 1}</span>{label}</button></li>)}</ol>
        <div className="flex gap-3 text-xs">{tabs.filter(([id]) => !steps.some(([s]) => s === id)).map(([id, label]) => <button key={id} type="button" onClick={() => setTab(id)} data-testid={`studio-tab-${id}`} className={view === id ? "font-semibold text-primary-700" : "text-foreground-500 hover:text-foreground-900"}>{label}</button>)}</div></div> : null}
      <div className={`-mx-1 flex gap-1 overflow-x-auto whitespace-nowrap border-b border-background-200 px-1 [scrollbar-width:none] ${retired || waiting || viewing || steps.length ? "hidden" : ""}`}>{tabs.map(([id, label]) => <button key={id} type="button" onClick={() => setTab(id)} data-testid={`studio-tab-${id}`}
        className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === id ? "border-primary-600 font-semibold text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{label}</button>)}</div>

      {view === "content" ? <div className="space-y-3">
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {/* // rule-policy: technical letterhead-only 2026-12-29 owner (LETTERHEAD-ONLY): a policy shows only its text: the letterhead is always the one in use; display only. */}
        {PRINTED.includes(item.kind) && item.kind !== "policy" && (latest || mineOut) ? <LetterheadLine item={item} content={content} items={items} versions={versions} fallback={defaultOf(shared.defaults, "letterhead", item.department ?? "", item.doc_type ?? "")} onOpen={onOpen}
          /* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */
          repair={mineOut || holder || waiting || !current || latest?.state === "draft" ? null : () => void run(async () => { await connectLetterhead(item, current.content, shared.defaults, versions); const moved = await updateAll(item.id, "Put on the letterhead in use"); if (moved) setFollowNote(moved); }, "It is on the letterhead in use now, as a new version.")} busy={busy} /> : null}
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {preview && item.kind !== "email_template" && !(item.kind === "policy" && !preview.plan.items.length) && (mineOut || waiting || latest?.state === "draft") ? <details className="rounded-md border border-background-200 p-2" open={Boolean(waiting) || undefined} data-testid="studio-publish-impact">
          <summary className="cursor-pointer text-sm font-medium text-foreground-800">What publishing this changes{preview.plan.items.length ? ` (${preview.plan.items.length + 1} components)` : ""}</summary><div className="pt-2"><ImpactTable plan={preview.plan} own={{ name: item.name, kind: item.kind, preview }} /></div></details> : null}
        {previewError ? <p className="text-xs text-amber-900">{previewError}</p> : null}

        {/* the step that is possible now; the others are greyed with the step that unlocks them */}
        {/* // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): the default logo takes over every item using another logo, shown before and after; display and steps the server enforces. */}
        <div className={`${item.kind === "policy" && mineOut ? "hidden " : ""}flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 p-3 text-sm ${((waiting || ONE_IN_USE.includes(item.kind) || (item.kind === "policy" && latest?.state !== "draft")) && !mineOut && !holder) || (item.kind === "email_template" && mineOut) ? "hidden" : ""}`} data-testid="studio-steps">
          {mineOut ? <>
            <span className="font-medium text-foreground-800"><i className="ri-edit-line mr-1" aria-hidden="true" />You are editing. Change it below, then press Save and publish.</span>
            <Button size="sm" variant="outline" disabled={busy || !draft} onClick={() => void run(() => studio("save", { item: item.id, content: draft }), "Saved for later. Nothing is published yet.")} title="Keeps your unfinished changes so you can come back to them. Nothing is published." data-testid="studio-save">Save for later</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => studio("release", { item: item.id }), "Editing cancelled. Nothing was changed.")} title="Throws away what you changed and leaves the version in use as it is" data-testid="studio-discard">Cancel editing</Button>
          </> : holder ? <>
            <span className="text-foreground-800"><i className="ri-lock-line mr-1" aria-hidden="true" />{who(holder)} has been editing this since {when(item.checked_out_at)}. Only they can change it until they finish.</span>
            <input className="min-w-[14rem] flex-1 rounded-md border border-background-300 px-2 py-1 text-sm" placeholder="Why take it back (ends their editing)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" variant="outline" disabled={busy || note.trim().length < 3} onClick={() => void run(() => studio("release", { item: item.id, note }), "Their editing was ended.").then((ok) => { if (ok) setNote(""); })} data-testid="studio-take-back">Take back</Button>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          </> : item.status === "retired" ? <span className="text-foreground-700">Retired: bring it back under Versions to edit it again.</span>
          // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
          : waiting ? null
          : <>
            {published && !openRelease && latest?.state !== "draft" ? <span className="text-xs text-foreground-600" data-testid="studio-class">In use now: {current ? numberOf(current) : "—"}.</span> : null}
            {/* // rule-policy: technical logo-no-edit 2026-12-28 owner (LOGO-WIZARD): a logo is never edited: a new logo replaces it, then the old one is retired and deleted. */}
            {oneInUse ? <span className="text-xs text-foreground-600" data-testid="studio-logo-no-edit">A {kindName} is not edited: make a new one with New. When it is approved it takes over, and this one can be deleted.</span>
              : <Button size="sm" icon="ri-edit-line" disabled={busy} onClick={() => void checkout()} title="Opens it for editing. The version in use stays as it is until you publish." data-testid="studio-checkout">Edit</Button>}
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            {/* // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish in one step; plain words for the editing steps (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step. */}
            {latest?.state === "draft" ? <span className="order-first w-full text-xs text-amber-900" data-testid="studio-draft-waiting">A draft ({latest.change_note || "no note"}) is saved but not published yet.</span> : null}
            {latest?.state === "draft" ? <Button size="sm" icon="ri-check-double-line" disabled={busy} title="Makes the saved draft the version in use, and updates what inherits it" onClick={() => void publishNow(false)} data-testid="studio-publish-draft">Publish the draft</Button> : null}
            {/* // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step. */}
            {latest?.state === "draft" ? <Button size="sm" variant="outline" icon="ri-send-plane-line" disabled={busy} onClick={() => void run(() => studio("submit", { item: item.id }), `Version ${numberOf(latest)} was sent for approval.`)} title="For when someone else should approve it. They see it under Waiting for approval." data-testid="studio-submit">Send to an approver</Button>
              // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
              : null}
          </>}
        </div>

        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {waiting && !mineOut ? <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3" data-testid="studio-review">
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <p className="text-sm font-semibold text-amber-900">Approve {numberOf(waiting)}: “{waiting.change_note}” by {who(waiting.created_by)}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {/* // rule-policy: technical studio-level-versions 2026-12-26 owner (STUDIO-LEVEL-VERSIONS): version digits by level on Document Studio screens (fixed rule STUDIO-LEVEL-VERSIONS); display and numbering the server enforces, no configurable value. */}
            <div className="text-xs text-foreground-700" data-testid="studio-review-class">Approving publishes it as <strong className="font-mono">{nextNumber || "…"}</strong>{preview?.reason ? ` (${preview.reason.toLowerCase()})` : ""}.</div>
          </div>
          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): approving a change also updates what inherits it, in the same step (fixed rule NEW-VERSION-FIRST); the server makes and checks each new version. */}
          {published ? <label className="flex items-start gap-2 rounded-md border border-primary-200 bg-primary-50/50 p-2 text-xs text-foreground-800" data-testid="studio-cascade">
            <input type="checkbox" className="mt-0.5" checked={cascade} onChange={(e) => setCascade(e.target.checked)} />
            {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): next version and dependents update on Document Studio screens (fixed rules NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
            <span><strong>Also update everything that inherits this.</strong> Each letterhead, brand kit or document that uses it by default or by "follow" gets its own new version with this change, in the same approval. Anything fixed to an exact version stays as it is. Wording that relies on this is not updated: it is flagged "Needs review" for a person to read.{effective ? " (Not with a later start time: update them from Relationships when it takes effect.)" : ""}</span>
          </label> : null}
          <div className="flex gap-2">
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            {oneInUse && !item.is_default ? <Button size="sm" icon="ri-check-line" disabled={busy} title={`Shows what changes, then approves it and makes it the ${kindName} every new document uses`} onClick={() => setPreviewDefault(true)} data-testid="studio-approve-logo">Approve and use this {kindName}</Button>
              : <Button size="sm" icon="ri-check-line" disabled={busy} onClick={() => void run(async () => { await studio("approve", { version: waiting.id, class: published ? klass : undefined, note, ...(effective ? { effective_from: new Date(effective).toISOString() } : {}) }); const said = TEMPLATE_KINDS.includes(item.kind) && !effective ? await followConnections(item.id) : ""; const moved = cascade && !effective ? await updateAll(item.id, note) : ""; if (said || moved) setFollowNote([moved, said].filter(Boolean).join(" ")); }, "Published.").then((ok) => { if (ok) { setNote(""); setEffective(""); } })} data-testid="studio-approve">Approve and publish</Button>}
            {/* // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): the default logo takes over every item using another logo, shown before and after; display and steps the server enforces. */}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => studio("reject", { version: waiting.id, note: note.trim().length >= 3 ? note : "Not approved" }), "Rejected: press Edit to work on it again.").then((ok) => { if (ok) setNote(""); })} data-testid="studio-reject">Reject</Button>
            {/* // rule-policy: technical default-preview 2026-12-28 owner (LOGO-WIZARD): the default change is shown before it is made, approval is one click; the server makes and checks it. */}
            {!item.is_default && !oneInUse ? <Button size="sm" variant="outline" icon="ri-star-line" disabled={busy} title="Shows what changes, then approves it and makes it the default" onClick={() => setPreviewDefault(true)} data-testid="studio-approve-default">Approve and make default</Button> : null}
          </div>
        </div> : null}

        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; display and steps the server enforces); no configurable value. */}
        {mineOut && aiDraft ? <section className="space-y-1 rounded-md border border-purple-200 bg-purple-50/60 p-3 text-sm" data-testid="studio-ai-notes">
          <p className="font-semibold text-purple-950"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />Logi drafted this ({String(aiDraft.detail.sections ?? "")} sections). It is a proposal: read it, finish the Compliance tab, then save it.</p>
          {list(aiDraft.detail.questions).length ? <p className="text-purple-950">Logi asks: {list(aiDraft.detail.questions).join(" · ")}</p> : null}
          {list(aiDraft.detail.missing).length ? <p className="text-amber-900" data-testid="studio-ai-missing">Missing information (no variable for it, left blank): {list(aiDraft.detail.missing).join("; ")}.</p> : null}
          {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
          {list(aiDraft.detail.uncovered).length ? <p className="text-amber-900" data-testid="studio-ai-uncovered">Requirements the draft does not cover yet: {list(aiDraft.detail.uncovered).join("; ")}.</p> : null}
          {list(aiDraft.detail.flags).map((f) => <p key={f} className="text-amber-900" data-testid="studio-ai-flag">{f}</p>)}
        </section> : null}
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        {/* a logo, header, footer or letterhead is never edited: only how it looks */}
        {lookOnly && !mineOut ? <div className="rounded-md border border-background-200 bg-white p-3" data-testid="studio-look">
          {/* // rule-policy: technical studio-tabs 2026-12-28 owner (STUDIO-TABS): the Document Studio tabs (Brand first; Policies, Forms, Emails, Certificates, Other); display only. */}
          {item.kind === "policy" ? ((waiting ?? current ?? latest) ? <PolicyLook item={item} version={(waiting ?? current ?? latest)!} items={items} versions={versions} onNotice={setNotice} onError={setError} /> : null)
            : item.kind === "letterhead" ? <LetterheadPreview content={content} versions={versions} />
            : item.kind === "header" ? <HeaderLook content={content} versions={versions} />
            : content.file?.path ? <Picture path={content.file.path} alt={item.name} className="mx-auto max-h-48 w-auto object-contain" />
            : <div className="studio-html text-sm" dangerouslySetInnerHTML={{ __html: forPreview(content.html ?? "") }} />}</div>
        // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one logo, header, footer and letterhead in use, never edited; uploads and picked designs; the server checks every step.
        : <StudioSharedContext.Provider value={{ ...shared, department: item.department ?? "", docType: item.doc_type ?? "" }}>{item.kind === "policy" ? <div className="space-y-3">{mineOut ? <PolicyAsk name={item.name} html={content.html ?? ""} onHtml={(html) => setDraft({ ...content, html })} /> : null}
          <StudioContentEditor itemId={item.id} kind={item.kind} value={content} onChange={(c) => setDraft(c)} readOnly={!mineOut} items={items} versions={versions} onError={setError} bare={mineOut} /></div>
          : <StudioContentEditor itemId={item.id} kind={item.kind} value={content} onChange={(c) => setDraft(c)} readOnly={!mineOut} items={items} versions={versions} onError={setError} />}</StudioSharedContext.Provider>}
        {/* // rule-policy: technical version-history 2026-12-28 owner (LOGO-WIZARD): each version shows in a few words what changed; display only. */}
        {lookOnly && !mineOut ? <div className="rounded-md border border-background-200" data-testid="studio-short-history">
          <p className="border-b border-background-200 bg-background-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-foreground-500">Version history</p>
          {/* // rule-policy: technical version-history 2026-12-28 owner (LOGO-WIZARD): published versions newest first, each with its short change; display only. */}
          <ul className="max-h-56 divide-y divide-background-100 overflow-y-auto text-sm">{mine.filter((v) => v.state === "published").reverse().map((v) => <li key={v.id} className="flex gap-3 px-3 py-1.5">
            <button type="button" className="w-20 shrink-0 text-left font-mono font-semibold text-primary-700 hover:underline" title="Opens this exact version" onClick={() => onVersion?.(v.id)} data-testid="studio-open-version">{numberOf(v)}</button>
            <span className="flex-1 text-foreground-700">{shortNote(v.change_note)}{v.id === current?.id ? <span className="ml-1 rounded bg-green-600 px-1 text-[10px] text-white">IN USE</span> : null}</span>
            <span className="shrink-0 text-xs text-foreground-500">{when(v.created_at)}</span></li>)}</ul></div> : null}
        {/* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */}
        {lookOnly ? null : <HowTo testId="studio-item-help" title="How this works"
          intro={<>Two steps: press <strong>Edit</strong>, change it, then press <strong>Save and publish</strong> at the bottom. The version in use changes only when you publish, and everything that inherits it is updated with it.</>}
          items={[{ name: "Edit", does: "Opens it for you to change. Nobody else can edit it until you finish or cancel." },
            { name: "Save and publish", does: "Saves your change and makes it the version in use in one step (say what changed first)." },
            // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
            { name: "Save as a draft", does: "Keeps your change without putting it in use: publish it later, or send it to someone else to approve." },
            { name: "Save for later / Cancel editing", does: "Save for later keeps unfinished work. Cancel editing throws it away; the version in use is untouched." },
            // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
            { name: "Approve / Reject", does: "For a change someone sent to an approver: Approve puts it in use (now or from a date), Reject sends it back with a note." },
            { name: "Take back", does: "Ends someone else's editing when they have left it open (say why)." }]} />}

        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}

      </div> : null}

      {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
      {(view === "questions" || view === "policies" || view === "body" || view === "publish") && !(fillIn && mineOut) ? <div className="flex flex-wrap items-center gap-2 text-sm">{mineOut ? <span className="font-medium text-foreground-800"><i className="ri-edit-line mr-1" aria-hidden="true" />You are editing. Press Save and publish when it is ready.</span>
        // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
        : <Button size="sm" icon="ri-edit-line" disabled={busy || Boolean(holder) || item.status !== "active"} title={holder ? `${who(holder)} is editing it` : "Opens it for editing. The form in use stays as it is until you publish."} onClick={() => void checkout().then((ok) => { if (ok && fillIn) setTab("body"); })} data-testid="studio-form-edit">Edit</Button>}</div> : null}
      {view === "questions" ? <FormQuestionsTab content={content as TemplateContent} base={current?.content as TemplateContent | undefined} editing={mineOut} versions={versions} onChange={setDraft} onError={setError} /> : null}
      {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
      {/* // rule-policy: technical policy-steps 2026-12-29 owner (POLICY-STEPS): a policy's Relies on is its own step once it has a published version; display only. */}
      {view === "relies" ? <ReliesOn itemId={item.id} kind={item.kind} value={content} onChange={(c) => setDraft(c)} items={items} versions={versions} readOnly={!mineOut} /> : null}
      {view === "workspace" ? <FormWorkspaceStep item={item} content={content as TemplateContent} versions={versions} /> : null}
      {view === "publish" ? <div className="space-y-4">
        {/* // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step. */}
        <FormPublishStep content={content as TemplateContent} letterhead={(() => { const d = defaultLetterheadRef(items, versions); const v = d ? versions.find((x) => x.id === d.version) : undefined; return d && v ? `${items.find((i) => i.id === d.item)?.name ?? "Letterhead"} ${numberOf(v)}` : ""; })()} department={departmentName(item.department)} onDepartment={(d) => void run(() => studioRel("set_scope", { item: item.id, department: d }), `Its owning department is now ${d}.`)}
          // rule-policy: technical form-destinations 2026-12-29 owner (FORM-DESTINATIONS): the Publish step shows versions, readiness and the owning department; display only.
          current={current ? numberOf(current) : ""} latest={latest ? numberOf(latest) : ""} number={published ? nextNumber : "1.0.0.0"} nothingNew={nothingNew} editing={mineOut} onStep={(t) => setTab(t as typeof tab)} />
        {/* // rule-policy: technical form-destinations 2026-12-29 owner (FORM-DESTINATIONS): publishing a version and making it available in workspaces are two separate steps; display only. */}
        <section className="mx-auto max-w-xl space-y-2 rounded-md border border-background-200 p-4" data-testid="form-make-available"><h3 className="font-heading text-sm font-semibold text-foreground-900">Make it available</h3>
          {current ? <FillInPublish item={item} versions={versions} /> : <p className="text-sm text-foreground-600">Publish it first (Save and publish below). Then pick here which workspaces get it and from when.</p>}</section>
      </div> : null}
      {view === "body" ? <FormBodyTab item={item} items={items} versions={versions} content={content as TemplateContent} editing={mineOut} onChange={(c) => setDraft(c as unknown as StudioContent)} onOpenTab={(t) => setTab(t as typeof tab)} /> : null}
      {view === "policies" ? <FormPoliciesTab item={item} content={content} items={items} versions={versions} editing={mineOut} onOpen={onOpen} onChange={setDraft} /> : null}
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
      {/* // rule-policy: technical publish-use 2026-12-29 owner (PUBLISH-USE): publishing a version and putting it to use are two steps shown together; the server still checks each; display only. */}
      {view === "connections" && !fillIn ? <ol className="grid gap-2 text-sm sm:grid-cols-2" data-testid="studio-publish-use-steps">
        <li className={`rounded-md border p-3 ${current ? "border-green-300 bg-green-50" : "border-amber-300 bg-amber-50"}`}><p className="font-semibold">1. Approve and publish a version</p>
          {/* // rule-policy: technical publish-use 2026-12-29 owner (PUBLISH-USE): the step's state comes from the item's own versions; display only. */}
          <p className="text-foreground-700">{current ? `Version ${numberOf(current)} is published.` : waiting ? `Version ${numberOf(waiting)} is waiting for approval.` : "Nothing is published yet: finish the draft (Edit), then send it for approval."}{current && latest && latest !== current ? ` A newer ${STATE_LABEL[latest.state].toLowerCase()} ${numberOf(latest)} exists.` : ""}</p></li>
        <li className={`rounded-md border p-3 ${relations?.automations.length ? "border-green-300 bg-green-50" : "border-background-200"}`}><p className="font-semibold">2. {fillIn ? "Publish it to workspaces" : "Activate it in its workflow"}</p>
          {/* // rule-policy: technical publish-use 2026-12-29 owner (PUBLISH-USE): only a published version can be put to use; display only. */}
          <p className="text-foreground-700">{!current ? "Possible once a version is published." : fillIn ? "Choose the workspaces and answer settings below." : relations?.automations.length ? `In use: ${relations.automations.map((a) => a.workflow.replace(/_/g, " ")).join(", ")} (${relations.automations.map((a) => (a.policy === "pinned" ? "a selected version" : "approved updates automatically")).join(", ")}).` : "Not active anywhere yet: the workflow uses its existing configuration. Activate it below."}</p></li>
      </ol> : null}
      {view === "connections" && fillIn ? <FillInPublish item={item} versions={versions} /> : null}
      {view === "responses" && fillIn ? <FillInResponses item={item} /> : null}
      {view === "connections" && !fillIn ? <WorkflowConnections items={items} versions={versions} onOpen={(id, v) => onOpen?.(id, v)} onChanged={onChanged} only={item} /> : null}
      {/* // rule-policy: technical publish-use 2026-12-29 owner (PUBLISH-USE): before connecting, the form is shown as applicants will see it; display only, nothing is saved. */}
      {view === "connections" && !fillIn && isForm ? <section className="space-y-2" data-testid="publish-use-wizard-preview"><h3 className="text-sm font-semibold text-foreground-900">How it will look on the front end</h3>
        <FormPreviewTab item={item} content={content as TemplateContent} items={items} versions={versions} /></section> : null}
      {/* // rule-policy: technical form-letterhead 2026-12-29 owner (FORM-LETTERHEAD): a form prints on the default letterhead; one with its own header or footer is offered the switch; display only, saved as the form's next version. */}
      {view === "preview" && !fillIn ? (() => {
        const c = content as TemplateContent, def = defaultLetterheadRef(items, versions);
        const own = !c.letterhead || Object.keys(c.overrides ?? {}).some((k) => k !== "logo");
        const defName = def ? items.find((i) => i.id === def.item)?.name : "";
        // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step.
        if (!def) return <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">There is no default letterhead yet: set one under Brand & Defaults › Letterheads.</p>;
        // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step.
        if (!own && c.letterhead?.item === def.item) return <p className="text-sm text-foreground-600" data-testid="form-letterhead">Prints on <strong>{defName}</strong>, the default letterhead.</p>;
        return <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="form-letterhead">
          {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
          <span className="flex-1">This form prints its own header and footer, not the default letterhead <strong>{defName}</strong>.</span>
          {/* // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step. */}
          <Button size="sm" disabled={!mineOut} title={mineOut ? undefined : "Press Edit first"} onClick={() => setDraft({ ...c, letterhead: def, overrides: {} } as TemplateContent as StudioContent)} data-testid="form-letterhead-use">Use the default letterhead</Button></div>;
      })() : null}
      {view === "preview" ? <FormPreviewTab item={item} content={content as TemplateContent} items={items} versions={versions} /> : null}

      {view === "versions" ? <div className="space-y-3">
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        <VersionLegend policy={item.kind === "policy"} testId="studio-versions-legend" />
        {/* // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" icon="ri-guide-line" disabled={busy || mine.length < 2} title={mine.length < 2 ? "There is no earlier version to restore" : "Step by step: pick a version, compare it, see what uses it, restore it as a new version"} onClick={() => setFlow("restore")} data-testid="studio-restore-guide">Restore a version (guided)</Button></div>
        <HowTo testId="studio-versions-help" items={[{ name: "Tick two boxes", does: "Shows the two versions side by side: removed lines in red, added lines in green." },
          { name: "Restore", does: "Opens that old version for editing; Save and publish makes it a new version. Old versions never change." },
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
            <td className="px-2 py-2 font-mono font-semibold"><button type="button" className="text-primary-700 hover:underline" title="Opens this exact version" onClick={() => onVersion?.(v.id)} data-testid="studio-open-version">{numberOf(v)}</button>{v.id === current?.id ? <span className="ml-1 rounded bg-green-600 px-1 text-[10px] font-sans text-white">IN USE</span> : null}</td>
            <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATE_STYLE[v.state]}`}>{STATE_LABEL[v.state]}</span>{v.state === "published" && v.effective_from && Date.parse(v.effective_from) > Date.now() ? <span className="ml-1 text-xs text-foreground-500">from {when(v.effective_from)}</span> : null}</td>
            <td className="px-2 py-2 text-foreground-700">{v.change_note.startsWith("Because ") ? <span className="mr-1 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-900" data-testid="studio-version-cause"><i className="ri-links-line mr-0.5" aria-hidden="true" />A part changed</span> : null}{v.change_note}{v.review_note ? <span className="block text-xs text-foreground-500">Review: {v.review_note}</span> : null}</td>
            <td className="px-2 py-2 text-foreground-600">{who(v.state === "published" ? v.reviewed_by : v.created_by)}</td>
            <td className="px-2 py-2 text-foreground-600">{when(v.created_at)}</td>
            <td className="px-2 py-2"><span className="flex justify-end gap-2 text-xs">
              {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
              {oneInUse ? null : <><button type="button" className="text-primary-700 underline disabled:text-foreground-400 disabled:no-underline" disabled={busy || Boolean(holder) || Boolean(waiting) || item.status === "retired"} title={holder ? "Someone is editing it: finish or cancel that first" : waiting ? "A version is waiting for approval" : undefined} onClick={() => void checkout(v.id).then((ok) => { if (ok) setTab("content"); })} data-testid="studio-restore">Restore</button>
              <button type="button" className="text-primary-700 underline" disabled={busy} onClick={() => setCopyName({ version: v.id, name: `${item.name} (copy)` })} data-testid="studio-copy">Copy</button></>}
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

      {view === "compliance" ? <StudioComplianceTab item={item} people={people} onChanged={onChanged} onOpen={onOpen} /> : null}
      {/* // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
      {view === "used" && relations?.impact.items.length ? <Button size="sm" variant="outline" icon="ri-guide-line" disabled={busy} title="Step by step: the change, what it affects, approve" onClick={() => setFlow("update")} data-testid="studio-update-guide">Guide me through the update</Button> : null}
      {flow === "update" && relations ? <UpdateWizard item={item} relations={relations} onClose={() => setFlow(null)} onDone={async (said) => { setFlow(null); await onChanged(); await loadSide(); setNotice(said); }} /> : null}
      {flow === "restore" ? <RestoreWizard item={item} versions={versions} relations={relations} onClose={() => setFlow(null)} onDone={async (said) => { setFlow(null); await onChanged(); await loadSide(); setNotice(said); }} /> : null}
      {view === "used" ? <StudioRelations item={item} items={items} versions={versions} relations={relations} onOpen={onOpen} onChanged={async () => { await onChanged(); await loadSide(); }} /> : null}
      {view === "used" && used?.length ? <h3 className="text-sm font-semibold text-foreground-900">Every place it is used (all levels)</h3> : null}
      {view === "used" ? (!used ? <p className="text-sm text-foreground-500">Loading…</p> : used.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-where-used">
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Used by</th><th className="px-2 py-2">Its version</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Uses this version</th><th className="px-2 py-2">How</th></tr></thead>
        <tbody className="divide-y divide-background-200">{used.map((u) => <tr key={`${u.version}-${u.uses}`}><td className="px-2 py-2 font-medium">{onOpen ? <button type="button" className="text-primary-700 hover:underline" onClick={() => onOpen(u.item, u.version)}>{u.name}</button> : u.name} <span className="text-xs text-foreground-500">{KIND_LABEL[u.kind].one}</span></td><td className="px-2 py-2 font-mono">{u.number}</td>
          <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATE_STYLE[u.state]}`}>{STATE_LABEL[u.state]}</span></td><td className="px-2 py-2 font-mono">{u.uses}</td><td className="px-2 py-2 text-foreground-600">{u.depth === 1 ? "Directly" : `Through ${u.depth - 1} other component${u.depth > 2 ? "s" : ""}`}</td></tr>)}</tbody></table></div>
        : <p className="text-sm text-foreground-500" data-testid="studio-not-used">Nothing uses this {KIND_LABEL[item.kind].one.toLowerCase()} yet.</p>) : null}

      {view === "history" ? (!events ? <p className="text-sm text-foreground-500">Loading…</p> : <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-history">
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {events.map((e) => { const v = mine.find((x) => x.id === e.version_id); return <li key={e.id} className="flex flex-wrap gap-x-3 px-3 py-2"><span className="w-40 text-foreground-500">{when(e.at)}</span><span className="font-medium">{ACTION_LABEL[e.action] ?? e.action}{v ? ` ${numberOf(v)}` : ""}</span><span className="text-foreground-600">{who(e.actor)}</span>{e.note ? <span className="w-full text-foreground-700">{e.note}</span> : null}</li>; })}
      </ul>) : null}
    </div>
  </Modal>;
}
