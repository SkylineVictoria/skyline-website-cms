// DOCUMENT-STUDIO stage 1 (owner 2026-12-25: "Universal Document Studio"): Menu › Document Studio. Component library (brand assets,
// headers, footers, letterheads, bodies, clauses, policies), pending approvals, version history and audit history, on the versioning
// engine of migration 20261226220000. Stages 2 and 3 (migration 20261226250000): document, form and email templates with their own
// variables, workflow connections (the Application for Enrolment first) and issued documents.
// rules-register: DOCUMENT-STUDIO (fixedRules.ts)
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the sections of Document Studio; display only.
import HowTo from "@/components/ui/HowTo";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Card, Modal, PageHeader } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import StudioItemDrawer from "./StudioItemDrawer";
import StudioContentEditor from "./StudioContent";
import { IssuedDocuments, WorkflowConnections } from "./StudioWorkflows";
import {
  KIND_LABEL, STATE_LABEL, blankContent, byNumber, currentOf, loadEvents, loadStudio, numberOf, studio,
  type StudioContent, type StudioEvent, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

interface Section { id: string; label: string; icon: string; kinds?: StudioKind[]; later?: string }
const GROUPS: Array<{ label: string; sections: Section[] }> = [
  { label: "Overview", sections: [{ id: "overview", label: "Dashboard", icon: "ri-dashboard-line" }] },
  { label: "Component library", sections: [
    { id: "brand", label: "Brand assets and logos", icon: "ri-palette-line", kinds: ["logo", "image", "signature", "brand_colour", "font"] },
    { id: "headers", label: "Headers", icon: "ri-layout-top-line", kinds: ["header"] },
    { id: "footers", label: "Footers", icon: "ri-layout-bottom-line", kinds: ["footer"] },
    { id: "letterheads", label: "Letterheads", icon: "ri-file-paper-2-line", kinds: ["letterhead", "page_layout"] },
    { id: "bodies", label: "Document bodies", icon: "ri-article-line", kinds: ["body"] },
    { id: "clauses", label: "Reusable clauses", icon: "ri-paragraph", kinds: ["clause", "declaration", "signature_block", "form_component", "email_component"] },
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "policies", label: "Policies", icon: "ri-shield-check-line", kinds: ["policy"] },
  ] },
  { label: "Templates", sections: [
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "documents", label: "Document templates", icon: "ri-file-text-line", kinds: ["document_template"] },
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "forms", label: "Form templates", icon: "ri-survey-line", kinds: ["form_template"] },
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "emails", label: "Email templates", icon: "ri-mail-settings-line", kinds: ["email_template"] },
  ] },
  { label: "Management", sections: [
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "workflows", label: "Workflow connections", icon: "ri-flow-chart" },
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "approvals", label: "Pending approvals", icon: "ri-time-line" },
    { id: "history", label: "Version history", icon: "ri-history-line" },
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    { id: "issued", label: "Issued documents", icon: "ri-file-shield-2-line" },
    { id: "audit", label: "Audit history", icon: "ri-file-list-3-line" },
  ] },
];
const SECTIONS = GROUPS.flatMap((g) => g.sections);
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" }) : "");

