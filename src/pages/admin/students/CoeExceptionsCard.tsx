import { useEffect, useState } from "react";
import { Card } from "@/pages/admin/components/ui";
import { formatDate } from "@/pages/agency/lib/portalData";
import { weekExceptions, type WeekExceptionRow } from "@/pages/admin/lib/deferralAlerts";

// rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): at most 2 weeks over the CoE weekly hours per student (database trigger); no configurable value.
const LIMIT = 2;

/** COE-WEEK-EXCEPTION (owner, 2026-12-04: "show me where to see exceptions used per student"): the weeks this student was allowed over the CoE weekly hours. */
export default function CoeExceptionsCard({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<WeekExceptionRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    weekExceptions(studentId).then((r) => { if (live) setRows(r); }, (e: Error) => { if (live) { setRows([]); setError(e.message); } });
    return () => { live = false; };
  }, [studentId]);
  const used = rows?.length ?? 0;
  return (
    <Card className="p-5"><div data-testid="coe-exceptions-card">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-base font-semibold text-foreground-900">CoE week exceptions</h2>
        {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value. */}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${used >= LIMIT ? "bg-red-50 text-red-700" : used ? "bg-amber-50 text-amber-800" : "bg-foreground-100 text-foreground-700"}`} data-testid="coe-exceptions-used">
          {rows ? `${used} of ${LIMIT} used` : "Loading…"}
        </span>
      </div>
      {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value. */}
      <p className="mb-3 text-xs text-foreground-500">Weeks this student may go over the CoE weekly hours (catch-up classes). {LIMIT} at most; set in the Return wizard.</p>
      {error ? <p className="text-sm text-red-700">{error}</p> : rows && rows.length === 0 ? <p className="text-sm text-foreground-500">None used.</p> : rows ? (
        <ul className="divide-y divide-foreground-100 text-sm">
          {rows.map((r) => (
            <li key={r.week} className="py-2">
              <div className="font-medium text-foreground-900">Week of {formatDate(r.week)}</div>
              <div className="text-foreground-700">{r.reason}</div>
              {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value. */}
              <div className="text-xs text-foreground-500">Allowed by {r.by ?? "staff"} on {formatDate(r.at)}</div>
            </li>
          ))}
        </ul>
      ) : null}
    </div></Card>
  );
}
