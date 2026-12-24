import LoadingState from "@/components/ui/LoadingState";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { asmAdmin, type AssessmentDetail, type AssessmentRow } from "@/pages/admin/lib/assessments";
import AssessmentPanel from "@/pages/admin/assessments/AssessmentPanel";
import NewAssessmentDialog from "@/pages/admin/assessments/NewAssessmentDialog";
import { setPendingWorkbook } from "@/lib/assessment/pdfTemplate/pending";
import { bulkAdmin, categories, categoryLabel, categoryTitle, downloadResource, fitsPolicy, inProgress, listResources, relativePath, resourceFile,
  sendImportFiles, splitCategoryTitle, studentFolder, visibilityOf, type BulkPolicy, type Category, type ImportFile, type Resource } from "@/pages/admin/lib/bulkResources";

import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AiReadingProgress from "./AiReadingProgress";
import UnitFileUploader from "./UnitFileUploader";
import { UNIT_FILE_ACCEPT } from "./unitFileUpload";

/** A document saved straight to the unit (Add from documents, no AI reader): a unit_contents file whose title carries its category. */
type UnitDoc = { id: string; title: string; file_name: string | null; size_bytes: number | null; storage_path: string | null; visible_to_students: boolean; sort: number };

// One calm card style (owner 2026-11-25: colours did not match); only the icon carries a hint of colour.
const categoryStyles: Record<Category, { icon: string; tone: string }> = {
  learning: { icon: "ri-book-open-line text-foreground-500", tone: "" },
  assessment: { icon: "ri-clipboard-line text-foreground-500", tone: "" },
  self_assessment: { icon: "ri-list-check-3 text-foreground-500", tone: "" },
  assessor: { icon: "ri-shield-check-line text-foreground-500", tone: "" },
};

function formatBytes(bytes: number) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

const button = "rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold disabled:opacity-50";

/** What happened to one uploaded file, in a line. */
function uploadOutcome(file: ImportFile, policy: BulkPolicy | null): { text: string; tone: string } {
  // rule-policy: technical lms-upload-outcome Describes the AI reading of a file for the upload list.
  const read = file.result ? `${categoryLabel(file.result.category, policy)}, ${Math.round(file.result.confidence)}%` : "";
  // rule-policy: technical lms-upload-outcome Maps an import file state to its line in the upload list.
  if (file.state === "imported") return { text: `Filed in ${file.result ? categoryLabel(file.result.category, policy) : "its folder"}`, tone: "text-green-800 dark:text-green-300" };
  if (file.state === "rejected") return { text: file.failure ?? "Not a unit resource", tone: "text-red-800 dark:text-red-300" };
  if (file.state === "excluded") return { text: file.failure ?? "Excluded", tone: "text-foreground-600" };
  if (file.state === "failed") return { text: file.failure ?? "Could not be read", tone: "text-red-800 dark:text-red-300" };
  if (file.state === "review") return { text: `Ready for your review${file.result?.unitCode ? `: it names unit ${file.result.unitCode}` : ""} (AI: ${read || "not sure"})`, tone: "text-amber-800 dark:text-amber-300" };
  if (file.state === "extracted") return { text: "Unpacked", tone: "text-foreground-600" };
  return { text: file.state === "uploading" ? "Uploading…" : "AI is reading it…", tone: "text-foreground-600" };
}

/** A unit's resources in four folders. "Add files or ZIP" uploads here, on this unit (owner 2026-12-04): the AI
 *  reads each file and files it in its folder; files that are not unit material are rejected; unsure ones wait for review
 *  in AI Bulk Upload (onReview). */
