// STUDIO-ONE-ENGINE (owner 2026-12-28): the compact tables of the Policies, Forms, Documents, Emails and Certificates tabs: the version in
// use, its letterhead, what it uses, what uses it, where it stands and what can be done. Uses and Used by open the linked items.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): Document Studio tables, exact versions and letterheads (fixed rules STUDIO-ONE-ENGINE); display and steps the server enforces, no configurable value.
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { loadPolicyStudio, type PolicyStudioState } from "@/lib/policyStudio";
import { WORKFLOWS, isQuestionForm, type Connection } from "@/lib/studioTemplates";
import { audienceOfDepartment } from "@/lib/formsNeeded";
import { DEPARTMENTS, departmentOf } from "@/lib/departments";
import { numberOf, versionInUse, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { lacksLetterhead, letterheadLink, linksOf, madeOf, STATUS_TONE, statusOf, usersOf, type LinkRow } from "@/lib/studioRecords";
import LinksDrawer from "./LinksDrawer";

// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
const NAME: Partial<Record<StudioKind, string>> = { policy: "Policy", form_template: "Form", document_template: "Document", email_template: "Email" };
const LINK = "text-primary-700 hover:underline disabled:text-foreground-400 disabled:no-underline";
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
/* STUDIO-ORGANISED (owner 2026-12-29): who a form is for and where it stands, worked out from what Studio already holds: the item's department
   (Relationships), the workflow it is connected to, and the workspaces a fill-in form is published to. Nothing is kept twice. */
// rule-policy: technical studio-organised 2026-12-29 owner (STUDIO-ORGANISED): the Forms and Policies tables by audience and department, from what Studio already holds (fixed rule STUDIO-ORGANISED); display only, no configurable value.
export { DEPARTMENTS } from "@/lib/departments";
const AUDIENCE = [["student", "Students"], ["staff", "Staff"], ["agent", "Education agents"], ["management", "Management"], ["public", "Public website"]] as const;
interface LiveForm { audiences: string[]; open: boolean; repeatable: boolean; anonymous: boolean; version: string; sends: string | null; answers: number }
/** Who completes a form of a workflow (the workflows are fixed, so this is too). */
const WORKFLOW_AUDIENCE = (workflow: string): string[] => (workflow.startsWith("agent_") || workflow === "agency_agreement" ? ["agent"] : workflow === "staff_registration_form" || workflow === "offer_letter" ? ["staff"] : ["student"]);
const BUTTON = "rounded-md border bg-white px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40";

export default function RecordsTable({ rows, items, versions, connections, review, me, who, onOpen, onEdit, onDelete, busy, onAudience }: {
  rows: StudioItem[]; items: StudioItem[]; versions: StudioVersion[]; connections: Connection[]; /** items a person must read again */ review: Set<string>; me: string | null; who: (id: string | null) => string;
  onOpen: (id: string, version?: string) => void; onEdit: (id: string) => void; onDelete: (i: StudioItem) => void; busy: string; /** FORMS-AUDIENCE: the audience picked, for the catalogue below */ onAudience?: (a: string) => void;
}) {
  const [links, setLinks] = useState<{ title: string; rows: LinkRow[]; empty: string } | null>(null);
  const [audience, setAudience] = useState("");
  const [department, setDepartment] = useState("");
  const [grouped, setGrouped] = useState(false);
  const [fills, setFills] = useState<Record<string, LiveForm>>({});
  const isForms = rows[0]?.kind === "form_template";
  // a failed read leaves the columns empty; the table still works
  const [register, setRegister] = useState<PolicyStudioState | null>(null);
  // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  const isPolicies = rows[0]?.kind === "policy";
  // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  const loadLive = useCallback(() => { if (isPolicies) void loadPolicyStudio().then(setRegister, () => setRegister(null)); if (isForms) void supabase.rpc("studio_forms_live").then(({ data, error }) => { if (!error && data) setFills(data as Record<string, LiveForm>); }); }, [isForms, isPolicies]);
  useEffect(() => { loadLive(); }, [loadLive]);
  useDataChanged(loadLive);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const kind = rows[0]?.kind; const policy = kind === "policy"; const form = kind === "form_template"; const email = kind === "email_template";
  const info = useMemo(() => new Map(rows.map((i) => { const cur = versionInUse(versions, i.id); return [i.id, { cur, made: cur ? madeOf(cur.content, items, versions, i.id) : [], users: usersOf(i.id, items, versions) }]; })), [rows, items, versions]);
  const show = (title: string, list: LinkRow[], empty: string) => <button type="button" className={LINK} disabled={!list.length} title={list.length ? list.filter((l) => l.depth === 1).map((l) => `${l.name} ${l.number}`).join(", ") : empty}
    onClick={(e) => { e.stopPropagation(); setLinks({ title, rows: list, empty }); }}>{list.filter((l) => l.depth === 1).length || "None"}</button>;
  // rule-policy: technical studio-organised 2026-12-29 owner (STUDIO-ORGANISED): the Forms and Policies tables by audience and department, from what Studio already holds (fixed rule STUDIO-ORGANISED); display only, no configurable value.
  /* Who it is for: a fill-in form by the workspaces it is published to, a connected form by its workflow, anything else is internal (Management). */
  const audiencesOf = (i: StudioItem): string[] => {
    // a policy is for its department's people
    // rule-policy: technical departments-one 2026-12-29 owner (DEPARTMENTS-ONE): Forms and Policies filter the same way, by who it is for and department; display only.
    if (i.kind === "policy") return [audienceOfDepartment(deptOf(i)) || "management"];
    const kindOf = ((versionInUse(versions, i.id) ?? versions.find((v) => v.item_id === i.id))?.content as { form_kind?: string } | undefined)?.form_kind;
    const own = fills[i.id]?.audiences ?? [];
    const flows = [...connections.filter((c) => c.active && c.item_id === i.id).map((c) => c.workflow), ...(kindOf && kindOf !== "custom_form" ? [kindOf] : [])];
    const found = [...new Set([...own, ...flows.flatMap(WORKFLOW_AUDIENCE)])];
    // a form not published anywhere yet goes with its department (Human Resources: staff)
    return found.length ? found : [audienceOfDepartment(deptOf(i)) || "management"];
  };
  const deptOf = (i: StudioItem) => departmentOf(i).name;
  const departments = [...new Set([...DEPARTMENTS, ...items.map(deptOf).filter(Boolean)])];
  const shown = rows.filter((i) => (!audience || audiencesOf(i).includes(audience)) && (!department || (department === "none" ? !deptOf(i) : deptOf(i) === department)));
  const ordered = grouped ? [...shown].sort((a, b) => (deptOf(a) || "\uffff").localeCompare(deptOf(b) || "\uffff") || a.name.localeCompare(b.name)) : shown;
  // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  // FORMS-TIDY (owner 2026-12-29 "it is lot of clutter"): a form row is Form, Version, Where it is used, Status and the buttons
  const columns = form ? 5 : 7 + (email ? 0 : 1) + (policy ? 2 : 0) + 1;
  return <><div className="mb-2 flex flex-wrap items-center gap-2 text-sm" data-testid="studio-organise">
    {/* // rule-policy: technical departments-one 2026-12-29 owner (DEPARTMENTS-ONE): Forms and Policies filter the same way, by who it is for and department; display only. */}
    {form || policy ? <div className="flex flex-wrap gap-1" role="group" aria-label="Who it is for">{[["", "Everyone"], ...AUDIENCE].map(([id, label]) => <button key={id || "all"} type="button" aria-pressed={audience === id} onClick={() => { setAudience(id); onAudience?.(id); }} data-testid={`studio-audience-${id || "all"}`}
      className={`rounded-full border px-3 py-1 text-xs font-medium ${audience === id ? "border-primary-600 bg-primary-50 text-primary-900" : "border-background-300 bg-white text-foreground-700 hover:bg-background-50"}`}>{label}</button>)}</div> : null}
    <select className="rounded-md border border-background-300 bg-white px-2 py-1 text-xs" value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Department" data-testid="studio-department-filter">
      <option value="">All departments</option>{departments.map((d) => <option key={d} value={d}>{d}</option>)}<option value="none">No department yet</option></select>
    {form ? null : <label className="flex items-center gap-1.5 text-xs text-foreground-700"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} data-testid="studio-group-department" />Group by department</label>}
    <span className="text-xs text-foreground-500">{shown.length} of {rows.length}{audience === "public" ? ". Nothing from Document Studio is published on the public website yet." : ""}</span>
  </div>
  <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-list">
      {/* // rule-policy: technical forms-tidy 2026-12-29 owner (FORMS-TIDY): the Forms table columns; display only, no configurable value. */}
    <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500">{form ? <tr><th className="px-3 py-2">Form</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Where it is used</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr> : <tr><th className="px-3 py-2">{(kind && NAME[kind]) ?? "Name"}</th><th className="px-3 py-2">Department</th>{form ? <th className="px-3 py-2">Completed by</th> : null}<th className="px-3 py-2">Current version</th>{email ? null : <th className="px-3 py-2">Letterhead</th>}
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      {policy ? <><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Next review</th></> : null}<th className="px-3 py-2">{policy ? "Uses" : form ? "Policies used" : "Dependencies"}</th>{form ? <><th className="px-3 py-2">Workflow or workspace</th><th className="px-3 py-2">PDF</th></> : null}<th className="px-3 py-2">{policy || form ? "Used by" : "Workflow"}</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Actions</th></tr>}</thead>
    <tbody className="divide-y divide-background-200">{ordered.map((i, index) => {
      const fill = fills[i.id]; const fillIn = ((versionInUse(versions, i.id) ?? versions.find((v) => v.item_id === i.id))?.content as { form_kind?: string } | undefined)?.form_kind === "custom_form";
      const header = grouped && (index === 0 || deptOf(ordered[index - 1]) !== deptOf(i));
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
      // rule-policy: technical studio-organised 2026-12-29 owner (STUDIO-ORGANISED): the Forms and Policies tables by audience and department, from what Studio already holds (fixed rule STUDIO-ORGANISED); display only, no configurable value.
      /* What is still missing before it does its job: shown in the row, so nothing has to be opened to find out. */
      const reg = register?.by_item[i.id] ?? null;
      // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
      const missing = i.status === "retired" ? [] : [!cur ? "not published" : "", !deptOf(i) ? "no department" : "", policy && register && !reg ? "not in the Compliance register (no owner or review date)" : "", policy && reg && !reg.owner ? "no owner" : "", form && fillIn && cur && !fill?.open ? "not in a workspace" : "", form && !fillIn && cur && !live.length ? "not connected to its workflow" : "",
        !email && cur && lacksLetterhead(i.kind, cur.content) && !fillIn ? "no letterhead" : ""].filter(Boolean);
      return <Fragment key={i.id}>{header ? <tr className="bg-background-100" data-testid="studio-group"><td colSpan={columns} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-foreground-700">{i.department || "No department yet"}</td></tr> : null}
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      {form ? <tr className={`cursor-pointer hover:bg-background-50 ${i.status === "retired" ? "text-foreground-400" : ""}`} onClick={() => onOpen(i.id)} data-testid="studio-row">
        <td className="px-3 py-1.5"><button type="button" className="text-left font-medium text-foreground-900 hover:underline" title={i.description || undefined} onClick={(e) => { e.stopPropagation(); onOpen(i.id); }}>{i.name}</button>
          <span className="block text-xs text-foreground-500" data-testid="studio-row-department">{deptOf(i) || "No department"} · {audiencesOf(i).map((a) => AUDIENCE.find(([id]) => id === a)?.[1] ?? a).join(", ")}</span></td>
        <td className="px-3 py-1.5 font-mono font-semibold">{cur ? <button type="button" className={LINK} title="Opens this exact version" onClick={(e) => { e.stopPropagation(); onOpen(i.id, cur.id); }}>{numberOf(cur)}</button> : "—"}{pending ? <span className="ml-1.5 font-sans text-xs font-normal text-amber-800" data-testid="studio-row-latest">{pending.state === "draft" ? "draft" : pending.state === "in_review" ? "waiting" : "rejected"} {numberOf(pending)}</span> : null}</td>
        <td className="px-3 py-1.5" data-testid="studio-row-connected">{fillIn ? (fill ? <span>{fill.open ? "Workspace: " : "Closed: "}{AUDIENCE.filter(([id]) => fill.audiences.includes(id)).map(([, label]) => label).join(", ")}
            <span className="block text-xs text-foreground-500">{fill.answers} answer{fill.answers === 1 ? "" : "s"}{fill.sends ? ` · sends a ${fill.sends.toLowerCase()}` : ""}{fill.repeatable ? " · can be sent again" : ""}</span></span> : <span className="text-foreground-400">Not published to a workspace</span>) : live.length ? live.map((c) => <span key={c.id} className="block">{WORKFLOWS.find((w) => w.id === c.workflow)?.label ?? c.workflow} <span className={`text-xs ${c.last_error ? "text-red-700" : "text-foreground-500"}`}>{c.last_error ? "not updated: open Connections" : c.applied_version ? `uses ${versions.find((v) => v.id === c.applied_version) ? numberOf(versions.find((v) => v.id === c.applied_version)!) : "?"}` : "not in use yet"}</span></span>) : <span className="text-foreground-400">Not connected</span>}</td>
      {/* // rule-policy: technical forms-tidy 2026-12-29 owner (FORMS-TIDY): the Forms table columns; display only, no configurable value. */}
        <td className="px-3 py-1.5"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[status]}`} title={i.checked_out_by ? `By ${who(i.checked_out_by)}` : undefined} data-testid="studio-row-status">{status}</span>{missing.length ? <span className="mt-0.5 block text-xs text-red-700" data-testid="studio-row-missing">Missing: {missing.join(", ")}</span> : null}</td>
        <td className="whitespace-nowrap px-3 py-1.5"><button type="button" className={`${BUTTON} border-background-300 text-foreground-800 hover:border-primary-500 hover:bg-primary-50`} disabled={Boolean(why)} title={why || "Opens it for editing"} onClick={(e) => { e.stopPropagation(); onEdit(i.id); }} data-testid="studio-row-edit">{i.checked_out_by ? "Continue" : "Edit"}</button>
          {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
          <button type="button" className={`${BUTTON} ml-1.5 border-red-300 text-red-700 hover:bg-red-50`} disabled={Boolean(keep) || Boolean(busy)} title={keep || "Nothing uses it: deletes it (its history is kept for the audit)"} onClick={(e) => { e.stopPropagation(); onDelete(i); }} data-testid={i.status === "retired" ? "studio-row-delete" : "studio-row-delete-active"}>{busy === i.id ? "Deleting…" : "Delete"}</button></td>

      {/* // rule-policy: technical forms-tidy 2026-12-29 owner (FORMS-TIDY): the Forms table columns; display only, no configurable value. */}
      </tr> : <tr className={`cursor-pointer hover:bg-background-50 ${i.status === "retired" ? "text-foreground-400" : ""}`} onClick={() => onOpen(i.id)} data-testid="studio-row">
        <td className="px-3 py-1.5"><button type="button" className="text-left font-medium text-foreground-900 hover:underline" title={i.description || undefined} onClick={(e) => { e.stopPropagation(); onOpen(i.id); }}>{i.name}</button></td>
        {/* // rule-policy: technical departments-one 2026-12-29 owner (DEPARTMENTS-ONE): one department list across Document Studio; display only. */}
        <td className="px-3 py-1.5" data-testid="studio-row-department">{deptOf(i) ? <>{deptOf(i)}{departmentOf(i).inherited ? <span className="block text-xs text-foreground-500" title="Not set on the item: taken from where the policy catalogue lists it">from the catalogue</span> : null}</> : <span className="text-foreground-400">Not set</span>}</td>
        {form ? <td className="px-3 py-1.5" data-testid="studio-row-audience">{audiencesOf(i).map((a) => AUDIENCE.find(([id]) => id === a)?.[1] ?? a).join(", ")}</td> : null}
        <td className="px-3 py-1.5 font-mono font-semibold">{cur ? <button type="button" className={LINK} title="Opens this exact version" onClick={(e) => { e.stopPropagation(); onOpen(i.id, cur.id); }}>{numberOf(cur)}</button> : "—"}{pending ? <span className="ml-1.5 font-sans text-xs font-normal text-amber-800" data-testid="studio-row-latest">{pending.state === "draft" ? "draft" : pending.state === "in_review" ? "waiting" : "rejected"} {numberOf(pending)}</span> : null}</td>
        {email ? null : <td className="px-3 py-1.5" data-testid="studio-row-letterhead">{lh && lhv ? <button type="button" className={LINK} onClick={(e) => { e.stopPropagation(); onOpen(lh.item, lh.version); }}>{items.find((x) => x.id === lh.item)?.name ?? "Letterhead"} <span className="font-mono text-xs">{numberOf(lhv)}</span></button>
          : fillIn ? <span className="text-foreground-600">The one in use</span> : cur && lacksLetterhead(i.kind, cur.content) ? <span className="text-red-700">Not connected</span> : cur && linksOf(cur.content).some((l) => l.role === "header") ? "Its own header" : "—"}</td>}
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {/* // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); display only, the server decides. */}
        {policy ? <><td className="px-3 py-1.5" data-testid="studio-row-owner">{reg ? reg.owner ?? <span className="text-foreground-400">No owner</span> : <span className="text-foreground-400">—</span>}</td>
          <td className="whitespace-nowrap px-3 py-1.5" data-testid="studio-row-review">{reg?.next_review ? new Date(`${reg.next_review}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : <span className="text-foreground-400">—</span>}{reg?.on_website ? <span className="block text-xs text-foreground-500">on the website</span> : null}</td></> : null}
        <td className="px-3 py-1.5">{show(`${i.name}: ${form ? "policies used" : "uses"}`, uses, form ? "It uses no policy" : "It uses no other component")}</td>
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value. */}
        {form ? <><td className="px-3 py-1.5" data-testid="studio-row-connected">{fillIn ? (fill ? <span>{fill.open ? "Workspace: " : "Closed: "}{AUDIENCE.filter(([id]) => fill.audiences.includes(id)).map(([, label]) => label).join(", ")}
            <span className="block text-xs text-foreground-500">{fill.answers} answer{fill.answers === 1 ? "" : "s"}{fill.sends ? ` · sends a ${fill.sends.toLowerCase()}` : ""}{fill.repeatable ? " · can be sent again" : ""}</span></span> : <span className="text-foreground-400">Not published to a workspace</span>) : live.length ? live.map((c) => <span key={c.id} className="block">{WORKFLOWS.find((w) => w.id === c.workflow)?.label ?? c.workflow} <span className={`text-xs ${c.last_error ? "text-red-700" : "text-foreground-500"}`}>{c.last_error ? "not updated: open Connections" : c.applied_version ? `uses ${versions.find((v) => v.id === c.applied_version) ? numberOf(versions.find((v) => v.id === c.applied_version)!) : "?"}` : "not in use yet"}</span></span>) : <span className="text-foreground-400">Not connected</span>}</td>
          <td className="px-3 py-1.5" data-testid="studio-row-pdf">{(() => { const c = (cur ?? pending)?.content as { blocks?: unknown[]; form_kind?: string } | undefined;
            /* rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what a form prints: its own wording, uploaded pages, or the answers (fixed rules STUDIO-FORMS-REST); display only. */
            return c?.form_kind === "staff_registration_form" || c?.form_kind === "custom_form" ? "From the answers" : isQuestionForm(c?.form_kind) ? "Uploaded pages" : c?.blocks?.length ? "Yes" : "No"; })()}</td></> : null}
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
        <td className="px-3 py-1.5" data-testid="studio-row-used">{policy || form ? show(`${i.name}: used by`, users, "Nothing uses it") : null}{works.length && !form ? <span className={policy || form ? "ml-1.5 text-xs text-foreground-600" : ""}>{works.join(", ")}</span> : policy || form ? null : <span className="text-foreground-400">None</span>}</td>
        {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
        <td className="px-3 py-1.5"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[status]}`} title={i.checked_out_by ? `By ${who(i.checked_out_by)}` : undefined} data-testid="studio-row-status">{status}</span>{missing.length ? <span className="mt-0.5 block text-xs text-red-700" data-testid="studio-row-missing">Missing: {missing.join(", ")}</span> : null}</td>
        <td className="whitespace-nowrap px-3 py-1.5"><button type="button" className={`${BUTTON} border-background-300 text-foreground-800 hover:border-primary-500 hover:bg-primary-50`} disabled={Boolean(why)} title={why || "Opens it for editing"} onClick={(e) => { e.stopPropagation(); onEdit(i.id); }} data-testid="studio-row-edit">{i.checked_out_by ? "Continue" : "Edit"}</button>
          {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
          <button type="button" className={`${BUTTON} ml-1.5 border-red-300 text-red-700 hover:bg-red-50`} disabled={Boolean(keep) || Boolean(busy)} title={keep || "Nothing uses it: deletes it (its history is kept for the audit)"} onClick={(e) => { e.stopPropagation(); onDelete(i); }} data-testid={i.status === "retired" ? "studio-row-delete" : "studio-row-delete-active"}>{busy === i.id ? "Deleting…" : "Delete"}</button></td>
      </tr>}</Fragment>; })}</tbody></table></div>
    {links ? <LinksDrawer title={links.title} rows={links.rows} empty={links.empty} onClose={() => setLinks(null)} onOpen={(id, v) => { setLinks(null); onOpen(id, v); }} /> : null}</>;
}
