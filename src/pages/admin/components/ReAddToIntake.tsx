import { useEffect, useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError, shortDate } from "@/pages/admin/lib/rto";
import SearchableSelect from "@/components/ui/SearchableSelect";

type Options = {
  applications: { id: string; reference: string; status: string; courseCode: string | null }[];
  intakes: { id: string; name: string; courseCode: string; courseName: string; startDate: string; endDate: string | null; load: string; ongoing?: boolean; joinDates?: { date: string; firstDay: boolean; unitCode: string | null; unitName: string | null }[] }[];
};

/**
 * Enrol in course (CONTINUOUS-ENROLMENT 6 F3: was "Re-add to intake"; a course's ongoing intake shows as "course · VoE / CoE" with the
 * master calendar's start dates). Re-add to intake (owner, 2026-11-23): after a course was deleted and created again, an Admin or RTO Manager links one of the
 * student's applications to an open intake of the new course and places the student there in one step, with a reason
 * (rto_readd_to_intake, 20261123191517). Shown on the CMS student page. The join date is day one or any unit start date
 * of the intake (joinDates, 20261123211517).
 */
/** "No application": enrol directly (owner 2026-12-03, ENROL-WITHOUT-APPLICATION). */
const DIRECT = "__direct";

export default function ReAddToIntake({ studentId, onDone }: { studentId: string; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Options | null>(null);
  const [application, setApplication] = useState("");
  const [intake, setIntake] = useState("");
  const [joinOn, setJoinOn] = useState("");
  // rule-policy: technical continuous-enrolment-6-4 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.4): the default reason text staff can edit; fixed, no configurable value.
  const [reason, setReason] = useState("Enrolled in the course by staff.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(""); setDone("");
    void supabase.rpc("rto_readd_options", { p_student: studentId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(friendlyDbError(e)); return; }
      const o = data as Options;
      setOptions(o);
      // Start with an application that lost its course, and an intake of the course it names (else the first one).
      const lost = o.applications.find((a) => !a.courseCode) ?? o.applications[0];
      setApplication(lost?.id ?? DIRECT);
      setIntake((o.intakes.find((i) => lost?.courseCode && i.courseCode === lost.courseCode) ?? o.intakes[0])?.id ?? "");
    });
    return () => { live = false; };
  }, [open, studentId]);

  const chosen = useMemo(() => options?.intakes.find((i) => i.id === intake), [options, intake]);
  const joinDates = useMemo(() => chosen?.joinDates ?? [], [chosen]);
  // A new intake starts on its first join date (day one, else the next unit start); none listed = today / day one.
  useEffect(() => { setJoinOn(joinDates[0]?.date ?? ""); }, [joinDates]);
  const submit = async () => {
    if (!application || !intake || !reason.trim()) return;
    setBusy(true); setError("");
    // ENROL-WITHOUT-APPLICATION (owner 2026-12-03): no application = the same staff placement the automatic placement uses
    // (rto_staff_place makes the student's "direct enrolment" application and links the Qualification to it).
    const { data, error: e } = application === DIRECT
      ? await supabase.rpc("rto_staff_place", { p_batch: intake, p_student: studentId, p_type: chosen?.load === "voe" ? "VoE" : "CoE", p_on: joinOn || null, p_reason: reason.trim() })
      : await supabase.rpc("rto_readd_to_intake", { p_student: studentId, p_application: application, p_intake: intake, p_reason: reason.trim(), p_on: joinOn || null });
    setBusy(false);
    if (e) { setError(friendlyDbError(e)); return; }
    const r = data as { batch?: string; joinedOn?: string } | null;
    // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol in a course and study load; wording only; fixed, no configurable value.
    setDone(`Enrolled in ${chosen?.ongoing ? `${chosen.courseCode} (${chosen.load === "coe" ? "CoE" : "VoE"})` : r?.batch ?? chosen?.name ?? "the course"}${r?.joinedOn ? `, joining ${shortDate(r.joinedOn)}` : ""}.`);
    onDone?.();
  };
  const field = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";

  return <>
    {/* // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol in a course and study load; wording only; fixed, no configurable value. */}
    <Button variant="outline" icon="ri-user-add-line" onClick={() => setOpen(true)}>Enrol in course</Button>
    <Modal closable={!busy} open={open} title="Enrol in course" width="max-w-lg" onClose={() => { if (!busy) setOpen(false); }}
      footer={<div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{done ? "Close" : "Cancel"}</Button>
        {/* // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol in a course and study load; wording only; fixed, no configurable value. */}
        {done ? null : <Button disabled={busy || !application || !intake || !reason.trim()} onClick={() => void submit()}>{busy ? "Enrolling…" : "Enrol"}</Button>}
      </div>}>
      <div className="space-y-3 text-sm">
        {/* // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol in a course and study load; wording only; fixed, no configurable value. */}
        <p className="text-foreground-600">Choose the course and study load (VoE or CoE) and the unit start they join on. Pick one of the student's applications to link it to that course, or enrol them without one.</p>
        {options === null && !error ? <LoadingState variant="spinner" label="Loading start dates" /> : null}
        {options ? <>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-600">Application</span>
            <SearchableSelect className={field} value={application} disabled={busy || !!done} onChange={(e) => setApplication(e.target.value)}>
              {options.applications.map((a) => <option key={a.id} value={a.id}>{a.reference} · {a.status.replace(/_/g, " ")} · {a.courseCode ?? "course missing"}</option>)}
              <option value={DIRECT}>No application (direct enrolment)</option>
            </SearchableSelect></label>
          {/* // rule-policy: technical enrol-without-application 2026-12-03 owner (ENROL-WITHOUT-APPLICATION): enrol with or without an application; wording only; fixed, no configurable value. */}
          {application === DIRECT ? <p className="text-xs text-foreground-500" data-testid="enrol-direct-note">The student is enrolled without an application; a direct-enrolment record is made for the course. Their AVETMISS details come from their Profile.</p> : null}
          <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-600">Course and study load</span>
            <SearchableSelect className={field} value={intake} disabled={busy || !!done} onChange={(e) => setIntake(e.target.value)}>
              {options.intakes.length ? null : <option value="">No course open for enrolment</option>}
              {options.intakes.map((i) => <option key={i.id} value={i.id}>{i.ongoing ? `${i.courseCode} ${i.courseName ?? ""} · ${i.load === "coe" ? "CoE (international)" : "VoE"}` : `${i.courseCode} · ${i.name} · ${i.load.toUpperCase()} · ${shortDate(i.startDate)}${i.endDate ? ` – ${shortDate(i.endDate)}` : ""}`}</option>)}
            </SearchableSelect></label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-600">Starts on</span>
            <SearchableSelect className={field} value={joinOn} disabled={busy || !!done || !chosen} onChange={(e) => setJoinOn(e.target.value)}>
              {joinDates.length ? null : <option value="">Today (no upcoming unit start)</option>}
              {joinDates.map((d) => <option key={d.date} value={d.date}>{shortDate(d.date)} · {d.firstDay ? "first day of the course cycle" : d.unitCode ? `${d.unitCode}${d.unitName ? ` ${d.unitName}` : ""}` : "unit start"}</option>)}
            </SearchableSelect></label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-600">Reason (kept on the record)</span>
            <textarea className={field} rows={2} maxLength={500} value={reason} disabled={busy || !!done} onChange={(e) => setReason(e.target.value)} /></label>
        </> : null}
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
        {done ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-green-800">{done}</p> : null}
      </div>
    </Modal>
  </>;
}
