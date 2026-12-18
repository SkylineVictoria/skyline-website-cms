// Review the Victorian school holidays before they become term breaks (owner, 2026-11-30: "import from Victoria, allow to change and
// apply"). The school holidays between the Victorian school terms (data.vic.gov.au) are listed for the dates chosen; each row can be
// left out or have its name and dates changed; Apply saves the ticked rows as term breaks (academic_breaks, the Holidays page's table)
// of the course or courses given. A row that overlaps a break the course already has is not added again.
import { vicFetch } from "@/pages/admin/lib/vicTermsFetch";
import { useCallback, useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { VIC_DATES_SOURCE, fetchVicTerms, newBreaks, schoolBreaks, type SchoolBreak } from "@/pages/admin/lib/schoolTerms";
import DatePicker from "@/components/ui/DatePicker";

type Row = SchoolBreak & { key: string; include: boolean; already: boolean };
const fmt = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function VicBreaksReview({ courseIds, from: initialFrom, to: initialTo, onApplied, onClose }: {
  /** The course(s) the breaks are for (breaks are per course). */
  courseIds: string[];
  from: string; to: string;
  onApplied: (added: number) => Promise<void> | void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [existing, setExisting] = useState<Map<string, { startDate: string; endDate: string }[]>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const read = useCallback(async () => {
    if (!from || !to || to < from) return;
    setRows(null); setError("");
    try {
      const [terms, current] = await Promise.all([
        fetchVicTerms(vicFetch),
        supabase.from("academic_breaks").select("course_id,start_date,end_date").or(`course_id.is.null,course_id.in.(${courseIds.join(",")})`).lte("start_date", to).gte("end_date", from),
      ]);
      if (current.error) throw new Error(current.error.message);
      const byCourse = new Map<string, { startDate: string; endDate: string }[]>(courseIds.map(id => [id, []]));
      for (const b of (current.data ?? []) as { course_id: string | null; start_date: string; end_date: string }[]) {
        for (const id of b.course_id ? [b.course_id] : courseIds) byCourse.get(id)?.push({ startDate: b.start_date, endDate: b.end_date });
      }
      setExisting(byCourse);
      const wanted = schoolBreaks(terms, from, to);
      // "Already there": every course already has a break over those days.
      setRows(wanted.map((b, i) => {
        const already = courseIds.length > 0 && courseIds.every(id => newBreaks([b], byCourse.get(id) ?? []).length === 0);
        return { ...b, key: `${b.startDate}:${i}`, include: !already, already };
      }));
    } catch (e) { setError(e instanceof Error ? e.message : "The Victorian school calendar could not be read."); setRows([]); }
  }, [courseIds, from, to]);
  useEffect(() => { void read(); }, [read]);

  const set = (key: string, patch: Partial<Row>) => setRows(list => list?.map(r => (r.key === key ? { ...r, ...patch } : r)) ?? list);
  const chosen = (rows ?? []).filter(r => r.include);
  const bad = chosen.find(r => !r.label.trim() || !r.startDate || !r.endDate || r.endDate < r.startDate);

  const apply = async () => {
    if (busy || !chosen.length || bad) return;
    setBusy(true); setError("");
    try {
      let added = 0;
      for (const id of courseIds) {
        const adding = newBreaks(chosen.map(r => ({ label: r.label.trim(), startDate: r.startDate, endDate: r.endDate, predicted: r.predicted })), existing.get(id) ?? []);
        if (!adding.length) continue;
        const values = adding.map(b => ({ label: b.label.slice(0, 80), start_date: b.startDate, end_date: b.endDate, course_id: id, source: b.predicted ? "predicted" : "vic_school" }));
        let { error: e } = await supabase.from("academic_breaks").insert(values);
        // Before migration 20261121020000 there is no source column.
        if (e?.code === "PGRST204") ({ error: e } = await supabase.from("academic_breaks").insert(values.map(({ source: _source, ...v }) => v)));
        if (e) throw new Error(e.message);
        added += adding.length;
      }
      await onApplied(added);
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "The term breaks were not saved."); }
    finally { setBusy(false); }
  };

  const input = "rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm";
  return <Modal open closable={!busy} keepOpen width="max-w-3xl" title="Victorian school holidays" onClose={() => { if (!busy) onClose(); }}
    footer={<div className="flex w-full flex-wrap items-center justify-between gap-3">
      <span className="text-sm text-foreground-600">{rows ? `${chosen.length} of ${rows.length} to add` : ""}{courseIds.length > 1 ? ` · to ${courseIds.length} courses` : ""}</span>
      <span className="flex gap-2">
        <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !rows || !chosen.length || !!bad} onClick={() => void apply()}>{busy ? "Saving…" : `Apply ${chosen.length || ""} break${chosen.length === 1 ? "" : "s"}`.replace("  ", " ")}</Button>
      </span>
    </div>}>
    <p className="text-sm text-foreground-600">The school holidays between the Victorian school terms. Untick a row to leave it out, or change its name and dates; Apply saves the ticked rows as term breaks (they also show on Holidays).</p>
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <label className="text-xs font-medium text-foreground-700">From<DatePicker type="date" className={input + " mt-1 block"} value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label className="text-xs font-medium text-foreground-700">To<DatePicker type="date" className={input + " mt-1 block"} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label>
    </div>
    {error ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {!rows ? <div role="status" className="flex flex-col items-center gap-3 py-10 text-center">
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" aria-hidden="true" />
      <span className="text-sm text-foreground-600">Reading the Victorian school calendar…</span></div>
      : !rows.length && !error ? <p className="py-8 text-center text-sm text-foreground-500">No school holidays between these dates.</p>
      : rows.length ? <div className="mt-3 overflow-x-auto rounded-lg border border-background-200">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="bg-background-100"><tr className="text-xs font-semibold uppercase tracking-wide text-foreground-500">
            <th className="w-10 px-3 py-2"><span className="sr-only">Add</span></th><th className="px-3 py-2">Name</th><th className="px-3 py-2">First day</th><th className="px-3 py-2">Last day</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>{rows.map(r => <tr key={r.key} className={"border-t border-background-100 " + (r.include ? "" : "text-foreground-400")}>
            <td className="px-3 py-2"><input type="checkbox" aria-label={`Add ${r.label}`} checked={r.include} disabled={busy} onChange={e => set(r.key, { include: e.target.checked })} /></td>
            <td className="px-3 py-2"><input className={input + " w-full min-w-[180px]"} value={r.label} maxLength={80} disabled={busy || !r.include} onChange={e => set(r.key, { label: e.target.value })} /></td>
            <td className="px-3 py-2"><DatePicker type="date" className={input} value={r.startDate} disabled={busy || !r.include} onChange={e => set(r.key, { startDate: e.target.value })} /></td>
            <td className="px-3 py-2"><DatePicker type="date" className={input} value={r.endDate} min={r.startDate || undefined} disabled={busy || !r.include} onChange={e => set(r.key, { endDate: e.target.value })} /></td>
            <td className="whitespace-nowrap px-3 py-2 text-xs">{r.already ? <span className="text-foreground-500">Already a break</span>
              : r.predicted ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900" title="Not published yet: worked out from earlier years">Forecast</span>
              : <span className="text-foreground-500">{fmt(r.startDate)} – {fmt(r.endDate)}</span>}</td>
          </tr>)}</tbody>
        </table>
      </div> : null}
    {bad ? <p className="mt-2 text-sm text-red-700">{bad.label.trim() ? `${bad.label}: the last day must be on or after the first day.` : "Every ticked row needs a name."}</p> : null}
    <p className="mt-3 text-xs text-foreground-500">Source: {VIC_DATES_SOURCE}.</p>
  </Modal>;
}
