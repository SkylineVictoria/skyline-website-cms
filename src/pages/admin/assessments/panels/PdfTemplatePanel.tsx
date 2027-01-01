import { brandText } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, ConfirmDialog } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { SkeletonLines } from "@/pages/admin/components/rto/overlay";
import { ErrorNote } from "@/pages/admin/components/rto/shared";
import FieldEditor, { type EditorField, type EditorOwner, type EditorSlot, type FieldKindSpec } from "@/components/signing/FieldEditor";
import { AUTO_KEYS, SUBMISSION_OPTIONS, templateProblems, type AutoKey, type FieldKind, type FieldRole, type PdfTemplate, type TemplateField } from "@/lib/assessment/pdfTemplate/model";
import { detectWorkbookAny, downloadWorkbook, loadTemplate, saveLayoutProfile, saveTemplate, unitInWorkbook, unitOnPage, uploadWorkbook, type AnyLayoutRun, type TemplateState } from "@/lib/assessment/pdfTemplate/api";
import { toFraction } from "@/lib/assessment/pdfTemplate/model";
import { checklistRole } from "@/lib/assessment/pdfTemplate/output";
import { checkUnit, type UnitCheck } from "@/lib/assessment/workbookFiling";
import { takePendingWorkbook } from "@/lib/assessment/pdfTemplate/pending";
import { asmAdmin } from "@/pages/admin/lib/assessments";
import { supabase } from "@/pages/admin/lib/supabase";
import OfficeUseSection from "./OfficeUseSection";
import SearchableSelect from "@/components/ui/SearchableSelect";

/** ASM-PDF-TEMPLATE: who fills a field, in the editor's colours (blue student, amber trainer, green record). */
const OWNERS: EditorOwner[] = [{ id: "student", label: "Student" }, { id: "trainer", label: "Trainer / assessor" }, { id: "auto", label: "Filled from the record" }];
const KINDS: Record<FieldKind, FieldKindSpec> = {
  text: { label: "Text answer", icon: "ri-text", w: 0.8, h: 0.08 },
  table_cell: { label: "Table cell", icon: "ri-table-line", w: 0.2, h: 0.03 },
  yes_no: { label: "Yes / No choice", icon: "ri-checkbox-circle-line", w: 0.02, h: 0.015 },
  checkbox: { label: "Tick box", icon: "ri-checkbox-line", w: 0.02, h: 0.015 },
  signature: { label: "Signature", icon: "ri-quill-pen-line", w: 0.25, h: 0.04 },
  date: { label: "Date", icon: "ri-calendar-line", w: 0.18, h: 0.025 },
  rating: { label: "Rating choice", icon: "ri-star-line", w: 0.02, h: 0.015 },
  auto: { label: "From the record", icon: "ri-database-2-line", w: 0.3, h: 0.025 },
};

type Field = EditorField<FieldKind>;
const toEditor = (f: TemplateField): Field => ({ key: f.id, type: f.kind, owner: f.role, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: !!f.required, label: f.label,
  meta: { questionKey: f.questionKey, dataKey: f.dataKey ?? null, option: f.option ?? null, group: f.group ?? null, attempt: f.attempt ?? null, table: f.table ?? null, step: f.step ?? null, slot: f.slot ?? null, checklist: f.checklist ?? null, outcomeRole: f.outcomeRole ?? null, origin: f.origin ?? null, review: f.review ?? null } });
const fromEditor = (f: Field): TemplateField => {
  const m = (f.meta ?? {}) as Partial<TemplateField>;
  const out: TemplateField = { id: f.key, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, role: f.owner as FieldRole, kind: f.type, questionKey: m.questionKey ?? null, label: f.label };
  if (f.required) out.required = true;
  if (m.dataKey) out.dataKey = m.dataKey;
  if (m.option) out.option = m.option;
  if (m.group) out.group = m.group;
  if (m.attempt) out.attempt = m.attempt;
  if (m.table) out.table = m.table;
  if (m.step) out.step = m.step;
  if (m.slot) out.slot = m.slot;
  if (m.checklist) out.checklist = m.checklist;
  if (m.outcomeRole) out.outcomeRole = m.outcomeRole;
  if (m.origin) out.origin = m.origin;
  if (m.review) out.review = m.review;
  return out;
};
/** A field moved to "Filled from the record" becomes an auto field, and back (the database requires both together). */
const normalise = (fields: Field[]): Field[] => fields.map((f) => {
  if (f.owner === "auto" && f.type !== "auto") return { ...f, type: "auto" };
  if (f.type === "auto" && f.owner !== "auto") return { ...f, owner: "auto" };
  return f;
});
const ranges = (pages: number[]) => pages.reduce<string[]>((out, p, i) => { if (i && p === pages[i - 1] + 1) out[out.length - 1] = `${out[out.length - 1].split("–")[0]}–${p}`; else out.push(String(p)); return out; }, []).join(", ");

