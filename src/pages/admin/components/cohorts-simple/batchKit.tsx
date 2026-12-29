// BATCH-SCREENS (owner 2026-12-17: "clean, simple and wow"; PreReq and Regular batches are independent, every batch follows the master
// calendar): the shared pieces of the batch screens: status pill, seats bar, initials, step header, result card and the friendly banner
// that shows a database refusal with what to do about it.
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): layout and wording only; the database checks every rule; no configurable value.
import type { ReactNode } from "react";
import { initials, KIND_LABEL, type BatchStatus, type Kind } from "./batchUtil";

const PILL: Record<BatchStatus, { label: string; tone: string; dot: string }> = {
  active: { label: "Active", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-500" },
  waiting: { label: "Waiting for first student", tone: "bg-amber-50 text-amber-900 ring-amber-200", dot: "bg-amber-500" },
  inactive: { label: "Inactive", tone: "bg-background-100 text-foreground-600 ring-background-300", dot: "bg-foreground-400" },
};
export function StatusPill({ status }: { status: BatchStatus }) {
  const p = PILL[status];
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${p.tone}`} data-testid="batch-status">
    <span className={`h-1.5 w-1.5 rounded-full ${p.dot}`} aria-hidden="true" />{p.label}</span>;
}
export function KindTag({ kind }: { kind: Kind }) {
  return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${kind === "prerequisite" ? "bg-violet-100 text-violet-800" : "bg-primary-100 text-primary-800"}`}>{KIND_LABEL[kind]}</span>;
}

export function SeatsBar({ filled, allowed, compact = false }: { filled: number; allowed: number | null; compact?: boolean }) {
  const pct = allowed ? Math.min(100, Math.round((filled / allowed) * 100)) : filled ? 100 : 0;
  const full = allowed !== null && filled >= allowed;
  const tone = full ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-primary-500";
  return <div className={compact ? "min-w-[6rem]" : ""} data-testid="seats-bar">
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <span className="text-foreground-600">Seats</span>
      <span className={`font-semibold tabular-nums ${full ? "text-rose-700" : "text-foreground-800"}`}>{filled}<span className="font-normal text-foreground-500"> / {allowed ?? "no limit"}</span>{full ? " · Full" : ""}</span>
    </div>
    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background-200" role="progressbar" aria-valuemin={0} aria-valuemax={allowed ?? filled} aria-valuenow={filled} aria-label="Seats filled">
      <div className={`h-full rounded-full transition-[width] duration-500 ${tone}`} style={{ width: `${allowed ? pct : filled ? 100 : 0}%`, opacity: allowed ? 1 : 0.35 }} />
    </div>
  </div>;
}

const AV_TONES = ["bg-sky-100 text-sky-800", "bg-violet-100 text-violet-800", "bg-emerald-100 text-emerald-800", "bg-amber-100 text-amber-900", "bg-rose-100 text-rose-800", "bg-teal-100 text-teal-800"];
const toneOf = (s: string) => AV_TONES[[...s].reduce((t, c) => t + c.charCodeAt(0), 0) % AV_TONES.length];
export function Avatar({ name, size = "md", icon }: { name: string | null | undefined; size?: "sm" | "md"; icon?: string }) {
  const s = size === "sm" ? "h-6 w-6 text-[10px]" : "h-8 w-8 text-xs";
  return <span className={`inline-grid shrink-0 place-items-center rounded-full font-bold ${s} ${name ? toneOf(name) : "bg-background-200 text-foreground-500"}`} title={name ?? undefined} aria-hidden="true">
    {icon && !name ? <i className={icon} /> : initials(name)}</span>;
}
/** Trainer and room side by side, with a gap when one is missing. */
export function People({ trainer, room }: { trainer: string | null; room: string | null }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-700">
    <span className="inline-flex min-w-0 items-center gap-1.5"><Avatar name={trainer} size="sm" icon="ri-user-line" /><span className="truncate">{trainer ?? <span className="text-foreground-400">No trainer yet</span>}</span></span>
    <span className="inline-flex min-w-0 items-center gap-1.5"><span className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-full bg-background-100 text-foreground-500" aria-hidden="true"><i className="ri-door-open-line" /></span>
      <span className="truncate">{room ?? <span className="text-foreground-400">No room yet</span>}</span></span>
  </div>;
}

