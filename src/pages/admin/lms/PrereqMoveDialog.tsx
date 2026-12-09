import { useEffect, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";

// PREREQ-ON-DEMAND (owner, 2026-12-09): an Admin moves one student's PreReq, or the whole run, to the run for another Regular unit start.
interface Option { target: string; start: string; end: string; units: string; current: boolean }
interface Options {
  current: { start?: string | null; end?: string | null; units?: { code: string }[] } | null;
  waiting: boolean; finished: boolean; runStudents: number; options: Option[];
}
interface Result { moved: number; target: string; following: string | null; warnings: string[] }

const fmt = (d?: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export default function PrereqMoveDialog({ enrolmentId, onClose, onDone }: { enrolmentId: string; onClose: () => void; onDone: (message: string) => void }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [wholeRun, setWholeRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    let live = true;
    // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the options come from prereq_move_options.
    supabase.rpc("prereq_move_options", { p_enrolment: enrolmentId }).then(({ data, error: failure }) => {
      if (!live) return;
      if (failure) setError(failure.message);
      else setOpts(data as Options);
    });
    return () => { live = false; };
  }, [enrolmentId]);

  const started = Boolean(opts?.current?.start && opts.current.start <= new Date().toISOString().slice(0, 10));
  const apply = async () => {
    setBusy(true); setError("");
    // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): prereq_move holds every check.
    const { data, error: failure } = await supabase.rpc("prereq_move", { p_enrolment: enrolmentId, p_target: target, p_reason: reason.trim(), p_whole_run: wholeRun });
    setBusy(false);
    if (failure) { setError(failure.message); return; }
    setResult(data as Result);
  };

  return (
    <Modal open title="Move PreReq" onClose={result ? () => onDone(`PreReq moved (${result.moved} student${result.moved === 1 ? "" : "s"}).`) : onClose}>
      <div className="space-y-3 text-sm" data-testid="prereq-move">
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
        {!opts && !error ? <p className="text-foreground-600">Loading…</p> : null}
        {result ? <>
          <p className="rounded-md bg-green-50 px-3 py-2 text-green-800">Moved {result.moved} student{result.moved === 1 ? "" : "s"} to the PreReq for the Regular start on {fmt(result.target)}.</p>
          {result.warnings.map((w) => <p key={w} className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">{w}</p>)}
          <div className="flex justify-end">
            <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 font-medium text-white" onClick={() => onDone(`PreReq moved (${result.moved} student${result.moved === 1 ? "" : "s"}).`)}>Done</button>
          </div>
        </> : opts ? <>
          <p className="text-foreground-700">Current PreReq: {opts.current?.start ? `${fmt(opts.current.start)} – ${fmt(opts.current.end)} (${(opts.current.units ?? []).map((u) => u.code).join(", ")})` : "none yet"}
            {opts.waiting ? " · Waiting for PreReq result" : ""}</p>
          {opts.finished ? <p className="rounded-md bg-background-100 px-3 py-2">This student's PreReq is already finished; there is nothing to move.</p> : <>
            {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): no options shown when prereq_move_options offers none. */}
            {opts.options.length === 0 ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">No PreReq run fits before an upcoming Regular unit start.</p> : (
              <fieldset className="space-y-1">
                <legend className="mb-1 font-medium text-foreground-800">Regular unit start to prepare for</legend>
                {opts.options.map((o) => (
                  <label key={o.target} className={`flex items-start gap-2 rounded-md border px-2 py-1.5 ${o.current ? "border-background-200 text-foreground-400" : "border-background-200 hover:bg-background-100"}`}>
                    <input type="radio" name="prereq-target" value={o.target} disabled={o.current} checked={target === o.target} onChange={() => setTarget(o.target)} className="mt-0.5" />
                    <span>Regular start {fmt(o.target)} · PreReq {fmt(o.start)} – {fmt(o.end)}<span className="block text-xs text-foreground-500">{o.units}{o.current ? " · current run" : ""}</span></span>
                  </label>
                ))}
              </fieldset>
            )}
            {opts.runStudents > 1 ? <label className="flex items-center gap-2">
              <input type="checkbox" checked={wholeRun} onChange={(e) => setWholeRun(e.target.checked)} />
              Move the whole run ({opts.runStudents} students)
            </label> : null}
            {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): a notice only; prereq_move checks and warns server-side. */}
            {started ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">The current PreReq run has already started; its attendance stays with it.</p> : null}
            <p className="text-xs text-foreground-600">The student joins the Regular units only when the PreReq is finished (Competent with office use done); otherwise they wait for the following unit start.</p>
            <label className="block">
              <span className="font-medium text-foreground-800">Reason</span>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 w-full rounded-md border border-background-300 px-2 py-1" />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="rounded-md border border-background-300 px-3 py-1.5" onClick={onClose}>Cancel</button>
              <button type="button" disabled={busy || !target || !reason.trim()} onClick={() => void apply()}
                className="rounded-md bg-primary-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">{busy ? "Moving…" : "Move PreReq"}</button>
            </div>
          </>}
        </> : null}
      </div>
    </Modal>
  );
}
