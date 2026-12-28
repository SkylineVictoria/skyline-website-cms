// STUDIO-ONE-ENGINE (owner 2026-12-28): the compact tables of the Policies, Forms, Documents, Emails and Certificates tabs: the version in
// use, its letterhead, what it uses, what uses it, where it stands and what can be done. Uses and Used by open the linked items.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): Document Studio tables, exact versions and letterheads (fixed rules STUDIO-ONE-ENGINE); display and steps the server enforces, no configurable value.
import { useMemo, useState } from "react";
import { WORKFLOWS, isQuestionForm, type Connection } from "@/lib/studioTemplates";
import { numberOf, versionInUse, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { lacksLetterhead, letterheadLink, linksOf, madeOf, STATUS_TONE, statusOf, usersOf, type LinkRow } from "@/lib/studioRecords";
import LinksDrawer from "./LinksDrawer";

// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
const NAME: Partial<Record<StudioKind, string>> = { policy: "Policy", form_template: "Form", document_template: "Document", email_template: "Email" };
const LINK = "text-primary-700 hover:underline disabled:text-foreground-400 disabled:no-underline";
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
const BUTTON = "rounded-md border bg-white px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40";

export default function RecordsTable({ rows, items, versions, connections, review, me, who, onOpen, onEdit, onDelete, busy }: {
  rows: StudioItem[]; items: StudioItem[]; versions: StudioVersion[]; connections: Connection[]; /** items a person must read again */ review: Set<string>; me: string | null; who: (id: string | null) => string;
  onOpen: (id: string, version?: string) => void; onEdit: (id: string) => void; onDelete: (i: StudioItem) => void; busy: string;
}) {
  const [links, setLinks] = useState<{ title: string; rows: LinkRow[]; empty: string } | null>(null);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const kind = rows[0]?.kind; const policy = kind === "policy"; const form = kind === "form_template"; const email = kind === "email_template";
  const info = useMemo(() => new Map(rows.map((i) => { const cur = versionInUse(versions, i.id); return [i.id, { cur, made: cur ? madeOf(cur.content, items, versions, i.id) : [], users: usersOf(i.id, items, versions) }]; })), [rows, items, versions]);
  const show = (title: string, list: LinkRow[], empty: string) => <button type="button" className={LINK} disabled={!list.length} title={list.length ? list.filter((l) => l.depth === 1).map((l) => `${l.name} ${l.number}`).join(", ") : empty}
    onClick={(e) => { e.stopPropagation(); setLinks({ title, rows: list, empty }); }}>{list.filter((l) => l.depth === 1).length || "None"}</button>;
  return <><div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-list">
    <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">{(kind && NAME[kind]) ?? "Name"}</th><th className="px-3 py-2">Current version</th>{email ? null : <th className="px-3 py-2">Letterhead</th>}
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      <th className="px-3 py-2">{policy ? "Uses" : form ? "Policies used" : "Dependencies"}</th>{form ? <><th className="px-3 py-2">Connected to</th><th className="px-3 py-2">PDF</th></> : null}<th className="px-3 py-2">{policy || form ? "Used by" : "Workflow"}</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Actions</th></tr></thead>
    <tbody className="divide-y divide-background-200">{rows.map((i) => {
      const { cur, made, users } = info.get(i.id)!; const status = statusOf(i, versions, review.has(i.id));
      const lh = letterheadLink(i.kind, cur?.content); const lhv = versions.find((v) => v.id === lh?.version);
      const live = connections.filter((c) => c.active && c.item_id === i.id); const works = live.map((c) => WORKFLOWS.find((w) => w.id === c.workflow)?.label ?? c.workflow);
      // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      const uses = form ? made.filter((l) => l.kind === "policy") : made.filter((l) => !(l.depth === 1 && l.role === "letterhead"));
      const newest = versions.filter((v) => v.item_id === i.id && v.state !== "published").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const pending = newest && (!cur || newest.created_at > cur.created_at) ? newest : undefined;
      // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      const why = i.status === "retired" ? "Retired: bring it back under Versions first" : i.checked_out_by && i.checked_out_by !== me ? `Being edited by ${who(i.checked_out_by)}` : status === "Waiting for approval" ? "Waiting for approval: open it to approve or reject" : "";
      // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      const keep = users.length ? `Used by ${users.map((u) => u.name).join(", ")}: take it out there first` : works.length ? `Connected to ${works.join(", ")}: end the connection first` : i.checked_out_by ? "Finish or cancel the editing first" : status === "Waiting for approval" ? "Approve or reject the waiting version first" : "";
      // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      return <tr key={i.id} className={`cursor-pointer hover:bg-background-50 ${i.status === "retired" ? "text-foreground-400" : ""}`} onClick={() => onOpen(i.id)} data-testid="studio-row">
        <td className="px-3 py-1.5"><button type="button" className="text-left font-medium text-foreground-900 hover:underline" title={i.description || undefined} onClick={(e) => { e.stopPropagation(); onOpen(i.id); }}>{i.name}</button></td>
        <td className="px-3 py-1.5 font-mono font-semibold">{cur ? <button type="button" className={LINK} title="Opens this exact version" onClick={(e) => { e.stopPropagation(); onOpen(i.id, cur.id); }}>{numberOf(cur)}</button> : "—"}{pending ? <span className="ml-1.5 font-sans text-xs font-normal text-amber-800" data-testid="studio-row-latest">{pending.state === "draft" ? "draft" : pending.state === "in_review" ? "waiting" : "rejected"} {numberOf(pending)}</span> : null}</td>
        {email ? null : <td className="px-3 py-1.5" data-testid="studio-row-letterhead">{lh && lhv ? <button type="button" className={LINK} onClick={(e) => { e.stopPropagation(); onOpen(lh.item, lh.version); }}>{items.find((x) => x.id === lh.item)?.name ?? "Letterhead"} <span className="font-mono text-xs">{numberOf(lhv)}</span></button>
          : cur && lacksLetterhead(i.kind, cur.content) ? <span className="text-red-700">Not connected</span> : cur && linksOf(cur.content).some((l) => l.role === "header") ? "Its own header" : "—"}</td>}
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        <td className="px-3 py-1.5">{show(`${i.name}: ${form ? "policies used" : "uses"}`, uses, form ? "It uses no policy" : "It uses no other component")}</td>
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value. */}
        {form ? <><td className="px-3 py-1.5" data-testid="studio-row-connected">{live.length ? live.map((c) => <span key={c.id} className="block">{WORKFLOWS.find((w) => w.id === c.workflow)?.label ?? c.workflow} <span className={`text-xs ${c.last_error ? "text-red-700" : "text-foreground-500"}`}>{c.last_error ? "not updated: open Connections" : c.applied_version ? `uses ${versions.find((v) => v.id === c.applied_version) ? numberOf(versions.find((v) => v.id === c.applied_version)!) : "?"}` : "not in use yet"}</span></span>) : <span className="text-foreground-400">Not connected</span>}</td>
          <td className="px-3 py-1.5" data-testid="studio-row-pdf">{(() => { const c = (cur ?? pending)?.content as { blocks?: unknown[]; form_kind?: string } | undefined;
            /* rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what a form prints: its own wording, uploaded pages, or the answers (fixed rules STUDIO-FORMS-REST); display only. */
            return c?.form_kind === "staff_registration_form" || c?.form_kind === "custom_form" ? "From the answers" : isQuestionForm(c?.form_kind) ? "Uploaded pages" : c?.blocks?.length ? "Yes" : "No"; })()}</td></> : null}
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
        <td className="px-3 py-1.5" data-testid="studio-row-used">{policy || form ? show(`${i.name}: used by`, users, "Nothing uses it") : null}{works.length && !form ? <span className={policy || form ? "ml-1.5 text-xs text-foreground-600" : ""}>{works.join(", ")}</span> : policy || form ? null : <span className="text-foreground-400">None</span>}</td>
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        <td className="px-3 py-1.5"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[status]}`} title={i.checked_out_by ? `By ${who(i.checked_out_by)}` : undefined} data-testid="studio-row-status">{status}</span></td>
        <td className="whitespace-nowrap px-3 py-1.5"><button type="button" className={`${BUTTON} border-background-300 text-foreground-800 hover:border-primary-500 hover:bg-primary-50`} disabled={Boolean(why)} title={why || "Opens it for editing"} onClick={(e) => { e.stopPropagation(); onEdit(i.id); }} data-testid="studio-row-edit">{i.checked_out_by ? "Continue" : "Edit"}</button>
          {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
          <button type="button" className={`${BUTTON} ml-1.5 border-red-300 text-red-700 hover:bg-red-50`} disabled={Boolean(keep) || Boolean(busy)} title={keep || "Nothing uses it: deletes it (its history is kept for the audit)"} onClick={(e) => { e.stopPropagation(); onDelete(i); }} data-testid={i.status === "retired" ? "studio-row-delete" : "studio-row-delete-active"}>{busy === i.id ? "Deleting…" : "Delete"}</button></td>
      </tr>; })}</tbody></table></div>
    {links ? <LinksDrawer title={links.title} rows={links.rows} empty={links.empty} onClose={() => setLinks(null)} onOpen={(id, v) => { setLinks(null); onOpen(id, v); }} /> : null}</>;
}
