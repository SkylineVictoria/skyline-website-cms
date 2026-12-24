import { useEffect, useRef, useState } from "react";
import { bulkAdmin, categories, categoryLabel, studentFolder, suggestNames, type BulkPolicy, type Category } from "@/pages/admin/lib/bulkResources";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { byName, listZip, sendUnitFiles, skipReason, titleFromName, UNIT_FILE_ACCEPT, type UploadItem } from "./unitFileUpload";

// UNIT-UPLOADS (owner, 2026-12-04): LMS › Units › a unit: "Upload ZIP package", "+ Add files" and "+ Add learning content › File" open this
// plain uploader (no AI) for this unit, in place. Several files and / or ZIPs; a ZIP's documents become one item each, folders, hidden /
// system files and other types are skipped and listed. The title starts as the file name (editable), the description is optional, "Show to
// students" applies to all with a switch per file (never for Assessor Resources), one progress line per file, a failure does not stop the
// others, and the order follows the file names (change it afterwards with the arrows). Every file is checked on the server.
// UPLOAD-REVIEW (owner, 2026-12-04): each file gets the folder the owner's rules suggest (lms_bulk_suggest_names: Assessor Resources for
// assessor / marking / mapping / benchmark / answers / observation or an Assessor folder, Self-Assessment, Assessments for an assessment
// pack / workbook / tasks, else Learning Materials), changeable per file; nothing is saved until Upload. Only Learning Materials and
// Self-Assessment can be shown to students.
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader layout and per-file progress; sizes come from Business Rules.
type Row = {
  key: string; name: string; size: number; source: { kind: "file"; file: File } | { kind: "zip"; zip: string; entry: string };
  title: string; description: string; visible: boolean; state: "ready" | "uploading" | "done" | "failed"; error?: string;
  category: Category; reason?: string;
};
const MIB = 1048576;
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-2.5 py-1.5 text-sm";
const button = "rounded-lg border border-background-300 bg-background-50 px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
const size = (n: number) => n < MIB ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / MIB).toFixed(1)} MB`;
const stateText: Record<Row["state"], string> = { ready: "Ready", uploading: "Uploading…", done: "Added", failed: "Failed" };
const stateTone: Record<Row["state"], string> = { ready: "text-foreground-600", uploading: "text-primary-700 dark:text-primary-300", done: "text-green-800 dark:text-green-300", failed: "text-red-800 dark:text-red-300" };

export default function UnitFileUploader({ unitId, initialFiles, onSaved, onClose }: {
  unitId: string; initialFiles?: File[]; onSaved: () => void; onClose: () => void;
}) {
  const [policy, setPolicy] = useState<BulkPolicy | null>(null);
  const [policyError, setPolicyError] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [zips, setZips] = useState<Record<string, File>>({});
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[]>([]);
  const [refused, setRefused] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(true);
  const [running, setRunning] = useState(false);
  const [describing, setDescribing] = useState<Set<string>>(new Set());
  const filesInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
  const maxBytes = policy ? Math.min(50, Math.floor(policy.max_mib)) * MIB : 0;

  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
  useEffect(() => { void bulkAdmin<BulkPolicy>("policy").then(setPolicy).catch((e: unknown) => setPolicyError(e instanceof Error ? e.message : "The upload settings could not be read.")); }, []);

  const add = async (picked: File[]) => {
    if (!policy || !picked.length) return;
    const next: Row[] = [];
    const nextZips: Record<string, File> = {};
    const nextSkipped: { name: string; reason: string }[] = [];
    const nextRefused: string[] = [];
    for (const file of picked) {
      if (file.name.toLowerCase().endsWith(".zip")) {
        const listing = await listZip(file, maxBytes, Math.floor(policy.max_files));
        if (listing.error) { nextRefused.push(listing.error); continue; }
        const zip = `${file.name}:${file.size}:${file.lastModified}`;
        nextZips[zip] = file;
        nextSkipped.push(...listing.skipped);
        for (const entry of listing.entries) next.push({ key: `${zip}/${entry.path}`, name: `${file.name} › ${entry.path}`, size: entry.size,
          source: { kind: "zip", zip, entry: entry.path }, title: titleFromName(entry.path), description: "", visible: showAll, state: "ready", category: "learning" });
        continue;
      }
      const reason = skipReason(file.name);
      if (reason) { nextSkipped.push({ name: file.name, reason }); continue; }
      // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
      if (file.size > maxBytes) { nextRefused.push(`${file.name} is larger than the ${maxBytes / MIB} MiB limit.`); continue; }
      next.push({ key: `${file.name}:${file.size}:${file.lastModified}`, name: file.name, size: file.size, source: { kind: "file", file },
        title: titleFromName(file.name), description: "", visible: showAll, state: "ready", category: "learning" });
    }
    // The folder the rules suggest for each new file (its ZIP path counts: an Assessor folder means Assessor Resources).
    try {
      const suggestions = await suggestNames(next.map(row => row.source.kind === "zip" ? row.source.entry : row.name));
      next.forEach((row, index) => { const s = suggestions[index]; if (s) { row.category = s.category; row.reason = s.reason; row.visible = row.visible && studentFolder(s.category); } });
    } catch { nextRefused.push("The suggested folders could not be read: every file starts in Learning Materials; choose the folder per file."); }
    setZips(old => ({ ...old, ...nextZips }));
    setSkipped(old => [...old, ...nextSkipped]);
    setRefused(old => [...old, ...nextRefused]);
    setRows(old => {
      const known = new Set(old.map(row => row.key));
      const sortName = (row: Row) => row.source.kind === "zip" ? row.source.entry.split("/").at(-1)! : row.name;
      return [...old, ...next.filter(row => !known.has(row.key))].sort((a, b) => byName(sortName(a), sortName(b)) || byName(a.name, b.name));
    });
  };
  // UPLOAD-ONE-STEP (owner 2026-12-24): opened with files already picked, it shows the list only (no repeated intro, one "Add more").
  // rule-policy: technical upload-one-step 2026-12-24 owner (UPLOAD-ONE-STEP): uploader layout only; no configurable value.
  const picked = Boolean(initialFiles?.length);
  const initial = useRef(initialFiles);
  useEffect(() => { if (policy && initial.current?.length) { void add(initial.current); initial.current = undefined; } });

  const update = (key: string, patch: Partial<Row>) => setRows(old => old.map(row => row.key === key ? { ...row, ...patch } : row));
  const pickCategory = (key: string, value: Category) => update(key, { category: value, visible: studentFolder(value) && showAll });
  const pickAll = (value: Category) => setRows(old => old.map(row => row.state === "done" ? row : { ...row, category: value, visible: studentFolder(value) && showAll }));
  const setAllVisible = (value: boolean) => { setShowAll(value); setRows(old => old.map(row => row.state === "done" ? row : { ...row, visible: value && studentFolder(row.category) })); };

  const upload = async () => {
    const todo = rows.filter(row => row.state === "ready" || row.state === "failed");
    if (!todo.length) return;
    setRunning(true);
    try {
      // The new files follow the unit's current last item, in file-name order.
      // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
      const last = await supabase.from("unit_contents").select("sort").eq("unit_id", unitId).order("sort", { ascending: false }).limit(1);
      const base = (last.data?.[0]?.sort ?? -1) + 1;
      const order = new Map(rows.map((row, index) => [row.key, base + index]));
      const item = (row: Row): UploadItem => ({ entry: row.source.kind === "zip" ? row.source.entry : undefined, title: row.title.trim() || titleFromName(row.name),
        description: row.description.trim(), visible: row.visible && studentFolder(row.category), sort: order.get(row.key) ?? base, category: row.category });
      setRows(old => old.map(row => todo.some(t => t.key === row.key) ? { ...row, state: "uploading", error: undefined } : row));
      const finish = (key: string, ok: boolean, error?: string) => update(key, { state: ok ? "done" : "failed", error });
      const jobs: (() => Promise<void>)[] = [];
      for (const row of todo.filter(r => r.source.kind === "file")) {
        jobs.push(async () => {
          try {
            const reply = await sendUnitFiles(unitId, row.category, "file", (row.source as { file: File }).file, [item(row)]);
            const result = reply.results[0];
            finish(row.key, !!result?.ok, result?.ok ? undefined : result?.error ?? "The file was not added.");
          } catch (e) { finish(row.key, false, e instanceof Error ? e.message : "The file was not added."); }
        });
      }
      const byZip = new Map<string, Row[]>();
      for (const row of todo) if (row.source.kind === "zip") byZip.set(row.source.zip, [...(byZip.get(row.source.zip) ?? []), row]);
      for (const [zip, zipRows] of byZip) {
        jobs.push(async () => {
          try {
            const reply = await sendUnitFiles(unitId, zipRows[0].category, "zip", zips[zip], zipRows.map(item));
            for (const row of zipRows) {
              const result = reply.results.find(r => row.source.kind === "zip" && r.key === row.source.entry);
              finish(row.key, !!result?.ok, result?.ok ? undefined : result?.error ?? "The file was not added.");
            }
          } catch (e) { for (const row of zipRows) finish(row.key, false, e instanceof Error ? e.message : "The ZIP was not added."); }
        });
      }
      const queue = [...jobs];
      await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await queue.shift()!(); }));
    } finally {
      setRunning(false);
      onSaved();
    }
  };

  const done = rows.filter(row => row.state === "done").length;
  const failed = rows.filter(row => row.state === "failed").length;
  const waiting = rows.filter(row => row.state === "ready").length;
  return <section className="space-y-3 rounded-xl border border-primary-200 bg-background-50 p-4" aria-label="Add files to this unit" data-testid="unit-file-uploader"
    onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!running) void add(Array.from(event.dataTransfer.files)); }}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      {picked ? <h3 className="font-heading font-bold text-foreground-950">Check the files{rows.length ? ` (${rows.length})` : ""}</h3> : <div>
        <h3 className="font-heading font-bold text-foreground-950">Add files to this unit</h3>
        {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
        <p className="text-sm text-foreground-600">PDF, Word, PowerPoint, Excel, images, or a ZIP of them. Drop them here or choose them.{policy ? ` Up to ${maxBytes / MIB} MiB per file and per ZIP.` : ""}</p>
      </div>}
      {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
      <button type="button" className={button} onClick={onClose} disabled={running}>Close</button>
    </div>
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    {policyError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{policyError}</p>}
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    <div className="grid gap-3 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
      <label className="block text-xs font-semibold text-foreground-600">Folder for all files
        <SearchableSelect className={input + " mt-1"} value="" disabled={running || !rows.length} onChange={e => { if (e.target.value) pickAll(e.target.value as Category); }} data-testid="uploader-category">
          <option value="">Suggested per file</option>
          {categories.map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
        </SearchableSelect></label>
      <div className="flex flex-wrap items-center gap-2">
        {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
        {picked ? <button type="button" className={button} disabled={!policy || running} onClick={() => filesInput.current?.click()} data-testid="uploader-add-more">+ Add more</button> : <>
          <button type="button" className={button} disabled={!policy || running} onClick={() => filesInput.current?.click()}>Choose files</button>
          {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
          <button type="button" className={button} disabled={!policy || running} onClick={() => zipInput.current?.click()}>Choose ZIP</button></>}
        <input ref={filesInput} className="hidden" type="file" multiple accept={UNIT_FILE_ACCEPT} data-testid="uploader-files"
          onChange={event => { void add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
        <input ref={zipInput} className="hidden" type="file" multiple accept=".zip,application/zip" data-testid="uploader-zip"
          onChange={event => { void add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
        <label className="flex items-center gap-2 text-sm text-foreground-800">
          <input type="checkbox" checked={showAll} disabled={running} onChange={e => setAllVisible(e.target.checked)} />Show to students
        </label>
      </div>
    </div>
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    {rows.length > 0 && <p className="text-xs text-foreground-600"><i className="ri-lock-line mr-1" aria-hidden="true" />{categoryLabel("assessment", policy)} and {categoryLabel("assessor", policy)} are never shown to students.</p>}
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    {refused.length > 0 && <ul className="space-y-1 rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert">{refused.map((line, i) => <li key={i}>{line}</li>)}</ul>}
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    {rows.length > 0 && <ol className="divide-y divide-background-200 rounded-lg border border-background-200" data-testid="uploader-rows">
      {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
      {rows.map(row => <li key={row.key} className="space-y-2 p-3" data-testid="uploader-row">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
            <input className={input} value={row.title} maxLength={180} aria-label={`Title for ${row.name}`} disabled={running || row.state === "done"}
              onChange={e => update(row.key, { title: e.target.value })} />
            <p className="mt-1 break-all text-xs text-foreground-500">{row.name} · {size(row.size)}{row.reason ? <span data-testid="uploader-row-reason"> · {row.reason}</span> : null}</p>
          </div>
          <span className={`pt-2 text-xs font-semibold ${stateTone[row.state]}`} data-testid="uploader-row-state">{stateText[row.state]}</span>
          {row.state !== "done" && !running && <button type="button" className="rounded p-1.5 text-foreground-500 hover:bg-background-100" aria-label={`Remove ${row.name}`}
            onClick={() => setRows(old => old.filter(r => r.key !== row.key))}><i className="ri-close-line" aria-hidden="true" /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SearchableSelect className={input + " max-w-[16rem]"} value={row.category} disabled={running || row.state === "done"} aria-label={`Folder for ${row.name}`} data-testid="uploader-row-category"
            onChange={e => pickCategory(row.key, e.target.value as Category)}>
            {categories.map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
          </SearchableSelect>
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={row.visible && studentFolder(row.category)} disabled={!studentFolder(row.category) || running || row.state === "done"}
            onChange={e => update(row.key, { visible: e.target.checked })} aria-label={`Show ${row.name} to students`} />Students</label>
          {/* // rule-policy: technical upload-one-step 2026-12-24 owner (UPLOAD-ONE-STEP): the optional description opens on request; no configurable value. */}
          {!describing.has(row.key) && !row.description && row.state !== "done" && <button type="button" className="text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300"
            onClick={() => setDescribing(old => new Set(old).add(row.key))}>+ Description</button>}
        </div>
        {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
        {(describing.has(row.key) || row.description) && <input className={input} value={row.description} maxLength={2000} placeholder="Description (optional)" aria-label={`Description for ${row.name}`}
          disabled={running || row.state === "done"} onChange={e => update(row.key, { description: e.target.value })} />}
        {row.error && <p className="text-xs text-red-800 dark:text-red-300">{row.error}</p>}
      </li>)}
    </ol>}
    {skipped.length > 0 && <details className="rounded-lg border border-background-200 p-2.5 text-sm" data-testid="uploader-skipped" open>
      <summary className="cursor-pointer font-semibold text-foreground-800">{skipped.length} skipped</summary>
      <ul className="mt-1 space-y-0.5 text-xs text-foreground-600">{skipped.map((s, i) => <li key={i} className="break-all">{s.name}: {s.reason}</li>)}</ul>
    </details>}
    {rows.length > 0 && <div className="flex flex-wrap items-center gap-3">
      {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
      <button type="button" className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="uploader-save"
        disabled={running || (!waiting && !failed)} onClick={() => void upload()}>
        {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
        {running ? "Uploading…" : failed && !waiting ? `Retry ${failed} failed` : `Upload ${waiting + failed} file${waiting + failed === 1 ? "" : "s"}`}</button>
      {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
      <p className="text-sm text-foreground-700" role="status" aria-live="polite" data-testid="uploader-summary">
        {done ? `${done} added` : ""}{done && failed ? " · " : ""}{failed ? `${failed} failed` : ""}{done && !failed && !waiting && !running ? ". Change the order with the arrows in the list." : ""}</p>
    </div>}
  </section>;
}
