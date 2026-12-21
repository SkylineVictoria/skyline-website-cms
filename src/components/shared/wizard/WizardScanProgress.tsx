import { useRef, useState } from "react";
import type { PendingUpload, WizardDoc } from "@/pages/agency/lib/wizardConfig";
import { DOCUMENT_ACCEPT } from "../../../../supabase/functions/_shared/validation/person";

/**
 * SCAN-PROGRESS (owner 2026-12-21: "When several documents are uploaded, show a progress panel at the top of the application, e.g.
 * 'Scanning documents: 3 of 5 done'"): one row per document (file name, the kind of document, Done / Scanning / Waiting), the files that
 * could not be read in their own "Couldn't read" group with the reason and Retry / Replace file / Fill in by hand. It follows the wizard's
 * own document state (polled while a file is read), so each row changes as its file finishes, and folds to one line once all are done.
 * A failed read never blocks the form.
 */
// rule-policy: technical scan-progress 2026-12-21 owner (SCAN-PROGRESS): shows the reading of several documents; display only, no configurable value.

type RowState = "done" | "scanning" | "waiting" | "uploading" | "failed";

const stateOf = (doc: WizardDoc): RowState =>
  doc.extraction === "processing" ? "scanning" : doc.extraction === "queued" ? "waiting" : doc.extraction === "failed" ? "failed" : "done";

/** A reader error in plain words: short sentences are kept, technical ones (codes, providers, timeouts) are said simply. */
function scanFailureReason(message: string | undefined): string {
  const text = String(message ?? "").trim();
  if (!text) return "We couldn't read this file.";
  if (/time(d)?\s?out|took too long|deadline/i.test(text)) return "Reading took too long. Try again.";
  if (/password|encrypt/i.test(text)) return "The file is password-protected. Upload a copy without a password.";
  if (/too large|file size|payload/i.test(text)) return "The file is too large to read. Upload a smaller copy.";
  if (/blur|unclear|low quality|resolution|no text|unreadable/i.test(text)) return "The file is too unclear to read. Upload a clearer copy.";
  if (/not been read yet/i.test(text)) return "This file has not been read yet. Try again.";
  if (text.length > 140 || /\b[45]\d\d\b|https?:|[{}[\]]|azure|openai|provider|retry\/review|exception|stack/i.test(text)) return "We couldn't read this file.";
  return text;
}

const CHIP: Record<RowState, { text: string; icon: string; tone: string }> = {
  done: { text: "Done", icon: "ri-checkbox-circle-fill", tone: "bg-green-100 text-green-800" },
  scanning: { text: "Scanning", icon: "ri-loader-4-line animate-spin", tone: "bg-primary-100 text-primary-800" },
  waiting: { text: "Waiting", icon: "ri-time-line", tone: "bg-background-100 text-foreground-600" },
  uploading: { text: "Uploading", icon: "ri-upload-cloud-2-line animate-pulse", tone: "bg-primary-50 text-primary-700" },
  failed: { text: "Couldn't read", icon: "ri-close-circle-fill", tone: "bg-red-100 text-red-800" },
};

