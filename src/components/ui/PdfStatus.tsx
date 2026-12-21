// PDF-PREVIEW (owner 2026-12-21): the loading and failure states every PDF preview shares (PdfPages and PdfPreviewDrawer).
// rule-policy: technical pdf-preview 2026-12-21 owner (PDF-PREVIEW): how a PDF preview loads and fails; display only, no configurable value.
import { useEffect, useState } from "react";

const HINTS = ["Fetching the details…", "Laying out the pages…", "Adding the letterhead…", "Almost there…"];

/** The skeleton page shown while a PDF is fetched, built or drawn. */
export function PdfLoading({ label = "Preparing your PDF…", compact = false }: { label?: string; compact?: boolean }) {
  const [hint, setHint] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setHint((n) => Math.min(n + 1, HINTS.length - 1)), 1800); return () => window.clearInterval(t); }, []);
  const bar = "skel-shimmer block rounded bg-background-200";
  return <div role="status" aria-live="polite" aria-busy="true" className="flex flex-col items-center gap-4 py-6" data-testid="pdf-loading">
    <div className={`w-full ${compact ? "max-w-sm" : "max-w-xl"} rounded-md border border-background-200 bg-white p-6 shadow-sm`} aria-hidden="true" style={{ aspectRatio: compact ? undefined : "1 / 1.25" }}>
      <div className="flex items-start justify-between gap-4"><span className={`${bar} h-10 w-28`} /><span className="w-32 space-y-1.5"><span className={`${bar} h-2.5 w-full`} /><span className={`${bar} h-2.5 w-3/4`} /><span className={`${bar} h-2.5 w-2/3`} /></span></div>
      <span className={`${bar} mt-8 h-4 w-1/2`} />
      <span className="mt-4 block space-y-2">{["w-full", "w-11/12", "w-4/5", "w-full", "w-2/3"].map((w, i) => <span key={i} className={`${bar} h-2.5 ${w}`} />)}</span>
      {compact ? null : <span className="mt-6 block space-y-2 rounded border border-background-100 p-3">{[0, 1, 2, 3].map((i) => <span key={i} className="flex gap-3">
        <span className={`${bar} h-2.5 flex-[3]`} /><span className={`${bar} h-2.5 flex-1`} /><span className={`${bar} h-2.5 flex-1`} /></span>)}</span>}
      {compact ? null : <span className="mt-6 block space-y-2">{["w-5/6", "w-3/4", "w-1/2"].map((w, i) => <span key={i} className={`${bar} h-2.5 ${w}`} />)}</span>}
    </div>
    <div className="space-y-1.5 text-center">
      <p className="text-sm font-semibold text-foreground-800">{label}</p>
      <p key={hint} className="loader-tip text-xs text-foreground-500">{HINTS[hint]}</p>
      <span className="relative mx-auto block h-1 w-40 overflow-hidden rounded-full bg-primary-100" aria-hidden="true">
        <span className="loader-bar absolute inset-y-0 left-0 w-2/5 rounded-full bg-gradient-to-r from-primary-300 via-primary-500 to-primary-300" /></span>
    </div>
  </div>;
}

/** A plain failure with Try again (a PDF that could not be fetched, built or drawn). */
export function PdfFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div role="alert" className="mx-auto my-6 max-w-md rounded-lg border border-red-200 bg-red-50 p-4 text-center text-sm text-red-800" data-testid="pdf-failed">
    <i className="ri-file-warning-line text-2xl text-red-500" aria-hidden="true" />
    <p className="mt-1 font-semibold">The PDF could not be shown.</p>
    <p className="mt-1 text-red-700">{message}</p>
    <button type="button" onClick={onRetry} data-testid="pdf-retry"
      className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-800 hover:bg-red-100">
      <i className="ri-refresh-line" aria-hidden="true" />Try again</button>
  </div>;
}

