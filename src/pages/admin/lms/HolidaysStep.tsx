// HOLIDAYS-STEP (owner, 2026-12-08: "Create screen for inserting holidays in master calendar after inserting weekly hours, make sure it's
// clean not clutter"): the course setup step after the weekly timetables. One list of the days with no classes (term breaks and holidays
// of this course, and those of every course), "Add a holiday" (name, first and last day; saved for this course only) and Remove for this
// course's own. Public holidays (Staff › Public holidays) close every course and are only summed up here. Rows go to academic_breaks,
// the same table as the Holidays page; the calendars are rebuilt around them when the step is finished.
// rule-policy: technical holidays-step 2026-12-08 owner (HOLIDAYS-STEP): term breaks of the course; no configurable value.
import { useEffect, useMemo, useRef, useState } from "react";
import { inVictoria } from "@/lib/rto";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { listHolidays, saveHoliday, deleteHoliday } from "@/lib/hrmsApi";
import { fetchVicTerms, newBreaks, schoolBreaks } from "@/pages/admin/lib/schoolTerms";
import { vicFetch } from "@/pages/admin/lib/vicTermsFetch";
import DatePicker from "@/components/ui/DatePicker";
import { institutionToday } from "@/lib/timeZone";

export interface HolidayRow { id: string; label: string; startDate: string; endDate: string; courseId: string | null }
const empty = { label: "", startDate: "", endDate: "" };
const inputCls = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const days = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000) + 1;
const later = (iso: string, years: number) => `${Number(iso.slice(0, 4)) + years}${iso.slice(4)}`;

