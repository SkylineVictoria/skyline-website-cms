import { sizeAwareQueue } from "@/lib/uploadQueue";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { PendingUpload, WizardDoc, WizardStep } from "@/pages/agency/lib/wizardConfig";
import { DOCUMENT_ACCEPT } from "../../../../supabase/functions/_shared/validation/person";
import { expandZips, guessDocumentType } from "@/pages/agency/lib/bulkDocuments";
import DocumentReadingState from "@/components/shared/application-form/DocumentReadingState";
import { scanReadValues, scanShownValue } from "@/components/shared/wizard/scanValues";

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
  /** SCAN-WAIT-SHOWN: files for this document waiting for the passport to be read first. */
  waiting?: File[];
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
   *  notMine: someone else's document (DOCUMENT-FINDER name check); failed: the scanner did not answer and the file name does not say
   *  what it is (it can be scanned again; never a choice of type, SCAN-NAME-GUESS). */
  status: "scanning" | "ready" | "other" | "unclear" | "notMine" | "failed";
  type: string; detected?: string; nameMatch?: boolean | null;
}
type Person = { firstName: string; lastName: string };

export default function BulkDocumentUpload({ steps, onUpload, onRemove, residency, onOneByOne, locked, classify, person, slow, needed, tip, onHolding, fieldLabel }: {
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
  /** SCAN-FIELDS-SHOWN: the form's label of a value read from a document (values without one are not listed). */
  fieldLabel?: (key: string) => string | undefined;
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
  // UPLOAD-ALL-HOLDS-CARDS (owner 2026-12-25: "once upload all it should not allow"): after Upload all documents, the cards only show each
  // document's state; more files go through Upload all documents again.
  const [usedAll, setUsedAll] = useState(false);
  // SCAN-LIMIT-CLEAR: the hourly scan limit was reached (said once above the files, not on each file).
  // rule-policy: technical scan-name-guess 2026-12-25 owner (SCAN-NAME-GUESS): the hourly limit is shown once; no configurable value.
  const [limited, setLimited] = useState(false);
  // rule-policy: technical bulk-zip 2026-12-18 owner (BULK-ZIP): chosen files, ZIPs unpacked first, are scanned as before; no configurable value.
  const stage = async (chosen: FileList | File[] | null, origin: Staged["origin"] = "pick") => {
    if (!chosen?.length) return;
    if (origin === "pick") setUsedAll(true);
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
          // SCAN-NAME-GUESS: a scan that fails for any reason but the hourly limit is tried once more before falling back.
          const once = () => scan(file.size, () => classify(file, named));
          const found = await once().catch(async (e: { limited?: boolean }) => {
            if (e?.limited) throw e;
            await new Promise((r) => setTimeout(r, 1500));
            return once();
          });
          if (found.type === "Unclear") update(item.key, { status: "unclear", detected: found.type });
          else if (found.nameMatch === false) update(item.key, { status: "notMine", detected: found.type, nameMatch: false });
          else if (found.step && known.has(found.step)) update(item.key, { status: "ready", type: found.step, detected: found.type, nameMatch: found.nameMatch });
          // the document it is (found.step) is kept: if that document joins the list later (the visa, once the residency answers need it), the file goes to it
          // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value.
          else update(item.key, { status: "other", detected: found.type, type: found.step || "" });
        } catch (e) {
          // rule-policy: technical scan-name-guess 2026-12-25 owner (SCAN-NAME-GUESS): the hourly limit is shown once; no configurable value.
          if ((e as { limited?: boolean })?.limited) setLimited(true);
          const guess = guessDocumentType(item.file.name);
          // SCAN-NAME-GUESS (owner 2026-12-25: "dont want user to see this"): when the scanner cannot answer, the file goes where its
          // name says (the upload still checks the file); a found file is dropped; only a name that says nothing waits to be scanned again.
          // rule-policy: technical scan-name-guess 2026-12-25 owner (SCAN-NAME-GUESS): a file the scanner cannot read goes where its name says; no configurable value.
          update(item.key, origin === "find" ? { status: "unclear" } : known.has(guess) ? { status: "ready", type: guess } : { status: "failed", type: "" });
        }
      }
    };
    void Promise.all([worker(), worker(), worker()]);
  };

  // VISA-MULTIPLE: a file read as a document that was not on the list yet goes to it as soon as it is.
  // rule-policy: technical visa-multiple 2026-12-25 owner (VISA-MULTIPLE): a recognised file is attached once its document is asked for; no configurable value.
  const knownKey = [...known].sort().join();
  useEffect(() => {
    // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value.
    if (staged.some((item) => item.status === "other" && item.type && known.has(item.type)))
      setStaged((prev) => prev.map((item) => (item.status === "other" && item.type && known.has(item.type) ? { ...item, status: "ready" } : item)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the list of documents changes
  }, [knownKey]);
  // Once every file is scanned, the ones that were recognised are attached at once (the passport first: the others are checked against
  // it). Per document the best file goes: the student's name confirmed first, then the newest.
  const scanning = staged.some((item) => item.status === "scanning");
  useEffect(() => {
    if (scanning || locked) return;
    // rule-policy: technical scan-name-guess 2026-12-25 owner (SCAN-NAME-GUESS): files known by scan or name are attached; no configurable value.
    const go = staged.filter((item) => item.status === "ready" && item.type);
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
  // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value.
  const picks = staged.filter((x) => x.origin === "pick");
  const scanningCount = picks.filter((x) => x.status === "scanning").length;
  // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value.
  const notAttached = picks.map((item, index) => ({ item, index })).filter(({ item }) => item.status !== "scanning" && item.status !== "ready");
  const fileInput = <input ref={input} type="file" multiple accept={`${DOCUMENT_ACCEPT},.zip,application/zip,application/x-zip-compressed`} className="hidden" data-testid="bulk-files"
    onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void stage(files); }} />;

  return (
    <div className={`space-y-4 ${dragging ? "rounded-xl ring-2 ring-primary-400" : ""}`} data-testid="bulk-documents"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
      {(
        // rule-policy: technical bulk-upload-simple 2026-12-06 owner (BULK-UPLOAD-SIMPLE): the documents asked for, one upload button; no configurable value.
        // BULK-LOOK (owner 2026-12-21: "fix wizard also so it doesnt look boring and ask upload all"): a header, one card per document
        // with its icon and Required / Optional chip, three steps, and a large drop zone for everything at once.
        <div className="overflow-hidden rounded-2xl border border-primary-100 bg-white shadow-sm" data-testid="bulk-intro">
          {!started ? <div className="flex items-start gap-3 bg-gradient-to-r from-primary-50 via-white to-amber-50 px-4 py-4 sm:px-5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm"><i className="ri-folder-upload-line text-xl" aria-hidden="true" /></span>
            <div>
              <h2 className="text-lg font-semibold text-foreground-950">Upload all your documents at once</h2>
              <p className="mt-0.5 text-sm text-foreground-600">Click a document to upload just that one, or pick every file together (or one ZIP): we read each one and put it in the right place for you.</p>
            </div>
          </div> : null}
          <div className="space-y-4 p-4 sm:p-5">
            {started ? null : <ol className="grid gap-2 sm:grid-cols-3" aria-label="How it works">
              {[["ri-stack-line", "Pick all your files"], ["ri-magic-line", "We read and sort them"], ["ri-checkbox-circle-line", "You check the details"]].map(([icon, text], n) => (
                <li key={text} className="flex items-center gap-2 rounded-lg bg-background-50 px-3 py-2 text-xs font-semibold text-foreground-800">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700">{n + 1}</span>
                  <i className={`${icon} text-primary-600`} aria-hidden="true" />{text}</li>
              ))}
            </ol>}
            {started && !holding ? (todo.some((r) => r.state === "missing") ? null : <p className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800" data-testid="bulk-all-in">
              {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
              <i className="ri-checkbox-circle-fill" aria-hidden="true" />Every required document is uploaded.</p>) : null}
            <ul className="grid gap-2 sm:grid-cols-2" data-testid="bulk-needed">
              {/* // rule-policy: technical visa-optional-badge 2026-12-25 owner (VISA-MULTIPLE): Required / Optional follows the wizard's own rule (the visa is required only as PR evidence); no configurable value. */}
              {(needed ?? [...UPLOAD_LIST.filter((item) => known.has(item.id)).map((item) => ({ ...item, optional: item.optional || steps.some((x) => x.step.id === item.id && !x.required) })),
                // every other document of the application gets its card too (it is no longer listed anywhere else on the page)
                ...steps.filter((x) => !UPLOAD_LIST.some((u) => u.id === x.step.id)).map((x) => ({ id: x.step.id as string, title: x.step.title, what: x.step.subtitle, icon: x.step.icon, optional: !x.required }))]).map((item) => (
                // DOCS-ONE-PAGE (owner 2026-12-25: "dont open new screen if user is uploading one doc at time"): each card uploads that one
                // document and shows its own progress (uploading and reading, uploaded with Remove, or what is wrong); the page stays as it is.
                // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout only; which documents are required stays with the wizard steps; no configurable value.
                <DocumentCard key={item.id} item={item} row={rows.find((r) => r.s.step.id === item.id)} fileOf={(name) => picked.current.get(name)} slow={slow} locked={locked} sorting={usedAll} scanning={scanningCount > 0} fieldLabel={fieldLabel} found={picks.filter((x) => x.status === "ready" && x.type === item.id).map((x) => x.file.name)} onUpload={onUpload} onRemove={onRemove} onOneByOne={onOneByOne} />
              ))}
            </ul>
            {tip ? <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-testid="bulk-tip"><i className="ri-lightbulb-flash-line mt-0.5 text-amber-600" aria-hidden="true" /><div>{tip}</div></div> : null}
            {/* // rule-policy: technical bulk-look 2026-12-21 owner (BULK-LOOK): styling only; no configurable value. */}
            <div className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? "border-primary-500 bg-primary-50" : "border-primary-200 bg-gradient-to-b from-white to-primary-50/40"}`}>
              <i className="ri-upload-cloud-2-line text-4xl text-primary-500" aria-hidden="true" />
              <p className="mt-1 text-sm font-semibold text-foreground-900">Drop all your files here</p>
              <p className="mb-3 text-xs text-foreground-500">or</p>
              <button type="button" disabled={locked || scanningCount > 0} onClick={() => input.current?.click()} data-testid="bulk-choose"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 disabled:opacity-50 sm:w-auto">
                <i className="ri-upload-cloud-2-line text-lg" aria-hidden="true" /> Upload all documents</button>
              {fileInput}
              <p className="mt-3 text-2xs text-foreground-500">Clear photos or scans: PDF, JPG or PNG, up to 10 MB each, or a ZIP of them.</p>
              {/* DOCS-ONE-PAGE (owner 2026-12-25: "if user uploading all documents its showing on bottom and looks cluter"): the files picked together
                  show here, in the drop zone: one progress line while they are read, then only the files that were not attached (each found
                  document shows on its own card above). */}
              {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
              {picks.length ? <div className="mt-4 space-y-2 text-left" data-testid="bulk-staged">
                {scanningCount ? <div data-testid="bulk-scanning">
                  <p className="mb-2 text-sm font-semibold text-foreground-900">Scanning {scanningCount} of {picks.length} files to see which document each one is…</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {/* // rule-policy: technical scan-look-back 2026-12-25 owner (SCAN-LOOK-BACK): the reading card of each file being sorted; layout only, no configurable value. */}
                    {picks.filter((x) => x.status === "scanning").map((x) => <DocumentReadingState key={x.key} filename={x.file.name} file={x.file} phase="processing" stages={SCAN_STAGES} />)}
                  </div>
                </div> : null}
                {/* // rule-policy: technical scan-name-guess 2026-12-25 owner (SCAN-NAME-GUESS): wording only; no configurable value. */}
                {limited ? <p role="status" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-left text-xs text-amber-900" data-testid="bulk-scan-limit">
                  Many files were scanned in the last hour, so scanning is paused for a while. Files were placed by their names; each is still checked when it is attached.</p> : null}
                {notAttached.length ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-2">
                  <p className="mb-1 text-xs font-semibold text-amber-900">Not attached ({notAttached.length})</p>
                  {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
                  {notAttached.map(({ item, index }) => <div key={item.key} className="flex flex-wrap items-center gap-2 py-0.5 text-xs" data-testid={`bulk-file-${index}`} data-status={item.status}>
                    <span className="min-w-0 max-w-[45%] truncate font-medium text-foreground-900" title={item.file.name}>{item.file.name}</span>
                    {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
                    <span className="min-w-0 flex-1 text-foreground-600">{item.status === "other" ? "not one of the documents this application needs"
                      : item.status === "unclear" ? "could not be read clearly: upload a clearer copy on its card"
                      : item.status === "notMine" ? `seems to be someone else's${named ? ` (not ${named.firstName} ${named.lastName})` : ""}` /* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */
                      : limited ? "not scanned yet: scan it again later" : "could not be scanned: scan it again"}</span>
                    {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
                    {item.status === "failed" ? <button type="button" data-testid={`bulk-rescan-${index}`} disabled={locked}
                      onClick={() => { setStaged((prev) => prev.filter((x) => x.key !== item.key)); void stage([item.file]); }}
                      className="rounded-md border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50">Scan again</button> : null}
                    <button type="button" onClick={() => setStaged((prev) => prev.filter((x) => x.key !== item.key))} aria-label={`Remove ${item.file.name}`}
                      className="rounded p-0.5 text-foreground-500 hover:bg-amber-100"><i className="ri-close-line" aria-hidden="true" /></button>
                  </div>)}
                </div> : null}
              </div> : null}
              {zipProblems.length ? <div role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-left text-xs text-amber-900" data-testid="bulk-zip-problems">
                {zipProblems.map((line) => <p key={line}>{line}</p>)}
              </div> : null}
            </div>
          </div>
        </div>
      )}



      {residency && !holding ? <section className="rounded-lg border border-background-300 p-3">{residency}</section> : null}

    </div>
  );
}

