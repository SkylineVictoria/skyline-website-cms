// DOCUMENT-STUDIO stage 1 (owner 2026-12-25: "Universal Document Studio"): Menu › Document Studio. Component library (brand assets,
// headers, footers, letterheads, bodies, clauses, policies), pending approvals, version history and audit history, on the versioning
// engine of migration 20261226220000. Stages 2 and 3 (migration 20261226250000): document, form and email templates with their own
// variables, workflow connections (the Application for Enrolment first) and issued documents.
// rules-register: DOCUMENT-STUDIO (fixedRules.ts)
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the sections of Document Studio; display only.
import HowTo from "@/components/ui/HowTo";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Card, Modal, PageHeader } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import StudioItemDrawer from "./StudioItemDrawer";
import StudioRegister from "./StudioRegister";
import DocumentsRegister from "./DocumentsRegister";
import StudioChangeLog from "./StudioChangeLog";
import DocumentWizard from "./DocumentWizard";
import EmailWizard from "./EmailWizard";
import BrandKitWizard from "./BrandKitWizard";
import ComponentWizard from "./ComponentWizard";
import StudioLibrary from "./StudioLibrary";
import UploadNew from "./UploadNew";
import NewMenu from "./NewMenu";
import PoliciesNeeded from "./PoliciesNeeded";
import FormsNeeded from "./FormsNeeded";
import { createCatalogueForm, questionsFromLines } from "@/lib/catalogueForm";
import { createPolicy, suggestRules } from "@/lib/policyCreate";
import { ruleVariables } from "@/lib/policyRules";
import { RulePicker } from "@/pages/admin/studio/PolicyRules";
import ImportFileWizard from "./ImportFileWizard";
import CertificateTemplatesCard from "@/pages/admin/components/CertificateTemplatesCard";
import { ChangeDefaultWizard } from "./StudioFlowWizards";
import { StudioSharedContext, useStudioShared } from "@/lib/studioContext";
import { createWithLogi } from "@/lib/studioDraft";
import { loadConnections, makeDefault, updateDependents, type Connection } from "@/lib/studioTemplates";
import { madeOf as partsOfVersion } from "@/lib/studioRecords";
import RecordsTable from "./RecordsTable";
import { compliance } from "@/lib/studioCompliance";
import StudioContentEditor from "./StudioContent";
import { IssuedDocuments, WorkflowConnections } from "./StudioWorkflows";
import {
  KIND_LABEL, STATE_LABEL, TEMPLATE_KINDS, blankContent, byNumber, versionInUse, currentOf, defaultOf, loadEvents, loadStudio, numberOf, studio, studioRel, headerLogo, headerTakesLogo, ONE_IN_USE, type StudioDefault, type WhereUsed,
  type ChangePlan, type NeedsReview, type Relations, type ReleaseClass, type StudioContent, type StudioEvent, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

interface Section { id: string; label: string; icon: string; kinds?: StudioKind[]; later?: string; only?: "certificates" | "documents" }
// STUDIO-RELATIONS (owner 2026-12-26): four areas instead of one long list of technical parts; each area shows only its own sections.
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): the four areas of Document Studio and the Defaults screen; display and steps the server enforces.
// STUDIO-TABS (owner 2026-12-28: "cancel home, make brand the landing page; forms, emails and certificates separate like brand and
// policies; documents, all documents made, made in Studio and shared content under Other")
const CERT = /certif|statement of attainment|transcript|record of results/i;
const GROUPS: Array<{ id: string; label: string; icon: string; sections: Section[] }> = [
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  { id: "brand", label: "Brand", icon: "ri-palette-line", sections: [
    // owner 2026-12-28 ("remove brand kits and defaults"): no Brand kits or Defaults tab; the brand kit still follows the logo, header, footer and letterhead in use
    { id: "brand", label: "Logos, colours and fonts", icon: "ri-image-2-line", kinds: ["logo"] },
    { id: "headers", label: "Headers", icon: "ri-layout-top-line", kinds: ["header"] },
    { id: "footers", label: "Footers", icon: "ri-layout-bottom-line", kinds: ["footer"] },
    { id: "letterheads", label: "Letterheads", icon: "ri-file-paper-2-line", kinds: ["letterhead", "page_layout"] },
    // owner 2026-12-28 ("No need"): no Language and writing style tab; the brand kit still takes the language in use
  ] },
  // POLICIES-NEEDED (owner 2026-12-28): policies get their own tab: what the college needs, then the policies themselves
  // rule-policy: technical policies-needed 2026-12-28 owner (POLICIES-NEEDED): the Policies tab and the document wizard routes; display only, the server checks every step.
  { id: "policies", label: "Policies", icon: "ri-shield-check-line", sections: [{ id: "needed", label: "Policies", icon: "ri-shield-check-line" }] },
  { id: "forms", label: "Forms", icon: "ri-survey-line", sections: [{ id: "forms", label: "Forms", icon: "ri-survey-line", kinds: ["form_template"] }] },
  // STUDIO-ONE-ENGINE (owner 2026-12-28): Brand, Policies, Forms, Documents, Emails, Certificates
  { id: "documents", label: "Documents", icon: "ri-file-text-line", sections: [{ id: "documents", label: "Documents", icon: "ri-file-text-line", kinds: ["document_template"], only: "documents" }] },
  { id: "emails", label: "Emails", icon: "ri-mail-settings-line", sections: [{ id: "emails", label: "Emails", icon: "ri-mail-settings-line", kinds: ["email_template"] }] },
  // certificates are documents whose name says so (certificate, statement of attainment, record of results)
  { id: "certificates", label: "Certificates", icon: "ri-award-line", sections: [{ id: "certificates", label: "Certificates", icon: "ri-award-line", kinds: ["document_template"], only: "certificates" }] },
  // WORKFLOW-PAGE-GONE (owner 2026-12-29: "remove this we really dont need this"): no Workflow connections page; a form or document is connected from its own drawer
  { id: "other", label: "Other", icon: "ri-more-2-line", sections: [
    // ASSET-LIBRARY (owner 2026-12-28): every asset in one list with a menu of asset types on the left
    { id: "library", label: "Asset library", icon: "ri-apps-2-line" },
    { id: "register", label: "All documents made", icon: "ri-folder-shield-2-line" },
    { id: "issued", label: "Made in Studio", icon: "ri-file-shield-2-line" },
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
    { id: "clauses", label: "Clauses and declarations", icon: "ri-paragraph", kinds: ["clause", "declaration", "signature_block", "form_component", "email_component"] },
    { id: "bodies", label: "Reusable sections", icon: "ri-article-line", kinds: ["body"] },
    // rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the register and the compliance review as the server enforces them (fixed rules STUDIO-COMPLIANCE); no configurable value.
    { id: "regulations", label: "Regulatory requirements", icon: "ri-government-line" },
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
    { id: "approvals", label: "Waiting for approval", icon: "ri-time-line" },
    { id: "changes", label: "Change log", icon: "ri-git-commit-line" },
    { id: "history", label: "Version history", icon: "ri-history-line" },
    { id: "audit", label: "Activity", icon: "ri-file-list-3-line" },
  ] },
];
const SECTIONS = GROUPS.flatMap((g) => g.sections);
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" }) : "");

