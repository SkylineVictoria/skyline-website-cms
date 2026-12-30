// HR-SCREENS-COMPACT (owner 2026-12-29): one topic of an employee as a small card: its values as text, one short status, and its own Edit, opened in place. As on the student profile.
// rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): screen layout; no configurable value.
import type { ReactNode } from "react";

export interface InfoRow { label: string; value: ReactNode; testId?: string; /** Cannot be added here. */ fixed?: boolean; wide?: boolean }
/** An email address that breaks after its @ when it has to. */
export function EmailText({ value }: { value: string }) { const at = value.indexOf("@") + 1; return <span className="[overflow-wrap:anywhere]">{value.slice(0, at)}<wbr />{value.slice(at)}</span>; }
/** Names and values; a blank value is "Add", which opens the form it is typed in. */
export function InfoRows({ rows, onAdd }: { rows: InfoRow[]; onAdd?: () => void }) {
  return rows.length ? <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm">{rows.map((r) => <div key={r.label} className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3">
    <dt className="text-foreground-600">{r.label}</dt><dd className="min-w-0 break-words text-foreground-900" data-testid={r.testId}>{r.value || (onAdd && !r.fixed ? <button type="button" onClick={onAdd} aria-label={`Add ${r.label.toLowerCase()}`} className="cursor-pointer font-medium text-primary-700 hover:underline">Add</button> : <span className="text-foreground-500">Not set</span>)}</dd></div>)}</dl> : null;
}
export default function InfoCard({ title, status, rows = [], action = "Edit", onEdit, editing, more, children, className = "", plain = false, testId }: {
  title: string; status?: ReactNode; rows?: InfoRow[]; /** The words of its one button. */ action?: string; onEdit?: () => void; /** The form, in place of the values. */ editing?: ReactNode; /** Small extra buttons beside Edit. */ more?: ReactNode; /** Under the values. */ children?: ReactNode; className?: string; /** A section of a card, without a frame of its own (HR-PEOPLE-CLEAR). */ plain?: boolean; testId?: string;
}) {
  return <div className={`min-w-0 ${plain ? "" : "rounded-card border border-background-200 bg-background-50 p-4"} ${className}`} data-testid={testId}>
    <div className={`${plain ? "mb-1.5" : "mb-3"} flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1`}><div className="flex min-w-0 items-center gap-2"><h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>{editing ? null : status}</div>
      {editing ? null : <div className="flex items-center gap-3">{more}{onEdit ? <button type="button" onClick={onEdit} aria-label={`${action} ${title.toLowerCase()}`} className="inline-flex cursor-pointer items-center gap-1 rounded py-1 text-label font-semibold text-primary-700 hover:underline" data-testid={testId ? `${testId}-edit` : undefined}><i className="ri-edit-line" aria-hidden="true" />{action}</button> : null}</div>}</div>
    {editing ?? <>
      <InfoRows rows={rows} onAdd={onEdit} />
      {children}</>}
  </div>;
}
