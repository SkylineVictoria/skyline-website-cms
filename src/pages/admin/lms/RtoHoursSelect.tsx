// HOURS-CHOICES (owner 2026-12-18): a unit's nominal hours (Your RTO hours) are picked from 20, 40, 60, 80, 100 or 120 only; the database refuses
// any other value. A unit saved earlier with another value shows it as "not allowed" until one of the choices is picked.
// rule-policy: technical hours-choices 2026-12-18 owner (HOURS-CHOICES): the choices come from the fixed rule; no configurable value.
import type { KeyboardEvent, MouseEvent } from "react";
import { Select } from "@/pages/admin/components/ui";
import { RTO_HOURS_CHOICES, rtoHoursAllowed } from "@/pages/admin/lib/rto";

export default function RtoHoursSelect({ value, onValue, label, className = "" }: { value: number; onValue: (hours: number) => void; label: string; className?: string }) {
  const odd = value > 0 && !rtoHoursAllowed(value);
  const stop = { onClick: (e: MouseEvent) => e.stopPropagation(), onKeyDown: (e: KeyboardEvent) => e.stopPropagation() };
  return <span {...stop}><Select aria-label={label} value={value > 0 ? String(value) : ""} onChange={(e) => { if (e.target.value) onValue(Number(e.target.value)); }}
    className={`!w-24 !py-1 text-right font-semibold ${odd ? "!border-red-400" : ""} ${className}`} data-testid="rto-hours-select">
    {value > 0 ? null : <option value="">Pick…</option>}
    {odd ? <option value={String(value)} disabled>{value} (not allowed)</option> : null}
    {RTO_HOURS_CHOICES.map((h) => <option key={h} value={String(h)}>{h}</option>)}
  </Select></span>;
}