// ONE-LOGO (owner 2026-12-28 "only one logo can be used at time"): the default logo is the one documents use; the others are not in use
export default function StudioPage() {
  const [params, setParams] = useSearchParams();
  // old addresses still land: Home (overview) on Brand & Defaults, policies on the Policies tab
  // rule-policy: technical studio-tabs 2026-12-28 owner (STUDIO-TABS / POLICY-STEPS): Document Studio tabs and the policy writer; display only.
  const sectionId = (({ overview: "brand", kits: "brand", defaults: "brand", policies: "needed" } as Record<string, string>)[params.get("s") ?? "brand"] ?? params.get("s") ?? "brand");
  const section = SECTIONS.find((s) => s.id === sectionId) ?? SECTIONS[0];
  const openId = params.get("open");
  const [data, setData] = useState<{ items: StudioItem[]; versions: StudioVersion[]; defaults: StudioDefault[] } | null>(null);
  const [attention, setAttention] = useState<Array<{ item: string; name: string; kind: StudioKind; updates: number }>>([]);
  const [reviews, setReviews] = useState<Array<{ item: string; name: string; kind: StudioKind; open: number }>>([]);
  const [toReview, setToReview] = useState<NeedsReview[]>([]);
  const [people, setPeople] = useState<Record<string, string>>({});
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [events, setEvents] = useState<StudioEvent[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [kitWizard, setKitWizard] = useState(false);
  const [importing, setImporting] = useState(false);
  // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const [defaultWizard, setDefaultWizard] = useState(false);
  const [flowNotice, setFlowNotice] = useState("");
  const [partWizard, setPartWizard] = useState<StudioKind[] | null>(null);
  const [formCreate, setFormCreate] = useState<"blank" | "import" | null>(null);
  const [formCreateError, setFormCreateError] = useState("");
  const [formName, setFormName] = useState("");
  const [makingForm, setMakingForm] = useState(false);
  const [policyName, setPolicyName] = useState("");
  const [editFirst, setEditFirst] = useState("");
  const [retiring, setRetiring] = useState("");
  // the dependency tree opened under one row (what uses it, through what, at which version)
  const [tree, setTree] = useState<{ id: string; list: WhereUsed[] | null } | null>(null);
  // the tree shows each item once, as it is now (its version in use), never its old versions
  const nowOnly = (u: WhereUsed[], id: string) => {
    const top = (x: string) => versionInUse(versions, x)?.id;
    const seen = new Set<string>();
    return u.filter((x) => x.item !== id && x.version === top(x.item) && !seen.has(x.item) && Boolean(seen.add(x.item)));
  };
  // what an item is made of: the parts its version in use links, and theirs, each at the exact version it uses
  const madeOf = (id: string) => partsOfVersion(versionInUse(versions, id)?.content, items, versions, id).filter((m) => m.role !== "relies_on");
  const toggleTree = (id: string) => {
    if (tree?.id === id) { setTree(null); return; }
    setTree({ id, list: null });
    void studio<WhereUsed[]>("where_used", { item: id }).then((u) => setTree((t) => (t?.id === id ? { id, list: nowOnly(u ?? [], id) } : t))).catch(() => setTree((t) => (t?.id === id ? { id, list: [] } : t)));
  };
  const [uploading, setUploading] = useState<StudioKind[] | null>(null);
  const [certWizard, setCertWizard] = useState(false);
  const [wizard, setWizard] = useState<"document_template" | "form_template" | "email_template" | null>(null);
  const [query, setQuery] = useState("");
  const [formAudience, setFormAudience] = useState("");
  // each table starts at Everyone, as its chips do
  useEffect(() => { setFormAudience(""); }, [section.id]);
  // FORMS-CATALOGUE: the catalogue form being drafted
  const [makingCatalogue, setMakingCatalogue] = useState("");
  // POLICY-AI-CREATE: the policy the AI is writing
  const [makingPolicy, setMakingPolicy] = useState("");
  // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
  const [policyAsk, setPolicyAsk] = useState<{ name: string; rules: string[]; state: "asking" | "ready" | "failed" } | null>(null);
  // VARIABLES-AI (owner 2027-01-02): the AI chooses the variables of a new policy; the person changes them if they want; then it is created
  // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
  const askPolicy = (name: string) => { setPolicyAsk({ name, rules: [], state: "asking" });
    void ruleVariables().then((all) => suggestRules(name, all)).then((rules) => setPolicyAsk((p) => (p && p.name === name && p.state === "asking" ? { name, rules, state: "ready" } : p)),
      // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value.
      () => setPolicyAsk((p) => (p && p.name === name && p.state === "asking" ? { name, rules: [], state: "failed" } : p))); };
  const [formAsks, setFormAsks] = useState("");

  const load = useCallback(async () => {
    try { setData(await loadStudio()); setError(""); void studioRel<typeof attention>("attention").then(setAttention).catch(() => undefined); void studioRel<NeedsReview[]>("reviews").then(setToReview).catch(() => undefined); void compliance<typeof reviews>("attention").then(setReviews).catch(() => undefined); } catch (e) { setError(e instanceof Error ? e.message : "Document Studio could not be loaded."); }
  }, []);
  useEffect(() => { void load(); void studio<Record<string, string>>("people").then(setPeople).catch(() => undefined); void supabase.auth.getUser().then(({ data: u }) => setMe(u.user?.id ?? null)); }, [load]);
  useDataChanged(load);
  useEffect(() => { if (sectionId === "audit") void loadEvents().then(setEvents).catch(() => setEvents([])); }, [sectionId, data]);

  const set = (key: "s" | "open", value: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (value) n.set(key, value); else n.delete(key); if (key === "s") n.delete("open"); n.delete("v"); return n; });
  /** Opens an item at one exact version (kept in the address, so a link reopens the same one). */
  const openAt = (id: string, version?: string | null) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", id); if (version) n.set("v", version); else n.delete("v"); return n; });
  const [connections, setConnections] = useState<Connection[]>([]);
  useEffect(() => { void loadConnections().then(setConnections).catch(() => undefined); }, [data]);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const remove = (i: StudioItem) => { setRetiring(i.id); void (i.checked_out_by ? studio("release", { item: i.id }).then(() => undefined) : Promise.resolve()).then(() => i.status === "retired" ? Promise.resolve() : studio("retire", { item: i.id, note: "Not used by anything" }).then(() => undefined)).then(() => studio("delete", { item: i.id })).then(() => load()).catch((er) => { setError(er instanceof Error ? er.message : "It could not be deleted."); void load(); }).finally(() => setRetiring("")); };
  const items = useMemo(() => data?.items ?? [], [data]);
  const versions = useMemo(() => data?.versions ?? [], [data]);
  const defaults = useMemo(() => data?.defaults ?? [], [data]);
  const of = (id: string) => versions.filter((v) => v.item_id === id);
  // USED-BY (owner 2026-12-28): which other items use this one (their version in use, else their latest, names it)
  const usedBy = useMemo(() => {
    const text = new Map<string, string>();
    // rule-policy: technical used-by 2026-12-28 owner (LOGO-WIZARD): the Used by column counts the other items that use this one; display only, no configurable value.
    for (const i of items) { if (i.status === "retired") continue; const vs = versions.filter((v) => v.item_id === i.id); const v = currentOf(vs) ?? [...vs].sort((x, y) => y.created_at.localeCompare(x.created_at))[0]; if (v) text.set(i.id, JSON.stringify(v.content)); }
    return (id: string) => items.filter((o) => o.id !== id && (text.get(o.id) ?? "").includes(id)).map((o) => o.name);
  }, [items, versions]);
  // ONE-LOGO (owner 2026-12-28: "we must move to default"): anything still using another logo moves to the default by itself
  // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): one logo in use; the default takes over every item using another logo; the server checks every step.
  const tried = useRef(new Set<string>());
  const [moving, setMoving] = useState("");
  // the header in use holds the logo in use (once; then the letterheads above it follow)
  const headerChecked = useRef("");
  useEffect(() => {
    // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
    const h = items.find((i) => i.kind === "header" && i.is_default);
    const key = `${h?.id}:${versions.length}`;
    if (!h || moving || headerChecked.current === key) return;
    headerChecked.current = key;
    const hv = versionInUse(versions, h.id);
    // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
    if (!hv || hv.content.file || headerLogo(hv.content) || !items.some((i) => i.kind === "logo" && i.is_default)) return;
    setMoving(h.name);
    void headerTakesLogo().then(async (h2) => { if (!h2) return; const r = await updateDependents(h2.id, `Because ${h2.name} now holds the logo`); setFlowNotice(`${h2.name} now holds the logo in use.${r.blocked ? ` Not updated yet: ${r.blocked}.` : ""}`); })
      .catch((e) => setError(e instanceof Error ? e.message : "The header could not take the logo."))
      .finally(() => { setMoving(""); void load(); });
  }, [items, versions, moving, load]);
  useEffect(() => {
    for (const k of ONE_IN_USE) {
      // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): one logo in use; the default takes over every item using another logo; the server checks every step.
      const def = items.find((i) => i.kind === k && i.is_default && i.status === "active");
      if (!def || moving) continue;
      const stale = items.some((i) => i.kind === k && i.id !== def.id && usedBy(i.id).length) || attention.some((a) => a.item === def.id);
      const key = `${def.id}:${versions.length}`;
      if (!stale || tried.current.has(key)) continue;
      tried.current.add(key); setMoving(def.name);
      // only finishes what follows the one in use: a screen opened before somebody changed the default never puts the old one back
      // the server plans it: what is fixed to a version, uses another default of its own or is being edited is left as it is
      // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      void makeDefault(def.id, "organisation", "", undefined, true).then((r) => { if (r.made.length) setFlowNotice(`${r.made.map((m) => `${m.name} ${m.number}`).join(", ")} now use ${def.name}, the ${KIND_LABEL[def.kind].one.toLowerCase()} in use.${r.said ? ` ${r.said}` : ""}`); })
        .catch((e) => setError(e instanceof Error ? e.message : "They could not be moved to the one in use."))
        .finally(() => { setMoving(""); void load(); });
    }
  }, [items, versions, usedBy, moving, load, attention]);
  // ONE-LOGO: the one in use is the default, else the one the most items use
  // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): the default logo takes over every item using another logo, shown before and after; display and steps the server enforces.
  // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): one logo in use; a logo is never edited; the default takes over every item using another logo, shown before and after; the server checks every step.
  const inUseOf = (k: StudioKind) => { const own = items.filter((i) => i.kind === k && i.status === "active"); return (own.find((i) => i.is_default) ?? [...own].sort((a, b) => usedBy(b.id).length - usedBy(a.id).length).find((i) => usedBy(i.id).length) ?? [...own].sort((a, b) => b.created_at.localeCompare(a.created_at))[0])?.id ?? ""; };
  const latestOf = (id: string) => [...of(id)].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const waiting = versions.filter((v) => v.state === "in_review");
  const open = openId ? items.find((i) => i.id === openId) ?? null : null;
  const who = (id: string | null) => (id ? people[id] ?? "Someone" : "");
  const itemName = (id: string) => items.find((i) => i.id === id)?.name ?? "";

  const area = GROUPS.find((g) => g.sections.some((x) => x.id === section.id)) ?? GROUPS[0];
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  const count = (x: Section) => (x.kinds ? items.filter((i) => x.kinds!.includes(i.kind) && i.status === "active").length : x.id === "approvals" ? waiting.length : x.id === "defaults" ? defaults.length : null);
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): the four areas of Document Studio and the Defaults screen; display and steps the server enforces.
  // STUDIO-SIMPLE-FLOW: two rows, each one line (it slides sideways on a phone); never a wall of chips
  const nav = <nav className="mb-4 space-y-2" aria-label="Document Studio">
    <div className="-mx-1 flex gap-2 overflow-x-auto whitespace-nowrap px-1 pb-1 [scrollbar-width:none]" data-testid="studio-areas">{GROUPS.map((g) => <button key={g.id} type="button" onClick={() => set("s", g.sections[0].id)} data-testid={`studio-area-${g.id}`} aria-pressed={g.id === area.id}
      className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-semibold sm:px-4 sm:py-2 ${g.id === area.id ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-800 hover:bg-background-50"}`}>
      <i className={g.icon} aria-hidden="true" />{g.label}{g.id === "other" && waiting.length ? <span className="rounded-full bg-amber-500 px-1.5 text-xs text-white">{waiting.length}</span> : null}</button>)}</div>
    {area.sections.length > 1 ? <div className="-mx-1 flex gap-1.5 overflow-x-auto whitespace-nowrap px-1 pb-1 [scrollbar-width:none]" data-testid="studio-sections">{area.sections.map((x) => { const n = count(x);
      return <button key={x.id} type="button" onClick={() => set("s", x.id)} data-testid={`studio-nav-${x.id}`}
        ref={x.id === section.id ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${x.id === section.id ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : "border-background-300 bg-white text-foreground-700 hover:bg-background-50"}`}>
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        <i className={x.icon} aria-hidden="true" />{x.label}{n ? <span className={`rounded-full px-1.5 text-xs ${x.id === "approvals" ? "bg-amber-500 text-white" : "bg-background-200 text-foreground-700"}`}>{n}</span> : null}</button>; })}</div> : null}
  </nav>;

  const list = (kinds: StudioKind[], only?: Section["only"]) => {
    const q = query.trim().toLowerCase();
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    const rows = items.filter((i) => kinds.includes(i.kind) && (!only || (only === "certificates") === CERT.test(`${i.name} ${i.doc_type ?? ""}`)) && (!q || `${i.name} ${i.description}`.toLowerCase().includes(q))).sort((a, b) => Number(b.is_default) - Number(a.is_default) || Number(a.status === "retired") - Number(b.status === "retired") || a.name.localeCompare(b.name));
    if (rows.length && rows.every((r) => r.kind === "policy" || r.kind.endsWith("_template"))) return <RecordsTable rows={rows} items={items} versions={versions} connections={connections} review={new Set(toReview.map((r) => r.item))} me={me} who={who}
      onOpen={openAt} onEdit={(id) => { setEditFirst(id); set("open", id); }} onDelete={remove} busy={retiring} onAudience={setFormAudience} />;
    // the Kind column only when the rows are of more than one kind
    const mixed = new Set(rows.map((r) => r.kind)).size > 1;
    return rows.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-list">
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Name</th>{mixed ? <th className="px-3 py-2">Kind</th> : null}<th className="px-3 py-2">In use</th><th className="px-3 py-2">Tree</th><th className="px-3 py-2">Used by</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Updated</th><th className="px-3 py-2"><span className="sr-only">Edit</span></th></tr></thead>
      <tbody className="divide-y divide-background-200">{rows.map((i) => { const cur = currentOf(of(i.id)); const lat = latestOf(i.id);
        // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
        return <Fragment key={i.id}><tr className={`cursor-pointer hover:bg-background-50 ${i.status === "retired" ? "text-foreground-400" : ""}`} onClick={() => set("open", i.id)} data-testid="studio-row">
          <td className="px-3 py-2"><span className="font-medium text-foreground-900">{i.name}</span>{i.is_default ? <span className="ml-1.5 rounded-full bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white" data-testid="studio-row-default"><i className="ri-star-fill mr-0.5" aria-hidden="true" />Default</span> : null}{toReview.some((r) => r.item === i.id) ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900" title="Something it relies on has changed. Open it to read it against the new version." data-testid="studio-row-review"><i className="ri-eye-line mr-0.5" aria-hidden="true" />Needs review</span> : null}{i.description ? <span className="block text-xs text-foreground-500">{i.description}</span> : null}</td>
          {mixed ? <td className="px-3 py-2 text-foreground-600">{KIND_LABEL[i.kind].one}</td> : null}
          {/* // rule-policy: technical retired-view 2026-12-28 owner (LOGO-WIZARD): a retired item shows its version history read-only and Make it the default; display only, the server still checks it. */}
          <td className={`px-3 py-2 font-mono ${ONE_IN_USE.includes(i.kind) && inUseOf(i.kind) !== i.id ? "text-foreground-400" : "font-semibold"}`}>{i.status === "retired" ? "" : cur ? numberOf(cur) : "—"}{lat && lat.id !== cur?.id ? <span className="block font-sans text-xs font-normal text-amber-800" data-testid="studio-row-latest">Latest {numberOf(lat)} ({STATE_LABEL[lat.state].toLowerCase()})</span> : null}</td>
          {/* TREE (owner 2026-12-28 "latest should be showing dependencies by clicking tree"): what uses it, opened under the row */}
          <td className="px-3 py-2"><button type="button" className="inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2 py-1 text-xs text-foreground-700 hover:bg-background-50" aria-expanded={tree?.id === i.id}
            onClick={(e) => { e.stopPropagation(); toggleTree(i.id); }} data-testid="studio-row-tree"><i className={tree?.id === i.id ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />Tree</button></td>
          {/* // rule-policy: technical used-by 2026-12-28 owner (LOGO-WIZARD): the Used by column counts the other items that use this one; display only, no configurable value. */}
          {(() => { const u = usedBy(i.id); const def = ONE_IN_USE.includes(i.kind) && !i.is_default && u.length ? items.find((o) => o.kind === i.kind && o.is_default && o.status === "active") : undefined;
            return <td className="px-3 py-2 text-foreground-700" title={u.join(", ")} data-testid="studio-row-used">{u.length ? `${u.length} item${u.length === 1 ? "" : "s"}` : i.is_default ? "Default" : <span className="text-foreground-400">Nothing</span>}
              {/* // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): the default takes over: items still using another logo are moved to it, shown first. */}
              {def ? <span className="block text-xs text-amber-800" data-testid="studio-row-move">{moving ? `Moving to ${def.name}…` : `Moves to ${def.name}`}</span> : null}</td>; })()}
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <td className="px-3 py-2">{i.status === "retired" ? "Retired" : i.checked_out_by ? <span className="text-amber-800"><i className="ri-lock-line" aria-hidden="true" /> {who(i.checked_out_by)}</span> : lat?.state === "in_review" ? <span className="text-amber-800">Waiting for approval</span> : cur ? (ONE_IN_USE.includes(i.kind) && inUseOf(i.kind) !== i.id ? <span className="text-foreground-500">Not in use</span> : "Published") : "Draft"}</td>
          <td className="px-3 py-2 text-foreground-600">{when(lat?.created_at ?? i.created_at)}</td>
          {/* // rule-policy: technical row-edit 2026-12-28 owner (ROW-EDIT): Edit on each row; greyed with the reason when it cannot be edited now; the server still checks it. */}
          <td className="px-3 py-2 text-right">{ONE_IN_USE.includes(i.kind) ? null : (() => { const why = i.status === "retired" ? "Retired: bring it back under Versions first" : i.checked_out_by && i.checked_out_by !== me ? `Being edited by ${who(i.checked_out_by)}` : lat?.state === "in_review" ? "Waiting for approval" : "";
            return <button type="button" className="rounded-md border border-background-300 bg-white px-2.5 py-1 text-xs font-medium text-foreground-800 hover:border-primary-500 hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-40" disabled={Boolean(why)} title={why || "Opens it for editing"}
              onClick={(e) => { e.stopPropagation(); setEditFirst(i.id); set("open", i.id); }} data-testid="studio-row-edit"><i className="ri-edit-line mr-1" aria-hidden="true" />{i.checked_out_by ? "Continue" : "Edit"}</button>; })()}
            {/* // rule-policy: technical used-by 2026-12-28 owner (LOGO-WIZARD): an item nothing uses can be retired from its row; the server still refuses one that is used. */}
            {i.status === "active" && !i.is_default && !(ONE_IN_USE.includes(i.kind) && inUseOf(i.kind) === i.id) && (!i.checked_out_by || ONE_IN_USE.includes(i.kind)) && lat?.state !== "in_review" && !usedBy(i.id).length
              ? <button type="button" className="ml-1.5 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40" disabled={Boolean(retiring)} title="Nothing uses it: delete it (it is retired and deleted in one step; its history is kept for the audit)"
                onClick={(e) => { e.stopPropagation(); setRetiring(i.id); void (i.checked_out_by ? studio("release", { item: i.id, note: "Ended to delete it" }) : Promise.resolve()).then(() => studio("retire", { item: i.id, note: "Not used by anything" })).then(() => studio("delete", { item: i.id })).then(() => load()).catch((er) => { setError(er instanceof Error ? er.message : "It could not be deleted."); void load(); }).finally(() => setRetiring("")); }} data-testid="studio-row-delete-active">
                <i className="ri-delete-bin-line mr-1" aria-hidden="true" />{retiring === i.id ? "Deleting…" : "Delete"}</button> : null}
            {/* // rule-policy: technical studio-delete 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): a retired item nothing uses can be deleted; the server checks it again. */}
            {i.status === "retired" && !i.is_default && !usedBy(i.id).length
              ? <button type="button" className="ml-1.5 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40" disabled={Boolean(retiring)} title="Nothing uses it: delete it (its history is kept for the audit)"
                onClick={(e) => { e.stopPropagation(); setRetiring(i.id); void studio("delete", { item: i.id }).then(() => load()).catch((er) => setError(er instanceof Error ? er.message : "It could not be deleted.")).finally(() => setRetiring("")); }} data-testid="studio-row-delete">
                <i className="ri-delete-bin-line mr-1" aria-hidden="true" />{retiring === i.id ? "Deleting…" : "Delete"}</button> : null}</td>
        </tr>{tree?.id === i.id ? <tr data-testid="studio-row-tree-list"><td colSpan={mixed ? 8 : 7} className="bg-background-50 px-6 py-2 text-sm">
          {/* MADE-OF (owner 2026-12-28: "must show who is getting used here"): what this item uses, its parts and their parts, each at the version it uses */}
          {(() => { const made = madeOf(i.id); return made.length ? <div className="mb-2" data-testid="studio-row-made-of"><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Made of</p><ul className="space-y-1">
            {made.map((m, n) => <li key={`${m.item}-${n}`} style={{ paddingLeft: `${(m.depth - 1) * 1.25}rem` }} className="flex items-center gap-2 text-foreground-700">
              <i className="ri-corner-down-right-line text-foreground-400" aria-hidden="true" /><button type="button" className="text-primary-700 hover:underline" onClick={() => openAt(m.item, m.version)}>{m.name}</button>
              <span className="text-xs text-foreground-500">{m.kind ? KIND_LABEL[m.kind].one : ""} · <span className="font-mono">{m.number}</span>{m.mode === "inherit" ? " · follows the one in use" : ""}</span></li>)}</ul></div> : null; })()}
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Used by</p>
          {tree.list === null ? <span className="text-foreground-500">Loading…</span> : tree.list.length ? <ul className="space-y-1">
            <li className="font-medium text-foreground-900"><i className="ri-node-tree mr-1" aria-hidden="true" />{i.name} {cur ? <span className="font-mono text-xs text-foreground-500">{numberOf(cur)}</span> : null}</li>
            {tree.list.map((u) => <li key={`${u.item}-${u.version}`} style={{ paddingLeft: `${u.depth * 1.25}rem` }} className="flex items-center gap-2 text-foreground-700">
              <i className="ri-corner-down-right-line text-foreground-400" aria-hidden="true" /><button type="button" className="text-primary-700 hover:underline" onClick={() => openAt(u.item, u.version)}>{u.name}</button>
              <span className="text-xs text-foreground-500">{KIND_LABEL[u.kind].one} · <span className="font-mono">{u.number}</span>{u.uses ? ` · uses ${u.uses}` : ""}</span></li>)}</ul>
            : <span className="text-foreground-500">Nothing uses {i.name}.</span>}</td></tr> : null}</Fragment>; })}</tbody></table></div>
      : <p className="text-sm text-foreground-500">{q ? "Nothing matches the search." : `No ${section.label.toLowerCase()} yet: use ${section.id === "forms" ? "Create form" : "New"} to make the first one.`}</p>;
  };

  const body = () => {
    if (!data) return error ? null : <LoadingState variant="table" columns={4} label="Loading Document Studio" />;
    // CERT-PICK (owner 2026-12-29: "we already have certificates created, use those templates, no need for wizard, give user templates to pick"):
    // Certificates shows the certificate designs SLIT already has (the same list as Templates): edit one, make it the default, or copy one as a new design.
    // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificates are made from the existing certificate designs; display only.
    if (section.id === "certificates") return <CertificateTemplatesCard />;
    if (section.kinds) return <Card className="p-5"><div className="mb-3 flex flex-wrap items-center gap-3">
      <h2 className="flex-1 font-heading text-base font-bold text-foreground-950">{section.label}</h2>
      <input type="search" className="w-56 rounded-md border border-background-300 px-3 py-1.5 text-sm" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
      {/* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */}
      <NewMenu kinds={section.kinds} label={section.id === "forms" ? "Create form" : "New"}
        onBlankForm={section.id === "forms" ? () => { setFormName(""); setFormCreateError(""); setFormCreate("blank"); } : undefined}
        onImportForm={section.id === "forms" ? () => { setFormName(""); setFormCreateError(""); setFormCreate("import"); } : undefined}
        onWizard={() => (section.kinds!.every((k) => !k.endsWith("_template") && k !== "brand_kit") ? setPartWizard(section.kinds!.includes("letterhead") ? ["letterhead"] : section.kinds!) : section.kinds!.includes("brand_kit") ? setKitWizard(true) : section.kinds!.length === 1 && ["document_template", "form_template", "email_template"].includes(section.kinds![0]) ? (setCertWizard(section.only === "certificates"), setWizard(section.kinds![0] as "document_template")) : setCreating(true))} onUpload={(k) => setUploading(k)} />
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
      {section.id === "documents" ? <Button size="sm" variant="outline" icon="ri-file-upload-line" title="Bring a Word or PDF file in as a draft document" onClick={() => setImporting(true)} data-testid="studio-import-file">Import a file</Button> : null}
</div>
      {/* FORMS-TIDY: no help box on Forms (Create form says what each choice does) */}
      {section.id === "forms" ? null : <div className="mb-3"><HowTo testId="studio-list-help" items={[
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "In use", does: "The approved version documents use now. It changes only when a new version is approved." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "Latest", does: "A newer draft or a version waiting for approval, if there is one (on a phone it shows under In use)." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "Status", does: "Draft (never published), Published, Waiting for approval, or locked by the person editing it." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: "Default", does: "The one Document Studio fills in by itself for its kind (one-click letterhead, new templates, Logi). Open a published one and press Make default. The website logo and documents already made stay as they are." },
        { name: "Tap a row", does: "Opens it: press Edit, change it, then Save and publish; the Versions tab lists every version." },
        // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
        { name: section.id === "forms" ? "Create form" : "New", does: section.id === "forms" ? "Create an interactive form or import questions from a PDF or Word file. Open an existing form to edit its next version." : "Makes a separate new one (its own versions start again: a draft 0.1.0.1, then 1.0.0.0 when approved). To get a new version of an existing one, open it and check it out instead." }]} /></div>}{list(section.kinds, section.only)}
      {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, under the Forms table; each is made as a draft. */}
      {section.id === "forms" ? <FormsNeeded items={items} connections={connections} query={query} audience={formAudience} making={makingCatalogue} busy={retiring} onDelete={remove} onEdit={(id) => { setEditFirst(id); openAt(id); }} onCreate={(f) => { setMakingCatalogue(f.name); setFlowNotice("");
        void createCatalogueForm(f, versions).then(async (r) => { await load(); setEditFirst(r.item); openAt(r.item); setFlowNotice(`“${f.name}” is open: the AI is writing the full form (questions, wording, declaration and signature). Check it, then Save and publish.`); },
          (e: unknown) => setFlowNotice(e instanceof Error ? e.message : "The form could not be created.")).finally(() => setMakingCatalogue("")); }} /> : null}</Card>;
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    if (section.id === "approvals") return <Card className="p-5"><h2 className="mb-3 font-heading text-base font-bold">Pending approvals</h2>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {waiting.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="studio-approvals">{waiting.map((v) => { const it = items.find((i) => i.id === v.item_id);
        return <li key={v.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm"><span className="flex-1"><strong>{it?.name}</strong> <span className="text-foreground-500">{it ? KIND_LABEL[it.kind].one : ""}</span> <span className="font-mono">{numberOf(v)}</span><span className="block text-foreground-600">“{v.change_note}” by {who(v.created_by)} · {when(v.created_at)}</span></span>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <Button size="sm" variant="outline" onClick={() => set("open", v.item_id)}>Review</Button></li>; })}</ul> : <p className="text-sm text-foreground-500">Nothing is waiting for approval.</p>}</Card>;
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): the four areas of Document Studio and the Defaults screen; display and steps the server enforces.
    if (section.id === "defaults") {
      const LEVELS = { organisation: "Whole organisation", department: "Department", document_type: "Document type" } as const;
      const rows = [...defaults].sort((a, b) => KIND_LABEL[a.slot].one.localeCompare(KIND_LABEL[b.slot].one) || a.level.localeCompare(b.level) || a.scope.localeCompare(b.scope));
      // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
      return <Card className="space-y-3 p-5"><div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 font-heading text-base font-bold">Defaults</h2>
        {/* // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
        <Button size="sm" icon="ri-guide-line" title="Step by step: pick the replacement, see what it affects, approve it all together" onClick={() => setDefaultWizard(true)} data-testid="studio-change-default">Change a default</Button></div>
        {flowNotice ? <p role="status" className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="studio-flow-notice">{flowNotice}</p> : null}
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        <HowTo testId="studio-defaults-help" items={[
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          { name: "What a default is", does: "The logo, header, footer, letterhead, language and so on that documents use when they say Use the default." },
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          { name: "Three levels", does: "The whole organisation, a department, or a document type. The most specific one wins: a document type default beats a department default, which beats the organisation default." },
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          { name: "Set or change one", does: "Open a published item, go to Relationships and press Make default. Documents already using another default are shown first and are updated together when you approve." },
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          { name: "Documents already made", does: "They never change. Only new versions of your documents follow a new default." }]} />
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        {rows.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-defaults">
          {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
          <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Kind</th><th className="px-3 py-2">Applies to</th><th className="px-3 py-2">Default</th><th className="px-3 py-2">Version in use</th></tr></thead>
          <tbody className="divide-y divide-background-200">{rows.map((d) => { const cur = currentOf(of(d.item_id));
            // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
            return <tr key={d.slot + d.level + d.scope} className="cursor-pointer hover:bg-background-50" onClick={() => set("open", d.item_id)} data-testid="studio-default-row">
              <td className="px-3 py-2">{KIND_LABEL[d.slot].one}</td><td className="px-3 py-2">{LEVELS[d.level]}{d.scope ? `: ${d.scope}` : ""}</td>
              <td className="px-3 py-2 font-medium text-foreground-900">{itemName(d.item_id)}</td><td className="px-3 py-2 font-mono">{cur ? numberOf(cur) : "—"}</td></tr>; })}</tbody></table></div>
          // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
          : <p className="text-sm text-foreground-500" data-testid="studio-defaults-none">No defaults yet. Open a published logo, header, footer or letterhead and press Make default.</p>}
      </Card>;
    }
    if (section.id === "changes") return <StudioChangeLog items={items} versions={versions} people={people} onOpen={(id) => set("open", id)} />;
    if (section.id === "register") return <DocumentsRegister onStudio={() => set("s", "issued")} />;
    // rule-policy: technical policies-needed 2026-12-28 owner (POLICIES-NEEDED): the Policies tab and the document wizard routes; display only, the server checks every step.
    if (section.id === "needed") return <Card className="space-y-3 p-5">{flowNotice ? <p role="status" className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="policy-done">{flowNotice}</p> : null}<PoliciesNeeded audience={formAudience} versions={versions} onOpen={(id) => set("open", id)} items={items} table={list(["policy"])} query={query} onQuery={setQuery} making={makingPolicy} onMake={askPolicy} /></Card>;
    if (section.id === "regulations") return <StudioRegister items={items} docTypes={[...new Set(items.map((i) => i.doc_type ?? "").filter(Boolean))].sort()} />;
    if (section.id === "library") return <StudioLibrary at={params.get("a") ?? "all"} onAt={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set("a", id); return n; })}
      items={items} versions={versions} me={me} who={who} onOpen={(id) => set("open", id)} onEdit={(id) => { setEditFirst(id); set("open", id); }}
      onAdd={(k) => (k.length === 1 && k[0].endsWith("_template") ? setWizard(k[0] as "form_template") : setPartWizard(k.filter((x) => !x.endsWith("_template"))))} onUpload={(k) => setUploading(k)}
      onAi={(k) => (k.length === 1 && k[0].endsWith("_template") ? setWizard(k[0] as "form_template") : setPartWizard(k.filter((x) => !x.endsWith("_template"))))} />;
    if (section.id === "workflows") return <WorkflowConnections items={items} versions={versions} onOpen={openAt} onChanged={load} />;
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
    const START: Array<[string, string, string, string]> = [["documents", "A document", "ri-file-text-line", "A letter, agreement or offer"], ["forms", "A form", "ri-survey-line", "Questions people fill in"], ["emails", "An email", "ri-mail-line", "A message sent by the system"],
      // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
      ["kits", "A brand kit", "ri-palette-fill", "Logo, colours, letterhead"], ["policies", "A policy", "ri-shield-check-line", "Approved wording to reuse"]];
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
    const drafts = items.filter((i) => i.status === "active" && !i.checked_out_by && latestOf(i.id)?.state === "draft");
    return <div className="space-y-4" data-testid="studio-overview">
      {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): the four areas of Document Studio and the Defaults screen; display and steps the server enforces. */}
      <Card className="p-5"><h2 className="mb-3 font-heading text-base font-bold">Create new</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="studio-create-new">{START.map(([id, label, icon, hint]) => <button key={id} type="button" onClick={() => { if (id === "documents" || id === "forms" || id === "emails") setWizard(id === "documents" ? "document_template" : id === "forms" ? "form_template" : "email_template"); else if (id === "kits") setKitWizard(true); else if (id === "policies") set("s", "needed"); else { set("s", id); setCreating(true); } }} data-testid={`studio-start-${id}`}
          className="rounded-lg border border-background-300 bg-white p-4 text-left hover:border-primary-500 hover:bg-primary-50"><i className={`${icon} text-2xl text-primary-600`} aria-hidden="true" /><span className="mt-1 block font-semibold text-foreground-900">{label}</span><span className="block text-xs text-foreground-600">{hint}</span></button>)}</div></Card>
      {/* // rule-policy: technical studio-needs-review 2026-12-26 owner (STUDIO-NEEDS-REVIEW): wording that relies on changed wording is flagged for review, with a Still correct confirmation (fixed rule STUDIO-NEEDS-REVIEW); display and steps the server enforces. */}
      {toReview.length ? <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">Wording that needs review</h2>
        <p className="mb-2 text-sm text-foreground-600">Each of these relies on a policy, clause or declaration that has changed. They were not updated automatically: open one, read it against the new version, then confirm it is still correct or edit it.</p>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-to-review">{toReview.map((r) => <li key={r.item} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <span className="text-xs text-foreground-500">{KIND_LABEL[r.kind].one}</span><button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => set("open", r.item)}>{r.name}</button>
          <span className="text-xs text-foreground-600">because {r.because.map((b) => `${b.name} changed (${b.on} → ${b.now})`).join("; ")}</span></li>)}</ul></Card> : null}
      {attention.length ? <Card className="p-5" ><h2 className="mb-2 font-heading text-base font-bold">Changes needing attention</h2>
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        <p className="mb-2 text-sm text-foreground-600">These use an older version of something that has since been approved. Open one to update everything connected to it together.</p>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-attention">{attention.map((a) => <li key={a.item} className="flex flex-wrap items-center gap-3 px-3 py-2">
          <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => set("open", a.item)}>{a.name}</button><span className="text-xs text-foreground-500">{KIND_LABEL[a.kind].one}</span>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{a.updates} connected to update</span></li>)}</ul></Card> : null}
      {reviews.length ? <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">Compliance reviews to finish</h2>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-reviews">{reviews.map((a) => <li key={a.item} className="flex flex-wrap items-center gap-3 px-3 py-2">
          <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => set("open", a.item)}>{a.name}</button><span className="text-xs text-foreground-500">{KIND_LABEL[a.kind].one}</span>
          {/* // rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the register and the compliance review as the server enforces them (fixed rules STUDIO-COMPLIANCE); no configurable value. */}
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{a.open} requirement{a.open === 1 ? "" : "s"} to decide</span></li>)}</ul></Card> : null}
      {drafts.length ? <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">Continue drafts</h2><ul className="space-y-1 text-sm" data-testid="studio-drafts">{drafts.slice(0, 12).map((i) => <li key={i.id}><button type="button" className="text-primary-700 hover:underline" onClick={() => set("open", i.id)}>{i.name}</button> <span className="text-foreground-500">{KIND_LABEL[i.kind].one} · {when(latestOf(i.id)?.created_at ?? null)}</span></li>)}</ul></Card> : null}
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Components", active.length, "ri-stack-line"], ["Published versions", versions.filter((v) => v.state === "published").length, "ri-checkbox-circle-line"], ["Waiting for approval", waiting.length, "ri-time-line"], ["You are editing", mineOut.length, "ri-edit-line"]].map(([label, n, icon]) =>
        <Card key={label as string} className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500"><i className={`${icon as string} mr-1`} aria-hidden="true" />{label}</p><p className="mt-1 text-2xl font-bold text-foreground-950">{n as number}</p></Card>)}</div>
      <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">How it works</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground-700">
          <li>Make each piece once in the Component library: the logo, header, footer, letterhead, policies and clauses.</li>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <li>Each piece has its own version of four digits: the 1st moves when the piece itself changes, the 2nd when something it uses directly changes, the 3rd when something further down changes, and the 4th counts drafts (0.1.0.1, 0.1.0.2 …).</li>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <li>Send it for approval. Approving publishes it (1.0.0.0, then 1.0.1.0 for a correction, 1.1.0.0 for an update, 2.0.0.0 for a big change).</li>
          <li>A letterhead links exact published versions of the logo, header and footer. Where used shows every place a piece is used.</li>
          <li>Published versions never change, and nothing is ever deleted. Restore makes a new version from an old one.</li>
        </ol></Card>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {mineOut.length ? <Card className="p-5"><h2 className="mb-2 font-heading text-base font-bold">You are editing</h2><ul className="space-y-1 text-sm">{mineOut.map((i) => <li key={i.id}><button type="button" className="text-primary-700 hover:underline" onClick={() => set("open", i.id)}>{i.name}</button> <span className="text-foreground-500">since {when(i.checked_out_at)}</span></li>)}</ul></Card> : null}
    </div>;
  };

  return <div>
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    <PageHeader title={section.id === "overview" ? "Document Studio" : `Document Studio › ${section.label}`} description={section.id === "overview" ? "Set up your brand once, write your documents, and let every document follow approved changes. Nothing changes a document already made." : undefined} />
    {error ? <p role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error}</p> : null}
    {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
    {flowNotice && section.id !== "defaults" ? <p role="status" className="mb-4 flex items-start gap-2 rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="studio-flow-notice"><span className="flex-1">{flowNotice}</span><button type="button" className="text-xs underline" onClick={() => setFlowNotice("")}>Close</button></p> : null}
    {nav}
    {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
    <StudioSharedContext.Provider value={{ defaults, department: "", docType: "" }}>
    <div className="min-w-0">{body()}</div>
    {open && data ? <StudioItemDrawer key={open.id} item={open} startEditing={editFirst === open.id} items={items} versions={versions} people={people} me={me} onClose={() => { setEditFirst(""); set("open", null); }} onChanged={load} onOpen={openAt} versionId={params.get("v")} onVersion={(v) => openAt(open.id, v)} onNotice={setFlowNotice} /> : null}
    {formCreate && data ? <Modal open title={formCreate === "import" ? "Import an existing form" : "Create interactive form"} width="max-w-lg" onClose={() => { if (!makingForm) setFormCreate(null); }}>
      <form className="space-y-4 py-2" data-testid="fill-in-create-drawer" onSubmit={(e) => {
        // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): existing fill-in form creation limits and draft editor; presentation only.
        e.preventDefault(); const name = formName.trim(); if (name.length < 2 || makingForm) return;
        setMakingForm(true); setFormCreateError("");
        void studio<{ item: string }>("create", { kind: "form_template", name, description: "A form people fill in from their workspace.", content: { title: name, form: formCreate === "blank" ? questionsFromLines(name, formAsks.split("\n"), versions) : { removed: [], changed: {}, added: [] }, form_kind: "custom_form", blocks: [], variables: [] } })
          .then(async (r) => { setFormCreate(null); setFormName(""); setFormAsks(""); await load(); setEditFirst(r.item); openAt(r.item); }, (er: unknown) => setFormCreateError(er instanceof Error ? er.message : "The form could not be made.")).finally(() => setMakingForm(false));
      }}>
        {formCreateError ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{formCreateError}</p> : null}
        <label className="block text-sm font-medium text-foreground-800">Form name
          {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): existing fill-in form creation limits and draft editor; presentation only. */}
          <input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" placeholder="e.g. Student leave application" maxLength={120} value={formName} disabled={makingForm} onChange={(e) => setFormName(e.target.value)} data-testid="fill-in-name" />
        </label>
        {/* // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value. */}
        {formCreate === "blank" ? <label className="block text-sm font-medium text-foreground-800">What must this form ask? One question a line
          <textarea className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" rows={7} maxLength={6000} value={formAsks} disabled={makingForm} onChange={(e) => setFormAsks(e.target.value)} data-testid="fill-in-asks"
            placeholder={"Reason for the request (long)\nFirst day away (date)\nHave you told your trainer? (yes/no)\nType of leave: Medical, Family, Other\nSupporting document (file)"} />
          <span className="mt-1 block text-xs font-normal text-foreground-600">End a line with (date), (number), (yes/no), (long), (file) or (signature) to set the kind of answer; write choices after a colon, separated by commas. The form is created with these questions; you can change any of them in the Form Builder. Leave it empty to add the questions there.</span>
        </label> : null}
        <p className="text-sm text-foreground-600">{formCreate === "import" ? "Next, upload a PDF or Word file in the Form Builder. Check the extracted questions before publishing." : "Next, the Form Builder opens with your questions. Choose who can fill it in when you publish."}</p>
        {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): existing fill-in form creation limits and draft editor; presentation only. */}
        <button type="submit" className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50" disabled={makingForm || formName.trim().length < 2} title={formName.trim().length < 2 ? "Give it a name first" : undefined} data-testid="fill-in-new">{makingForm ? "Creating…" : "Open Form Builder"}</button>
      </form>
    </Modal> : null}
    {/* // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value. */}
    {/* VARIABLES-FIRST (owner 2027-01-02: "ask first variables in policy and form and then create full policy and form") */}
    {/* // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value. */}
    {policyAsk ? <Modal open title={`New policy: ${policyAsk.name}`} width="max-w-2xl" onClose={() => setPolicyAsk(null)}>
      <div className="space-y-4 py-2" data-testid="policy-ask-drawer">
        {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
        {policyAsk.state === "asking" ? <p role="status" className="rounded-md border border-background-200 p-4 text-sm text-foreground-700" data-testid="policy-ask-busy"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />The AI is choosing the college rules this policy relies on…</p> : <>
          {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
          <p className="text-sm text-foreground-700" data-testid="policy-ask-note">{policyAsk.state === "failed" ? "The AI could not suggest the rules just now. Choose them yourself below, or continue without any."
            /* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */
            : policyAsk.rules.length ? "The AI chose these college rules for this policy, each with the value the college works to now. Untick any that do not belong, or add another. The policy is then written with them."
            /* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */
            : "The AI found no college rule this policy relies on. Add one below if it should state one; the policy is then written."}</p>
          <RulePicker plain value={policyAsk.rules} onChange={(rules) => setPolicyAsk({ ...policyAsk, rules })} />
          {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
          <p className="text-xs text-foreground-600">A value is changed on Compliance, Rules; every policy that uses it then prints the new value.</p>
          {/* // rule-policy: technical variables-ai 2027-01-02 owner (VARIABLES-AI): the AI suggests a new policy's variables, a person changes them, the policy is made with them; the server checks and keeps them; no configurable value. */}
          <button type="button" className="min-h-[44px] rounded-md bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700" data-testid="policy-ask-write" onClick={() => { const n = policyAsk.name, keys = policyAsk.rules; setPolicyAsk(null); setMakingPolicy(n); setFlowNotice("");
          // rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
          void createPolicy(n, keys).then(async ({ item: id, prepared }) => { await load(); setEditFirst(id); openAt(id); setFlowNotice(prepared ? `“${n}” is made as a draft from its prepared wording: read it, change anything to fit the college, then press Save and publish so forms can include it.` : `“${n}” is written by the AI as a draft: read it, change anything, then press Save and publish so forms can include it.`); },
          // rule-policy: technical policy-ai-create 2026-12-29 owner (POLICY-AI-CREATE): the AI writes a new policy as a draft; a person publishes it; display and steps only.
          (e: unknown) => setFlowNotice(e instanceof Error ? e.message : "The policy could not be written.")).finally(() => setMakingPolicy("")); }}>Create the policy</button>
        </>}
      </div>
    </Modal> : null}
    {creating && section.kinds && data ? <CreateDrawer kinds={section.kinds} items={items} versions={versions} onClose={() => setCreating(false)} onMade={async (id) => { setCreating(false); await load(); set("open", id); }} /> : null}
    {uploading && data ? <UploadNew kinds={uploading} items={items} versions={versions} onClose={() => setUploading(null)} onOpen={(id) => set("open", id)} onMade={async (id) => { setUploading(null); await load(); set("open", id); }} /> : null}
    {/* // rule-policy: technical policies-needed 2026-12-28 owner (POLICIES-NEEDED): the Policies tab and the document wizard routes; display only, the server checks every step. */}
    {partWizard && data ? <ComponentWizard kinds={partWizard} items={items} versions={versions} presetName={policyName || undefined} onClose={() => { setPartWizard(null); setPolicyName(""); }} onMade={async (id) => { const policy = partWizard.includes("policy"); const name = policyName; setPartWizard(null); setPolicyName(""); await load(); if (policy) setFlowNotice(`“${name || "The policy"}” is done: it is in the list below.`); else set("open", id); }} /> : null}
    {/* // rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
    {defaultWizard && data ? <ChangeDefaultWizard items={items} versions={versions} defaults={defaults} onClose={() => setDefaultWizard(false)} onDone={async (said) => { setDefaultWizard(false); setFlowNotice(said); await load(); }} /> : null}
    {importing && data ? <ImportFileWizard versions={versions} onClose={() => setImporting(false)} onMade={async (id) => { setImporting(false); await load(); set("open", id); }} /> : null}
    {kitWizard && data ? <BrandKitWizard items={items} versions={versions} onClose={() => setKitWizard(false)} onMade={async (id) => { setKitWizard(false); await load(); set("open", id); }} /> : null}
    {/* EMAIL-WIZARD (owner 2026-12-29): an email has its own wizard, not the document / form one */}
    {wizard === "email_template" && data ? <EmailWizard items={items} onClose={() => setWizard(null)} onMade={async (id) => { setWizard(null); await load(); set("open", id); }} /> : null}
    {wizard && wizard !== "email_template" && data ? <DocumentWizard certificate={certWizard} kind={wizard} items={items} versions={versions} onClose={() => setWizard(null)} onMade={async (id) => { setWizard(null); await load(); set("open", id); }} onUpload={() => { setWizard(null); setImporting(true); }} /> : null}
    </StudioSharedContext.Provider>
  </div>;
}

/** New component: blank or an independent copy of an existing version; it is made as draft 0.1.0.1. */
function CreateDrawer({ kinds, items, versions, onClose, onMade }: { kinds: StudioKind[]; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> }) {
  const [kind, setKind] = useState<StudioKind>(kinds[0]);
  // NEW-VERSION-FIRST (owner 2026-12-26: "Logo version is remaining same"): when one of this kind already exists, the first choice is
  // a new version of it (1.0.0.0 becomes 1.1.0.0 after approval), not another separate item that starts again at 1.0.0.0.
  const shared = useStudioShared();
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the New drawer (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const targetsOf = (k: StudioKind) => items.filter((i) => i.kind === k && i.status === "active");
  // documents, policies and clauses are usually different items; a logo, colours, a font, a header or a letterhead is usually one that improves
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the New drawer (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const firstTarget = (k: StudioKind) => { if (TEMPLATE_KINDS.includes(k) || k === "policy" || k === "clause" || k === "image" || k === "signature") return ""; const t = targetsOf(k); return (t.find((i) => i.id === defaultOf(shared.defaults, k)) ?? t[0])?.id ?? ""; };
  const latestContent = (id: string, k: StudioKind) => versions.filter((v) => v.item_id === id).sort(byNumber)[0]?.content ?? blankContent(k);
  const [how, setHow] = useState<"version" | "new" | "copy">(() => (firstTarget(kinds[0]) ? "version" : "new"));
  const [target, setTarget] = useState(() => firstTarget(kinds[0]));
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the New drawer (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const [cls, setCls] = useState<ReleaseClass>("minor");
  const [note, setNote] = useState("");
  // what inherits the one picked: each of these gets its own new version in the same approval
  const [follows, setFollows] = useState<Relations | null>(null);
  useEffect(() => {
    setFollows(null);
    if (how !== "version" || !target) return;
    let live = true;
    void studioRel<Relations>("relations", { item: target }).then((r) => { if (live) setFollows(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [how, target]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState<StudioContent>(() => (firstTarget(kinds[0]) ? latestContent(firstTarget(kinds[0]), kinds[0]) : blankContent(kinds[0])));
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const copyable = items.filter((i) => i.kind === kind);
  const fromVersions = (id: string) => versions.filter((v) => v.item_id === id).sort(byNumber);
  const [fromItem, setFromItem] = useState("");
  // STUDIO-DRAFT: Logi drafts the whole document from what is approved; the result opens as a working draft for review
  const canDraft = kind === "document_template" || kind === "email_template" || kind === "form_template";
  const [logi, setLogi] = useState({ purpose: "", docType: "", students: "", busy: false });
  const draftIt = async () => {
    setLogi((l) => ({ ...l, busy: true })); setError("");
    try {
      const r = await createWithLogi({ kind: kind as "document_template", name: name.trim() || logi.docType.trim() || "Logi draft", purpose: logi.purpose.trim(), docType: logi.docType.trim(),
        audience: logi.students ? { student_type: logi.students } : {} }, items, versions, shared.defaults);
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "Logi could not draft it. Please try again."); } finally { setLogi((l) => ({ ...l, busy: false })); }
  };
  // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): the New screen in plain steps, with Save and publish (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
  const make = async (publish = false) => {
    setBusy(true); setError("");
    try {
      const go = async (item: string) => {
        if (!publish) return;
        // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
        try { await studio("submit", { item }); await studio("approve", { item, note: note.trim() }); }
        catch (e) { await onMade(item); throw new Error(`${e instanceof Error ? e.message : "It could not be published."} It is kept as a draft.`); }
        // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step.
        try { const plan = await studioRel<ChangePlan>("impact", { item }); if (plan.items.length && !plan.items.some((x) => x.blocked)) { const p = await studioRel<{ set: string }>("prepare", { item, note: note.trim() }); await studioRel("approve", { set: p.set, note: note.trim() }); } } catch { /* shown on the item as updates waiting */ }
      };
      if (how === "version") {
        // the existing item gets a working copy with this content; it becomes the next version once it is approved
        await studio("checkout", { item: target, class: cls });
        await studio("checkin", { item: target, note: note.trim(), content });
        await go(target);
        await onMade(target);
        return;
      }
      const r = how === "copy" ? await studio<{ item: string }>("copy", { version: from, name, description }) : await studio<{ item: string }>("create", { kind, name, description, content });
      await go(r.item);
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made."); } finally { setBusy(false); }
  };
  return <Modal open title={`New ${kinds.length === 1 ? KIND_LABEL[kinds[0]].one.toLowerCase() : "component"}`} onClose={onClose} width={kinds.some((k) => k.endsWith("_template")) ? "max-w-7xl" : "max-w-4xl"}
    /* // rule-policy: technical studio-simple-flow 2026-12-26 owner (STUDIO-SIMPLE-FLOW): Edit, then Save and publish; plain words on Document Studio screens (fixed rule STUDIO-SIMPLE-FLOW); the server still makes and checks every step. */
    footer={<><Button size="sm" variant="outline" disabled={busy || (how === "version" ? !target || note.trim().length < 3 : name.trim().length < 2 || (how === "copy" && !from))} title="Keeps it as a draft: publish it later, or send it to someone else to approve" onClick={() => void make(false)} data-testid="studio-create">{busy ? "Saving…" : "Save as a draft"}</Button>
      <Button size="sm" icon="ri-check-double-line" disabled={busy || (how === "version" ? !target || note.trim().length < 3 : name.trim().length < 2 || (how === "copy" && !from))} title={how === "version" ? (!target ? "Pick which one gets the new version" : note.trim().length < 3 ? "Say what changed first" : "Saves it and makes it the version in use") : name.trim().length < 2 ? "Give it a name first" : how === "copy" && !from ? "Pick the version to copy" : "Makes it and puts it in use straight away"} onClick={() => void make(true)} data-testid="studio-create-publish">{busy ? "Publishing…" : "Save and publish"}</Button></>}>
    <div className="space-y-4" data-testid="studio-create-drawer">
      {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
      {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; display and steps the server enforces); no configurable value. */}
      {canDraft ? <section className="space-y-2 rounded-lg border border-purple-200 bg-purple-50/60 p-3" data-testid="studio-logi-draft">
        <p className="flex items-center gap-2 text-sm font-semibold text-purple-950"><i className="ri-sparkling-2-line" aria-hidden="true" />Create with Logi</p>
        {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
        <p className="text-xs text-purple-900">Say what you need. Logi drafts the whole {KIND_LABEL[kind].one.toLowerCase().replace(" template", "")} using your default letterhead and language, your approved policies and clauses (linked, never reworded), the variables it needs, and the requirements your Regulatory Register lists. It opens as a draft for you to review; nothing is published.</p>
        {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
        <textarea className="block w-full rounded-md border border-background-300 px-3 py-2 text-sm" rows={2} maxLength={1500} value={logi.purpose} placeholder="e.g. Create a Letter of Offer for an international student" onChange={(e) => setLogi({ ...logi, purpose: e.target.value })} data-testid="studio-logi-purpose" />
        <div className="grid gap-2 sm:grid-cols-[1fr_14rem_auto]">
          {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
          <input className="rounded-md border border-background-300 px-3 py-2 text-sm" value={logi.docType} maxLength={80} placeholder="Document type, e.g. Letter of Offer" onChange={(e) => setLogi({ ...logi, docType: e.target.value })} aria-label="Document type" data-testid="studio-logi-doctype" />
          <select className="rounded-md border border-background-300 px-3 py-2 text-sm" value={logi.students} onChange={(e) => setLogi({ ...logi, students: e.target.value })} aria-label="Who it is for" data-testid="studio-logi-students"><option value="">For: not about students</option><option value="international">For overseas students</option><option value="domestic">For domestic students</option></select>
          {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
          <Button icon="ri-sparkling-2-line" disabled={logi.busy || busy || logi.purpose.trim().length < 10 || logi.docType.trim().length < 2} title={logi.purpose.trim().length < 10 ? "Say what the document is for first" : logi.docType.trim().length < 2 ? "Name the document type (it picks the defaults and the requirements)" : undefined} onClick={() => void draftIt()} data-testid="studio-logi-go">{logi.busy ? "Logi is drafting…" : "Draft it with Logi"}</Button>
        </div>
        {/* // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Create with Logi (a proposal for review; fixed rules STUDIO-DRAFT); no configurable value. */}
        <p className="text-[11px] text-purple-900">Only your organisation's public name and codes, your instruction, variable names and approved wording go to the AI. No student or staff details.</p>
      </section> : null}
      {canDraft ? <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Or make it yourself</p> : null}
      {kinds.length > 1 ? <div className="flex flex-wrap gap-2">{kinds.map((k) => <button key={k} type="button" onClick={() => { const t = firstTarget(k); setKind(k); setTarget(t); setHow(t ? "version" : "new"); setContent(t ? latestContent(t, k) : blankContent(k)); setFromItem(""); setFrom(""); }} data-testid="studio-create-kind"
        className={`rounded-md border px-3 py-1.5 text-sm ${k === kind ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`}><i className={`${KIND_LABEL[k].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[k].one}</button>)}</div> : null}
      <div className="flex flex-wrap gap-2">{([["version", "Update one I have"], ["new", "Make a new one"], ["copy", "Copy one"]] as const).map(([h, label]) => <button key={h} type="button" disabled={h !== "new" && !copyable.length} title={h !== "new" && !copyable.length ? `There is no ${KIND_LABEL[kind].one.toLowerCase()} yet` : h === "version" ? "Keeps one item and moves its version number on, e.g. 1.0.0.0 to 1.1.0.0" : h === "new" ? "A different item with its own versions, starting at 1.0.0.0" : undefined}
        onClick={() => { setHow(h); if (h === "version") { const t = target || firstTarget(kind); setTarget(t); setContent(t ? latestContent(t, kind) : blankContent(kind)); } else if (how === "version") setContent(blankContent(kind)); }}
        /* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */
        className={`rounded-md border px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${how === h ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`} data-testid={`studio-create-${h}`}>{label}</button>)}</div>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): a change to an existing item is offered as its next version first (fixed rule NEW-VERSION-FIRST); display and steps the server enforces. */}
      {how === "version" ? <div className="space-y-2 rounded-md border border-primary-200 bg-primary-50/50 p-3" data-testid="studio-version-box">
        <p className="text-xs text-foreground-700">It keeps its name and its place in every document; its version number moves on.</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-sm font-medium text-foreground-800">Which one<select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={target} onChange={(e) => { setTarget(e.target.value); setContent(latestContent(e.target.value, kind)); }} data-testid="studio-version-target">
            {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the New drawer (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
            {targetsOf(kind).map((i) => { const v = versionInUse(versions, i.id); return <option key={i.id} value={i.id}>{i.name}{v ? ` (now ${numberOf(v)})` : ""}{i.id === defaultOf(shared.defaults, kind) ? " · default" : ""}</option>; })}</select></label>

          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the New drawer (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
          <label className="text-sm font-medium text-foreground-800">What changed<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={note} maxLength={500} placeholder="e.g. New logo artwork" onChange={(e) => setNote(e.target.value)} data-testid="studio-version-note" /></label>
        </div>
        {follows && follows.used_by.some((x) => x.current) ? <div className="rounded-md border border-background-200 bg-white p-2 text-xs" data-testid="studio-version-follows">
          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): next version and dependents update on Document Studio screens (fixed rules NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
          {follows.used_by.filter((x) => x.current && x.mode !== "pin").length ? <><p className="font-semibold text-foreground-900">When this is approved, these update with it (each gets its own new version, in the same approval):</p>
            <ul className="mt-1 space-y-0.5">{follows.used_by.filter((x) => x.current && x.mode !== "pin").map((x) => <li key={x.item} className="flex flex-wrap gap-x-2"><span className="text-foreground-500">{KIND_LABEL[x.kind].one}</span><span className="font-medium">{x.name}</span><span className="font-mono">now {x.number}</span></li>)}</ul></>
            : null}
          {follows.used_by.some((x) => x.current && x.mode === "pin") ? <p className="mt-1 text-amber-800">Kept on their fixed version (not updated): {follows.used_by.filter((x) => x.current && x.mode === "pin").map((x) => x.name).join(", ")}.</p> : null}
        </div> : null}
      </div> : null}
      <div className={how === "version" ? "hidden" : "grid gap-2 sm:grid-cols-2"}>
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
      </div> : <StudioContentEditor key={how === "version" ? target : "new"} kind={kind} value={content} onChange={setContent} items={items} versions={versions} onError={setError} onName={(n) => { if (!name.trim()) setName(n); if (how === "version" && !note.trim()) setNote(`New design: ${n}`.slice(0, 500)); }} />}
    </div>
  </Modal>;
}
