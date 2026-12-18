// BACKUP-CLASSES (owner 2026-12-14: "lets ask here for backup hrs when needed"; "u can create new screen and ask"): the Add to batch step
// "Backup hours". A unit the weekly class times leave short (a public holiday on a class day) gets backup classes here.
// PREREQ-BACKUP-RULE (owner 2026-12-14: "in backup give me same view as other prereq and regular weekly"; "if one day is missing 2 day or
// 3 days"; "Ask same for regular batch also"; "Allow backup with two option adding day or extra hrs"; then "Make logic proper plz without
// trainer who will be assigned extending hrs show who will be extended. remove one week at time plz"): for the PreReq and the Regular batch,
// every holiday week is made up one way, kept on the batch for its later weeks / runs: add a day (the slots, in order) or extra hours right
// after the class on the class days left that week. Every backup shows the trainer and room who take it: extra hours go to the trainer and
// room of the class they extend; an added day to the batch's own.
// BACKUP-CYCLES (owner 2026-12-14: "can u put proper explanation what's meaning of it. also show example in bottom for upcoming problem
// weeks based on cycles and show cycle numbers in drop down"; and yes to "limit the picks to the most days any holiday week loses, with
// spares only when you ask"): a plain explanation with an example, Add a day takes only as many blocks as the worst holiday week needs
// (plus spares when ticked), and the bottom shows each upcoming master calendar cycle's holiday weeks and what they get (cycle dropdown).
// rule-policy: technical prereq-backup-rule 2026-12-14 owner (PREREQ-BACKUP-RULE): 4 h blocks as the week grid; the database checks each class; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, blocksNeeded, cycleUnit, EXTRA_HOURS, overlaps, rulePreview, SPARE_BLOCKS, type BackupHow, type BackupRule, type ClassRow, type CycleOff,
  type ShortUnit, backupSide as sideOf } from "@/pages/admin/lib/placement";
import SearchableSelect from "@/components/ui/SearchableSelect";

type Side = "regular" | "prerequisite";
const BLOCKS = [{ label: "Morning", start: "09:00", end: "13:00" }, { label: "Afternoon", start: "13:00", end: "17:00" }, { label: "Evening", start: "17:00", end: "21:00" }];
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const wdOf = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

// rule-policy: technical weekend-backup-rule 2026-12-15 owner: offer weekend blocks and keep any already saved weekday slots editable.
export function BackupWeekendSlots({ rule: r, onRule, rows, max }: {
  rule: BackupRule; onRule: (rule: BackupRule) => void; rows: ClassRow[]; max: number;
}) {
  // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Keep Saturday and Sunday visible and display any configured legacy weekdays.
  const days = [6, 7, ...new Set(r.slots.map((slot) => slot.weekday).filter((day) => day < 6))];
  const cell = "flex h-9 w-full items-center justify-center rounded-md border text-[10px] font-semibold";
  const at = (wd: number, b: { start: string }) => r.slots.findIndex((s) => s.weekday === wd && s.start.slice(0, 5) === b.start);
  const full = r.slots.length >= max;
  const toggle = (wd: number, b: { start: string; end: string }) => {
    const i = at(wd, b);
    if (i < 0 && full) return;
    onRule({ ...r, slots: i >= 0 ? r.slots.filter((_s, k) => k !== i) : [...r.slots, { weekday: wd, start: b.start, end: b.end }] });
  };
  // rule-policy: technical weekend-backup-rule 2026-12-15 owner: keep the weekend choices visible on narrow screens.
  return <div className="grid gap-1" style={{ gridTemplateColumns: `4.5rem repeat(${days.length}, minmax(0, 1fr))` }} data-testid="placement-backup-rule-grid">
    <span />{days.map((d) => <span key={d} className="text-center text-[10px] font-semibold text-foreground-600">{WD[d - 1]}</span>)}
    {BLOCKS.map((b) => <div key={b.start} className="contents">
      <span className="self-center text-[10px] font-semibold text-foreground-600">{b.label}<br /><span className="font-normal">{b.start}–{b.end}</span></span>
      {days.map((wd) => {
        // rule-policy: technical weekend-backup-rule 2026-12-15 owner: existing choices can be removed, even when the batch now teaches at that time.
        const k = at(wd, b), isClass = overlaps(rows, wd, b), locked = k < 0 && (full || wd < 6);
        // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Enable selected slots for removal and keep timetable clashes disabled.
        return <button key={wd} type="button" disabled={k < 0 && (isClass || locked)} onClick={() => toggle(wd, b)} aria-label={`${WD[wd - 1]} ${b.label}`} aria-pressed={k >= 0} data-testid="placement-backup-slot"
          title={k >= 0 ? `Backup block ${k + 1} (tap to remove)` : isClass ? "A class of the batch" : wd < 6 ? "Choose Saturday or Sunday" : locked ? "Remove a selected block to choose another." : "Use this block for backups"}
          className={`${cell} ${k >= 0 ? "border-emerald-500 bg-emerald-500 text-white" : isClass ? "border-background-200 bg-background-100 text-foreground-400" : locked ? "border-background-200 bg-background-50 text-foreground-300" : "border-background-300 bg-white text-foreground-400 hover:border-primary-400"}`}>
          {k >= 0 ? k + 1 : isClass ? <i className="ri-book-open-line text-sm" aria-hidden="true" /> : locked ? "" : "+"}<span className="sr-only">{isClass ? "Class" : ""}</span></button>;
      })}
    </div>)}
  </div>;
}