/** The 3-step header of a focused drawer. */
export function Steps({ steps, at, onPick, done: ticks, compact = false }: { steps: string[]; at: number; onPick?: (n: number) => void; /** Which steps are complete, when they can be opened in any order. */ done?: boolean[]; /** On a phone only the open step shows its name. */ compact?: boolean }) {
  return <ol className="flex items-center gap-2" aria-label="Steps" data-testid="steps">
    {steps.map((s, i) => {
      const done = ticks ? !!ticks[i] : i < at, now = i === at;
      return <li key={s} className={`flex min-w-0 items-center gap-2 ${compact ? `${i < steps.length - 1 ? "flex-1" : "shrink-0"} ${now ? "max-sm:flex-none" : ""}` : "flex-1"}`}>
        <button type="button" disabled={!onPick || (!ticks && i > at)} onClick={() => onPick?.(i)} aria-current={now ? "step" : undefined}
          className="flex min-w-0 items-center gap-2 text-left disabled:cursor-default">
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold transition-colors ${done ? "bg-emerald-600 text-white" : now ? "bg-primary-600 text-white ring-4 ring-primary-100" : "bg-background-200 text-foreground-500"}`}>
            {done ? <i className="ri-check-line" aria-hidden="true" /> : i + 1}</span>
          <span className={`truncate text-sm ${now ? "font-semibold text-foreground-900" : "text-foreground-500"} ${compact && !now ? "max-sm:sr-only" : ""}`}>{s}</span>
        </button>
        {i < steps.length - 1 ? <span className={`h-px flex-1 ${compact ? "min-w-2" : ""} ${done ? "bg-emerald-400" : "bg-background-200"}`} aria-hidden="true" /> : null}
      </li>;
    })}
  </ol>;
}

export function ResultCard({ title, lines, children, testId = "result-card" }: { title: string; lines: string[]; children?: ReactNode; testId?: string }) {
  return <section role="status" className="motion-safe:animate-[rise-in_.25s_ease-out] rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4" data-testid={testId}>
    <div className="flex items-start gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-600 text-lg text-white" aria-hidden="true"><i className="ri-check-line" /></span>
      <div className="min-w-0"><p className="font-semibold text-emerald-950">{title}</p>{lines.map((l) => <p key={l} className="text-sm text-emerald-900">{l}</p>)}</div>
    </div>
    {children ? <div className="mt-3">{children}</div> : null}
  </section>;
}

export function RefusalBanner({ error, onClose }: { error: { message: string; fix: string } | null; onClose?: () => void }) {
  if (!error) return null;
  return <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm" data-testid="refusal">
    <i className="ri-information-line mt-0.5 text-lg text-amber-600" aria-hidden="true" />
    <div className="min-w-0 flex-1"><p className="font-semibold text-amber-950">{error.message}</p><p className="mt-0.5 text-amber-900">{error.fix}</p></div>
    {onClose ? <button type="button" onClick={onClose} className="rounded p-1 text-amber-700 hover:bg-amber-100" aria-label="Dismiss"><i className="ri-close-line" aria-hidden="true" /></button> : null}
  </div>;
}

export function Skeleton({ className = "" }: { className?: string }) { return <span className={`block animate-pulse rounded-md bg-background-200 ${className}`} aria-hidden="true" />; }
export function CardSkeleton() {
  return <div className="rounded-2xl border border-background-200 bg-white p-4" data-testid="batch-card-skeleton">
    <div className="flex items-center justify-between"><Skeleton className="h-5 w-28" /><Skeleton className="h-5 w-16 rounded-full" /></div>
    <Skeleton className="mt-4 h-2 w-full" /><Skeleton className="mt-4 h-4 w-3/4" /><Skeleton className="mt-2 h-4 w-1/2" />
    <div className="mt-4 flex gap-2"><Skeleton className="h-6 w-6 rounded-full" /><Skeleton className="h-6 w-24" /></div>
  </div>;
}
