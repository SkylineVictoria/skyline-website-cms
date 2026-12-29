import { RejectedDocumentError } from "@/lib/validatedDocumentUpload";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { Button, Select } from "@/pages/admin/components/ui";
import { megabytes } from "@/lib/hrRules";
import {
  EMPLOYEE_DOC_ACCEPT, EMPLOYEE_DOC_CATEGORIES, EMPLOYEE_DOC_MAX_BYTES, duplicateCategories, employeeFileProblem, guessDocCategory, uploadEmployeeDocument,
  type EmployeeDocCategory,
} from "@/lib/employeesApi";

interface Item { key: string; file: File; category: EmployeeDocCategory; problem: string; state: "ready" | "uploading" | "done" | "failed" }
const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * HR-SCREENS-COMPACT (owner 2026-12-29): the list comes first, with a small Upload button; files can still be dropped anywhere on the card.
 * Several documents in one go: choose or drop the files, check the type guessed for each, then Upload all. Each file is uploaded on
 * its own. Rejected files are discarded and temporary failures can be retried.
 */
export default function EmployeeDocumentsUpload({ employeeId, onUploaded, children }: { employeeId: string; onUploaded: (message: string) => void; /** The documents that are there. */ children?: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const add = (files: FileList | File[]) => {
    const selected = Array.from(files, (file) => ({ file, problem: employeeFileProblem(file) }));
    setError(selected.flatMap(({ file, problem }) => problem ? [`${file.name}: ${problem}`] : []).join(" "));
    setItems((current) => {
      const next = [...current.filter((i) => i.state !== "done")];
      for (const { file, problem } of selected) {
        if (problem) continue;
        if (next.some((i) => i.file.name === file.name && i.file.size === file.size)) continue; // the same file twice
        next.push({ key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`, file, category: guessDocCategory(file.name, next.map((i) => i.category)),
          problem: "", state: "ready" });
      }
      return next;
    });
    if (input.current) input.current.value = "";
  };
  const patch = (key: string, next: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...next } : i)));
  const pending = items.filter((i) => i.state !== "done");
  const duplicates = duplicateCategories(pending.map((i) => i.category));

  const uploadAll = async () => {
    if (busy) return;
    const todo = [...pending.filter((item) => item.category === "Passport"), ...pending.filter((item) => item.category !== "Passport")];
    if (!todo.length) { setError("Choose at least one file."); return; }
    if (duplicates.length) { setError(`Each type once per upload: ${duplicates.join(", ")} is chosen for more than one file.`); return; }
    setBusy(true); setError("");
    let done = 0;
    const rejections: string[] = [];
    for (const item of todo) {
      patch(item.key, { state: "uploading", problem: "" });
      try { await uploadEmployeeDocument(employeeId, item.category, item.file); patch(item.key, { state: "done" }); done += 1; }
      catch (e) {
        if (e instanceof RejectedDocumentError) {
          rejections.push(`${item.file.name}: ${e.message}`);
          setItems((list) => list.filter((entry) => entry.key !== item.key));
        } else {
          patch(item.key, { state: "failed", problem: e instanceof Error ? e.message : "The file could not be uploaded." });
        }
      }
    }
    setBusy(false);
    if (rejections.length) setError(rejections.join(" "));
    const failed = todo.length - done;
    if (done) onUploaded(failed ? `${done} uploaded; ${failed} could not be uploaded (see below).` : `${done} ${done === 1 ? "document" : "documents"} uploaded.`);
    setItems((list) => list.filter((i) => i.state !== "done"));
  };

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); if (!busy && e.dataTransfer.files.length) add(e.dataTransfer.files); };

  return (
    <div onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }} onDrop={onDrop}
      className={`rounded-lg transition-shadow ${dragging ? "ring-2 ring-primary-400 ring-offset-8 ring-offset-background-50" : ""}`} data-testid="employee-upload">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="font-heading text-base font-semibold text-foreground-950">Documents</h2>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()} icon="ri-upload-2-line" title={`PDF, JPG, PNG or Word, up to ${megabytes(EMPLOYEE_DOC_MAX_BYTES)} each. Several at once.`} data-testid="employee-upload-open">Upload</Button>
        <input ref={input} type="file" multiple accept={EMPLOYEE_DOC_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose files"
          onChange={(e) => { if (e.target.files?.length) add(e.target.files); }} data-testid="employee-files" />
      </div>

      {pending.length ? (
        <div className="mb-4">
          <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="employee-upload-list">
            {pending.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block break-all font-medium text-foreground-950">{i.file.name}</span>
                  <span className="text-xs text-foreground-500">{size(i.file.size)}</span>
                  {i.problem ? <span role="alert" className="block text-xs text-primary-700">{i.problem}</span> : null}
                  {duplicates.includes(i.category) && !i.problem ? <span className="block text-xs text-primary-700">Another file has this type too.</span> : null}
                </span>
                <div className="w-48"><Select aria-label={`Document type for ${i.file.name}`} value={i.category} disabled={busy}
                  onChange={(e) => patch(i.key, { category: e.target.value as EmployeeDocCategory })}>
                  {EMPLOYEE_DOC_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select></div>
                {i.state === "uploading" ? <span className="text-xs text-foreground-600">Uploading…</span>
                  : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setItems((list) => list.filter((x) => x.key !== i.key))} aria-label={`Remove ${i.file.name} from the list`}>Remove</Button>}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button onClick={() => void uploadAll()} disabled={busy} icon="ri-upload-2-line" data-testid="employee-upload-button">
              {busy ? "Uploading…" : `Upload ${pending.length} ${pending.length === 1 ? "file" : "files"}`}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setItems([]); setError(""); }}>Clear</Button>
          </div>
        </div>
      ) : null}
      {error ? <p role="alert" className="mb-3 text-sm text-primary-700">{error}</p> : null}
      {children}
    </div>
  );
}
