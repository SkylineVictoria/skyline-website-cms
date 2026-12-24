import { useEffect, useRef, useState } from "react";
import { unzipSync } from "fflate";
import { bulkAdmin, categories, categoryLabel, studentFolder, suggestNames, type BulkPolicy, type Category } from "@/pages/admin/lib/bulkResources";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { byName, extensionOf, listZip, sendUnitFileDirect, skipReason, titleFromName, UNIT_FILE_ACCEPT, zipEntry, type UploadItem } from "./unitFileUpload";

// UNIT-UPLOADS (owner, 2026-12-04): LMS › Units › a unit: "Upload ZIP package", "+ Add files" and "+ Add learning content › File" open this
// plain uploader (no AI) for this unit, in place. Several files and / or ZIPs; a ZIP's documents become one item each, folders, hidden /
// system files and other types are skipped and listed. The title starts as the file name (editable), the description is optional, "Show to
// students" applies to all with a switch per file (never for Assessor Resources), one progress line per file, a failure does not stop the
// others, and the order follows the file names (change it afterwards with the arrows). Every file is checked on the server.
// UPLOAD-REVIEW (owner, 2026-12-04): each file gets the folder the owner's rules suggest (lms_bulk_suggest_names: Assessor Resources for
// assessor / marking / mapping / benchmark / answers / observation or an Assessor folder, Self-Assessment, Assessments for an assessment
// pack / workbook / tasks, else Learning Materials), changeable per file; nothing is saved until Upload. Only Learning Materials and
// Self-Assessment can be shown to students.
// UPLOAD-AI-ONE (owner 2026-12-24: "Add files or zip and ai bulk upload aren't doing same" -> one button, the AI sorts): on a unit's
// Resources tab (onAi given, Admin / RTO Manager) every file the AI can read starts on "AI decides": on Upload those go to the AI upload
// for this unit (it picks the folder, files confident ones straight in, the rest wait for review); a folder picked by hand uploads as
// before. Types the AI does not read (old Word / PowerPoint / Excel, text) keep the folder suggested from the name.
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader layout and per-file progress; sizes come from Business Rules.
type Folder = Category | "ai";
type Row = {
  key: string; name: string; size: number; source: { kind: "file"; file: File } | { kind: "zip"; zip: string; entry: string };
  title: string; description: string; visible: boolean; state: "ready" | "uploading" | "done" | "sent" | "failed"; error?: string;
  category: Folder; suggested: Category; reason?: string; aiOk: boolean;
};
const MIB = 1048576;
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-2.5 py-1.5 text-sm";
const button = "rounded-lg border border-background-300 bg-background-50 px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
const size = (n: number) => n < MIB ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / MIB).toFixed(1)} MB`;
const stateText: Record<Row["state"], string> = { ready: "Ready", uploading: "Uploading…", done: "Added", sent: "Sent to AI", failed: "Failed" };
const stateTone: Record<Row["state"], string> = { ready: "text-foreground-600", uploading: "text-primary-700 dark:text-primary-300", done: "text-green-800 dark:text-green-300",
  sent: "text-violet-800 dark:text-violet-300", failed: "text-red-800 dark:text-red-300" };
const isFolder = (value: Folder): value is Category => value !== "ai";

export default function UnitFileUploader({ unitId, initialFiles, onSaved, onClose, onAi }: {
  unitId: string; initialFiles?: File[]; onSaved: () => void; onClose: () => void;
  /** UPLOAD-AI-ONE: hands the "AI decides" files to the unit's AI upload; without it the uploader has no AI choice. */
  onAi?: (files: File[]) => void;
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
  // UPLOAD-DIRECT (owner 2026-12-24): files go straight to storage, up to the unit's own limit (lms.unit_upload_max_bytes, 500 MB);
  // the AI reads files up to the upload settings' size (lms.bulk_max_mib).
  // rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): upload steps and checks of a big unit file; sizes come from Business Rules.
  const [unitLimit, setUnitLimit] = useState(0);
  // rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): upload steps and checks of a big unit file; sizes come from Business Rules.
  useEffect(() => { void supabase.rpc("unit_learning_file_limit", { p_unit_id: unitId, p_extension: null }).then(({ data }) => setUnitLimit(Number(data) || 0)); }, [unitId]);
  // rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): upload steps and checks of a big unit file; sizes come from Business Rules.
  const maxBytes = policy ? Math.max(unitLimit, Math.min(50, Math.floor(policy.max_mib)) * MIB) : 0;
  // rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): upload steps and checks of a big unit file; sizes come from Business Rules.
  const aiBytes = policy ? Math.floor(policy.max_mib) * MIB : 0;

  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
  useEffect(() => { void bulkAdmin<BulkPolicy>("policy").then(setPolicy).catch((e: unknown) => setPolicyError(e instanceof Error ? e.message : "The upload settings could not be read.")); }, []);

  // rule-policy: business lms.bulk_formats The AI reads only the published upload formats; other files keep a folder picked by name.
  const aiReads = (name: string, bytes: number) => !!onAi && !!policy && extensionOf(name) !== "zip" && policy.formats.includes(extensionOf(name)) && bytes <= aiBytes;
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
          source: { kind: "zip", zip, entry: entry.path }, title: titleFromName(entry.path), description: "", visible: showAll, state: "ready", category: "learning",
          suggested: "learning", aiOk: aiReads(entry.path, entry.size) });
        continue;
      }
      const reason = skipReason(file.name);
      if (reason) { nextSkipped.push({ name: file.name, reason }); continue; }
      // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
      if (file.size > maxBytes) { nextRefused.push(`${file.name} is larger than the ${maxBytes / MIB} MiB limit.`); continue; }
      next.push({ key: `${file.name}:${file.size}:${file.lastModified}`, name: file.name, size: file.size, source: { kind: "file", file },
        title: titleFromName(file.name), description: "", visible: showAll, state: "ready", category: "learning", suggested: "learning", aiOk: aiReads(file.name, file.size) });
    }
    // The folder the rules suggest for each new file (its ZIP path counts: an Assessor folder means Assessor Resources).
    try {
      const suggestions = await suggestNames(next.map(row => row.source.kind === "zip" ? row.source.entry : row.name));
      next.forEach((row, index) => { const s = suggestions[index]; if (s) { row.category = row.suggested = s.category; row.reason = s.reason; row.visible = row.visible && studentFolder(s.category); } });
    } catch { nextRefused.push("The suggested folders could not be read: every file starts in Learning Materials; choose the folder per file."); }
    for (const row of next) if (row.aiOk) { row.category = "ai"; row.visible = false; }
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
  const shown = (value: Folder) => isFolder(value) && studentFolder(value) && showAll;
  const pickCategory = (key: string, value: Folder) => update(key, { category: value, visible: shown(value) });
  const pickAll = (value: Folder) => setRows(old => old.map(row => row.state === "done" || row.state === "sent" || (value === "ai" && !row.aiOk) ? row
    : { ...row, category: value, visible: shown(value) }));
  const pickNamed = () => setRows(old => old.map(row => row.state === "done" || row.state === "sent" ? row : { ...row, category: row.suggested, visible: shown(row.suggested) }));
  const setAllVisible = (value: boolean) => { setShowAll(value); setRows(old => old.map(row => row.state === "done" || row.state === "sent" ? row
    : { ...row, visible: value && isFolder(row.category) && studentFolder(row.category) })); };

  const upload = async () => {
    const pending = rows.filter(row => row.state === "ready" || row.state === "failed");
    if (!pending.length) return;
    const forAi = pending.filter(row => row.category === "ai");
    const todo = pending.filter(row => row.category !== "ai");
    setRunning(true);
    try {
      // UPLOAD-AI-ONE: the AI's files, a ZIP's entries unpacked here, go to the unit's AI upload in one import.
      if (forAi.length && onAi) {
        const files: File[] = [];
        const unpacked: Record<string, Record<string, Uint8Array>> = {};
        for (const row of forAi) {
          if (row.source.kind === "file") { files.push(row.source.file); continue; }
          const { zip, entry } = row.source;
          unpacked[zip] ??= unzipSync(new Uint8Array(await zips[zip].arrayBuffer()), { filter: f => forAi.some(r => r.source.kind === "zip" && r.source.zip === zip && r.source.entry === f.name) });
          const name = entry.split("/").at(-1) ?? entry;
          files.push(new File([unpacked[zip][entry].slice()], name, { type: "application/octet-stream" }));
        }
        onAi(files);
        setRows(old => old.map(row => forAi.some(r => r.key === row.key) ? { ...row, state: "sent", error: undefined } : row));
      }
      // The new files follow the unit's current last item, in file-name order.
      // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value.
      const last = await supabase.from("unit_contents").select("sort").eq("unit_id", unitId).order("sort", { ascending: false }).limit(1);
      const base = (last.data?.[0]?.sort ?? -1) + 1;
      const order = new Map(rows.map((row, index) => [row.key, base + index]));
      const item = (row: Row): UploadItem => ({ entry: row.source.kind === "zip" ? row.source.entry : undefined, title: row.title.trim() || titleFromName(row.name),
        description: row.description.trim(), visible: row.visible && isFolder(row.category) && studentFolder(row.category), sort: order.get(row.key) ?? base,
        category: isFolder(row.category) ? row.category : row.suggested });
      setRows(old => old.map(row => todo.some(t => t.key === row.key) ? { ...row, state: "uploading", error: undefined } : row));
      const finish = (key: string, ok: boolean, error?: string) => update(key, { state: ok ? "done" : "failed", error });
      const jobs: (() => Promise<void>)[] = [];
      // UPLOAD-DIRECT: every file (a ZIP's entries unpacked here, one at a time) goes straight to storage and is checked on the server.
      const zipBytes: Record<string, Uint8Array> = {};
      for (const row of todo) {
        jobs.push(async () => {
          try {
            const folder = isFolder(row.category) ? row.category : row.suggested;
            const { entry: _entry, category: _category, ...fields } = item(row);
            let blob: Blob, name: string;
            if (row.source.kind === "file") { blob = row.source.file; name = row.source.file.name; }
            else {
              zipBytes[row.source.zip] ??= new Uint8Array(await zips[row.source.zip].arrayBuffer());
              blob = zipEntry(zipBytes[row.source.zip], row.source.entry); name = row.source.entry.split("/").at(-1) ?? row.source.entry;
            }
            await sendUnitFileDirect(unitId, folder, blob, name, fields);
            finish(row.key, true);
          } catch (e) { finish(row.key, false, e instanceof Error ? e.message : "The file was not added."); }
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
  const sent = rows.filter(row => row.state === "sent").length;
  const failed = rows.filter(row => row.state === "failed").length;
  const waiting = rows.filter(row => row.state === "ready").length;
  return <section className="space-y-3 rounded-xl border border-primary-200 bg-background-50 p-4" aria-label="Add files to this unit" data-testid="unit-file-uploader"
    onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!running) void add(Array.from(event.dataTransfer.files)); }}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      {picked ? <h3 className="font-heading font-bold text-foreground-950">Check the files{rows.length ? ` (${rows.length})` : ""}</h3> : <div>
        <h3 className="font-heading font-bold text-foreground-950">Add files to this unit</h3>
        {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
        <p className="text-sm text-foreground-600">PDF, Word, PowerPoint, Excel, images, videos, or a ZIP of them. Drop them here or choose them.{policy ? ` Up to ${Math.floor(maxBytes / MIB)} MB per file.` : ""}</p>
      </div>}
      {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
      <button type="button" className={button} onClick={onClose} disabled={running}>Close</button>
    </div>
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    {policyError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{policyError}</p>}
    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
    <div className="grid gap-3 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
      <label className="block text-xs font-semibold text-foreground-600">Folder for all files
        <SearchableSelect className={input + " mt-1"} value="" disabled={running || !rows.length} onChange={e => { if (e.target.value === "named") pickNamed(); else if (e.target.value) pickAll(e.target.value as Folder); }} data-testid="uploader-category">
          <option value="">{onAi ? "Choose for all files…" : "Suggested per file"}</option>
          {onAi && rows.some(row => row.aiOk) && <option value="ai">AI decides</option>}
          {onAi && <option value="named">Suggested from the file name</option>}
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
            {row.category === "ai" ? <p className="break-all pt-1.5 text-sm font-semibold text-foreground-900">{row.source.kind === "zip" ? row.source.entry.split("/").at(-1) : row.name}</p>
              : <input className={input} value={row.title} maxLength={180} aria-label={`Title for ${row.name}`} disabled={running || row.state === "done"}
                onChange={e => update(row.key, { title: e.target.value })} />}
            <p className="mt-1 break-all text-xs text-foreground-500">{row.name} · {size(row.size)}{row.category === "ai" ? <span> · The AI reads it, names it and puts it in its folder.</span>
              : row.reason ? <span data-testid="uploader-row-reason"> · {row.reason}</span> : null}</p>
          </div>
          <span className={`pt-2 text-xs font-semibold ${stateTone[row.state]}`} data-testid="uploader-row-state">{stateText[row.state]}</span>
          {row.state !== "done" && row.state !== "sent" && !running && <button type="button" className="rounded p-1.5 text-foreground-500 hover:bg-background-100" aria-label={`Remove ${row.name}`}
            onClick={() => setRows(old => old.filter(r => r.key !== row.key))}><i className="ri-close-line" aria-hidden="true" /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SearchableSelect className={input + " max-w-[16rem]"} value={row.category} disabled={running || row.state === "done" || row.state === "sent"} aria-label={`Folder for ${row.name}`} data-testid="uploader-row-category"
            onChange={e => pickCategory(row.key, e.target.value as Folder)}>
            {row.aiOk && <option value="ai">AI decides</option>}
            {categories.map(c => <option key={c} value={c}>{categoryLabel(c, policy)}</option>)}
          </SearchableSelect>
          {isFolder(row.category) && <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={row.visible && studentFolder(row.category)} disabled={!studentFolder(row.category) || running || row.state === "done"}
            onChange={e => update(row.key, { visible: e.target.checked })} aria-label={`Show ${row.name} to students`} />Students</label>}
          {/* // rule-policy: technical upload-one-step 2026-12-24 owner (UPLOAD-ONE-STEP): the optional description opens on request; no configurable value. */}
          {isFolder(row.category) && !describing.has(row.key) && !row.description && row.state !== "done" && <button type="button" className="text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300"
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
        {[done ? `${done} added` : "", sent ? `${sent} sent to the AI: it files them in a minute, the progress shows above` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(" · ")}
        {done && !failed && !waiting && !running ? ". Change the order with the arrows in the list." : ""}</p>
    </div>}
  </section>;
}
