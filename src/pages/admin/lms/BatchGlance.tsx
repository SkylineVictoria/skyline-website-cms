// BATCH-GLANCE (owner, 2026-12-06: "I like the Enrol in batch view; show that detail on the batch in Cohorts too"): a Regular / PreReq
// batch's next 3 units and weekly schedule, as Enrol in batch shows them (intake_enrol_batches, one read per intake side, shared by its rows).
// rule-policy: technical batch-glance 2026-12-06 owner (BATCH-GLANCE): read-only next units and weekly times of a batch; layout only, no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

interface GlanceUnit { code: string | null; name: string | null; start: string; end: string }
interface GlanceSession { weekday: number; startTime: string; endTime: string }
interface GlanceBatch { id: string; upcoming: GlanceUnit[]; week: GlanceSession[] }

const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const weekText = (w: GlanceSession[]) => [...new Set(w.map((x) => x.weekday))].sort((a, b) => a - b)
  .map((d) => `${WD[d] ?? d} ${[...new Set(w.filter((x) => x.weekday === d).map((x) => `${x.startTime}–${x.endTime}`))].join(", ")}`);

const cache = new Map<string, Promise<Record<string, GlanceBatch>>>();
const readSide = (groupId: string, version: number) => {
  const key = `${groupId}:${version}`;
  let p = cache.get(key);
  if (!p) {
    p = Promise.resolve(supabase.rpc("intake_enrol_batches", { p_group: groupId })).then(({ data, error }) => {
      if (error) { cache.delete(key); throw error; }
      const d = (data ?? {}) as { regular?: GlanceBatch[]; prerequisite?: GlanceBatch[] };
      return Object.fromEntries([...(d.regular ?? []), ...(d.prerequisite ?? [])].map((b) => [b.id, b]));
    });
    cache.set(key, p);
  }
  return p;
};

export default function BatchGlance({ groupId, batchId, version = 0 }: { groupId: string; batchId: string; version?: number }) {
  const [b, setB] = useState<GlanceBatch | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    readSide(groupId, version).then((m) => { if (live) setB(m[batchId] ?? null); }).catch(() => { if (live) setB(null); });
    return () => { live = false; };
  }, [groupId, batchId, version]);
  if (b === undefined) return <p className="mt-1 text-[11px] text-foreground-400">Reading its units…</p>;
  if (!b) return null;
  return <div className="mt-1.5 space-y-1.5" data-testid="batch-glance">
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Next 3 units</p>
      {b.upcoming.length ? <ul className="space-y-0.5 text-[11px] text-foreground-800">{b.upcoming.slice(0, 3).map((u, i) => <li key={i}>
        <b>{u.code ?? "Unit"}</b> <span className="text-foreground-600">{short(u.start)} – {short(u.end)}</span>
        {u.name ? <span className="block truncate text-foreground-500" title={u.name}>{u.name}</span> : null}</li>)}</ul>
        : <p className="text-[11px] text-foreground-500">No unit ahead.</p>}
    </div>
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Weekly schedule</p>
      {b.week.length ? <ul className="space-y-0.5 text-[11px] text-foreground-800">{weekText(b.week).map((l) => <li key={l}>{l}</li>)}</ul>
        : <p className="text-[11px] text-foreground-500">No weekly times set.</p>}
    </div>
  </div>;
}
