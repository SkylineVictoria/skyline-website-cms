// INDUCTION-SESSIONS (owner 2026-12-09): the induction status line on the application and student drawers: "Awaiting induction",
// "Signed, awaiting staff confirmation" or "Inducted <date> by <staff> (<campus>)" (public.induction_status). Nothing when the
// application has no induction yet.
import { useEffect, useState } from "react";
import { auDate, inductionStatus, type InductionStatusEntry } from "@/lib/induction";
import { inductionStatusLine } from "@/lib/inductionSession";

const TONE: Record<string, string> = {
  awaiting: "border-amber-200 bg-amber-50 text-amber-900",
  signed: "border-sky-200 bg-sky-50 text-sky-900",
  inducted: "border-green-200 bg-green-50 text-green-900",
};

export default function InductionStatusLine({ applicationId, studentId }: { applicationId?: string; studentId?: string }) {
  const [rows, setRows] = useState<InductionStatusEntry[]>([]);
  useEffect(() => {
    let live = true;
    if (!applicationId && !studentId) return;
    inductionStatus({ applicationId, studentId }).then((r) => { if (live) setRows(r); }, () => { if (live) setRows([]); });
    return () => { live = false; };
  }, [applicationId, studentId]);
  const shown = rows.filter((r) => r.state);
  if (!shown.length) return null;
  return <div className="flex flex-wrap gap-2" data-testid="induction-status-line">
    {shown.map((r) => <span key={r.applicationId} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE[r.state!]}`}>
      <i className="ri-user-follow-line" aria-hidden="true" />
      {inductionStatusLine(r, auDate)}{studentId && shown.length > 1 && r.reference ? ` · ${r.reference}` : ""}
    </span>)}
  </div>;
}
