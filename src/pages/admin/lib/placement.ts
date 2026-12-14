// PLACEMENT-DIALOG (owner 2026-12-09): the student "Add to batch" placement, on placement_plan / placement_save (20261209200000).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";

export interface ResOpt { id: string; name: string; busy: number; reason: string | null; current: boolean; seats?: number | null; linked?: boolean; courseTrainer?: boolean; main?: boolean }
export interface ResBlock { classes: number; currentRoom: string | null; currentTrainer: string | null; proposedRoom: string | null; proposedTrainer: string | null;
  noCourseTrainer: boolean; rooms: ResOpt[]; trainers: ResOpt[];
  /** STAFF-FIRST-GRID: worked out on the new batch's week grid (free = free in every picked box for 12 weeks). */
  grid?: boolean;
  /** DAY-STAFF: each class day has its own trainer and room, picked on the week grid. */
  perDay?: boolean;
  /** DAY-STAFF-EDIT: each class day's trainers and rooms, free or busy (with why), for the Room and trainer step. */
  days?: DayOpts[] }
export interface DayOpt { id: string; name: string; free: boolean; why: string | null }
export interface DayOpts { weekday: number; start: string; trainers: DayOpt[]; rooms: DayOpt[] }
export interface PlanUnit { unitId: string; code: string; hours: number | null; days?: number; start: string; end: string; id?: string }
export interface WeekSlot { weekday: number; start: string; end: string; roomId?: string; trainerId?: string }
export interface TimelineItem { kind: "prereq" | "waiting" | "regular"; code?: string; name?: string; start: string | null; end: string | null; hours?: string | number | null; note?: string }
export interface Plan {
  mode: "new" | "change" | "other"; groupId: string; courseId: string; calendar: "coe" | "voe"; enrolmentId: string | null; today: string; buffer: number; otherIntake: string | null;
  prereq: { needed: boolean; units: { unitId: string; code: string; name: string; hours: number | null; done: boolean }[]; batchId: string | null; week: WeekSlot[]; weekHours: number;
    current: boolean; custom: boolean; hasCurrent: boolean; currentStart: string | null; currentEnd: string | null; start: string | null; end: string | null; target: string | null;
    defaultTarget: string | null; run: PlanUnit[]; hours: number | null; days: number | null; existing: { batchId: string; unitBatchIds: string[]; students: number } | null;
    clash: boolean; resources: ResBlock | null; new?: boolean };
  // BATCH-AT-FIRST-STUDENT (owner 2026-12-11): batchId is empty and new is set when the batch is made with this student (next: every
  // Regular batch is full); its trainer and room are picked in the Room and trainer step.
  regular: { batchId: string | null; new?: boolean; next?: boolean; batch: string; first: string | null; chosen: string | null; starts: { date: string; units: string }[]; waiting: boolean; current: string | null;
    locked: boolean; resources: ResBlock };
  timeline: TimelineItem[]; warnings: string[]; newBatch?: boolean; newRegular?: boolean; newPrereq?: boolean;
}

