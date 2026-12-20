import type { PendingUpload, WizardDoc } from "@/pages/agency/lib/wizardConfig";

/**
 * WIZARD-SCAN-FEED (owner 2026-12-20: "when we are scanning can you show on side what's getting scanned also on same drawer so not
 * getting bored"): beside the document screens, each file as it uploads and is read, with the details it is looking for shimmering
 * until the reader's values come in. A side panel on a wide screen; on a phone a short card above the upload.
 */
// rule-policy: technical wizard-scan-feed 2026-12-20 owner (WIZARD-SCAN-FEED): shows the documents being read and what was read; display only, no configurable value.

/** What the reader looks for in each kind of document (shown while it reads). */
const LOOKING_FOR: Record<string, string[]> = {
  Passport: ["Name", "Date of birth", "Gender", "Nationality", "Passport number", "Expiry date"],
  Visa: ["Name", "Visa subclass", "Grant date", "Expiry date"],
  English: ["Test", "Overall score", "Test date"],
  "English Test": ["Test", "Overall score", "Test date", "Reference"],
  Academic: ["Qualification", "Institution", "Completion date"],
  // rule-policy: technical wizard-scan-feed 2026-12-20 owner (WIZARD-SCAN-FEED): labels shown while a file is read; display only, no configurable value.
  "Health Insurance": ["Provider", "Policy number", "Cover dates"],
  "Driving Licence": ["Name", "Licence number", "Expiry date"],
};
const GENERIC = ["Name", "Document details"];

export interface ScanFeedProps {
  docs: WizardDoc[];
  pending: PendingUpload[];
  label: (key: string) => string | undefined;
  as: "strip" | "panel";
  /** WIZARD-FIELD-TALLY: boxes of the form filled without typing, of all its boxes. */
  filled?: number;
  total?: number;
}

const reading = (doc: WizardDoc) => doc.extraction === "queued" || doc.extraction === "processing";
const readValues = (doc: WizardDoc, label: ScanFeedProps["label"]) =>
  Object.entries(doc.extracted ?? {}).filter(([key, value]) => String(value ?? "").trim() && label(key)).map(([key, value]) => ({ key, label: label(key) as string, value: String(value) }));
const shown = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : value);

