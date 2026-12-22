import { sizeAwareQueue } from "@/lib/uploadQueue";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { PendingUpload, WizardDoc, WizardStep } from "@/pages/agency/lib/wizardConfig";
import { DOCUMENT_ACCEPT } from "../../../../supabase/functions/_shared/validation/person";
import { expandZips, guessDocumentType } from "@/pages/agency/lib/bulkDocuments";
import DocumentReadingState from "@/components/shared/application-form/DocumentReadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";

// BULK-SCAN-LOOK: the stages a file goes through while the bulk upload works out which document it is.
// rule-policy: technical bulk-scan-look 2026-12-08 owner (BULK-SCAN-LOOK): the wording of the scan stages; no configurable value.
const SCAN_STAGES = ["Opening the file", "Reading the document", "Working out which document it is…", "Almost there…"] as const;

/**
 * BULK-DOCUMENTS (owner 2026-11-28: "upload all docs in one shot, then only the missing ones, then the card view and submit"). The
 * same screen for the student, the agent and SLIT staff (one wizard, one code): every file dropped at once, each with its document
 * type found by scanning it (document-classify; no choosing), uploaded in one go through the same checked upload as the
 * one-at-a-time steps (a file that is not what it says is refused and shown here). Then the checklist asks only for what is still
 * missing. Automatic sorting by the document reader replaces the guess once its service can be deployed.
 */
export interface BulkStep {
  step: WizardStep;
  /** Needed before the application can go on (passport, English, academic; the visa when the residency answers need it). */
  required: boolean;
  docs: WizardDoc[];
  pending: PendingUpload[];
  /** Why the last file for this document was refused (wrong document, expired passport…). */
  problem?: string;
  /** Shown instead of the document when it is met another way (English without a test result). */
  metOtherwise?: string;
}

// rule-policy: technical bulk-upload-simple 2026-12-06 owner (BULK-UPLOAD-SIMPLE): the wording of the documents asked for; which are required stays with the wizard steps.
const UPLOAD_LIST: { id: string; title: string; what: string; icon: string; optional?: boolean }[] = [
  { id: "passport", title: "Passport", what: "the photo page", icon: "ri-passport-line" },
  { id: "visa", title: "Visa copy", what: "your visa grant notice or VEVO record, if you hold an Australian visa", icon: "ri-file-shield-2-line" },
  { id: "english", title: "English test result", what: "IELTS, TOEFL, PTE or another English test", icon: "ri-translate-2" },
  { id: "academic", title: "Academic documents", what: "degree, Year 12 (12th) or college marksheets and certificates", icon: "ri-graduation-cap-line" },
  { id: "licence", title: "Driving licence (Australian or overseas)", what: "front and back; an Australian licence fills the Australian address, an overseas one the home country address", icon: "ri-roadster-line", optional: true },
  { id: "health", title: "Health insurance (OSHC)", what: "the certificate, if the student already has one; it is used again at induction", icon: "ri-heart-pulse-line", optional: true },
];

/** A file chosen in the bulk upload: scanned to find which document it is, then attached to that document automatically. */
interface Staged {
  key: string; file: File;
  /** pick: chosen by the person; find: found by "Find my documents" (only the best one per document is kept, the rest dropped quietly). */
  origin: "pick" | "find";
  /** scanning: being read; ready: its document is known; other: not a document the application asks for; unclear: not readable;
   *  notMine: someone else's document (DOCUMENT-FINDER name check); failed: the scanner is not available (the person then says what
   *  it is, the only case with a choice). */
  status: "scanning" | "ready" | "other" | "unclear" | "notMine" | "failed";
  type: string; detected?: string; nameMatch?: boolean | null;
}
type Person = { firstName: string; lastName: string };

