// PDF-PREVIEW (owner 2026-12-21): one preview for every PDF (invoices, payment and training plans, scholarship letters): a skeleton page
// with a shimmer, "Preparing your PDF…" and a progress hint at once, then the pages fade in, with Download and Close in the drawer's
// header. A failure says so plainly with Try again, never a blank panel.
// rule-policy: technical pdf-preview 2026-12-21 owner (PDF-PREVIEW): how a PDF preview loads and fails; display only, no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PdfFailed, PdfLoading } from "@/components/ui/PdfStatus";
import Drawer from "@/components/ui/Drawer";
import PdfPages from "@/components/signing/PdfPages";

export { PdfFailed, PdfLoading };

import { savePdf, type PdfFile } from "@/components/ui/pdfFile";

const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "") || "Something went wrong while making it.";

/** The preview drawer: loader at once, the pages fade in, Download and Close in the header, Try again on failure. */
export default function PdfPreviewDrawer({ title, load, onClose, testId = "pdf-preview", before }: {
  title: string; load: () => Promise<PdfFile>; onClose: () => void; testId?: string;
  /** Shown above the pages once the PDF is made (e.g. the variables a letter is missing). */
  before?: (file: PdfFile) => ReactNode;
}) {
  const [file, setFile] = useState<PdfFile | null>(null); const [error, setError] = useState(""); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let on = true; setFile(null); setError("");
    void load().then((f) => { if (on) setFile(f); }, (e) => { if (on) setError(message(e)); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new attempt reloads; `load` is a fresh closure on every render of the opener
  }, [attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return <Drawer title={title} onClose={onClose} testId={testId} actions={<button type="button" disabled={!file} onClick={() => file && savePdf(file)} data-testid={`${testId}-download`}
    className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary-600 px-3 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50">
    <i className="ri-download-2-line text-base" aria-hidden="true" />Download</button>}>
    <div className="py-4">
      {error ? <PdfFailed message={error} onRetry={retry} /> : !file ? <PdfLoading /> : <>
        {before?.(file)}
        <div data-testid={`${testId}-pages`}><PdfPages source={file.bytes} maxWidth={820} lazy /></div>
      </>}
    </div>
  </Drawer>;
}
