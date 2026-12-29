// DOCUMENT-STUDIO stage 2: the template editor. Left: the structure (letterhead, header / footer overrides, blocks in order). Middle: the
// selected block (linked component with its variable mapping, or text written here) or the live preview. Right: the template's own
// variables (created, mapped and inserted on the fly). Checks are shown as they happen; the server checks the same at check-in.
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the template editor (display and steps the server enforces); no configurable value.
import { ConditionTester, VariableChips } from "./TemplateTools";
import { ConditionWizard, VariableWizard } from "./TemplateWizards";
import HowTo from "@/components/ui/HowTo";
import { useEffect, useMemo, useRef, useState } from "react";
import RichTextEditor from "@/pages/admin/components/RichTextEditor";
import { useLogiPlace, useLogiTextDesign } from "@/lib/designChat";
import LogiDesignSign from "@/components/assistant/LogiDesignSign";
import { signingAction } from "@/lib/signingApi";
import { aiWrite, type HtmlOption } from "@/lib/studioAi";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import { KIND_LABEL, byNumber, numberOf, studio, type Ref, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import {
  CALC_OPS, COND_OPS, SOURCE_LABEL, SYSTEM_FIELDS, VAR_TYPES, assemble, keyFrom, loadCatalogue, newId, pickerVariables, renameVariable, renderPdf,
  composedHtml, composedTokens, resolveValues, sampleOf, templateProblems, whereVariableUsed,
  type Block, type Condition, type DataSource, type Expr, type SourceKind, type TemplateContent, type Variable, type VarType,
} from "@/lib/studioTemplates";
import { RefPicker } from "./StudioContent";

const FIELD = "block w-full rounded-md border border-background-300 px-2 py-1.5 text-sm disabled:bg-background-50";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const SMALL = "rounded border border-background-300 px-2 py-1 text-xs hover:bg-background-50 disabled:cursor-not-allowed disabled:opacity-50";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const LINKABLE: StudioKind[] = ["body", "policy", "clause", "declaration", "signature_block", "form_component", "email_component"];
const isRef = (x: unknown): x is Ref => Boolean(x && typeof x === "object" && "item" in (x as object));
const published = (versions: StudioVersion[], item: string) => versions.filter((v) => v.item_id === item && v.state === "published").sort(byNumber);

function blockName(b: Block, items: StudioItem[]): string {
  if (b.type === "part") { const it = items.find((i) => i.id === b.part.item); return b.label || `${it ? KIND_LABEL[it.kind].one : "Component"}: ${it?.name ?? "?"}`; }
  if (b.type === "text") return b.label || "Text written here";
  if (b.type === "repeat") return b.label || "Repeating section";
  return "Page break";
}

/** One condition (a variable, a test and a value), or none. */
function ConditionEditor({ when, vars, onChange, disabled }: { when?: Condition; vars: Variable[]; onChange: (c?: Condition) => void; disabled?: boolean }) {
  const needsValue = (op?: string) => ["eq", "ne", "gt", "lt", "contains"].includes(op ?? "");
  return <div className="rounded-md border border-background-200 bg-background-50 p-2" data-testid="studio-condition">
    <label className="flex items-center gap-2 text-xs font-medium text-foreground-700"><input type="checkbox" checked={!!when} disabled={disabled || !vars.length} onChange={(e) => onChange(e.target.checked ? { var: vars[0]?.id, op: "set" } : undefined)} />
      Show only when…{!vars.length ? <span className="font-normal text-foreground-500"> (add a variable first)</span> : null}</label>
    {when ? <div className="mt-2 grid grid-cols-3 gap-2">
      <select className={FIELD} value={when.var ?? ""} disabled={disabled} onChange={(e) => onChange({ ...when, var: e.target.value })} aria-label="Condition variable">{vars.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
      <select className={FIELD} value={when.op ?? "set"} disabled={disabled} onChange={(e) => onChange({ ...when, op: e.target.value })} aria-label="Condition test">{COND_OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {needsValue(when.op) ? <input className={FIELD} value={when.value ?? ""} disabled={disabled} maxLength={200} onChange={(e) => onChange({ ...when, value: e.target.value })} placeholder="Value" aria-label="Condition value" /> : <span />}
    </div> : null}
  </div>;
}

/** A variable's settings (label, key, type, where its value comes from, what happens when it is missing). */
function VariableCard({ v, all, cat, onChange, onRemove, onRename, onInsert, disabled, workflow }: {
  v: Variable; all: Variable[]; cat: DataSource[]; onChange: (v: Variable) => void; onRemove: () => void; onRename: (key: string) => void; onInsert: () => void; disabled?: boolean; workflow?: string;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(v.key);
  useEffect(() => setKey(v.key), [v.key]);
  const groups = useMemo(() => [...new Set(cat.filter((c) => !workflow || c.workflow === workflow || !c.workflow).map((c) => c.grp))], [cat, workflow]);
  const set = (patch: Partial<Variable>) => onChange({ ...v, ...patch });
  const setSource = (kind: SourceKind) => set({ source: kind === "calc" ? { kind, expr: { op: "add", args: [{ value: 0 }, { value: 0 }] } } : kind === "system" ? { kind, field: "today" } : kind === "record" ? { kind, field: "" } : { kind } });
  const expr = v.source.expr;
  const operand = (i: number) => {
    const a = expr?.args[i];
    const val = a && "var" in a ? `var:${a.var}` : a && "value" in a ? `num:${a.value}` : "num:0";
    return <div className="flex gap-1">
      <select className={FIELD} value={val.startsWith("var:") ? val : "num"} disabled={disabled} aria-label={`Operand ${i + 1}`} onChange={(e) => { const args = [...(expr?.args ?? [])]; args[i] = e.target.value === "num" ? { value: 0 } : { var: e.target.value.slice(4) }; set({ source: { kind: "calc", expr: { op: expr?.op ?? "add", args } } }); }}>
        <option value="num">A number / text</option>{all.filter((x) => x.id !== v.id).map((x) => <option key={x.id} value={`var:${x.id}`}>{x.label}</option>)}
      </select>
      {val.startsWith("num:") ? <input className={FIELD} value={String(a && "value" in a ? a.value : "")} disabled={disabled} onChange={(e) => { const args = [...(expr?.args ?? [])]; args[i] = { value: e.target.value }; set({ source: { kind: "calc", expr: { op: expr?.op ?? "add", args } } }); }} aria-label={`Value ${i + 1}`} /> : null}
    </div>;
  };
  return <div className="rounded-md border border-background-200 bg-white" data-testid="studio-variable">
    <div className="flex items-center gap-2 px-2 py-1.5">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="block truncate text-sm font-medium text-foreground-800">{v.label}</span>
        <code className="text-[11px] text-foreground-500">{`{{${v.key}}}`}</code><span className="ml-1 text-[11px] text-foreground-500">· {SOURCE_LABEL[v.source.kind]}{v.source.field && v.source.kind === "record" ? `: ${cat.find((c) => c.key === v.source.field)?.label ?? v.source.field}` : ""}</span>
      </button>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      <button type="button" className={SMALL} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onInsert} title="Put it where the cursor is in the text" data-testid="studio-variable-insert">Insert</button>
    </div>
    {open ? <div className="space-y-2 border-t border-background-100 p-2">
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a variable label is up to 80 characters; no configurable value. */}
      <label className="block text-xs text-foreground-700">Label<input className={FIELD} value={v.label} maxLength={80} disabled={disabled} onChange={(e) => set({ label: e.target.value })} /></label>
      <label className="block text-xs text-foreground-700">Key (what the text prints)
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <div className="flex gap-1"><input className={FIELD} value={key} maxLength={60} disabled={disabled} onChange={(e) => setKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} />
          <button type="button" className={SMALL} disabled={disabled || key === v.key || !/^[a-z][a-z0-9_]{0,59}$/.test(key) || all.some((x) => x.key === key)} onClick={() => onRename(key)}>Rename</button></div>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <span className="text-[11px] text-foreground-500">Renaming changes it everywhere in this template.</span></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-foreground-700">Type<select className={FIELD} value={v.type} disabled={disabled} onChange={(e) => set({ type: e.target.value as VarType })}>{VAR_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
        <label className="text-xs text-foreground-700">Comes from<select className={FIELD} value={v.source.kind} disabled={disabled} onChange={(e) => setSource(e.target.value as SourceKind)} data-testid="studio-variable-source">
          {(["record", "manual", "fixed", "calc", "system"] as SourceKind[]).map((k) => <option key={k} value={k}>{SOURCE_LABEL[k]}</option>)}</select></label>
      </div>
      {v.source.kind === "record" ? <label className="block text-xs text-foreground-700">Field<select className={FIELD} value={v.source.field ?? ""} disabled={disabled} onChange={(e) => set({ source: { kind: "record", field: e.target.value } })} data-testid="studio-variable-field">
        <option value="">Pick the field…</option>{groups.map((g) => <optgroup key={g} label={g}>{cat.filter((c) => c.grp === g).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>)}</select></label> : null}
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      {v.source.kind === "fixed" ? <label className="block text-xs text-foreground-700">Value<input className={FIELD} value={v.source.value ?? ""} maxLength={2000} disabled={disabled} onChange={(e) => set({ source: { kind: "fixed", value: e.target.value } })} /></label> : null}
      {v.source.kind === "system" ? <label className="block text-xs text-foreground-700">Value<select className={FIELD} value={v.source.field ?? "today"} disabled={disabled} onChange={(e) => set({ source: { kind: "system", field: e.target.value } })}>{SYSTEM_FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label> : null}
      {v.source.kind === "calc" ? <div className="space-y-1">
        <select className={FIELD} value={expr?.op ?? "add"} disabled={disabled} aria-label="Calculation" onChange={(e) => set({ source: { kind: "calc", expr: { op: e.target.value, args: expr?.args ?? [] } as Expr } })}>{CALC_OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        {operand(0)}{expr?.op !== "round" ? operand(1) : null}
      </div> : null}
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-foreground-700">When missing<select className={FIELD} value={v.missing ?? "block"} disabled={disabled} onChange={(e) => set({ missing: e.target.value as Variable["missing"] })}>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          <option value="block">Stop: it must be filled</option><option value="blank">Leave it blank</option><option value="default">Use the default</option></select></label>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <label className="text-xs text-foreground-700">Default<input className={FIELD} value={v.default ?? ""} maxLength={2000} disabled={disabled} onChange={(e) => set({ default: e.target.value })} /></label>
      </div>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a variable description is up to 500 characters; no configurable value. */}
      <label className="block text-xs text-foreground-700">Description<input className={FIELD} value={v.description ?? ""} maxLength={500} disabled={disabled} onChange={(e) => set({ description: e.target.value })} /></label>
      <button type="button" className="text-xs text-red-700 underline disabled:opacity-50" disabled={disabled} onClick={onRemove}>Remove this variable</button>
    </div> : null}
  </div>;
}

export default function TemplateEditor({ kind, value, onChange, readOnly, items, versions, onError }: {
  kind: StudioKind; value: TemplateContent; onChange: (c: TemplateContent) => void; readOnly?: boolean; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void;
}) {
  const [cat, setCat] = useState<DataSource[]>([]);
  const [sel, setSel] = useState<number | "preview" | "page">(kind === "email_template" ? "preview" : 0);
  const [newLabel, setNewLabel] = useState("");
  const [pdf, setPdf] = useState("");
  const [previewNote, setPreviewNote] = useState("");
  const [adding, setAdding] = useState<"" | "part">("");
  const [addKind, setAddKind] = useState<StudioKind>("body");
  const [addRef, setAddRef] = useState<Ref | undefined>();
  const [notice, setNotice] = useState("");
  const editorBox = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadCatalogue().then(setCat).catch((e) => onError(e instanceof Error ? e.message : "The data catalogue could not be loaded.")); }, [onError]);

  const vars = useMemo(() => value.variables ?? [], [value.variables]);
  const blocks = value.blocks ?? [];
  // STUDIO-CATALOGUE-EMPTY: until the data fields are read, a record variable cannot be judged, so it is not reported as unmapped.
  const problems = useMemo(() => templateProblems(kind, value, items, versions, cat).filter((p) => cat.length || !/: pick the field it comes from\.$/.test(p.text)), [kind, value, items, versions, cat]);
  const set = (patch: Partial<TemplateContent>) => onChange({ ...value, ...patch });
  const [wizard, setWizard] = useState<"variable" | "condition" | null>(null);
  const setBlock = (i: number, b: Block) => set({ blocks: blocks.map((x, j) => (j === i ? b : x)) });
  const move = (i: number, d: -1 | 1) => { const next = [...blocks]; const [b] = next.splice(i, 1); next.splice(i + d, 0, b); set({ blocks: next }); setSel(i + d); };

  // Variables: insert at the cursor of the text being edited; create on the fly.
  const insert = (key: string) => {
    const el = editorBox.current?.querySelector<HTMLElement>("[contenteditable=true]");
    if (!el) { setNotice("Click into a text block first, then Insert."); return; }
    if (!el.contains(document.getSelection()?.anchorNode ?? null)) el.focus();
    document.execCommand("insertText", false, `{{${key}}}`);
    setNotice("");
  };
  const addVariable = (label: string, insertIt: boolean) => {
    let key = keyFrom(label); let n = 2;
    while (vars.some((v) => v.key === key)) key = `${keyFrom(label)}_${n++}`.slice(0, 60);
    const v: Variable = { id: newId(), key, label: label.trim().slice(0, 80) || key, type: "text", source: { kind: "manual" }, missing: "block" };
    set({ variables: [...vars, v] });
    if (insertIt) setTimeout(() => insert(key), 0);
  };
  const removeVariable = (v: Variable) => {
    const used = whereVariableUsed(value, v, versions);
    if (used.length) { setNotice(`"${v.label}" is still used in ${used.join(", ")}: take it out there first.`); return; }
    set({ variables: vars.filter((x) => x.id !== v.id) });
  };
  // A component's {{key}}s that have no variable of the same key: one click makes them (mapped by key).
  const addMissingFor = (found: string[]) => {
    const keys = found.filter((k) => !vars.some((v) => v.key === k) && /^[a-z][a-z0-9_]{0,59}$/.test(k));
    if (keys.length) set({ variables: [...vars, ...keys.map((k) => ({ id: newId(), key: k, label: k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), type: "text" as VarType, source: { kind: "manual" as SourceKind }, missing: "block" as const }))] });
  };

  // Live preview (a second after the last change): the sample values of every variable.
  useEffect(() => {
    if (sel !== "preview") return;
    let live = true; let url = "";
    const timer = setTimeout(() => {
      const sample: Record<string, string> = {};
      for (const v of vars) sample[v.key] = sampleOf(v, cat);
      const { values } = resolveValues(value, sample, { versionNumber: "0.0.0.0 (preview)" });
      if (kind === "email_template") {
        const fillText = (s: string) => assemble({ ...value, blocks: [{ type: "text", html: s }] }, versions, values).body;
        setPreviewNote(`Subject: ${fillText(value.email?.subject ?? "").replace(/<[^>]*>/g, "")}`);
        setPdf(`html:${fillText(value.email?.html ?? "")}`);
        return;
      }
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      setPreviewNote("Sample values (from the data catalogue and each variable's default).");
      void renderPdf(value, versions, values, value.title || "Preview").then((bytes) => {
        if (!live) return;
        url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
        setPdf(url);
      }).catch((e) => { if (live) setPreviewNote(e instanceof Error ? e.message : "The preview could not be made."); });
    }, 900);
    return () => { live = false; clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [sel, value, versions, cat]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = typeof sel === "number" ? blocks[sel] : undefined;
  const email = kind === "email_template";
  // LOGI-DESIGN-PLACES: Logi changes the layout of the email text, or of the selected text block (details and variables kept).
  const logiText = kind === "email_template" ? { label: "Email text", html: value.email?.html ?? "", apply: (html: string) => set({ email: { subject: value.email?.subject ?? "", html } }) }
    : typeof sel === "number" && selected && (selected.type === "text" || selected.type === "repeat") ? { label: `Block ${sel + 1} text`, html: selected.html, apply: (html: string) => setBlock(sel, { ...selected, html }) } : null;
  const logiOn = useLogiPlace("studio_template") && !readOnly && logiText !== null;
  const logi = useLogiTextDesign({
    on: logiOn, label: logiText?.label ?? "Template text", html: logiText?.html ?? "", apply: (html) => logiText?.apply(html),
    redesign: (r) => signingAction<{ html: string; prompt?: string }>({ action: "template_design", html: r.html, style: "formal", variant: 0, ask: r.ask, picture: r.picture }),
  });
  const logiSign = <LogiDesignSign on={logiOn} undo={logi.undo} lastPrompt={logi.lastPrompt} testId="studio-logi-sign"
    text={`Tell Logi how the ${logiText?.label.toLowerCase() ?? "text"} should look, or upload a picture of a design you like. It changes the text below; check it and save as usual.`} />;
  const picker = useMemo(() => pickerVariables(vars, cat), [vars, cat]);
  const errors = problems.filter((p) => p.level === "error"), warnings = problems.filter((p) => p.level === "warning");

  const overrideSelect = (part: "header" | "footer" | "header_later" | "logo") => {
    const o = value.overrides?.[part];
    const mode = !o ? "letterhead" : "removed" in o ? "none" : "own";
    const k: StudioKind = part === "logo" ? "logo" : part === "footer" ? "footer" : "header";
    return <div className="space-y-1">
      <select className={FIELD} value={mode} disabled={readOnly} aria-label={`${part} source`} onChange={(e) => {
        const next = { ...(value.overrides ?? {}) };
        if (e.target.value === "letterhead") delete next[part]; else if (e.target.value === "none") next[part] = { removed: true }; else { const first = items.find((i) => i.kind === k && published(versions, i.id).length); if (first) next[part] = { item: first.id, version: published(versions, first.id)[0].id }; }
        set({ overrides: next });
      }}>
        {part !== "header_later" ? <option value="letterhead">From the letterhead</option> : <option value="letterhead">Same as the first page</option>}
        <option value="none">None</option><option value="own" disabled={!items.some((i) => i.kind === k && published(versions, i.id).length)}>Its own {KIND_LABEL[k].one.toLowerCase()}</option>
      </select>
      {isRef(o) ? <RefPicker label={part === "header_later" ? "Header" : KIND_LABEL[k].one} kind={k} value={o} onChange={(r) => set({ overrides: { ...(value.overrides ?? {}), [part]: r ?? { removed: true } } })} items={items} versions={versions} disabled={readOnly} /> : null}
    </div>;
  };

  return <div className="space-y-3" data-testid="studio-template-editor">
    {errors.length || warnings.length ? <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs" data-testid="studio-template-problems">
      {errors.map((p, i) => <p key={`e${i}`} className="text-red-800"><i className="ri-error-warning-line mr-1" aria-hidden="true" />{p.text}</p>)}
      {warnings.map((p, i) => <p key={`w${i}`} className="text-amber-900"><i className="ri-information-line mr-1" aria-hidden="true" />{p.text}</p>)}
    </div> : kind === "email_template" ? null : <p className="text-xs text-green-700" data-testid="studio-template-ok"><i className="ri-check-line mr-1" aria-hidden="true" />Every variable is defined and every linked component is mapped.</p>}
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    {notice ? <p className="text-xs text-amber-900" role="status">{notice}</p> : null}
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    {/* EMAIL-SIMPLE (owner 2026-12-29 "fix clutter"): an email is one column: subject, text (its own variable list inserts details), the preview; no structure, designer or variable column */}
    <div className={email ? "space-y-3" : "grid gap-3 xl:grid-cols-[15rem_minmax(0,1fr)_17rem]"}>
      {/* Structure */}
      {!email ? <div className="min-w-0 space-y-2" data-testid="studio-template-structure">
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Structure</p>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a document title is up to 200 characters; no configurable value. */}
        <label className="block text-xs text-foreground-700">Document title<input className={FIELD} value={value.title ?? ""} maxLength={200} disabled={readOnly} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Letter of Offer" /></label>
        <>
          <button type="button" className={`w-full rounded-md border px-2 py-1.5 text-left text-xs ${sel === "page" ? "border-primary-500 bg-primary-50" : "border-background-200 hover:bg-background-50"}`} onClick={() => setSel("page")}><i className="ri-layout-top-line mr-1" aria-hidden="true" />Letterhead, header and footer</button>
          <ol className="space-y-1">{blocks.map((b, i) => <li key={i}>
            <button type="button" className={`w-full rounded-md border px-2 py-1.5 text-left text-xs ${sel === i ? "border-primary-500 bg-primary-50" : "border-background-200 hover:bg-background-50"}`} onClick={() => setSel(i)} data-testid="studio-block">
              <span className="text-foreground-500">{i + 1}.</span> {blockName(b, items)}{b.when ? <i className="ri-git-branch-line ml-1 text-purple-700" title="Shown only when its condition holds" aria-hidden="true" /> : null}
            </button></li>)}</ol>
          {!readOnly ? <div className="space-y-1 rounded-md border border-dashed border-background-300 p-2">
            <p className="text-[11px] font-semibold text-foreground-600">Add to the document</p>
            <div className="flex flex-wrap gap-1">
              {/* // rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): Document Studio wizards, markers and formats (fixed rules STUDIO-HELPERS, STUDIO-LANGUAGE, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value. */}
              <button type="button" className={SMALL} onClick={() => setAdding(adding ? "" : "part")} title="Adds an approved policy, clause, declaration or reusable section. It is linked, not copied, so it follows its approved versions." data-testid="studio-add-part">Insert a policy, clause or section</button>
              <button type="button" className={SMALL} onClick={() => { set({ blocks: [...blocks, { type: "text", html: "" }] }); setSel(blocks.length); }} title="Adds a block of your own text. Use Insert on a variable to put a detail from the record into it." data-testid="studio-add-text">Write text</button>
              <button type="button" className={SMALL} onClick={() => set({ blocks: [...blocks, { type: "page_break" }] })}>Page break</button>
              <button type="button" className={SMALL} disabled={!vars.some((v) => v.type === "list" || v.type === "table")} title={!vars.some((v) => v.type === "list" || v.type === "table") ? "Add a List or Table variable first" : undefined}
                onClick={() => { const over = vars.find((v) => v.type === "list" || v.type === "table"); if (over) { set({ blocks: [...blocks, { type: "repeat", over: over.id, html: "<p>{{item.value}}</p>" }] }); setSel(blocks.length); } }}>Repeating section</button>
            </div>
            {adding === "part" ? <div className="space-y-1">
              <select className={FIELD} value={addKind} onChange={(e) => { setAddKind(e.target.value as StudioKind); setAddRef(undefined); }} aria-label="Component kind">{LINKABLE.map((k) => <option key={k} value={k}>{KIND_LABEL[k].one}</option>)}</select>
              <RefPicker label="Component" kind={addKind} value={addRef} onChange={setAddRef} items={items} versions={versions} />
              <button type="button" className={SMALL} disabled={!addRef} onClick={() => { if (!addRef) return; set({ blocks: [...blocks, { type: "part", part: addRef }] }); setSel(blocks.length); setAdding(""); setAddRef(undefined); }} data-testid="studio-add-part-confirm">Add it</button>
            </div> : null}
          </div> : null}
        </>
        <button type="button" className={`w-full rounded-md border px-2 py-1.5 text-left text-xs ${sel === "preview" ? "border-primary-500 bg-primary-50" : "border-background-200 hover:bg-background-50"}`} onClick={() => setSel("preview")} data-testid="studio-template-preview-tab"><i className="ri-eye-line mr-1" aria-hidden="true" />Live preview</button>
        {/* STUDIO-SIMPLE-FLOW: the document's own structure comes first; the helpers sit under it */}
        <ConditionTester content={value} blockName={(b) => blockName(b, items)} />
        {/* // rule-policy: technical template-wizards 2026-12-26 owner (TEMPLATE-WIZARDS): the guided ways to add a variable or a condition; display only. */}
        {!readOnly ? <div className="flex flex-wrap gap-1">
          <button type="button" className={SMALL} title="Step by step: where the detail comes from, its name, and what happens when it is missing" onClick={() => setWizard("variable")} data-testid="studio-variable-wizard"><i className="ri-magic-line mr-1" aria-hidden="true" />Add a variable (guided)</button>
          <button type="button" className={SMALL} disabled={!blocks.length} title={blocks.length ? "Step by step: make a section print only in some cases, or only while a Business rule is on" : "Add a section first"} onClick={() => setWizard("condition")} data-testid="studio-condition-wizard"><i className="ri-magic-line mr-1" aria-hidden="true" />Add a condition (guided)</button>
        </div> : null}
        {wizard === "variable" ? <VariableWizard vars={vars} catalogue={cat} onClose={() => setWizard(null)} onAdd={(v, ins) => { set({ variables: [...vars, v] }); setWizard(null); if (ins) setTimeout(() => insert(v.key), 0); }} /> : null}
        {wizard === "condition" ? <ConditionWizard blocks={blocks} vars={vars} catalogue={cat} blockName={(b) => blockName(b, items)} onClose={() => setWizard(null)}
          onApply={(i, when, added) => { const b = { ...blocks[i] } as Block; if (when) b.when = when; else delete b.when; set({ blocks: blocks.map((x, j) => (j === i ? b : x)), ...(added ? { variables: [...vars, added] } : {}) }); setWizard(null); }} /> : null}
        {!readOnly ? <HowTo testId="studio-template-help" items={[{ name: "Letterhead, header and footer", does: "Picks the published letterhead or header and footer printed on every page." },
          { name: "Write text", does: "Adds a block of your own text; type {{ to insert a variable." },
          // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value.
          { name: "Insert a policy, clause or section", does: "Adds a published policy, clause or declaration. It follows the version you link." },
          { name: "Page break / Repeating section", does: "Starts a new page / repeats a block for each row (for example each unit or fee)." },
          { name: "Live preview", does: "Shows the document with sample values." },
          { name: "Save as a reusable clause", does: "Turns the selected text into a component you can link in other templates." }]} /> : null}
      </div> : null}

      {/* Content / preview */}
      <div ref={editorBox} className="min-w-0 space-y-2">
        {email ? <div className="space-y-2">
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): an email subject is up to 300 characters; no configurable value. */}
          <label className="block text-sm font-medium">Subject<input className={FIELD} value={value.email?.subject ?? ""} maxLength={300} disabled={readOnly} onChange={(e) => set({ email: { subject: e.target.value, html: value.email?.html ?? "" } })} data-testid="studio-email-subject" /></label>
          {/* EMAIL-SIMPLE (owner 2026-12-29 "allow me to change variable and recreate with AI"): each detail opens to change where it comes from; the AI rewrites the email */}
          {!readOnly ? <EmailTools value={value} vars={vars} cat={cat} onChange={onChange} set={set} insert={insert} removeVariable={removeVariable} /> : null}
          {readOnly ? <div className="studio-html rounded-md border border-background-200 bg-white p-3" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(value.email?.html ?? "") }} />
            // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
            : <RichTextEditor mode="document" value={value.email?.html ?? ""} onChange={(html) => set({ email: { subject: value.email?.subject ?? "", html } })} letterVariables={picker} strictVariables={false} minHeight={200} label="Email text" testId="studio-email-html" />}
        </div> : null}
        {sel === "page" ? <div className="space-y-3 rounded-md border border-background-200 p-3">
          <RefPicker label="Letterhead" kind="letterhead" value={value.letterhead} onChange={(r) => set({ letterhead: r })} items={items} versions={versions} disabled={readOnly} optional />
          <div className="grid gap-3 sm:grid-cols-2">
            <div><p className="mb-1 text-xs font-semibold text-foreground-600">Logo</p>{overrideSelect("logo")}</div>
            <div><p className="mb-1 text-xs font-semibold text-foreground-600">Header</p>{overrideSelect("header")}</div>
            <div><p className="mb-1 text-xs font-semibold text-foreground-600">Header of later pages</p>{overrideSelect("header_later")}</div>
            <div><p className="mb-1 text-xs font-semibold text-foreground-600">Footer</p>{overrideSelect("footer")}</div>
          </div>
          <p className="text-xs text-foreground-500">Every link is to an exact published version. A newer version of a component is used only after this template is updated to it and published again.</p>
        </div> : null}
        {selected && typeof sel === "number" ? <div className="space-y-2 rounded-md border border-background-200 p-3" data-testid="studio-block-editor">
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex-1 text-sm font-semibold text-foreground-800">{sel + 1}. {blockName(selected, items)}</p>
            {!readOnly ? <>
              <button type="button" className={SMALL} disabled={sel === 0} onClick={() => move(sel, -1)} aria-label="Move up"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
              <button type="button" className={SMALL} disabled={sel === blocks.length - 1} onClick={() => move(sel, 1)} aria-label="Move down"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
              <button type="button" className={`${SMALL} text-red-700`} onClick={() => { set({ blocks: blocks.filter((_, j) => j !== sel) }); setSel(Math.max(0, sel - 1)); }}>Remove</button>
            </> : null}
          </div>
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          {selected.type !== "page_break" ? <label className="block text-xs text-foreground-700">Name in the structure (optional)<input className={FIELD} value={selected.label ?? ""} maxLength={80} disabled={readOnly} onChange={(e) => setBlock(sel, { ...selected, label: e.target.value })} /></label> : null}
          {selected.type === "part" ? (() => {
            const pv = versions.find((x) => x.id === selected.part.version);
            const latest = published(versions, selected.part.item)[0];
            let inside = ""; let broken = ""; try { inside = composedHtml(versions, selected.part); } catch (e) { broken = e instanceof Error ? e.message : ""; }
            const toks = composedTokens(versions, selected.part);
            return <div className="space-y-2">
              <RefPicker label="Component" kind={items.find((i) => i.id === selected.part.item)?.kind ?? "body"} value={selected.part} onChange={(r) => r && setBlock(sel, { ...selected, part: r })} items={items} versions={versions} disabled={readOnly} />
              {latest && pv && latest.id !== pv.id && !readOnly ? <button type="button" className={SMALL} onClick={() => setBlock(sel, { ...selected, part: { item: selected.part.item, version: latest.id } })} data-testid="studio-part-update">Use the newer version {numberOf(latest)}</button> : null}
              <div className="studio-html max-h-64 overflow-auto rounded border border-background-100 bg-background-50 p-2 text-xs" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(inside) }} />
              {broken ? <p className="text-xs text-red-700" data-testid="studio-part-broken">{broken}</p> : null}
              {toks.length ? <div className="space-y-1" data-testid="studio-part-imports">
                <p className="text-xs font-semibold text-foreground-700">What the component prints, from this template's variables</p>
                {toks.map((k) => <div key={k} className="grid grid-cols-[9rem_1fr] items-center gap-2 text-xs">
                  <code className="truncate">{`{{${k}}}`}</code>
                  <select className={FIELD} value={selected.imports?.[k] ?? ""} disabled={readOnly} onChange={(e) => { const imports = { ...(selected.imports ?? {}) }; if (e.target.value) imports[k] = e.target.value; else delete imports[k]; setBlock(sel, { ...selected, imports }); }} aria-label={`Map ${k}`}>
                    <option value="">{vars.some((v) => v.key === k) ? `The variable "${k}"` : "Not mapped yet"}</option>
                    {vars.map((v) => <option key={v.id} value={v.id}>{v.label} ({v.key})</option>)}
                  </select></div>)}
                {!readOnly && toks.some((k) => !selected.imports?.[k] && !vars.some((v) => v.key === k)) ? <button type="button" className={SMALL} onClick={() => addMissingFor(toks)} data-testid="studio-part-add-vars">Make a variable for each one not mapped</button> : null}
              </div> : null}
              {!readOnly ? <button type="button" className={SMALL} onClick={() => setBlock(sel, { type: "text", html: inside.replace(/\{\{\s*([^{}|]+?)\s*(\|[^{}]*)?\}\}/g, (w, k: string, m?: string) => { const id = selected.imports?.[k.trim().toLowerCase()]; const v = vars.find((x) => x.id === id); return v ? `{{${v.key}${m ?? ""}}}` : w; }), label: `${blockName(selected, items)} (copy)`, when: selected.when })} title="The text becomes this template's own and no longer follows the component">Copy into this template as text</button> : null}
            </div>;
          })() : null}
          {selected.type === "text" || selected.type === "repeat" ? <>
            {selected.type === "repeat" ? <label className="block text-xs text-foreground-700">Repeat for each row of<select className={FIELD} value={selected.over} disabled={readOnly} onChange={(e) => setBlock(sel, { ...selected, over: e.target.value })}>{vars.filter((v) => v.type === "list" || v.type === "table").map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
              <span className="text-[11px] text-foreground-500">{"Use {{item.value}} for a list, or {{item.<column>}} for a table column."}</span></label> : null}
            {readOnly ? <div className="studio-html rounded-md border border-background-200 bg-white p-3" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(selected.html) }} />
              // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
              : <div className="space-y-2"><RichTextEditor key={sel} mode="document" value={selected.html} onChange={(html) => setBlock(sel, { ...selected, html })} letterVariables={picker} strictVariables={false} minHeight={220} label="Block text" testId="studio-block-text" /><VariableChips html={selected.html} vars={vars} /></div>}
            {logiSign}
            {!readOnly && selected.type === "text" && selected.html.trim() ? <button type="button" className={SMALL} onClick={() => void studio<{ item: string }>("create", { kind: "clause", name: (selected.label || "Clause from a template").slice(0, 120), content: { html: selected.html } })
              .then(() => setNotice("Saved as a reusable clause (draft 0.1.0.1): publish it under Component library › Reusable clauses, then link it here.")).catch((e) => onError(e instanceof Error ? e.message : "It could not be saved."))}>Save as a reusable clause</button> : null}
          </> : null}
          {selected.type === "page_break" ? <p className="text-xs text-foreground-500">The next block starts on a new page.</p> : null}
          <ConditionEditor when={selected.when} vars={vars} disabled={readOnly} onChange={(when) => setBlock(sel, { ...selected, when } as Block)} />
        </div> : null}
        {email ? null : sel === "preview" ? <div className="space-y-1" data-testid="studio-template-preview">
          <p className="text-xs text-foreground-500">{previewNote || "Making the preview…"}</p>
          {pdf.startsWith("html:") ? <div className="studio-html rounded-md border border-background-200 bg-white p-4" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(pdf.slice(5)) }} />
            : pdf ? <iframe title="Template preview" src={pdf} className="h-[70vh] w-full rounded-md border border-background-200" /> : null}
        </div> : null}
      </div>

      {/* Variables (an email has none of this column: the text editor's own variable list inserts the details) */}
      {!email ? <div className="min-w-0 space-y-2" data-testid="studio-template-variables">
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">This template's variables</p>
        <p className="text-[11px] text-foreground-500">They belong to this template only. Map each one to a field, a fixed value, a calculation, or have it typed in when the document is made.</p>
        {!readOnly ? <div className="flex gap-1">
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a variable label is up to 80 characters; no configurable value. */}
          <input className={FIELD} value={newLabel} maxLength={80} placeholder="New variable, e.g. Start date" onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && newLabel.trim()) { addVariable(newLabel, false); setNewLabel(""); } }} data-testid="studio-variable-new" />
          <button type="button" className={SMALL} disabled={!newLabel.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => { addVariable(newLabel, true); setNewLabel(""); }} title="Add it and put it where the cursor is">Add</button>
        </div> : null}
        {vars.map((v) => <VariableCard key={v.id} v={v} all={vars} cat={cat} disabled={readOnly}
          onChange={(nv) => set({ variables: vars.map((x) => (x.id === v.id ? nv : x)) })} onRemove={() => removeVariable(v)}
          onRename={(key) => onChange(renameVariable(value, v.key, key))} onInsert={() => insert(v.key)} />)}
        {!vars.length ? <p className="text-xs text-foreground-500">No variables yet.</p> : null}
      </div> : null}
    </div>
  </div>;
}

