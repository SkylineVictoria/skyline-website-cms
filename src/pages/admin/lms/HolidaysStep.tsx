// HOLIDAYS-STEP (owner, 2026-12-08: "Create screen for inserting holidays in master calendar after inserting weekly hours, make sure it's
// clean not clutter"): the course setup step after the weekly timetables. One list of the days with no classes (term breaks and holidays
// of this course, and those of every course), "Add a holiday" (name, first and last day; saved for this course only) and Remove for this
// course's own. Public holidays (Staff › Public holidays) close every course and are only summed up here. Rows go to academic_breaks,
// the same table as the Holidays page; the calendars are rebuilt around them when the step is finished.
// rule-policy: technical holidays-step 2026-12-08 owner (HOLIDAYS-STEP): term breaks of the course; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { listHolidays } from "@/lib/hrmsApi";

export interface HolidayRow { id: string; label: string; startDate: string; endDate: string; courseId: string | null }
const empty = { label: "", startDate: "", endDate: "" };
const inputCls = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const days = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000) + 1;
const later = (iso: string, years: number) => `${Number(iso.slice(0, 4)) + years}${iso.slice(4)}`;

export default function HolidaysStep({ courseId, courseCode, from, onChanged }: {
  courseId: string; courseCode: string; from: string; onChanged: (rows: HolidayRow[]) => void;
}) {
  const [rows, setRows] = useState<HolidayRow[] | null>(null);
  const [publicDays, setPublicDays] = useState<{ date: string; name: string }[]>([]);
  const [showPublic, setShowPublic] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void supabase.from("academic_breaks").select("id,label,start_date,end_date,course_id").or(`course_id.is.null,course_id.eq.${courseId}`).order("start_date")
      .then(({ data, error: e }) => {
        if (!live) return;
        if (e) { setError(e.message); setRows([]); return; }
        setRows(((data ?? []) as { id: string; label: string; start_date: string; end_date: string; course_id: string | null }[])
          .map((x) => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date, courseId: x.course_id })));
      });
    if (from) void listHolidays(from, later(from, 2)).then((l) => { if (live) setPublicDays(l.filter((h) => h.status === "confirmed" && !h.isOptional).map((h) => ({ date: h.date, name: h.name })).sort((a, b) => a.date.localeCompare(b.date))); }).catch(() => undefined);
    return () => { live = false; };
  }, [courseId, from]);

  // Only the breaks that still matter (ending on or after the calendars' start).
  const shown = useMemo(() => (rows ?? []).filter((r) => !from || r.endDate >= from), [rows, from]);
  const problem = !draft.label.trim() ? "Enter a name." : !draft.startDate || !draft.endDate ? "Pick the first and last day."
    : draft.endDate < draft.startDate ? "The last day must be on or after the first day."
    : (rows ?? []).filter((b) => b.startDate <= draft.endDate && draft.startDate <= b.endDate).map((b) => `These days overlap "${b.label}".`)[0] ?? "";
  const update = (next: HolidayRow[]) => { setRows(next); onChanged(next); };

  const add = async () => {
    if (busy || problem) return;
    setBusy(true); setError("");
    const { data, error: e } = await supabase.from("academic_breaks")
      .insert({ label: draft.label.trim(), start_date: draft.startDate, end_date: draft.endDate, course_id: courseId }).select("id").single();
    setBusy(false);
    if (e) { setError(e.message); return; }
    update([...(rows ?? []), { id: (data as { id: string }).id, label: draft.label.trim(), startDate: draft.startDate, endDate: draft.endDate, courseId }]
      .sort((a, b) => a.startDate.localeCompare(b.startDate)));
    setDraft(empty); setAdding(false);
  };
  const remove = async (row: HolidayRow) => {
    if (busy || !window.confirm(`Remove "${row.label}" (${shortDate(row.startDate)} to ${shortDate(row.endDate)})? Classes will run on those days.`)) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.from("academic_breaks").delete().eq("id", row.id);
    setBusy(false);
    if (e) { setError(e.message); return; }
    update((rows ?? []).filter((r) => r.id !== row.id));
  };

  return <div className="space-y-4" data-testid="holidays-step">
    <p className="text-sm text-foreground-600">No classes run on these days. The master calendars move every unit around them when you finish.</p>

    <section className="rounded-xl border border-background-200 bg-white">
      <header className="flex items-center justify-between gap-2 border-b border-background-200 px-4 py-3">
        <h3 className="font-semibold text-foreground-950">Holidays and term breaks</h3>
        {!adding ? <button type="button" onClick={() => { setAdding(true); setError(""); }} disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="holiday-add-open">
          <i className="ri-add-line" aria-hidden="true" />Add a holiday</button> : null}
      </header>

      {adding ? <div className="grid gap-3 border-b border-background-200 bg-primary-50/40 px-4 py-3 sm:grid-cols-[1fr_10rem_10rem]" data-testid="holiday-form">
        <label className="text-xs font-semibold text-foreground-700">Name
          <input className={inputCls + " mt-1"} value={draft.label} maxLength={80} placeholder="e.g. Christmas break" onChange={(e) => setDraft({ ...draft, label: e.target.value })} autoFocus /></label>
        <label className="text-xs font-semibold text-foreground-700">First day
          <input type="date" className={inputCls + " mt-1"} value={draft.startDate} min={from || undefined} onChange={(e) => setDraft({ ...draft, startDate: e.target.value, endDate: draft.endDate || e.target.value })} /></label>
        <label className="text-xs font-semibold text-foreground-700">Last day
          <input type="date" className={inputCls + " mt-1"} value={draft.endDate} min={draft.startDate || from || undefined} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></label>
        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
          <span className="text-xs text-foreground-600">{draft.label || draft.startDate ? problem || `For ${courseCode} only · ${days(draft.startDate, draft.endDate)} day${days(draft.startDate, draft.endDate) === 1 ? "" : "s"}` : `Saved for ${courseCode} only.`}</span>
          <span className="flex gap-2">
            <button type="button" onClick={() => { setAdding(false); setDraft(empty); }} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
            <button type="button" onClick={() => void add()} disabled={busy || !!problem} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="holiday-add">{busy ? "Saving…" : "Add"}</button>
          </span>
        </div>
      </div> : null}

      {rows === null ? <p className="px-4 py-6 text-sm text-foreground-500">Reading the holidays…</p>
        : !shown.length ? <p className="px-4 py-6 text-center text-sm text-foreground-500">No holidays yet. Classes run every week of the year.</p>
        : <ul className="divide-y divide-background-100">
          {shown.map((r) => <li key={r.id} className="flex items-center gap-3 px-4 py-2.5" data-testid="holiday-row">
            <i className="ri-calendar-close-line text-lg text-foreground-400" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-foreground-900">{r.label}</span>
              <span className="block text-xs text-foreground-500">{r.startDate === r.endDate ? shortDate(r.startDate) : `${shortDate(r.startDate)} – ${shortDate(r.endDate)}`} · {days(r.startDate, r.endDate)} day{days(r.startDate, r.endDate) === 1 ? "" : "s"}</span>
            </span>
            <span className={"shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold " + (r.courseId ? "bg-primary-50 text-primary-800" : "bg-background-100 text-foreground-600")}>{r.courseId ? "This course" : "All courses"}</span>
            {r.courseId ? <button type="button" onClick={() => void remove(r)} disabled={busy} aria-label={`Remove ${r.label}`}
              className="shrink-0 rounded-md p-1.5 text-foreground-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
              : <span className="w-8 shrink-0" aria-hidden="true" />}
          </li>)}
        </ul>}
    </section>

    {publicDays.length ? <div className="rounded-xl border border-background-200 bg-background-50 px-4 py-3 text-sm text-foreground-700">
      <button type="button" className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setShowPublic((v) => !v)} aria-expanded={showPublic}>
        <span><b>{publicDays.length} public holidays</b> in the next two years are closed for every course too.</span>
        <i className={(showPublic ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line") + " text-lg"} aria-hidden="true" /></button>
      {showPublic ? <ul className="mt-2 grid gap-x-4 gap-y-0.5 text-xs text-foreground-600 sm:grid-cols-2">{publicDays.map((h) => <li key={h.date + h.name}>{shortDate(h.date)} · {h.name}</li>)}</ul> : null}
    </div> : null}

    {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
  </div>;
}
