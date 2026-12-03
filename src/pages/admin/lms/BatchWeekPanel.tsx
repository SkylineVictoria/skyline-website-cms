// BATCH-WEEK-EDIT (owner, 2026-12-02: "allow me to edit and add entries in the calendar"; chose "Full edit, Regular too"): a batch's week on
// Cohort / Intake. A Regular batch shows its course's booked CoE / VoE week and an Admin or RTO Manager can change it (days, times, kind,
// room, trainer; add or remove classes): batch_week_save lays the batch's classes out again from tomorrow. PreReq / Catch-up batches show
// their classes' weekly pattern per unit (their classes are set per unit).
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS } from "@/pages/admin/lib/rto";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { toMin, useWeekAvailability, weekHours, weekProblems, type Reserved, type WeekRow } from "@/pages/admin/lib/weekClasses";

interface WeekSession { weekday: number; startTime: string; endTime: string; type: WeekRow["type"]; roomId: string | null; room: string | null; trainerId: string | null; trainer: string | null; unitCode?: string }
interface BatchWeek { batchId: string; type: string; editable: boolean; active: boolean; calendar: "coe" | "voe" | null; sessions: WeekSession[] }

const hoursOf = (s: { startTime: string; endTime: string }) => (toMin(s.endTime) - toMin(s.startTime)) / 60;
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

export default function BatchWeekPanel({ batchId, canManage, end, onSaved }: { batchId: string; canManage: boolean; end: string | null; onSaved?: () => void | Promise<void> }) {
  const [data, setData] = useState<BatchWeek | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<WeekRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc("batch_week_get", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    setData(d as BatchWeek);
  }, [batchId]);
  useEffect(() => { setData(null); setDraft(null); setNotice(""); setError(""); void load(); }, [load]);

  const own: Reserved[] = useMemo(() => (data?.sessions ?? []).map((s) => ({ weekday: s.weekday, start: s.startTime, end: s.endTime, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" })), [data]);
  const from = tomorrow();
  const av = useWeekAvailability(draft ?? [], draft ? from : "", end ?? "", [], own);
  const problems = draft ? weekProblems(draft, av) : [];
  const target = data?.calendar ? LOAD_HOURS[data.calendar] : null;

  const base = (d: BatchWeek): WeekRow[] => d.sessions.map((s) => ({ weekday: s.weekday, start: s.startTime, end: s.endTime, type: s.type, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" }));
  const start = () => { if (!data) return; setNotice(""); setError(""); setDraft((d) => d ?? base(data)); };

  const save = async () => {
    if (!draft) return;
    setSaving(true); setError(""); setNotice("");
    const { data: out, error: e } = await supabase.rpc("batch_week_save", { p_batch: batchId, p_week: draft.map((w) => ({ weekday: w.weekday, startTime: w.start, endTime: w.end, type: w.type, roomId: w.roomId, trainerId: w.trainerId })) });
    setSaving(false);
    if (e) { setError(e.message); return; }
    const res = out as { classes: number; from: string; week: BatchWeek };
    setData(res.week); setDraft(null);
    setNotice(`Week saved. ${res.classes} class${res.classes === 1 ? "" : "es"} laid out again from ${new Date(res.from + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}; earlier classes stay as they were.`);
    await onSaved?.();
  };

  if (!data) return <p className="text-sm text-foreground-500">{error || "Loading the week…"}</p>;
  const total = (draft ? weekHours(draft) : data.sessions.reduce((n, s) => n + hoursOf(s), 0));
  const perUnit = data.type !== "regular";
  const editable = canManage && data.editable && data.active;
  const rows = draft ?? base(data);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2 text-sm">
      {/* // rule-policy: technical batch-week-detail 2026-12-02 owner (BATCH-WEEK-DETAIL): the week's hours, shown only; the server checks what the master needs. */}
      {!perUnit ? <span className={total === target ? "font-semibold text-green-800" : "font-semibold text-foreground-900"}>{total} h a week{target ? ` (${data.calendar === "coe" ? "CoE" : "VoE"} ${target} h)` : ""}</span>
        : <span className="text-foreground-700">This batch&rsquo;s classes are set per unit; this is their weekly pattern.</span>}
      {canManage && data.editable && !draft ? <button type="button" disabled={!data.active} title={data.active ? "Change days, times, rooms and trainers; add or remove classes" : "Resume the batch first"}
        onClick={start}
        className="ml-auto inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><i className="ri-edit-line" aria-hidden="true" />Edit week</button> : null}
    </div>
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    {draft ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">Changing this week changes the course&rsquo;s {data.calendar === "voe" ? "VoE" : "CoE"} week: the Regular batch&rsquo;s classes are laid out again from tomorrow. Today&rsquo;s and past classes, hand-changed ones and attendance stay.</p> : null}
    {/* SESSION-WEEK-GRID: tap a session to open it (one at a time); an Admin / RTO Manager changes it there, then saves the week. */}
    <WeekClassesTable week={rows} onChange={setDraft} av={av} disabled={saving} readOnly={!editable}
      labels={(i) => { const s = draft ? null : data.sessions[i]; return { room: s?.room, trainer: s?.trainer, unit: perUnit ? data.sessions[i]?.unitCode ?? null : null }; }}
      onOpen={start} />
    {!data.sessions.length && !draft ? <p className="text-sm text-foreground-500">No classes in this week.</p> : null}
    {draft ? <>
      {problems.length ? <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-2 pl-8 pr-3 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" disabled={saving} onClick={() => { setDraft(null); setError(""); }} className="rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">Cancel</button>
        <button type="button" disabled={saving || !draft.length || problems.length > 0} onClick={() => void save()}
          className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{saving ? "Saving…" : "Save the week"}</button>
      </div>
    </> : null}
  </div>;
}