export default function BackupHoursStep({ short, configure, rule, onRule, classRows, staff, nameOf, today, checking, error, course, calendar, starts }: {
  short: ShortUnit[]; configure: Side[]; rule: Record<Side, BackupRule>; onRule: (side: Side, r: BackupRule) => void;
  /** the weekly class times of each side, with each class day's trainer and room when known */
  classRows: Record<Side, ClassRow[]>;
  /** the batch's own trainer / room per side (an added day) */
  staff: Record<Side, { trainer: string; room: string }>;
  nameOf: (kind: "trainer" | "room", id: string | null | undefined) => string;
  today: string; checking: boolean; error: string;
  /** the course and calendar whose master calendar cycles are shown at the bottom */
  course: string; calendar: string;
  /** where this student starts on each side (marks that cycle in the dropdown) */
  starts: Record<Side, string | null> }) {
  const sides = (["prerequisite", "regular"] as Side[]).filter((s) => configure.includes(s) || short.some((u) => sideOf(u) === s));

  // the master calendar's cycles still to finish, with their no-class days
  const [cycles, setCycles] = useState<CycleOff[] | null>(null);
  const [cycleErr, setCycleErr] = useState("");
  const [cyclePick, setCyclePick] = useState<Record<Side, number | null>>({ regular: null, prerequisite: null });
  const [spare, setSpare] = useState<Record<Side, boolean>>({ regular: false, prerequisite: false });
  const load = useCallback(() => {
    if (!course) return;
    void supabase.rpc("backup_cycle_weeks", { p_course: course, p_calendar: calendar }).then(({ data, error: e }) => {
      if (e) { setCycleErr("The upcoming cycles could not be loaded."); return; }
      setCycleErr(""); setCycles((data as CycleOff[]) ?? []);
    });
  }, [course, calendar]);
  useEffect(load, [load]);
  useDataChanged(load);

  // who takes a backup: extra hours = the trainer and room of the class it extends (that day's last class); an added day = the batch's own
  const whoOf = (side: Side, date: string, extra: boolean) => {
    const day = classRows[side].filter((r) => r.weekday === wdOf(date)).sort((a, b) => b.end.localeCompare(a.end))[0];
    const t = (extra && day?.trainerId) || staff[side].trainer, rm = (extra && day?.roomId) || staff[side].room;
    return `${nameOf("trainer", t)} · ${nameOf("room", rm)}`;
  };

  // one holiday week and what it gets
  const weekItem = (side: Side, how: BackupHow, wk: ReturnType<typeof rulePreview>[number], testid: string) =>
    <li key={wk.w} className={`rounded-lg border px-2 py-1.5 ${wk.left > 0 ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50/60"}`} data-testid={testid}>
      <b>Week {shortDay(wk.w)} – {shortDay(addDays(wk.w, 6))}</b> · lost {wk.lost.map(shortDay).join(", ")} ({wk.hours} h)
      {wk.picks.map((p) => <span key={`${p.date}${p.start}`} className="mt-0.5 block text-foreground-800" data-testid="placement-backup-pick">
        <i className="ri-check-line text-emerald-700" aria-hidden="true" /> {shortDay(p.date)} {p.start}–{p.end} · <b>{whoOf(side, p.date, how === "hours")}</b></span>)}
      {wk.left > 0 ? <span className="mt-0.5 block font-semibold text-amber-900">{wk.left} h not covered: {how === "hours" ? "pick more hours, or Add a day" : "add a block, or tick spare blocks"}</span> : null}</li>;

  return <section className="space-y-3" data-testid="placement-backup">
    <div className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="placement-backup-explain">
      <p><b>What is this?</b> A <b>backup</b> makes up class hours lost to a public holiday in the same week. Term breaks follow the master calendar.</p>
      <p><b>Choose one way, once.</b> It is kept on the batch and used for every holiday week from now on, in this cycle and the next ones:</p>
      <ul className="list-disc space-y-0.5 pl-4">
        {/* // rule-policy: technical backup-public-holidays-only Closed calendar dates are skipped when previewing a backup slot. */}
        <li><b>Weekend blocks</b>: choose Saturday or Sunday blocks once for the timetable. You pick the blocks in order; <b>1</b> is used first. A week that loses one day uses block 1, a week that loses two days uses blocks 1 and 2. If a block falls on a holiday or during a term break, the next block is tried. The batch&rsquo;s own trainer and room take it.</li>
        <li><b>Extra hours</b>: the class days left in that week run longer, straight after the class, until the lost hours are made up. The trainer and room of that class take them.</li>
      </ul>
      {/* // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Show a same-week example using a Saturday block. */}
      <p><b>Example:</b> classes Mon–Fri 9:00–13:00 and Australia Day falls on Tuesday. With Saturday morning selected first, that week gets Saturday 9:00–13:00 instead. With 1 h extra hours, Mon, Wed, Thu and Fri each run to 14:00.</p>
      <p className="text-[11px]"><i className="ri-book-open-line" aria-hidden="true" /> a class of the batch (cannot be picked) · green number = a backup block and its order. Next stays grey until every holiday week of this placement is covered.</p>
    </div>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p> : null}
    {sides.map((side) => {
      const units = short.filter((u) => sideOf(u) === side), rows = classRows[side];
      const r = rule[side], how: BackupHow = r.how ?? "day";
      const preview = rulePreview(units, rows, r, today);
      // only weeks not over yet
      const upcoming = (cycles ?? []).map((c) => ({ c, weeks: rulePreview([cycleUnit(c, side)], rows, r, today).filter((w) => addDays(w.w, 6) >= today) }));
      // rule-policy: technical backup-public-holidays-only Count only weeks with eligible holiday losses.
      const need = blocksNeeded([...preview, ...upcoming.flatMap((x) => x.weeks)]);
      const max = need ? need + (spare[side] ? SPARE_BLOCKS : 0) : Number.POSITIVE_INFINITY;
      const start = starts[side];
      const mine = (start && upcoming.find((x) => x.c.from <= start && x.c.to >= start)?.c.cycle) || null;
      const shown = upcoming.find((x) => x.c.cycle === (cyclePick[side] ?? mine ?? upcoming[0]?.c.cycle)) ?? null;
      const pill = (on: boolean) => `flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold ${on ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700"}`;
      const summary = <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className={`rounded px-1.5 text-[11px] font-semibold ${side === "prerequisite" ? "bg-sky-100 text-sky-900" : "bg-primary-100 text-primary-900"}`}>{side === "prerequisite" ? "PreReq" : "Regular"}</span>
        {units.map((u) => <span key={u.code} className="text-foreground-800"><b>{u.code}</b> {u.hours} h short</span>)}
      </p>;
      if (units.length && !preview.length) return <div key={side} className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid="placement-backup-side">
        {summary}
        {/* // rule-policy: technical backup-public-holidays-only The server still requires all scheduled unit hours. */}
        <p role="alert" className="text-xs text-amber-900">These hours are outside the public holiday backup rule. Go back and adjust the batch schedule.</p>
      </div>;
      return <div key={side} className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid="placement-backup-side">
        {summary}
        <p className="text-xs text-foreground-700">Used for every holiday week of {side === "prerequisite" ? "this run and the PreReq batch's later runs" : "this Regular batch, as long as it runs"}.</p>
        <fieldset className="flex flex-wrap gap-2 text-xs" data-testid="placement-backup-how">
          <legend className="sr-only">Make up the lost hours by</legend>
          {/* // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Expose weekend bookings and existing extra-hours scheduling. */}
          {([["day", "Weekend blocks"], ["hours", "Extra hours on the class days"]] as [BackupHow, string][]).map(([h, label]) =>
            <label key={h} className={pill(how === h)}>
              <input type="radio" name={`backup-how-${side}`} checked={how === h} onChange={() => onRule(side, { ...r, how: h, extra: r.extra ?? 1 })} className="accent-primary-600" />{label}</label>)}
        </fieldset>
        {how === "hours" ? <label className="flex flex-wrap items-center gap-2 text-xs text-foreground-700">
          Up to
          <SearchableSelect value={r.extra ?? 1} onChange={(e) => onRule(side, { ...r, how: "hours", extra: Number(e.target.value) })} data-testid="placement-backup-extra"
            className="rounded-md border border-background-300 px-2 py-1 text-xs font-semibold">
            {EXTRA_HOURS.map((h) => <option key={h} value={h}>{h} h</option>)}</SearchableSelect>
          more a class day, straight after the class, on the class days left in a holiday week (only the hours that week lost). The trainer and room of that class take them.
        </label> : <>
          <p className="text-xs text-foreground-700" data-testid="placement-backup-need">
            {need ? <>Pick <b>{need} block{need === 1 ? "" : "s"}</b> for the busiest holiday week. </> : null}
            Pick the Saturday or Sunday blocks in the order to use them. Tap a number to remove it.{" "}
            {r.slots.length > max ? <b className="text-amber-900">Remove {r.slots.length - max} block{r.slots.length - max === 1 ? "" : "s"}: only {max} are used.</b> : null}</p>
          <BackupWeekendSlots rule={r} onRule={(choice) => onRule(side, choice)} rows={rows} max={max} />
          {need ? <label className="flex items-center gap-1.5 text-xs text-foreground-700">
            <input type="checkbox" checked={spare[side]} onChange={(e) => setSpare((x) => ({ ...x, [side]: e.target.checked }))} className="accent-primary-600" data-testid="placement-backup-spare" />
            Allow {SPARE_BLOCKS} spare blocks (used when an earlier block is unavailable)</label> : null}</>}
        {preview.length ? <><p className="text-xs font-semibold text-foreground-800">This placement</p>
          {/* // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Show how the recurring rule is used in the current placement. */}
          <ul className="space-y-1 text-xs" data-testid="placement-backup-weeks">{preview.map((wk) => weekItem(side, how, wk, "placement-backup-week"))}</ul></> : null}
        <div className="space-y-1.5 border-t border-background-200 pt-2" data-testid="placement-backup-cycles">
          <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-foreground-800">
            Upcoming holiday weeks in
            <SearchableSelect value={shown?.c.cycle ?? ""} onChange={(e) => setCyclePick((x) => ({ ...x, [side]: Number(e.target.value) }))} disabled={!upcoming.length}
              className="max-w-full rounded-md border border-background-300 px-2 py-1 text-xs font-semibold" data-testid="placement-backup-cycle">
              {upcoming.map(({ c, weeks }) => <option key={c.cycle} value={c.cycle}>Cycle {c.cycle} ({longDay(c.from)} – {longDay(c.to)}){c.cycle === mine ? ", this student" : ""} · {weeks.length} holiday week{weeks.length === 1 ? "" : "s"}</option>)}
            </SearchableSelect></label>
          {cycleErr ? <p role="alert" className="text-xs text-red-800">{cycleErr}</p>
            : cycles === null ? <p className="text-xs text-foreground-500">Loading the cycles…</p>
            : !upcoming.length ? <p className="text-xs text-foreground-600">The master calendar has no upcoming cycle.</p>
            // rule-policy: technical backup-public-holidays-only The preview uses eligible public holiday class days.
            : !shown?.weeks.length ? <p className="text-xs text-foreground-600">No scheduled class days fall on a public holiday in cycle {shown?.c.cycle}.</p>
            : <>
              <p className="text-xs text-foreground-600">With the choice above, each holiday week of cycle {shown.c.cycle} gets{side === "prerequisite" ? " (when a PreReq run is on that week)" : ""}:</p>
              <ul className="space-y-1 text-xs" data-testid="placement-backup-cycle-weeks">{shown.weeks.map((wk) => weekItem(side, how, wk, "placement-backup-cycle-week"))}</ul></>}
        </div>
      </div>;
    })}
    {checking ? <p className="text-xs text-foreground-500">Checking the hours…</p> : null}
  </section>;
}