/** An email's two helpers under its text: change a detail (where it comes from, required, name) and rewrite the email with the AI. */
function EmailTools({ value, vars, cat, onChange, set, insert, removeVariable }: {
  value: TemplateContent; vars: Variable[]; cat: DataSource[]; onChange: (c: TemplateContent) => void; set: (p: Partial<TemplateContent>) => void;
  insert: (key: string) => void; removeVariable: (v: Variable) => void;
}) {
  const [open, setOpen] = useState("");
  const [ask, setAsk] = useState("");
  const [options, setOptions] = useState<HtmlOption[]>([]);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");
  const local = (k: string) => k.replace(/[^a-z0-9]+/g, "_");
  // the AI's text as the email: every {{detail}} it uses gets a variable (a record field when the catalogue has it, else typed in by hand)
  const use = (html: string) => {
    const have = new Set(vars.map((v) => v.key));
    const added: Variable[] = [];
    for (const m of `${value.email?.subject ?? ""} ${html}`.matchAll(/\{\{\s*([a-z][a-z0-9_]{0,59})\s*\}\}/g)) {
      const k = m[1]; if (have.has(k)) continue; have.add(k);
      const c = cat.find((d) => local(d.key) === k);
      // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): a detail the AI uses gets a variable from the records, else typed in by hand; display only, the server checks every field.
      added.push(c ? { id: newId(), key: k, label: c.label, type: c.type, source: { kind: "record", field: c.key }, required: true, missing: "block" }
        : { id: newId(), key: k, label: k.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()), type: "text", source: { kind: "manual" }, required: true, missing: "block" });
    }
    set({ email: { subject: value.email?.subject ?? "", html }, ...(added.length ? { variables: [...vars, ...added] } : {}) });
  };
  const rewrite = () => {
    const say = ask.trim();
    if (say.length < 3 || writing) return;
    setWriting(true); setError("");
    // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): what the AI is asked when an email is rewritten; display only, a person reviews and approves it.
    const q = `Rewrite this email (subject "${value.email?.subject ?? ""}") as asked: ${say}. Keep it a complete email with greeting and sign-off, no subject line in the body. Use only these placeholders: ${vars.map((v) => v.key).join(", ")}.`.slice(0, 1000);
    aiWrite("email_component", q, value.email?.html ?? "")
      .then((o) => { if (o.length) { setOptions(o); use(o[0].html); } else setError("The AI gave no version this time."); })
      .catch((e) => setError(e instanceof Error ? e.message : "The AI could not rewrite it just now."))
      .finally(() => setWriting(false));
  };
  const v = vars.find((x) => x.id === open);
  const chip = "rounded-full border px-3 py-1 text-xs";
  return <div className="space-y-3">
    <div className="space-y-2 rounded-md border border-purple-200 bg-purple-50/40 p-3" data-testid="email-rewrite">
      <p className="text-xs font-semibold text-purple-900"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />Rewrite with AI</p>
      <div className="flex gap-2">
        {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): what the admin asks the AI is up to 300 characters; display only. */}
        <input className="block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={ask} maxLength={300} disabled={writing} placeholder="e.g. shorter and friendlier, or add when they will hear back" onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") rewrite(); }} data-testid="email-rewrite-ask" />
        <button type="button" disabled={writing || ask.trim().length < 3} className="shrink-0 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50" onClick={rewrite} data-testid="email-rewrite-go">{writing ? "Writing…" : "Rewrite"}</button>
      </div>
      {options.length ? <div className="flex flex-wrap gap-1.5">{options.map((o, i) => <button key={i} type="button" disabled={writing} className={`${chip} ${o.html === value.email?.html ? "border-purple-500 bg-white font-semibold text-purple-900" : "border-background-300 bg-white hover:border-purple-300"}`} onClick={() => use(o.html)} data-testid="email-rewrite-option">{o.name || `Version ${i + 1}`}</button>)}</div> : null}
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
      <p className="text-[11px] text-foreground-500">The text above changes; pick another version or keep editing. Nothing is published until you press Save and publish.</p>
    </div>
    <div className="space-y-2" data-testid="email-details">
      <p className="text-xs font-semibold text-foreground-700">Details in this email <span className="font-normal text-foreground-500">· click one to change it</span></p>
      <div className="flex flex-wrap gap-1.5">{vars.map((x) => <button key={x.id} type="button" className={`${chip} ${open === x.id ? "border-primary-500 bg-primary-50 font-semibold text-primary-900" : "border-background-300 hover:border-primary-300"}`} onClick={() => setOpen(open === x.id ? "" : x.id)} data-testid="email-detail">{x.label}{x.source.kind === "manual" ? " · typed in" : ""}</button>)}</div>
      {v ? <VariableCard v={v} all={vars} cat={cat} onChange={(nv) => set({ variables: vars.map((x) => (x.id === v.id ? nv : x)) })} onRemove={() => { removeVariable(v); setOpen(""); }}
        onRename={(key) => onChange(renameVariable(value, v.key, key))} onInsert={() => insert(v.key)} /> : null}
    </div>
  </div>;
}
