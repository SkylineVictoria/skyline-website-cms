// QUICK-CALENDARS (owner, 2026-12-01: "after this screen in the wizard, or when creating the master calendar, show one screen telling the user
// we are creating the master calendars for CoE and VoE and the PreReq CoE and VoE; we need a start date and how many cycles; the calendar then
// repeats automatically, so the user only inputs 2 values"). One step: the start date (a Monday) and the cycles; it saves the CoE master
// calendar (units in the course order, SLIT hours / 20 a week) with its cycles and the VoE master calendar (automatic allocation, same start,
// same cycles). The CoE and VoE PreReq calendars follow those cycles by themselves (a run of the prerequisite units at each cycle's start).
import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { CyclesUnavailable, cyclesCall } from "@/pages/admin/lib/masterCycles";
import { VOE_MAX_HOURS, VOE_MAX_UNITS, voeLayout, type VoeUnit } from "@/pages/admin/lib/masterDates";

type MasterRow = { unitId: string; code: string; hours: number | null; weeks: number; prerequisites: string[] };
type Break = { label: string; startDate: string; endDate: string };
const addDay = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

interface Props {
  course: { id: string; code: string };
  stepLabel?: string;
  onDone: () => void;
  onDetailed: () => void;
  backStep?: { label: string; onClick: () => void };
  onClose: () => void;
}

