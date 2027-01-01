// PREREQ-SOURCE (owner 2026-12-21: "For each course allow admin to pick CoE PreReq or VoE PreReq before publishing the course and show him
// the gap properly"): the course's "PreReq for VoE students" choice with the gap tables of both options side by side (next 12 months of
// VoE unit starts: the PreReq run before each, the gap, term-break days in it and the real wait). CoE students always take the CoE PreReq.
// rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display of course_prereq_gap_report and course_prereq_source_set; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { PREREQ_SOURCE_LABEL, gapSummary, prereqSourceGet, type GapReport, type PrereqSource, type PrereqSourceState } from "@/pages/admin/lib/prereqSource";
import { useDataChanged } from "@/lib/liveData";
import { shortDate } from "@/pages/admin/lib/rto";

function GapTable({ report, chosen }: { report: GapReport | null; chosen: boolean }) {
  if (!report) return <p className="text-sm text-foreground-500">Loading…</p>;
  if (!report.available) return <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid={`prereq-gap-unavailable-${report.source}`}>
    VoE PreReq is not set up for this course yet. Save the VoE PreReq calendar first (Master calendars); then it can be chosen here.</p>;
  return <div data-testid={`prereq-gap-${report.source}`}>
    <p className={`mb-2 text-sm font-semibold ${chosen ? "text-primary-800" : "text-foreground-800"}`} data-testid={`prereq-gap-summary-${report.source}`}>{gapSummary(report.rows)}</p>
    <div className="max-h-[55vh] overflow-auto rounded-md border border-background-200">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-background-50 text-left text-foreground-600">
          <tr><th className="px-2 py-1.5">VoE start</th><th className="px-2 py-1.5">Unit</th><th className="px-2 py-1.5">PreReq run</th><th className="px-2 py-1.5 text-right">Gap</th><th className="px-2 py-1.5">Holiday in gap</th><th className="px-2 py-1.5 text-right">Real wait</th></tr>
        </thead>
        <tbody>
          {report.rows.map((r) => <tr key={r.voeStart} className={`border-t border-background-100 ${r.offered ? "" : "bg-red-50"}`}>
            <td className="whitespace-nowrap px-2 py-1.5 font-semibold text-foreground-900">{shortDate(r.voeStart)}</td>
            <td className="px-2 py-1.5 text-foreground-700">{r.units ?? "—"}</td>
            {r.offered ? <>
              <td className="whitespace-nowrap px-2 py-1.5 text-foreground-800">{shortDate(r.runStart as string)} – {shortDate(r.runEnd as string)}
                {r.longRun ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-2xs font-semibold text-amber-900" title={`Longer than usual: it spans ${r.runHoliday ?? "a term break"}`}>spans {r.runHoliday ?? "a break"}</span> : null}</td>
              {/* // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display only; no configurable value. */}
              <td className="px-2 py-1.5 text-right tabular-nums">{r.gapDays} d</td>
              <td className="px-2 py-1.5 text-foreground-700">{r.holiday ? `${r.holiday} (${r.holidayDays} d)` : "—"}</td>
              {/* // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display only; no configurable value. */}
              <td className={`whitespace-nowrap px-2 py-1.5 text-right font-semibold tabular-nums ${(r.waitWeeks ?? 0) >= 2 ? "text-amber-800" : "text-foreground-900"}`}>
                {(r.waitWeeks ?? 0) === 0 ? "No wait" : `${r.waitWeeks} week${r.waitWeeks === 1 ? "" : "s"}`}</td>
            </> : <td colSpan={4} className="px-2 py-1.5 font-semibold text-red-700">Not offered to VoE students (no PreReq run ends before this start)</td>}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

export default function PrereqSourceDrawer({ courseId, courseCode, onClose, onSaved }: { courseId: string; courseCode?: string; onClose: () => void; onSaved?: (message: string) => void }) {
  const [state, setState] = useState<PrereqSourceState | null>(null);
  const [reports, setReports] = useState<Partial<Record<PrereqSource, GapReport>>>({});
  const [pick, setPick] = useState<PrereqSource | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    prereqSourceGet(courseId).then((s) => { setState(s); setPick((p) => p ?? s.source); }).catch((e) => setError(e instanceof Error ? e.message : "Not loaded."));
    for (const src of ["coe", "voe"] as const) {
      void supabase.rpc("course_prereq_gap_report", { p_course: courseId, p_source: src }).then(({ data, error: e }) => {
        if (e) setError(e.message); else setReports((r) => ({ ...r, [src]: data as GapReport }));
      });
    }
  }, [courseId]);
  useEffect(() => { load(); }, [load]);
  useDataChanged(load);

  const changing = !!state?.confirmed && pick !== null && pick !== state.source;
  const needReason = changing;
  // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): VoE PreReq only once set up; a change needs a reason; Admin / RTO Manager only.
  const blocked = !state?.canEdit ? "Only an Admin or an RTO Manager can choose this." : pick === "voe" && !state?.voeAvailable ? "Save the VoE PreReq calendar first (Master calendars)."
    : needReason && !reason.trim() ? "Give a reason for the change." : "";
  const save = async () => {
    if (!pick) return;
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("course_prereq_source_set", { p_course: courseId, p_source: pick, p_reason: reason.trim() });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setState(data as PrereqSourceState); setReason("");
    onSaved?.(`${courseCode ?? "The course"}: VoE students take the ${PREREQ_SOURCE_LABEL[pick]}.`);
  };

  return <Drawer title={`PreReq for VoE students${courseCode ? ` · ${courseCode}` : ""}`} onClose={onClose} width="full" testId="prereq-source-drawer"
    actions={<Button size="sm" disabled={busy || !pick || !!blocked || (state?.confirmed === true && !changing)} onClick={() => void save()} data-testid="prereq-source-save">
      {busy ? "Saving…" : state?.confirmed ? (changing ? "Save the change" : "Chosen") : "Confirm the choice"}</Button>}>
    <div className="space-y-4">
      <p className="text-sm text-foreground-700">CoE students always take the CoE PreReq. Choose which PreReq VoE students go through before their VoE units. Their VoE unit dates never move: a student waits between the PreReq and their first VoE unit (term breaks are not counted as waiting).
        {state?.published ? " A change applies to new students only; students already placed keep their run." : " The course is published once this is confirmed."}</p>
      {state ? <p className="text-xs text-foreground-600" data-testid="prereq-source-state">{state.confirmed
        ? `Chosen: ${PREREQ_SOURCE_LABEL[state.source]}${state.confirmedBy ? ` by ${state.confirmedBy}` : ""}${state.confirmedAt ? ` on ${new Date(state.confirmedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}` : ""}${state.reason ? ` (${state.reason})` : ""}.`
        : `Not confirmed yet. Preselected: ${PREREQ_SOURCE_LABEL[state.source]}.`}</p> : null}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {(["coe", "voe"] as const).map((src) => <section key={src} className={`rounded-lg border p-3 ${pick === src ? "border-primary-400 bg-primary-50/30" : "border-background-200"}`}>
          <label className={`mb-2 flex items-center gap-2 text-sm font-semibold ${state?.canEdit ? "cursor-pointer" : "text-foreground-500"}`}>
            <input type="radio" name="prereq-source" className="h-4 w-4" checked={pick === src} disabled={!state?.canEdit || (src === "voe" && !state?.voeAvailable)}
              onChange={() => setPick(src)} data-testid={`prereq-source-${src}`} />
              {/* // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display only; no configurable value. */}
            {PREREQ_SOURCE_LABEL[src]}{src === "coe" ? " (default)" : ""}
          </label>
          <GapTable report={reports[src] ?? null} chosen={pick === src} />
        </section>)}
      </div>
      {needReason ? <label className="block text-sm font-semibold text-foreground-800">Reason for the change
              {/* // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display only; no configurable value. */}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} className="mt-1 block w-full rounded-md border border-background-300 px-2 py-1.5 text-sm font-normal" data-testid="prereq-source-reason" /></label> : null}
      {blocked && state ? <p className="text-xs text-foreground-600" data-testid="prereq-source-blocked">{blocked}</p> : null}
    </div>
  </Drawer>;
}
