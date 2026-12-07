// BATCH-STUDENTS-POPUP (owner, 2026-12-03: "make the students clickable: a popup opens with the students enrolled, and clicking one shows
// the student's view"). The batch's students (cohort_detail) on the left; the picked student's Qualification / Enrolment view (the same
// EnrolmentDetail as the student page) on the right, with a link to the full student page.
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { EnrolmentDetail } from "@/pages/admin/lms/EnrolmentsWorkspacePage";

interface Member { enrolmentId: string; name: string; role: string; status: string; onBreak: boolean; waitingPrereq?: boolean }
// rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): who is in the batch, as cohort_detail sends it; layout only, no configurable value.
const ROLE: Record<string, string> = { home: "Home batch", add_on: "Unit place", guest: "Guest" };

export default function BatchStudentsDialog({ batchId, title, onClose }: { batchId: string; title: string; onClose: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [studentOf, setStudentOf] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState("");
  const [error, setError] = useState("");
  const [key, setKey] = useState(0);

  useEffect(() => {
    let live = true;
    void supabase.rpc("cohort_detail", { p_cohort: batchId }).then(async ({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setMembers([]); return; }
      const seen = new Map<string, Member>();
      for (const s of ((data as { students?: Member[] } | null)?.students ?? [])) if (!seen.has(s.enrolmentId)) seen.set(s.enrolmentId, s);
      const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
      setMembers(list);
      // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value.
      setPicked((p) => p || list[0]?.enrolmentId || "");
      if (list.length) {
        // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value.
        const { data: rows } = await supabase.from("intake_enrolments").select("id, student_id").in("id", list.map((m) => m.enrolmentId));
        if (live) setStudentOf(Object.fromEntries(((rows ?? []) as { id: string; student_id: string }[]).map((r) => [r.id, r.student_id])));
      }
    });
    return () => { live = false; };
  }, [batchId, key]);

  const current = useMemo(() => members?.find((m) => m.enrolmentId === picked), [members, picked]);

  return <Modal open title={`Students · ${title}`} width="max-w-6xl" onClose={onClose}>
    {/* // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value. */}
    <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]" data-testid="batch-students-dialog">
      <aside className="rounded-lg border border-background-200 p-1.5 md:max-h-[70vh] md:overflow-y-auto" aria-label="Students in the batch">
        {members === null ? <LoadingState variant="list" rows={5} label="Loading the students" /> : !members.length ? <p className="p-3 text-sm text-foreground-500">{error || "No students in this batch."}</p>
          // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value.
          : <ul>{members.map((m) => <li key={m.enrolmentId}><button type="button" aria-current={m.enrolmentId === picked ? "true" : undefined} onClick={() => setPicked(m.enrolmentId)}
              className={`mb-1 w-full rounded-lg border-l-4 px-2.5 py-2 text-left ${m.enrolmentId === picked ? "border-primary-500 bg-primary-50" : "border-transparent hover:bg-background-100"}`}>
              <span className="block text-sm font-semibold text-foreground-950">{m.name}</span>
              <span className="block text-[11px] text-foreground-500">{ROLE[m.role] ?? m.role}{m.onBreak ? " · on a break" : ""}{m.waitingPrereq ? " · waiting for PreReq" : ""}</span></button></li>)}</ul>}
      </aside>
      <section className="min-w-0">
        {current ? <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="font-heading text-base font-semibold text-foreground-950">{current.name}</p>
            {/* // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value. */}
            {studentOf[current.enrolmentId] ? <Link to={`/admin/students/${studentOf[current.enrolmentId]}?enrolment=${current.enrolmentId}`} onClick={onClose}
              className="inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline"><i className="ri-external-link-line" aria-hidden="true" />Open student page</Link> : null}
          </div>
          {/* // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value. */}
          <EnrolmentDetail key={`${current.enrolmentId}-${key}`} id={current.enrolmentId} compact onChanged={async () => { setKey((k) => k + 1); }} />
        </> : members?.length ? <p className="p-6 text-center text-sm text-foreground-500">Pick a student.</p> : null}
      </section>
    </div>
  </Modal>;
}
