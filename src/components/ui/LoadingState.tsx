// LOADING-STATES (owner 2026-12-03): one loading look for every page and panel. Skeletons shaped like the content (list, table,
// panel, cards, page) and a small spinner for buttons and dialogs. Nothing shows for the first ~200 ms, so fast loads don't flicker;
// the reserved space keeps the layout from jumping. Errors are not shown here: a page with an error renders AdminError / PortalError.
import { useEffect, useState, type ReactElement } from "react";

export type LoadingVariant = "list" | "table" | "panel" | "cards" | "page" | "spinner" | "inline";

const LOADING_DELAY_MS = 200;

/** True once `delay` ms have passed since mount (immediately when delay is 0). */
function useDelayedShow(delay = LOADING_DELAY_MS): boolean {
  const [show, setShow] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const t = window.setTimeout(() => setShow(true), delay);
    return () => window.clearTimeout(t);
  }, [delay]);
  return show;
}

const bar = "motion-safe:animate-pulse rounded-md bg-background-200";
// Varied widths so the rows read as text, not stripes.
const WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-3/5", "w-4/5"];

function Spinner({ className = "" }: { className?: string }) {
  return <i className={`ri-loader-4-line animate-spin text-primary-600 ${className}`} aria-hidden="true" />;
}

export interface LoadingStateProps {
  /** list: rows with a title and a line; table: header + rows of cells; panel: heading + lines + block;
   *  cards: a grid of cards; page: a whole page (stat cards + panels); spinner: a centred spinner with its label (dialogs);
   *  inline: a small spinner + label inside a line of text or a button (renders a span). */
  variant?: LoadingVariant;
  /** Rows (list / table / panel lines) or cards. */
  rows?: number;
  /** Table columns. */
  columns?: number;
  /** Read by screen readers; shown beside the spinner variants. */
  label?: string;
  /** Milliseconds before anything shows (default 200; 0 = at once). */
  delay?: number;
  className?: string;
}

// rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
export default function LoadingState({ variant = "panel", rows, columns = 4, label = "Loading", delay = LOADING_DELAY_MS, className = "" }: LoadingStateProps) {
  const show = useDelayedShow(delay);
  const sr = <span className="sr-only">{label}</span>;

  if (variant === "inline") {
    // A bare spinner unless a label was given (e.g. "Saving"); the label is always read by screen readers.
    // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
    return <span role="status" aria-live="polite" className={`inline-flex items-center gap-1.5 text-sm text-foreground-500 ${className}`}>
      {show ? <Spinner /> : null}{show && label !== "Loading" ? label : sr}
    </span>;
  }
  if (variant === "spinner") {
    // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
    return <div role="status" aria-live="polite" aria-busy="true" className={`flex min-h-[64px] items-center justify-center gap-2.5 py-4 text-sm text-foreground-600 ${className}`}>
      {show ? <><Spinner className="text-lg" />{label}</> : sr}
    </div>;
  }

  const n = rows ?? (variant === "cards" ? 3 : variant === "table" ? 5 : variant === "panel" ? 3 : 4);
  let body: ReactElement;
  if (variant === "list") {
    body = <ul className="space-y-1">{Array.from({ length: n }, (_, i) => <li key={i} className="flex items-start gap-3 rounded-lg px-3 py-2.5">
      <span className={`${bar} mt-0.5 h-3 w-3 shrink-0 rounded-full`} />
      <span className="min-w-0 flex-1 space-y-1.5"><span className={`${bar} block h-3.5 ${WIDTHS[i % WIDTHS.length]}`} /><span className={`${bar} block h-2.5 w-2/5 opacity-70`} /></span>
    </li>)}</ul>;
  } else if (variant === "table") {
    body = <div className="overflow-hidden rounded-lg border border-background-200">
      <div className="flex gap-4 border-b border-background-200 bg-background-100 px-4 py-3">{Array.from({ length: columns }, (_, c) => <span key={c} className={`${bar} h-3 flex-1 bg-background-300/70`} />)}</div>
      {Array.from({ length: n }, (_, r) => <div key={r} className="flex gap-4 border-b border-background-100 px-4 py-3.5 last:border-0">
        {Array.from({ length: columns }, (_, c) => <span key={c} className="flex-1"><span className={`${bar} block h-3 ${WIDTHS[(r + c) % WIDTHS.length]}`} /></span>)}
      </div>)}
    </div>;
  } else if (variant === "cards") {
    body = <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: n }, (_, i) => <div key={i} className="space-y-3 rounded-card border border-background-200 bg-background-50 p-4">
      <span className={`${bar} block h-4 w-2/3`} /><span className={`${bar} block h-3 ${WIDTHS[i % WIDTHS.length]}`} /><span className={`${bar} block h-3 w-1/3`} />
    </div>)}</div>;
  } else if (variant === "page") {
    body = <div>
      <div className={`${bar} mb-6 h-9 w-56`} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={`${bar} h-[92px] rounded-card`} />)}</div>
      <div className="mt-6 grid grid-cols-1 gap-5 xl:grid-cols-3"><div className={`${bar} h-64 rounded-card`} /><div className={`${bar} h-64 rounded-card xl:col-span-2`} /></div>
    </div>;
  } else {
    body = <div className="space-y-3">
      <span className={`${bar} block h-5 w-1/3`} />
      {Array.from({ length: n }, (_, i) => <span key={i} className={`${bar} block h-3 ${WIDTHS[i % WIDTHS.length]}`} />)}
      <span className={`${bar} block h-20 w-full rounded-card opacity-70`} />
    </div>;
  }
  // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
  return <div role="status" aria-live="polite" aria-busy="true" className={className}>
    {sr}
    {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
    <div className={show ? "transition-opacity duration-200" : "invisible"} aria-hidden="true">{body}</div>
  </div>;
}
