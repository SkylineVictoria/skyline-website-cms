// LOADING-STATES (owner 2026-12-03): one loading look for every page and panel. Skeletons shaped like the content (list, table,
// panel, cards, page) and a small spinner for buttons and dialogs. Nothing shows for the first ~200 ms, so fast loads don't flicker;
// the reserved space keeps the layout from jumping. Errors are not shown here: a page with an error renders AdminError / PortalError.
import { useEffect, useState, type ReactElement } from "react";

export type LoadingVariant = "list" | "table" | "panel" | "cards" | "page" | "person" | "steps" | "spinner" | "inline";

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

// LOADER-JOY (owner 2026-12-13: "make it look attractive so user enjoy waiting"): the bars shimmer (index.css .skel-shimmer) instead of pulsing.
const bar = "skel-shimmer rounded-md bg-background-200";
// Varied widths so the rows read as text, not stripes.
const WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-3/5", "w-4/5"];

function Spinner({ className = "" }: { className?: string }) {
  return <i className={`ri-loader-4-line animate-spin text-primary-600 ${className}`} aria-hidden="true" />;
}

/** A friendly message every few seconds while a longer wait goes on. */
// rule-policy: technical loader-joy 2026-12-13 owner (LOADER-JOY): the tips change every 2.4 s; no configurable value.
const TIPS = ["Getting things ready…", "Fetching the latest details…", "Lining everything up…", "Almost there…", "Putting on the finishing touches…"];
function useTip(tips: string[]): string {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (tips.length < 2) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % tips.length), 2400);
    return () => window.clearInterval(t);
  }, [tips.length]);
  return tips[i % Math.max(1, tips.length)] ?? "";
}

/** Messages that fit what is being done, picked from the words of the label (wizard steps: plan, calendars, fees, units, saving). */
// rule-policy: technical loader-joy 2026-12-13 owner (LOADER-JOY): which friendly messages go with a wait, from its label; no configurable value.
function tipsFor(label: string): string[] {
  const l = label.toLowerCase();
  if (/plan|cycle|master|calendar|relay|lay|fit/.test(l)) return ["Placing every unit week by week…", "Skipping term breaks and public holidays…", "Laying the PreReq runs before each start…", "Checking every cycle fits…", "Almost there…"];
  if (/holiday|break/.test(l)) return ["Reading the school terms…", "Marking the public holidays…", "Moving units around the breaks…", "Almost there…"];
  if (/fee|payment|instal/.test(l)) return ["Working out the fees…", "Lining up the payment plan…", "Almost there…"];
  if (/unit|hours|training\.gov|qualification|import/.test(l)) return ["Reading the units…", "Adding up the hours…", "Checking the prerequisites…", "Almost there…"];
  if (/live|ready|finish|check/.test(l)) return ["Checking every step is done…", "Getting the course ready for students…", "Almost there…"];
  if (/sav|updat/.test(l)) return ["Saving your changes…", "Updating everything that depends on them…", "Almost there…"];
  return TIPS;
}

/** Seconds since the wait began, shown once it passes a few seconds so a long wait still shows progress. */
function useElapsed(): number {
  const [n, setN] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setN((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);
  return n;
}

/** The brand loader: a gradient ring, a slower counter ring, a breathing centre, three dots and a sliding bar under the words. */
export function BrandLoader({ label, tips, note }: { label: string; tips?: string[]; note?: string }) {
  const tip = useTip(tips ?? tipsFor(label));
  const secs = useElapsed();
  return <div className="flex flex-col items-center gap-3 py-6 text-center" aria-hidden="true">
    <div className="relative h-14 w-14">
      <span className="loader-orbit absolute inset-0 rounded-full" style={{ background: "conic-gradient(from 0deg, transparent 0deg, oklch(var(--primary-500)) 300deg, transparent 360deg)", WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4px))", mask: "radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4px))" }} />
      <span className="loader-orbit-slow absolute inset-2 rounded-full border-2 border-dashed border-primary-200" />
      <span className="loader-breathe absolute inset-[18px] rounded-full bg-primary-500/90 shadow-lg shadow-primary-500/40" />
    </div>
    <div className="space-y-1">
      <p className="text-sm font-semibold text-foreground-800">{label}</p>
      <p key={tip} className="loader-tip text-xs text-foreground-500">{tip}</p>
      {note ? <p className="text-xs text-foreground-400">{note}</p> : null}
    </div>
    <span className="flex gap-1.5">{[0, 1, 2].map((d) => <span key={d} className="loader-dot h-1.5 w-1.5 rounded-full bg-primary-500" style={{ animationDelay: `${d * 0.15}s` }} />)}</span>
    <span className="relative block h-1 w-40 overflow-hidden rounded-full bg-primary-100"><span className="loader-bar absolute inset-y-0 left-0 w-2/5 rounded-full bg-gradient-to-r from-primary-300 via-primary-500 to-primary-300" /></span>
    {secs >= 3 ? <span className="text-[11px] tabular-nums text-foreground-400">{secs} s</span> : null}
  </div>;
}

