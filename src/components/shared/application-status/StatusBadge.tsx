import type { ReactNode } from "react";
import { badgeColors, useApplicationStatuses, type StatusDefinition } from "@/lib/applicationStatuses";

// STUDENT-TO-SIGN-PILL (owner 2026-12-21): the one status pill for every application status on every screen: as wide as its words (never
// stretched to the column, never wrapped, never a grey disabled box), centred, the status's own colour, its icon and hint (tooltip).
// rule-policy: technical student-to-sign-pill 2026-12-21 owner (STUDENT-TO-SIGN-PILL): layout only, no configurable value.
export const PILL_CLASS = "inline-flex w-auto max-w-none shrink-0 items-center justify-center gap-1 !whitespace-nowrap rounded-full border font-semibold leading-none";
export function StatusPill({ info, status, label, size = "sm", trailing, className = "" }: { info: StatusDefinition | undefined; status?: string; label?: string; size?: "sm" | "md"; trailing?: ReactNode; className?: string }) {
  const colors = info ? badgeColors(info.color) : null;
  const sizeClass = size === "sm" ? "h-6 px-2 text-[11px]" : "h-7 px-2.5 text-xs";
  return (
    <span data-testid="status-badge" data-status={status ?? info?.value} title={info?.hint || undefined} style={colors ?? undefined}
      className={`${PILL_CLASS} ${sizeClass} ${colors ? "" : "border-background-300 text-foreground-500"} ${className}`}>
      {info?.icon ? <i className={`${info.icon} text-[0.95em] leading-none`} aria-hidden="true" /> : null}
      <span>{label ?? info?.label ?? "\u2014"}</span>{trailing}
    </span>
  );
}

/**
 * An application's status as a read-only badge: the label and colour from the database's status catalogue only. While it loads, a
 * placeholder; when the catalogue could not be read, "—" (the page shows "Couldn't load statuses · Retry"); never the raw key.
 */
export default function StatusBadge({ status, size = "md" }: { status: string; size?: "sm" | "md" }) {
  const workflow = useApplicationStatuses();
  const info = workflow.statuses.find((s) => s.value === status);
  const sizeClass = size === "sm" ? "px-2 py-0.5 text-2xs" : "px-2.5 py-1 text-xs";
  if (!workflow.ready) {
    return workflow.error
      ? <span data-testid="status-badge" data-status={status} title="Couldn't load statuses" className={`inline-flex rounded-full border border-background-300 text-foreground-400 ${sizeClass}`}>—</span>
      : <span data-testid="status-badge" data-status={status} className={`inline-flex rounded-full border border-background-200 ${sizeClass}`}><span className="inline-block h-3 w-14 animate-pulse rounded bg-background-200" aria-label="Loading status" /></span>;
  }
  return <StatusPill info={info} status={status} size={size} />;
}

/** "Final": a status no action leaves (Rejected, Withdrawn). */
export function FinalBadge() {
  return <span className="inline-flex items-center gap-1 rounded-full border border-background-300 px-2 py-0.5 text-2xs font-medium text-foreground-500" data-testid="final-badge"
    title="A final status: no further action"><i className="ri-lock-line" aria-hidden="true" />Final</span>;
}

/** The status configuration could not be read: say so where statuses and actions should be, with Retry. */
export function StatusConfigError({ compact = false }: { compact?: boolean }) {
  const workflow = useApplicationStatuses();
  if (!workflow.error) return null;
  return (
    <span role="alert" data-testid="status-config-error" title={workflow.error}
      className={`inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 text-red-800 ${compact ? "px-1.5 py-0.5 text-2xs" : "px-2.5 py-1 text-xs"}`}>
      <i className="ri-error-warning-line" aria-hidden="true" />Couldn&rsquo;t load statuses
      <span aria-hidden="true">&middot;</span>
      <button type="button" onClick={workflow.retry} className="cursor-pointer font-semibold underline underline-offset-2">Retry</button>
    </span>
  );
}
