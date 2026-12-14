import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";

type Mark = "present" | "late" | "absent" | "excused";
type Register = { sessionId: string; date: string; start: string; end: string; state: "new" | "draft" | "final"; canChangeFinal: boolean;
  // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value.
  students: { enrolmentId: string; name: string; status: Mark | null; role?: "home" | "add_on" | "guest" | null; /** STUDENT-ABSENCE: approved leave that day */ onLeave?: boolean }[];
  offRegister?: { enrolmentId: string; name: string; reason: string }[] };
const MARKS: Mark[] = ["present", "late", "absent", "excused"];
const LABEL: Record<Mark, string> = { present: "Present", late: "Late", absent: "Absent", excused: "Excused" };
const TONE: Record<Mark, string> = { present: "bg-green-100 text-green-800", late: "bg-amber-100 text-amber-800", absent: "bg-red-100 text-red-700", excused: "bg-background-200 text-foreground-800" };

/** Every student not marked yet on a register that is not final starts as Present, so the trainer only taps the exceptions. */
function startingMarks(r: Pick<Register, "state" | "students">): Record<string, Mark> {
  // rule-policy: technical ui-prefill A new register is only pre-filled on screen; nothing is saved until the trainer saves and the server checks every mark.
  return Object.fromEntries(r.students.flatMap((s) => (s.status ? [[s.enrolmentId, s.status]] : r.state !== "final" ? [[s.enrolmentId, "present" as Mark]] : [])));
}

/**
 * The register of one class (ATTENDANCE-VIEWS, owner 2026-12-02: "the trainer can finish it with ease"): every student with one mark,
 * everyone starting as Present; tapping a name moves Present → Late → Absent → Excused; one Finish class button saves the final register.
 */
// rule-policy: technical saved-callback Tells the caller which state was saved so its list can update.
export default function TrainerAttendanceDialog({ sessionId, title, onClose, onSaved, side = false }: { sessionId: string; title: string; onClose: () => void; onSaved?: (state: "draft" | "final") => void;
  /** Slide in from the right (the Resource calendar) instead of the centred sheet. */ side?: boolean }) {
  const [reg, setReg] = useState<Register | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    supabase.rpc("trainer_session_attendance", { p_session: sessionId }).then(({ data, error: e }) => {
      if (e) { setError(e.message); return; }
      const r = data as Register;
      setReg(r);
      setMarks(startingMarks(r));
    });
  }, [sessionId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const locked = reg?.state === "final" && !reg.canChangeFinal;
  const tap = (id: string) => { if (locked) return; setMarks((x) => ({ ...x, [id]: MARKS[(MARKS.indexOf(x[id] ?? "excused") + 1) % MARKS.length] })); };
  const counts = MARKS.map((m) => [m, Object.values(marks).filter((v) => v === m).length] as const).filter(([, n]) => n > 0);
  const finish = async () => {
    if (!reg) return;
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    if (reg.students.some((s) => !marks[s.enrolmentId])) { setError("Tap every student before finishing the class."); return; }
    setBusy(true); setError("");
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    const { error: e } = await supabase.rpc("trainer_session_attendance_save", { p_session: sessionId, p_state: "final",
      p_marks: Object.entries(marks).map(([enrolmentId, status]) => ({ enrolmentId, status })) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setReg({ ...reg, state: "final" });
    setDone(true);
    onSaved?.("final");
    window.setTimeout(onClose, 700);
  };

  return (
    <div className={side ? "fixed inset-0 z-[80] bg-foreground-950/30" : "popup-drawer fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-3"} onClick={onClose}>
      {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
      <section role="dialog" aria-modal="true" aria-label="Attendance" onClick={(e) => e.stopPropagation()}
        className={side ? "drawer-panel absolute inset-y-0 right-0 flex w-full max-w-md flex-col border-l border-background-200 bg-white shadow-2xl" : "flex h-[92dvh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl sm:h-auto sm:max-h-[90dvh] sm:rounded-3xl"}>
        <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div className="min-w-0"><h2 className="truncate font-heading text-lg font-bold text-foreground-950">{title}</h2>
            <p className="text-xs text-foreground-500">{locked ? "Finished. Ask an RTO Manager if something needs changing." : "Tap a name to change it"}</p></div>
          {/* DRAWER-CLOSE-BUTTON (owner, 2026-12-07: "check all drawers and insert a cancel button"): a plain Close button on the right */}
          <button type="button" aria-label="Close" title="Close (Esc)" onClick={onClose} className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2.5 text-sm font-semibold text-foreground-700 hover:bg-background-100 shrink-0"><i className="ri-close-line text-lg" aria-hidden="true" />Close</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          {error ? <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
          {!reg ? (!error ? <LoadingState variant="list" label="Loading students" className="py-4" /> : null)
            : !reg.students.length ? <p className="py-8 text-center text-sm text-foreground-500">No students in this class on this day.</p>
            /* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */
            : <ul data-testid="attendance-register">{reg.students.map((s) => {
              const m = marks[s.enrolmentId];
              return <li key={s.enrolmentId}>
                {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
                <button type="button" disabled={locked} onClick={() => tap(s.enrolmentId)} aria-label={`${s.name}: ${m ? LABEL[m] : "not marked"}`}
                  /* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */
                  className="flex w-full select-none items-center justify-between gap-3 border-b border-background-100 py-3.5 text-left disabled:cursor-default">
                  <span className="min-w-0 truncate text-[15px] font-semibold text-foreground-900">{s.name}</span>
                  {s.onLeave ? <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-2xs font-semibold text-sky-800" data-testid="register-on-leave">On leave</span> : null}
                  <span className={`min-w-[84px] rounded-full px-3 py-1 text-center text-sm font-bold ${m ? TONE[m] : "bg-background-100 text-foreground-400"}`}>{m ? LABEL[m] : "—"}</span>
                </button></li>;
            })}</ul>}
          {reg?.offRegister?.length ? <p className="mt-3 text-xs text-foreground-400" data-testid="off-register">Not in class today: {reg.offRegister.map((o) => `${o.name} (${o.reason})`).join(", ")}</p> : null}
        </div>
        {reg && reg.students.length && !locked ? (
          <footer className="border-t border-background-200 px-5 pb-5 pt-3">
            <p className="mb-2 text-center text-xs text-foreground-500">{counts.map(([m, n]) => `${n} ${m}`).join(" · ")}</p>
            {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
            <button type="button" disabled={busy || done} onClick={() => void finish()} data-testid="attendance-finish"
              className={`w-full rounded-xl py-3.5 text-base font-bold text-white disabled:opacity-80 ${done ? "bg-green-700" : "bg-primary-600 hover:bg-primary-700"}`}>
              {done ? "Finished ✓" : busy ? "Saving…" : reg.state === "final" ? "Save changes" : "Finish class"}</button>
          </footer>
        ) : null}
      </section>
    </div>
  );
}
