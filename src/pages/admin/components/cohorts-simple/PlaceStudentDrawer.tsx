// COHORTS-SIMPLE · Place student (owner 2026-12-17): from the Simple view, pick a student of this course who has no batch yet, then the
// 3-step placement (PlaceStudent). The database checks every rule.
// rule-policy: technical cohorts-simple 2026-12-17 owner (COHORTS-SIMPLE): layout and wording only; no configurable value.
import { useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import PlaceStudent from "./PlaceStudent";
import { Avatar, Skeleton } from "./batchKit";
import { btnGhost, field, SIDE_LABEL, type Side } from "./batchUtil";

type Waiting = { key: string; enrolmentId: string | null; studentId: string; name: string; missing: string[] };
type EnrolOpt = { studentId: string; name: string; calendar: Side; courses: string[]; missing: string[]; chosen?: Record<string, { calendar: Side | null; start?: string | null }> };

export default function PlaceStudentDrawer({ courseId, courseLabel, side, onClose, onDone }: { courseId: string; courseLabel: string; side: Side; onClose: () => void; onDone: (message: string) => void }) {
  const [list, setList] = useState<Waiting[] | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [who, setWho] = useState<Waiting | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // START-THREE: the start each student picked on their enrolment form (intake_enrol_options), used as their start
  const [formStart, setFormStart] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    void (async () => {
      // waiting: enrolments of the course with no batch, and (as Assign lists them) applicants of the course with no enrolment yet
      const [{ data: en }, { data: gs }, { data: eo }] = await Promise.all([
        supabase.from("intake_enrolments").select("id,student_id,status,home_cohort_id,intake:course_intakes(study_load)").eq("course_id", courseId).is("archived_at", null),
        supabase.from("cohort_groups").select("id,imported").eq("course_id", courseId).eq("calendar", side).is("archived_at", null).order("created_at"),
        supabase.rpc("intake_enrol_options"),
      ]);
      const allOpts = ((eo ?? {}) as { students?: EnrolOpt[] }).students ?? [];
      if (live) setFormStart(new Map(allOpts.filter((x) => x.chosen?.[courseId]?.start).map((x) => [x.studentId, x.chosen?.[courseId]?.start as string])));
      const applicants = allOpts
        .filter((x) => x.courses.includes(courseId) && (x.chosen?.[courseId]?.calendar ?? x.calendar) === side);
      const all = (en ?? []) as unknown as { id: string; student_id: string; status: string; home_cohort_id: string | null; intake: { study_load: string | null } | null }[];
      const hasEnrolment = new Set(all.map((r) => r.student_id));
      const rows = all.filter((r) => !r.home_cohort_id && (r.status === "active" || r.status === "deferred"))
        .filter((r) => ((r.intake?.study_load ?? "coe").toLowerCase() === "voe" ? "voe" : "coe") === side);
      const ids = [...new Set(rows.map((r) => r.student_id))];
      const { data: ps } = ids.length ? await supabase.from("enrollment_students").select("id,full_name").in("id", ids) : { data: [] };
      const names = new Map(((ps ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? "Student"]));
      if (!live) return;
      const groups = (gs ?? []) as { id: string; imported: boolean | null }[];
      setGroup((groups.find((g) => !g.imported) ?? groups[0])?.id ?? null);
      const enrolled = rows.map((r) => ({ key: r.id, enrolmentId: r.id, studentId: r.student_id, name: names.get(r.student_id) ?? "Student", missing: [] as string[] }));
      const fresh = applicants.filter((a) => !hasEnrolment.has(a.studentId))
        .map((a) => ({ key: a.studentId, enrolmentId: null, studentId: a.studentId, name: a.name || "Student", missing: a.missing ?? [] }));
      setList([...enrolled, ...fresh].sort((a, b) => Number(a.missing.length > 0) - Number(b.missing.length > 0) || a.name.localeCompare(b.name)));
    })();
    return () => { live = false; };
  }, [courseId, side]);
  const shown = useMemo(() => (list ?? []).filter((w) => !q.trim() || w.name.toLowerCase().includes(q.trim().toLowerCase())), [list, q]);
  return <Drawer title={who ? `Place ${who.name}` : "Place student"} width="narrow" onClose={() => { if (busy) return; if (message) onDone(message); else onClose(); }} testId="place-student">
    <div className="space-y-4">
      <p className="text-sm text-foreground-600">{courseLabel} · {SIDE_LABEL[side]}</p>
      {who ? <>
        {!message ? <button type="button" className={btnGhost} onClick={() => setWho(null)} disabled={busy}><i className="ri-arrow-left-line" aria-hidden="true" />Another student</button> : null}
        <PlaceStudent studentId={who.studentId} courseId={courseId} side={side} groupId={group} enrolmentId={who.enrolmentId} fixedStart={formStart.get(who.studentId) ?? null} onBusy={setBusy} onSaved={(_r, m) => setMessage(m)} />
      </> : <>
        <input className={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search student" aria-label="Search student" data-testid="place-student-search" />
        {!list ? <><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></>
          : !shown.length ? <p className="rounded-xl border border-dashed border-background-300 p-4 text-sm text-foreground-600">{list.length ? "No student matches." : `Every ${SIDE_LABEL[side]} student of this course is already in a batch.`}</p>
          : <ul className="space-y-2">{shown.map((w) => <li key={w.key}><button type="button" onClick={() => setWho(w)} disabled={w.missing.length > 0} data-testid={`place-student-${w.key}`}
            title={w.missing.length ? `Add these on the student's profile first: ${w.missing.join(", ")}` : undefined}
            className="flex w-full items-center gap-3 rounded-xl border border-background-200 bg-white p-3 text-left enabled:hover:border-primary-300 enabled:hover:bg-primary-50/40 disabled:cursor-not-allowed disabled:opacity-60">
            <Avatar name={w.name} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{w.name}</span>
              {w.missing.length ? <span className="block truncate text-xs text-amber-800">Add on the profile first: {w.missing.join(", ")}</span> : null}</span>
            <span className="shrink-0 text-xs text-foreground-500">{w.enrolmentId ? "No batch yet" : "Applicant"}</span></button></li>)}</ul>}
      </>}
    </div>
  </Drawer>;
}