function Chip({ state, slow }: { state: RowState; slow?: boolean }) {
  const chip = CHIP[state];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-semibold ${chip.tone}`} data-testid="scan-progress-state">
      <i className={chip.icon} aria-hidden="true" /> {chip.text}{slow && state === "scanning" ? " (taking longer)" : ""}
    </span>
  );
}

export interface ScanProgressProps {
  docs: WizardDoc[];
  pending: PendingUpload[];
  /** The kind of document, as the wizard names it ("Passport", "English-language evidence"). */
  typeOf: (doc: { category: string }) => string;
  /** Files read slower than usual (still being read). */
  slow?: Set<string>;
  onRetry: (doc: WizardDoc) => void;
  onReplace: (doc: WizardDoc, files: File[]) => void;
  /** Leave the file and type its details on the form instead. */
  onManual: (doc: WizardDoc) => void;
}

export default function WizardScanProgress({ docs, pending, typeOf, slow, onRetry, onReplace, onManual }: ScanProgressProps) {
  const uploads = pending.filter((item) => !item.error);
  const live = uploads.length > 0 || docs.some((doc) => stateOf(doc) === "scanning" || stateOf(doc) === "waiting");
  // Shown once several files are on the application and one of them was read in this visit (or could not be read).
  const [seenLive, setSeenLive] = useState(false);
  if (live && !seenLive) setSeenLive(true);
  // Open while files are read; folded to one line once all are done (the user may open or fold it).
  const [open, setOpen] = useState<boolean | null>(null);
  const [wasLive, setWasLive] = useState(live);
  if (wasLive !== live) { setWasLive(live); setOpen(null); }
  const replaceFor = useRef<WizardDoc | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const failed = docs.filter((doc) => stateOf(doc) === "failed");
  const total = docs.length + uploads.length;
  if (total < 2 || !(live || seenLive || failed.length)) return null;
  const finished = docs.filter((doc) => stateOf(doc) === "done" || stateOf(doc) === "failed").length;
  const expanded = open ?? live;
  const rows = [...docs].filter((doc) => stateOf(doc) !== "failed")
    .sort((a, b) => ["scanning", "waiting", "done"].indexOf(stateOf(a)) - ["scanning", "waiting", "done"].indexOf(stateOf(b)));
  const heading = live
    ? `Scanning documents: ${finished} of ${total} done`
    : `All ${total} documents scanned${failed.length ? ` · ${failed.length} couldn't be read` : ""}`;
  const percent = total ? Math.round((finished / total) * 100) : 0;

  return (
    <section className="mb-4 rounded-xl border border-background-200 bg-background-50 shadow-sm" data-testid="scan-progress" aria-label="Scanning documents" aria-live="polite">
      <button type="button" onClick={() => setOpen(!expanded)} aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left">
        <i className={`${live ? "ri-scan-line text-primary-600" : failed.length ? "ri-error-warning-line text-red-700" : "ri-checkbox-circle-fill text-green-600"} text-lg leading-none`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground-950" data-testid="scan-progress-heading">{heading}</span>
          {live ? (
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-background-200" aria-hidden="true">
              <span className="block h-full rounded-full bg-primary-500 transition-[width] duration-500" style={{ width: `${percent}%` }} />
            </span>
          ) : null}
        </span>
        <span className="shrink-0 text-xs font-medium text-primary-700">{expanded ? "Hide" : "Show"}<i className={`${expanded ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} ml-0.5`} aria-hidden="true" /></span>
      </button>

      {expanded ? (
        <ul className="divide-y divide-background-100 border-t border-background-200 px-3.5" data-testid="scan-progress-rows">
          {uploads.map((item) => (
            <li key={item.key} className="flex items-center gap-2 py-2 text-xs">
              <i className="ri-file-text-line text-foreground-500" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground-900" title={item.file.name}>{item.file.name}</span>
              <span className="hidden shrink-0 text-foreground-500 sm:inline">{typeOf(item)}</span>
              <Chip state="uploading" />
            </li>
          ))}
          {rows.map((doc) => (
            <li key={doc.id} className="flex items-center gap-2 py-2 text-xs" data-testid="scan-progress-row">
              <i className="ri-file-text-line text-foreground-500" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground-900" title={doc.filename}>{doc.filename}</span>
              <span className="hidden shrink-0 text-foreground-500 sm:inline">{typeOf(doc)}{doc.extraction === "empty" ? " · no details found" : ""}</span>
              <Chip state={stateOf(doc)} slow={slow?.has(doc.id)} />
            </li>
          ))}
        </ul>
      ) : null}

      {/* A file that could not be read stays listed (also when folded) with what can be done; the form goes on either way. */}
      {failed.length ? (
        <div className="border-t border-red-100 bg-red-50/50 px-3.5 py-2.5" data-testid="scan-progress-failed">
          <p className="text-xs font-semibold text-red-800">Couldn't read ({failed.length})</p>
          <ul className="mt-1 space-y-2">
            {failed.map((doc) => (
              <li key={doc.id} className="text-xs" data-testid="scan-progress-failed-row">
                <div className="flex items-center gap-2">
                  <i className="ri-close-circle-fill text-red-600" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground-900" title={doc.filename}>{doc.filename}</span>
                  <span className="hidden shrink-0 text-foreground-500 sm:inline">{typeOf(doc)}</span>
                </div>
                <p className="ml-5 mt-0.5 text-foreground-700">{scanFailureReason(doc.error)}</p>
                <div className="ml-5 mt-1 flex flex-wrap gap-x-3 gap-y-1 font-medium">
                  <button type="button" onClick={() => onRetry(doc)} className="cursor-pointer text-primary-700 hover:underline" data-testid="scan-progress-retry"><i className="ri-restart-line" aria-hidden="true" /> Retry</button>
                  <button type="button" onClick={() => { replaceFor.current = doc; picker.current?.click(); }} className="cursor-pointer text-primary-700 hover:underline" data-testid="scan-progress-replace"><i className="ri-file-upload-line" aria-hidden="true" /> Replace file</button>
                  <button type="button" onClick={() => onManual(doc)} className="cursor-pointer text-foreground-700 hover:underline" data-testid="scan-progress-manual"><i className="ri-edit-line" aria-hidden="true" /> Fill in by hand</button>
                </div>
              </li>
            ))}
          </ul>
          <input ref={picker} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" tabIndex={-1} aria-hidden="true"
            onChange={(event) => { const doc = replaceFor.current; const files = Array.from(event.target.files ?? []); event.target.value = ""; replaceFor.current = null; if (doc && files.length) onReplace(doc, files.slice(0, 1)); }} />
        </div>
      ) : null}
    </section>
  );
}
