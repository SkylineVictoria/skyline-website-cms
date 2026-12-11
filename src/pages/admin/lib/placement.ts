// PLACEMENT-DIALOG (owner 2026-12-09): the student "Add to batch" placement, on placement_plan / placement_save (20261209200000).
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";

export interface ResOpt { id: string; name: string; busy: number; reason: string | null; current: boolean; seats?: number | null; linked?: boolean; courseTrainer?: boolean; main?: boolean }
export interface ResBlock { classes: number; currentRoom: string | null; currentTrainer: string | null; proposedRoom: string | null; proposedTrainer: string | null;
  noCourseTrainer: boolean; rooms: ResOpt[]; trainers: ResOpt[]; waiting?: boolean }
export interface PlanUnit { unitId: string; code: string; hours: number | null; days?: number; start: string; end: string; id?: string }
export interface WeekSlot { weekday: number; start: string; end: string }
export interface TimelineItem { kind: "prereq" | "waiting" | "regular"; code?: string; name?: string; start: string | null; end: string | null; hours?: string | number | null; note?: string }
export interface Plan {
  mode: "new" | "change" | "other"; groupId: string; courseId: string; calendar: "coe" | "voe"; enrolmentId: string | null; today: string; buffer: number; otherIntake: string | null;
  prereq: { needed: boolean; units: { unitId: string; code: string; name: string; hours: number | null; done: boolean }[]; batchId: string | null; week: WeekSlot[]; weekHours: number;
    current: boolean; custom: boolean; hasCurrent: boolean; currentStart: string | null; currentEnd: string | null; start: string | null; end: string | null; target: string | null;
    defaultTarget: string | null; run: PlanUnit[]; hours: number | null; days: number | null; existing: { batchId: string; unitBatchIds: string[]; students: number } | null;
    clash: boolean; resources: ResBlock | null };
  regular: { batchId: string; batch: string; first: string | null; chosen: string | null; starts: { date: string; units: string }[]; waiting: boolean; current: string | null;
    locked: boolean; resources: ResBlock };
  timeline: TimelineItem[]; warnings: string[];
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

/**
 * BATCH-RESOURCES-FIXED (owner 2026-12-11: "after first time we know everything about batch so just don't allow admin to change, just notify
 * and done"): a batch (or PreReq run) that already has its room and trainer keeps them; Add to batch shows them and moves on.
 * BATCH-SLEEPS-WITHOUT-STUDENTS (owner 2026-12-11): only once it has a student. While it waits for its first student ('waiting', from
 * placement_plan) the room and trainer are picked in this step; with its last student gone the batch releases them and waits again.
 */
// rule-policy: technical batch-resources-fixed 2026-12-11 owner (BATCH-RESOURCES-FIXED): a batch with its room and trainer set keeps them when a student is added; no configurable value.
export const fixedBlock = (block: ResBlock | null | undefined) => !!(block && !block.waiting && block.currentRoom && block.currentTrainer);
/** The value the dialog books: the batch's own room / trainer once set, else the Admin's pick when it is still free, else the proposal. */
export const pickOf = (picked: string | null | undefined, block: ResBlock | null | undefined, kind: "room" | "trainer") => {
  if (!block) return null;
  if (fixedBlock(block)) return kind === "room" ? block.currentRoom : block.currentTrainer;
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

export function usePlacement(groupId: string | null, studentId: string) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<Choices>(NONE);
  const seq = useRef(0);
  useEffect(() => { setChoices(NONE); setPlan(null); }, [groupId, studentId]);
  useEffect(() => {
    if (!groupId) return;
    const n = ++seq.current;
    setLoading(true); setError("");
    void supabase.rpc("placement_plan", { p_group: groupId, p_student: studentId, p_prereq_start: choices.prereqStart, p_regular_start: choices.regularStart,
      p_regular_batch: choices.regularBatch, p_prereq_batch: null }).then(({ data, error: e }) => {
      if (n !== seq.current) return;
      setLoading(false);
      if (e) { setError(friendlyDbError(e)); return; }
      setPlan(data as Plan);
    });
  }, [groupId, studentId, choices.prereqStart, choices.regularStart, choices.regularBatch]);
  const set = useCallback((patch: Partial<Choices>) => setChoices((c) => ({ ...c, ...patch })), []);
  const save = useCallback(async (reason: string, overrideReason?: string) => {
    if (!plan || !groupId) return { error: "Nothing to save yet." } as const;
    const { data, error: e } = await supabase.rpc("placement_save", {
      p_group: groupId, p_student: studentId, p_prereq_start: choices.prereqStart, p_regular_start: plan.regular.chosen,
      p_regular_batch: choices.regularBatch ?? plan.regular.batchId, p_prereq_batch: null,
      p_prereq_room: plan.prereq.needed ? pickOf(choices.preRoom, plan.prereq.resources, "room") : null,
      p_prereq_trainer: plan.prereq.needed ? pickOf(choices.preTrainer, plan.prereq.resources, "trainer") : null,
      p_regular_room: pickOf(choices.regRoom, plan.regular.resources, "room"), p_regular_trainer: pickOf(choices.regTrainer, plan.regular.resources, "trainer"),
      p_reason: reason || null, ...(overrideReason ? { p_override_reason: overrideReason } : {}) });
    if (e) return { error: friendlyDbError(e), raw: e } as const;
    return { data: data as { enrolmentId: string; mode: string; prerequisite?: number; regular?: number; nextCycle?: number; waitingPrereq?: boolean;
      regularStart: string | null; moved?: number; warnings?: string[] } } as const;
  }, [plan, groupId, studentId, choices]);
  return { plan, loading, error, choices, set, save };
}

export type StepKey = "course" | "prereq" | "units" | "resources" | "confirm";
export const STEPS: { key: StepKey; label: string }[] = [
  { key: "course", label: "Course" }, { key: "prereq", label: "PreReq" }, { key: "units", label: "Units" }, { key: "resources", label: "Room and trainer" }, { key: "confirm", label: "Confirm" },
];
/** The steps shown: PreReq is skipped when it is done (or the course has none). */
export const stepsFor = (plan: Plan | null, withCourse: boolean) => STEPS.filter((s) => (s.key !== "course" || withCourse) && (s.key !== "prereq" || !!plan?.prereq.needed)
  // BATCH-RESOURCES-FIXED: Room and trainer is skipped when every batch the student joins already has its room and trainer (shown on Confirm).
  && (s.key !== "resources" || !plan || !resourcesFixed(plan)));
/** The step to show: `at` when it is shown, else the next shown step after it (a skipped step moves on, never back). */
export const shownStep = (steps: { key: StepKey }[], at: StepKey): StepKey => {
  if (steps.some((x) => x.key === at)) return at;
  const order = STEPS.findIndex((x) => x.key === at);
  return (steps.find((x) => STEPS.findIndex((y) => y.key === x.key) > order) ?? steps[steps.length - 1] ?? { key: at }).key;
};
/** Every block the student joins already has its room and trainer. */
export const resourcesFixed = (plan: Plan) => fixedBlock(plan.regular.resources) && (!plan.prereq.needed || !plan.prereq.resources || fixedBlock(plan.prereq.resources));
