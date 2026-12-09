import { useEffect, useRef, useState } from "react";
import type { DocumentAdapter } from "@/components/shared/wizard/DocumentWizard";
import type { DocumentKind } from "@/lib/documentChecklist";
import { guessDocumentType } from "@/pages/agency/lib/bulkDocuments";

// STAFF-UPLOAD-ALL (owner 2026-12-09: "show as upload all like the student, and take all the info from the documents the same as the
// student"): one drop zone for every document at once, as on the student's bulk screen. Each file goes to the document it is
// (its name first, as the student's bulk upload guesses, then the next document still missing); the upload itself checks that the
// file is that document ("This does not look like the document type you chose") and reads it, which fills the details as before.
// rule-policy: technical staff-upload-all 2026-12-09 owner (STAFF-UPLOAD-ALL): where each dropped file goes; the server checks and reads it. No configurable value.
const GUESS_CATEGORY: Record<string, string> = { passport: "Passport", visa: "Visa", licence: "Driving Licence", english: "English", academic: "Academic" };
const EXTRA = (name: string): string => {
  const n = name.toLowerCase();
  if (/cheque|check|bank ?letter/.test(n)) return "Void Cheque";
  if (/insurance|oshc|health|medicare/.test(n)) return "Health Insurance";
  return "";
};
const ACCEPT = "application/pdf,image/jpeg,image/png";

interface Row { key: string; name: string; label: string; state: "uploading" | "done" | "failed"; message?: string }

export default function UploadAllDocuments({ kinds, documents, adapter, onUploading }: {
  kinds: readonly DocumentKind[]; documents: readonly { category: string }[]; adapter: DocumentAdapter; onUploading: (busy: boolean) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = rows.some((r) => r.state === "uploading");
  useEffect(() => { onUploading(busy); }, [busy, onUploading]);

  const place = (files: File[]) => {
    const taken = new Set(documents.map((d) => d.category));
    const order = [...kinds.filter((k) => k.required), ...kinds.filter((k) => !k.required)];
    const plan: Array<{ file: File; kind: DocumentKind | null }> = [];
    for (const file of files) {
      const guessed = GUESS_CATEGORY[guessDocumentType(file.name)] || EXTRA(file.name);
      let kind = kinds.find((k) => k.category === guessed && (k.multiple || !taken.has(k.category))) ?? null;
      if (!kind) kind = order.find((k) => !taken.has(k.category)) ?? null;
      if (kind) taken.add(kind.category);
      plan.push({ file, kind });
    }
    return plan;
  };

  const add = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    for (const { file, kind } of place(files)) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      if (!kind) { setRows((r) => [...r, { key, name: file.name, label: "Not needed", state: "failed", message: "Every document is already uploaded. Replace one below if this is a newer copy." }]); continue; }
      setRows((r) => [...r, { key, name: file.name, label: kind.label, state: "uploading" }]);
      adapter.upload(kind, file, null).then(
        () => setRows((r) => r.map((x) => (x.key === key ? { ...x, state: "done" } : x))),
        (e: unknown) => setRows((r) => r.map((x) => (x.key === key ? { ...x, state: "failed", message: e instanceof Error ? e.message : "The upload failed." } : x))),
      );
    }
    if (input.current) input.current.value = "";
  };

  return (
    <div className="space-y-2" data-testid="staff-upload-all">
      <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${over ? "border-primary-500 bg-primary-50" : "border-primary-200 bg-primary-50/40 hover:border-primary-400"}`}>
        <i className="ri-upload-cloud-2-line text-3xl text-primary-600" aria-hidden="true" />
        <span className="font-heading text-base font-semibold text-foreground-950">Upload all your documents</span>
        <span className="text-sm text-foreground-700">Drop them here or choose several at once. We sort and read each one and fill in your details.</span>
        <span className="text-xs text-foreground-500">PDF, JPG or PNG · up to 10 MB each</span>
        <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" onChange={(e) => add(e.target.files)} data-testid="staff-upload-all-input" />
      </label>
      {rows.length ? (
        <ul className="divide-y divide-background-200 rounded-md border border-background-200 bg-white text-sm">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 truncate"><strong className="text-foreground-900">{r.label}</strong> <span className="text-foreground-500">· {r.name}</span></span>
              <span className={`text-xs font-semibold ${r.state === "failed" ? "text-primary-700" : r.state === "done" ? "text-accent-800" : "text-foreground-600"}`}>
                {r.state === "uploading" ? <><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Uploading…</> : r.state === "done" ? "Uploaded, reading…" : r.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