function Looking({ category }: { category: string }) {
  return (
    <ul className="mt-2 space-y-1 border-t border-background-100 pt-1.5">
      {(LOOKING_FOR[category] ?? GENERIC).map((name, i) => (
        <li key={name} className="flex items-center gap-2 text-[11px] text-foreground-500">
          <i className="ri-search-eye-line text-primary-400" aria-hidden="true" />
          <span className="w-24 shrink-0 truncate">{name}</span>
          <span className="skel-shimmer h-2.5 flex-1 rounded bg-background-200" style={{ animationDelay: `${i * 120}ms` }} aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}

/** A small page with text lines; while reading, a glowing beam sweeps it. */
function Page({ state }: { state: "reading" | "done" | "other" }) {
  return (
    <span className={`scan-page ${state === "done" ? "scan-page-done" : ""}`} aria-hidden="true">
      <span className="scan-page-line w-3/4" /><span className="scan-page-line w-1/2" /><span className="scan-page-line w-5/6" /><span className="scan-page-line w-2/3" /><span className="scan-page-line w-1/2" />
      {state === "reading" ? <span className="scan-beam" /> : null}
      {state === "done" ? <span className="scan-page-tick"><i className="ri-check-line" /></span> : null}
    </span>
  );
}

function Row({ doc, label }: { doc: WizardDoc; label: ScanFeedProps["label"] }) {
  const values = readValues(doc, label);
  return (
    <li className={`scan-card ${reading(doc) ? "scan-card-live" : ""}`} data-testid="scan-feed-doc">
      <div className="flex items-start gap-2.5">
        <Page state={reading(doc) ? "reading" : doc.extraction === "done" ? "done" : "other"} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate font-semibold text-foreground-950" title={doc.filename}>{doc.category}</span>
            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${reading(doc) ? "bg-primary-100 text-primary-800" : doc.extraction === "done" ? "bg-green-100 text-green-800" : "bg-background-100 text-foreground-600"}`}>
              {reading(doc) ? "Scanning…" : doc.extraction === "done" ? (values.length ? `${values.length} found` : "Saved") : "Saved"}
            </span>
          </div>
          <div className="truncate text-[11px] text-foreground-400">{doc.filename}</div>
        </div>
      </div>
      {reading(doc) ? <Looking category={doc.category} /> : values.length ? (
        <ul className="mt-2 space-y-0.5 border-t border-background-100 pt-1.5">
          {values.map((item) => (
            <li key={item.key} className="scan-feed-in flex items-center gap-2 text-[11px]">
              <i className="ri-check-line text-green-600" aria-hidden="true" />
              <span className="w-24 shrink-0 truncate text-foreground-500">{item.label}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground-900" title={item.value}>{shown(item.value)}</span>
            </li>
          ))}
        </ul>
      ) : doc.extraction !== "done" ? <p className="mt-1 text-[11px] text-foreground-500">Not read automatically: you can type the answers later.</p> : null}
    </li>
  );
}

function Header({ busy, heading, details, sub, total }: { busy: boolean; heading: string; details: number; sub?: string; total?: number }) {
  return (
    <div className={`scan-head ${busy ? "scan-head-live" : ""}`}>
      <div className="flex items-center gap-2.5">
        <span className="scan-head-icon" aria-hidden="true">{busy ? <i className="ri-scan-line" /> : <i className="ri-sparkling-2-fill" />}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">{heading}</p>
          {sub ? <p className="text-[11px] opacity-90">{sub}</p> : null}
        </div>
        <span className="text-right leading-none">
          <span key={details} className="scan-count block text-xl font-bold">{details}{total ? <span className="text-xs font-semibold opacity-80">/{total}</span> : null}</span>
          <span className="text-[10px] opacity-90">{total ? "boxes filled" : "answers"}</span>
        </span>
      </div>
    </div>
  );
}

export default function WizardScanFeed({ docs, pending, label, as, filled, total }: ScanFeedProps) {
  if (!docs.length && !pending.length) return null;
  const uploads = pending.filter((item) => !item.error);
  const busy = uploads.length > 0 || docs.some(reading);
  const details = docs.reduce((sum, doc) => sum + readValues(doc, label).length, 0);
  const heading = busy ? "Reading your documents" : `${docs.length} document${docs.length === 1 ? "" : "s"} read · ${details} detail${details === 1 ? "" : "s"} found`;
  // busy ones first, then the newest
  const ordered = [...docs].reverse().sort((a, b) => Number(reading(b)) - Number(reading(a)));
  const uploadRows = uploads.map((item) => (
    <li key={item.key} className="scan-card">
      <div className="flex items-center gap-1.5 text-xs">
        <i className="ri-upload-cloud-2-line animate-pulse text-primary-600" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground-900">{item.file.name}</span>
        <span className="shrink-0 text-[11px] text-primary-700">Uploading…</span>
      </div>
      <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-background-200">
        {item.progress !== undefined ? <span className="block h-full bg-primary-500" style={{ width: `${Math.round(item.progress * 100)}%` }} />
          : <span className="skel-shimmer block h-full bg-primary-200" />}
      </span>
    </li>
  ));
  if (as === "strip") {
    // a phone shows what is happening now (or a one-line summary once everything is read)
    const now = ordered.filter(reading);
    return (
      <div className="mb-3 overflow-hidden rounded-xl border border-background-200 bg-background-50 shadow-sm lg:hidden" data-testid="scan-feed-strip" aria-live="polite">
        <Header busy={busy} heading={heading} details={filled ?? details} total={total} />
        {busy ? <ul className="space-y-2 p-2.5">{uploadRows}{now.map((doc) => <Row key={doc.id} doc={doc} label={label} />)}</ul> : null}
      </div>
    );
  }
  return (
    <aside className="hidden w-72 shrink-0 lg:block" data-testid="scan-feed-panel" aria-label="What is being read" aria-live="polite">
      <div className="sticky top-0 max-h-[75vh] overflow-y-auto rounded-xl border border-background-200 bg-background-50 shadow-sm">
        <Header busy={busy} heading={heading} details={filled ?? details} total={total} sub={busy ? "We read each file and fill in the boxes for you. No typing needed." : "These boxes are filled in for you."} />
        <div className="p-3">
        <ul className="space-y-2">{uploadRows}{ordered.map((doc) => <Row key={doc.id} doc={doc} label={label} />)}</ul>
        </div>
      </div>
    </aside>
  );
}