/**
 * The assessment as its workbook PDF (owner 2026-11-26): upload the PDF, its answer boxes, marks, signatures and record values are
 * found on the pages, then checked and corrected here like an e-sign template (drag, resize, add, remove). Saved on the draft.
 */
type UnitRow = { id: string; code: string; name: string };
export default function PdfTemplatePanel({ assessmentId, editable, onChanged, unit = null, units = [] }: { assessmentId: string; editable: boolean; onChanged: () => void; unit?: UnitRow | null; units?: UnitRow[] }) {
  const toast = useToast();
  const [state, setState] = useState<TemplateState | null>(null);
  const [template, setTemplate] = useState<PdfTemplate | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState<File | null>(null);
  // ASM-ANY-LAYOUT: the last detection (empty areas, the layout profile, what the AI did and cost)
  const [run, setRun] = useState<AnyLayoutRun | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // OFFICE-USE-IN-BOX: a new workbook finds its office-use box again
  const [officeScan, setOfficeScan] = useState(0);
  // WORKBOOK-UNIT-EXACT (owner 2026-12-24): the unit printed in the uploaded workbook must be the assessment's; otherwise Switch or another
  // file. No code read: a person shows the page, and it must still match. The database checks the same when it is saved.
  const [unitCheck, setUnitCheck] = useState<UnitCheck | null>(null);
  const [unitPage, setUnitPage] = useState("");
  // the unit the uploaded workbook names, waiting to be compared: the assessment's unit arrives with the course (course_get), which
  // can still be loading when the PDF is uploaded; saving waits until the comparison is made
  const [workbookUnit, setWorkbookUnit] = useState<{ code: string | null; name: string | null } | null>(null);
  useEffect(() => {
    if (!workbookUnit || !unit) return;
    const check = checkUnit(workbookUnit, { code: unit.code, name: unit.name });
    setUnitCheck(check.status === "match" ? null : check); setWorkbookUnit(null);
    if (workbookUnit.code) { const code = workbookUnit.code.toUpperCase(); setTemplate((t) => (t ? { ...t, pdf: { ...t.pdf, unitCode: code } } : t)); }
  }, [workbookUnit, unit]);

  // the storage path of the workbook whose bytes are on screen: after Save draft the saved workbook is that one, so it is not
  // downloaded again (hosted workbooks are several MB)
  const shownPath = useRef<string | null>(null);
  // KEEP-TYPED: a change elsewhere never throws away fields placed, moved or accepted here and not saved yet; nor does this panel's own save
  // when somebody went on placing fields while it ran (the save keeps its own check for a draft another person changed).
  const unsaved = useRef(false), onScreen = useRef(fields);
  useEffect(() => { unsaved.current = dirty; onScreen.current = fields; });
  const load = useCallback(async (live = false, sent?: Field[]) => {
    if (live && unsaved.current) return;
    setError(null);
    try {
      const s = await loadTemplate(assessmentId);
      if (live && unsaved.current) return;
      if (sent && sent !== onScreen.current) { setState(s); return; }
      setState(s); setTemplate(s.template); setFields((s.template?.fields ?? []).map(toEditor)); setDirty(false);
      const path = s.template?.pdf.path ?? null;
      if (path && path === shownPath.current) return;
      setPdf(path ? await downloadWorkbook(path) : null); shownPath.current = path;
    } catch (e) { setError((e as Error).message); }
  }, [assessmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays

  const current = useMemo<PdfTemplate | null>(() => template ? { ...template, fields: fields.map(fromEditor) } : null, [template, fields]);
  const problems = useMemo(() => current ? templateProblems(current) : [], [current]);
  const counts = useMemo(() => ({ student: fields.filter((f) => f.owner === "student").length, trainer: fields.filter((f) => f.owner === "trainer").length, auto: fields.filter((f) => f.owner === "auto").length }), [fields]);
  const trainerPages = useMemo(() => template?.pages.filter((p) => p.audience === "trainer").map((p) => p.page) ?? [], [template]);
  const aiPending = fields.filter((f) => (f.meta as Partial<TemplateField> | undefined)?.review === "pending").length;
  // ASM-ANY-LAYOUT: empty areas no field covers: one click adds a field sized exactly to the area
  const slots = useMemo<EditorSlot[]>(() => {
    if (!run?.result) return [];
    const out: EditorSlot[] = [];
    for (const c of run.result.candidates) {
      const size = run.result.sizes?.[c.page]; if (!size) continue;
      const r = toFraction(c.page, size.W, size.H, c.box);
      const covered = fields.some((f) => f.page === c.page && Math.max(0, Math.min(f.x + f.w, r.x + r.w) - Math.max(f.x, r.x)) * Math.max(0, Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y)) > 0.5 * r.w * r.h);
      if (!covered) out.push({ id: c.id, page: c.page, x: r.x, y: r.y, w: r.w, h: r.h, label: [c.left, c.column, c.tickLabel].filter(Boolean).join(" · ").slice(0, 80) || c.above.slice(0, 80) });
    }
    return out;
  }, [run, fields]);
  const addAtSlot = (s: EditorSlot) => {
    if (!editable || !template) return;
    const c = run?.result?.candidates.find((x) => x.id === s.id);
    const trainer = template.pages[s.page - 1]?.audience === "trainer";
    let key = "h" + s.page + "-" + (c?.n ?? fields.length); while (fields.some((f) => f.key === key)) key += "x";
    const type: FieldKind = c?.shape === "tick" ? "checkbox" : c?.shape === "cell" ? "table_cell" : /date/i.test(s.label ?? "") ? "date" : /sign/i.test(s.label ?? "") ? "signature" : "text";
    setFields(normalise([...fields, { key, type, owner: trainer ? "trainer" : "student", page: s.page, x: s.x, y: s.y, w: s.w, h: s.h, required: false, label: s.label || KINDS[type].label,
      meta: { questionKey: null, origin: "admin", table: type === "table_cell" && c?.table ? { row: c.table.row, col: c.table.col, rowLabel: c.left || undefined, column: c.column || undefined, group: "g" + c.page + "-" + c.table.id } : null } }]));
    setDirty(true);
  };
  const review = (key: string, accept: boolean) => {
    setFields(accept ? fields.map((f) => f.key === key ? { ...f, meta: { ...(f.meta ?? {}), review: "accepted" } } : f) : fields.filter((f) => f.key !== key));
    setDirty(true);
  };

  // ASM-FILE-WORKBOOK: a unit document's PDF handed over with autoSave is saved on the draft once read, when nothing waits for a person
  const autoSave = useRef(false);
  const readFile = async (file: File) => {
    setError(null);
    try {
      setBusy("Uploading the PDF…");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const where = await uploadWorkbook(assessmentId, bytes);
      const found0 = await detectWorkbookAny(bytes, { ...where, fileName: file.name }, assessmentId, (m) => setBusy(m));
      const found = found0.template; setRun(found0);
      // the unit the workbook names, read from its own copy before the page viewer takes the bytes
      const named = await unitInWorkbook(bytes.slice()).catch(() => ({ code: null, name: null }));
      setPdf(bytes); shownPath.current = where.path; setTemplate(found); setFields(found.fields.map(toEditor)); setDirty(true);
      setUnitCheck(null); setUnitPage(""); setWorkbookUnit(named); setOfficeScan((n) => n + 1);
      toast.push(`${found.questions.length} questions and ${found.fields.length} fields found${found0.ai.added ? ` (${found0.ai.added} set by AI: accept or reject them)` : ""}. Check them, then save.`, "success");
      if (found0.ai.stopped) setError(found0.ai.stopped);
    } catch (e) { autoSave.current = false; setError((e as Error).message); } finally { setBusy(null); }
  };
  const detectAgain = async () => {
    if (!pdf || !template) return;
    setBusy("Reading the pages again…");
    try {
      const again = await detectWorkbookAny(pdf, template.pdf, assessmentId, (m) => setBusy(m));
      const found = again.template; setRun(again); if (again.ai.stopped) setError(again.ai.stopped);
      setTemplate(found); setFields(found.fields.map(toEditor)); setDirty(true);
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const switchTo = unitCheck?.status === "mismatch" ? units.find((u) => u.code.trim().toUpperCase() === (unitCheck.found.code ?? "").trim().toUpperCase()) ?? null : null;
  const switchUnit = async () => {
    if (!unitCheck || !switchTo) return;
    try {
      await asmAdmin("assessment_update", { id: assessmentId, unitId: switchTo.id });
      const { error: e } = await supabase.rpc("asm_import_unit_check", { p_assessment: assessmentId, p_decision: { kind: "switched", foundCode: unitCheck.found.code, foundTitle: unitCheck.found.name, selectedCode: unitCheck.selected.code, selectedTitle: unitCheck.selected.name } });
      if (e) throw new Error(e.message);
      setUnitCheck(null); setError(null);
      toast.push(`The assessment is now filed under ${switchTo.code}.`, "success");
      onChanged();
    } catch (e) { setError((e as Error).message); }
  };
  /** No code was read by itself: the page a person points at is read, and the code there must still be this unit's. */
  const readUnitPage = async () => {
    const n = Number(unitPage);
    if (!pdf || !template || !unit) return;
    if (!Number.isInteger(n) || n < 1 || n > template.pdf.pages) { setError(`Give a page number from 1 to ${template.pdf.pages}.`); return; }
    setBusy(`Reading page ${n}…`);
    try {
      const on = await unitOnPage(pdf.slice(), n);
      if (!on.code) { setError(on.hasText ? `No unit code is printed on page ${n}. Try another page.` : `Page ${n} is a picture without readable text. Upload a PDF with text in it.`); return; }
      setError(null); setTemplate({ ...template, pdf: { ...template.pdf, unitPage: n } }); setWorkbookUnit({ code: on.code, name: null });
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const save = async () => {
    if (!current || problems.length || unitCheck || workbookUnit) return;
    setBusy("Saving…");
    const sent = fields;
    try {
      const out = await saveTemplate(assessmentId, current, state?.status === "draft" ? state.updatedAt : null);
      if (!out.ok) { setError((out.errors ?? ["The template could not be saved."]).slice(0, 5).join(" ")); return; }
      toast.push(`PDF template saved on draft v${out.versionNo}.`, "success");
      // ASM-ANY-LAYOUT: what was decided here is kept for later workbooks of the same layout
      if (run?.path === "generic") await saveLayoutProfile(run, current, assessmentId).then((n) => { if (n) toast.push(`${n} decisions kept for this workbook layout.`, "success"); }, () => undefined);
      // the page header (Preview as learner, Publish, question count) follows at once, never behind this panel's reload
      onChanged(); await load(false, sent);
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  // UPLOAD-FIRST: the workbook chosen in the Add assessment dialog is read here once the empty draft has loaded
  useEffect(() => {
    if (!state || state.template || template || busy) return;
    const item = takePendingWorkbook(assessmentId);
    if (item) { autoSave.current = item.autoSave; void readFile(item.file); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- readFile is recreated each render; the file is taken once
  }, [state, template, busy, assessmentId]);

  // ASM-FILE-WORKBOOK: once the reading is on screen and the unit check is done, save it on the draft (never publish); a unit mismatch or
  // a template problem leaves it for the person (the Save draft button and the messages above it)
  useEffect(() => {
    if (!autoSave.current || busy || !dirty || !current || workbookUnit) return;
    autoSave.current = false;
    if (unitCheck || problems.length) { toast.push("The workbook was read from the unit file. Check the messages, then Save draft.", "info"); return; }
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save is recreated each render; this runs once per handed-over file
  }, [busy, dirty, current, workbookUnit, unitCheck, problems]);

  if (!state && !error) return <SkeletonLines lines={6} />;
  const pick = (file: File | undefined) => { if (!file) return; if (template) setConfirmReplace(file); else void readFile(file); };

  return <div className="space-y-4" data-testid="pdf-template-panel">
    <input ref={fileInput} type="file" accept="application/pdf,.pdf" className="hidden" data-testid="pdf-template-file" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-background-200 bg-white px-4 py-3">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold text-foreground-900">{template ? (template.pdf.fileName || "Workbook PDF") : "No workbook PDF yet"}</p>
        {template
          ? <p className="flex flex-wrap items-center gap-2 text-xs text-foreground-600" data-testid="pdf-template-summary">
              {template.pdf.pages} pages · {template.questions.length} questions · {template.tasks.length} tasks
              {([["Student", counts.student, "#2563eb"], ["Trainer", counts.trainer, "#d97706"], ["From the record", counts.auto, "#059669"]] as const).map(([label, n, colour]) =>
                <span key={label} className="inline-flex items-center gap-1 rounded-full bg-background-100 px-2.5 py-0.5 font-medium text-foreground-800"><span className="h-2 w-2 rounded-full" style={{ background: colour }} aria-hidden="true" />{label} {n}</span>)}
              {state?.status ? <Badge tone="muted">{state.status === "draft" ? `Draft v${state.versionNo}` : `Published v${state.versionNo}`}</Badge> : null}
              {dirty ? <Badge tone="accent">Not saved</Badge> : null}
            </p>
          : <p className="text-xs text-foreground-600">Upload the workbook as it is. Its answer boxes, the trainer's marks, signatures and the student's details are found on its pages; you check them here.</p>}
        {trainerPages.length ? <p className="text-xs text-foreground-500">Trainer only (never shown to the student): pages {ranges(trainerPages)}.</p> : null}
        {run?.path === "generic" ? <p className="text-xs text-foreground-600" data-testid="pdf-template-ai">
          Found by rules{run.profile?.applied ? ", " + run.profile.applied + " by this layout's saved profile" : ""}{run.ai.pages ? "; AI (" + run.ai.model + ") asked about " + run.ai.asked + " areas on " + run.ai.pages + " pages, US$" + run.ai.costUsd.toFixed(4) + " (this workbook US$" + run.ai.spentUsd.toFixed(4) + " of US$2.00)" : "; no AI needed"}.
          {slots.length ? " " + slots.length + " empty areas are outlined: click one to add a field there." : ""}</p> : null}
        {aiPending ? <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-purple-800" data-testid="pdf-template-ai-pending">{aiPending} field{aiPending === 1 ? "" : "s"} set by AI wait for Accept or Reject (Publish waits for them).
          {editable ? <button type="button" className="underline" onClick={() => { setFields(fields.map((f) => (f.meta as Partial<TemplateField> | undefined)?.review === "pending" ? { ...f, meta: { ...(f.meta ?? {}), review: "accepted" } } : f)); setDirty(true); }} data-testid="ai-accept-all">Accept all</button> : null}</p> : null}
      </div>
      {editable ? <div className="flex flex-wrap gap-2">
        <Button variant={template ? "outline" : "primary"} size="sm" icon="ri-upload-2-line" disabled={!!busy} onClick={() => fileInput.current?.click()} data-testid="pdf-template-upload">{template ? "Replace PDF" : "Upload workbook PDF"}</Button>
        {template ? <Button variant="outline" size="sm" icon="ri-refresh-line" disabled={!!busy || !pdf} onClick={() => void detectAgain()}>Find fields again</Button> : null}
        {template ? <Button size="sm" icon="ri-save-3-line" disabled={!!busy || !dirty || problems.length > 0 || !!unitCheck || !!workbookUnit} onClick={() => void save()} data-testid="pdf-template-save">Save draft</Button> : null}
      </div> : null}
    </div>
    {busy ? <p role="status" className="rounded-lg bg-background-100 px-3 py-2 text-sm text-foreground-700">{busy}</p> : null}
    {unitCheck ? <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" role="alert" data-testid="unit-mismatch">
      <p className="font-medium">{unitCheck.message}</p>
      {unitCheck.status === "mismatch"
        ? switchTo ? <Button size="sm" onClick={() => void switchUnit()} data-testid="unit-switch">Switch to {switchTo.code}</Button>
          : <p>{unitCheck.found.code} {brandText("is not a unit of this course in Skyline.")}</p>
        : <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">Page <input type="number" min={1} max={template?.pdf.pages} className="w-24 rounded-md border border-amber-300 bg-white px-2 py-1.5" value={unitPage} onChange={(e) => setUnitPage(e.target.value)} data-testid="unit-page" /></label>
          <Button size="sm" disabled={!!busy || !unitPage} onClick={() => void readUnitPage()} data-testid="unit-page-read">Read this page</Button>
        </div>}
    </div> : null}
    {error ? <ErrorNote text={error} /> : null}
    {problems.length ? <div className="rounded-lg border border-accent-300 bg-accent-50 px-3 py-2 text-sm text-foreground-800" data-testid="pdf-template-problems">
      <p className="font-medium">Fix before saving ({problems.length}):</p>
      <ul className="ml-4 list-disc text-xs">{problems.slice(0, 8).map((p) => <li key={p}>{p}</li>)}</ul>
    </div> : null}
    {template && pdf ? <OfficeUseSection versionId={state?.versionId ?? null} pdf={pdf} editable={editable} scanToken={officeScan} /> : null}
    {template && pdf ? <div className="flex h-[78vh] min-h-[520px] flex-col">
      <FieldEditor<FieldKind> source={pdf} owners={OWNERS} kinds={KINDS} presets={false} lazy ownerLabel="New fields are filled by"
        fields={fields} onChange={(next) => { if (!editable) return; setFields(normalise(next)); setDirty(true); }}
        details={(f, update) => <FieldDetails field={f} update={update} questions={template.questions.map((q) => q.key)} onReview={editable ? (accept) => review(f.key, accept) : undefined} />}
        slots={editable ? slots : []} onSlot={addAtSlot}
        badge={(f) => { const m = f.meta as Partial<TemplateField> | undefined; return m?.origin === "ai" ? (m.review === "pending" ? "AI" : "AI ✓") : null; }}
        panel={<QuestionList template={template} fields={fields} />} />
    </div> : null}
    <ConfirmDialog open={!!confirmReplace} title="Replace the workbook PDF?" confirmLabel="Replace and find fields"
      message="The fields are found again on the new PDF; corrections made here to the current fields are not kept. Nothing is saved until you press Save draft."
      onCancel={() => setConfirmReplace(null)} onConfirm={() => { const f = confirmReplace; setConfirmReplace(null); if (f) void readFile(f); }} />
  </div>;
}

const input = "mt-1 w-full rounded border border-background-300 px-2 py-1.5 text-sm";

function FieldDetails({ field, update, questions, onReview }: { field: Field; update: (patch: Partial<Field>) => void; questions: string[]; onReview?: (accept: boolean) => void }) {
  const meta = (field.meta ?? {}) as Partial<TemplateField>;
  const setMeta = (patch: Partial<TemplateField>) => update({ meta: { ...meta, ...patch } });
  return <>
    {meta.origin === "ai" ? <div className="rounded border border-purple-300 bg-purple-50 px-2 py-1.5 text-xs text-purple-900" data-testid="tpl-field-ai">
      <p className="font-medium">{meta.review === "pending" ? "Set by AI: check it." : "Set by AI, accepted."}</p>
      {meta.review === "pending" && onReview ? <div className="mt-1 flex gap-3">
        <button type="button" className="font-semibold underline" onClick={() => onReview(true)} data-testid="ai-accept">Accept</button>
        <button type="button" className="font-semibold text-red-700 underline" onClick={() => onReview(false)} data-testid="ai-reject">Reject (remove)</button></div> : null}
    </div> : null}
    <label className="block text-xs">Filled by
      <SearchableSelect value={field.owner} onChange={(e) => update({ owner: e.target.value, ...(e.target.value === "auto" ? { type: "auto" as FieldKind } : field.type === "auto" ? { type: "text" as FieldKind } : {}) })} className={input} data-testid="tpl-field-role">
        {OWNERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</SearchableSelect></label>
    {field.owner !== "auto" ? <label className="block text-xs">Kind
      <SearchableSelect value={field.type} onChange={(e) => update({ type: e.target.value as FieldKind })} className={input}>
        {(Object.keys(KINDS) as FieldKind[]).filter((k) => k !== "auto").map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}</SearchableSelect></label>
      : <label className="block text-xs">Record value
        <SearchableSelect value={meta.dataKey ?? ""} onChange={(e) => setMeta({ dataKey: (e.target.value || null) as AutoKey | null })} className={input} data-testid="tpl-field-datakey">
          <option value="">Choose…</option>
          {(Object.entries(AUTO_KEYS) as [AutoKey, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SearchableSelect></label>}
    <label className="block text-xs">Label<input value={field.label} maxLength={120} onChange={(e) => update({ label: e.target.value })} className={input} /></label>
    <label className="block text-xs">Question
      <SearchableSelect value={meta.questionKey ?? ""} onChange={(e) => setMeta({ questionKey: e.target.value || null })} className={input}>
        <option value="">None (a sheet or the cover)</option>
        {questions.map((q) => <option key={q} value={q}>{q}</option>)}</SearchableSelect></label>
    {field.type === "yes_no" || field.type === "rating" ? <div className="grid grid-cols-2 gap-2">
      <label className="block text-xs">Group<input value={meta.group ?? ""} maxLength={80} onChange={(e) => setMeta({ group: e.target.value || null })} className={input} /></label>
      <label className="block text-xs">Option<input value={meta.option ?? ""} maxLength={20} onChange={(e) => setMeta({ option: e.target.value || null })} className={input} placeholder={field.type === "yes_no" ? "yes / no" : "1–5"} /></label>
    </div> : null}
    {/* // rule-policy: technical asm-checklist-role ASM-MARKING-CONSISTENCY (owner 2026-11-30 decision A): an admin sets each Evidence Outcome row's role; empty = by its wording. */}
    {field.owner === "trainer" && field.type === "yes_no" && (meta.checklist === "evidence" || (meta.checklist === "performance" && !meta.questionKey)) ? <label className="block text-xs">Counts for the result
      <SearchableSelect value={meta.outcomeRole ?? ""} onChange={(e) => setMeta({ outcomeRole: (e.target.value || null) as TemplateField["outcomeRole"] })} className={input} data-testid="tpl-field-outcome-role">
        {/* // rule-policy: technical asm-marking-consistency ASM-MARKING-CONSISTENCY (owner 2026-11-30, decisions A-B): checklist row roles and the overall result follow the marks; no configurable value. */}
        <option value="">By its wording ({checklistRole({ label: field.label } as TemplateField) === "required" ? "required" : "record only"})</option>
        <option value="required">Required for Competent (No makes the result Not Yet Competent)</option>
        <option value="record">Record only</option></SearchableSelect></label> : null}
    {field.owner === "trainer" ? <label className="block text-xs">Attempt
      <SearchableSelect value={String(meta.attempt ?? "")} onChange={(e) => setMeta({ attempt: e.target.value ? Number(e.target.value) : null })} className={input}>
        <option value="">Any</option><option value="1">First</option><option value="2">Second</option><option value="3">Third</option></SearchableSelect></label> : null}
    {meta.dataKey === "submission_method" ? <label className="block text-xs">This box is
      <SearchableSelect value={meta.option ?? ""} onChange={(e) => setMeta({ option: e.target.value || null })} className={input}>
        <option value="">Choose…</option>
        {SUBMISSION_OPTIONS.map((o) => <option key={o} value={o}>{({ hand: "By hand", email: "By email", lms: "Online via LMS (ticked)", other: "Any other method" } as Record<string, string>)[o]}</option>)}</SearchableSelect></label> : null}
    {(field.owner === "student" && field.type === "signature") || meta.dataKey === "acknowledged_date" ? <label className="block text-xs">Signed when
      <SearchableSelect value={meta.step ?? "submit"} onChange={(e) => setMeta({ step: e.target.value === "acknowledge" ? "acknowledge" : null })} className={input} data-testid="tpl-field-step">
        <option value="submit">Submitting the work</option><option value="acknowledge">Acknowledging the released result</option></SearchableSelect></label> : null}
    {field.owner === "student" ? <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={field.required} onChange={(e) => update({ required: e.target.checked })} /> Required</label> : null}
  </>;
}

function QuestionList({ template, fields }: { template: PdfTemplate; fields: Field[] }) {
  return <details className="rounded-md border border-background-300 p-2 text-xs" open>
    <summary className="cursor-pointer font-semibold text-foreground-800">Questions ({template.questions.length})</summary>
    <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto" data-testid="pdf-template-questions">
      {template.questions.map((q) => {
        const own = fields.filter((f) => (f.meta as Partial<TemplateField> | undefined)?.questionKey === q.key);
        const pages = [...new Set([q.header.page, ...q.areas.map((a) => a.page)])];
        const answers = own.filter((f) => f.owner === "student").length; const marks = own.filter((f) => f.owner === "trainer").length;
        return <li key={q.key} className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate"><span className="font-semibold">{q.key}</span> {q.label}</span>
          <span className={`shrink-0 ${answers ? "text-foreground-500" : "font-medium text-red-700"}`} title={marks ? undefined : "No Satisfactory boxes on the workbook: the trainer marks it in the marking view"}>p{ranges(pages)} · {answers}/{marks}</span>
        </li>;
      })}
    </ul>
    <p className="mt-1 text-2xs text-foreground-500">p = pages · answer fields / trainer marks</p>
  </details>;
}