// rule-policy: technical lms-unit-resources-props Editing stays off unless the page grants it.
// TRAINER-UNIT-RESOURCES (owner 2026-12-07): trainerUpload = a trainer on a unit they teach: "Add files or ZIP" into the
// folders and edit those files; AI Bulk Upload and assessment set-up stay with an Admin / RTO Manager (canManage).
export default function UnitResourcesPanel({ courseId, unitId, canManage, canEdit = false, trainerUpload = false, onReview, onAddContent }: {
  courseId: string; unitId: string; canManage: boolean; canEdit?: boolean; trainerUpload?: boolean; onReview: (job: string) => void; onAddContent?: () => void;
}) {
  const [docs, setDocs] = useState<UnitDoc[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; title: string; category: Category; visible: boolean } | null>(null);
  const loadDocs = useCallback(async () => {
    const { data, error } = await supabase.from("unit_contents").select("id,title,file_name,size_bytes,storage_path,visible_to_students,sort")
      .eq("unit_id", unitId).eq("kind", "file").order("sort").order("created_at");
    if (error) throw new Error(error.message);
    setDocs((data ?? []) as UnitDoc[]);
  }, [unitId]);
  useEffect(() => { void loadDocs().catch(e => setError(e instanceof Error ? e.message : "The documents could not be loaded.")); }, [loadDocs]);
  const openDoc = async (doc: UnitDoc) => {
    if (!doc.storage_path) return;
    const { data, error } = await supabase.storage.from("unit-content").createSignedUrl(doc.storage_path, 300);
    if (error || !data?.signedUrl) { setError("The file could not be opened."); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const saveDoc = async () => {
    if (!editing || !editing.title.trim()) return;
    setBusy(true); setError("");
    try {
      const { error } = await supabase.from("unit_contents").update({ title: categoryTitle(editing.category, editing.title, policy), visible_to_students: editing.visible }).eq("id", editing.id);
      if (error) throw new Error(error.message);
      setEditing(null); await loadDocs();
    } catch (e) { setError(e instanceof Error ? e.message : "The document could not be saved."); }
    finally { setBusy(false); }
  };
  /** Swaps a document with its neighbour in the folder shown (UNIT-UPLOADS: the upload order follows the file names; change it here). */
  const moveDoc = async (index: number, delta: number) => {
    const a = shownDocs[index], b = shownDocs[index + delta];
    if (!a || !b) return;
    setBusy(true); setError("");
    try {
      const r1 = await supabase.from("unit_contents").update({ sort: b.sort === a.sort ? a.sort + delta : b.sort }).eq("id", a.id);
      const r2 = await supabase.from("unit_contents").update({ sort: a.sort }).eq("id", b.id);
      if (r1.error || r2.error) throw new Error((r1.error ?? r2.error)!.message);
      await loadDocs();
    } catch (e) { setError(e instanceof Error ? e.message : "The order could not be saved."); }
    finally { setBusy(false); }
  };
  // UPLOAD-REVIEW (owner, 2026-12-04): one click "Show to students" / "Hide from students" and "Move to" another folder in the list.
  // Only Learning Materials and Self-Assessment are ever shown to students.
  const updateDoc = async (doc: UnitDoc, patch: { category?: Category; visible?: boolean }) => {
    const parts = splitCategoryTitle(doc.title, policy);
    const category = patch.category ?? parts.category;
    setBusy(true); setError("");
    try {
      // rule-policy: technical upload-review A plain unit document moves folder through its title prefix; only Learning Materials / Self-Assessment stay visible.
      const { error } = await supabase.from("unit_contents").update({ title: categoryTitle(category, parts.title, policy),
        visible_to_students: studentFolder(category) && (patch.visible ?? doc.visible_to_students) }).eq("id", doc.id);
      if (error) throw new Error(error.message);
      await loadDocs();
    } catch (e) { setError(e instanceof Error ? e.message : "The document could not be saved."); }
    finally { setBusy(false); }
  };
  const deleteDoc = async (doc: UnitDoc) => {
    if (!window.confirm(`Delete "${splitCategoryTitle(doc.title, policy).title}"? The file is removed from this unit.`)) return;
    setBusy(true); setError("");
    try {
      const { error } = await supabase.from("unit_contents").delete().eq("id", doc.id);
      if (error) throw new Error(error.message);
      if (doc.storage_path) await supabase.storage.from("unit-content").remove([doc.storage_path]);
      await loadDocs();
    } catch (e) { setError(e instanceof Error ? e.message : "The document could not be deleted."); }
    finally { setBusy(false); }
  };
  const [selected, setSelected] = useState<Category>("learning");
  const [resources, setResources] = useState<Resource[] | null>(null);
  const [assessments, setAssessments] = useState<AssessmentRow[]>([]);
  // UNIT-ASSESSMENTS (owner 2026-12-04: "it shows 0 files even when the unit has an assessment with an uploaded PDF workbook"): the unit's
  // assessments (draft or published) are listed under Assessments with their status, workbook PDF and question count, and open in the drawer.
  // rule-policy: technical unit-assessments 2026-12-04 owner (UNIT-ASSESSMENTS): the unit's assessments listed with its resources; no configurable value.
  const [workbooks, setWorkbooks] = useState<Record<string, { hasTemplate: boolean; questions: number } | null>>({});
  const [openAssessment, setOpenAssessment] = useState<string | null>(null);
  const [creatingAssessment, setCreatingAssessment] = useState(false);
  const loadAssessments = useCallback(async () => {
    if (!canManage) { setAssessments([]); return; }
    const rows = (await asmAdmin<AssessmentRow[]>("assessment_list", { courseId, includeArchived: false })).filter(row => row.unitId === unitId);
    setAssessments(rows);
    const details = await Promise.all(rows.map(row => asmAdmin<AssessmentDetail>("assessment_get", { id: row.id }).then(d => [row.id, d.editing ? { hasTemplate: d.editing.hasTemplate, questions: d.editing.questions } : null] as const).catch(() => [row.id, null] as const)));
    setWorkbooks(Object.fromEntries(details));
  }, [courseId, unitId, canManage]);
  const [policy, setPolicy] = useState<BulkPolicy | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const handleError = (e: unknown) => setError(e instanceof Error ? e.message : "The resource could not be updated.");
  const load = useCallback(async () => {
    setResources(await listResources(unitId));
  }, [unitId]);
  useEffect(() => { void load().catch(handleError); }, [load]);

  // The upload on this unit: its import, its files (polled until the AI has read every one) and the files refused before upload.
  const [job, setJob] = useState("");
  const [uploads, setUploads] = useState<ImportFile[]>([]);
  const [refused, setRefused] = useState<string[]>([]);
  const [sending, setSending] = useState<{ sent: number; total: number } | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const plainInput = useRef<HTMLInputElement>(null);
  // UNIT-UPLOADS (owner, 2026-12-04: "Both"; UPLOAD-ONE-STEP 2026-12-24): "Add files or ZIP" and a drop open the plain uploader for this unit in place
  // (UnitFileUploader, no AI); the AI upload above is the separate AI Bulk Upload button and works as before.
  const [plain, setPlain] = useState<{ files?: File[] } | null>(null);
  useEffect(() => { setJob(""); setUploads([]); setRefused([]); setSending(null); setPlain(null); }, [unitId]);
  const reading = uploads.some(inProgress);
  const filedCount = uploads.filter(file => file.state === "imported").length;
  useEffect(() => {
    if (!job || sending) return;
    let active = true;
    const tick = async () => {
      try {
        const rows = await bulkAdmin<ImportFile[]>("detail", { job });
        if (active) setUploads(rows);
      } catch (e) { if (active) handleError(e); }
    };
    void tick();
    if (!reading) return () => { active = false; };
    const timer = window.setInterval(() => void tick(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [job, sending, reading]);
  useEffect(() => { if (filedCount) void load().catch(handleError); }, [filedCount, load]);
  const upload = async (picked: File[]) => {
    if (!picked.length) return;
    // rule-policy: business lms.bulk_formats Uploads wait until the upload settings are published.
    if (!policy) { setError("The upload settings are not published yet (Business Rules & Policies › LMS Content & Uploads)."); return; }
    const valid = picked.filter(file => fitsPolicy(file, policy));
    // rule-policy: business lms.bulk_max_mib Files outside the published formats or size are refused before upload.
    setRefused(picked.filter(file => !valid.includes(file)).map(file => `${file.name}: only ${policy.formats.map(f => f.toUpperCase()).join(", ")} up to ${policy.max_mib} MiB`));
    if (!valid.length) return;
    setError(""); setUploads([]); setJob("");
    try {
      const started = await bulkAdmin<{ id: string; files: ImportFile[] }>("begin", {
        unit: unitId, files: valid.map(file => ({ name: file.name, path: relativePath(file), bytes: file.size })),
      });
      setSending({ sent: 0, total: started.files.length });
      setUploads(started.files);
      setJob(started.id);
      await sendImportFiles(started.id, started.files.map((row, index) => ({ row, file: valid[index] })), false,
        () => setSending(old => old && { ...old, sent: old.sent + 1 }), message => setRefused(old => [...old, message]));
    } catch (e) { handleError(e); }
    finally { setSending(null); }
  };
  // A ZIP is shown through what it held; the ZIP row itself only while it is being unpacked or when it failed.
  const uploadLines = uploads.filter(file => file.extension !== "zip" || file.state !== "extracted");
  const toReview = uploads.filter(file => file.state === "review").length;
  const rejected = uploads.filter(file => file.state === "rejected").length;
  useEffect(() => {
    if (!canManage && !trainerUpload) return;
    void bulkAdmin<BulkPolicy>("policy").then(setPolicy).catch(() => setPolicy(null));
  }, [canManage, trainerUpload]);
  useEffect(() => { void loadAssessments().catch(handleError); }, [loadAssessments]);

  const act = async (action: string, data: Record<string, unknown>) => {
    setBusy(true); setError("");
    try { await bulkAdmin(action, data); await load(); }
    catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  // ASM-FILE-WORKBOOK (owner, 2026-12-04: "When an assessment is created from a file (or a file is linked to one), that PDF must become its
  // workbook automatically ... Don't re-upload. Use the stored file."): the stored PDF is handed to the assessment's PDF template tab, which
  // reads it (answer boxes, trainer marks, signatures, student details, unit check) and saves it on the draft; never published here.
  // rule-policy: technical asm-file-workbook 2026-12-04 owner (ASM-FILE-WORKBOOK): a linked PDF becomes the workbook of an assessment without one; no configurable value.
  const isPdf = (resource: Resource) => /\.pdf$/i.test(resource.name ?? "");
  const workbookFromFile = async (resource: Resource, assessmentId: string) => {
    if (!isPdf(resource)) return;
    setPendingWorkbook(assessmentId, await resourceFile(resource.path, resource.name), { autoSave: true });
    setOpenAssessment(assessmentId);
  };
  // TRAINER-UNIT-RESOURCES (owner 2026-12-07: "Inside resources and assessments allow to delete."): an Admin / RTO Manager or the unit's
  // trainer deletes an AI-filed file from any folder; the workbook of an assessment is refused until it is unlinked (logged).
  const deleteResource = async (resource: Resource) => {
    if (!window.confirm(`Delete "${resource.title}"? The file is removed from this unit.`)) return;
    setBusy(true); setError("");
    try {
      const { error: rpcError } = await supabase.rpc("lms_unit_resource_delete", { p_id: resource.id });
      if (rpcError) throw rpcError;
      await load();
    } catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  const linkTo = async (resource: Resource, assessmentId: string) => {
    setBusy(true); setError("");
    try {
      await bulkAdmin("link", { id: resource.id, assessmentId });
      await load();
      if (assessmentId && workbooks[assessmentId] !== undefined && !workbooks[assessmentId]?.hasTemplate) await workbookFromFile(resource, assessmentId);
    } catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  const createAssessment = async (resource: Resource) => {
    setBusy(true); setError("");
    let created: string | undefined;
    let linked = false;
    try {
      const result = await asmAdmin<{ id?: string }>("assessment_create", { courseId, unitId, title: resource.title });
      if (!result.id) throw new Error("No assessment was created.");
      created = result.id;
      await bulkAdmin("link", { id: resource.id, assessmentId: created });
      linked = true;
      await loadAssessments();
      await load();
      await workbookFromFile(resource, created);
    } catch (e) {
      handleError(linked ? new Error(`The draft assessment was created and linked, but its workbook was not read: use "Use this PDF as the workbook" on its row. (${(e as Error).message})`)
        : created ? new Error(`Draft assessment ${created} was created. Link it through the assessment picker.`) : e);
    }
    finally { setBusy(false); }
  };

  // ASM-LINKED-FILES (owner, 2026-12-04: "a file that's linked to an assessment (draft or published) is not listed in the file table. It shows
  // only as that assessment's row"): an Assessments file linked to a listed (not archived) assessment is shown on that assessment's row only;
  // unlinked, or linked to an archived assessment, it is back in the file table. Display only: nothing is deleted.
  // rule-policy: technical asm-linked-files 2026-12-04 owner (ASM-LINKED-FILES): which list a linked file shows in; no configurable value.
  const listedAssessments = new Set(assessments.map(a => a.id));
  const onAssessmentRow = (resource: Resource) => resource.category === "assessment" && !!resource.assessment_id && listedAssessments.has(resource.assessment_id);
  const filesOf = (assessmentId: string) => (resources ?? []).filter(resource => onAssessmentRow(resource) && resource.assessment_id === assessmentId);
  const filesIn = (category: Category) => resources?.filter(resource => resource.category === category && !onAssessmentRow(resource)) ?? [];
  const shown = resources ? filesIn(selected) : undefined;
  const docsIn = (category: Category) => (docs ?? []).filter(doc => splitCategoryTitle(doc.title, policy).category === category);
  const shownDocs = docsIn(selected);
  const countIn = (category: Category) => filesIn(category).length + docsIn(category).length + (category === "assessment" ? assessments.length : 0);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  /** The card's count, as listed: Assessments counts its assessments and the files left in the file table separately. */
  const countLabel = (category: Category) => {
    const files = filesIn(category).length + docsIn(category).length;
    if (category !== "assessment" || assessments.length === 0) return plural(countIn(category), "file");
    return files ? `${plural(assessments.length, "assessment")} · ${plural(files, "file")}` : plural(assessments.length, "assessment");
  };
  return <section className="space-y-3" aria-label="Unit resources">
    {(canManage || trainerUpload) && !plain && <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-background-300 bg-background-50 p-4"
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const files = Array.from(event.dataTransfer.files); if (files.length) setPlain({ files }); }}>
      <div className="flex items-center gap-3">
        <i className="ri-upload-cloud-2-line text-3xl text-primary-700 dark:text-primary-300" aria-hidden="true" />
        <div><h3 className="font-heading font-bold">Upload unit resources</h3>
          {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
          <p className="text-sm text-foreground-600">Drop files or a ZIP package here to add them to {categoryLabel(selected, policy)}{canManage ? ", or let AI Bulk Upload read each file and put it in its folder" : "; pick each file's folder before saving"}.</p>
          {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
          {policy && <p className="mt-1 text-xs text-foreground-600">PDF, Word, PowerPoint, Excel, images or ZIP · Up to {Math.min(50, policy.max_mib)} MiB per file and per ZIP</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* UPLOAD-ONE-STEP (owner 2026-12-24: "duplicate things asking again and again"): one button opens the file picker at once (files and
            ZIPs together); the list to check appears only after files are picked, and it does not ask for the files again. */}
        {/* // rule-policy: technical upload-one-step 2026-12-24 owner (UPLOAD-ONE-STEP): uploader layout only; no configurable value. */}
        <button type="button" className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
          data-testid="unit-add-files" disabled={!canEdit} title={canEdit ? undefined : "Only an Admin or RTO Manager can add files."} onClick={() => plainInput.current?.click()}>
          <i className="ri-upload-2-line mr-1" aria-hidden="true" />Add files or ZIP</button>
        <input ref={plainInput} className="hidden" type="file" multiple accept={UNIT_FILE_ACCEPT} data-testid="unit-add-input"
          onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) setPlain({ files }); }} />
        {canManage && <button type="button" className={button + " border-violet-300 bg-background-50 text-violet-800 hover:bg-violet-50 dark:text-violet-300"}
          disabled={!!sending} onClick={() => filesInput.current?.click()}><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />AI Bulk Upload</button>}
        {/* // rule-policy: business lms.bulk_formats The file picker offers the published formats. */}
        <input ref={filesInput} className="hidden" type="file" multiple accept={policy ? policy.formats.map(f => "." + f).join(",") : undefined}
          onChange={event => { void upload(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
      </div>
      {/* // rule-policy: technical lms-upload-outcome The upload list shows while files are sent or read. */}
      {(sending || uploadLines.length > 0 || refused.length > 0) && <div className="w-full space-y-2 border-t border-background-200 pt-3">
        <AiReadingProgress key={job || "new"} rows={uploads} sending={sending} leaveHint="leave this page" />
        {/* // rule-policy: technical lms-upload-outcome The Done line shows once every file is uploaded and read. */}
        {!sending && !reading && <p className="text-sm font-semibold" role="status">
          Done: {toReview} ready for review{filedCount > 0 && ` · ${filedCount} saved`}{rejected > 0 && ` · ${rejected} rejected`}
        </p>}
        <ul className="max-h-56 space-y-1 overflow-auto text-xs">
          {uploadLines.map(file => {
            const outcome = uploadOutcome(file, policy);
            return <li key={file.id} className="flex flex-wrap gap-x-2"><span className="break-all font-semibold">{file.source_path}</span><span className={outcome.tone}>{outcome.text}</span></li>;
          })}
          {refused.map((line, index) => <li key={"refused" + index} className="text-red-800 dark:text-red-300">{line}</li>)}
        </ul>
        {toReview > 0 && !sending && <button type="button" className={button} onClick={() => onReview(job)} data-testid="unit-upload-review">Review {toReview} before saving</button>}
      </div>}
    </section>}
    {plain && canEdit && <UnitFileUploader key={unitId} unitId={unitId} initialFiles={plain.files}
      onSaved={() => void loadDocs().catch(handleError)} onClose={() => setPlain(null)} />}
    <div className="grid grid-cols-2 gap-2 xl:grid-cols-4" aria-label="Resource categories">
      {categories.map(category => {
        const { icon, tone } = categoryStyles[category];
        const count = resources || docs ? countIn(category) : undefined;
        return <button type="button" aria-pressed={category === selected} key={category} onClick={() => setSelected(category)}
          className={`flex min-h-24 flex-col items-start gap-1 rounded-xl border p-3 text-left text-foreground-900 ${tone} ${category === selected ? "border-primary-500 bg-background-50 ring-1 ring-inset ring-primary-500" : "border-background-200 bg-background-50 hover:border-primary-300"}`}>
          <span className="flex w-full items-center justify-between"><i className={icon + " text-xl"} aria-hidden="true" />
            {category === "assessor" && <i className="ri-lock-line" aria-label="Restricted access" />}</span>
          <span className="text-sm font-bold">{categoryLabel(category, policy)}</span>
          <span className="text-xs text-foreground-500">{count !== undefined ? countLabel(category) : <LoadingState variant="inline" label="Loading files" />}</span>
        </button>;
      })}
    </div>
    <header className="flex flex-wrap items-center justify-between gap-2 border-t border-background-200 pt-3">
      <h3 className="font-heading font-bold text-slate-950 dark:text-slate-50"><i className={categoryStyles[selected].icon + " mr-2 text-primary-700 dark:text-primary-300"} aria-hidden="true" />
        {categoryLabel(selected, policy)}{(shown || docs) && ` (${countIn(selected)})`}</h3>
      {onAddContent && selected === "learning" && <button type="button" className={button} onClick={onAddContent}>+ Add learning content</button>}
    </header>
    {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p>}
    {selected === "assessment" && <div className="space-y-2" data-testid="unit-assessments">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground-800">Assessments of this unit</h4>
        {canManage && <button type="button" className={button} onClick={() => setCreatingAssessment(true)} data-testid="unit-assessment-create">+ Create assessment</button>}
      </div>
      {assessments.length === 0 ? <p className="rounded-lg border border-dashed border-background-300 p-3 text-sm text-foreground-600">No assessment for this unit yet.</p>
        : <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{assessments.map(a => {
          const w = workbooks[a.id];
          const linked = filesOf(a.id);
          // rule-policy: technical asm-file-workbook 2026-12-04 owner (ASM-FILE-WORKBOOK): a linked PDF is offered as the workbook of a draft without one; no configurable value.
          const workbookFrom = w !== undefined && !w?.hasTemplate && !(a.currentVersionStatus === "published" && !a.hasDraft) ? linked.find(isPdf) : undefined;
          // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen and its links; fixed layout, no configurable value.
          const status = a.currentVersionStatus === "published" ? `Published v${a.currentVersionNo}${a.hasDraft ? " · draft in progress" : ""}` : "Draft";
          return <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm" data-testid="unit-assessment-row">
            {/* // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen and its links; fixed layout, no configurable value. */}
            <button type="button" className="min-w-0 flex-1 text-left font-semibold text-primary-800 hover:underline dark:text-primary-300" onClick={() => setOpenAssessment(a.id)}>{a.title}</button>
            <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${a.currentVersionStatus === "published" ? "bg-green-100 text-green-900" : "bg-primary-50 text-primary-800"}`}>{status}</span>
            <span className="text-xs text-foreground-600">{w === undefined ? "…" : w?.hasTemplate ? <><i className="ri-file-pdf-2-line" aria-hidden="true" /> Workbook PDF · {w.questions} question{w.questions === 1 ? "" : "s"}</>
              : linked.length ? "Workbook not set up yet" : "No workbook PDF yet"}</span>
            {canManage && workbookFrom && <button type="button" className={button} disabled={busy} data-testid="unit-assessment-use-pdf"
              title={`Read ${workbookFrom.name} as this assessment's workbook (saved on the draft, not published)`}
              onClick={() => void workbookFromFile(workbookFrom, a.id).catch(handleError)}>Use this PDF as the workbook</button>}
            <button type="button" className={button} onClick={() => setOpenAssessment(a.id)}>Open</button>
            {linked.map(file => <span key={file.id} className="flex basis-full flex-wrap items-center gap-2 text-xs" data-testid="unit-assessment-file">
              <button type="button" className="text-primary-800 underline dark:text-primary-300" title="Download the linked file"
                onClick={() => void downloadResource(file.path, file.name).catch(handleError)}><i className="ri-file-pdf-2-line" aria-hidden="true" /> {file.name}</button>
              {canManage && <button type="button" className={button} disabled={busy} data-testid="unit-assessment-unlink"
                onClick={() => void act("link", { id: file.id, assessmentId: "" })}>Keep as file only</button>}
            </span>)}
          </li>;
        })}</ul>}
    </div>}
    {openAssessment && <AssessmentPanel id={openAssessment} name={assessments.find(a => a.id === openAssessment)?.title}
      prev={(() => { const i = assessments.findIndex(a => a.id === openAssessment); return i > 0 ? { id: assessments[i - 1].id, name: assessments[i - 1].title } : null; })()}
      next={(() => { const i = assessments.findIndex(a => a.id === openAssessment); return i >= 0 && i < assessments.length - 1 ? { id: assessments[i + 1].id, name: assessments[i + 1].title } : null; })()}
      onPick={setOpenAssessment} onClose={() => { setOpenAssessment(null); void loadAssessments().catch(handleError); }} />}
    {creatingAssessment && <NewAssessmentDialog courseId={courseId} unitId={unitId} onClose={() => setCreatingAssessment(false)}
      onSaved={id => { setCreatingAssessment(false); void loadAssessments().catch(handleError); setOpenAssessment(id); }} />}
    {!shown && !docs ? <LoadingState variant="list" rows={4} label="Loading resources" /> : !shown?.length && !shownDocs.length ?
      <p className="rounded-lg border border-dashed border-background-300 p-4 text-sm text-foreground-600">{selected === "assessment" && assessments.length ? "No other files in Assessments: each file linked to an assessment is shown on its row above." : "No resources in this category."}</p> :
      <div className="overflow-x-auto rounded-lg border border-background-200">
      <table className="w-full min-w-[34rem] text-left text-sm">
      <thead className="bg-background-100 text-xs text-foreground-700"><tr>
        {/* // rule-policy: technical upload-review The Visibility column says what students see of each file. */}
        {["File name", "Type", "Size", "Visibility", "Status", "Actions"].map(label => <th scope="col" className="px-2.5 py-2" key={label}>{label}</th>)}
      </tr></thead><tbody className="divide-y divide-background-200">
        {shownDocs.map((doc, docIndex) => {
          const parts = splitCategoryTitle(doc.title, policy);
          const edit = editing?.id === doc.id ? editing : null;
          return <Fragment key={doc.id}>
            <tr className="align-top">
              <td className="min-w-32 break-words px-2.5 py-2.5"><p className="font-semibold">{parts.title}</p><p className="text-xs text-foreground-600">{doc.file_name}</p></td>
              <td className="px-2.5 py-2.5 text-xs font-semibold">{doc.file_name?.includes(".") ? doc.file_name.split(".").at(-1)?.toUpperCase() : "File"}</td>
              <td className="whitespace-nowrap px-2.5 py-2.5 text-xs">{doc.size_bytes ? formatBytes(doc.size_bytes) : "—"}</td>
              <td className="px-2.5 py-2.5 text-xs"><span data-testid="unit-item-visibility" className={`whitespace-nowrap rounded-md px-2 py-0.5 font-semibold ${doc.visible_to_students ? "bg-green-100 text-green-900" : "bg-background-200 text-foreground-800"}`}>
                {doc.visible_to_students ? "Visible to students" : studentFolder(parts.category) ? "Hidden from students" : "Trainers and assessors only"}</span></td>
              <td className="px-2.5 py-2.5 text-xs font-semibold">Live</td>
              <td className="px-2.5 py-2.5"><div className="flex flex-wrap gap-1">
                <button className={button} type="button" onClick={() => void openDoc(doc)}>Open</button>
                {canEdit && <>
                  <button className={button} type="button" disabled={busy || docIndex === 0} aria-label={`Move ${parts.title} up`} onClick={() => void moveDoc(docIndex, -1)}><i className="ri-arrow-up-line" aria-hidden="true" /></button>
                  <button className={button} type="button" disabled={busy || docIndex === shownDocs.length - 1} aria-label={`Move ${parts.title} down`} onClick={() => void moveDoc(docIndex, 1)}><i className="ri-arrow-down-line" aria-hidden="true" /></button>
                </>}
                {canEdit && studentFolder(parts.category) && <button className={button} type="button" disabled={busy} data-testid="unit-item-show"
                  onClick={() => void updateDoc(doc, { visible: !doc.visible_to_students })}>{doc.visible_to_students ? "Hide from students" : "Show to students"}</button>}
                {canEdit && <SearchableSelect className={button + " max-w-48"} aria-label={`Move ${parts.title} to`} value="" disabled={busy}
                  onChange={e => { if (e.target.value) void updateDoc(doc, { category: e.target.value as Category }); }}>
                  <option value="">Move to…</option>
                  {categories.filter(c => c !== parts.category).map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
                </SearchableSelect>}
                {canEdit && !edit && <button className={button} type="button" disabled={busy} onClick={() => setEditing({ id: doc.id, title: parts.title, category: parts.category, visible: doc.visible_to_students })}>Edit</button>}
                {canEdit && <button className={button + " text-red-700"} type="button" disabled={busy} onClick={() => void deleteDoc(doc)}>Delete</button>}
              </div></td>
            </tr>
            {edit && <tr><td colSpan={6} className="p-2">
          <div className="grid gap-2 rounded-lg bg-background-100 p-3 sm:grid-cols-[1fr_auto]">
            <label className="flex flex-col gap-1 text-xs font-semibold text-foreground-600">Title
              <input className="rounded-lg border border-background-300 px-2.5 py-1.5 text-sm font-normal text-foreground-900" value={edit.title} maxLength={180}
                onChange={e => setEditing({ ...edit, title: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-foreground-600">Category
              <SearchableSelect className="rounded-lg border border-background-300 px-2.5 py-1.5 text-sm font-normal text-foreground-900" value={edit.category}
                onChange={e => { const category = e.target.value as Category; setEditing({ ...edit, category, visible: category === "learning" || category === "self_assessment" ? edit.visible : false }); }}>
                {categories.map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
              </SearchableSelect></label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={edit.visible} disabled={edit.category === "assessment" || edit.category === "assessor"}
              onChange={e => setEditing({ ...edit, visible: e.target.checked })} />Students can see it{edit.category === "assessment" || edit.category === "assessor" ? " (never for assessments and assessor resources)" : ""}</label>
            <div className="flex gap-2 sm:col-span-2">
              <button className={button + " bg-white"} type="button" disabled={busy || !edit.title.trim()} onClick={() => void saveDoc()}>Save</button>
              <button className={button} type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>
            </td></tr>}
          </Fragment>;
        })}
        {shown?.map(resource => {
          // UPLOAD-AUTO-PUBLISH (owner, 2026-12-04): a saved file is live at once; only an earlier version is not (superseded).
          // rule-policy: technical upload-auto-publish Status: Live, or Superseded for an earlier version; no configurable value.
          const status = resource.published_at ? "Live" : "Superseded";
          return <tr key={resource.id} className="align-top">
            <td className="min-w-32 break-words px-2.5 py-2.5"><p className="font-semibold">{resource.title}</p>
              <p className="text-xs text-foreground-600">{resource.name}{resource.previous_id ? " · Updated version" : ""}</p>
              {resource.check && <span className="mt-1 inline-block rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Check category</span>}</td>
            <td className="px-2.5 py-2.5 text-xs font-semibold text-primary-800 dark:text-primary-300">{resource.name.includes(".") ? resource.name.split(".").at(-1)?.toUpperCase() : "File"}</td>
            <td className="whitespace-nowrap px-2.5 py-2.5 text-xs">{formatBytes(resource.bytes)}</td>
            <td className="px-2.5 py-2.5 text-xs"><span data-testid="unit-item-visibility" className={`whitespace-nowrap rounded-md px-2 py-0.5 font-semibold ${visibilityOf(resource).tone}`}>{visibilityOf(resource).text}</span></td>
            <td className="px-2.5 py-2.5 text-xs font-semibold">{status}</td>
            <td className="space-y-2 px-2.5 py-2.5">
              <button className={button} type="button" onClick={() => void downloadResource(resource.path, resource.name).catch(handleError)}>Download</button>
            {/* // rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): Delete for an Admin / RTO Manager or the unit's trainer, not for a linked workbook; no configurable value. */}
            {(canManage || trainerUpload) && !resource.assessment_id && <button className={button + " ml-2 text-red-700"} type="button" disabled={busy}
              data-testid="unit-item-delete" onClick={() => void deleteResource(resource)}>Delete</button>}
            {canManage && <div className="flex flex-wrap items-center gap-2">
              {/* UPLOAD-REVIEW: one click shows a Learning Materials / Self-Assessment file to students (never assessor-only content), or hides it. */}
              {studentFolder(resource.category) && !resource.security_hold && resource.audience !== "assessor" && !!resource.published_at && (visibilityOf(resource).visible
                ? <button type="button" className={button} disabled={busy} data-testid="unit-item-show" onClick={() => void act("visibility", { id: resource.id, visible: false })}>Hide from students</button>
                // rule-policy: business lms.bulk_allow_publication One-click Show to students needs publication allowed in the upload settings.
                : <button type="button" className={button} disabled={busy || !policy?.allow_publication} data-testid="unit-item-show" onClick={() => void act("visibility", { id: resource.id, visible: true })}>Show to students</button>)}
              {/* CONFIRM-CATEGORY (owner, 2026-12-04): one click on a held or Check category file clears the flag, then shows
                  Learning Materials / Self-Assessment to students (logged); never for Assessor Resources or assessor-only content. */}
              {/* // rule-policy: technical zip-folder-rules 2026-12-04 owner (CONFIRM-CATEGORY): which files offer Confirm category; no configurable value. */}
              {(resource.check || resource.security_hold) && resource.category !== "assessor" && !resource.assessor_only && !!resource.published_at
                && <button type="button" className={button} data-testid="unit-item-confirm"
                  // rule-policy: business lms.bulk_allow_publication Confirm category shows a student-facing file, so it needs publication allowed.
                  disabled={busy || (studentFolder(resource.category) && !policy?.allow_publication)}
                  title={studentFolder(resource.category) ? "The folder is right: clear the flag and show it to students" : "The folder is right: clear the flag (staff and trainers only)"}
                  onClick={() => void act("confirm", { id: resource.id })}>Confirm category</button>}
              <SearchableSelect className={button + " max-w-48"} aria-label={`Move ${resource.title} to`} value="" disabled={busy} data-testid="unit-item-move"
                onChange={e => { if (e.target.value) void act("move", { id: resource.id, category: e.target.value }); }}>
                <option value="">Move to…</option>
                {categories.filter(c => c !== resource.category).map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
              </SearchableSelect>
              {resource.category === "assessment" && <>
                <SearchableSelect className={button + " max-w-56"} aria-label={`Link assessment for ${resource.title}`} disabled={busy} value={resource.assessment_id ?? ""}
                  onChange={e => void linkTo(resource, e.target.value)}>
                  <option value="">Assessment resource only</option>
                  {assessments.map(a => <option value={a.id} key={a.id}>{a.title}</option>)}
                </SearchableSelect>
                {resource.assessment_id
                  ? <button type="button" className="text-primary-800 dark:text-primary-300 underline" onClick={() => setOpenAssessment(resource.assessment_id!)}>Open assessment</button>
                  : <button type="button" className={button} disabled={busy} onClick={() => void createAssessment(resource)}>Create assessment from this file</button>}
              </>}
            </div>}
            </td>
          </tr>;
        })}
      </tbody></table></div>}
  </section>;
}
