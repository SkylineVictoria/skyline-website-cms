import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AiReadingProgress from "./AiReadingProgress";
import { bulkAdmin, categories, categoryLabel, filedPlaces, fitsPolicy, inProgress, relativePath, sendImportFiles, studentFolder,
  type BulkPolicy, type Category, type CourseOption, type ImportFile, type ImportJob, type UnitOption } from "@/pages/admin/lib/bulkResources";

/** AI Bulk Upload (owner 2026-12-04: a popup, not a page): upload ZIP packages in bulk; the AI reads every file inside, finds
 *  its course and unit, and the owner's folder rules suggest Learning Materials, Assessments, Self-Assessment or Assessor Resources.
 *  Files that are not unit material are rejected. UPLOAD-REVIEW (owner, 2026-12-04): nothing is filed until a person confirms the
 *  review table (folder, units, Show to students). */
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
  const [choice, setChoice] = useState<Record<string, { units?: string[]; category?: Category; visible?: boolean }>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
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
  const reviewCount = rows.filter(file => file.state === "review").length;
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
  // When the AI has finished this upload: its files join the review table; the Units page recounts its folders.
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
    if (file.state === "review") return { text: "Ready for your review (below)", tone: "text-amber-800 dark:text-amber-300" };
    if (file.state === "extracted") return { text: "Unpacked", tone: "text-foreground-600" };
    if (file.extension === "zip") return { text: file.state === "uploading" ? "Uploading…" : "Unpacking…", tone: "text-foreground-600" };
    return { text: file.state === "uploading" ? "Uploading…" : "AI is reading it…", tone: "text-foreground-600" };
  };

  // UPLOAD-REVIEW (owner, 2026-12-04): the review table. Each file: the folder the rules suggest (changeable), the units it goes to
  // (every course with the unit it names, untick any; a unit that already holds the identical file says where), "Show to students"
  // (ticked for Learning Materials and Self-Assessment, never for Assessments, Assessor Resources or assessor-only content). Nothing
  // is saved until Confirm.
  // rule-policy: technical upload-review 2026-12-04 owner (UPLOAD-REVIEW): review-table defaults from the owner's folder rules; no configurable value.
  const folderOf = (file: Row): Category => choice[file.id]?.category ?? file.suggestion?.category ?? "learning";
  // UPLOAD-AUTO-PUBLISH (owner, 2026-12-04): a confirmed file is live at once. "Students" is ticked for Learning Materials / Self-Assessment
  // unless the file needs its category checked or may hold assessor content (mixed): then ticking it is the person's confirmation.
  // Assessor-only content, Assessments and Assessor Resources are never for students.
  const canShow = (file: Row, category: Category) => studentFolder(category) && !file.suggestion?.assessorOnly;
  const unsure = (file: Row) => !file.suggestion?.studentSafe || !!file.suggestion?.check || !!file.suggestion?.mixed;
  const visibleOf = (file: Row) => canShow(file, folderOf(file)) && (choice[file.id]?.visible ?? !unsure(file));
  const identicalIn = (file: Row) => new Set((file.identical ?? []).map(place => place.unit_id));
  const unitOptions = (file: Row) => {
    const ids = [...new Set([...(file.targets ?? []), ...(file.matches ?? []).map(u => u.id), ...(choice[file.id]?.units ?? [])])];
    return ids.map(id => units.find(u => u.id === id)).filter((u): u is UnitOption => !!u);
  };
  const unitsOf = (file: Row) => choice[file.id]?.units ?? (file.targets ?? []).filter(id => !identicalIn(file).has(id));
  const courseCode = (unit: UnitOption) => courses.find(c => c.id === unit.course_id)?.code ?? "course";
  const confirmAll = async (list: Row[]) => {
    const ready = list.filter(file => unitsOf(file).length > 0);
    if (!ready.length) return;
    setBusy(true); setRowError({}); setNotes({});
    try {
      for (const jobId of [...new Set(ready.map(file => file.job))]) {
        const items = ready.filter(file => file.job === jobId).map(file => ({ id: file.id, category: folderOf(file), units: unitsOf(file), visible: visibleOf(file) }));
        // rule-policy: business lms.bulk_allow_publication Each reviewed file goes with its folder, units and Show to students tick; the server refuses what may not be shown.
        const results = await bulkAdmin<{ id: string; ok: boolean; error?: string; skipped?: string }[]>("approve", { job: jobId, items });
        for (const result of results) {
          if (!result.ok) setRowError(old => ({ ...old, [result.id]: result.error ?? "The file could not be saved." }));
          else {
            if (result.skipped) setNotes(old => ({ ...old, [result.id]: result.skipped! }));
            setWaiting(old => old.filter(row => row.id !== result.id));
          }
        }
      }
      filedRef.current();
      await loadWaiting();
    } catch (e) { setError(message(e)); }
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
        <p className="mt-1 text-sm text-foreground-600">The AI reads every file inside and finds its course and unit; the folder rules suggest Learning Materials,
          Assessments, Self-Assessment or Assessor Resources. You review and confirm every file before anything is saved. Files that are not unit material are rejected.</p>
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
          Done: {reviewCount} ready for review{filedCount > 0 && ` · ${filedCount} saved`}{rejected > 0 && ` · ${rejected} rejected`}
        </h3>}
        <ul className="max-h-64 space-y-1 overflow-auto rounded-lg border border-background-200 p-2 text-xs">
          {lines.map(file => {
            const line = outcome(file);
            return <li key={file.id} className="flex flex-wrap gap-x-2"><span className="break-all font-semibold">{file.source_path}</span><span className={line.tone}>{line.text}</span></li>;
          })}
          {refused.map((line, index) => <li key={"refused" + index} className="text-red-800 dark:text-red-300">{line}</li>)}
        </ul>
      </section>}

      {/* // rule-policy: technical lms-upload-outcome Notes for files left out because an identical copy is already there (where it is). */}
      {Object.keys(notes).length > 0 && <ul className="space-y-1 rounded-lg bg-background-100 p-2 text-xs text-foreground-700" role="status">
        {Object.entries(notes).map(([id, note]) => <li key={id}>{note}</li>)}
      </ul>}
      {reviewRows.length > 0 && <section className="space-y-2" data-testid="upload-review">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Review before saving ({reviewRows.length})</h3>
          <Button size="sm" disabled={busy || !reviewRows.some(file => unitsOf(file).length > 0)} onClick={() => void confirmAll(reviewRows)}
            data-testid="upload-review-confirm">Confirm {reviewRows.filter(file => unitsOf(file).length > 0).length} file{reviewRows.filter(file => unitsOf(file).length > 0).length === 1 ? "" : "s"}</Button>
        </div>
        <p className="text-xs text-foreground-600">Nothing is saved until you confirm. Each file shows the folder the rules suggest; change it, untick units or courses,
          and choose what students see. Assessments and Assessor Resources are never shown to students.</p>
        <div className="max-h-[28rem] overflow-auto rounded-lg border border-background-200">
        <table className="w-full min-w-[46rem] text-left text-xs">
          <thead className="sticky top-0 bg-background-100 text-foreground-700"><tr>
            {["File", "Folder", "Units", "Show to students", ""].map(label => <th scope="col" className="px-2 py-2" key={label}>{label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-background-200">
          {reviewRows.map(file => {
            const folder = folderOf(file);
            const options = unitOptions(file);
            const chosen = unitsOf(file);
            const already = identicalIn(file);
            return <tr key={file.id} className="align-top" data-testid="upload-review-row">
              <td className="max-w-72 px-2 py-2">
                <p className="break-all font-semibold">{file.name}</p>
                <p className="break-all text-foreground-500">{file.source_path}</p>
                {/* // rule-policy: technical lms-upload-outcome Shows what the AI read (folder, confidence, codes) and why the folder is suggested. */}
                <p className="mt-1 text-foreground-600">AI: {file.result ? `${categoryLabel(file.result.category, policy)}, ${Math.round(file.result.confidence)}%` : "—"}
                  {file.result?.unitCode ? ` · names unit ${file.result.unitCode}` : " · no unit code found"}{file.result?.courseCode ? ` · course ${file.result.courseCode}` : ""}</p>
                {file.suggestion && <p className="text-foreground-600" data-testid="upload-review-reason">{file.suggestion.reason}</p>}
                {file.suggestion?.check && <span className="mt-1 inline-block rounded-md bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">Check category</span>}
              </td>
              <td className="px-2 py-2">
                <SearchableSelect className={control} aria-label={`Folder for ${file.name}`} value={folder} data-testid="upload-review-folder"
                  onChange={e => { const category = e.target.value as Category; setChoice(old => ({ ...old, [file.id]: { ...old[file.id], category, visible: undefined } })); }}>
                  {categories.map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
                </SearchableSelect>
              </td>
              <td className="px-2 py-2">
                {options.length > 0 ? <ul className="space-y-1">{options.map(u => <li key={u.id}>
                  <label className="flex items-start gap-1.5"><input type="checkbox" checked={chosen.includes(u.id)} disabled={already.has(u.id)}
                    aria-label={`${u.code} in ${courseCode(u)} for ${file.name}`}
                    onChange={e => setChoice(old => ({ ...old, [file.id]: { ...old[file.id], units: e.target.checked ? [...chosen, u.id] : chosen.filter(id => id !== u.id) } }))} />
                    <span>{u.code} · {courseCode(u)}{already.has(u.id) && <span className="block text-foreground-500">Already there: {file.identical?.find(p => p.unit_id === u.id)?.where}</span>}</span></label>
                </li>)}</ul> : <span className="text-foreground-600">No unit named</span>}
                <SearchableSelect className={control + " mt-1 max-w-56"} aria-label={`Add a unit for ${file.name}`} value=""
                  onChange={e => { const id = e.target.value; if (id && !chosen.includes(id)) setChoice(old => ({ ...old, [file.id]: { ...old[file.id], units: [...chosen, id] } })); }}>
                  <option value="">+ Another unit</option>
                  {units.map(u => <option key={u.id} value={u.id}>{u.code} · {u.name} ({courseCode(u)})</option>)}
                </SearchableSelect>
              </td>
              <td className="px-2 py-2">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={visibleOf(file)} disabled={!canShow(file, folder)} data-testid="upload-review-visible"
                  aria-label={`Show ${file.name} to students`} onChange={e => setChoice(old => ({ ...old, [file.id]: { ...old[file.id], visible: e.target.checked } }))} />
                  {canShow(file, folder) ? (unsure(file) && !visibleOf(file) ? "Students (hidden until you tick it)" : "Students")
                    : studentFolder(folder) ? "Never (assessor-only content)" : "Never (trainers and assessors only)"}</label>
              </td>
              <td className="px-2 py-2">
                <button type="button" className="underline" disabled={busy} onClick={() => void act("exclude", file)}>Leave out</button>
                {rowError[file.id] && <p className="mt-1 text-red-800 dark:text-red-300">{rowError[file.id]}</p>}
              </td>
            </tr>;
          })}
          </tbody>
        </table></div>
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