export default function HolidaysStep({ courseId, courseCode, from, to: planEnd, onChanged, onBusy }: {
  courseId: string; courseCode: string; from: string;
  /** HOLIDAYS-WHOLE-PLAN: the last day of the course's calendars (every cycle); the Victorian school holidays are filled up to it. */ to?: string;
  onChanged: (rows: HolidayRow[]) => void;
  /** BUSY-COVER: what this pane is doing ("" when idle), so the step's drawer covers its content and buttons meanwhile. */
  onBusy?: (label: string) => void;
}) {
  const [rows, setRows] = useState<HolidayRow[] | null>(null);
  const [publicDays, setPublicDays] = useState<{ id: string; date: string; name: string }[]>([]);
  // HOLIDAYS-EDIT (owner 2026-12-09: "allow to edit term break and holidays and allow delete also"): every term break (this course's and
  // the all-course ones) and every public holiday can be changed or removed here; the public ones through the Staff › Public holidays RPCs.
  const [editing, setEditing] = useState<{ id: string; label: string; startDate: string; endDate: string; courseId: string | null } | null>(null);
  const [pubEdit, setPubEdit] = useState<{ id: string; name: string; date: string } | null>(null);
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
    if (from) void listHolidays(from, later(from, 2)).then((l) => { if (live) setPublicDays(l.filter((h) => h.status === "confirmed" && !h.isOptional).map((h) => ({ id: h.id, date: h.date, name: h.name })).sort((a, b) => a.date.localeCompare(b.date))); }).catch(() => undefined);
    return () => { live = false; };
  }, [courseId, from]);

  // HOLIDAYS-FROM-VICTORIA (owner 2026-12-09: "grab from Victoria, map with the course and save in the db for next time"): a course with no
  // holidays of its own gets the Victorian school holidays (data.vic.gov.au, between the school terms) for two years from the start date,
  // saved for this course (academic_breaks, source vic_school), so the next visit reads them from the database. "Get Victorian school
  // holidays" adds the ones still missing; a break already covering those days is not added again.
  // rule-policy: technical holidays-from-victoria 2026-12-09 owner (HOLIDAYS-FROM-VICTORIA): the Victorian school holidays saved per course; no configurable value.
  const [vicBusy, setVicBusy] = useState(false);
  useEffect(() => { onBusy?.(vicBusy ? "Reading the Victorian school holidays…" : busy ? "Saving the holidays…" : ""); }, [vicBusy, busy, onBusy]);
  useEffect(() => () => onBusy?.(""), [onBusy]);
  const [vicNote, setVicNote] = useState("");
  const autoTried = useRef("");
  // HOLIDAYS-WHOLE-PLAN (owner 2026-12-09: "it can't stop at 28, it needs to fill the whole cycles"): up to a year past the calendars' end
  // (the breaks push the units later), else ten years; years Victoria has not published yet are predicted from the latest full year.
  // rule-policy: technical holidays-from-victoria 2026-12-09 owner (HOLIDAYS-WHOLE-PLAN): the school holidays cover every cycle of the plan; no configurable value.
  const fillTo = planEnd && planEnd > from ? later(planEnd, 1) : later(from || institutionToday(), 10);
  const fetchVic = async (current: HolidayRow[]) => {
    if (!from || vicBusy) return;
    setVicBusy(true); setError(""); setVicNote("");
    try {
      const wanted = schoolBreaks(await fetchVicTerms(vicFetch), from, fillTo);
      const adding = newBreaks(wanted, current.filter((r) => !r.courseId || r.courseId === courseId));
      if (!adding.length) { setVicNote(wanted.length ? "The Victorian school holidays are already in the list." : "The Victorian school calendar has no holidays for these dates."); return; }
      const values = adding.map((b) => ({ label: b.label.slice(0, 80), start_date: b.startDate, end_date: b.endDate, course_id: courseId, source: b.predicted ? "predicted" : "vic_school" }));
      let res = await supabase.from("academic_breaks").insert(values).select("id,label,start_date,end_date,course_id");
      if (res.error?.code === "PGRST204") res = await supabase.from("academic_breaks").insert(values.map(({ source: _source, ...v }) => v)).select("id,label,start_date,end_date,course_id");
      if (res.error) throw new Error(res.error.message);
      const added = ((res.data ?? []) as { id: string; label: string; start_date: string; end_date: string; course_id: string | null }[])
        .map((x) => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date, courseId: x.course_id }));
      update([...current, ...added].sort((a, b) => a.startDate.localeCompare(b.startDate)));
      setVicNote(`${added.length} Victorian school holiday${added.length === 1 ? "" : "s"} saved for ${courseCode}.`);
    } catch (e) { setError(e instanceof Error ? e.message : "The Victorian school calendar could not be read. Add the holidays by hand."); }
    finally { setVicBusy(false); }
  };
  useEffect(() => {
    // rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): the Victorian school calendar is offered only to an organisation in Victoria.
    if (!inVictoria() || rows === null || !from || autoTried.current === `${courseId}:${from}:${fillTo}`) return;
    autoTried.current = `${courseId}:${from}:${fillTo}`;
    // None of its own yet, or its own stop more than six months before the plan does: fill the rest (a break already there is kept).
    const own = rows.filter((r) => r.courseId === courseId).map((r) => r.endDate).sort();
    const lastOwn = own[own.length - 1] ?? "";
    const sixMonthsBefore = new Date(Date.parse(fillTo + "T00:00:00Z") - 548 * 86400000).toISOString().slice(0, 10);
    if (!lastOwn || lastOwn < sixMonthsBefore) void fetchVic(rows);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, from, courseId, fillTo]);

  // Only the breaks that still matter (ending on or after the calendars' start).
  const shown = useMemo(() => (rows ?? []).filter((r) => !from || r.endDate >= from), [rows, from]);
  const problem = !draft.label.trim() ? "Enter a name." : !draft.startDate || !draft.endDate ? "Pick the first and last day."
    : draft.endDate < draft.startDate ? "The last day must be on or after the first day."
    : (rows ?? []).filter((b) => b.startDate <= draft.endDate && draft.startDate <= b.endDate).map((b) => `These days overlap "${b.label}".`)[0] ?? "";
  const update = (next: HolidayRow[]) => { setRows(next); onChanged(next); };
  const editProblem = !editing ? "" : !editing.label.trim() ? "Enter a name." : !editing.startDate || !editing.endDate ? "Pick the first and last day."
    : editing.endDate < editing.startDate ? "The last day must be on or after the first day."
    : (rows ?? []).filter((b) => b.id !== editing.id && b.startDate <= editing.endDate && editing.startDate <= b.endDate).map((b) => `These days overlap "${b.label}".`)[0] ?? "";
  const saveEdit = async () => {
    if (!editing || busy || editProblem) return;
    if (!editing.courseId && !window.confirm(`"${editing.label}" is for every course. Change it for all of them?`)) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.from("academic_breaks").update({ label: editing.label.trim(), start_date: editing.startDate, end_date: editing.endDate }).eq("id", editing.id);
    setBusy(false);
    if (e) { setError(e.message); return; }
    update((rows ?? []).map((r) => (r.id === editing.id ? { ...r, label: editing.label.trim(), startDate: editing.startDate, endDate: editing.endDate } : r)).sort((a, b) => a.startDate.localeCompare(b.startDate)));
    setEditing(null);
  };
  const savePublic = async () => {
    if (!pubEdit || busy || !pubEdit.name.trim() || !pubEdit.date) return;
    setBusy(true); setError("");
    try {
      await saveHoliday(pubEdit.id, { name: pubEdit.name.trim(), date: pubEdit.date });
      setPublicDays((l) => l.map((h) => (h.id === pubEdit.id ? { ...h, name: pubEdit.name.trim(), date: pubEdit.date } : h)).sort((a, b) => a.date.localeCompare(b.date)));
      setPubEdit(null); onChanged(rows ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "The holiday could not be saved."); } finally { setBusy(false); }
  };
  const removePublic = async (h: { id: string; date: string; name: string }) => {
    if (busy || !window.confirm(`Remove the public holiday "${h.name}" (${shortDate(h.date)})? It is removed for every course and for staff too; classes will run that day.`)) return;
    setBusy(true); setError("");
    try { await deleteHoliday(h.id); setPublicDays((l) => l.filter((x) => x.id !== h.id)); onChanged(rows ?? []); }
    catch (e) { setError(e instanceof Error ? e.message : "The holiday could not be deleted."); } finally { setBusy(false); }
  };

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
    if (busy || !window.confirm(`Remove "${row.label}" (${shortDate(row.startDate)} to ${shortDate(row.endDate)})?${row.courseId ? "" : " It is for every course, so it goes for all of them."} Classes will run on those days.`)) return;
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
        <span className="flex flex-wrap gap-2">
        {/* // rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): the Victorian school calendar is offered only to an organisation in Victoria. */}
        {from && inVictoria() ? <button type="button" onClick={() => void fetchVic(rows ?? [])} disabled={busy || vicBusy || rows === null}
          className="inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-50" data-testid="holiday-vic">
          <i className="ri-download-cloud-2-line" aria-hidden="true" />{vicBusy ? "Reading Victoria…" : "Get Victorian school holidays"}</button> : null}
        {!adding ? <button type="button" onClick={() => { setAdding(true); setError(""); }} disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="holiday-add-open">
          <i className="ri-add-line" aria-hidden="true" />Add a holiday</button> : null}
        </span>
      </header>
      {/* // rule-policy: technical holidays-from-victoria 2026-12-09 owner (HOLIDAYS-FROM-VICTORIA): wording only, no configurable value. */}
      {vicNote ? <p role="status" className="border-b border-background-200 bg-green-50 px-4 py-2 text-xs text-green-800">{vicNote}</p> : null}

      {adding ? <div className="grid gap-3 border-b border-background-200 bg-primary-50/40 px-4 py-3 sm:grid-cols-[1fr_10rem_10rem]" data-testid="holiday-form">
        <label className="text-xs font-semibold text-foreground-700">Name
          <input className={inputCls + " mt-1"} value={draft.label} maxLength={80} placeholder="e.g. Christmas break" onChange={(e) => setDraft({ ...draft, label: e.target.value })} autoFocus /></label>
        <label className="text-xs font-semibold text-foreground-700">First day
          <DatePicker type="date" className={inputCls + " mt-1"} value={draft.startDate} min={from || undefined} onChange={(e) => setDraft({ ...draft, startDate: e.target.value, endDate: draft.endDate || e.target.value })} /></label>
        <label className="text-xs font-semibold text-foreground-700">Last day
          <DatePicker type="date" className={inputCls + " mt-1"} value={draft.endDate} min={draft.startDate || from || undefined} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></label>
        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
          <span className="text-xs text-foreground-600">{draft.label || draft.startDate ? problem || `For ${courseCode} only · ${days(draft.startDate, draft.endDate)} day${days(draft.startDate, draft.endDate) === 1 ? "" : "s"}` : `Saved for ${courseCode} only.`}</span>
          <span className="flex gap-2">
            <button type="button" onClick={() => { setAdding(false); setDraft(empty); }} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
            <button type="button" onClick={() => void add()} disabled={busy || !!problem} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="holiday-add">{busy ? "Saving…" : "Add"}</button>
          </span>
        </div>
      </div> : null}

      {/* // rule-policy: technical holidays-from-victoria 2026-12-09 owner (HOLIDAYS-FROM-VICTORIA): wording only, no configurable value. */}
      {rows === null || (vicBusy && !shown.length) ? <p className="px-4 py-6 text-sm text-foreground-500">{rows === null ? "Reading the holidays…" : "Reading the Victorian school holidays…"}</p>
        : !shown.length ? <p className="px-4 py-6 text-center text-sm text-foreground-500">No holidays yet. Classes run every week of the year.{inVictoria() ? "" : " Add your state's school holidays here if classes stop then."}</p>
        : <ul className="divide-y divide-background-100">
          {shown.map((r) => editing?.id === r.id ? <li key={r.id} className="grid gap-3 bg-primary-50/40 px-4 py-3 sm:grid-cols-[1fr_10rem_10rem]" data-testid="holiday-edit">
            <label className="text-xs font-semibold text-foreground-700">Name
              <input className={inputCls + " mt-1"} value={editing.label} maxLength={80} onChange={(e) => setEditing({ ...editing, label: e.target.value })} autoFocus /></label>
            <label className="text-xs font-semibold text-foreground-700">First day
              <DatePicker type="date" className={inputCls + " mt-1"} value={editing.startDate} onChange={(e) => setEditing({ ...editing, startDate: e.target.value, endDate: editing.endDate && editing.endDate < e.target.value ? e.target.value : editing.endDate })} /></label>
            <label className="text-xs font-semibold text-foreground-700">Last day
              <DatePicker type="date" className={inputCls + " mt-1"} value={editing.endDate} min={editing.startDate || undefined} onChange={(e) => setEditing({ ...editing, endDate: e.target.value })} /></label>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
              <span className={"text-xs " + (editProblem ? "text-red-700" : "text-foreground-600")}>{editProblem || (editing.courseId ? `For ${courseCode} only` : "For every course")}</span>
              <span className="flex gap-2">
                <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
                <button type="button" onClick={() => void saveEdit()} disabled={busy || !!editProblem} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="holiday-save">{busy ? "Saving…" : "Save"}</button>
              </span>
            </div>
          </li> : <li key={r.id} className="flex items-center gap-3 px-4 py-2.5" data-testid="holiday-row">
            <i className="ri-calendar-close-line text-lg text-foreground-400" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-foreground-900">{r.label}</span>
              <span className="block text-xs text-foreground-500">{r.startDate === r.endDate ? shortDate(r.startDate) : `${shortDate(r.startDate)} – ${shortDate(r.endDate)}`} · {days(r.startDate, r.endDate)} day{days(r.startDate, r.endDate) === 1 ? "" : "s"}</span>
            </span>
            <span className={"shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold " + (r.courseId ? "bg-primary-50 text-primary-800" : "bg-background-100 text-foreground-600")}>{r.courseId ? "This course" : "All courses"}</span>
            <button type="button" onClick={() => { setEditing({ ...r }); setAdding(false); setError(""); }} disabled={busy || !!editing} aria-label={`Change ${r.label}`}
              className="shrink-0 rounded-md p-1.5 text-foreground-500 hover:bg-background-100 hover:text-foreground-900 disabled:opacity-50"><i className="ri-pencil-line" aria-hidden="true" /></button>
            <button type="button" onClick={() => void remove(r)} disabled={busy || !!editing} aria-label={`Remove ${r.label}`}
              className="shrink-0 rounded-md p-1.5 text-foreground-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
          </li>)}
        </ul>}
    </section>

    {publicDays.length ? <div className="rounded-xl border border-background-200 bg-background-50 px-4 py-3 text-sm text-foreground-700">
      <button type="button" className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setShowPublic((v) => !v)} aria-expanded={showPublic}>
        <span><b>{publicDays.length} public holidays</b> in the next two years are closed for every course too.{showPublic ? "" : " Open to change or remove one."}</span>
        <i className={(showPublic ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line") + " text-lg"} aria-hidden="true" /></button>
      {showPublic ? <ul className="mt-2 divide-y divide-background-200 text-sm">{publicDays.map((h) => pubEdit?.id === h.id
        ? <li key={h.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="public-holiday-edit">
          <DatePicker type="date" aria-label="Date" className="rounded-lg border border-background-300 bg-white px-2 py-1 text-sm" value={pubEdit.date} onChange={(e) => setPubEdit({ ...pubEdit, date: e.target.value })} />
          <input aria-label="Name" className="min-w-40 flex-1 rounded-lg border border-background-300 bg-white px-2 py-1 text-sm" value={pubEdit.name} maxLength={120} onChange={(e) => setPubEdit({ ...pubEdit, name: e.target.value })} autoFocus />
          <button type="button" onClick={() => setPubEdit(null)} className="rounded-lg border border-background-300 px-2.5 py-1 text-xs font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
          <button type="button" onClick={() => void savePublic()} disabled={busy || !pubEdit.name.trim() || !pubEdit.date} className="rounded-lg bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
          <span className="basis-full text-xs text-foreground-500">Changes it for every course and for staff (Staff › Public holidays).</span>
        </li>
        : <li key={h.id} className="flex items-center gap-2 py-1" data-testid="public-holiday-row">
          <span className="w-28 shrink-0 text-xs text-foreground-500">{shortDate(h.date)}</span><span className="min-w-0 flex-1 truncate text-foreground-800">{h.name}</span>
          <button type="button" onClick={() => setPubEdit({ id: h.id, name: h.name, date: h.date })} disabled={busy || !!pubEdit} aria-label={`Change ${h.name}`}
            className="shrink-0 rounded-md p-1 text-foreground-500 hover:bg-background-100 hover:text-foreground-900 disabled:opacity-50"><i className="ri-pencil-line" aria-hidden="true" /></button>
          <button type="button" onClick={() => void removePublic(h)} disabled={busy || !!pubEdit} aria-label={`Remove ${h.name}`}
            className="shrink-0 rounded-md p-1 text-foreground-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
        </li>)}</ul> : null}
    </div> : null}

    {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
  </div>;
}
