// DOCUMENT-STUDIO stage 1: the content of each component kind, editable (working copy) or read-only (a version), and the letterhead preview.
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): what each component kind holds and how it is shown; display only.
import { useEffect, useState } from "react";
import RichTextEditor from "@/pages/admin/components/RichTextEditor";
import { useLogiPlace, useLogiTextDesign } from "@/lib/designChat";
import LogiDesignSign from "@/components/assistant/LogiDesignSign";
import { signingAction } from "@/lib/signingApi";
import StudioAiHelp from "./StudioAiHelp";
import TemplateEditor from "./TemplateEditor";
import type { TemplateContent } from "@/lib/studioTemplates";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import {
  DEFAULT_PAGE, HTML_KINDS, KIND_LABEL, PICTURE_KINDS, PICTURE_TYPES, byNumber, numberOf, pictureUrl, uploadPicture,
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

/** Picks a published version of a component of the given kind (link existing, exact version). */
export function RefPicker({ label, kind, value, onChange, items, versions, disabled, optional }: {
  label: string; kind: StudioKind; value?: Ref; onChange: (r: Ref | undefined) => void; items: StudioItem[]; versions: StudioVersion[]; disabled?: boolean; optional?: boolean;
}) {
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const choices = items.filter((i) => i.kind === kind && (i.status === "active" || i.id === value?.item));
  const published = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber);
  const item = value?.item ?? "";
  return <div>
    <p className="mb-1 text-sm font-medium text-foreground-800">{label}{optional ? <span className="font-normal text-foreground-500"> (optional)</span> : null}</p>
    <div className="grid grid-cols-[1fr_9rem] gap-2">
      <select className={FIELD} value={item} disabled={disabled} aria-label={`${label}: component`} data-testid={`studio-ref-${label.toLowerCase()}`}
        onChange={(e) => { const id = e.target.value; const top = published(id)[0]; onChange(id && top ? { item: id, version: top.id } : undefined); }}>
        <option value="">{optional ? "None" : "Pick one…"}</option>
        {choices.map((i) => <option key={i.id} value={i.id} disabled={!published(i.id).length}>{i.name}{published(i.id).length ? "" : " (not published yet)"}</option>)}
      </select>
      <select className={FIELD} value={value?.version ?? ""} disabled={disabled || !item} aria-label={`${label}: version`} onChange={(e) => onChange({ item, version: e.target.value })}>
        {!item ? <option value="">Version</option> : published(item).map((v, i) => <option key={v.id} value={v.id}>{numberOf(v)}{i === 0 ? " (latest)" : ""}</option>)}
      </select>
    </div>
    {!choices.length ? <p className="mt-1 text-xs text-foreground-500">No {KIND_LABEL[kind].many.toLowerCase()} yet: make one under Component library › {KIND_LABEL[kind].many}.</p> : null}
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

/** The letterhead as it prints: logo and header on top, footer at the bottom (each the exact linked version). */
export function LetterheadPreview({ content, versions }: { content: StudioContent; versions: StudioVersion[] }) {
  const v = (r?: Ref) => (r ? versions.find((x) => x.id === r.version) : undefined);
  const logo = v(content.logo)?.content.file; const header = v(content.header)?.content.html; const footer = v(content.footer)?.content.html;
  const page = content.page ?? DEFAULT_PAGE;
  const colours = isRef(content.colours) ? v(content.colours)?.content.colours : undefined;
  const accent = Array.isArray(colours) ? colours[0]?.hex : undefined;
  return <div className="mx-auto flex aspect-[210/297] w-full max-w-sm flex-col rounded border border-background-300 bg-white text-[9px] shadow-sm" data-testid="studio-letterhead-preview"
    style={{ padding: `${page.margins.top / 3}px ${page.margins.right / 3}px ${page.margins.bottom / 3}px ${page.margins.left / 3}px`, borderTop: accent ? `4px solid ${accent}` : undefined }}>
    <div className="flex items-start gap-2 border-b border-background-200 pb-1">{logo ? <Picture path={logo.path} alt="Logo" className="h-8 w-auto" /> : null}<div className="studio-html min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(header ?? "") }} /></div>
    <div className="flex-1 py-2 text-foreground-400">The document body goes here.</div>
    <div className="studio-html border-t border-background-200 pt-1" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(footer ?? "") }} />
    {page.numbering?.show ? <p className="text-right text-foreground-500">{(page.numbering.format || "Page {page} of {pages}").replace("{page}", "1").replace("{pages}", "2")}</p> : null}
  </div>;
}

/** The editor with the AI help panel above it (STUDIO-AI-HELP) while it can be changed. */
export default function StudioContentEditor(props: {
  /** The item being edited (the AI Design Assistant records which item a design was used in). */
  itemId?: string;
  kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; readOnly?: boolean; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void; onName?: (name: string) => void;
}) {
  if (props.readOnly) return <KindEditor {...props} />;
  return <div className="space-y-3"><StudioAiHelp {...props} /><KindEditor {...props} /></div>;
}

function KindEditor({ kind, value, onChange, readOnly, items, versions, onError }: {
  kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; readOnly?: boolean; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  // LOGI-DESIGN-MORE: Logi changes the layout of this part's text (headers, footers, wording, clauses…), keeping every detail and variable.
  const logiOn = useLogiPlace("studio_content") && !readOnly && HTML_KINDS.includes(kind);
  const logi = useLogiTextDesign({
    on: logiOn, label: KIND_LABEL[kind].one, html: value.html ?? "", apply: (html) => onChange({ ...value, html }),
    redesign: (r) => signingAction<{ html: string; prompt?: string }>({ action: "template_design", html: r.html, style: "formal", variant: 0, ask: r.ask, picture: r.picture }),
  });
  if (HTML_KINDS.includes(kind)) {
    return readOnly ? <div className="studio-html prose prose-sm max-w-none rounded-md border border-background-200 bg-white p-4" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(value.html ?? "") }} data-testid="studio-html-view" />
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      : <div className="space-y-2"><LogiDesignSign on={logiOn} undo={logi.undo} lastPrompt={logi.lastPrompt} testId="studio-content-logi-sign"
          text={`Tell Logi how this ${KIND_LABEL[kind].one.toLowerCase()} should look, or upload a picture of one you like. It changes the text below; save as usual.`} />
        {/* // rule-policy: technical logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design on this screen (display; design settings only, saved only by the admin); no configurable value. */}
        <RichTextEditor mode="document" value={value.html ?? ""} onChange={(html) => onChange({ ...value, html })} minHeight={kind === "header" || kind === "footer" ? 120 : 260} label={`${KIND_LABEL[kind].one} content`} testId="studio-html-editor" /></div>;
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
        <p className="text-xs text-foreground-600">A letterhead links exact published versions of a logo, a header and a footer, with the page settings. It never holds the document body.</p>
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
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  return <TemplateEditor kind={kind} value={value as TemplateContent} onChange={onChange} readOnly={readOnly} items={items} versions={versions} onError={onError} />;
}

