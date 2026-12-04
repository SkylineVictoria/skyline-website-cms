import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AiReadingProgress from "./AiReadingProgress";
import { bulkAdmin, categoryLabel, filedPlaces, fitsPolicy, inProgress, relativePath, sendImportFiles,
  type BulkPolicy, type Category, type CourseOption, type ImportFile, type ImportJob, type UnitOption } from "@/pages/admin/lib/bulkResources";

/** AI Bulk Upload (owner 2026-12-04: a popup, not a page): upload ZIP packages in bulk; the AI reads every file inside, finds
 *  its course and unit and files it in Learning Materials, Assessments, Self-Assessment or Assessor Resources. Files that are
 *  not unit material are rejected. Files the AI could not place with confidence are listed under "Waiting for you", where
 *  staff pick the unit (the folder is the one the AI read, or Assessor Resources). */
type Row = ImportFile & { job: string };
const message = (e: unknown) => e instanceof Error ? e.message : "The request could not be completed.";
const control = "rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-xs";

export default function BulkUploadDialog({ courses, units, initialJob, onClose, onFiled }: {
  courses: CourseOption[]; units: UnitOption[]; initialJob?: string; onClose: () => void; onFiled: () => void;
}) {
  const [policy, setPolicy] = useState<BulkPolicy | null>(null);
  const [job, setJob] = useState(initialJob ?? "");
  const [rows, setRows] = useState<ImportFile[]>([]);
  const [waiting, setWaiting] = useState<Row[]>([]);
  const [filed, setFiled] = useState<Record<string, { unit_id: string; category: Category }[]>>({});
  const [refused, setRefused] = useState<string[]>([]);
  const [sending, setSending] = useState<{ sent: number; total: number } | null>(null);
  const [choice, setChoice] = useState<Record<string, { unit?: string; category?: Category }>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const filedRef = useRef(onFiled);
  filedRef.current = onFiled;
  const finished = useRef("");

  // Files from earlier uploads (the latest 20) that still wait for a person.
  const loadWaiting = useCallback(async () => {
    const jobs = await bulkAdmin<ImportJob[]>("list");
    const lists = await Promise.all(jobs.slice(0, 20).map(j => bulkAdmin<ImportFile[]>("detail", { job: j.id })
      .then(list => list.map(file => ({ ...file, job: j.id }))).catch(() => [] as Row[])));
    setWaiting(lists.flat().filter(file => file.state === "review" || file.state === "failed"));
  }, []);
  useEffect(() => {
    // rule-policy: business lms.bulk_max_mib The popup reads the upload settings (formats, size, file count, default access).
    void bulkAdmin<BulkPolicy>("policy").then(setPolicy).catch(e => setError(message(e)));
    void loadWaiting().catch(e => setError(message(e)));
  }, [loadWaiting]);

  const reading = rows.some(inProgress);
  const filedCount = rows.filter(file => file.state === "imported").length;
  useEffect(() => {
    if (!job || sending) return;
    let active = true;
    const tick = async () => {
      try {
        const list = await bulkAdmin<ImportFile[]>("detail", { job });
        if (active) setRows(list);
      } catch (e) { if (active) setError(message(e)); }
    };
    void tick();
    if (!reading) return () => { active = false; };
    const timer = window.setInterval(() => void tick(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [job, sending, reading]);
  // When the AI has finished this upload: the unsure files join "Waiting for you"; the Units page recounts its folders.
  useEffect(() => {
    if (!job || sending || !rows.length || reading || finished.current === job) return;
    finished.current = job;
    void loadWaiting().catch(() => undefined);
    filedRef.current();
  }, [job, sending, reading, rows.length, loadWaiting]);
  const importedIds = rows.filter(file => file.state === "imported").map(file => file.id).join(",");
  useEffect(() => {
    void filedPlaces(importedIds ? importedIds.split(",") : []).then(setFiled).catch(() => setFiled({}));
  }, [importedIds]);

  const upload = async (picked: File[]) => {
    if (!picked.length || !policy) return;
    // rule-policy: business lms.bulk_formats Only ZIP packages within the published size are uploaded from the popup.
    const valid = picked.filter(file => file.name.toLowerCase().endsWith(".zip") && fitsPolicy(file, policy));
    // rule-policy: business lms.bulk_max_mib A refused file names the published size limit.
    setRefused(picked.filter(file => !valid.includes(file)).map(file => `${file.name}: choose a ZIP package up to ${policy.max_mib} MiB`));
    if (!valid.length) return;
    setError(""); setRows([]); setJob("");
    try {
      const started = await bulkAdmin<{ id: string; files: ImportFile[] }>("begin", {
        unit: "", files: valid.map(file => ({ name: file.name, path: relativePath(file), bytes: file.size })),
      });
      setSending({ sent: 0, total: started.files.length });
      setRows(started.files);
      setJob(started.id);
      await sendImportFiles(started.id, started.files.map((row, index) => ({ row, file: valid[index] })), false,
        () => setSending(old => old && { ...old, sent: old.sent + 1 }), line => setRefused(old => [...old, line]));
    } catch (e) { setError(message(e)); }
    finally { setSending(null); }
  };

  // A unit shared by several courses: "CPCCWHS2001 (CPC30220, CPC30326)".
  const unitLabel = (ids: string[]) => {
    const found = units.filter(u => ids.includes(u.id));
    if (!found.length) return "its unit";
    const codes = [...new Set(found.map(u => u.code))];
    return codes.map(code => `${code} (${found.filter(u => u.code === code).map(u => courses.find(c => c.id === u.course_id)?.code ?? "course").join(", ")})`).join(", ");
  };
  const outcome = (file: ImportFile): { text: string; tone: string } => {
    // rule-policy: technical lms-upload-outcome Maps an import file state to its line in the upload list.
    if (file.state === "imported") return { text: filed[file.id]?.length ? `Filed in ${unitLabel(filed[file.id].map(p => p.unit_id))} › ${categoryLabel(filed[file.id][0].category, policy)}` : "Filed", tone: "text-green-800 dark:text-green-300" };
    if (file.state === "rejected") return { text: file.failure ?? "Not a unit resource", tone: "text-red-800 dark:text-red-300" };
    if (file.state === "excluded") return { text: file.failure ?? "Left out", tone: "text-foreground-600" };
    if (file.state === "failed") return { text: file.failure ?? "Could not be read", tone: "text-red-800 dark:text-red-300" };
    if (file.state === "review") return { text: "Waiting for you (below)", tone: "text-amber-800 dark:text-amber-300" };
    if (file.state === "extracted") return { text: "Unpacked", tone: "text-foreground-600" };
    if (file.extension === "zip") return { text: file.state === "uploading" ? "Uploading…" : "Unpacking…", tone: "text-foreground-600" };
    return { text: file.state === "uploading" ? "Uploading…" : "AI is reading it…", tone: "text-foreground-600" };
  };

  // The unit the AI read (its code, and course code when it read one); the person picks when there is none or several.
  const suggestedUnit = (file: ImportFile) => {
    const code = file.result?.unitCode?.toUpperCase();
    const course = file.result?.courseCode?.toUpperCase();
    const found = units.filter(u => u.code.toUpperCase() === code && (!course || courses.find(c => c.id === u.course_id)?.code.toUpperCase() === course));
    return found.length === 1 ? found[0].id : "";
  };
  const fileIt = async (file: Row) => {
    const unit = choice[file.id]?.unit ?? suggestedUnit(file);
    const category = choice[file.id]?.category ?? file.result?.category;
    if (!unit || !category || !policy) return;
    const restricted = file.result?.confidentiality !== "student_safe" || category === "assessor";
    setBusy(true); setRowError(old => ({ ...old, [file.id]: "" }));
    try {
      // rule-policy: business lms.bulk_default_audience A file filed by a person gets assessor access when restricted, else the published default.
      const [result] = await bulkAdmin<{ id: string; ok: boolean; error?: string }[]>("approve", { job: file.job, items: [{
        // rule-policy: business lms.bulk_default_audience Restricted material stays assessor-only; identical files are skipped.
        id: file.id, unit, category, audience: restricted ? "assessor" : policy.default_audience, reviewed: true, skipExisting: true,
      }] });
      if (!result?.ok) setRowError(old => ({ ...old, [file.id]: result?.error ?? "The file could not be filed." }));
      else { setWaiting(old => old.filter(row => row.id !== file.id)); filedRef.current(); }
    } catch (e) { setRowError(old => ({ ...old, [file.id]: message(e) })); }
    finally { setBusy(false); }
  };
  const act = async (name: "exclude" | "retry", file: Row) => {
    setBusy(true);
    try { await bulkAdmin(name, { job: file.job, id: file.id }); setWaiting(old => old.filter(row => row.id !== file.id)); }
    catch (e) { setRowError(old => ({ ...old, [file.id]: message(e) })); }
    finally { setBusy(false); }
  };

  // A ZIP is shown through what it held; the ZIP line itself only while it uploads, unpacks or when it failed.
  const lines = rows.filter(file => file.extension !== "zip" || file.state !== "extracted");
  const rejected = rows.filter(file => file.state === "rejected").length;
  const reviewRows = waiting.filter(file => file.state === "review");
  const failedRows = waiting.filter(file => file.state === "failed");

  return <Modal open title="AI Bulk Upload" width="max-w-4xl" keepOpen={!!sending} closable={!sending} onClose={() => { if (!sending) onClose(); }}
    footer={<div className="flex justify-end"><Button variant="outline" onClick={onClose} disabled={!!sending}>Close</Button></div>}>
    <div className="space-y-4">
      <div className="rounded-xl border-2 border-dashed border-primary-300 bg-primary-50/40 p-4 dark:bg-primary-950/30"
        onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!sending) void upload(Array.from(event.dataTransfer.files)); }}>
        <p className="font-semibold">Drop ZIP packages here</p>
        <p className="mt-1 text-sm text-foreground-600">The AI reads every file inside, finds its course and unit and files it in Learning Materials,
          Assessments, Self-Assessment or Assessor Resources. Files that are not unit material are rejected.</p>
        {/* // rule-policy: business lms.bulk_max_files Shows the published size and file-count limits. */}
        {policy && <p className="mt-1 text-xs text-foreground-600">ZIP · up to {policy.max_mib} MiB each · {policy.max_files} files per upload</p>}
        <div className="mt-3">
          {/* // rule-policy: technical lms-upload-busy The choose button waits for the settings and for the current upload. */}
          <Button icon="ri-upload-cloud-2-line" disabled={!policy || !!sending} onClick={() => input.current?.click()}>Choose ZIP packages</Button>
          <input ref={input} className="hidden" type="file" multiple accept=".zip,application/zip"
            onChange={event => { void upload(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
        </div>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p>}

      {/* // rule-policy: technical lms-upload-outcome The upload list shows while ZIPs are sent or read. */}
      {(sending || lines.length > 0 || refused.length > 0) && <section className="space-y-2">
        <AiReadingProgress key={job || "new"} rows={rows} sending={sending} leaveHint="close this window" />
        {/* // rule-policy: technical lms-upload-outcome The Done line shows once every file is uploaded and read. */}
        {!sending && !reading && <h3 className="text-sm font-semibold" role="status">
          Done: {filedCount} filed{rejected > 0 && ` · ${rejected} rejected`}
        </h3>}
        <ul className="max-h-64 space-y-1 overflow-auto rounded-lg border border-background-200 p-2 text-xs">
          {lines.map(file => {
            const line = outcome(file);
            return <li key={file.id} className="flex flex-wrap gap-x-2"><span className="break-all font-semibold">{file.source_path}</span><span className={line.tone}>{line.text}</span></li>;
          })}
          {refused.map((line, index) => <li key={"refused" + index} className="text-red-800 dark:text-red-300">{line}</li>)}
        </ul>
      </section>}

      {reviewRows.length > 0 && <section className="space-y-2">
        <h3 className="text-sm font-semibold">Waiting for you ({reviewRows.length})</h3>
        <p className="text-xs text-foreground-600">The AI could not place these with confidence. Pick the unit; the folder is the one the AI read, or Assessor Resources.</p>
        <ul className="max-h-72 divide-y divide-background-200 overflow-auto rounded-lg border border-background-200">
          {reviewRows.map(file => {
            const unit = choice[file.id]?.unit ?? suggestedUnit(file);
            const category = choice[file.id]?.category ?? file.result?.category ?? "learning";
            const folders: Category[] = file.result && file.result.category !== "assessor" ? [file.result.category, "assessor"] : ["assessor"];
            return <li key={file.id} className="space-y-1 p-2 text-xs">
              <p className="break-all font-semibold">{file.result?.title || file.name} <span className="font-normal text-foreground-600">{file.source_path}</span></p>
              {/* // rule-policy: technical lms-upload-outcome Shows what the AI read (folder, confidence, codes) for a file waiting for a person. */}
              <p className="text-foreground-600">Read as {file.result ? `${categoryLabel(file.result.category, policy)}, ${Math.round(file.result.confidence)}%` : "—"}
                {file.result?.unitCode ? ` · names unit ${file.result.unitCode}` : " · no unit code found"}{file.result?.courseCode ? ` · course ${file.result.courseCode}` : ""}</p>
              <div className="flex flex-wrap items-center gap-2">
                <SearchableSelect className={control + " min-w-56"} aria-label={`Unit for ${file.name}`} value={unit}
                  onChange={e => setChoice(old => ({ ...old, [file.id]: { ...old[file.id], unit: e.target.value } }))}>
                  <option value="">Choose unit</option>
                  {units.map(u => <option key={u.id} value={u.id}>{u.code} · {u.name} ({courses.find(c => c.id === u.course_id)?.code})</option>)}
                </SearchableSelect>
                <SearchableSelect className={control} aria-label={`Folder for ${file.name}`} value={category}
                  onChange={e => setChoice(old => ({ ...old, [file.id]: { ...old[file.id], category: e.target.value as Category } }))}>
                  {folders.map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
                </SearchableSelect>
                <Button size="sm" disabled={busy || !unit} onClick={() => void fileIt(file)}>File it</Button>
                <button type="button" className="underline" disabled={busy} onClick={() => void act("exclude", file)}>Leave out</button>
              </div>
              {rowError[file.id] && <p className="text-red-800 dark:text-red-300">{rowError[file.id]}</p>}
            </li>;
          })}
        </ul>
      </section>}

      {failedRows.length > 0 && <section className="space-y-2">
        <h3 className="text-sm font-semibold">Could not be read ({failedRows.length})</h3>
        <ul className="max-h-48 divide-y divide-background-200 overflow-auto rounded-lg border border-background-200">
          {failedRows.map(file => <li key={file.id} className="flex flex-wrap items-center gap-2 p-2 text-xs">
            <span className="break-all font-semibold">{file.source_path}</span>
            <span className="text-red-800 dark:text-red-300">{file.failure}</span>
            <button type="button" className="underline" disabled={busy} onClick={() => void act("retry", file)}>Retry</button>
            <button type="button" className="underline" disabled={busy} onClick={() => void act("exclude", file)}>Leave out</button>
            {rowError[file.id] && <span className="text-red-800">{rowError[file.id]}</span>}
          </li>)}
        </ul>
      </section>}
    </div>
  </Modal>;
}
