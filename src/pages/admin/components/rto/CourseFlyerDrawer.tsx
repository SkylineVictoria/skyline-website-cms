import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { registeredWeeks, rto, type CourseDetail } from "@/pages/admin/lib/rto";
import { rasteriseLogo } from "@/pages/agency/lib/applicationPdf";
import { imageFromBytes, loadLogo } from "../../../../../supabase/functions/_shared/notification/pdf-logo";
import { FLYER_LAYOUTS, type CourseFlyerData, type FlyerImage, type FlyerLayout } from "@/lib/courseFlyerPdf";
import { uploadCmsImage } from "@/pages/admin/lib/storage";
import { createFlyerTemplate, draftOf, freePhotoCredit, listFlyerTemplates, saveFlyerTemplate, photoWords, searchFreePhotos, setDefaultFlyerTemplate, type FlyerTemplate, type FlyerTemplateDraft, type FreePhoto } from "@/lib/flyerTemplates";
import { useDataVersion } from "@/lib/liveData";
import { orgForAi, useLogiPlace, useLogiSettingsDesign } from "@/lib/designChat";
import LogiDesignSign from "@/components/assistant/LogiDesignSign";
import { signingAction } from "@/lib/signingApi";
import { institutionToday } from "@/lib/timeZone";

/**
 * COURSE-FLYER-MAKE (owner 2026-12-22): makes a new branded flyer for a course from its record (Training.gov.au, CRICOS, website
 * text, units, open intakes) and Website Settings, shows it, and downloads it. Nothing is stored: each open builds it from the current
 * data, so a change to the course shows in the next flyer.
 * COURSE-FLYER-TEMPLATES (owner 2026-12-22): the design comes from a stored template (public.cms_flyer_templates): pick one, change
 * it (layout, colours, tagline, photo: upload or a free CC0 photo, sections), save the change or save it as a new template.
 */
type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const lines = (v: unknown) => (str(v) ?? "").split(/\n+/).map(l => l.replace(/^[\s•\-*·]+/, "").trim()).filter(l => l.length > 2);
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function coursePhoto(url: string | null): Promise<FlyerImage | null> {
  if (!url || !/^https:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 8 * 1024 * 1024) return null;
    const img = imageFromBytes(bytes);
    if (img) return { bytes: img.bytes, type: img.type };
    const webp = await rasteriseLogo(bytes, "webp");
    return webp ? { bytes: webp.bytes, type: webp.type } : null;
  } catch { return null; }
}

