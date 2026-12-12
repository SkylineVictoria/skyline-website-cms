// BATCH-PROBLEM-FLAGS (owner 2026-12-10: "if there is any problem in a batch, flag the batch and also the cohort [course], so the admin
// understands something is wrong and needs fixing"; "when a batch has an orphan / danger, show the same colour on Cohorts like Attendance"):
// each running batch's booked classes from today without a trainer / room, or with one no longer on the course (taken off or inactive),
// counted per batch and per course; Cohorts in the menu shows the number of batches to fix. One shared store: the menu reads it every
// 2 minutes, the Cohorts page whenever data changes.
// rule-policy: technical batch-problem-flags 2026-12-10 owner (BATCH-PROBLEM-FLAGS): display of batch_resources_classes / course_trainers_list; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";

export interface BatchProblem { batchId: string; courseId: string; noTrainer: number; noRoom: number; offTrainer: number; offRoom: number; first: string | null }
type Cls = { session_date: string; room_id: string | null; trainer_id: string | null; status?: string };
type Out = { byBatch: Record<string, BatchProblem>; byCourse: Record<string, number>; batches: number };

let cache: Out = { byBatch: {}, byCourse: {}, batches: 0 };
const listeners = new Set<(o: Out) => void>();
let running: Promise<void> | null = null;

async function refresh() {
  if (running) return running;
  running = (async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
    const { data } = await supabase.from("intake_batches").select("id, course_id").is("archived_at", null).or(`end_date.is.null,end_date.gte.${today}`);
    const batches = (data ?? []) as { id: string; course_id: string }[];
    const courses = [...new Set(batches.map((b) => b.course_id))];
    const [trainers, roomRows] = await Promise.all([
      Promise.all(courses.map(async (c) => {
        const { data: r } = await supabase.rpc("course_trainers_list", { p_course: c });
        const list = ((r as { trainers?: { staffId: string; status: string; staffStatus: string | null }[] } | null)?.trainers ?? []);
        return [c, new Set(list.filter((t) => t.status === "confirmed" && (!t.staffStatus || t.staffStatus === "active")).map((t) => t.staffId))] as const;
      })),
      courses.length ? supabase.from("course_default_rooms").select("course_id, room_id").in("course_id", courses).then((r) => (r.data ?? []) as { course_id: string; room_id: string }[]) : Promise.resolve([]),
    ]);
    const roomIds = [...new Set(roomRows.map((r) => r.room_id))];
    const { data: act } = roomIds.length ? await supabase.from("classrooms").select("id, is_active").in("id", roomIds) : { data: [] };
    const activeRoom = new Set(((act ?? []) as { id: string; is_active: boolean }[]).filter((r) => r.is_active).map((r) => r.id));
    const tOf = new Map(trainers), rOf = new Map<string, Set<string>>();
    for (const r of roomRows) if (activeRoom.has(r.room_id)) { if (!rOf.has(r.course_id)) rOf.set(r.course_id, new Set()); rOf.get(r.course_id)!.add(r.room_id); }
    const found = await Promise.all(batches.map(async (b) => {
      const { data: r, error } = await supabase.rpc("batch_resources_classes", { p_batch: b.id });
      if (error) return null;
      const okT = tOf.get(b.course_id), okR = rOf.get(b.course_id);
      // rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): busy means busy, nothing is shared or tentative; display only, no configurable value.
      const cls = ((r as { classes?: Cls[] } | null)?.classes ?? []).filter((c) => c.session_date >= today && c.status !== "cancelled");
      const p = { noTrainer: 0, noRoom: 0, offTrainer: 0, offRoom: 0 }; let first: string | null = null;
      for (const c of cls) {
        const bad = [!c.trainer_id, !!c.trainer_id && !!okT && !okT.has(c.trainer_id), !c.room_id, !!c.room_id && !!okR && !okR.has(c.room_id)];
        if (bad[0]) p.noTrainer++; if (bad[1]) p.offTrainer++; if (bad[2]) p.noRoom++; if (bad[3]) p.offRoom++;
        if (bad.some(Boolean) && (!first || c.session_date < first)) first = c.session_date;
      }
      return first ? { batchId: b.id, courseId: b.course_id, ...p, first } : null;
    }));
    const out: Out = { byBatch: {}, byCourse: {}, batches: 0 };
    for (const p of found) if (p) { out.byBatch[p.batchId] = p; out.byCourse[p.courseId] = (out.byCourse[p.courseId] ?? 0) + 1; out.batches++; }
    cache = out;
    listeners.forEach((f) => f(out));
  })().finally(() => { running = null; });
  return running;
}

/** live: read again whenever data changes (Cohorts page); otherwise every 2 minutes (the menu). */
export function useBatchProblems(enabled: boolean, live = true): Out {
  const version = useDataVersion();
  const [out, setOut] = useState<Out>(cache);
  useEffect(() => { listeners.add(setOut); return () => { listeners.delete(setOut); }; }, []);
  useEffect(() => { if (enabled && live) void refresh(); }, [enabled, live, version]);
  useEffect(() => {
    if (!enabled || live) return;
    void refresh();
    const t = window.setInterval(() => void refresh(), 120000);
    return () => window.clearInterval(t);
  }, [enabled, live]);
  return out;
}

/** "5 classes: trainer not on the course · 2 without a room" */
export const problemText = (p: BatchProblem) => {
  const n = (k: number, what: string) => (k ? `${k} class${k === 1 ? "" : "es"} ${what}` : "");
  return [n(p.noTrainer, "without a trainer"), n(p.offTrainer, "with a trainer not on the course"), n(p.noRoom, "without a room"), n(p.offRoom, "with a room not on the course")].filter(Boolean).join(" · ");
};