export interface LoadingStateProps {
  /** list: rows with a title and a line; table: header + rows of cells; panel: heading + lines + block;
   *  cards: a grid of cards; page: a whole page (stat cards + panels); person: a face, a name, tabs and cards with lines; steps: a line of choices, a step bar and a table; spinner: a centred spinner with its label (dialogs);
   *  inline: a small spinner + label inside a line of text or a button (renders a span). */
  variant?: LoadingVariant;
  /** Rows (list / table / panel lines) or cards. */
  rows?: number;
  /** Table columns. */
  columns?: number;
  /** Read by screen readers; shown beside the spinner variants. */
  label?: string;
  /** spinner: friendly messages shown in turn under the label while the wait goes on (default: general ones). */
  tips?: string[];
  /** Milliseconds before anything shows (default 200; 0 = at once). */
  delay?: number;
  className?: string;
}

// rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
export default function LoadingState({ variant = "panel", rows, columns = 4, label = "Loading", tips, delay = LOADING_DELAY_MS, className = "" }: LoadingStateProps) {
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
    return <div role="status" aria-live="polite" aria-busy="true" className={`flex min-h-[64px] items-center justify-center ${className}`}>
      {sr}{show ? <BrandLoader label={label} tips={tips} /> : null}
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
  } else if (variant === "person") {
    // HR-SCREENS-COMPACT (owner 2026-12-29): the shape of a person's page
    body = <div><div className="mb-5 flex items-center gap-3"><span className={`${bar} h-11 w-11 shrink-0 rounded-full`} /><span className="min-w-0 flex-1 space-y-2"><span className={`${bar} block h-5 w-48 max-w-full`} /><span className={`${bar} block h-3 w-64 max-w-full opacity-70`} /></span></div>
      <div className="mb-5 flex gap-6 border-b border-background-200 pb-3">{[0, 1, 2, 3].map((i) => <span key={i} className={`${bar} h-3.5 w-16`} />)}</div>
      <div className="grid gap-4 lg:grid-cols-2">{Array.from({ length: n }, (_, i) => <div key={i} className="space-y-3 rounded-card border border-background-200 bg-background-50 p-4"><span className={`${bar} block h-4 w-1/3`} />{[0, 1, 2].map((r) => <span key={r} className="flex gap-4"><span className={`${bar} block h-3 w-1/3 opacity-70`} /><span className={`${bar} block h-3 ${WIDTHS[(i + r) % WIDTHS.length]}`} /></span>)}</div>)}</div></div>;
  } else if (variant === "steps") {
    body = <div><div className="mb-4 flex flex-wrap items-center gap-3"><span className={`${bar} h-10 w-60 max-w-full`} /><span className={`${bar} h-4 w-40`} /></div>
      <div className="mb-4 flex items-center gap-3">{[0, 1, 2, 3].map((i) => <span key={i} className="flex min-w-0 flex-1 items-center gap-2"><span className={`${bar} h-7 w-7 shrink-0 rounded-full`} /><span className={`${bar} hidden h-3 flex-1 sm:block`} /></span>)}</div>
      <div className="space-y-4 rounded-card border border-background-200 bg-background-50 p-4">{Array.from({ length: n }, (_, r) => <span key={r} className="flex gap-4">{Array.from({ length: columns }, (_, c) => <span key={c} className="flex-1"><span className={`${bar} block h-3 ${WIDTHS[(r + c) % WIDTHS.length]}`} /></span>)}</span>)}</div></div>;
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
