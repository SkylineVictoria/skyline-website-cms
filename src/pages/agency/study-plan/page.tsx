import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { PageHeading, PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { supabase } from "@/pages/admin/lib/supabase";
import DatePicker from "@/components/ui/DatePicker";
import { institutionToday } from "@/lib/timeZone";

interface Unit { unitId: string; code: string; name: string; status: string; attempts: number; batchStart: string | null; batchEnd: string | null; batchType: "prerequisite" | "regular" | "catchup" | null; isPrerequisite: boolean }
interface ClassRow { date: string; start: string; end: string; unit: string; unitName?: string; room: string | null; batchType: string }
interface Break { id: string; status: string; start: string; end: string; returned: string | null }
interface Plan { enrolmentId: string; courseCode: string; courseName: string; status: string; type: string; plannedStart: string | null; originalEnd: string | null; expectedEnd: string | null; units: Unit[]; upcoming: ClassRow[]; breaks: Break[] }

const date = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Not set");
const time = (s: string) => s.slice(0, 5);
const BATCH: Record<string, string> = { prerequisite: "Prerequisite batch", regular: "Regular batch", catchup: "Catch-up batch" };
const BATCH_TONE: Record<string, string> = { prerequisite: "bg-amber-100 text-amber-800", regular: "bg-primary-100 text-primary-800", catchup: "bg-purple-100 text-purple-800" };
const STATE: Record<string, string> = { completed: "Completed", recognised: "Recognised", in_progress: "In progress", scheduled: "Scheduled", not_yet_competent: "Needs another attempt", withdrawn: "Withdrawn", not_scheduled: "Being scheduled" };
const BREAK: Record<string, string> = { requested: "Waiting for approval", approved: "Approved", rejected: "Not approved", returned: "You have returned" };
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";

/** Student portal > My study plan: the student's own units, batches, classes, completion date and break requests. */
export default function MyStudyPlanPage() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useDataChanged(() => setReload((n) => n + 1));
  useEffect(() => {
    let live = true;
    void supabase.rpc("portal_my_learning").then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setPlans([]); return; }
      setError(""); setPlans((data ?? []) as Plan[]);
    });
    return () => { live = false; };
  }, [reload]);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  return (
    <div data-testid="my-study-plan">
      <PageHeading eyebrow="Study" title="My study plan" description="Where you are in your course, what comes next and when you are expected to finish." />
      <div className="mt-5 space-y-6">
        {error ? <PortalError message={error} onRetry={refresh} /> : null}
        {plans === null ? <PortalLoading label="Loading your study plan…" />
          : plans.length === 0 ? <PortalEmpty icon="ri-route-line" title="No study plan yet" message="Your study plan appears here once you are enrolled in a course." />
          : plans.map((p) => <PlanCard key={p.enrolmentId} plan={p} onChanged={refresh} />)}
      </div>
    </div>
  );
}