const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const parts = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`);
  return { wd: x.toLocaleDateString("en-AU", { weekday: "short", timeZone: "UTC" }), day: x.getUTCDate(), mon: x.toLocaleDateString("en-AU", { month: "short", timeZone: "UTC" }), yr: x.getUTCFullYear() };
};
/** "Mon 14 Dec 2026" */
export const dayLabel = (d: string | null | undefined) => { if (!d) return "—"; const p = parts(d); return `${p.wd} ${p.day} ${p.mon} ${p.yr}`; };
/** "Mon 14 – Fri 18 Dec 2026", "Mon 28 Dec – Fri 8 Jan 2027" */
export const rangeLabel = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a) return "—";
  if (!b || a === b) return dayLabel(a);
  const x = parts(a), y = parts(b);
  if (x.yr !== y.yr) return `${dayLabel(a)} – ${dayLabel(b)}`;
  if (x.mon !== y.mon) return `${x.wd} ${x.day} ${x.mon} – ${y.wd} ${y.day} ${y.mon} ${y.yr}`;
  return `${x.wd} ${x.day} – ${y.wd} ${y.day} ${y.mon} ${y.yr}`;
};
/** "Mon–Fri 09:00–13:00", "Tue, Thu 09:00–13:00 · Wed 14:00–17:00" */
export const weekLabel = (week: WeekSlot[]) => {
  const t = (s: string) => s.slice(0, 5);
  const groups = new Map<string, number[]>();
  for (const w of week) { const k = `${t(w.start)}–${t(w.end)}`; groups.set(k, [...(groups.get(k) ?? []), Number(w.weekday)]); }
  return [...groups.entries()].map(([time, days]) => {
    const ds = [...new Set(days)].sort((p, q) => p - q);
    const runs: number[][] = [];
    for (const d of ds) { const last = runs[runs.length - 1]; if (last && d === last[last.length - 1] + 1) last.push(d); else runs.push([d]); }
    // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): three or more days in a row read as a range (Mon–Fri); layout only, no configurable value.
    return `${runs.map((r) => (r.length >= 3 ? `${WD[r[0]]}–${WD[r[r.length - 1]]}` : r.map((d) => WD[d]).join(", "))).join(", ")} ${time}`;
  }).join(" · ");
};
const hoursText = (h: number | string | null | undefined) => (h === null || h === undefined || h === "" ? "" : `${Number(h)} h`);
/** "CPCCWHS2001 · Mon 14 – Fri 18 Dec 2026 · 20 h · Mon–Fri 09:00–13:00" */
export const prereqLine = (p: Plan["prereq"]) => [p.run.map((u) => u.code).join(", "), rangeLabel(p.start, p.end), hoursText(p.hours), weekLabel(p.week)].filter(Boolean).join(" · ");

export interface Choices { prereqStart: string | null; regularStart: string | null; regularBatch: string | null;
  preRoom: string | null | undefined; preTrainer: string | null | undefined; regRoom: string | null | undefined; regTrainer: string | null | undefined }
const NONE: Choices = { prereqStart: null, regularStart: null, regularBatch: null, preRoom: undefined, preTrainer: undefined, regRoom: undefined, regTrainer: undefined };

/** The value the dialog books: the Admin's pick when it is still free, else the proposal. */
export const pickOf = (picked: string | null | undefined, block: ResBlock | null | undefined, kind: "room" | "trainer") => {
  if (!block) return null;
  const list = kind === "room" ? block.rooms : block.trainers;
  if (picked && list.some((o) => o.id === picked && (o.busy === 0 || o.current))) return picked;
  // RES-DEFAULT-FREE (owner 2026-12-09: "let the system select the default from availability and the admin can change it, but don't throw
  // this error"): the proposal, else the first free option (a course trainer first); never "none" while something is free.
  const proposed = kind === "room" ? block.proposedRoom : block.proposedTrainer;
  if (proposed) return proposed;
  const free = list.filter((o) => o.busy === 0 || o.current);
  return (free.find((o) => o.current) ?? free.find((o) => kind === "trainer" ? !!o.courseTrainer : !!(o.main || o.linked)) ?? free[0])?.id ?? null;
};
/** What still stops Next on Room and trainer: a block with classes and no free room or trainer. */
export function resourcesMissing(plan: Plan, choices: Choices): string {
  const out: string[] = [];
  const check = (label: string, block: ResBlock | null | undefined, room: string | null | undefined, trainer: string | null | undefined) => {
    if (!block || !block.classes) return;
    const miss = [!pickOf(room, block, "room") ? "room" : "", !pickOf(trainer, block, "trainer") ? "trainer" : ""].filter(Boolean);
    if (miss.length) out.push(`${label}: no ${miss.join(" or ")} is free at these class times`);
  };
  if (plan.prereq.needed) check("PreReq run", plan.prereq.resources, choices.preRoom, choices.preTrainer);
  check("Regular batch", plan.regular.resources, choices.regRoom, choices.regTrainer);
  return out.length ? `${out.join("; ")}. Pick another start date, or free a room / trainer (Bookings, Availability), then come back.` : "";
}

/** prereqBatch: a PreReq batch of the other side of the course (VOE-MIX-SIDES, a VoE student), else null for the intake's own. */
export function usePlacement(groupId: string | null, studentId: string, prereqBatch: string | null = null) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<Choices>(NONE);
  const seq = useRef(0);
  // STAFF-FIRST-GRID (owner 2026-12-13): a batch made with this student takes its trainer / room block from its week grid (free in every
  // picked box), not from the preview batch's default times.
  // rule-policy: technical staff-first-grid 2026-12-13 owner (STAFF-FIRST-GRID): a new batch's trainer and room come from its week grid; no configurable value.
  const [grid, setGridAt] = useState<{ regular: ResBlock | null; prereq: ResBlock | null }>({ regular: null, prereq: null });
  useEffect(() => { setChoices(NONE); setPlan(null); setGridAt({ regular: null, prereq: null }); }, [groupId, studentId, prereqBatch]);
  useEffect(() => {
    if (!groupId) return;
    const n = ++seq.current;
    setLoading(true); setError("");
    void supabase.rpc("placement_plan", { p_group: groupId, p_student: studentId, p_prereq_start: choices.prereqStart, p_regular_start: choices.regularStart,
      p_regular_batch: choices.regularBatch, p_prereq_batch: prereqBatch }).then(({ data, error: e }) => {
      if (n !== seq.current) return;
      setLoading(false);
      if (e) { setError(friendlyDbError(e)); return; }
      setPlan(data as Plan);
    });
  }, [groupId, studentId, prereqBatch, choices.prereqStart, choices.regularStart, choices.regularBatch]);
  const set = useCallback((patch: Partial<Choices>) => setChoices((c) => ({ ...c, ...patch })), []);
  const setGrid = useCallback((which: "regular" | "prereq", block: ResBlock | null) => setGridAt((g) => (g[which] === block ? g : { ...g, [which]: block })), []);
  const shown = useMemo<Plan | null>(() => !plan ? null : {
    ...plan,
    regular: plan.regular.new && grid.regular ? { ...plan.regular, resources: grid.regular } : plan.regular,
    prereq: plan.prereq.new && grid.prereq ? { ...plan.prereq, resources: grid.prereq } : plan.prereq,
  }, [plan, grid]);
  /** weeks: the class days and times of a batch made with this student (WEEKLY-HOURS-ONLY), else null. */
  // BACKUP-CLASSES (owner 2026-12-14): the same choices go to placement_save_backup (with the backup classes) and to its trial run
  // placement_hours_check, which lists the units the weekly class times leave short.
  const args = useCallback((reason: string, overrideReason?: string, weeks?: { regular: unknown[] | null; prereq: unknown[] | null }) => !shown || !groupId ? null : ({
      p_group: groupId, p_student: studentId, p_prereq_start: choices.prereqStart, p_regular_start: shown.regular.chosen,
      p_regular_batch: choices.regularBatch ?? shown.regular.batchId, p_prereq_batch: prereqBatch,
      p_prereq_room: shown.prereq.needed ? pickOf(choices.preRoom, shown.prereq.resources, "room") : null,
      p_prereq_trainer: shown.prereq.needed ? pickOf(choices.preTrainer, shown.prereq.resources, "trainer") : null,
      p_regular_room: pickOf(choices.regRoom, shown.regular.resources, "room"), p_regular_trainer: pickOf(choices.regTrainer, shown.regular.resources, "trainer"),
      p_reason: reason || null, ...(overrideReason ? { p_override_reason: overrideReason } : {}),
      ...(weeks?.regular?.length ? { p_regular_week: weeks.regular } : {}), ...(weeks?.prereq?.length ? { p_prereq_week: weeks.prereq } : {}) }), [shown, groupId, studentId, prereqBatch, choices]);
  const check = useCallback(async (weeks: { regular: unknown[] | null; prereq: unknown[] | null }, backup: BackupClass[], overrideReason?: string, rule?: BackupRules | null) => {
    // the trial is undone, so it passes a paused course side (the real save still asks for Enrol anyway)
    const a = args("", overrideReason || "Backup hours check (trial run, undone)", weeks);
    if (!a) return { error: "Nothing to check yet.", short: [] as ShortUnit[], prereqRun: null, rules: {} as BackupRules };
    const { data, error: e } = await supabase.rpc("placement_hours_check", { ...a, p_backup: backup, ...(rule ? { p_backup_rule: rule } : {}) });
    if (e) return { error: friendlyDbError(e), short: [] as ShortUnit[], prereqRun: null, rules: {} as BackupRules };
    const r = data as { error: string | null; short: ShortUnit[]; prereqRun?: PrereqRunHours | null; rules?: { prerequisite?: BackupRule | null; regular?: BackupRule | null } | null };
    const rules: BackupRules = {};
    if (r.rules?.prerequisite) rules.prerequisite = r.rules.prerequisite;
    if (r.rules?.regular) rules.regular = r.rules.regular;
    // BACKUP-NO-BREAKS (owner 2026-12-14 "term break don't need"): the term-break days in these units' dates are not lost days
    let shortList: ShortUnit[] = r.short ?? [];
    if (shortList.length && shown) {
      const lo = shortList.reduce((m, u) => (u.from < m ? u.from : m), shortList[0].from), hi = shortList.reduce((m, u) => (u.to > m ? u.to : m), shortList[0].to);
      const { data: br, error: be } = await supabase.rpc("backup_break_days", { p_course: shown.courseId, p_lo: lo, p_hi: hi });
      if (be) return { error: friendlyDbError(be), short: [] as ShortUnit[], prereqRun: null, rules: {} as BackupRules };
      const breaks = (br as string[] | null) ?? [];
      shortList = shortList.map((u) => ({ ...u, breakDays: breaks.filter((d) => d >= u.from && d <= u.to) }));
    }
    return { error: r.error ? friendlyDbError({ message: r.error }) : "", short: shortList, prereqRun: r.prereqRun ?? null, rules };
  }, [args, shown]);
  const save = useCallback(async (reason: string, overrideReason?: string, weeks?: { regular: unknown[] | null; prereq: unknown[] | null }, backup?: BackupClass[], rule?: BackupRules | null) => {
    const a = args(reason, overrideReason, weeks);
    if (!a) return { error: "Nothing to save yet." } as const;
    const { data, error: e } = backup?.length || rule ? await supabase.rpc("placement_save_backup", { ...a, p_backup: backup ?? [], ...(rule ? { p_backup_rule: rule } : {}) }) : await supabase.rpc("placement_save", a);
    if (e) return { error: friendlyDbError(e), raw: e } as const;
    return { data: data as { enrolmentId: string; mode: string; prerequisite?: number; regular?: number; nextCycle?: number; waitingPrereq?: boolean;
      regularStart: string | null; moved?: number; warnings?: string[] } } as const;
  }, [args]);
  return { plan: shown, loading, error, choices, set, save, check, setGrid };
}

/** BACKUP-CLASSES: a unit the weekly class times leave short, and a backup class given for it. */
export interface ShortUnit { type: "regular" | "prerequisite"; code: string; hours: number; from: string; to: string; offDays: string[];
  /** BACKUP-NO-BREAKS: the term-break days among offDays (no backup is made for them; a backup never lands on one either) */
  breakDays?: string[] }
/** PREREQ-BACKUP-HOURS (owner 2026-12-14): the PreReq run's real hours from the trial run: need, the classes its weekly times give
 * (planned, after holidays) and the backup classes given; from / to are its Monday-Sunday weeks. */
export interface PrereqRunHours { start: string; end: string; from: string; to: string; need: number; planned: number; backup: number;
  units: { code: string; need: number; planned: number; backup: number }[];
  /** PREREQ-BACKUP-RULE: the PreReq batch's backup slots (used for every holiday week of its runs), when it has them. */
  rule?: BackupRule | null }
/** PREREQ-BACKUP-RULE (owner 2026-12-14): how a PreReq / Regular batch makes up a week that loses class days: "day" = add a class on
 * another day (the slots, in the order they are used; weekday 1 = Monday ... 7 = Sunday); "hours" = extra hours (at most `extra` a class
 * day) right after the class on each class day left that week ("Allow backup with two option adding day or extra hrs"). */
export interface BackupRule { how?: BackupHow; slots: { weekday: number; start: string; end: string }[]; extra?: number }
export type BackupHow = "day" | "hours";
/** The backup choice per side sent with the check / save: a side left out keeps its batch's choice; {slots: []} clears it. */
export type BackupRules = { prerequisite?: BackupRule; regular?: BackupRule };
export const EXTRA_HOURS = [0.5, 1, 1.5, 2, 3, 4];
/** The rule as the database stores it (only the fields of its kind). */
export const ruleOut = (r: BackupRule): BackupRule => (r.how === "hours" ? { how: "hours", slots: [], extra: r.extra ?? 1 } : { how: "day", slots: r.slots });
/** The rule adds something: slots given, or extra hours. */
export const ruleOn = (r: BackupRule | null | undefined) => !!r && (r.how === "hours" ? (r.extra ?? 0) > 0 : r.slots.length > 0);
export interface BackupClass { code: string; date: string; start: string; end: string; trainerId: string; roomId: string }
export const BACKUP_BLOCK_H = 4;
const hhmm = (t: string) => { const [h, m] = t.slice(0, 5).split(":").map(Number); return h * 60 + (m || 0); };
/** Hours of one backup class (a 4 h block, or the extra hours after a class). */
export const backupHours = (b: { start: string; end: string }) => Math.max(0, hhmm(b.end) - hhmm(b.start)) / 60;
/** Hours of backup classes given for a unit. */
export const backupHoursOf = (value: BackupClass[], code: string) => value.filter((b) => b.code === code).reduce((t, b) => t + backupHours(b), 0);
/** Every short unit has enough backup classes (4 h each) with a day, trainer and room. */
export const backupCovered = (short: ShortUnit[], value: BackupClass[]) => short.every((u) => {
  const rows = value.filter((b) => b.code === u.code);
  return rows.every((b) => b.date && b.trainerId && b.roomId) && backupHoursOf(value, u.code) >= u.hours;
});
// PREREQ-BACKUP-RULE (owner 2026-12-14): the Backup hours grid helpers (weeks that lose class days, what the slots give each week).
export type ClassRow = { weekday: number; start: string; end: string; trainerId?: string; roomId?: string };
/** PREREQ-BACKUP-RULE: backups for every holiday week (the choice kept on the batch) or one week at a time. */
export type BackupMode = "all" | "one";
const hmMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(Date.parse(`${d}T00:00:00Z`) + n * 86400000);
const wdOf = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
export const mondayOf = (d: string) => addDays(d, 1 - wdOf(d));
export const backupSide = (u: ShortUnit): "regular" | "prerequisite" => (u.type === "prerequisite" ? "prerequisite" : "regular");
export const overlaps = (rows: ClassRow[], weekday: number, b: { start: string; end: string }) =>
  rows.some((r) => r.weekday === weekday && hmMin(r.start.slice(0, 5)) < hmMin(b.end) && hmMin(r.end.slice(0, 5)) > hmMin(b.start));
/** Class hours of one weekday of the weekly times. */
const dayHours = (rows: ClassRow[], weekday: number) => rows.filter((r) => r.weekday === weekday).reduce((t, r) => t + Math.max(0, hmMin(r.end.slice(0, 5)) - hmMin(r.start.slice(0, 5))) / 60, 0);

/** The weeks of a side that lose class days: Monday, lost days and lost hours. */
export function lostWeeks(units: ShortUnit[], rows: ClassRow[]) {
  const wds = new Set(rows.map((r) => r.weekday));
  const days = [...new Set(units.flatMap((u) => u.offDays.filter((d) => d >= u.from && d <= u.to && wds.has(wdOf(d)) && !u.breakDays?.includes(d))))].sort();
  const weeks = [...new Set(days.map(mondayOf))].sort();
  return weeks.map((w) => { const lost = days.filter((d) => d >= w && d <= addDays(w, 6)); return { w, lost, hours: lost.reduce((t, d) => t + dayHours(rows, wdOf(d)), 0) }; });
}
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** Extra hours: one slot right after the last class of each class day of the week (not past 23:59), as the database makes them. */
export const extraSlots = (rows: ClassRow[], extra: number) => [...new Set(rows.map((r) => r.weekday))].sort((a, b) => a - b).flatMap((wd) => {
  const end = Math.max(...rows.filter((r) => r.weekday === wd).map((r) => hmMin(r.end.slice(0, 5))));
  return end + extra * 60 <= 23 * 60 + 59 ? [{ weekday: wd, start: hm(end), end: hm(end + extra * 60), extra: true }] : [];
});
/** PREREQ-BACKUP-RULE: what the choice gives each holiday week (as the database lays it: in order, off days and class times skipped;
 * extra hours only what the week lost). */
export function rulePreview(units: ShortUnit[], rows: ClassRow[], rule: BackupRule, today: string) {
  const off = new Set(units.flatMap((u) => u.offDays));
  const slots: { weekday: number; start: string; end: string; extra?: boolean }[] = rule.how === "hours" ? extraSlots(rows, rule.extra ?? 0) : rule.slots;
  return lostWeeks(units, rows).map((wk) => {
    const picks: { date: string; start: string; end: string }[] = [];
    let left = wk.hours;
    for (const s0 of slots) {
      const s = s0.extra ? { ...s0, end: hm(Math.min(hmMin(s0.end), hmMin(s0.start) + Math.ceil(left * 4) * 15)) } : s0;
      if (left <= 0) break;
      const date = addDays(wk.w, s.weekday - 1);
      if (off.has(date) || date < today || (!s.extra && overlaps(rows, s.weekday, s))) continue;
      picks.push({ date, start: s.start, end: s.end });
      left -= (hmMin(s.end) - hmMin(s.start)) / 60;
    }
    return { ...wk, picks, left: Math.max(0, left) };
  });
}
/** BACKUP-CYCLES (owner 2026-12-14): one master calendar cycle still to finish, with its days that have no class (backup_cycle_weeks). */
export interface CycleOff { cycle: number; from: string; to: string; offDays: string[]; breakDays?: string[] }
/** The cycle as a short unit of a side, so lostWeeks / rulePreview show its holiday weeks. */
export const cycleUnit = (c: CycleOff, side: "regular" | "prerequisite"): ShortUnit => ({ type: side, code: `Cycle ${c.cycle}`, hours: 0, from: c.from, to: c.to, offDays: c.offDays, breakDays: c.breakDays ?? [] });
/** Add a day: how many blocks are needed = the most class days a holiday week loses (this placement's weeks and every upcoming cycle's). */
export const blocksNeeded = (weeks: { lost: string[] }[]) => weeks.reduce((m, w) => Math.max(m, w.lost.length), 0);
/** Spare blocks allowed on top when the admin asks for them (used when a picked block itself falls on a holiday). */
export const SPARE_BLOCKS = 2;
/** Next is allowed: per side, every short unit is covered (one at a time), or every holiday week is filled by the choice (every holiday week). */
export function backupReady(short: ShortUnit[], value: BackupClass[], mode: Record<"regular" | "prerequisite", BackupMode>, rule: Record<"regular" | "prerequisite", BackupRule>,
  rows: Record<"regular" | "prerequisite", ClassRow[]>, today: string) {
  const covered = (list: ShortUnit[]) => list.every((u) => backupHoursOf(value, u.code) >= u.hours - 0.001);
  return (["prerequisite", "regular"] as const).every((side) => {
    const list = short.filter((u) => backupSide(u) === side);
    // BACKUP-NO-BREAKS: nothing to make up when no public holiday takes a class day (term-break weeks need no backup)
    return !list.length || !lostWeeks(list, rows[side]).length || (mode[side] === "all" ? ruleOn(rule[side]) && rulePreview(list, rows[side], rule[side], today).every((w) => w.left <= 0) : covered(list));
  });
}

export type StepKey = "course" | "prereq" | "units" | "resources" | "backup" | "confirm";
export const STEPS: { key: StepKey; label: string }[] = [
  { key: "course", label: "Course" }, { key: "prereq", label: "PreReq" }, { key: "units", label: "Units" }, { key: "resources", label: "Room and trainer" }, { key: "backup", label: "Backup hours" }, { key: "confirm", label: "Confirm" },
];
/** The steps shown: PreReq is skipped when it is done (or the course has none). */
export const stepsFor = (plan: Plan | null, withCourse: boolean) => STEPS.filter((s) => (s.key !== "course" || withCourse) && (s.key !== "prereq" || !!plan?.prereq.needed));
