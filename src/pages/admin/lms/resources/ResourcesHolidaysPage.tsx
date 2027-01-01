// RESOURCES-GROUP (owner, 2026-12-04): Resources › Holidays. The whole year at a glance: confirmed public holidays (from HR) and each course's
// term breaks on twelve small months, with the coming ones listed beside them. A break opens a popup to change or delete it; a public holiday
// opens a popup to let a course teach that day (course_holiday_teaching); Add break and the Victorian school holidays are popups too.
// After a change the running classes move, as on the old Term breaks screen.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): holidays and term breaks from the existing tables; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import { inVictoria } from "@/lib/rto";
import { useDataChanged } from "@/lib/liveData";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AxcelerateImportButton from "@/components/axcelerate/AxcelerateImportButton";
import VicBreaksReview from "@/pages/admin/lms/VicBreaksReview";
import { listHolidays, type Holiday } from "@/lib/hrmsApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, daysBetween, generateClassSessions, loadClassSessions, rto, shortDate, todayIso, type RtoCourse, type RtoIntake } from "@/pages/admin/lib/rto";
import { Banner, Chips, ResourceHeader, dangerBtn, field, ghostBtn, label, primaryBtn, surface } from "./kit";
import DatePicker from "@/components/ui/DatePicker";

interface Break { id: string; label: string; startDate: string; endDate: string; courseId: string | null; locationId: string | null }
type Draft = { id: string | null; label: string; startDate: string; endDate: string; courseId: string | null; locationId: string | null };
type Show = "both" | "public" | "breaks";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");