function PlanCard({ plan: p, onChanged }: { plan: Plan; onChanged: () => void }) {
  const done = p.units.filter((u) => u.status === "completed" || u.status === "recognised");
  const outstanding = p.units.filter((u) => !done.includes(u));
  const prereq = p.units.filter((u) => u.isPrerequisite);
  const prereqDone = prereq.filter((u) => done.includes(u));
  const pct = p.units.length ? Math.round((done.length / p.units.length) * 100) : 0;
  const today = institutionToday();
  const current = p.units.find((u) => u.batchStart && u.batchEnd && u.batchStart <= today && u.batchEnd >= today && !done.includes(u));
  const catchups = outstanding.filter((u) => u.batchType === "catchup");
  const [showCalendar, setShowCalendar] = useState(false);
  const [calendar, setCalendar] = useState<ClassRow[] | null>(null);
  const [calError, setCalError] = useState("");
  useEffect(() => {
    if (!showCalendar || calendar) return;
    void supabase.rpc("portal_my_calendar", { p_enrolment: p.enrolmentId }).then(({ data, error: e }) => { if (e) setCalError(e.message); else setCalendar((data ?? []) as ClassRow[]); });
  }, [showCalendar, calendar, p.enrolmentId]);
  const months = useMemo(() => { const m = new Map<string, ClassRow[]>(); (calendar ?? []).forEach((c) => m.set(c.date.slice(0, 7), [...(m.get(c.date.slice(0, 7)) ?? []), c])); return [...m.entries()]; }, [calendar]);

  return (
    <section className="space-y-4 rounded-card border border-background-200 bg-background-50 p-4 sm:p-5" aria-label={`${p.courseCode} study plan`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-heading text-lg font-semibold text-foreground-900">{p.courseCode} {p.courseName}</h2><p className="text-sm text-foreground-600">{p.type} · <span className="capitalize">{p.status}</span></p></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Course end date</p><p className="font-semibold text-foreground-900">{date(p.expectedEnd)}</p>
          {p.originalEnd && p.expectedEnd && p.originalEnd !== p.expectedEnd ? <p className="text-xs text-amber-700">Changed from {date(p.originalEnd)}</p> : null}</div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Units completed</p><p className="font-semibold text-foreground-900">{done.length} of {p.units.length}</p>
          <div className="mt-1 h-2 rounded-full bg-background-200"><div className="h-2 rounded-full bg-primary-500" style={{ width: `${pct}%` }} /></div></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Prerequisite units</p><p className="font-semibold text-foreground-900">{prereq.length ? `${prereqDone.length} of ${prereq.length} done` : "None required"}</p></div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground-900">Current unit</h3>
          {current ? <div className="rounded-lg border border-background-200 p-3 text-sm"><b>{current.code}</b> {current.name}<div className="text-foreground-600">{date(current.batchStart)} – {date(current.batchEnd)}</div></div> : <p className="text-sm text-foreground-500">No unit is running for you right now.</p>}
          <h3 className="pt-2 text-sm font-semibold text-foreground-900">Upcoming classes</h3>
          {p.upcoming.length ? <ul className="space-y-1 text-sm">{p.upcoming.map((c, i) => <li key={i} className="flex flex-wrap justify-between gap-2 rounded-lg border border-background-200 px-3 py-2"><span><b>{c.unit}</b> · {date(c.date)}</span><span className="text-foreground-600">{time(c.start)}–{time(c.end)}{c.room ? ` · ${c.room}` : ""}</span></li>)}</ul> : <p className="text-sm text-foreground-500">No classes are scheduled yet. We will add them as soon as your next batch is confirmed.</p>}
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground-900">Outstanding units ({outstanding.length})</h3>
          <ul className="space-y-1 text-sm">{outstanding.map((u) => <li key={u.unitId} className="rounded-lg border border-background-200 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><span><b>{u.code}</b> {u.name}</span>{u.batchType ? <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${BATCH_TONE[u.batchType]}`}>{BATCH[u.batchType]}</span> : null}</div>
            <div className="text-xs text-foreground-600">{STATE[u.status] ?? u.status}{u.batchStart ? ` · ${date(u.batchStart)} – ${date(u.batchEnd)}` : ""}</div></li>)}</ul>
          {catchups.length ? <p className="rounded-lg bg-purple-50 p-2 text-xs text-purple-900">{catchups.length} unit{catchups.length > 1 ? "s are" : " is"} planned in a catch-up batch.</p> : null}
          <details className="text-sm"><summary className="cursor-pointer font-semibold text-foreground-900">Completed units ({done.length})</summary>
            <ul className="mt-1 space-y-1">{done.map((u) => <li key={u.unitId} className="text-foreground-700"><b>{u.code}</b> {u.name} <span className="text-xs text-green-700">{STATE[u.status]}</span></li>)}</ul></details>
        </div>
      </div>
      <div><button className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => setShowCalendar((v) => !v)} aria-expanded={showCalendar}>{showCalendar ? "Hide my calendar" : "Show my full calendar"}</button>
        {showCalendar ? <div className="mt-2 max-h-80 space-y-3 overflow-y-auto rounded-lg border border-background-200 p-3">
          {calError ? <p role="alert" className="text-sm text-red-700">{calError}</p> : null}
          {calendar === null && !calError ? <PortalLoading label="Loading your calendar…" /> : null}
          {months.map(([m, items]) => <div key={m}><h4 className="text-xs font-semibold text-foreground-600">{new Date(m + "-01T00:00:00Z").toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })}</h4>
            <ul className="text-sm">{items.map((c, i) => <li key={i}>{date(c.date)} · {time(c.start)}–{time(c.end)} · {c.unit}{c.room ? ` · ${c.room}` : ""}</li>)}</ul></div>)}
          {calendar && !calendar.length ? <p className="text-sm text-foreground-500">No classes in your calendar yet.</p> : null}
        </div> : null}</div>
      <BreakPanel plan={p} onChanged={onChanged} />
    </section>
  );
}

function BreakPanel({ plan: p, onChanged }: { plan: Plan; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ start: "", end: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const canRequest = p.status === "active" || p.status === "tentative";
  const submit = async () => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc("portal_break_request", { p_enrolment: p.enrolmentId, p_start: f.start, p_end: f.end, p_reason: f.reason });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: error.message }); return; }
    setMsg({ ok: true, text: "Your break request was sent. Student services will review it; nothing changes until it is approved." }); setOpen(false); setF({ start: "", end: "", reason: "" }); onChanged();
  };
  const cancel = async (id: string) => { const { error } = await supabase.rpc("portal_break_cancel", { p_break: id }); if (error) setMsg({ ok: false, text: error.message }); else onChanged(); };
  return (
    <div className="border-t border-background-200 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-foreground-900">Breaks</h3>
        {canRequest ? <button className="rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold hover:bg-background-100" onClick={() => setOpen((v) => !v)}>Request a break</button> : null}</div>
      {p.breaks.length ? <ul className="mt-2 space-y-1 text-sm">{p.breaks.map((b) => <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-background-200 px-3 py-2">
        <span>{date(b.start)} – {date(b.end)}</span><span className="flex items-center gap-2 text-xs text-foreground-600">{BREAK[b.status] ?? b.status}{b.status === "requested" ? <button className="font-semibold text-red-700 hover:underline" onClick={() => void cancel(b.id)}>Cancel request</button> : null}</span></li>)}</ul>
        : <p className="mt-1 text-sm text-foreground-500">No breaks.</p>}
      {open ? <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-medium text-foreground-700">First day of break<DatePicker type="date" className={`${input} mt-1`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
        <label className="text-xs font-medium text-foreground-700">Last day of break<DatePicker type="date" className={`${input} mt-1`} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        <label className="text-xs font-medium text-foreground-700 sm:col-span-2">Reason<textarea className={`${input} mt-1`} rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
        <div className="sm:col-span-2"><button disabled={busy || !f.start || !f.end || f.reason.trim().length < 3} onClick={() => void submit()} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 disabled:opacity-50">Send request</button>
          <p className="mt-1 text-xs text-foreground-500">A break must be approved by student services. International students: a break can affect your CoE and visa, so we will review it with you.</p></div>
      </div> : null}
      {msg ? <p role={msg.ok ? "status" : "alert"} className={`mt-2 rounded-lg p-2 text-sm ${msg.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>{msg.text}</p> : null}
    </div>
  );
}
