// DOCUMENT-STUDIO stage 1: the content of each component kind, editable (working copy) or read-only (a version), and the letterhead preview.
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): what each component kind holds and how it is shown; display only.
import { useEffect, useState } from "react";
import RichTextEditor from "@/pages/admin/components/RichTextEditor";
import { useLogiPlace, useLogiTextDesign } from "@/lib/designChat";
import LogiDesignSign from "@/components/assistant/LogiDesignSign";
import { signingAction } from "@/lib/signingApi";
import { headerLogo } from "@/lib/studioApi";
import { relation } from "@/lib/studioRecords";
import StudioAiHelp from "./StudioAiHelp";
import type { LogoAnswers } from "@/lib/studioAi";
import { useStudioShared } from "@/lib/studioContext";
import TemplateEditor from "./TemplateEditor";
import type { TemplateContent } from "@/lib/studioTemplates";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import {
  DEFAULT_PAGE, HTML_KINDS, KIND_LABEL, PICTURE_KINDS, PICTURE_TYPES, REF_MODE_LABEL, byNumber, versionInUse, defaultOf, numberOf, pictureUrl, uploadPicture,
  type PageSettings, type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

const FIELD = "block w-full rounded-md border border-background-300 px-3 py-2 text-sm disabled:bg-background-50";
const isRef = (x: unknown): x is Ref => Boolean(x && typeof x === "object" && "item" in (x as object) && "version" in (x as object));

/** A picture from the Studio bucket (signed link, loaded when shown). */
export function Picture({ path, alt, className }: { path: string; alt: string; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => { let live = true; void pictureUrl(path).then((u) => { if (live) setUrl(u); }).catch(() => undefined); return () => { live = false; }; }, [path]);
  return url ? <img src={url} alt={alt} className={className} /> : <span className={`inline-block animate-pulse rounded bg-background-100 ${className ?? "h-12 w-24"}`} />;
}

/**
 * Picks a component of the given kind and how the link follows it (STUDIO-RELATIONS): the default of its kind, the selected item's
 * newest approved version, or one pinned version. The saved link always holds the exact version in use.
 */
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; no configurable value.
export function RefPicker({ label, kind, value, onChange, items, versions, disabled, optional }: {
  label: string; kind: StudioKind; value?: Ref; onChange: (r: Ref | undefined) => void; items: StudioItem[]; versions: StudioVersion[]; disabled?: boolean; optional?: boolean;
}) {
  const shared = useStudioShared();
  const choices = items.filter((i) => i.kind === kind && (i.status === "active" || i.id === value?.item));
  const published = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber);
  const fallbackId = defaultOf(shared.defaults, kind, shared.department, shared.docType);
  const fallback = fallbackId && published(fallbackId).length ? items.find((i) => i.id === fallbackId) : undefined;
  const item = value?.item ?? "";
  const mode = value?.mode ?? "follow";
  const used = value ? versions.find((v) => v.id === value.version) : undefined;
  const pick = (id: string) => {
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
    if (id === "__default") { if (fallback) onChange({ item: fallback.id, version: published(fallback.id)[0].id, mode: "inherit" }); return; }
    const top = published(id)[0];
    onChange(id && top ? { item: id, version: top.id, mode: "follow" } : undefined);
  };
  return <div>
    <p className="mb-1 text-sm font-medium text-foreground-800">{label}{optional ? <span className="font-normal text-foreground-500"> (optional)</span> : null}</p>
    <div className="grid grid-cols-[1fr_11rem] gap-2">
      {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
      <select className={FIELD} value={mode === "inherit" ? "__default" : item} disabled={disabled} aria-label={`${label}: component`} data-testid={`studio-ref-${label.toLowerCase()}`}
        title={REF_MODE_LABEL[mode].hint} onChange={(e) => pick(e.target.value)}>
        <option value="">{optional ? "None" : "Pick one…"}</option>
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        {fallback || mode === "inherit" ? <option value="__default">Use the default{fallback ? ` (${fallback.name})` : ""}</option> : null}
        {choices.map((i) => <option key={i.id} value={i.id} disabled={!published(i.id).length}>{i.name}{published(i.id).length ? "" : " (not published yet)"}</option>)}
      </select>
      <select className={FIELD} value={mode === "pin" ? value?.version ?? "" : "latest"} disabled={disabled || !item || mode === "inherit"} aria-label={`${label}: version`} data-testid={`studio-ref-${label.toLowerCase()}-version`}
        title={mode === "pin" ? REF_MODE_LABEL.pin.hint : REF_MODE_LABEL.follow.hint}
        onChange={(e) => { const top = published(item)[0]; onChange(e.target.value === "latest" ? { item, version: top.id, mode: "follow" } : { item, version: e.target.value, mode: "pin" }); }}>
        {!item ? <option value="latest">Version</option> : <>
          {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
          <option value="latest">{mode === "inherit" ? "Follows the default" : "Follows new versions"}{used ? ` (${numberOf(used)})` : ""}</option>
          {published(item).map((v) => <option key={v.id} value={v.id}>Pin {numberOf(v)}</option>)}</>}
      </select>
    </div>
    {!choices.length ? <p className="mt-1 text-xs text-foreground-500">No {KIND_LABEL[kind].many.toLowerCase()} yet: make one first.</p>
      // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
      : !disabled && !value && fallback ? <button type="button" className="mt-1 text-xs text-primary-700 underline" onClick={() => pick("__default")} data-testid={`studio-ref-${label.toLowerCase()}-default`}>Use the default ({fallback.name})</button> : null}
  </div>;
}

function PageEditor({ page, onChange, disabled }: { page: PageSettings; onChange: (p: PageSettings) => void; disabled?: boolean }) {
  const num = (v: string) => Math.max(0, Math.min(100, Number(v) || 0));
  const tick = (label: string, on: boolean, set: (b: boolean) => void) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />{label}</label>;
  const fp = page.first_page ?? { header: true, footer: true }; const lp = page.later_pages ?? { header: true, footer: true }; const nb = page.numbering ?? { show: true, format: "Page {page} of {pages}" };
  return <div className="space-y-3 rounded-md border border-background-200 p-3" data-testid="studio-page">
    <p className="text-sm font-semibold text-foreground-800">Page</p>
    <div className="grid grid-cols-2 gap-2">
      <label className="text-sm">Size<select className={FIELD} value={page.size} disabled={disabled} onChange={(e) => onChange({ ...page, size: e.target.value as PageSettings["size"] })}><option>A4</option><option>Letter</option><option>Legal</option></select></label>
      <label className="text-sm">Orientation<select className={FIELD} value={page.orientation} disabled={disabled} onChange={(e) => onChange({ ...page, orientation: e.target.value as PageSettings["orientation"] })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
    </div>
    <div className="grid grid-cols-4 gap-2">{(["top", "right", "bottom", "left"] as const).map((side) => <label key={side} className="text-xs capitalize text-foreground-700">{side} (mm)
      <input type="number" min={0} max={100} className={FIELD} value={page.margins[side]} disabled={disabled} onChange={(e) => onChange({ ...page, margins: { ...page.margins, [side]: num(e.target.value) } })} /></label>)}</div>
    <div className="grid grid-cols-2 gap-2">
      <label className="text-xs text-foreground-700">Header space (mm)<input type="number" min={0} max={100} className={FIELD} value={page.header_space ?? 8} disabled={disabled} onChange={(e) => onChange({ ...page, header_space: num(e.target.value) })} /></label>
      <label className="text-xs text-foreground-700">Footer space (mm)<input type="number" min={0} max={100} className={FIELD} value={page.footer_space ?? 8} disabled={disabled} onChange={(e) => onChange({ ...page, footer_space: num(e.target.value) })} /></label>
    </div>
    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
      <p className="col-span-2 text-xs font-semibold text-foreground-600">First page</p>
      {tick("Header", fp.header, (b) => onChange({ ...page, first_page: { ...fp, header: b } }))}{tick("Footer", fp.footer, (b) => onChange({ ...page, first_page: { ...fp, footer: b } }))}
      <p className="col-span-2 mt-1 text-xs font-semibold text-foreground-600">Later pages</p>
      {tick("Header", lp.header, (b) => onChange({ ...page, later_pages: { ...lp, header: b } }))}{tick("Footer", lp.footer, (b) => onChange({ ...page, later_pages: { ...lp, footer: b } }))}
    </div>
    <div className="grid grid-cols-[auto_1fr] items-center gap-2">
      {tick("Page numbers", nb.show, (b) => onChange({ ...page, numbering: { ...nb, show: b } }))}
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <input className={FIELD} value={nb.format} disabled={disabled || !nb.show} maxLength={60} onChange={(e) => onChange({ ...page, numbering: { ...nb, format: e.target.value } })} aria-label="Page number wording" />
    </div>
  </div>;
}

/** A header as it prints: the logo it holds on the left, its wording beside it. */
export function HeaderLook({ content, versions }: { content: StudioContent; versions: StudioVersion[] }) {
  const r = headerLogo(content); const file = r ? versions.find((v) => v.id === r.version)?.content.file : undefined;
  return <div className="flex items-start gap-3 text-[11px]">{file ? <Picture path={file.path} alt="Logo" className="h-10 w-auto shrink-0" /> : null}
    {content.file ? <Picture path={content.file.path} alt="Header" className="w-full" /> : <div className="studio-html min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(content.html ?? "") }} />}</div>;
}

/** The letterhead as it prints: logo and header on top, footer at the bottom (each the exact linked version). */
export function LetterheadPreview({ content, versions, body }: { content: StudioContent; versions: StudioVersion[]; /** POLICY-LOOK: the text printed on the letterhead (the full page is shown). */ body?: string }) {
  const v = (r?: Ref) => (r ? versions.find((x) => x.id === r.version) : undefined);
  const hl = headerLogo(v(content.header)?.content);
  const logo = (hl ? v(hl) : undefined)?.content.file ?? v(content.logo)?.content.file; const header = v(content.header)?.content.html; const footer = v(content.footer)?.content.html;
  // an uploaded header or footer is a picture across the page
  const headerPic = v(content.header)?.content.file ?? content.file; const footerPic = v(content.footer)?.content.file;
  const page = content.page ?? DEFAULT_PAGE;
  const colours = isRef(content.colours) ? v(content.colours)?.content.colours : undefined;
  const accent = Array.isArray(colours) ? colours[0]?.hex : undefined;
  return <div className={`mx-auto flex w-full flex-col rounded border border-background-300 bg-white shadow-sm ${body !== undefined ? "min-h-[40rem] max-w-3xl text-[11px]" : "aspect-[210/297] max-w-sm text-[9px]"}`} data-testid="studio-letterhead-preview"
    style={{ padding: body !== undefined ? `${page.margins.top / 2}px ${page.margins.right / 2}px ${page.margins.bottom / 2}px ${page.margins.left / 2}px` : `${page.margins.top / 3}px ${page.margins.right / 3}px ${page.margins.bottom / 3}px ${page.margins.left / 3}px`, borderTop: accent ? `4px solid ${accent}` : undefined }}>
    {headerPic ? <div className="border-b border-background-200 pb-1"><Picture path={headerPic.path} alt="Header" className="w-full" /></div> : <div className="flex items-start gap-2 border-b border-background-200 pb-1">{logo ? <Picture path={logo.path} alt="Logo" className="h-8 w-auto" /> : null}<div className="studio-html min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(header ?? "") }} /></div>}
    {body !== undefined ? <div className="studio-html max-w-none flex-1 py-3 text-sm [&_h1]:mb-2 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-base [&_h2]:font-bold [&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_table]:w-full [&_td]:border [&_td]:border-background-200 [&_td]:p-1 [&_ul]:list-disc [&_ul]:pl-5" dangerouslySetInnerHTML={{ __html: body }} /> : <div className="flex-1 py-2 text-foreground-400">The document body goes here.</div>}
    {footerPic ? <div className="border-t border-background-200 pt-1"><Picture path={footerPic.path} alt="Footer" className="w-full" /></div> : <div className="studio-html border-t border-background-200 pt-1" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(footer ?? "") }} />}
    {page.numbering?.show ? <p className="text-right text-foreground-500">{(page.numbering.format || "Page {page} of {pages}").replace("{page}", "1").replace("{pages}", "2")}</p> : null}
  </div>;
}

/** The editor with the AI help panel above it (STUDIO-AI-HELP) while it can be changed. */
// STUDIO-RELIES-ON (owner 2026-12-26): a policy, clause, declaration or reusable section names the ones it relies on. Each is a
// recorded link, so when one of them gets a new approved version, this one is listed and updated with it.
// rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats.
const RELY_KINDS: StudioKind[] = ["policy", "clause", "declaration", "body"];
interface Relied { item: string; version: string; role: "relies_on" | "includes"; mode: "inherit" | "follow" | "pin" }
export function ReliesOn({ itemId, kind, value, onChange, items, versions, readOnly }: { itemId?: string; kind?: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[]; readOnly?: boolean }) {
  const all = (Array.isArray((value as Record<string, unknown>).parts) ? (value as Record<string, unknown>).parts : []) as Array<Record<string, unknown>>;
  // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats.
  // POLICY-INHERITS (owner 2026-12-28): a policy can include another one; a new approved version of it moves this one's version on
  const mine = all.filter((x) => x.role === "relies_on" || x.role === "includes") as unknown as Relied[];
  const others = all.filter((x) => x.role !== "relies_on" && x.role !== "includes");
  const how = (m: Relied) => `${m.role === "includes" ? "include" : "rely"}${m.mode === "pin" ? "-pin" : ""}`;
  const asHow = (m: Relied, h: string): Relied => ({ ...m, role: h.startsWith("include") ? "includes" : "relies_on", mode: h.endsWith("-pin") ? "pin" : "follow" });
  const put = (next: Relied[]) => { const parts = [...others, ...next]; const c = { ...value } as Record<string, unknown>; if (parts.length) c.parts = parts; else delete c.parts; onChange(c as StudioContent); };
  const published = (id: string) => versionInUse(versions, id);
  // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats.
  const choices = items.filter((i) => RELY_KINDS.includes(i.kind) && i.status === "active" && i.id !== itemId && published(i.id) && !mine.some((m) => m.item === i.id));
  if (readOnly && !mine.length) return null;
  return <div className="rounded-md border border-background-200 bg-background-50 p-3" data-testid="studio-relies-on">
    {/* // rule-policy: technical policy-writer 2026-12-28 owner (POLICY-WRITER): new policies are written by the AI on the letterhead in use and can inherit other policies; display and steps the server checks. */}
    <p className="text-sm font-semibold text-foreground-900">Includes and relies on</p>
    {/* // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats. */}
    <p className="mb-2 text-xs text-foreground-600"><strong>Include its content</strong>: its wording prints here, after this text and in this order, without its letterhead, header or footer; a new approved version of it gives this one a new version. <strong>Needs review</strong>: nothing prints; this one is flagged for a person when it changes. <strong>Fixed version</strong>: it stays on that version until you change it.</p>
    {mine.length ? <ul className="mb-2 space-y-1">{mine.map((m) => { const it = items.find((i) => i.id === m.item); const v = versions.find((x) => x.id === m.version); const newest = published(m.item);
      return <li key={m.item} className="flex flex-wrap items-center gap-2 text-sm" data-testid="studio-relies-row">
        <span className="text-xs text-foreground-500">{it ? KIND_LABEL[it.kind].one : ""}</span><span className="font-medium">{it?.name ?? "Not found"}</span><span className="font-mono text-xs">{v ? numberOf(v) : "—"}</span>
        {newest && v && newest.id !== v.id ? <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900">newest is {numberOf(newest)}</span> : null}
        {/* // rule-policy: technical studio-needs-review 2026-12-26 owner (STUDIO-NEEDS-REVIEW): the Needs review mark and the Still correct confirmation (fixed rule STUDIO-NEEDS-REVIEW); display and steps the server enforces, no configurable value. */}
        {!readOnly && newest && v && newest.id !== v.id ? <button type="button" className="text-xs font-semibold text-primary-700 underline" title="Use this once your wording agrees with the newest version" onClick={() => put(mine.map((x) => (x.item === m.item ? { ...x, version: newest.id } : x)))} data-testid="studio-relies-newest">I have checked it against {numberOf(newest)}</button> : null}
        {readOnly ? <span className="text-xs text-foreground-500">{relation(m)}</span> : <>
          {/* // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats. */}
          <select className="rounded-md border border-background-300 px-2 py-1 text-xs" value={how(m)} aria-label={`How it follows ${it?.name ?? ""}`} onChange={(e) => put(mine.map((x) => (x.item === m.item ? asHow(x, e.target.value) : x)))}>
            <option value="include">Include its content</option><option value="include-pin">Include its content, fixed version</option><option value="rely">Needs review when it changes</option><option value="rely-pin">Relies on it, fixed version</option></select>
          {/* // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats. */}
          {m.role === "includes" && mine.indexOf(m) > 0 ? <button type="button" className="text-xs text-foreground-700 underline" title="Prints it earlier" onClick={() => { const n = [...mine]; const at = n.indexOf(m); [n[at - 1], n[at]] = [n[at], n[at - 1]]; put(n); }} data-testid="studio-relies-up">Move up</button> : null}
          <button type="button" className="text-xs text-red-700 underline" onClick={() => put(mine.filter((x) => x.item !== m.item))} data-testid="studio-relies-remove">Remove</button></>}
      </li>; })}</ul> : <p className="mb-2 text-xs text-foreground-500">Nothing yet.</p>}
    {/* // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats. */}
    {!readOnly ? <select className="block w-full rounded-md border border-background-300 px-3 py-2 text-sm sm:w-96" value="" aria-label="Add something it relies on" disabled={!choices.length || mine.length >= 30}
      /* // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats. */
      onChange={(e) => { const v = published(e.target.value); if (v) put([...mine, { item: e.target.value, version: v.id, role: kind === "policy" ? "includes" : "relies_on", mode: "follow" }]); }} data-testid="studio-relies-add">
      {/* // rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): the Relies on list (fixed rule STUDIO-RELIES-ON); display, and limits the server repeats. */}
      <option value="">{choices.length ? "Add a policy, clause or declaration…" : "Nothing published to pick yet"}</option>
      {RELY_KINDS.map((k) => { const of = choices.filter((c) => c.kind === k); return of.length ? <optgroup key={k} label={KIND_LABEL[k].many ?? KIND_LABEL[k].one}>{of.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup> : null; })}</select> : null}
  </div>;
}

/** Wording printed on the letterhead in use: it takes the letterhead's look, so no design options are offered. */
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
const ON_LETTERHEAD: StudioKind[] = ["policy", "clause", "declaration", "signature_block"];
export default function StudioContentEditor(props: {
  /** The item being edited (the AI Design Assistant records which item a design was used in). */
  itemId?: string;
  kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; readOnly?: boolean; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void; onName?: (name: string) => void;
  /** A new logo: the answers given in the wizard's first step (name, colours, font, picture style). */
  logoAsk?: LogoAnswers;
  /** POLICY-WRITER: the policy wizard has its own AI bar, so the design help is left out. */
  noAiHelp?: boolean;
  /** POLICY-STEPS: only the text editor (the wizard has its own steps for the AI, what it relies on and the variables). */
  bare?: boolean;
}) {
  const { logoAsk, noAiHelp, bare, ...rest } = props;
  if (props.readOnly) return <KindEditor {...rest} />;
  // STUDIO-SIMPLE-FLOW: what you are editing comes first; the design help sits under it
  // LOGO-WIZARD (owner 2026-12-28 "fix clutter in content"): in the logo wizard the picture was set in the Image step, so only the logos to pick show here
  if (logoAsk) return <div className="space-y-3"><StudioAiHelp {...rest} logoAsk={logoAsk} /></div>;
  if (bare) return <KindEditor {...rest} bare />;
  return <div className="space-y-3"><KindEditor {...rest} />{/* EMAIL-SIMPLE: an email shows only its subject and text, no design help */}{noAiHelp || rest.kind === "email_template" || ON_LETTERHEAD.includes(rest.kind) ? null : <StudioAiHelp {...rest} logoAsk={logoAsk} />}</div>;
}

function KindEditor({ itemId, kind, value, onChange, readOnly, items, versions, onError, bare }: {
  bare?: boolean; itemId?: string; kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; readOnly?: boolean; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  // LOGI-DESIGN-MORE: Logi changes the layout of this part's text (headers, footers, wording, clauses…), keeping every detail and variable.
  // LETTERHEAD-ONLY (owner 2026-12-29: "we use same letterhead so can't give design option"): wording printed on the letterhead has no design help
  // rule-policy: technical letterhead-only 2026-12-29 owner (LETTERHEAD-ONLY): policies, clauses and declarations take the letterhead's look; no design options; display only.
  const logiOn = useLogiPlace("studio_content") && !readOnly && HTML_KINDS.includes(kind) && !ON_LETTERHEAD.includes(kind);
  const logi = useLogiTextDesign({
    on: logiOn, label: KIND_LABEL[kind].one, html: value.html ?? "", apply: (html) => onChange({ ...value, html }),
    redesign: (r) => signingAction<{ html: string; prompt?: string }>({ action: "template_design", html: r.html, style: "formal", variant: 0, ask: r.ask, picture: r.picture }),
  });
  if (HTML_KINDS.includes(kind)) {
    const relies = RELY_KINDS.includes(kind) && !bare ? <ReliesOn itemId={itemId} kind={kind} value={value} onChange={onChange} items={items} versions={versions} readOnly={readOnly} /> : null;
    return readOnly ? <div className="space-y-2"><div className="studio-html prose prose-sm max-w-none rounded-md border border-background-200 bg-white p-4" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(value.html ?? "") }} data-testid="studio-html-view" />{relies}</div>
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      : <div className="space-y-2"><RichTextEditor mode="document" value={value.html ?? ""} onChange={(html) => onChange({ ...value, html })} minHeight={kind === "header" || kind === "footer" ? 120 : 260} label={`${KIND_LABEL[kind].one} content`} testId="studio-html-editor" />
        <LogiDesignSign on={logiOn} undo={logi.undo} lastPrompt={logi.lastPrompt} testId="studio-content-logi-sign"
          text={`Tell Logi how this ${KIND_LABEL[kind].one.toLowerCase()} should look, or upload a picture of one you like. It changes the text below; save as usual.`} />
        {/* // rule-policy: technical logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design on this screen (display; design settings only, saved only by the admin); no configurable value. */}
        {/* // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): brand kits on headers and footers, translations, rule conditions, server generation and file import (fixed rules STUDIO-REMAINING); no configurable value. */}
        {relies}
        {kind === "header" || kind === "footer" ? <div className="rounded-md border border-primary-200 bg-primary-50/50 p-3" data-testid="studio-part-kit">
          <RefPicker label="Brand kit" kind="brand_kit" value={isRef((value as Record<string, unknown>).brand_kit) ? (value as Record<string, unknown>).brand_kit as Ref : undefined} items={items} versions={versions} optional
            onChange={(r) => { const next = { ...value } as Record<string, unknown>; if (r) next.brand_kit = r; else delete next.brand_kit; onChange(next as StudioContent); }} />
          {/* // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): Document Studio screens and helpers for the remaining items (fixed rules STUDIO-REMAINING); display and steps the server enforces, no configurable value. */}
          <p className="mt-1 text-xs text-foreground-600">With a brand kit, this {KIND_LABEL[kind].one.toLowerCase()} prints in the kit's text colour and font, and a document without a logo on its letterhead prints the kit's logo. It follows the kit's new approved versions in a reviewed change.</p>
        </div> : null}
</div>;
  }
  if (PICTURE_KINDS.includes(kind)) {
    const pick = async (file?: File) => {
      if (!file) return;
      setUploading(true);
      try { onChange({ ...value, file: await uploadPicture(file) }); } catch (e) { onError(e instanceof Error ? e.message : "The picture could not be uploaded."); } finally { setUploading(false); }
    };
    return <div className="space-y-3">
      {value.file ? <div className="flex items-center gap-4 rounded-md border border-background-200 bg-white p-4"><Picture path={value.file.path} alt={value.file.name} className="max-h-32 w-auto" />
        <span className="text-xs text-foreground-500">{value.file.name} · {Math.max(1, Math.round(value.file.size / 1024))} KB</span></div> : <p className="text-sm text-foreground-500">No picture yet.</p>}
      {!readOnly ? <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-background-400 px-3 py-2 text-sm text-foreground-700 hover:bg-background-50">
        <i className="ri-upload-2-line" aria-hidden="true" />{uploading ? "Uploading…" : value.file ? "Upload a different picture" : "Upload the picture (PNG, JPG or WebP, up to 5 MB)"}
        <input type="file" className="sr-only" accept={Object.keys(PICTURE_TYPES).join(",")} disabled={uploading} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} data-testid="studio-picture-input" /></label> : null}
    </div>;
  }
  if (kind === "brand_colour") {
    const list = Array.isArray(value.colours) ? value.colours : [];
    const set = (next: Array<{ name: string; hex: string }>) => onChange({ ...value, colours: next });
    return <div className="space-y-2" data-testid="studio-colours">
      {list.map((c, i) => <div key={i} className="flex items-center gap-2">
        <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(c.hex) ? c.hex : "#000000"} disabled={readOnly} onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} aria-label={`Colour ${i + 1}`} className="h-9 w-12 rounded border border-background-300" />
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <input className={FIELD} value={c.name} maxLength={40} disabled={readOnly} placeholder="Name, e.g. Primary" onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
        <code className="w-20 text-xs text-foreground-600">{c.hex}</code>
        {!readOnly ? <button type="button" className="text-xs text-red-700 underline" onClick={() => set(list.filter((_, j) => j !== i))}>Remove</button> : null}
      </div>)}
      {!readOnly && list.length < 20 ? <button type="button" className="text-sm text-primary-700 underline" onClick={() => set([...list, { name: "", hex: "#ff6b35" }])} data-testid="studio-colour-add">+ Add a colour</button> : null}
    </div>;
  }
  if (kind === "font") {
    return <div className="grid grid-cols-2 gap-2">
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <label className="text-sm">Font<input className={FIELD} value={value.family ?? ""} maxLength={80} disabled={readOnly} placeholder="e.g. Arimo" onChange={(e) => onChange({ ...value, family: e.target.value })} data-testid="studio-font-family" /></label>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <label className="text-sm">If not available<input className={FIELD} value={value.fallback ?? ""} maxLength={80} disabled={readOnly} placeholder="e.g. Arial, sans-serif" onChange={(e) => onChange({ ...value, fallback: e.target.value })} /></label>
      <p className="col-span-2 text-sm" style={{ fontFamily: `${value.family ?? ""}, ${value.fallback ?? "sans-serif"}` }}>The quick brown fox jumps over the lazy dog.</p>
    </div>;
  }
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  if (kind === "page_layout") return <PageEditor page={value.page ?? DEFAULT_PAGE} disabled={readOnly} onChange={(page) => onChange({ ...value, page })} />;
  if (kind === "letterhead") {
    const ref = (key: "logo" | "header" | "footer" | "font") => value[key];
    const set = (key: "logo" | "header" | "footer" | "colours" | "font", r: Ref | undefined) => { const next = { ...value }; if (r) (next as Record<string, unknown>)[key] = r; else delete (next as Record<string, unknown>)[key]; onChange(next); };
    return <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
      <div className="space-y-3">
        {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
        <p className="text-xs text-foreground-600">A letterhead puts together a logo, a header and a footer with the page settings. Each part uses the default, follows the one you pick, or stays pinned to a version. It never holds the document body.</p>
        {/* // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): staff and agency workflow connections, brand kit letterheads and version details (fixed rules STUDIO-FINISH); no configurable value. */}
        <div className="rounded-md border border-primary-200 bg-primary-50/50 p-3" data-testid="studio-letterhead-kit">
          <RefPicker label="Brand kit" kind="brand_kit" value={isRef((value as Record<string, unknown>).brand_kit) ? (value as Record<string, unknown>).brand_kit as Ref : undefined} items={items} versions={versions} disabled={readOnly} optional
            onChange={(r) => {
              const next = { ...value } as Record<string, unknown>;
              if (!r) { delete next.brand_kit; onChange(next as StudioContent); return; }
              // the kit's logo, colours, font, header and footer fill the letterhead; they follow the kit when it changes
              next.brand_kit = r;
              const kit = versions.find((v) => v.id === r.version)?.content as Record<string, unknown> | undefined;
              for (const k of ["logo", "colours", "font", "header", "footer"]) { const part = kit?.[k]; if (isRef(part)) next[k] = { item: part.item, version: part.version, mode: "follow" }; }
              onChange(next as StudioContent);
            }} />
          {/* // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): Document Studio screens for the six finishing items (fixed rules STUDIO-FINISH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
          <p className="mt-1 text-xs text-foreground-600">Pick a brand kit and its logo, colours, font, header and footer are filled in below. When the kit gets a new approved version, the parts that came from it move with it in the same reviewed change; a part you change by hand stays yours.</p>
        </div>
        <RefPicker label="Logo" kind="logo" value={ref("logo") as Ref | undefined} onChange={(r) => set("logo", r)} items={items} versions={versions} disabled={readOnly} optional />
        <RefPicker label="Header" kind="header" value={ref("header") as Ref | undefined} onChange={(r) => set("header", r)} items={items} versions={versions} disabled={readOnly} optional />
        <RefPicker label="Footer" kind="footer" value={ref("footer") as Ref | undefined} onChange={(r) => set("footer", r)} items={items} versions={versions} disabled={readOnly} optional />
        <RefPicker label="Colours" kind="brand_colour" value={isRef(value.colours) ? value.colours : undefined} onChange={(r) => set("colours", r)} items={items} versions={versions} disabled={readOnly} optional />
        <RefPicker label="Font" kind="font" value={ref("font") as Ref | undefined} onChange={(r) => set("font", r)} items={items} versions={versions} disabled={readOnly} optional />
        <PageEditor page={value.page ?? DEFAULT_PAGE} disabled={readOnly} onChange={(page) => onChange({ ...value, page })} />
      </div>
      <div><p className="mb-1 text-xs font-semibold text-foreground-600">Preview</p><LetterheadPreview content={value} versions={versions} /></div>
    </div>;
  }
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; no configurable value.
  if (kind === "brand_kit") {
    const slots: Array<[string, "logo" | "colours" | "font" | "header" | "footer" | "letterhead" | "language", StudioKind]> = [["Logo", "logo", "logo"], ["Colours", "colours", "brand_colour"], ["Font", "font", "font"],
      ["Header", "header", "header"], ["Footer", "footer", "footer"], ["Letterhead", "letterhead", "letterhead"], ["Language", "language", "language_profile"]];
    const set = (key: string, r: Ref | undefined) => { const next = { ...value } as Record<string, unknown>; if (r) next[key] = r; else delete next[key]; onChange(next as StudioContent); };
    const lh = isRef(value.letterhead) ? versions.find((v) => v.id === (value.letterhead as Ref).version)?.content : undefined;
    return <div className="grid gap-4 lg:grid-cols-[1fr_16rem]" data-testid="studio-brand-kit">
      <div className="space-y-3">
        <p className="text-xs text-foreground-600">A brand kit groups the look of your documents: pick each part once. Documents then use the kit's letterhead and language instead of choosing every part again.</p>
        {slots.map(([label, key, k]) => <RefPicker key={key} label={label} kind={k} value={isRef((value as Record<string, unknown>)[key]) ? (value as Record<string, unknown>)[key] as Ref : undefined} onChange={(r) => set(key, r)} items={items} versions={versions} disabled={readOnly} optional />)}
      </div>
      <div><p className="mb-1 text-xs font-semibold text-foreground-600">Preview</p><LetterheadPreview content={lh ?? value} versions={versions} /></div>
    </div>;
  }
  if (kind === "language_profile") {
    const terms = value.terms ?? [];
    const sample = new Date(2026, 1, 9);
    const shown = { "d MMMM yyyy": "9 February 2026", "dd/MM/yyyy": "09/02/2026", "MMMM d, yyyy": "February 9, 2026", "yyyy-MM-dd": "2026-02-09" } as Record<string, string>;
    void sample;
    return <div className="space-y-3" data-testid="studio-language">
      <p className="text-xs text-foreground-600">How documents are written: Logi writes in this language and tone, and dates and money print in these formats.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Language<select className={FIELD} value={typeof value.language === "string" ? value.language : ""} disabled={readOnly} onChange={(e) => onChange({ ...value, language: e.target.value })} data-testid="studio-language-code">
          <option value="">Pick one…</option><option value="en-AU">English (Australia)</option><option value="en-GB">English (United Kingdom)</option><option value="en-US">English (United States)</option><option value="en-NZ">English (New Zealand)</option></select></label>
        <label className="text-sm">Currency<select className={FIELD} value={value.currency ?? ""} disabled={readOnly} onChange={(e) => onChange({ ...value, currency: e.target.value })}><option value="">Pick one…</option><option>AUD</option><option>NZD</option><option>USD</option><option>GBP</option></select></label>
        <label className="text-sm">Dates<select className={FIELD} value={value.date_format ?? ""} disabled={readOnly} onChange={(e) => onChange({ ...value, date_format: e.target.value })}><option value="">Pick one…</option>{Object.entries(shown).map(([f, ex]) => <option key={f} value={f}>{ex}</option>)}</select></label>
      </div>
      {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
      <label className="block text-sm">Writing tone<textarea className={FIELD} rows={2} maxLength={300} value={value.tone ?? ""} disabled={readOnly} placeholder="e.g. Plain, warm and professional; short sentences; no jargon" onChange={(e) => onChange({ ...value, tone: e.target.value })} data-testid="studio-language-tone" /></label>
      <div><p className="mb-1 text-sm font-medium text-foreground-800">Preferred words</p>
        {terms.map((t, i) => <div key={i} className="mb-1 grid grid-cols-[1fr_1fr_auto] gap-2">
          {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
          <input className={FIELD} value={t.use} maxLength={80} disabled={readOnly} placeholder="Use, e.g. enrolment" onChange={(e) => onChange({ ...value, terms: terms.map((x, j) => (j === i ? { ...x, use: e.target.value } : x)) })} />
          {/* // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value. */}
          <input className={FIELD} value={t.avoid ?? ""} maxLength={80} disabled={readOnly} placeholder="Instead of, e.g. enrollment" onChange={(e) => onChange({ ...value, terms: terms.map((x, j) => (j === i ? { ...x, avoid: e.target.value } : x)) })} />
          {!readOnly ? <button type="button" className="text-xs text-red-700 underline" onClick={() => onChange({ ...value, terms: terms.filter((_, j) => j !== i) })}>Remove</button> : null}</div>)}
        {!readOnly && terms.length < 100 ? <button type="button" className="text-sm text-primary-700 underline" onClick={() => onChange({ ...value, terms: [...terms, { use: "" }] })}>+ Add a word</button> : null}
      </div>
    </div>;
  }
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  return <TemplateEditor kind={kind} value={value as TemplateContent} onChange={onChange} readOnly={readOnly} items={items} versions={versions} onError={onError} />;
}

