// ATTENDANCE-APPROVALS (owner 2026-12-24): the shared reason box (label, counter, tick) and the button that says what is still missing.
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): layout; the limit is in src/lib/reason.ts and the database.
import { useId, type ComponentProps } from "react";
import { Button, TextArea } from "@/pages/admin/components/ui";
import { REASON_MIN, reasonLength, reasonReady } from "@/lib/reason";

export default function ReasonBox({ value, onChange, label = "Reason", hint, max = 500, rows = 3, testId, autoFocus }: {
  value: string; onChange: (value: string) => void; label?: string; hint?: string; max?: number; rows?: number; testId?: string; autoFocus?: boolean;
}) {
  const id = useId(), ready = reasonReady(value);
  return <div>
    <label htmlFor={id} className="mb-1.5 block text-label font-medium text-foreground-800">{label} (at least {REASON_MIN} characters)</label>
    <TextArea id={id} rows={rows} value={value} maxLength={max} autoFocus={autoFocus} aria-describedby={`${id}-count`} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
    <p id={`${id}-count`} className={`mt-1 flex items-center gap-1 text-xs ${ready ? "font-semibold text-foreground-800" : "text-foreground-600"}`} data-testid="reason-count">
      {ready ? <><i className="ri-check-line" aria-hidden="true" />Long enough</> : `${reasonLength(value)} of ${REASON_MIN}`}{hint ? <span className="font-normal text-foreground-600"> · {hint}</span> : null}</p>
  </div>;
}

/** A button that stays grey while something is missing, with what is missing written under it. */
export function NeedsButton({ missing, disabled, children, ...rest }: ComponentProps<typeof Button> & { missing: string[] }) {
  const left = missing.filter(Boolean);
  return <span className="inline-flex max-w-full flex-col items-end gap-1">
    <Button {...rest} disabled={disabled || left.length > 0}>{children}</Button>
    {left.length ? <span className="text-right text-xs text-foreground-600" data-testid="still-missing">Still needed: {left.join(" and ")}</span> : null}
  </span>;
}
