// ASSIGN-BATCH (owner 2026-12-11): the Import centre's Batches step lists every batch of the imported courses with Assign batch (the same
// drawer as every batch list: the week's boxes, trainer and room; changed only while no student is in the batch).
// rule-policy: technical assign-batch 2026-12-11 owner (ASSIGN-BATCH): every batch list opens the Assign batch drawer; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";

type Row = { id: string; name: string; course_id: string; calendar: string | null; cohort_type: string; waiting_students: boolean; is_active: boolean };
const KIND: Record<string, string> = { regular: "Regular", prerequisite: "PreReq", catch_up: "Catch-up" };

export default function AxcelerateBatchAssign({ courses, onAssign }: { courses: { id: string; code: string }[]; onAssign: (batchId: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const ids = courses.map((c) => c.id).join(",");
  const load = useCallback(async () => {
    if (!ids) { setRows([]); return; }
    const { data } = await supabase.from("intake_batches").select("id, name, course_id, calendar, cohort_type, waiting_students, is_active")
      .in("course_id", ids.split(",")).is("archived_at", null).order("name");
    setRows((data ?? []) as Row[]);
  }, [ids]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!rows?.length) return null;
  const code = new Map(courses.map((c) => [c.id, c.code]));
  return <div className="rounded-2xl bg-white p-4 ring-1 ring-background-200" data-testid="axcelerate-batch-assign">
    <p className="text-sm font-semibold text-foreground-900">Assign batches</p>
    <p className="text-xs text-foreground-600">Pick each batch&rsquo;s days, times, trainer and room. A batch books nothing until its first student joins; one with students is locked.</p>
    <ul className="mt-2 divide-y divide-background-200">
      {rows.map((b) => <li key={b.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <span className="font-medium">{code.get(b.course_id) ?? ""}</span><span className="text-foreground-700">{b.name}</span>
        <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-700">{(b.calendar ?? "").toUpperCase()} {KIND[b.cohort_type] ?? b.cohort_type}</span>
        {b.waiting_students ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">Not active · waits for its first student</span>
          : !b.is_active ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Deactivated</span>
          : <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">Active</span>}
        <button type="button" onClick={() => onAssign(b.id)} data-testid="axcelerate-batch-assign-open"
          className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-primary-700 ring-1 ring-primary-200 hover:bg-primary-50">
          <i className="ri-calendar-schedule-line" aria-hidden="true" />Assign batch</button>
      </li>)}
    </ul>
  </div>;
}