export default function StudioPage() {
  const [params, setParams] = useSearchParams();
  const sectionId = params.get("s") ?? "overview";
  const section = SECTIONS.find((s) => s.id === sectionId) ?? SECTIONS[0];
  const openId = params.get("open");
  const [data, setData] = useState<{ items: StudioItem[]; versions: StudioVersion[] } | null>(null);
  const [people, setPeople] = useState<Record<string, string>>({});
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [events, setEvents] = useState<StudioEvent[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try { setData(await loadStudio()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Document Studio could not be loaded."); }
  }, []);
  useEffect(() => { void load(); void studio<Record<string, string>>("people").then(setPeople).catch(() => undefined); void supabase.auth.getUser().then(({ data: u }) => setMe(u.user?.id ?? null)); }, [load]);
  useDataChanged(load);
  useEffect(() => { if (sectionId === "audit") void loadEvents().then(setEvents).catch(() => setEvents([])); }, [sectionId, data]);

  const set = (key: "s" | "open", value: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (value) n.set(key, value); else n.delete(key); if (key === "s") n.delete("open"); return n; });
  const items = useMemo(() => data?.items ?? [], [data]);
  const versions = useMemo(() => data?.versions ?? [], [data]);
  const of = (id: string) => versions.filter((v) => v.item_id === id);
  const latestOf = (id: string) => [...of(id)].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const waiting = versions.filter((v) => v.state === "in_review");
  const open = openId ? items.find((i) => i.id === openId) ?? null : null;
  const who = (id: string | null) => (id ? people[id] ?? "Someone" : "");
  const itemName = (id: string) => items.find((i) => i.id === id)?.name ?? "";

  const nav = <nav className="space-y-4" aria-label="Document Studio">{GROUPS.map((g) => <div key={g.label}>
    <p className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">{g.label}</p>
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    <ul className="space-y-0.5">{g.sections.map((s) => { const count = s.kinds ? items.filter((i) => s.kinds!.includes(i.kind) && i.status === "active").length : s.id === "approvals" ? waiting.length : null;
      return <li key={s.id}><button type="button" onClick={() => !s.later && set("s", s.id)} disabled={Boolean(s.later)} title={s.later} data-testid={`studio-nav-${s.id}`}
        /* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${s.later ? "cursor-not-allowed text-foreground-400" : s.id === section.id ? "bg-primary-50 font-semibold text-primary-800" : "text-foreground-800 hover:bg-background-100"}`}>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <i className={s.icon} aria-hidden="true" /><span className="flex-1">{s.label}</span>{s.later ? <i className="ri-lock-line text-xs" aria-hidden="true" /> : count ? <span className={`rounded-full px-1.5 text-xs ${s.id === "approvals" ? "bg-amber-500 text-white" : "bg-background-200 text-foreground-700"}`}>{count}</span> : null}
      </button></li>; })}</ul></div>)}</nav>;

  const list = (kinds: StudioKind[]) => {
    const q = query.trim().toLowerCase();
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    const rows = items.filter((i) => kinds.includes(i.kind) && (!q || `${i.name} ${i.description}`.toLowerCase().includes(q))).sort((a, b) => Number(a.status === "retired") - Number(b.status === "retired") || a.name.localeCompare(b.name));
    return rows.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-list">
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Name</th>{kinds.length > 1 ? <th className="px-3 py-2">Kind</th> : null}<th className="px-3 py-2">In use</th><th className="px-3 py-2">Latest</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Updated</th></tr></thead>
      <tbody className="divide-y divide-background-200">{rows.map((i) => { const cur = currentOf(of(i.id)); const lat = latestOf(i.id);
        // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
        return <tr key={i.id} className={`cursor-pointer hover:bg-background-50 ${i.status === "retired" ? "text-foreground-400" : ""}`} onClick={() => set("open", i.id)} data-testid="studio-row">
          <td className="px-3 py-2"><span className="font-medium text-foreground-900">{i.name}</span>{i.is_default ? <span className="ml-1.5 rounded-full bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white" data-testid="studio-row-default"><i className="ri-star-fill mr-0.5" aria-hidden="true" />Default</span> : null}{i.description ? <span className="block text-xs text-foreground-500">{i.description}</span> : null}</td>
          {kinds.length > 1 ? <td className="px-3 py-2 text-foreground-600">{KIND_LABEL[i.kind].one}</td> : null}
          <td className="px-3 py-2 font-mono font-semibold">{cur ? numberOf(cur) : "—"}{lat && lat.id !== cur?.id ? <span className="block font-sans text-xs font-normal text-amber-800 lg:hidden" data-testid="studio-row-latest">Latest {numberOf(lat)} ({STATE_LABEL[lat.state].toLowerCase()})</span> : null}</td>
          <td className="px-3 py-2 font-mono text-foreground-600">{lat && lat.id !== cur?.id ? `${numberOf(lat)} (${STATE_LABEL[lat.state].toLowerCase()})` : ""}</td>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <td className="px-3 py-2">{i.status === "retired" ? "Retired" : i.checked_out_by ? <span className="text-amber-800"><i className="ri-lock-line" aria-hidden="true" /> {who(i.checked_out_by)}</span> : lat?.state === "in_review" ? <span className="text-amber-800">Waiting for approval</span> : cur ? "Published" : "Draft"}</td>
          <td className="px-3 py-2 text-foreground-600">{when(lat?.created_at ?? i.created_at)}</td>
        </tr>; })}</tbody></table></div>
      : <p className="text-sm text-foreground-500">{q ? "Nothing matches the search." : `No ${section.label.toLowerCase()} yet: use New to make the first one.`}</p>;
  };

  const body = () => {
    if (!data) return error ? null : <LoadingState variant="table" columns={4} label="Loading Document Studio" />;
    if (section.kinds) return <Card className="p-5"><div className="mb-3 flex flex-wrap items-center gap-3">
      <h2 className="flex-1 font-heading text-base font-bold text-foreground-950">{section.label}</h2>
      <input type="search" className="w-56 rounded-md border border-background-300 px-3 py-1.5 text-sm" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
      {/* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */}
      <Button size="sm" icon="ri-add-line" title="Makes a new one as a draft (0.1.0.1); approve it to publish 1.0.0.0" onClick={() => setCreating(true)} data-testid="studio-new">New</Button></div>
      <div className="mb-3"><HowTo testId="studio-list-help" items={[
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "In use", does: "The approved version documents use now. It changes only when a new version is approved." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "Latest", does: "A newer draft or a version waiting for approval, if there is one (on a phone it shows under In use)." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "Status", does: "Draft (never published), Published, Waiting for approval, or locked by the person editing it." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "Default", does: "The one Document Studio fills in by itself for its kind (one-click letterhead, new templates, Logi). Open a published one and press Make default. The website logo and documents already made stay as they are." },
        { name: "Tap a row", does: "Opens it: check out to edit, check in a draft, send it for approval; the Versions tab lists every version." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "New", does: "Makes a separate new one (its own versions start again: a draft 0.1.0.1, then 1.0.0.0 when approved). To get a new version of an existing one, open it and check it out instead." }]} /></div>{list(section.kinds)}</Card>;
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    if (section.id === "approvals") return <Card className="p-5"><h2 className="mb-3 font-heading text-base font-bold">Pending approvals</h2>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {waiting.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="studio-approvals">{waiting.map((v) => { const it = items.find((i) => i.id === v.item_id);
        return <li key={v.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm"><span className="flex-1"><strong>{it?.name}</strong> <span className="text-foreground-500">{it ? KIND_LABEL[it.kind].one : ""}</span> <span className="font-mono">{numberOf(v)}</span><span className="block text-foreground-600">“{v.change_note}” by {who(v.created_by)} · {when(v.created_at)}</span></span>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <Button size="sm" variant="outline" onClick={() => set("open", v.item_id)}>Review</Button></li>; })}</ul> : <p className="text-sm text-foreground-500">Nothing is waiting for approval.</p>}</Card>;
    if (section.id === "workflows") return <WorkflowConnections items={items} versions={versions} onOpen={(id) => set("open", id)} onChanged={load} />;
    if (section.id === "issued") return <IssuedDocuments items={items} versions={versions} />;
    if (section.id === "history") return <Card className="p-5"><h2 className="mb-3 font-heading text-base font-bold">Version history</h2>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-all-versions"><thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Component</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">What changed</th><th className="px-3 py-2">By</th><th className="px-3 py-2">When</th></tr></thead>
        <tbody className="divide-y divide-background-200">{[...versions].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300).map((v) => <tr key={v.id} className="cursor-pointer hover:bg-background-50" onClick={() => set("open", v.item_id)}>
          <td className="px-3 py-2 font-medium">{itemName(v.item_id)}</td><td className="px-3 py-2 font-mono">{numberOf(v)}</td><td className="px-3 py-2">{STATE_LABEL[v.state]}</td><td className="px-3 py-2 text-foreground-700">{v.change_note}</td><td className="px-3 py-2 text-foreground-600">{who(v.state === "published" ? v.reviewed_by : v.created_by)}</td><td className="px-3 py-2 text-foreground-600">{when(v.created_at)}</td></tr>)}</tbody></table></div></Card>;
    if (section.id === "audit") return <Card className="p-5"><h2 className="mb-3 font-heading text-base font-bold">Audit history</h2>
      {!events ? <p className="text-sm text-foreground-500">Loading…</p> : events.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-audit">{events.map((e) => { const v = versions.find((x) => x.id === e.version_id);
        return <li key={e.id} className="flex flex-wrap gap-x-3 px-3 py-2"><span className="w-40 text-foreground-500">{when(e.at)}</span><button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => set("open", e.item_id)}>{itemName(e.item_id)}</button><span>{e.action.replace(/_/g, " ")}{v ? ` ${numberOf(v)}` : ""}</span><span className="text-foreground-600">{who(e.actor)}</span>{e.note ? <span className="w-full text-foreground-700">{e.note}</span> : null}</li>; })}</ul> : <p className="text-sm text-foreground-500">Nothing yet.</p>}</Card>;
    // dashboard
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    const active = items.filter((i) => i.status === "active");
    const mineOut = items.filter((i) => i.checked_out_by && i.checked_out_by === me);
    return <div className="space-y-4" data-testid="studio-overview">
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Components", active.length, "ri-stack-line"], ["Published versions", versions.filter((v) => v.state === "published").length, "ri-checkbox-circle-line"], ["Waiting for approval", waiting.length, "ri-time-line"], ["Checked out by you", mineOut.length, "ri-lock-line"]].map(([label, n, icon]) =>
        <Card key={label as string} className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500"><i className={`${icon as string} mr-1`} aria-hidden="true" />{label}</p><p className="mt-1 text-2xl font-bold text-foreground-950">{n as number}</p></Card>)}</div>
      <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">How it works</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground-700">
          <li>Make each piece once in the Component library: the logo, header, footer, letterhead, policies and clauses.</li>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <li>Each piece has its own version, Major.Minor.Patch.Revision. Check it out, edit, and check in a draft (0.1.0.1, 0.1.0.2 …).</li>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <li>Send it for approval. Approving publishes it (1.0.0.0, then 1.0.1.0 for a correction, 1.1.0.0 for an update, 2.0.0.0 for a big change).</li>
          <li>A letterhead links exact published versions of the logo, header and footer. Where used shows every place a piece is used.</li>
          <li>Published versions never change, and nothing is ever deleted. Restore makes a new version from an old one.</li>
        </ol></Card>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {mineOut.length ? <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">Checked out by you</h2><ul className="space-y-1 text-sm">{mineOut.map((i) => <li key={i.id}><button type="button" className="text-primary-700 hover:underline" onClick={() => set("open", i.id)}>{i.name}</button> <span className="text-foreground-500">since {when(i.checked_out_at)}</span></li>)}</ul></Card> : null}
    </div>;
  };

  return <div>
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    <PageHeader title={`Document Studio › ${section.label}`} description="One place to make, version, approve and reuse every piece of a document, assemble templates with their own variables, connect them to workflows and keep every document issued." />
    {error ? <p role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error}</p> : null}
    <div className="grid gap-5 lg:grid-cols-[15rem_1fr]">
      <Card className="h-fit p-3">{nav}</Card>
      <div className="min-w-0">{body()}</div>
    </div>
    {open && data ? <StudioItemDrawer key={open.id} item={open} items={items} versions={versions} people={people} me={me} onClose={() => set("open", null)} onChanged={load} /> : null}
    {creating && section.kinds && data ? <CreateDrawer kinds={section.kinds} items={items} versions={versions} onClose={() => setCreating(false)} onMade={async (id) => { setCreating(false); await load(); set("open", id); }} /> : null}
  </div>;
}

/** New component: blank or an independent copy of an existing version; it is made as draft 0.1.0.1. */
function CreateDrawer({ kinds, items, versions, onClose, onMade }: { kinds: StudioKind[]; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> }) {
  const [kind, setKind] = useState<StudioKind>(kinds[0]);
  const [how, setHow] = useState<"new" | "copy">("new");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState<StudioContent>(blankContent(kinds[0]));
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const copyable = items.filter((i) => i.kind === kind);
  const fromVersions = (id: string) => versions.filter((v) => v.item_id === id).sort(byNumber);
  const [fromItem, setFromItem] = useState("");
  const make = async () => {
    setBusy(true); setError("");
    try {
      const r = how === "copy" ? await studio<{ item: string }>("copy", { version: from, name, description }) : await studio<{ item: string }>("create", { kind, name, description, content });
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made."); } finally { setBusy(false); }
  };
  return <Modal open title={`New ${kinds.length === 1 ? KIND_LABEL[kinds[0]].one.toLowerCase() : "component"}`} onClose={onClose} width={kinds.some((k) => k.endsWith("_template")) ? "max-w-7xl" : "max-w-4xl"}
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || name.trim().length < 2 || (how === "copy" && !from)} title={name.trim().length < 2 ? "Give it a name first" : how === "copy" && !from ? "Pick the version to copy" : undefined} onClick={() => void make()} data-testid="studio-create">{busy ? "Making…" : "Make draft 0.1.0.1"}</Button></>}>
    <div className="space-y-4" data-testid="studio-create-drawer">
      {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
      {kinds.length > 1 ? <div className="flex flex-wrap gap-2">{kinds.map((k) => <button key={k} type="button" onClick={() => { setKind(k); setContent(blankContent(k)); setFromItem(""); setFrom(""); }} data-testid="studio-create-kind"
        className={`rounded-md border px-3 py-1.5 text-sm ${k === kind ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`}><i className={`${KIND_LABEL[k].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[k].one}</button>)}</div> : null}
      <div className="flex gap-2">{([["new", "Create new"], ["copy", "Copy an existing one"]] as const).map(([h, label]) => <button key={h} type="button" disabled={h === "copy" && !copyable.length} title={h === "copy" && !copyable.length ? `There is no ${KIND_LABEL[kind].one.toLowerCase()} to copy yet` : undefined} onClick={() => setHow(h)}
        /* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */
        className={`rounded-md border px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${how === h ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`} data-testid={`studio-create-${h}`}>{label}</button>)}</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a name is 2 to 120 characters (also checked by the server); no configurable value. */}
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <label className="text-sm font-medium text-foreground-800">Name<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={`e.g. ${kind === "policy" ? "Refund policy" : kind === "letterhead" ? "SLIT standard letterhead" : `Main ${KIND_LABEL[kind].one.toLowerCase()}`}`} data-testid="studio-create-name" /></label>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <label className="text-sm font-medium text-foreground-800">Description<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} placeholder="Optional: what it is for" /></label>
      </div>
      {how === "copy" ? <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Copy from<select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={fromItem} onChange={(e) => { setFromItem(e.target.value); setFrom(fromVersions(e.target.value)[0]?.id ?? ""); if (!name) setName(`${copyable.find((i) => i.id === e.target.value)?.name ?? ""} (copy)`); }} data-testid="studio-copy-from">
          <option value="">Pick one…</option>{copyable.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label className="text-sm">Version<select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={from} disabled={!fromItem} onChange={(e) => setFrom(e.target.value)}>
          {fromVersions(fromItem).map((v) => <option key={v.id} value={v.id}>{numberOf(v)} · {STATE_LABEL[v.state]}</option>)}</select></label>
        <p className="col-span-full text-xs text-foreground-600">The copy is a separate {KIND_LABEL[kind].one.toLowerCase()} with its own versions: later changes to the original do not reach it.</p>
      </div> : <StudioContentEditor kind={kind} value={content} onChange={setContent} items={items} versions={versions} onError={setError} onName={(n) => { if (!name.trim()) setName(n); }} />}
    </div>
  </Modal>;
}
