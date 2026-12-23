// MULTI-COURSE (owner 2026-12-23, MC-1): a Tentative course that may not start yet says what it waits for, e.g. "Certificate IV can't start
// yet: Certificate III is not finished (study done, $800 still owed)." The database refuses the start with the same words.
// rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { getQualification } from "@/lib/qualification";
import { useDataChanged } from "@/lib/liveData";

export default function CourseWaitingLine({ enrolmentId }: { enrolmentId: string }) {
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setMessage((await getQualification(enrolmentId)).startCheck?.message ?? null); } catch { setMessage(null); }
  }, [enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!message) return null;
  // rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  return <p role="status" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="course-waiting">
    <i className="ri-time-line mt-0.5" aria-hidden="true" /><span><b>Waiting:</b> {message}</span></p>;
}
