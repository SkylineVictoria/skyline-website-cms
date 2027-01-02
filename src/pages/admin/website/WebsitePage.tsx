/**
 * WEBSITE-CMS-1 (owner, 2027-01-02: "everything must be controlled by cms, don't put anything in front end, even color of website too").
 * Website > Sections, theme and wording. Three tabs:
 *   Pages   a page as a list of sections: add, edit, move, hide, remove; Publish makes the draft live
 *   Theme   every colour, both fonts, text size and corners, with a live sample; a hard-to-read theme cannot be published
 *   Wording the fixed words of the website (button labels, small headings, empty-state lines)
 * Editing opens in a drawer over this screen (?open=...). Every change is checked and stored by the database.
 */
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): display and steps; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { fallbackSiteData, loadPublicSiteData, type PublicSiteData } from "@/lib/publicData";
import { PublicSiteContext } from "@/hooks/publicSiteContext";
import { websiteThemeStyle, type WebsiteSection, type WebsiteTheme } from "@/lib/website";
import { SectionList } from "@/components/website/Sections";
import { MediaUrlInput, PageHeader, SectionTabs } from "@/pages/admin/components/ui";
import {
  publishLayout, publishTheme, refreshStart, revertLayout, revertTheme, saveLayout, saveTheme, setSiteText, themeProblems, websiteAdmin,
  type AdminPage, type AdminText, type WebsiteAdmin,
} from "@/lib/websiteAdminApi";
import { COLOUR_LABELS, colourLabel, SECTION_FIELDS, type SectionField } from "@/pages/admin/website/sectionFields";
import { ArticlesTab, EventsTab } from "@/pages/admin/website/ContentTabs";

// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 hover:bg-background-50 disabled:text-foreground-400`;
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
const small = "min-h-[36px] rounded-lg border border-background-300 bg-white px-3 text-sm font-semibold text-foreground-900 hover:bg-background-50 disabled:cursor-not-allowed disabled:text-foreground-400";
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm text-foreground-950";
const card = "rounded-xl border border-background-200 bg-white";
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const newId = () => `s-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

function Label({ text, hint, children }: { text: string; hint?: string; children: ReactNode }) {
  return <label className="block text-sm font-medium text-foreground-900">{text}<span className="mt-1 block">{children}</span>{hint ? <span className="mt-1 block text-xs font-normal text-foreground-600">{hint}</span> : null}</label>;
}

/* ------------------------------------------------------------------ preview */

/** Draws draft sections exactly as the website would, with the website's own published content around them. */
function Preview({ sections, theme, admin }: { sections: WebsiteSection[]; theme: WebsiteTheme; admin: WebsiteAdmin }) {
  const [data, setData] = useState<PublicSiteData | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { loadPublicSiteData().then(setData).catch((e: Error) => setError(e.message)); }, []);
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  const value = useMemo(() => ({ data: data ?? fallbackSiteData(), status: "ready" as const, isLive: true, error: null, refresh: async () => undefined, reload: () => undefined }), [data]);
  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-600">Loading the preview…</p>;
  return (
    <PublicSiteContext.Provider value={value}>
      <div data-testid="website-preview" className="overflow-hidden rounded-xl border border-background-200 bg-[var(--w-page-bg)] font-[family-name:var(--w-font-body)] text-[var(--w-text)]" style={websiteThemeStyle(theme, admin.fonts)}>
        <SectionList sections={sections} site={data.website} />
      </div>
    </PublicSiteContext.Provider>
  );
}

/* ------------------------------------------------------------------ section editor */

function FieldInput({ field, value, onChange, admin }: { field: SectionField; value: unknown; onChange: (v: unknown) => void; admin: WebsiteAdmin }) {
  const text = typeof value === "string" ? value : "";
  if (field.type === "toggle") return (
    <label className="flex min-h-[44px] items-center gap-3 text-sm font-medium text-foreground-900">
      <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5" />{field.label}
    </label>
  );
  if (field.type === "image") return <MediaUrlInput label={field.label} value={text} onChange={onChange} hint={field.hint} />;
  if (field.type === "target") return (
    <Label text={field.label} hint={field.hint ?? "A button opens a page or one of the existing flows. It cannot open a form on the website."}>
      <select value={text} onChange={(e) => onChange(e.target.value)} className={input}>
        <option value="">Nothing (the button is not shown)</option>
        <optgroup label="A flow">{admin.flows.map((f) => <option key={f.key} value={`flow:${f.key}`}>{f.label}</option>)}</optgroup>
        <optgroup label="A page">{admin.pages.filter((p) => !p.slug.includes(":")).map((p) => <option key={p.id} value={`page:${p.slug}`}>{p.name} ({p.slug})</option>)}</optgroup>
      </select>
    </Label>
  );
  if (field.type === "number") return <Label text={field.label} hint={field.hint}><input type="number" min={1} max={40} value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} className={input} /></Label>;
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  if (field.type === "long") return <Label text={field.label} hint={field.hint}><textarea rows={4} maxLength={4000} value={text} onChange={(e) => onChange(e.target.value)} className={`${input} py-2`} /></Label>;
  if (field.type === "list") {
    const items = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
    const set = (next: Record<string, unknown>[]) => onChange(next);
    const move = (at: number, by: number) => { const next = [...items]; const [row] = next.splice(at, 1); next.splice(at + by, 0, row); set(next); };
    return (
      <fieldset className="rounded-lg border border-background-200 p-3">
        <legend className="px-1 text-sm font-semibold text-foreground-950">{field.label}</legend>
        <div className="space-y-3">
          {items.map((item, at) => (
            <div key={at} className="rounded-lg border border-background-200 bg-background-50 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <b className="text-sm text-foreground-950">{field.item} {at + 1}</b>
                <span className="flex gap-1.5">
                  <button type="button" className={small} disabled={at === 0} onClick={() => move(at, -1)}>Up</button>
                  <button type="button" className={small} disabled={at === items.length - 1} onClick={() => move(at, 1)}>Down</button>
                  <button type="button" className={small} onClick={() => set(items.filter((_, i) => i !== at))}>Remove</button>
                </span>
              </div>
              <div className="space-y-3">{(field.fields ?? []).map((sub) => <FieldInput key={sub.key} field={sub} value={item[sub.key]} admin={admin} onChange={(v) => set(items.map((row, i) => (i === at ? { ...row, [sub.key]: v } : row)))} />)}</div>
            </div>
          ))}
          <button type="button" className={small} disabled={items.length >= 24} title={items.length >= 24 ? "A list holds at most 24 items." : undefined} onClick={() => set([...items, {}])}>Add a {field.item}</button>
        </div>
      </fieldset>
    );
  }
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  return <Label text={field.label} hint={field.hint}><input type="text" maxLength={400} value={text} onChange={(e) => onChange(e.target.value)} className={input} /></Label>;
}

function SectionEditor({ section, admin, busy, onSave, onRemove }: { section: WebsiteSection; admin: WebsiteAdmin; busy: boolean; onSave: (s: WebsiteSection) => void; onRemove: () => void }) {
  const [content, setContent] = useState<Record<string, unknown>>(section.content);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fields = SECTION_FIELDS[section.kind] ?? [];
  return (
    <div className="space-y-4" data-testid="section-editor">
      {fields.map((field) => <FieldInput key={field.key} field={field} value={content[field.key]} admin={admin} onChange={(v) => setContent((c) => ({ ...c, [field.key]: v }))} />)}
      <div className="flex flex-wrap gap-2 border-t border-background-200 pt-4">
        <button type="button" className={primary} disabled={busy} onClick={() => onSave({ ...section, content })} data-testid="section-save">Save to the draft</button>
        {confirmRemove
          ? <button type="button" className={`${btn} border border-red-300 bg-white text-red-800`} disabled={busy} onClick={onRemove} data-testid="section-remove-confirm">Yes, remove this section from the draft</button>
          : <button type="button" className={secondary} disabled={busy} onClick={() => setConfirmRemove(true)} data-testid="section-remove">Remove this section</button>}
      </div>
      <p className="text-xs text-foreground-600">Saving changes the draft only. Visitors see it after you press Publish on the page.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ tabs */

function PagesTab({ admin, open, setOpen, run, busy }: { admin: WebsiteAdmin; open: string | null; setOpen: (v: string | null) => void; run: (work: () => Promise<unknown>, done: string) => Promise<boolean>; busy: boolean }) {
  const [params, setParams] = useSearchParams();
  const pages = admin.pages.filter((p) => !p.slug.includes(":") && p.slug !== "/404");
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  const page: AdminPage | undefined = pages.find((p) => p.id === params.get("page")) ?? pages.find((p) => p.slug === "/") ?? pages[0];
  if (!page) return <p className="text-sm text-foreground-700">There is no page yet. Add one under Website, Pages.</p>;
  const sections = page.draft;
  const kindLabel = (kind: string) => admin.kinds.find((k) => k.kind === kind)?.label ?? kind;
  const kindNote = (kind: string) => admin.kinds.find((k) => k.kind === kind)?.note ?? "";
  const save = (next: WebsiteSection[], done: string) => run(() => saveLayout(page.id, next), done);
  const move = (at: number, by: number) => { const next = [...sections]; const [row] = next.splice(at, 1); next.splice(at + by, 0, row); void save(next, "Order saved to the draft."); };
  const editing = open?.startsWith("section:") ? sections.find((s) => s.id === open.slice(8)) : undefined;
  const never = page.published === null;
  return (
    <div data-testid="website-pages">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Label text="Page">
          <select value={page.id} onChange={(e) => setParams((p) => { const n = new URLSearchParams(p); n.set("page", e.target.value); n.delete("open"); return n; })} className={`${input} min-w-[240px]`} data-testid="website-page-select">
            {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
            {pages.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.slug}){p.status !== "Published" ? ` · ${p.status}` : ""}</option>)}
          </select>
        </Label>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${page.changed ? "bg-amber-100 text-amber-900" : "bg-green-100 text-green-800"}`} data-testid="website-page-state">
          {never && !sections.length ? "No sections yet" : page.changed ? "Draft has changes" : "Published"}
        </span>
        <span className="ml-auto flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={!sections.length} title={!sections.length ? "Add a section first." : undefined} onClick={() => setOpen("preview")} data-testid="website-preview-open">Preview page</button>
          <button type="button" className={secondary} disabled={busy || !page.changed || never} title={never ? "This page has not been published yet." : !page.changed ? "The draft is the same as the published page." : undefined}
            onClick={() => void run(() => revertLayout(page.id), "The draft is back to the published page.")} data-testid="website-page-revert">Back to published</button>
          <button type="button" className={primary} disabled={busy || !page.changed} title={!page.changed ? "Nothing has changed since the last publish." : undefined}
            onClick={() => void run(() => publishLayout(page.id), "Published. Visitors see the new page now.")} data-testid="website-page-publish">Publish</button>
        </span>
      </div>
      <p className="mb-3 text-sm text-foreground-700">
        A page is a list of sections. Move, hide, edit or add one. Changes stay in the draft until you press Publish.
        {page.published_at ? ` Last published ${when(page.published_at)}${page.published_by ? ` by ${page.published_by}` : ""}.` : ""}
        {never ? " Until this page has published sections, it shows the text written under Website, Pages." : ""}
      </p>
      <ol className="space-y-2" data-testid="website-sections">
        {sections.map((section, at) => (
          <li key={section.id} className={`${card} flex flex-wrap items-center gap-3 p-3 ${section.hidden ? "opacity-70" : ""}`} data-testid={`section-${section.kind}`}>
            <span className="min-w-0 flex-1">
              <b className="block text-sm text-foreground-950">{kindLabel(section.kind)}{section.hidden ? <span className="ml-2 rounded-full bg-background-200 px-2 py-0.5 text-xs font-semibold text-foreground-700">Hidden</span> : null}</b>
              <span className="block truncate text-xs text-foreground-600">{String(section.content.heading ?? section.content.headline ?? "") || kindNote(section.kind)}</span>
            </span>
            <span className="flex flex-wrap gap-1.5">
              <button type="button" className={small} disabled={busy || at === 0} onClick={() => move(at, -1)} aria-label={`Move ${kindLabel(section.kind)} up`}>Up</button>
              <button type="button" className={small} disabled={busy || at === sections.length - 1} onClick={() => move(at, 1)} aria-label={`Move ${kindLabel(section.kind)} down`}>Down</button>
              <button type="button" className={small} disabled={busy} onClick={() => void save(sections.map((s) => (s.id === section.id ? { ...s, hidden: !s.hidden } : s)), section.hidden ? "Section shown in the draft." : "Section hidden in the draft.")}>{section.hidden ? "Show" : "Hide"}</button>
              <button type="button" className={small} onClick={() => setOpen(`section:${section.id}`)} data-testid={`section-edit-${section.kind}`}>Edit</button>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" className={`${secondary} mt-3`} disabled={sections.length >= 40} title={sections.length >= 40 ? "A page holds at most 40 sections." : undefined} onClick={() => setOpen("add")} data-testid="website-add-section">Add a section</button>

      {open === "add" ? (
        <Drawer title="Add a section" onClose={() => setOpen(null)} width="narrow" testId="website-add-drawer">
          <ul className="space-y-2">
            {admin.kinds.map((k) => (
              <li key={k.kind}><button type="button" disabled={busy} data-testid={`add-${k.kind}`}
                onClick={() => { const id = newId(); void save([...sections, { id, kind: k.kind, hidden: false, content: {} }], "Section added to the draft.").then((ok) => setOpen(ok ? `section:${id}` : null)); }}
                className="w-full rounded-lg border border-background-200 bg-white p-3 text-left hover:border-primary-400">
                <b className="block text-sm text-foreground-950">{k.label}</b><span className="block text-xs text-foreground-600">{k.note}</span>
              </button></li>
            ))}
          </ul>
        </Drawer>
      ) : null}
      {editing ? (
        <Drawer title={`Edit section: ${kindLabel(editing.kind)}`} onClose={() => setOpen(null)} testId="website-section-drawer">
          <SectionEditor key={editing.id} section={editing} admin={admin} busy={busy}
            onSave={(next) => void save(sections.map((s) => (s.id === next.id ? next : s)), "Section saved to the draft.").then((ok) => { if (ok) setOpen(null); })}
            onRemove={() => void save(sections.filter((s) => s.id !== editing.id), "Section removed from the draft.").then((ok) => { if (ok) setOpen(null); })} />
        </Drawer>
      ) : null}
      {open === "preview" ? (
        <Drawer title={`Preview of the draft: ${page.name}`} onClose={() => setOpen(null)} width="full" testId="website-preview-drawer">
          <Preview sections={sections} theme={admin.theme.draft} admin={admin} />
        </Drawer>
      ) : null}
    </div>
  );
}

function ThemeTab({ admin, run, busy }: { admin: WebsiteAdmin; run: (work: () => Promise<unknown>, done: string) => Promise<boolean>; busy: boolean }) {
  const [theme, setTheme] = useState<WebsiteTheme>(admin.theme.draft);
  const stored = JSON.stringify(admin.theme.draft);
  useEffect(() => { setTheme(JSON.parse(stored) as WebsiteTheme); }, [stored]);
  const dirty = JSON.stringify(theme) !== stored;
  const valid = COLOUR_LABELS.every(([key]) => /^#[0-9a-f]{6}$/i.test(theme.colours[key] ?? ""));
  const problems = valid ? themeProblems(theme) : [];
  const setColour = (key: string, value: string) => setTheme((t) => ({ ...t, colours: { ...t.colours, [key]: value.toLowerCase() } }));
  const publishWhy = dirty ? "Save the draft first." : admin.theme.problems.length ? "Fix the colours that are hard to read first." : !admin.theme.changed ? "The draft is the same as the published theme." : "";
  return (
    <div data-testid="website-theme">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-foreground-700">Every colour, font and shape of the website. Change a value and the whole site follows after you publish.
          {admin.theme.published_at ? ` Last published ${when(admin.theme.published_at)}${admin.theme.published_by ? ` by ${admin.theme.published_by}` : ""}.` : ""}</p>
        <button type="button" className={secondary} disabled={busy || (!admin.theme.changed && !dirty)} title={!admin.theme.changed && !dirty ? "The draft is the same as the published theme." : undefined}
          onClick={() => void run(() => revertTheme(), "The draft is back to the published theme.")} data-testid="theme-revert">Back to the published theme</button>
        <button type="button" className={secondary} disabled={busy || !dirty || !valid} title={!valid ? "Each colour needs a six-digit code such as #b8460b." : !dirty ? "Nothing to save." : undefined}
          onClick={() => void run(() => saveTheme(theme), "Theme draft saved.")} data-testid="theme-save">Save draft</button>
        <button type="button" className={primary} disabled={busy || Boolean(publishWhy)} title={publishWhy || undefined}
          onClick={() => void run(() => publishTheme(), "Theme published. The website uses it now.")} data-testid="theme-publish">Publish theme</button>
      </div>
      {publishWhy && (dirty || admin.theme.changed) ? <p className="mb-3 text-sm text-foreground-700" data-testid="theme-publish-why">Publish is not available yet: {publishWhy}</p> : null}
      {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className={`${card} p-4`}>
          <h3 className="mb-3 font-heading text-base font-semibold text-foreground-950">Colours</h3>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {COLOUR_LABELS.map(([key, label]) => (
              <div key={key} className="rounded-lg border border-background-200 p-2.5">
                <span className="mb-1.5 block text-sm font-medium text-foreground-900">{label}</span>
                <span className="flex items-center gap-2">
                  <input type="color" aria-label={`${label} picker`} value={/^#[0-9a-f]{6}$/i.test(theme.colours[key] ?? "") ? theme.colours[key] : "#000000"} onChange={(e) => setColour(key, e.target.value)} className="h-11 w-11 shrink-0 cursor-pointer rounded border border-background-300 bg-white p-0.5" />
                  {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
                  <input type="text" aria-label={`${label} code`} value={theme.colours[key] ?? ""} maxLength={7} onChange={(e) => setColour(key, e.target.value)} className={`${input} font-mono`} data-testid={`colour-${key}`} />
                </span>
              </div>
            ))}
          </div>
          {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
          <div role="status" className={`mt-3 rounded-lg border p-3 text-sm ${problems.length ? "border-amber-300 bg-amber-50 text-amber-950" : "border-green-200 bg-green-50 text-green-900"}`} data-testid="theme-contrast">
            {!valid ? "Each colour needs a six-digit code such as #b8460b."
              : problems.length ? <><b>Hard to read:</b><ul className="mt-1 list-disc pl-5">{problems.map((p) => <li key={`${p.text}-${p.background}`}>{colourLabel(p.text)} on {colourLabel(p.background)} ({p.contrast} to 1; it needs 4.5 to 1)</li>)}</ul></>
              : "Every text and background pair passes the contrast check for reading."}
          </div>
          <h3 className="mb-3 mt-5 font-heading text-base font-semibold text-foreground-950">Type and shape</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Label text="Heading font"><select value={theme.heading_font} onChange={(e) => setTheme((t) => ({ ...t, heading_font: e.target.value }))} className={input} data-testid="theme-heading-font">{admin.fonts.map((f) => <option key={f.name}>{f.name}</option>)}</select></Label>
            <Label text="Body font"><select value={theme.body_font} onChange={(e) => setTheme((t) => ({ ...t, body_font: e.target.value }))} className={input}>{admin.fonts.map((f) => <option key={f.name}>{f.name}</option>)}</select></Label>
            <Label text="Text size"><select value={theme.text_size} onChange={(e) => setTheme((t) => ({ ...t, text_size: e.target.value }))} className={input}><option value="small">Small</option><option value="standard">Standard</option><option value="large">Large</option></select></Label>
            <Label text="Corners"><select value={theme.corners} onChange={(e) => setTheme((t) => ({ ...t, corners: e.target.value }))} className={input} data-testid="theme-corners"><option value="square">Square</option><option value="rounded">Rounded</option><option value="round">Round</option></select></Label>
          </div>
          <p className="mt-3 text-xs text-foreground-600">The logo and favicon are under Website, Website Settings.</p>
        </div>
        <div className={`${card} p-4`}>
          <h3 className="mb-3 font-heading text-base font-semibold text-foreground-950">Live sample</h3>
          {valid ? (
            <div style={websiteThemeStyle(theme, admin.fonts)} className="overflow-hidden rounded-[var(--w-radius)] border border-[var(--w-border)] font-[family-name:var(--w-font-body)]" data-testid="theme-sample">
              <div className="bg-[var(--w-dark-bg)] px-4 py-2 text-sm text-[var(--w-dark-text)]">Dark band text</div>
              <div className="flex flex-col gap-3 bg-[var(--w-soft-bg)] p-5">
                <span className="self-start rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">Badge</span>
                <span className="font-[family-name:var(--w-font-heading)] text-2xl font-bold text-[var(--w-text)]">Headline in the heading font</span>
                <span className="text-[var(--w-muted-text)]">Body text in the body font. <span className="font-semibold text-[var(--w-link)] underline">A link</span></span>
                <span className="flex flex-wrap gap-2">
                  <span className="rounded-[var(--w-radius)] bg-[var(--w-button)] px-4 py-2.5 font-semibold text-[var(--w-button-text)]">Button</span>
                  <span className="rounded-[var(--w-radius)] border border-[var(--w-text)] bg-[var(--w-page-bg)] px-4 py-2.5 font-semibold text-[var(--w-text)]">Second button</span>
                </span>
              </div>
            </div>
          ) : null}
          <p className="mt-3 text-xs text-foreground-600">The sample uses the values on the left as you change them.</p>
        </div>
      </div>
    </div>
  );
}

function WordingTab({ admin, open, setOpen, run, busy }: { admin: WebsiteAdmin; open: string | null; setOpen: (v: string | null) => void; run: (work: () => Promise<unknown>, done: string) => Promise<boolean>; busy: boolean }) {
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  const editing: AdminText | undefined = open?.startsWith("text:") ? admin.texts.find((t) => t.key === open.slice(5)) : undefined;
  const [value, setValue] = useState("");
  useEffect(() => { setValue(editing?.value ?? ""); }, [editing?.key, editing?.value]);
  const areas = [...new Set(admin.texts.map((t) => t.area))];
  return (
    <div data-testid="website-wording">
      <p className="mb-3 text-sm text-foreground-700">The fixed words of the website: button labels, small headings and the lines shown when there is nothing to list. A change shows on the website straight away. A blank wording is not shown.</p>
      {areas.map((area) => (
        <div key={area} className={`${card} mb-3 overflow-x-auto`}>
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="px-4 pt-3 text-left font-heading text-base font-semibold text-foreground-950">{area}</caption>
            <thead><tr className="text-xs text-foreground-600"><th className="px-4 py-2 font-semibold">Where it shows</th><th className="px-4 py-2 font-semibold">Wording</th><th className="px-4 py-2" /></tr></thead>
            <tbody>
              {admin.texts.filter((t) => t.area === area).map((t) => (
                <tr key={t.key} className="border-t border-background-200 align-top" data-testid={`text-${t.key}`}>
                  <td className="px-4 py-2.5 text-foreground-700">{t.note}</td>
                  <td className="px-4 py-2.5 text-foreground-950">{t.value || <span className="text-foreground-500">Blank (not shown)</span>}</td>
                  <td className="px-4 py-2.5 text-right"><button type="button" className={small} onClick={() => setOpen(`text:${t.key}`)} data-testid={`text-edit-${t.key}`}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {editing ? (
        <Drawer title={`Wording: ${editing.area}`} onClose={() => setOpen(null)} width="narrow" testId="website-text-drawer">
          <div className="space-y-4">
            <Label text={editing.note} hint="600 characters at most. Leave blank to show nothing there.">
              {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
              <textarea rows={4} maxLength={600} value={value} onChange={(e) => setValue(e.target.value)} className={`${input} py-2`} data-testid="text-value" />
            </Label>
            <button type="button" className={primary} disabled={busy || value.trim() === editing.value} title={value.trim() === editing.value ? "Nothing has changed." : undefined}
              onClick={() => void run(() => setSiteText(editing.key, value), "Wording saved. The website shows it now.").then((ok) => { if (ok) setOpen(null); })} data-testid="text-save">Save</button>
            {editing.updated_by ? <p className="text-xs text-foreground-600">Last changed {when(editing.updated_at)} by {editing.updated_by}.</p> : null}
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ start dates */

/**
 * The next start date the website shows for each course is kept in the database, because working one out takes several seconds.
 * Opening this screen works out any that are older than a day, one at a time, while the screen stays usable.
 */
function StartDates({ admin, reload }: { admin: WebsiteAdmin; reload: () => Promise<void> }) {
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [ran, setRan] = useState(false);
  const stale = useMemo(() => admin.starts.filter((s) => !s.computed_at || Date.now() - new Date(s.computed_at).getTime() > 86_400_000), [admin.starts]);
  const work = useCallback(async (rows: WebsiteAdmin["starts"]) => {
    setError("");
    try { for (const row of rows) { setWorking(`${row.name} (${row.side === "coe" ? "overseas" : "local"})`); await refreshStart(row.slug, row.side); } await reload(); }
    catch (e) { setError((e as Error).message); } finally { setWorking(""); }
  }, [reload]);
  useEffect(() => { if (!ran && stale.length) { setRan(true); void work(stale); } }, [ran, stale, work]);
  if (!admin.starts.length) return null;
  const last = admin.starts.map((s) => s.computed_at).filter(Boolean).sort().at(-1) ?? null;
  return (
    <div className={`${card} mt-5 p-4`} data-testid="website-starts">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-heading text-base font-semibold text-foreground-950">Next start dates shown on the website</h3>
          <p className="text-sm text-foreground-700">{working ? `Working out ${working}…` : last ? `Last worked out ${when(last)}. They are worked out again when this screen is opened, at most once a day.` : "Not worked out yet."}</p>
        </div>
        <button type="button" className={small} disabled={Boolean(working)} onClick={() => void work(admin.starts)} data-testid="website-starts-refresh">Work them out now</button>
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
      <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm text-foreground-800 sm:grid-cols-2">
        {admin.starts.map((s) => <li key={`${s.slug}-${s.side}`}>{s.name}, {s.side === "coe" ? "overseas students" : "local students"}: <b>{s.starts_on ? new Date(`${s.starts_on}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : s.computed_at ? "no start in the next 12 months" : "not worked out yet"}</b></li>)}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function WebsitePage() {
  const [admin, setAdmin] = useState<WebsiteAdmin | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [params, setParams] = useSearchParams();
  const tab = ["pages", "theme", "wording", "articles", "events"].includes(params.get("tab") ?? "") ? (params.get("tab") as string) : "pages";
  const open = params.get("open");
  const setOpen = useCallback((v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set("open", v); else n.delete("open"); return n; }), [setParams]);
  const load = useCallback(async () => {
    try { setAdmin(await websiteAdmin()); setError(""); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const run = useCallback(async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true); setNotice(""); setError("");
    try { await work(); await load(); setNotice(done); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); }
  }, [load]);
  return (
    <div data-testid="website-page">
      <PageHeader title="Sections, theme and wording" description="What the public website shows and how it looks. Nothing a visitor sees is written in the code: it all comes from here, Website Settings, the menu, the footer and the course records." />
      <SectionTabs tabs={[{ id: "pages", label: "Pages" }, { id: "theme", label: "Theme" }, { id: "wording", label: "Wording" }, { id: "articles", label: "Articles" }, { id: "events", label: "Events" }]} active={tab}
        onChange={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", id); n.delete("open"); return n; })} />
      <div className="mt-4">
        {error ? <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="website-error">{error}</p> : null}
        {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
        {notice ? <p role="status" className="mb-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900" data-testid="website-notice">{notice}</p> : null}
        {!admin && !error ? <p className="text-sm text-foreground-600">Loading the website…</p> : null}
        {admin && tab === "pages" ? <><PagesTab admin={admin} open={open} setOpen={setOpen} run={run} busy={busy} /><StartDates admin={admin} reload={load} /></> : null}
        {admin && tab === "theme" ? <ThemeTab admin={admin} run={run} busy={busy} /> : null}
        {admin && tab === "articles" ? <ArticlesTab admin={admin} open={open} setOpen={setOpen} run={run} busy={busy} /> : null}
        {admin && tab === "events" ? <EventsTab admin={admin} open={open} setOpen={setOpen} run={run} busy={busy} /> : null}
        {admin && tab === "wording" ? <WordingTab admin={admin} open={open} setOpen={setOpen} run={run} busy={busy} /> : null}
      </div>
    </div>
  );
}