export default function ResourcesHolidaysPage() {
  const today = todayIso();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [breaks, setBreaks] = useState<Break[]>([]);
  const [teaching, setTeaching] = useState<{ courseId: string; date: string }[]>([]);
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [campuses, setCampuses] = useState<{ id: string; name: string }[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [course, setCourse] = useState("");
  const [show, setShow] = useState<Show>("both");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [holiday, setHoliday] = useState<Holiday | null>(null);
  const [vic, setVic] = useState(false);

  const from = `${year}-01-01`, to = `${year}-12-31`;
  const load = useCallback(async () => {
    const [h, b, t] = await Promise.all([
      listHolidays(from, to),
      supabase.from("academic_breaks").select("id, label, start_date, end_date, course_id, location_id").lte("start_date", to).gte("end_date", from).order("start_date"),
      supabase.from("course_holiday_teaching").select("course_id, holiday_date").gte("holiday_date", from).lte("holiday_date", to),
    ]);
    if (b.error) throw new Error(b.error.message);
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    setHolidays(h.filter((x) => x.status === "confirmed" && !x.isOptional).sort((x, y) => x.date.localeCompare(y.date)));
    type BRow = { id: string; label: string; start_date: string; end_date: string; course_id: string | null; location_id: string | null };
    setBreaks(((b.data ?? []) as BRow[]).map((x) => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date, courseId: x.course_id, locationId: x.location_id })));
    setTeaching(((t.data ?? []) as { course_id: string; holiday_date: string }[]).map((x) => ({ courseId: x.course_id, date: x.holiday_date })));
  }, [from, to]);
  useEffect(() => {
    setLoading(true);
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    load().catch((e) => setError(e instanceof Error ? e.message : "The holidays could not be loaded.")).finally(() => setLoading(false));
  }, [load]);
  // rule-policy: technical live-data 2026-12-10 owner (LIVE-DATA): reload after a write; no configurable value.
  useDataChanged(() => load().catch((e) => setError(e instanceof Error ? e.message : "The holidays could not be loaded.")));
  useEffect(() => {
    rto<RtoCourse[]>("course_list").then(setCourses).catch(() => undefined);
    rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setCanEdit(me.rtoManager || me.admin)).catch(() => undefined);
    void supabase.from("locations").select("id, name").eq("is_active", true).order("sort").then(({ data }) => setCampuses((data ?? []) as { id: string; name: string }[]));
  }, []);

  const code = (id: string | null) => !id ? "All courses" : courses.find((c) => c.id === id)?.code ?? "Course";
  const shownBreaks = useMemo(() => show === "public" ? [] : breaks.filter((b) => !course || !b.courseId || b.courseId === course), [breaks, course, show]);
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const shownHolidays = useMemo(() => show === "breaks" ? [] : holidays, [holidays, show]);
  const teaches = (date: string) => course ? teaching.some((t) => t.courseId === course && t.date === date) : false;
  const dayInfo = useMemo(() => {
    const m = new Map<string, { holiday?: Holiday; breaks: Break[] }>();
    for (const h of shownHolidays) m.set(h.date, { ...(m.get(h.date) ?? { breaks: [] }), holiday: h });
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    for (const b of shownBreaks) for (let d = b.startDate < from ? from : b.startDate; d <= b.endDate && d <= to; d = addDays(d, 1)) {
      const cur = m.get(d) ?? { breaks: [] }; m.set(d, { ...cur, breaks: [...cur.breaks, b] });
    }
    return m;
  }, [shownHolidays, shownBreaks, from, to]);
  const items = useMemo(() => [
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    ...shownHolidays.map((h) => ({ key: `h${h.id}`, start: h.date, end: h.date, title: h.name, kind: "public" as const, h })),
    ...shownBreaks.map((b) => ({ key: `b${b.id}`, start: b.startDate, end: b.endDate, title: b.label, kind: "break" as const, b })),
  ].sort((x, y) => x.start.localeCompare(y.start)), [shownHolidays, shownBreaks]);
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const upcoming = items.filter((i) => i.end >= (year === Number(today.slice(0, 4)) ? today : from));
  const breakDays = shownBreaks.reduce((s, b) => s + daysBetween(b.startDate < from ? from : b.startDate, b.endDate > to ? to : b.endDate) + 1, 0);

  /** Re-plans the running classes so they follow the change (as the Term breaks screen). */
  const replanAll = async () => {
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    const [upcomingS, intakes] = await Promise.all([loadClassSessions(null, today, addDays(today, 399)).catch(() => []), rto<RtoIntake[]>("intake_list").catch(() => [] as RtoIntake[])]);
    const ids = new Set(upcomingS.map((s) => s.batchId));
    for (const i of intakes) if (!i.endDate || i.endDate >= today) for (const b of i.batchList ?? []) if (b.isActive && b.days.length) ids.add(b.id);
    let n = 0; for (const id of ids) { try { await generateClassSessions(id); n += 1; } catch { /* nothing to plan */ } }
    return n;
  };
  const replanCourse = async (courseId: string) => {
    const intakes = await rto<RtoIntake[]>("intake_list").catch(() => [] as RtoIntake[]);
    let n = 0;
    for (const i of intakes) if (i.courseId === courseId && (!i.endDate || i.endDate >= today))
      // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
      for (const b of i.batchList ?? []) if (b.isActive && b.days.length) { try { await generateClassSessions(b.id); n += 1; } catch { /* nothing to plan */ } }
    return n;
  };
  const moved = (n: number) => n ? ` Classes updated for ${n} batch${n === 1 ? "" : "es"}.` : "";

  const draftProblem = !draft ? "" : !draft.label.trim() ? "Enter a name." : draft.label.trim().length > 80 ? "The name can be at most 80 characters."
    : !draft.startDate || !draft.endDate ? "Enter the first and last day." : draft.endDate < draft.startDate ? "The last day must be on or after the first day." : "";
  const saveBreak = async () => {
    if (!draft || draftProblem) return;
    setBusy(true); setError(""); setNotice("");
    const values = { label: draft.label.trim(), start_date: draft.startDate, end_date: draft.endDate, course_id: draft.courseId, location_id: draft.locationId };
    try {
      const { error: e } = draft.id ? await supabase.from("academic_breaks").update(values).eq("id", draft.id) : await supabase.from("academic_breaks").insert(values);
      if (e) throw new Error(e.message);
      await load();
      const n = values.end_date >= today || breaks.some((b) => b.id === draft.id && b.endDate >= today) ? await replanAll() : 0;
      setNotice(`${values.label} saved.${moved(n)}`); setDraft(null);
    } catch (e) { setError(e instanceof Error ? e.message : "The break could not be saved."); } finally { setBusy(false); }
  };
  const deleteBreak = async (id: string) => {
    const b = breaks.find((x) => x.id === id);
    if (!b || !window.confirm(`Delete "${b.label}" (${shortDate(b.startDate)} – ${shortDate(b.endDate)})?`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.from("academic_breaks").delete().eq("id", id);
      if (e) throw new Error(e.message);
      await load();
      const n = b.endDate >= today ? await replanAll() : 0;
      setNotice(`${b.label} deleted.${moved(n)}`); setDraft(null);
    } catch (e) { setError(e instanceof Error ? e.message : "The break could not be deleted."); } finally { setBusy(false); }
  };
  const toggleTeaching = async (h: Holiday, courseId: string) => {
    const on = teaching.some((t) => t.courseId === courseId && t.date === h.date);
    setBusy(true); setError(""); setNotice("");
    const res = on ? await supabase.from("course_holiday_teaching").delete().eq("course_id", courseId).eq("holiday_date", h.date)
      : await supabase.from("course_holiday_teaching").insert({ course_id: courseId, holiday_date: h.date });
    if (res.error) { setBusy(false); setError(res.error.message); return; }
    await load();
    const n = h.date >= today ? await replanCourse(courseId) : 0;
    setBusy(false);
    setNotice(`${h.name}: ${on ? "no classes" : "classes run"} for ${code(courseId)}.${moved(n)}`);
  };
  const newBreak = (start = "") => { setNotice(""); setDraft({ id: null, label: "", startDate: start, endDate: start, courseId: course || null, locationId: null }); };
  const openDay = (d: string) => {
    const info = dayInfo.get(d);
    if (info?.holiday) setHoliday(info.holiday);
    else if (info?.breaks[0]) setDraft({ ...info.breaks[0] });
    else if (canEdit) newBreak(d);
  };

  const month = (m: number) => {
    const first = `${year}-${pad(m + 1)}-01`, lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
    const n = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    return <div key={m} className={`${surface} p-3`}>
      <p className="mb-2 text-sm font-bold text-foreground-900">{MONTHS[m]}</p>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-semibold text-foreground-400">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="mt-0.5 grid grid-cols-7 gap-0.5">
        {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
        {Array.from({ length: n }, (_, i) => {
          const d = `${year}-${pad(m + 1)}-${pad(i + 1)}`, info = dayInfo.get(d);
          const pub = info?.holiday && !teaches(d), brk = !!info?.breaks.length, isToday = d === today;
          const tone = pub ? "bg-rose-500 text-white font-bold hover:bg-rose-600" : info?.holiday ? "bg-rose-100 text-rose-700 line-through" : brk ? "bg-amber-200 text-amber-950 hover:bg-amber-300"
            : "text-foreground-700 hover:bg-background-100";
          const title = [info?.holiday?.name, ...(info?.breaks ?? []).map((b) => `${b.label} (${code(b.courseId)})`)].filter(Boolean).join(" · ");
          return <button key={d} type="button" title={title || undefined} onClick={() => openDay(d)} disabled={!info && !canEdit}
            /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
            className={`aspect-square rounded-md text-[11px] tabular-nums transition disabled:cursor-default ${tone} ${isToday ? "ring-2 ring-primary-500" : ""}`}>{i + 1}</button>;
        })}
      </div>
    </div>;
  };

  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  return <SidePopups><div className="mx-auto max-w-7xl space-y-5 pb-12" data-testid="resources-holidays">
    <ResourceHeader icon="ri-sun-line" title="Holidays"
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      subtitle={loading ? "Loading…" : `${holidays.length} public holidays · ${shownBreaks.length} term breaks (${breakDays} days) in ${year}. No classes are held on these days.`}
      actions={canEdit ? <>
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        {/* // rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): the Victorian school calendar is offered only to an organisation in Victoria. */}
        {inVictoria() ? <button type="button" className={ghostBtn} onClick={() => setVic(true)}><i className="ri-sparkling-2-line" aria-hidden="true" />Victorian school holidays</button> : null}
        <button type="button" className={primaryBtn} onClick={() => newBreak()}><i className="ri-add-line" aria-hidden="true" />Add break</button></> : null} />

    <div className={`${surface} flex flex-wrap items-center gap-2 p-2`}>
      <div className="flex items-center rounded-xl bg-background-100 p-0.5 text-sm">
        <button type="button" aria-label="Previous year" onClick={() => setYear((y) => y - 1)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
        <span className="min-w-[4rem] text-center font-bold text-foreground-900">{year}</span>
        <button type="button" aria-label="Next year" onClick={() => setYear((y) => y + 1)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
      </div>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <Chips label="Show" value={show} onChange={setShow} options={[{ id: "both", label: "Everything" }, { id: "public", label: "Public holidays", count: holidays.length }, { id: "breaks", label: "Term breaks", count: breaks.length }]} />
      <SearchableSelect aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)} className="ml-auto max-w-[18rem] rounded-xl border-0 bg-background-100 px-3 py-2 text-sm">
        <option value="">Every course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
      </SearchableSelect>
    </div>
    <div className="flex flex-wrap gap-4 px-1 text-xs text-foreground-600">
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-rose-500" />Public holiday</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-amber-200" />Term break</span>
      {course ? <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-rose-100" />Holiday this course teaches</span> : null}
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded ring-2 ring-primary-500" />Today</span>
      {canEdit ? <span className="ml-auto">Click a day to change it, or an empty day to start a break there.</span> : null}
    </div>

    {error ? <Banner tone="error" onClose={() => setError("")}>{error}</Banner> : null}
    {notice ? <Banner tone="ok" onClose={() => setNotice("")}>{notice}</Banner> : null}

    {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
    {loading ? <LoadingState variant="panel" label="Loading holidays" /> : <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{MONTHS.map((_, m) => month(m))}</div>
      <aside className={`${surface} h-fit p-4 lg:sticky lg:top-4`}>
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        <p className="mb-3 text-sm font-bold text-foreground-900">{year === Number(today.slice(0, 4)) ? "Coming up" : `In ${year}`}</p>
        {!upcoming.length ? <p className="py-6 text-center text-sm text-foreground-500">Nothing left this year.</p>
          // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
          : <ul className="max-h-[70vh] space-y-1 overflow-y-auto pr-1">{upcoming.map((i) => <li key={i.key}>
            <button type="button" onClick={() => i.kind === "public" ? setHoliday(i.h) : setDraft({ ...i.b })} className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-background-100">
              <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${i.kind === "public" ? "bg-rose-500" : "bg-amber-400"}`} />
              <span className="min-w-0 flex-1"><b className="block truncate text-sm text-foreground-900">{i.title}</b>
                <span className="block text-xs text-foreground-500">{i.start === i.end ? shortDate(i.start) : `${shortDate(i.start)} – ${shortDate(i.end)}`}
                  {i.kind === "break" ? ` · ${code(i.b.courseId)}` : ""}</span></span>
              {i.start <= today && today <= i.end ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Now</span> : null}
            </button></li>)}</ul>}
      </aside>
    </div>}

    {draft ? <Modal open title={draft.id ? "Term break" : "Add term break"} width="max-w-lg" onClose={() => setDraft(null)}
      footer={canEdit ? <>
        {draft.id ? <button type="button" className={`${dangerBtn} mr-auto`} disabled={busy} onClick={() => void deleteBreak(draft.id as string)}>Delete</button> : null}
        <button type="button" className={ghostBtn} onClick={() => setDraft(null)}>Cancel</button>
        <button type="button" className={primaryBtn} disabled={busy || !!draftProblem} onClick={() => void saveBreak()}>{busy ? "Saving and moving classes…" : draft.id ? "Save break" : "Add break"}</button></> : undefined}>
      <div className="space-y-3">
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        <label className={label}>Name<input autoFocus disabled={!canEdit} maxLength={80} placeholder="e.g. Term 1 break" className={field} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>First day<DatePicker disabled={!canEdit} type="date" className={field} value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value, endDate: draft.endDate && draft.endDate >= e.target.value ? draft.endDate : e.target.value })} /></label>
          <label className={label}>Last day<DatePicker disabled={!canEdit} type="date" min={draft.startDate || undefined} className={field} value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></label>
        </div>
        <label className={label}>Course
          <SearchableSelect disabled={!canEdit} className={field} value={draft.courseId ?? ""} onChange={(e) => setDraft({ ...draft, courseId: e.target.value || null })}>
            <option value="">All courses</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </SearchableSelect></label>
        {campuses.length ? <label className={label}>Campus
          <SearchableSelect disabled={!canEdit} className={field} value={draft.locationId ?? ""} onChange={(e) => setDraft({ ...draft, locationId: e.target.value || null })}>
            <option value="">All campuses</option>{campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SearchableSelect></label> : null}
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        <p className={`text-sm ${draftProblem ? "text-red-700" : "text-foreground-600"}`}>{draftProblem || `${daysBetween(draft.startDate, draft.endDate) + 1} days. Running classes on these days move after it.`}</p>
      </div>
    </Modal> : null}

    {holiday ? <Modal open title={holiday.name} width="max-w-lg" onClose={() => setHoliday(null)}>
      <p className="text-sm text-foreground-600">{shortDate(holiday.date)} · public holiday (from HR). Every course is closed unless you let it teach this day.</p>
      <ul className="mt-4 divide-y divide-background-100 rounded-xl border border-background-200">{courses.map((c) => {
        const runs = teaching.some((t) => t.courseId === c.id && t.date === holiday.date);
        return <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
          <span className="min-w-0 flex-1 truncate text-sm"><b className="text-foreground-900">{c.code}</b> <span className="text-foreground-600">{c.name}</span></span>
          <button type="button" role="switch" aria-checked={runs} disabled={!canEdit || busy} onClick={() => void toggleTeaching(holiday, c.id)}
            className={`rounded-full px-3 py-1 text-xs font-semibold disabled:opacity-60 ${runs ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>{runs ? "Classes run" : "Closed"}</button>
        </li>;
      })}</ul>
    </Modal> : null}

    {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
    {vic ? <Modal open title="Victorian school holidays" width="max-w-3xl" onClose={() => setVic(false)}>
      {courses.length ? <VicBreaksReview courseIds={course ? [course] : courses.map((c) => c.id)} from={today} to={addDays(today, 365)} onClose={() => setVic(false)}
        onApplied={async (added) => { await load(); const n = added ? await replanAll() : 0; setNotice(added ? `${added} school holiday break${added === 1 ? "" : "s"} added.${moved(n)}` : "The term breaks already match the Victorian school calendar."); }} />
        : <LoadingState variant="panel" label="Loading courses" />}
      <div className="mt-4 border-t border-background-200 pt-3"><AxcelerateImportButton entities={["breaks"]} label="Import breaks from aXcelerate" onDone={() => void load()} /></div>
    </Modal> : null}
  </div></SidePopups>;
}
