// WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule. Remove weekly calendar concept fully, in batch we will connect it."):
// the master calendar keeps only the hours a week (CoE 20 h fixed; VoE per course, at most 40 h); class days and times are set on each batch.
// This panel shows (and for VoE sets) the hours a week, and offers to re-lay the master dates with the holiday rule: every unit gets its
// full hours, a public holiday or term-break day takes that day's share, and every moved start is listed for staff to check before saving.
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): hours a week and the master re-lay; limits from lms.coe_weekly_study_hours / lms.voe_weekly_study_hours.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { LOAD_HOURS, shortDate } from "@/pages/admin/lib/rto";
import Drawer from "@/components/ui/Drawer";

interface Moved { side: "coe" | "voe"; code: string; cycle: number | null; oldStart: string | null; oldEnd: string | null; newStart: string; newEnd: string }
interface Preview { applied: boolean; moved: Moved[]; canApply: boolean; holidaysUntil: string | null; review: { date: string; name: string }[] }

export default function WeeklyHoursPanel({ courseId, side }: { courseId: string; side: "coe" | "voe" }) {
  const [hours, setHours] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  // the server checks the limit (lms.voe_weekly_study_hours); this is the same default for the form
  const max = LOAD_HOURS.voe;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const [h, p] = await Promise.all([
      supabase.rpc("course_weekly_hours", { p_course: courseId, p_side: side }),
      supabase.rpc("master_relay_preview", { p_course: courseId }),
    ]);
    if (h.error || p.error) { setError((h.error ?? p.error)?.message ?? "The hours a week could not be loaded."); return; }
    const value = h.data == null ? null : Number(h.data);
    setHours(value); setDraft(value == null ? "" : String(value)); setPreview(p.data as Preview);
    setError("");
  }, [courseId, side]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const saveHours = async () => {
    const value = Number(draft);
    if (!(value > 0) || value > max) { setError(`VoE hours a week must be more than 0 and at most ${max} hours.`); return; }
    setBusy(true); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("course_voe_hours_set", { p_course: courseId, p_hours: value });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const moved = Number((data as { moved?: number } | null)?.moved ?? 0);
    setNotice(`VoE hours a week saved: ${value} h.${moved ? ` ${moved} master unit date${moved === 1 ? "" : "s"} moved to match.` : ""}`);
    await load();
  };
  const apply = async () => {
    setBusy(true); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("master_relay_apply", { p_course: courseId });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setOpen(false);
    const rows = Number((data as { rows?: number } | null)?.rows ?? 0);
    setNotice(`Master dates re-laid by hours: ${rows} unit date${rows === 1 ? "" : "s"} moved.`);
    await load();
  };

  const moved = (preview?.moved ?? []).filter((m) => m.side === side);
  const canEdit = !!preview?.canApply;
  return <div className="space-y-2 rounded-lg border border-background-200 bg-background-100/60 p-3 text-sm" data-testid="weekly-hours-panel">
    <div className="flex flex-wrap items-center gap-3">
      <span className="font-semibold text-foreground-900">Hours a week</span>
      {side === "coe" ? <span><b>{hours ?? 20} h</b> <span className="text-foreground-500">(CoE, fixed)</span></span>
        : <label className="inline-flex items-center gap-2">
          <input type="number" min={0.5} max={max} step={0.5} value={draft} disabled={!canEdit || busy} aria-label="VoE hours a week"
            onChange={(e) => setDraft(e.target.value)} className="w-20 rounded-lg border border-background-300 bg-white px-2 py-1 text-sm" />
          <span className="text-foreground-500">h (VoE, at most {max} h)</span>
          <button type="button" disabled={!canEdit || busy || draft === "" || Number(draft) === hours} onClick={() => void saveHours()}
            title={canEdit ? undefined : "Only an Admin or RTO Manager can change the hours a week."}
            className="rounded-lg bg-primary-600 px-3 py-1 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Save</button>
        </label>}
      <span className="text-xs text-foreground-500">Class days and times are set on each batch.</span>
    </div>
    {side === "voe" && hours == null ? <p className="text-xs font-semibold text-amber-800">Set the VoE hours a week: the VoE unit lengths and batches follow it.</p> : null}
    {preview && preview.holidaysUntil ? <p className="text-xs text-foreground-600">Public holidays are loaded until {shortDate(preview.holidaysUntil)}: unit dates after that may still move when the next year&rsquo;s holidays are added.</p>
      : preview ? <p className="text-xs font-semibold text-amber-800">No public holidays are loaded: unit dates may still move once they are.</p> : null}
    {preview?.review.length ? <p className="text-xs font-semibold text-amber-800">Holidays still to confirm (not counted yet): {preview.review.map((r) => `${r.name} ${shortDate(r.date)}`).join(", ")}.</p> : null}
    {preview && moved.length ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950" data-testid="master-relay-banner">
      <span>{preview.applied ? "Some unit dates no longer give their units full hours around the public holidays." : "This calendar still uses the old unit lengths."}
        {" "}{moved.length} unit date{moved.length === 1 ? "" : "s"} would move so every unit gets its full hours.</span>
      <button type="button" disabled={busy} onClick={() => setOpen(true)} className="rounded-lg border border-amber-400 bg-white px-3 py-1 text-sm font-semibold hover:bg-amber-100">Check the moves</button>
    </div> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
    {notice ? <p role="status" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-green-800">{notice}</p> : null}
    {open ? <Drawer title="Re-lay the master dates by hours" onClose={() => setOpen(false)} width="wide" testId="master-relay-drawer"
      actions={<>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold">Close</button>
        <button type="button" disabled={!canEdit || busy} onClick={() => void apply()} title={canEdit ? undefined : "Only an Admin or RTO Manager can re-lay the master dates."}
          className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save these dates"}</button>
      </>}>
      <p className="mb-3 text-sm text-foreground-700">Units that have started do not move. From the first unit not started, every unit is laid out by its hours: a public holiday or term-break day takes that day&rsquo;s share, the unit ends on the Sunday of the week its hours are reached and the next starts the Monday after. Batches, enrolments, results and attendance are not changed; PreReq runs follow the new dates.</p>
      <div className="overflow-x-auto rounded-lg border border-background-200">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-background-100 text-left text-xs uppercase tracking-wide text-foreground-500"><tr>
            <th className="px-2 py-2">Calendar</th><th className="px-2 py-2">Unit</th><th className="px-2 py-2">Cycle</th><th className="px-2 py-2">Now</th><th className="px-2 py-2">New</th></tr></thead>
          <tbody>{(preview?.moved ?? []).map((m, i) => <tr key={`${m.side}:${m.code}:${m.cycle}:${i}`} className="border-t border-background-100">
            <td className="px-2 py-1.5">{m.side === "coe" ? "CoE" : "VoE"}</td><td className="px-2 py-1.5 font-semibold">{m.code}</td><td className="px-2 py-1.5">{m.cycle ?? "—"}</td>
            <td className="whitespace-nowrap px-2 py-1.5">{m.oldStart ? shortDate(m.oldStart) : "—"} – {m.oldEnd ? shortDate(m.oldEnd) : "—"}</td>
            <td className={"whitespace-nowrap px-2 py-1.5 font-semibold " + (m.oldStart !== m.newStart ? "text-amber-800" : "text-foreground-900")}>{shortDate(m.newStart)} – {shortDate(m.newEnd)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Drawer> : null}
  </div>;
}