export default function QuickCalendarsSetup({ course, stepLabel, onDone, onDetailed, backStep, onClose }: Props) {
  const [start, setStart] = useState("");
  const [cycles, setCycles] = useState(10);
  const [breaks, setBreaks] = useState<Break[]>([]);
  const [prereq, setPrereq] = useState<{ code: string }[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ coeEnd: string; voeEnd: string } | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.from("academic_breaks").select("label,start_date,end_date").or(`course_id.is.null,course_id.eq.${course.id}`).order("start_date"),
      supabase.rpc("course_prereq_units", { p_course: course.id }),
    ]).then(([b, p]) => {
      if (!live) return;
      setBreaks(((b.data ?? []) as { label: string; start_date: string; end_date: string }[]).map((x) => ({ label: x.label, startDate: x.start_date, endDate: x.end_date })));
      setPrereq(((p.data ?? []) as { code: string }[]));
    });
    return () => { live = false; };
  }, [course.id]);

  const notMonday = !!start && new Date(start + "T00:00:00Z").getUTCDay() !== 1;
  const badCycles = !Number.isInteger(cycles) || cycles < 1 || cycles > 60;

  const create = async () => {
    setError(""); setBusy("Creating the Master CoE calendar…");
    try {
      const got = await supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: course.id } });
      if (got.error) throw new Error(got.error.message);
      const order = ((got.data as { rows: MasterRow[] }).rows ?? []).map((r) => ({ unitId: r.unitId, weeks: r.weeks }));
      const saved = await supabase.rpc("rto_master_timetable", { p_action: "save", p_data: { courseId: course.id, startDate: start, rows: order } });
      if (saved.error) throw new Error(saved.error.message);
      const master = saved.data as { rows: MasterRow[]; endDate: string | null };
      try { await cyclesCall("set", { courseId: course.id, cycles }); } catch (e) { if (!(e instanceof CyclesUnavailable)) throw e; }

      setBusy("Creating the Master VoE calendar…");
      const isBreak = (d: string) => breaks.some((b) => d >= b.startDate && d <= b.endDate);
      const rate = VOE_MAX_HOURS / Math.max(1, VOE_MAX_UNITS);
      const units: VoeUnit[] = master.rows.filter((r) => (r.hours ?? 0) > 0).map((r) => ({ unitId: r.unitId, code: r.code, hours: r.hours ?? 0, rate, prerequisites: r.prerequisites ?? [] }));
      const all: { cycle: number; rows: ReturnType<typeof voeLayout>["rows"] }[] = [];
      let from = start;
      for (let k = 1; k <= cycles; k++) {
        const laid = voeLayout(units, from, isBreak, "automatic").rows;
        all.push({ cycle: k, rows: laid });
        const end = laid.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
        if (!end) break;
        from = addDay(end, 1);
      }
      const voe = await supabase.rpc("rto_voe_calendar", { p_action: "save", p_data: { courseId: course.id, method: "automatic", startDate: start, cyclesPlanned: cycles,
        rows: all.flatMap((c) => c.rows.map((r) => ({ unitId: r.unitId, cycle: c.cycle, rates: r.rates, startDate: r.startDate, endDate: r.endDate }))) } });
      if (voe.error) throw new Error(voe.error.message);
      const voeEnd = all.flatMap((c) => c.rows).reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
      const coeEnd = (await supabase.rpc("master_last_end", { p_course: course.id, p_calendar: "coe" })).data as string | null;
      setResult({ coeEnd: coeEnd ?? master.endDate ?? "", voeEnd });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The calendars were not created.");
    } finally { setBusy(""); }
  };

  const list = [
    { name: "Master CoE calendar", text: "the course's units in order, 20 hours a week" },
    { name: "Master VoE calendar", text: "the same units, up to 40 hours a week (automatic allocation)" },
    ...(prereq?.length ? [
      { name: "Master CoE PreReq calendar", text: `${prereq.map((p) => p.code).join(", ")} at the start of each CoE cycle` },
      { name: "Master VoE PreReq calendar", text: `${prereq.map((p) => p.code).join(", ")} at the start of each VoE cycle` },
    ] : []),
  ];

  const footer = <div className="flex flex-wrap items-center justify-between gap-2">
    <button type="button" className="text-sm font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={!!busy} onClick={onDetailed}>Set the calendars unit by unit instead</button>
    <div className="flex gap-2">
      {backStep ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={backStep.onClick}>{backStep.label}</Button> : null}
      {result ? <Button icon="ri-arrow-right-line" onClick={onDone}>Next: CoE Regular batch</Button>
        : <Button icon="ri-magic-line" disabled={!!busy || !start || notMonday || badCycles} onClick={() => void create()}>{busy ? "Creating…" : "Create the calendars"}</Button>}
    </div>
  </div>;

  return <Modal open keepOpen closable={!busy} title={`${stepLabel ? stepLabel + " · " : ""}Master calendars · ${course.code}`} width="max-w-3xl" onClose={() => { if (!busy) onClose(); }} footer={footer}>
    <div className="space-y-4">
      <p className="text-sm text-foreground-700">We are creating the master calendars of <b>{course.code}</b>. Its batches inherit them, and they repeat cycle after cycle, so only two things are needed:</p>
      <ul className="grid gap-2 sm:grid-cols-2">{list.map((c) => <li key={c.name} className="rounded-lg border border-background-200 bg-background-50 p-2.5">
        <p className="text-sm font-semibold text-foreground-900"><i className="ri-calendar-schedule-line mr-1 text-primary-600" aria-hidden="true" />{c.name}</p>
        <p className="text-xs text-foreground-600">{c.text}</p></li>)}</ul>
      {prereq && !prereq.length ? <p className="text-xs text-foreground-500">{course.code} has no prerequisite units, so it has no PreReq calendars.</p> : null}
      <div className="flex flex-wrap items-end gap-6 rounded-lg border border-primary-200 bg-primary-50/60 p-4">
        <label className="text-sm font-semibold text-foreground-800">1. Start date
          <span className="mt-1 block"><BreakDateField label="Start date of the master calendars" className="border-2 border-primary-300 font-semibold" value={start} disabled={!!busy || !!result} breaks={breaks} mondaysOnly
            breakNote="the calendars cannot start in a term break" onChange={setStart} /></span>
          <span className="mt-1 block text-xs font-normal text-foreground-500">A Monday; the intakes start then.</span></label>
        <label className="text-sm font-semibold text-foreground-800">2. Cycles
          <input type="number" min={1} max={60} disabled={!!busy || !!result} value={cycles} onChange={(e) => setCycles(Number(e.target.value))}
            className="mt-1 block w-24 rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" />
          <span className="mt-1 block text-xs font-normal text-foreground-500">How many times the units run.</span></label>
      </div>
      {notMonday ? <p role="alert" className="text-sm font-semibold text-red-700">Pick a Monday.</p> : null}
      {badCycles ? <p role="alert" className="text-sm font-semibold text-red-700">Choose between 1 and 60 cycles.</p> : null}
      {busy ? <p role="status" className="text-sm text-foreground-600">{busy}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {result ? <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <p className="font-semibold">The calendars are created from {shortDate(start)}, {cycles} cycle{cycles === 1 ? "" : "s"}.</p>
        <p>Master CoE calendar until {result.coeEnd ? shortDate(result.coeEnd) : "—"} · Master VoE calendar until {result.voeEnd ? shortDate(result.voeEnd) : "—"}{prereq?.length ? " · the PreReq calendars follow them" : ""}.</p>
        <p className="mt-1 text-xs">Next: each batch's week of classes (days, rooms, trainers, times).</p>
      </div> : null}
    </div>
  </Modal>;
}
