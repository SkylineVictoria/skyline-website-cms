import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { listHolidays, type Holiday } from "@/lib/hrmsApi";
import { addDays, fmtDate } from "@/lib/hrTime";
import { hrNumber } from "@/lib/hrRules";

/** My HR > Holidays: the coming public holidays (Business Rule hrms.holidays_list_days_ahead; confirmed ones are paid days). */
export default function HolidaysList() {
  const [rows, setRows] = useState<Holiday[] | null>(null);
  const [error, setError] = useState("");
  const ahead = hrNumber("hrms.holidays_list_days_ahead", 365);
  const period = ahead === 365 ? "12 months" : `${ahead} days`;
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    listHolidays(today, addDays(today, ahead)).then(setRows, (e: unknown) => setError(e instanceof Error ? e.message : "The holidays could not be loaded."));
  }, [ahead]);
  return (
    <div data-testid="my-hr-holidays">
      {error ? <p role="alert" className="rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">{error}</p> : null}
      {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
      {!rows ? (error ? null : <LoadingState variant="list" label="Loading holidays" />) : rows.length ? (
        <ul className="divide-y divide-background-200">
          {rows.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm" data-testid={`my-holiday-${h.date}`}>
              <span className="text-foreground-800">{fmtDate(h.date)} · {h.name}{h.isOptional ? " (optional: pick it under Optional holidays)" : ""}</span>
              <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${h.status === "confirmed" ? "bg-secondary-50 text-secondary-900" : "bg-background-200 text-foreground-700"}`}>{h.status === "confirmed" ? "Confirmed" : "To be confirmed"}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-foreground-600">No public holidays listed for the next {period}.</p>}
    </div>
  );
}
