// SUGGEST-WEEK (owner 2026-12-08, step 5 of resource links): "Suggest week" on a course's master calendar weekly timetable (CoE / VoE /
// PreReq). Options (time of day, days, keep what's filled) -> Week preview -> "Use this week" saves through the master week save
// (master_week 'save', units and changed days kept as they are); "Cancel" changes nothing.
// rule-policy: technical suggest-week 2026-12-08 owner (SUGGEST-WEEK): suggestion of rooms, trainers and times from the course's links; no configurable value.
import { useState } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { masterWeekCall, weekFromSessions, type MasterCalendar, type MasterWeekSet } from "@/pages/admin/lib/masterWeek";
import { TIMES_OF_DAY, WEEKDAYS, blockProblems, masterWeekSuggest, toSessions, weekHours, type MasterSuggestion, type TimeOfDay, type WeekBlock } from "@/pages/admin/lib/weekSuggest";
import WeekPreview from "./WeekPreview";

const CAL_LABEL: Record<MasterCalendar, string> = { coe: "CoE", voe: "VoE", coe_prereq: "CoE PreReq", voe_prereq: "VoE PreReq" };
const fmtH = (n: number) => String(Math.round(n * 100) / 100);

export default function SuggestWeekButton({ courseId, calendar, disabled = false, onSaved }: { courseId: string; calendar: MasterCalendar; disabled?: boolean;
  onSaved: (set: MasterWeekSet) => void }) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState<TimeOfDay>("any");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sugg, setSugg] = useState<MasterSuggestion | null>(null);
  const [blocks, setBlocks] = useState<WeekBlock[]>([]);
  const close = () => { if (busy) return; setOpen(false); setSugg(null); setBlocks([]); setError(""); };
  const suggest = async () => {
    setBusy(true); setError("");
    try { const s = await masterWeekSuggest(courseId, calendar, { preferredTime: time, days, keepExisting: keep }); setSugg(s); setBlocks(s.blocks); }
    catch (e) { setError(e instanceof Error ? e.message : "The week could not be suggested."); }
    finally { setBusy(false); }
  };
  const hours = weekHours(blocks);
  const target = sugg?.targetHours ?? 0;
  const problems = [...blockProblems(blocks), ...(sugg && Math.abs(hours - target) > 0.01 ? [`A ${CAL_LABEL[calendar]} week is ${fmtH(target)} h: this one gives ${fmtH(hours)} h.`] : [])];
  const use = async () => {
    if (problems.length || busy) return;
    setBusy(true); setError("");
    try {
      // the units' own timetables and the changed days stay as they are
      const current = await masterWeekCall("get", { courseId, calendar });
      const saved = await masterWeekCall("save", { courseId, calendar, week: weekFromSessions(toSessions(blocks)), units: current.units, days: current.days });
      onSaved(saved);
      setOpen(false); setSugg(null); setBlocks([]);
    } catch (e) { setError(e instanceof Error ? e.message : "The week was not saved."); }
    finally { setBusy(false); }
  };
  const chip = (on: boolean) => "rounded-full border px-3 py-1 text-xs font-semibold " + (on ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-700");
  return <>
    <button type="button" className="rounded-md border border-primary-300 bg-white px-3 py-1.5 text-sm font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50"
      disabled={disabled} onClick={() => setOpen(true)} data-testid="suggest-week">Suggest week</button>
    {open ? <Drawer title={`Suggest a ${CAL_LABEL[calendar]} week`} onClose={close} width="narrow" testId="suggest-week-drawer"
      actions={sugg ? <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold" onClick={close} disabled={busy}>Cancel</button>
        <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold" onClick={() => { setSugg(null); setBlocks([]); }} disabled={busy}>Back to options</button>
        <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void use()}
          disabled={busy || problems.length > 0} data-testid="use-week">{busy ? "Saving…" : "Use this week"}</button>
      </div> : <div className="flex justify-end gap-2">
        <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold" onClick={close} disabled={busy}>Cancel</button>
        <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void suggest()}
          disabled={busy || !days.length}>{busy ? "Suggesting…" : "Suggest"}</button>
      </div>}>
      {!sugg ? <div className="space-y-4">
        <fieldset><legend className="mb-1.5 text-sm font-semibold text-foreground-900">Time of day</legend>
          <div className="flex flex-wrap gap-2">{TIMES_OF_DAY.map((t) => <button key={t.value} type="button" aria-pressed={time === t.value} className={chip(time === t.value)} onClick={() => setTime(t.value)}>{t.label}</button>)}</div>
        </fieldset>
        <fieldset><legend className="mb-1.5 text-sm font-semibold text-foreground-900">Days</legend>
          <div className="flex flex-wrap gap-2">{WEEKDAYS.map((d, i) => { const n = i + 1, on = days.includes(n);
            return <button key={d} type="button" aria-pressed={on} className={chip(on)} onClick={() => setDays(on ? days.filter((x) => x !== n) : [...days, n].sort())}>{d}</button>; })}</div>
        </fieldset>
        <label className="flex items-start gap-2 text-sm text-foreground-800"><input type="checkbox" className="mt-0.5" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span>Keep what&rsquo;s filled <span className="block text-xs text-foreground-500">Classes that already have a room and trainer stay; only the gaps are filled.</span></span></label>
        <p className="text-xs text-foreground-500">Rooms come from the course&rsquo;s locations and trainers from its trainers, checked over the next 12 weeks. Nothing is saved until you use the week.</p>
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      </div> : <div className="space-y-3">
        <p className={"rounded-md px-3 py-2 text-sm font-semibold " + (Math.abs(hours - target) > 0.01 ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800")} data-testid="week-hours">
          Weekly hours {fmtH(hours)} of {fmtH(target)}</p>
        {!sugg.hasConfirmedTrainers || !sugg.hasConfirmedLocations ? <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          {!sugg.hasConfirmedTrainers ? <>This course has no confirmed trainers yet: <Link className="font-semibold underline" to={`/admin/lms/courses?course=${encodeURIComponent(courseId)}&tab=trainers`}>Course › Trainers</Link>. </> : null}
          {!sugg.hasConfirmedLocations ? <>No confirmed locations yet: <Link className="font-semibold underline" to={`/admin/lms/courses?course=${encodeURIComponent(courseId)}&tab=locations`}>Course › Locations</Link>.</> : null}
        </p> : null}
        {sugg.notes.map((n) => <p key={n} className="text-xs text-foreground-600">{n}</p>)}
        {sugg.unfilled.map((u, i) => <p key={i} className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700">{u.reason}</p>)}
        <WeekPreview blocks={blocks} onChange={setBlocks} courseId={courseId} from={sugg.from} disabled={busy} />
        {problems.length ? <ul className="list-disc rounded-md border border-amber-200 bg-amber-50 py-1.5 pl-6 pr-2 text-xs text-amber-900" data-testid="week-problems">
          {problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      </div>}
    </Drawer> : null}
  </>;
}