type CardRow = { s: BulkStep; state: "reading" | "done" | "missing" | "optional" };
/** DOCS-ONE-PAGE: one document's card: click to upload it; its progress, files and problems show on the card itself. */
function DocumentCard({ item, row, fileOf, slow, locked, sorting, scanning, found = [], fieldLabel, onUpload, onRemove, onOneByOne }: {
  item: { id: string; title: string; what: string; icon: string; optional?: boolean }; row?: CardRow; locked?: boolean;
  fileOf: (name: string) => File | undefined; slow?: ReadonlySet<string>;
  /** UPLOAD-ALL-HOLDS-CARDS (owner 2026-12-25: "if uploading all is selected dont allow one doc at time"; "once upload all it should not allow"): Upload all documents was used. */
  sorting?: boolean;
  /** UPLOAD-ALL-SCANNING (owner 2026-12-25: "grayed out and uploading should be shown as scanning there too"): files picked together are
   *  being read; `found` = the ones already recognised as this document. */
  scanning?: boolean; found?: string[]; fieldLabel?: (key: string) => string | undefined;
  onUpload: (stepId: string, files: File[]) => void; onRemove: (doc: WizardDoc) => Promise<void>; onOneByOne: (stepId?: string) => void;
}) {
  const inputId = `bulk-card-input-${item.id}`;
  const state = row?.state ?? (item.optional ? "optional" : "missing");
  const errors = [...(row?.s.problem ? [row.s.problem] : []), ...(row?.s.pending.filter((p) => p.error).map((p) => `${p.file.name}: ${p.error}`) ?? [])];
  // rule-policy: technical upload-all-holds-cards 2026-12-25 owner (UPLOAD-ALL-HOLDS-CARDS): a card cannot upload while files picked together are sorted; no configurable value.
  const off = locked || !row || state === "reading" || (!!sorting && !errors.length);
  // rule-policy: technical upload-all-scanning 2026-12-25 owner (UPLOAD-ALL-SCANNING): the cards show the sorting of files picked together; layout only, no configurable value.
  // SCAN-WAIT-SHOWN (owner 2026-12-25: "cant we show scanning on other windows also"): files held until the passport is read show on their card.
  const held = state === "done" ? [] : row?.s.waiting ?? [];
  const waiting = (!!scanning || held.length > 0) && state !== "done" && state !== "reading";
  const tone = waiting ? "border-background-200 bg-background-50 opacity-70" : errors.length ? "border-red-300 bg-red-50/40" : state === "done" ? "border-emerald-300 bg-emerald-50/40" : state === "reading" ? "border-primary-300 bg-primary-50" : item.optional ? "border-background-200 bg-white" : "border-primary-200 bg-primary-50/40";
  // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value.
  return (
    <li className={`flex flex-col rounded-xl border transition-colors ${tone}`} data-testid={`bulk-item-${item.id}`} data-state={state}>
      {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
      <label htmlFor={inputId} className={`flex grow gap-3 p-3 ${off ? "cursor-default" : "cursor-pointer rounded-xl hover:bg-primary-50"}`} title={off ? undefined : `Upload the ${item.title.toLowerCase()}`} data-testid={`bulk-card-${item.id}`}>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${state === "done" ? "bg-emerald-100 text-emerald-700" : item.optional ? "bg-background-100 text-foreground-600" : "bg-primary-100 text-primary-700"}`}>
          <i className={`${state === "done" ? "ri-checkbox-circle-fill" : state === "reading" || waiting ? "ri-loader-4-line animate-spin" : item.icon} text-lg`} aria-hidden="true" /></span>
        <span className="min-w-0 text-sm text-foreground-700">
          <span className="flex flex-wrap items-center gap-1.5"><strong className="font-semibold text-foreground-950">{item.title}</strong>
            <span className={`rounded-full px-1.5 text-2xs font-semibold ${state === "done" ? "bg-emerald-600 text-white" : item.optional ? "bg-background-100 text-foreground-600" : "bg-primary-600 text-white"}`}>
              {/* // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout and wording only; no configurable value. */}
              {state === "done" ? "Uploaded" : item.optional ? "Optional" : "Required"}</span></span>
          {state === "done" && row?.s.metOtherwise ? <span className="mt-0.5 block text-xs text-foreground-600">{row.s.metOtherwise}</span>
            : state === "done" || state === "reading" ? null : <span className="mt-0.5 block text-xs leading-relaxed text-foreground-600">{item.what}</span>}
          <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-primary-700">
            {state === "reading" ? "Uploading and reading…" : waiting ? <span data-testid={`bulk-card-scanning-${item.id}`}>{held.length ? "Waiting: read after the passport" : found.length ? `Found ${found.join(", ")}: scanning…` : "Scanning your files…"}</span> : sorting && !errors.length ? null : <><i className="ri-upload-2-line" aria-hidden="true" />{errors.length ? "Try again" : state === "done" ? (row?.s.step.multiple ? "Add another" : "Replace") : "Upload"}</>}</span>
        </span>
      </label>
      {/* SCAN-LOOK-BACK (owner 2026-12-25: "show proper scanning signs which we were having before"): a document being uploaded and read shows
          the reading card (its page, the scan line, the stages, the progress bar) on its own card. */}
      {state === "reading" && row ? <div className="space-y-2 px-3 pb-3" data-testid={`bulk-reading-${item.id}`}>
        {row.s.pending.filter((p) => !p.error).map((p) => <DocumentReadingState key={p.key} filename={p.file.name} file={p.file} phase="uploading" />)}
        {row.s.docs.filter((d) => (d.extraction === "queued" || d.extraction === "processing") && !slow?.has(d.id)).map((d) =>
          <DocumentReadingState key={d.id} filename={d.filename} file={fileOf(d.filename)} phase={d.extraction as "queued" | "processing"} />)}
      </div> : null}
      {held.length ? <div className="space-y-2 px-3 pb-3" data-testid={`bulk-waiting-${item.id}`}>
        {held.map((file) => <DocumentReadingState key={`${file.name}-${file.lastModified}`} filename={file.name} file={file} phase="queued" />)}
      </div> : null}
      <input id={inputId} type="file" className="hidden" multiple={row?.s.step.multiple} accept={DOCUMENT_ACCEPT} disabled={off} data-testid={`bulk-missing-${item.id}`}
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onUpload(item.id, files); }} />
      {row?.s.docs.length ? <ul className="space-y-1 border-t border-background-200 px-3 py-2 text-xs">
        {row.s.docs.map((d) => {
          // SCAN-FIELDS-SHOWN (owner 2026-12-25: "show properly which field are picked up from each document"): under each file, what it filled.
          const values = fieldLabel && d.extraction === "done" ? scanReadValues(d, fieldLabel) : [];
          return <li key={d.id} data-testid={`bulk-doc-${d.id}`}>
            <div className="flex items-center gap-1.5">
              <i className="ri-file-line text-foreground-500" aria-hidden="true" /><span className="min-w-0 flex-1 truncate" title={d.filename}>{d.filename}</span>
              {d.extraction === "done" && fieldLabel ? <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 text-2xs font-semibold text-emerald-800">{values.length ? `${values.length} read` : "Saved"}</span> : null}
              <button type="button" disabled={locked} onClick={() => void onRemove(d)} aria-label={`Remove ${d.filename}`} title={`Remove ${d.filename}`}
                className="rounded p-0.5 text-foreground-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"><i className="ri-close-line" aria-hidden="true" /></button>
            </div>
            {values.length ? <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded-md bg-white/70 px-2 py-1 text-2xs" data-testid={`bulk-read-${d.id}`}>
              {values.map((v) => <div key={v.key} className="contents"><dt className="text-foreground-500">{v.label}</dt>
                <dd className="min-w-0 truncate font-medium text-foreground-900" title={v.value}>{scanShownValue(v.value)}</dd></div>)}
            </dl> : d.extraction === "failed" ? <p className="mt-0.5 text-2xs text-foreground-500">Not read automatically: the answers can be typed later.</p> : null}
          </li>;
        })}
      </ul> : null}
      {errors.map((e) => <p key={e} role="alert" className="px-3 pb-2 text-xs text-red-700">{e}</p>)}
      {item.id === "english" && state === "missing" ? <button type="button" onClick={() => onOneByOne("english")} className="px-3 pb-2 text-left text-xs font-semibold text-primary-700 underline" data-testid="bulk-english-other">
        No English test result? See the other ways to meet it</button> : null}
    </li>
  );
}