/** The flyer's content from the course, its units and intakes, and Website Settings. */
async function loadFlyerData(courseId: string, photoUrl: string | null = null): Promise<{ data: CourseFlyerData; logo: FlyerImage | null; photo: FlyerImage | null }> {
  const [{ data: c, error }, detail, { data: s }] = await Promise.all([
    supabase.from("cms_courses").select("code, name, slug, cricos, cricos_course_code, duration, mode, campus, show_fees, full_description, short_description, entry_requirements, career, image, tga_occupations, tga_qualification_level, cricos_duration_weeks, cricos_tuition_fee, cricos_non_tuition_fee, cricos_total_cost").eq("id", courseId).single(),
    rto<CourseDetail>("course_get", { courseId }),
    // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
    supabase.from("cms_settings").select("name, address, phone, email, website, rto, cricos, logo, primary_color").order("id", { ascending: true }).limit(1),
  ]);
  if (error || !c) throw new Error("The course could not be read.");
  const row = c as Row, set = ((s ?? [])[0] ?? {}) as Row;
  const careers = [...lines(row.career), ...(Array.isArray(row.tga_occupations) ? row.tga_occupations.map(String) : [])]
    .filter((v, i, all) => all.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
  const today = institutionToday();
  const tuition = num(row.cricos_tuition_fee), nonTuition = num(row.cricos_non_tuition_fee);
  const [logo, photo] = await Promise.all([
    str(set.logo) ? loadLogo(set.logo, window.location.origin, fetch, window.location.protocol === "http:", rasteriseLogo).catch(() => null) : Promise.resolve(null),
    coursePhoto(photoUrl ?? str(row.image)),
  ]);
  return {
    logo: logo ? { bytes: logo.bytes, type: logo.type } : null, photo,
    data: {
      code: String(row.code ?? ""), name: String(row.name ?? ""), level: str(row.tga_qualification_level),
      cricosCode: str(row.cricos_course_code) ?? str(row.cricos),
      durationWeeks: num(row.cricos_duration_weeks) ?? registeredWeeks(str(row.duration)), durationText: str(row.duration),
      mode: str(row.mode), campus: str(row.campus),
      tuitionFee: tuition, nonTuitionFee: nonTuition,
      totalCost: num(row.cricos_total_cost) ?? (tuition !== null && nonTuition !== null ? tuition + nonTuition : tuition),
      showFees: row.show_fees !== false,
      description: str(row.full_description) ?? str(row.short_description),
      entryRequirements: lines(row.entry_requirements).filter(l => !/^no licensing/i.test(l)),
      careers,
      units: detail.units.filter(u => u.isActive).map(u => ({ code: u.code, name: u.name, core: u.unitType === "core" })),
      // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
      intakes: [...new Set(detail.intakes.filter(i => i.status === "open" && i.startDate >= today).map(i => i.startDate))].sort(),
      courseUrl: str(row.slug) ? `${window.location.origin}/courses/${encodeURIComponent(String(row.slug))}` : null,
      institution: {
        name: str(set.name) ?? brandText("Skyline Institute of Technology"), address: str(set.address), phone: str(set.phone), email: str(set.email),
        website: str(set.website), rto: str(set.rto), cricos: str(set.cricos),
      },
      accent: str(set.primary_color),
    },
  };
}

const LAYOUT_SWATCH: Record<FlyerLayout, (acc: string, dark: string) => ReactNode> = {
  classic: (a, d) => <><span className="absolute inset-x-0 top-0 h-3/5" style={{ background: d }} /><span className="absolute inset-x-0 top-[52%] h-1.5 -skew-y-6" style={{ background: a }} /></>,
  bold: (a, d) => <><span className="absolute inset-x-0 top-0 h-3/5" style={{ background: a }} /><span className="absolute inset-x-0 top-[52%] h-1.5 -skew-y-6" style={{ background: d }} /></>,
  clean: (a) => <><span className="absolute inset-x-0 top-0 h-1" style={{ background: a }} /><span className="absolute right-1.5 top-3 h-6 w-5 rounded-sm" style={{ background: a, opacity: 0.6 }} /><span className="absolute left-1.5 top-4 h-1 w-6 rounded bg-foreground-400" /></>,
  split: (a, d) => <><span className="absolute left-0 top-0 h-3/5 w-[42%] bg-foreground-300" /><span className="absolute right-0 top-0 h-3/5 w-[58%]" style={{ background: d }} /><span className="absolute left-[42%] top-0 h-3/5 w-0.5" style={{ background: a }} /></>,
};
const NAVY_HEX = "#111f3b";
// rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
const builtIn = (layout: FlyerLayout, name: string, tagline: string | null, isDefault = false): FlyerTemplate => ({
  id: `built-in-${layout}`, name, layout, accent: null, dark: null, photo_url: null, photo_credit: null, tagline, show_fees: null, show_intakes: true, show_units: true,
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  is_default: isDefault, built_in: true, updated_at: "",
});
/** The seeded designs (migration 20261222100000), used when the stored templates cannot be read. */
const BUILT_IN: FlyerTemplate[] = [builtIn("classic", "Classic navy", null, true), builtIn("bold", "Bold colour", "Start your career with hands-on training"),
  builtIn("clean", "Clean white", null), builtIn("split", "Photo split", "Nationally recognised training")];

export default function CourseFlyerDrawer({ courseId, courseCode, courseName, onClose }: { courseId: string; courseCode: string; courseName?: string; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState("");
  const [templates, setTemplates] = useState<FlyerTemplate[] | null>(null);
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<FlyerTemplateDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [newName, setNewName] = useState("");
  const [siteAccent, setSiteAccent] = useState<string | null>(null);
  const [courseShowsFees, setCourseShowsFees] = useState(true);
  const [photos, setPhotos] = useState<{ open: boolean; query: string; list: FreePhoto[]; page: number; more: boolean; busy: boolean; error: string }>({ open: false, query: "", list: [], page: 1, more: false, busy: false, error: "" });
  const urlRef = useRef("");
  const version = useDataVersion();
  const current = templates?.find((t) => t.id === selected) ?? null;
  const dirty = !!(current && draft && JSON.stringify(draftOf(current)) !== JSON.stringify(draft));
  // LOGI-DESIGN-MORE: Logi changes the open template's design (layout, colours, tagline, which sections show); the flyer beside it follows,
  // and nothing is kept until Save. Photos are never chosen by the AI.
  const logiOn = useLogiPlace("flyer") && !offline;
  const logi = useLogiSettingsDesign<FlyerTemplateDraft | null>({
    on: logiOn && !!draft, label: "Course flyer",
    greeting: "I'm your flyer designer. Tell me what you want (bolder, cleaner, other colours, a new tagline, which sections to show), or upload a picture of a flyer you like. The flyer beside you changes at once; Save the template to keep it.",
    suggestions: ["Bolder and more eye-catching", "Clean and premium", "Use navy and orange", "Write a short tagline"],
    current: draft,
    apply: (next) => { if (next) { setDraft(next); setEditing(true); } },
    design: async ({ current: cur, ask, picture }) => {
      if (!cur) throw new Error("Pick a template first.");
      const org = await orgForAi();
      const r = await signingAction<{ settings: Partial<FlyerTemplateDraft>; reply: string; prompt?: string }>({ action: "design_settings", place: "flyer", current: cur, ask, picture, brand: org });
      return { settings: { ...cur, ...r.settings }, reply: r.reply, prompt: r.prompt };
    },
  });

  const loadTemplates = useCallback(async (pick?: string) => {
    try {
      const list = await listFlyerTemplates();
      setTemplates(list);
      // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
      const next = list.find((t) => t.id === pick) ?? list.find((t) => t.is_default) ?? list[0];
      if (next) { setSelected(next.id); setDraft(draftOf(next)); }
    } catch {
      // Templates not readable (not stored yet, or no access): the four built-in designs are offered, without saving.
      setTemplates(BUILT_IN); setOffline(true);
      const next = BUILT_IN.find((t) => t.id === pick) ?? BUILT_IN[0];
      setSelected(next.id); setDraft(draftOf(next));
    }
  }, []);
  useEffect(() => { void loadTemplates(); }, [loadTemplates]);
  const choose = (t: FlyerTemplate) => {
    if (dirty && !window.confirm(`Leave your changes to “${current?.name}” unsaved?`)) return;
    setSelected(t.id); setDraft(draftOf(t)); setNotice(""); setError("");
  };
  const patch = (next: Partial<FlyerTemplateDraft>) => setDraft((d) => (d ? { ...d, ...next } : d));

  // The flyer is rebuilt from the course and the template's design whenever either changes (after a short pause while typing).
  const designKey = JSON.stringify(draft);
  useEffect(() => {
    if (templates === null) return;
    let live = true;
    const timer = window.setTimeout(() => {
      setBusy(true); setError("");
      (async () => {
        const d = draft;
        const [{ data, logo, photo }, { buildCourseFlyerPdf }, fonts] = await Promise.all([
          loadFlyerData(courseId, d?.photo_url ?? null), import("@/lib/courseFlyerPdf"), import("../../../../../supabase/functions/_shared/pdf-fonts-arimo"),
        ]);
        if (!live) return;
        setSiteAccent(data.accent); setCourseShowsFees(data.showFees);
        const bytes = await buildCourseFlyerPdf({ ...data, accent: d?.accent ?? data.accent, showFees: d?.show_fees ?? data.showFees, intakes: d?.show_intakes === false ? [] : data.intakes },
          { regular: b64(fonts.ARIMO_REGULAR), bold: b64(fonts.ARIMO_BOLD), logo, photo },
          { layout: d?.layout ?? "classic", dark: d?.dark ?? null, tagline: d?.tagline ?? null, showUnits: d?.show_units !== false, photoCredit: d?.photo_url ? d.photo_credit : null });
        if (!live) return;
        const next = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = next; setUrl(next);
      })().catch(e => { if (live) setError(e instanceof Error ? e.message : "The flyer could not be made."); })
        .finally(() => { if (live) setBusy(false); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designKey stands for the draft
  }, [courseId, designKey, templates === null, version]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const download = () => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url; a.download = `${courseCode.replace(/[^A-Za-z0-9-]/g, "") || "course"}-flyer.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
  };
  const run = async (key: string, work: () => Promise<void>, done: string) => {
    if (saving) return;
    setSaving(key); setError(""); setNotice("");
    try { await work(); setNotice(done); } catch (e) { setError(e instanceof Error ? e.message : "That could not be saved."); } finally { setSaving(""); }
  };
  const saveChanges = () => current && draft && run("save", async () => { const t = await saveFlyerTemplate(current.id, draft); await loadTemplates(t.id); }, `“${draft.name}” was saved.`);
  const saveAsNew = () => draft && run("new", async () => { const t = await createFlyerTemplate({ ...draft, name: newName }); setNewName(""); await loadTemplates(t.id); }, `“${newName.trim()}” was saved as a new template.`);
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  const makeDefault = () => current && run("default", async () => { await setDefaultFlyerTemplate(current.id); await loadTemplates(current.id); }, `“${current.name}” is now the default flyer template.`);

  const searchPhotos = async (query: string, page = 1) => {
    setPhotos((p) => ({ ...p, open: true, query, busy: true, error: "", ...(page === 1 ? { list: [] } : {}) }));
    try {
      const out = await searchFreePhotos(query, page);
      setPhotos((p) => ({ ...p, busy: false, page, more: out.more, list: page === 1 ? out.photos : [...p.list, ...out.photos] }));
    } catch (e) { setPhotos((p) => ({ ...p, busy: false, error: e instanceof Error ? e.message : "No photos could be found." })); }
  };
  const words = photoWords(courseName ?? "");
  const photoQuery = () => words.query;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    await run("upload", async () => { patch({ photo_url: await uploadCmsImage(file), photo_credit: null }); }, "The photo was uploaded. Save the template to keep it.");
  };

  const accentHex = draft?.accent ?? siteAccent ?? "#ea6619";
  const darkHex = draft?.dark ?? NAVY_HEX;
  const field = "w-full rounded-md border border-background-300 bg-background-50 px-2.5 py-1.5 text-sm text-foreground-900";
  const small = "rounded-md border border-background-300 bg-background-50 px-2.5 py-1 text-xs font-medium text-foreground-800 hover:bg-background-100 disabled:opacity-50";

  return <Drawer title={`Course flyer · ${courseCode}`} onClose={onClose} testId="course-flyer" width="full"
    actions={<button type="button" onClick={download} disabled={!url || busy}
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
      <i className="ri-download-2-line" aria-hidden="true" />Download PDF</button>}>
    {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
    <div className="grid h-full gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <div className="space-y-4 overflow-y-auto pr-1">
        {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p> : null}
        {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
        {notice ? <p className="rounded-lg bg-secondary-50 p-3 text-sm text-secondary-900" role="status">{notice}</p> : null}
        <LogiDesignSign on={logiOn && !!draft} undo={logi.undo} lastPrompt={logi.lastPrompt} testId="flyer-logi-sign"
          text="Tell Logi how this flyer should look, or upload a picture of one you like. Save the template to keep it." />
        <section>
          <h3 className="mb-2 text-sm font-semibold text-foreground-950">Template</h3>
          {templates === null ? <p className="text-sm text-foreground-500">Loading templates…</p> : null}
          <div className="grid grid-cols-2 gap-2" data-testid="flyer-templates">
            {(templates ?? []).map((t) => {
              const on = t.id === selected;
              return <button key={t.id} type="button" onClick={() => choose(t)} aria-pressed={on} data-testid="flyer-template"
                // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
                className={`rounded-lg border p-2 text-left transition ${on ? "border-primary-500 ring-2 ring-primary-200" : "border-background-200 hover:border-background-400"}`}>
                <span className="relative block h-16 overflow-hidden rounded bg-white">{LAYOUT_SWATCH[t.layout](t.accent ?? siteAccent ?? "#ea6619", t.dark ?? NAVY_HEX)}</span>
                <span className="mt-1.5 block truncate text-xs font-semibold text-foreground-900">{t.name}</span>
                {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                {t.is_default ? <span className="text-[11px] font-medium text-primary-700">Default</span> : <span className="text-[11px] text-foreground-500">{FLYER_LAYOUTS.find((l) => l.id === t.layout)?.label}</span>}
              </button>;
            })}
          </div>
          {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
          {current && !current.is_default && !offline ? <button type="button" className={`${small} mt-2`} disabled={!!saving} onClick={() => void makeDefault()} data-testid="flyer-make-default">Make “{current.name}” the default</button> : null}
        </section>

        {draft ? <section className="rounded-lg border border-background-200">
          <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing} data-testid="flyer-change"
            className="flex w-full items-center justify-between px-3 py-2.5 text-sm font-semibold text-foreground-950">
            <span><i className="ri-palette-line mr-1.5" aria-hidden="true" />Change this design{dirty ? <span className="ml-2 text-xs font-medium text-primary-700">changed</span> : null}</span>
            <i className={editing ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" />
          </button>
          {editing ? <div className="space-y-3 border-t border-background-200 px-3 py-3">
            <div>
              <p className="mb-1 text-xs font-medium text-foreground-700">Layout</p>
              <div className="grid grid-cols-2 gap-1.5">
                {FLYER_LAYOUTS.map((l) => <button key={l.id} type="button" title={l.hint} onClick={() => patch({ layout: l.id })} aria-pressed={draft.layout === l.id}
                  className={`rounded-md border px-2 py-1.5 text-xs ${draft.layout === l.id ? "border-primary-500 bg-primary-50 font-semibold text-primary-900" : "border-background-300 text-foreground-800 hover:bg-background-100"}`}>{l.label}</button>)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {([["accent", "Accent colour", accentHex, "Website colour"], ["dark", "Dark colour", darkHex, "Navy"]] as const).map(([key, label, value, reset]) => (
                <label key={key} className="block text-xs font-medium text-foreground-700">{label}
                  <span className="mt-1 flex items-center gap-2">
                    <input type="color" value={value} onChange={(e) => patch({ [key]: e.target.value } as Partial<FlyerTemplateDraft>)} className="h-8 w-10 cursor-pointer rounded border border-background-300" />
                    {draft[key] ? <button type="button" className="text-[11px] text-foreground-500 underline" onClick={() => patch({ [key]: null } as Partial<FlyerTemplateDraft>)}>{reset}</button> : <span className="text-[11px] text-foreground-500">{reset}</span>}
                  </span>
                </label>
              ))}
            </div>
            <label className="block text-xs font-medium text-foreground-700">Tagline on the cover
              {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
              <input className={`${field} mt-1`} maxLength={120} value={draft.tagline ?? ""} onChange={(e) => patch({ tagline: e.target.value || null })} placeholder="e.g. Start your career with hands-on training" />
            </label>
            <div>
              <p className="mb-1 text-xs font-medium text-foreground-700">Photo</p>
              <p className="mb-1.5 text-xs text-foreground-500">{draft.photo_url ? (draft.photo_credit ? `Free photo: ${draft.photo_credit.split(" via ")[0]}` : "Uploaded photo") : "The course's own image"}</p>
              {draft.photo_url ? <img src={draft.photo_url} alt="" className="mb-1.5 h-20 w-full rounded object-cover" /> : null}
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={small} onClick={() => void searchPhotos(photos.query || photoQuery())} data-testid="flyer-free-photos"><i className="ri-image-line mr-1" aria-hidden="true" />Free photos</button>
                <label className={`${small} cursor-pointer`}><i className="ri-upload-2-line mr-1" aria-hidden="true" />{saving === "upload" ? "Uploading…" : "Upload"}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={!!saving} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
                {draft.photo_url ? <button type="button" className={small} onClick={() => patch({ photo_url: null, photo_credit: null })}>Use the course image</button> : null}
              </div>
              {photos.open ? <div className="mt-2 rounded-md border border-background-200 p-2" data-testid="flyer-photo-search">
                {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void searchPhotos(photos.query); }}>
                  <input className={field} value={photos.query} onChange={(e) => setPhotos((p) => ({ ...p, query: e.target.value }))} placeholder="Search free photos" aria-label="Search free photos" />
                  <button type="submit" className={small} disabled={photos.busy}>Search</button>
                </form>
                <div className="mt-1.5 flex flex-wrap gap-1">{words.quick.map((w) => <button key={w} type="button" className="rounded-full border border-background-300 px-2 py-0.5 text-[11px] text-foreground-700 hover:bg-background-100" onClick={() => void searchPhotos(w)}>{w}</button>)}</div>
                <p className="mt-1 text-[11px] text-foreground-500">Free to use (public domain or Creative Commons) from Wikimedia Commons; the photo credit is printed on the flyer. The photo is copied to your media library when you save.</p>
                {photos.error ? <p className="mt-1 text-xs text-primary-800">{photos.error}</p> : null}
                <div className="mt-2 grid max-h-72 grid-cols-3 gap-1.5 overflow-y-auto">
                  {photos.list.map((p) => <button key={p.id} type="button" title={p.title} onClick={() => patch({ photo_url: p.full, photo_credit: freePhotoCredit(p) })}
                    className={`overflow-hidden rounded border ${draft.photo_url === p.full ? "border-primary-500 ring-2 ring-primary-200" : "border-background-200"}`}>
                    <img src={p.thumb} alt="" loading="lazy" className="h-16 w-full bg-background-100 object-cover"
                      onError={(e) => { const img = e.currentTarget; if (!img.dataset.full) { img.dataset.full = "1"; img.src = p.full; return; } setPhotos((x) => ({ ...x, list: x.list.filter((q) => q.id !== p.id) })); }} /></button>)}
                </div>
                {photos.busy ? <p className="mt-1 text-xs text-foreground-500">Searching…</p> : !photos.list.length && !photos.error ? <p className="mt-1 text-xs text-foreground-500">No photos yet: try another word, such as “workshop” or “office”.</p> : null}
                {photos.more && !photos.busy ? <button type="button" className={`${small} mt-1.5`} onClick={() => void searchPhotos(photos.query, photos.page + 1)}>More photos</button> : null}
              </div> : null}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-foreground-800">
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={draft.show_fees ?? courseShowsFees} onChange={(e) => patch({ show_fees: e.target.checked })} />Fees</label>
              {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={draft.show_intakes} onChange={(e) => patch({ show_intakes: e.target.checked })} />Upcoming intakes</label>
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={draft.show_units} onChange={(e) => patch({ show_units: e.target.checked })} />Unit list</label>
            </div>
            <div className="space-y-2 border-t border-background-200 pt-3">
              {offline ? <p className="text-[11px] text-foreground-500">Saving templates is not available right now; your changes still show in the flyer and the download.</p> : null}
              {dirty && !offline ? <div className="flex flex-wrap gap-1.5">
                <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50" disabled={!!saving} onClick={() => void saveChanges()} data-testid="flyer-save">{saving === "save" ? "Saving…" : `Save changes to “${current?.name}”`}</button>
                <button type="button" className={small} disabled={!!saving} onClick={() => current && setDraft(draftOf(current))}>Undo changes</button>
              </div> : null}
              {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
              {offline ? null : <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void saveAsNew(); }}>
                {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                <input className={field} maxLength={80} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New template name" aria-label="New template name" />
                <button type="submit" className={`${small} whitespace-nowrap`} disabled={!!saving || !newName.trim()} data-testid="flyer-save-new">{saving === "new" ? "Saving…" : "Save as new"}</button>
              </form>}
              <p className="text-[11px] text-foreground-500">Templates are kept under Templates › Course flyers and can be used for every course.</p>
            </div>
          </div> : null}
        </section> : null}
        {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
        {busy ? <p className="text-sm text-foreground-500" role="status">Making the flyer…</p> : null}
      </div>
      {url ? <iframe title={`${courseCode} flyer preview`} src={url} className="min-h-[75vh] w-full rounded-lg border border-background-200 bg-background-100" /> : <div className="min-h-[75vh] rounded-lg border border-dashed border-background-300" />}
    </div>
  </Drawer>;
}
