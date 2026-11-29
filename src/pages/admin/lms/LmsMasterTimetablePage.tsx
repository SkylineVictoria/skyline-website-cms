import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Column, CourseColumn, FourColumn, Pick } from "./FourColumn";
import { btn, btnPrimary, fmtDate, useCoursesAndRole } from "./fourColumnKit";

interface Occurrence { id: string; cycle: number | null; unitId: string; code: string; name: string; start: string; end: string; batchId: string | null; batchStatus: string | null; capacity: number | null; allocated: number }

/** LMS > Master timetable: the CoE or VoE calendar of a course, independent of any student, and the regular batches made from it. */
export default function LmsMasterTimetablePage() {
  const { courses, role, courseId, setCourseId, search, setSearch, error, setError } = useCoursesAndRole();
  const [calendar, setCalendar] = useState<"coe" | "voe">("voe");
  const [rows, setRows] = useState<Occurrence[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!courseId) return;
    const { data, error: e } = await supabase.rpc("lms_master_overview", { p_course: courseId, p_calendar: calendar });
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Occurrence[]);
  }, [courseId, calendar, setError]);
  useEffect(() => { setSelected(""); void load(); }, [load]);

  const cycles = useMemo(() => {
    const m = new Map<number, Occurrence[]>();
    rows.forEach((r) => m.set(r.cycle ?? 0, [...(m.get(r.cycle ?? 0) ?? []), r]));
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [rows]);
  const sel = rows.find((r) => r.id === selected);

  const run = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(""); setNotice("");
    const res = await fn();
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    setNotice(label); await load();
  };
  const generate = () => run("Regular batches generated for the coming months. Existing ones are not duplicated.", () => supabase.rpc("batch_generate_regular", { p_course: courseId, p_calendar: calendar }));
  const makeBatch = (o: Occurrence) => run("Regular batch created from this occurrence.", () => supabase.rpc("batch_create", { p_unit: o.unitId, p_type: "regular", p_calendar: calendar, p_occurrence: o.id }));

  return (
    <FourColumn title="Master timetable" intro="The unit calendar of a course, independent of any student. Regular batches are generated from it; students are placed in them by the scheduler.">
      <CourseColumn courses={courses} courseId={courseId} setCourseId={setCourseId} search={search} setSearch={setSearch} />
      <Column n={2} title="CoE / VoE">
        <Pick active={calendar === "coe"} onClick={() => setCalendar("coe")}>CoE<div className="text-xs text-foreground-500">Fixed intake calendar</div></Pick>
        <Pick active={calendar === "voe"} onClick={() => setCalendar("voe")}>VoE<div className="text-xs text-foreground-500">Continuous calendar</div></Pick>
      </Column>
      <Column n={3} title="Continuous unit calendar">
        {cycles.map(([cycle, list]) => <div key={cycle} className="mb-2">
          <div className="px-2 py-1 text-xs font-semibold text-foreground-500">Cycle {cycle || "—"}</div>
          {list.map((o) => <Pick key={o.id} active={o.id === selected} onClick={() => setSelected(o.id)}>
            <div className="flex items-center justify-between gap-2"><b>{o.code}</b>{o.batchId ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-800">Batch</span> : null}</div>
            <div className="text-xs text-foreground-500">{fmtDate(o.start)} – {fmtDate(o.end)}</div>
          </Pick>)}
        </div>)}
        {!rows.length ? <p className="p-2 text-sm text-foreground-500">No {calendar.toUpperCase()} calendar for this course yet.</p> : null}
      </Column>
      <Column n={4} title="Schedule details and regular batches" actions={role.rtoManager ? <button disabled={busy || !courseId} onClick={() => void generate()} className={btn}>Generate batches</button> : undefined}>
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
        {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
        {sel ? <div className="space-y-2 p-2 text-sm">
          <div><div className="font-semibold">{sel.code} · {sel.name}</div><div className="text-foreground-600">{fmtDate(sel.start)} – {fmtDate(sel.end)} · cycle {sel.cycle ?? "—"} · {calendar.toUpperCase()}</div></div>
          {sel.batchId ? <div className="rounded-lg border border-background-200 p-3">
            <div className="font-semibold">Regular batch <span className="capitalize text-foreground-500">({sel.batchStatus})</span></div>
            <div className="text-foreground-600">Seats: {sel.allocated}{sel.capacity ? ` / ${sel.capacity}` : ""}</div>
            <a className="mt-1 inline-block text-xs font-semibold text-primary-700 hover:underline" href="/admin/lms/unit-batches">Open in Batches</a>
          </div> : <div className="rounded-lg border border-dashed border-background-300 p-3">
            <p className="text-foreground-600">No regular batch has been generated from this occurrence yet.</p>
            {role.rtoManager ? <button disabled={busy} onClick={() => void makeBatch(sel)} className={`${btnPrimary} mt-2`}>Create regular batch</button> : null}
          </div>}
        </div> : <p className="p-2 text-sm text-foreground-500">Choose a unit in the calendar to see its schedule and batch.</p>}
        <p className="p-2 text-xs text-foreground-500">{rows.filter((r) => r.batchId).length} of {rows.length} occurrences have a regular batch.</p>
      </Column>
    </FourColumn>
  );
}