export default function BulkDocumentUpload({ steps, onUpload, onRemove, residency, onOneByOne, locked, classify, person, slow, needed, tip, onHolding }: {
  steps: BulkStep[];
  /** STAFF-BULK-SAME (owner 2026-12-09: "pick the same UI as the student"): the documents listed on the intro, when not the student's. */
  needed?: { id: string; title: string; what: string; icon: string; optional?: boolean }[];
  /** A highlighted note under the list (e.g. what trainers upload). */
  tip?: ReactNode;
  /** BULK-SCAN-HOLD: documents the reader is taking long over (the screen stops waiting for them). */
  slow?: ReadonlySet<string>;
  onUpload: (stepId: string, files: File[], passportComing?: boolean) => void;
  onRemove: (doc: WizardDoc) => Promise<void>;
  /** The residency questions (shown once the passport is read: they decide whether a visa is needed). */
  residency?: ReactNode;
  /** Switch to one document at a time (the guided steps), e.g. for the English options without a test result. */
  onOneByOne: (stepId?: string) => void;
  locked?: boolean;
  /** Reads a file and says which document it is (the wizard step id, "" when none) and, given a person, whether it is theirs;
   *  throws when the scanner is unavailable. */
  classify: (file: File, person?: Person) => Promise<{ step: string; type: string; nameMatch?: boolean | null }>;
  /** DOCUMENT-FINDER: the student's first and last name (entered by the agent / admin, or by the student at sign-up). */
  person?: Person;
  /** BULK-SCAN-NO-CONTINUE (owner 2026-12-21: "don't allow continue while scanning is going on"): true while files are scanned,
   *  uploaded or read, so the wizard holds its Continue / Next button. */
  onHolding?: (holding: boolean) => void;
}) {
  const [staged, setStaged] = useState<Staged[]>([]);
  // BULK-SCAN-HOLD: the chosen files by name, so a document being read keeps its page picture on its card.
  const picked = useRef(new Map<string, File>());
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const known = new Set(steps.map((s) => s.step.id as string));
  const update = (key: string, patch: Partial<Staged>) => setStaged((prev) => prev.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const named = person && person.firstName.trim() && person.lastName.trim() ? person : undefined;
  const [zipProblems, setZipProblems] = useState<string[]>([]);
  // rule-policy: technical bulk-zip 2026-12-18 owner (BULK-ZIP): chosen files, ZIPs unpacked first, are scanned as before; no configurable value.
  const stage = async (chosen: FileList | File[] | null, origin: Staged["origin"] = "pick") => {
    if (!chosen?.length) return;
    // BULK-ZIP: the documents inside a ZIP are read one by one, like files chosen together.
    const { files, problems } = await expandZips(Array.from(chosen));
    setZipProblems(problems);
    if (!files.length) return;
    const added: Staged[] = Array.from(files).map((file) => ({ key: crypto.randomUUID(), file, origin, status: "scanning", type: "" }));
    for (const item of added) picked.current.set(item.file.name, item.file);
    setStaged((prev) => [...prev, ...added]);
    // Three small files at a time, so a big batch does not flood the scanner; a big file (3 MB or more) is scanned alone
    // (UPLOAD-ONE-BIG: several big files at once ran the server out of CPU time and all of them failed).
    const queue = [...added];
    const scan = sizeAwareQueue(3);
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const file = item.file;
        try {
          const found = await scan(file.size, () => classify(file, named));
          if (found.type === "Unclear") update(item.key, { status: "unclear", detected: found.type });
          else if (found.nameMatch === false) update(item.key, { status: "notMine", detected: found.type, nameMatch: false });
          else if (found.step && known.has(found.step)) update(item.key, { status: "ready", type: found.step, detected: found.type, nameMatch: found.nameMatch });
          else update(item.key, { status: "other", detected: found.type });
        } catch {
          const guess = guessDocumentType(item.file.name);
          // A found file the scanner could not read is dropped (it was never chosen); a chosen one asks what it is.
          update(item.key, origin === "find" ? { status: "unclear" } : { status: "failed", type: known.has(guess) ? guess : "" });
        }
      }
    };
    void Promise.all([worker(), worker(), worker()]);
  };

  // Once every file is scanned, the ones that were recognised are attached at once (the passport first: the others are checked against
  // it). Per document the best file goes: the student's name confirmed first, then the newest.
  const scanning = staged.some((item) => item.status === "scanning");
  useEffect(() => {
    if (scanning || locked) return;
    if (staged.some((item) => item.status === "failed" && !item.type)) return;
    const go = staged.filter((item) => (item.status === "ready" || item.status === "failed") && item.type);
    const fromFind = staged.some((item) => item.origin === "find");
    if (!go.length && !fromFind) return;
    const byType = new Map<string, Staged[]>();
    for (const item of go) byType.set(item.type, [...(byType.get(item.type) ?? []), item]);
    const passportComing = byType.has("passport");
    for (const [type, items] of [...byType].sort(([a], [b]) => (a === "passport" ? -1 : b === "passport" ? 1 : 0))) {
      const target = steps.find((s) => s.step.id === type);
      if (!target) continue;
      const best = [...items].sort((a, b) => (a.nameMatch === true ? 0 : 1) - (b.nameMatch === true ? 0 : 1) || b.file.lastModified - a.file.lastModified);
      // A found document the application already has is left as it is; chosen files always go (a single document keeps the best one).
      const pick = items.every((item) => item.origin === "find") && target.docs.length && !target.step.multiple ? []
        : target.step.multiple ? best.slice(0, items.every((item) => item.origin === "find") ? 5 : best.length) : best.slice(0, 1);
      if (pick.length) onUpload(type, pick.map((item) => item.file), passportComing);
    }
    // What was sent goes; so does everything a search found that is not attached (it was never chosen by the student).
    const sent = new Set(go.map((item) => item.key));
    setStaged((prev) => prev.filter((item) => !sent.has(item.key) && item.origin !== "find"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the scanning of a batch finishes
  }, [scanning, staged.length, staged.map((item) => item.status + item.type).join()]);
  // BULK-SCAN-HOLD (owner, 2026-12-08: "hold this screen and hide the uploading things below until all are uploaded; don't add clutter"):
  // while files are scanned or uploaded, only their reading cards show; the checklist and the residency question come back after.
  // rule-policy: technical bulk-scan-hold 2026-12-08 owner (BULK-SCAN-HOLD): while files are scanned and uploaded only their reading cards show; layout only, no configurable value.
  const uploading = steps.flatMap((s) => s.pending.filter((p) => !p.error));
  // ...and read: the screen holds until every uploaded document is read (or the reader is slow over it).
  const readingDocs = steps.flatMap((s) => s.docs.filter((d) => (d.extraction === "queued" || d.extraction === "processing") && !slow?.has(d.id)));
  const holding = scanning || uploading.length > 0 || readingDocs.length > 0;
  useEffect(() => { onHolding?.(holding); }, [holding, onHolding]);
  useEffect(() => () => onHolding?.(false), [onHolding]);
  // rule-policy: technical bulk-zip 2026-12-18 owner (BULK-ZIP): dropped files, ZIPs included, go through the same scan; no configurable value.
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); void stage(event.dataTransfer.files); };
  const titleOf = (id: string) => steps.find((s) => s.step.id === id)?.step.title ?? id;
  // rule-policy: technical bulk-upload-simple 2026-12-06 owner (BULK-UPLOAD-SIMPLE): the checklist shows once a file is chosen or attached; no configurable value.
  const started = staged.length > 0 || steps.some((s) => s.docs.length > 0 || s.pending.length > 0);

  // BULK-UPLOAD-CLEAN (owner, 2026-12-08: "UI seems clutter; once we upload docs only show what is missing to upload again; clean design"):
  // before anything is uploaded, the list of what to upload and one button; after, only what is still missing (big), the optional ones
  // (one quiet line) and the uploaded ones folded into one line of chips; "Upload more files" stays a small button.
  // rule-policy: technical bulk-upload-clean 2026-12-08 owner (BULK-UPLOAD-CLEAN): layout only; which documents are required stays with the wizard steps; no configurable value.
  const rows = steps.map((s) => {
    const reading = s.pending.some((p) => !p.error) || s.docs.some((d) => d.extraction === "queued" || d.extraction === "processing");
    const have = s.docs.length > 0 || !!s.metOtherwise;
    const state: "reading" | "done" | "missing" | "optional" = reading ? "reading" : have ? "done" : s.required ? "missing" : "optional";
    return { s, state };
  });
  const todo = rows.filter((r) => r.state === "missing" || r.state === "reading" || (r.state !== "done" && (r.s.problem || r.s.pending.some((p) => p.error))));
  const optional = rows.filter((r) => r.state === "optional" && !todo.includes(r));
  const done = rows.filter((r) => r.state === "done" && !todo.includes(r));
  const uploadButton = (s: (typeof steps)[number], label: string, strong = false) => (
    <label className={`cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold ${strong ? "bg-primary-600 text-white hover:bg-primary-700" : "border border-background-300 bg-white text-primary-700 hover:bg-background-100"} ${locked ? "pointer-events-none opacity-50" : ""}`}>
      <i className="ri-upload-2-line mr-1" aria-hidden="true" />{label}
      <input type="file" className="hidden" multiple={s.step.multiple} accept={DOCUMENT_ACCEPT} disabled={locked} data-testid={`bulk-missing-${s.step.id}`}
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onUpload(s.step.id, files); }} />
    </label>
  );
  const fileInput = <input ref={input} type="file" multiple accept={`${DOCUMENT_ACCEPT},.zip,application/zip,application/x-zip-compressed`} className="hidden" data-testid="bulk-files"
    onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void stage(files); }} />;

  return (
    <div className={`space-y-4 ${dragging ? "rounded-xl ring-2 ring-primary-400" : ""}`} data-testid="bulk-documents"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
      {!started ? (
        // rule-policy: technical bulk-upload-simple 2026-12-06 owner (BULK-UPLOAD-SIMPLE): the documents asked for, one upload button; no configurable value.
        // BULK-LOOK (owner 2026-12-21: "fix wizard also so it doesnt look boring and ask upload all"): a header, one card per document
        // with its icon and Required / Optional chip, three steps, and a large drop zone for everything at once.
        <div className="overflow-hidden rounded-2xl border border-primary-100 bg-white shadow-sm" data-testid="bulk-intro">
          <div className="flex items-start gap-3 bg-gradient-to-r from-primary-50 via-white to-amber-50 px-4 py-4 sm:px-5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm"><i className="ri-folder-upload-line text-xl" aria-hidden="true" /></span>
            <div>
              <h2 className="text-lg font-semibold text-foreground-950">Upload all your documents at once</h2>
              <p className="mt-0.5 text-sm text-foreground-600">Pick every file together (or one ZIP). We read each one and put it in the right place for you.</p>
            </div>
          </div>
          <div className="space-y-4 p-4 sm:p-5">
            <ol className="grid gap-2 sm:grid-cols-3" aria-label="How it works">
              {[["ri-stack-line", "Pick all your files"], ["ri-magic-line", "We read and sort them"], ["ri-checkbox-circle-line", "You check the details"]].map(([icon, text], n) => (
                <li key={text} className="flex items-center gap-2 rounded-lg bg-background-50 px-3 py-2 text-xs font-semibold text-foreground-800">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700">{n + 1}</span>
                  <i className={`${icon} text-primary-600`} aria-hidden="true" />{text}</li>
              ))}
            </ol>
            <ul className="grid gap-2 sm:grid-cols-2" data-testid="bulk-needed">
              {(needed ?? UPLOAD_LIST.filter((item) => known.has(item.id))).map((item) => (
                <li key={item.id} className={`flex gap-3 rounded-xl border p-3 ${item.optional ? "border-background-200 bg-white" : "border-primary-200 bg-primary-50/40"}`}>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${item.optional ? "bg-background-100 text-foreground-600" : "bg-primary-100 text-primary-700"}`}><i className={`${item.icon} text-lg`} aria-hidden="true" /></span>
                  <span className="min-w-0 text-sm text-foreground-700">
                    <span className="flex flex-wrap items-center gap-1.5"><strong className="font-semibold text-foreground-950">{item.title}</strong>
                      {/* // rule-policy: technical bulk-look 2026-12-21 owner (BULK-LOOK): styling only; no configurable value. */}
                      <span className={`rounded-full px-1.5 text-2xs font-semibold ${item.optional ? "bg-background-100 text-foreground-600" : "bg-primary-600 text-white"}`}>{item.optional ? "Optional" : "Required"}</span></span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-foreground-600">{item.what}</span>
                  </span>
                </li>
              ))}
            </ul>
            {tip ? <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-testid="bulk-tip"><i className="ri-lightbulb-flash-line mt-0.5 text-amber-600" aria-hidden="true" /><div>{tip}</div></div> : null}
            {/* // rule-policy: technical bulk-look 2026-12-21 owner (BULK-LOOK): styling only; no configurable value. */}
            <div className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? "border-primary-500 bg-primary-50" : "border-primary-200 bg-gradient-to-b from-white to-primary-50/40"}`}>
              <i className="ri-upload-cloud-2-line text-4xl text-primary-500" aria-hidden="true" />
              <p className="mt-1 text-sm font-semibold text-foreground-900">Drop all your files here</p>
              <p className="mb-3 text-xs text-foreground-500">or</p>
              <button type="button" disabled={locked} onClick={() => input.current?.click()} data-testid="bulk-choose"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 disabled:opacity-50 sm:w-auto">
                <i className="ri-upload-cloud-2-line text-lg" aria-hidden="true" /> Upload all documents</button>
              {fileInput}
              <p className="mt-3 text-2xs text-foreground-500">Clear photos or scans: PDF, JPG or PNG, up to 10 MB each, or a ZIP of them.</p>
            </div>
          </div>
        </div>
      ) : null}

      {zipProblems.length ? (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="bulk-zip-problems">
          {zipProblems.map((line) => <p key={line}>{line}</p>)}
        </div>
      ) : null}
      {staged.some((x) => x.origin === "pick") ? (
        <section className="space-y-2 rounded-lg border border-background-300 p-3" data-testid="bulk-staged">
          <p className="text-sm font-semibold">{staged.some((x) => x.origin === "pick" && x.status === "scanning") ? `Scanning ${staged.filter((x) => x.origin === "pick" && x.status === "scanning").length} of ${staged.filter((x) => x.origin === "pick").length} file${staged.filter((x) => x.origin === "pick").length === 1 ? "" : "s"} to see which document each one is…` : "These files were not attached:"}</p>
          {/* BULK-SCAN-LOOK (owner, 2026-12-08: "show proper passport scanning, like the single document scanner"): each file being scanned
              shows the single upload's reading card (its page, the scan line, the stages, the progress bar). */}
          {/* // rule-policy: technical bulk-scan-look 2026-12-08 owner (BULK-SCAN-LOOK): files being scanned in the bulk upload show the same reading card as the single upload; layout only, no configurable value. */}
          {staged.some((x) => x.origin === "pick" && x.status === "scanning") ? <div className="grid gap-2 sm:grid-cols-2" data-testid="bulk-scanning">
            {/* // rule-policy: technical bulk-scan-look 2026-12-08 owner (BULK-SCAN-LOOK): files being scanned show the reading card; layout only, no configurable value. */ staged.filter((x) => x.origin === "pick" && x.status === "scanning").map((item) => (
              <DocumentReadingState key={item.key} filename={item.file.name} file={item.file} phase="processing" stages={SCAN_STAGES} />))}
          </div> : null}
          {/* // rule-policy: technical bulk-scan-look 2026-12-08 owner (BULK-SCAN-LOOK): files being scanned show the reading card; layout only, no configurable value. */ staged.filter((x) => x.origin === "pick").map((item, index) => item.status === "scanning" ? <span key={item.key} hidden data-testid={`bulk-file-${index}`} data-status={item.status} /> : (
            <div key={item.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`bulk-file-${index}`} data-status={item.status}>
              <i className={/* // rule-policy: technical bulk-scan-look 2026-12-08 owner (BULK-SCAN-LOOK): the row of a file no longer being scanned; layout only, no configurable value. */ item.status === "ready" ? "ri-checkbox-circle-fill text-emerald-600" : "ri-error-warning-line text-amber-700"} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate" title={item.file.name}>{item.file.name}</span>
              <span className="text-xs text-foreground-600">
                {/* // rule-policy: technical bulk-scan-look 2026-12-08 owner (BULK-SCAN-LOOK): the row of a file no longer being scanned; layout only, no configurable value. */ item.status === "ready" ? titleOf(item.type)
                  : item.status === "other" ? "Not one of the documents this application needs"
                  : item.status === "unclear" ? "Could not be read clearly. Upload a clearer, complete copy"
                  : item.status === "notMine" ? `This seems to be someone else's document${named ? ` (not ${named.firstName} ${named.lastName})` : ""}: not attached`
                  : "Scanning is unavailable: what is it?"}
              </span>
              {item.status === "failed" ? (
                <SearchableSelect value={item.type} data-testid={`bulk-type-${index}`} aria-label={`Document type of ${item.file.name}`}
                  onChange={(e) => update(item.key, { type: e.target.value })}
                  className={`rounded-md border px-2 py-1.5 text-sm ${item.type ? "border-background-300" : "border-red-400 bg-red-50"}`}>
                  <option value="">Choose the type…</option>
                  {steps.map((s) => <option key={s.step.id} value={s.step.id}>{s.step.title}</option>)}
                </SearchableSelect>
              ) : null}
              <button type="button" onClick={() => setStaged((prev) => prev.filter((x) => x.key !== item.key))} aria-label={`Remove ${item.file.name}`}
                className="rounded p-1 text-foreground-500 hover:bg-background-200"><i className="ri-close-line" aria-hidden="true" /></button>
            </div>
          ))}
        </section>
      ) : null}

      {/* // rule-policy: technical bulk-scan-hold 2026-12-08 owner (BULK-SCAN-HOLD): while files are scanned and uploaded only their reading cards show; layout only, no configurable value. */}
      {!scanning && (uploading.length || readingDocs.length) ? <section className="space-y-2 rounded-lg border border-background-300 p-3" data-testid="bulk-uploading">
        <p className="text-sm font-semibold">Reading {uploading.length + readingDocs.length} document{uploading.length + readingDocs.length === 1 ? "" : "s"}…</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {uploading.map((p) => <DocumentReadingState key={p.key} filename={p.file.name} file={p.file} phase="uploading" />)}
          {/* // rule-policy: technical bulk-scan-hold 2026-12-08 owner (BULK-SCAN-HOLD): while files are scanned, uploaded and read only their reading cards show; layout only, no configurable value. */}
          {readingDocs.map((d) => <DocumentReadingState key={d.id} filename={d.filename} file={picked.current.get(d.filename)} phase={d.extraction as "queued" | "processing"} />)}
        </div>
      </section> : null}
      {started && !holding ? <section className="space-y-3" data-testid="bulk-checklist">
        {todo.length ? <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground-900">Still to upload <span className="font-normal text-foreground-500">({todo.length})</span></h3>
          {todo.map(({ s, state }) => (
            <div key={s.step.id} className={`rounded-lg border p-3 text-sm ${state === "reading" ? "border-primary-200 bg-primary-50" : "border-amber-300 bg-amber-50"}`} data-testid={`bulk-item-${s.step.id}`} data-state={state}>
              <div className="flex flex-wrap items-center gap-2">
                <i className={state === "reading" ? "ri-loader-4-line animate-spin text-primary-600" : "ri-error-warning-line text-amber-700"} aria-hidden="true" />
                <span className="font-semibold text-foreground-900">{s.step.title}</span>
                <span className="text-xs text-foreground-600">{state === "reading" ? "Uploading and reading…" : state === "optional" ? "Optional" : "Required"}</span>
                <span className="flex-1" />
                {state !== "reading" ? uploadButton(s, `Upload ${s.step.noun}`, true) : null}
              </div>
              {s.problem ? <p role="alert" className="mt-1 text-xs text-red-700">{s.problem}</p> : null}
              {s.pending.filter((p) => p.error).map((p) => <p key={p.key} role="alert" className="mt-1 text-xs text-red-700">{p.file.name}: {p.error}</p>)}
              {s.step.id === "english" && state === "missing" ? (
                <button type="button" onClick={() => onOneByOne("english")} className="mt-1 text-xs font-semibold text-primary-700 underline" data-testid="bulk-english-other">
                  No English test result? See the other ways to meet it
                </button>
              ) : null}
            </div>
          ))}
        </div> : <p className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800" data-testid="bulk-all-in">
          <i className="ri-checkbox-circle-fill" aria-hidden="true" />Every required document is uploaded.</p>}

        {optional.length ? <div className="flex flex-wrap items-center gap-2 text-sm text-foreground-700">
          <span className="text-xs font-semibold uppercase text-foreground-500">Optional</span>
          {optional.map(({ s, state }) => <span key={s.step.id} className="flex items-center gap-2" data-testid={`bulk-item-${s.step.id}`} data-state={state}>
            {s.step.title}{uploadButton(s, "Upload")}</span>)}
        </div> : null}

        {done.length ? <div className="rounded-lg border border-background-200 bg-background-50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 font-semibold uppercase text-foreground-500">Uploaded</span>
            {done.map(({ s, state }) => (
              <span key={s.step.id} className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white py-0.5 pl-2 pr-1 text-foreground-800" data-testid={`bulk-item-${s.step.id}`} data-state={state}
                title={s.metOtherwise ?? s.docs.map((d) => d.filename).join(", ")}>
                <i className="ri-checkbox-circle-fill text-emerald-600" aria-hidden="true" />{s.step.title}{s.docs.length > 1 ? ` (${s.docs.length})` : ""}
                {s.docs.map((d) => <button key={d.id} type="button" disabled={locked} onClick={() => void onRemove(d)} aria-label={`Remove ${d.filename}`} title={`Remove ${d.filename}`}
                  className="rounded-full p-0.5 text-foreground-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"><i className="ri-close-line" aria-hidden="true" /></button>)}
              </span>
            ))}
            <span className="flex-1" />
            {done.filter(({ s }) => s.step.multiple).map(({ s }) => <span key={`more-${s.step.id}`}>{uploadButton(s, `Add another ${s.step.noun}`)}</span>)}
          </div>
        </div> : null}

        <div className="flex items-center gap-2">
          <button type="button" disabled={locked} onClick={() => input.current?.click()} data-testid="bulk-choose"
            className="inline-flex items-center gap-1.5 rounded-md border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50">
            <i className="ri-upload-cloud-2-line" aria-hidden="true" /> Upload more files</button>
          {fileInput}
          <span className="text-2xs text-foreground-500">or drop them here; each file is read and put in the right place.</span>
        </div>
      </section> : null}

      {residency && !holding ? <section className="rounded-lg border border-background-300 p-3">{residency}</section> : null}

    </div>
  );
}

/** The first choice on the documents: all at once, or one at a time (the guided steps). */
export function DocumentModeChoice({ onBulk, onSteps, health }: { onBulk: () => void; onSteps: () => void; health?: boolean }) {
  const card = (title: string, sub: string, icon: string, onClick: () => void, testId: string, recommended = false) => (
    <button type="button" onClick={onClick} data-testid={testId}
      className="flex flex-1 flex-col items-start gap-2 rounded-xl border border-background-300 bg-white p-5 text-left transition-colors hover:border-primary-500 hover:bg-primary-50">
      <span className="flex items-center gap-2"><i className={`${icon} text-2xl text-primary-600`} aria-hidden="true" />
        <span className="text-base font-semibold text-foreground-950">{title}</span>
        {recommended ? <span className="rounded-full bg-primary-100 px-2 py-0.5 text-2xs font-semibold uppercase text-primary-800">Fastest</span> : null}</span>
      <span className="text-sm text-foreground-600">{sub}</span>
    </button>
  );
  return (
    <div className="space-y-4" data-testid="document-mode">
      <div>
        <h2 className="text-lg font-semibold text-foreground-950">How would you like to add the documents?</h2>
        <p className="mt-1 text-sm text-foreground-600">We need the passport, the visa (if any), the English test result and the academic documents. Optional: a driving licence (Australian or overseas){health ? " and the health insurance (OSHC) certificate" : ""}.</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        {card("Upload all at once", "Select every file together. We ask only for what is missing, then you check the details on one page and submit.", "ri-stack-line", onBulk, "doc-mode-bulk", true)}
        {card("One document at a time", "A guided screen for each document and question.", "ri-list-ordered", onSteps, "doc-mode-steps")}
      </div>
    </div>
  );
}
