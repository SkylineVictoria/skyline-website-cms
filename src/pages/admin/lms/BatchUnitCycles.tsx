// BATCH-UNIT-CYCLES (owner, 2026-12-06: "insert a calendar icon on each batch; clicking it shows the unit-wise view we have in the student,
// the 1st cycle date in a column, then the 2nd cycle, the 3rd cycle and all"): one row per unit, one column per cycle of the batch's own
// calendar (intake_batch_units.cycle; no cycle = the 1st), each cell the unit's start – end in that cycle. Read only (batch_calendar_get).
// rule-policy: technical batch-unit-cycles 2026-12-06 owner (BATCH-UNIT-CYCLES): read-only unit-by-cycle view of a batch; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { InheritSign } from "@/components/ui/InheritSign";
import { useInheritSigns } from "@/components/ui/inheritSigns";

interface Row { unitBatchId: string; unitId: string; code: string; name: string; cycle: number | null; start: string; end: string; students: number; sessions: number; finished: boolean; started: boolean }

const day = (s: string) => new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

export default function BatchUnitCycles({ batchId }: { batchId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const signs = useInheritSigns({ batch: batchId }); // INHERIT-SIGNS
  useEffect(() => {
    let live = true;
    setRows(null); setError("");
    void supabase.rpc("batch_calendar_get", { p_batch: batchId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setRows([]); return; }
      setRows(((data as { rows?: Row[] } | null)?.rows ?? []) as Row[]);
    });
    return () => { live = false; };
  }, [batchId]);

  const { cycles, units } = useMemo(() => {
    const list = rows ?? [];
    const cyc = [...new Set(list.map((r) => r.cycle ?? 1))].sort((a, b) => a - b);
    const byUnit = new Map<string, { code: string; name: string; first: string; cells: Record<number, Row> }>();
    for (const r of list) {
      const u = byUnit.get(r.unitId) ?? { code: r.code, name: r.name, first: r.start, cells: {} };
      const c = r.cycle ?? 1;
      if (!u.cells[c] || r.start < u.cells[c].start) u.cells[c] = r;
      if (c === cyc[0] && r.start < u.first) u.first = r.start;
      byUnit.set(r.unitId, u);
    }
    // Units in the order of their first cycle's dates (as on the student's units).
    const firstOf = (u: { cells: Record<number, Row>; first: string }) => u.cells[cyc[0]]?.start ?? u.first;
    return { cycles: cyc, units: [...byUnit.values()].sort((a, b) => firstOf(a).localeCompare(firstOf(b)) || a.code.localeCompare(b.code)) };
  }, [rows]);

  if (rows === null) return <p className="text-sm text-foreground-600" role="status">Reading the batch's units…</p>;
  if (error) return <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p>;
  if (!units.length) return <p className="text-sm text-foreground-600">This batch has no units on its calendar yet.</p>;

  return <div className="space-y-2" data-testid="batch-unit-cycles">
    <p className="text-sm text-foreground-600">{units.length} units · {cycles.length} cycle{cycles.length === 1 ? "" : "s"}. Grey = finished, bold = running now.</p>
    <div className="overflow-x-auto rounded border border-background-200">
      <table className="w-full text-left text-sm">
        <thead className="bg-background-50 text-foreground-700">
          <tr>
            <th className="w-8 p-2">#</th>
            <th className="p-2">Unit</th>
            {cycles.map((c) => <th key={c} className="whitespace-nowrap p-2">{ordinal(c)} cycle</th>)}
          </tr>
        </thead>
        <tbody>
          {units.map((u, i) => <tr key={u.code} className="border-t border-background-200 align-top">
            <td className="p-2 text-foreground-500">{i + 1}</td>
            <td className="p-2"><b>{u.code}</b><span className="block text-xs text-foreground-600">{u.name}</span></td>
            {cycles.map((c) => {
              const r = u.cells[c];
              if (!r) return <td key={c} className="p-2 text-foreground-400">—</td>;
              const now = r.started && !r.finished;
              return <td key={c} className={`whitespace-nowrap p-2 ${r.finished ? "text-foreground-400" : now ? "font-semibold text-foreground-950" : "text-foreground-800"}`}>
                {day(r.start)} – {day(r.end)}<InheritSign sign={signs[r.unitBatchId]} />
                {r.students ? <span className="block text-xs font-normal text-foreground-600">{r.students} student{r.students === 1 ? "" : "s"}</span> : null}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}
