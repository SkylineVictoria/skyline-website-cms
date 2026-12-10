import { useEffect, useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { ConfirmDialog } from "./ActionDrawer";
import type { StatusResult } from "./StatusDialogs";
import { FORM_LABEL } from "@/components/shared/application-form/Field";
import { supabase } from "@/pages/admin/lib/supabase";
import type { StatusAction } from "@/lib/applicationStatuses";
import { changeApplicationStatus } from "@/pages/agency/lib/portalApplications";
import SearchableSelect from "@/components/ui/SearchableSelect";

type JoinDate = { date: string; firstDay: boolean; unitCode: string | null; unitName: string | null };
type Intake = { id: string; name: string; courseCode: string; courseName?: string; startDate: string; endDate: string | null; load: string; ongoing?: boolean; joinDates?: JoinDate[] };
type Options = { studentId: string; courseCodes: string[]; intakes: Intake[] };

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "2-digit", month: "short", year: "numeric" });

/**
 * ACTIVE-NEEDS-INTAKE (owner, 2026-11-23): moving an application to Active first asks for the intake and the join date (day one or a
 * unit start). The student is placed (rto_activate_in_intake), then the status moves; the database refuses Active without a
 * placement in an intake of the application's course (a0_application_active_guard, 20261123221517).
 */
export default function ActivateInIntakeDialog({ application, action, onClose, onDone }: {
  application: { id: string; studentName: string };
  action: StatusAction;
  onClose: () => void;
  onDone: (result: StatusResult) => void;
}) {
  const [options, setOptions] = useState<Options | null>(null);
  const [intake, setIntake] = useState("");
  const [joinOn, setJoinOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void supabase.rpc("rto_activate_options", { p_application: application.id }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const o = data as Options;
      // Only intakes of the application's course; if it names no course that still exists, every open intake.
      const own = o.intakes.filter((i) => o.courseCodes.includes(i.courseCode));
      const list = own.length ? own : o.intakes;
      setOptions({ ...o, intakes: list });
      setIntake(list[0]?.id ?? "");
    });
    return () => { live = false; };
  }, [application.id]);

  const chosen = useMemo(() => options?.intakes.find((i) => i.id === intake), [options, intake]);
  const joinDates = useMemo(() => chosen?.joinDates ?? [], [chosen]);
  useEffect(() => { setJoinOn(joinDates[0]?.date ?? ""); }, [joinDates]);

  const confirm = async () => {
    if (!intake) { setError("Choose the course and study load."); return; }
    if (!joinOn) { setError("Choose a start date (a unit start)."); return; }
    setBusy(true); setError("");
    try {
      const placed = await supabase.rpc("rto_activate_in_intake", { p_application: application.id, p_intake: intake, p_on: joinOn, p_reason: "Activated" });
      if (placed.error) throw new Error(placed.error.message);
      // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol in a course and study load; wording only; fixed, no configurable value.
      onDone(await changeApplicationStatus(application.id, action.action, { note: `Enrolled in ${chosen?.ongoing ? `${chosen.courseCode} (${chosen.load === "coe" ? "CoE" : "VoE"})` : chosen?.name ?? "the course"} from ${joinOn}` }));
    } catch (e) { setError(e instanceof Error ? e.message : "The student could not be activated."); }
    finally { setBusy(false); }
  };

  const field = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40";
  return (
    <ConfirmDialog title="Activate" confirmLabel={busy ? "Activating…" : "Activate"} busy={busy} onClose={onClose} onConfirm={() => void confirm()}
      /* // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol in a course and study load; wording only; fixed, no configurable value. */
      body={`${application.studentName || "The student"} becomes Active once enrolled. Choose the course, VoE or CoE, and the unit they start with.`}>
      <div className="mt-2 space-y-3">
        {options === null && !error ? <LoadingState variant="spinner" label="Loading start dates" /> : null}
        {options ? <>
          <label className="block"><span className={`${FORM_LABEL} mb-1 block`}>Course and study load</span>
            <SearchableSelect className={field} value={intake} disabled={busy} onChange={(e) => setIntake(e.target.value)} data-testid="activate-intake">
              {options.intakes.length ? null : <option value="">This course is not open for enrolment</option>}
              {options.intakes.map((i) => <option key={i.id} value={i.id}>{i.ongoing ? `${i.courseCode} ${i.courseName ?? ""} · ${i.load === "coe" ? "CoE (international)" : "VoE"}` : `${i.courseCode} · ${i.name} · ${i.load.toUpperCase()} · day(i.startDate)${i.endDate ? ` – day(i.endDate)` : ""}`}</option>)}
            </SearchableSelect></label>
          <label className="block"><span className={`${FORM_LABEL} mb-1 block`}>Starts on (unit)</span>
            <SearchableSelect className={field} value={joinOn} disabled={busy || !chosen} onChange={(e) => setJoinOn(e.target.value)} data-testid="activate-join">
              {joinDates.length ? null : <option value="">No upcoming unit start</option>}
              {joinDates.map((d) => <option key={d.date} value={d.date}>{day(d.date)} · {d.firstDay ? "first day of the course cycle" : d.unitCode ? `${d.unitCode}${d.unitName ? ` ${d.unitName}` : ""}` : "unit start"}</option>)}
            </SearchableSelect></label>
        </> : null}
        {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    </ConfirmDialog>
  );
}
