import { rtoZone } from "@/lib/brandText";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";

// TRAINER-WORKSPACE (owner 2026-12-01: "trainer workspace under LMS; it should display all views for trainers, like student qualification and
// what the trainer needs to do"). One call (trainer_workspace): to do (attendance, marking), classes in the next 14 days, students and the
// units this trainer teaches them with their results. An Admin or RTO Manager picks the trainer; a trainer sees their own.
type Cls = { date: string; start: string; end: string; unit: string; unitName: string; course: string; room: string | null; load: string; students: number };
type Due = { date: string; start: string; unit: string; course: string; room: string | null };
type Mark = { id: string; student: string; assessment: string; attempt: number; submitted: string | null; state: string };
type Unit = { code: string; name: string; outcome: string | null; achieved: boolean };
type Student = { studentId: string; name: string; course: string | null; units: Unit[] };
type Workspace = { admin: boolean; staffId: string | null; name: string | null; trainers: { id: string; name: string | null; classes: number }[];
  classes: Cls[]; attendanceDue: Due[]; marking: Mark[]; students: Student[] };

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const TAG: Record<string, string> = { CoE: "bg-primary-100 text-primary-800", VoE: "bg-sky-100 text-sky-800", PreReq: "bg-amber-100 text-amber-800" };
// rule-policy: technical trainer-workspace 2026-12-01 owner (TRAINER-WORKSPACE): AVETMISS outcome codes shown in words; fixed, no configurable value.
const RESULT = (u: Unit) => u.achieved ? { text: u.outcome === "51" ? "RPL" : u.outcome === "60" ? "Credit transfer" : "Competent", tone: "bg-green-100 text-green-800" }
  : u.outcome === "70" ? { text: "Not yet competent", tone: "bg-red-100 text-red-800" }
  : u.outcome === "30" ? { text: "Not competent", tone: "bg-red-100 text-red-800" }
  : u.outcome === "40" || u.outcome === "41" ? { text: "Withdrawn", tone: "bg-background-200 text-foreground-700" }
  : { text: "In progress", tone: "bg-background-100 text-foreground-700" };

function Card({ title, count, children, tone = "border-background-200" }: { title: string; count?: number; children: React.ReactNode; tone?: string }) {
  return (
    <section className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${tone}`}>
      <header className="flex items-center gap-2 border-b border-background-200 px-4 py-3">
        <h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>
        {count !== undefined ? <span className="ml-auto rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-700">{count}</span> : null}
      </header>
      {children}
    </section>
  );
}

export default function TrainerWorkspace({ markTo = "/staff/assessments", attendanceTo = "/admin/lms/attendance" }: { markTo?: string; attendanceTo?: string }) {
  const [staff, setStaff] = useState<string>("");
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const load = useCallback(async (id: string) => {
    setError("");
    const { data: d, error: e } = await supabase.rpc("trainer_workspace", { p_staff: id || null });
    if (e) { setError(e.message); return; }
    setData(d as Workspace);
  }, []);
  useEffect(() => { void load(staff); }, [load, staff]);

  const byDay = useMemo(() => {
    const m = new Map<string, Cls[]>();
    for (const c of data?.classes ?? []) m.set(c.date, [...(m.get(c.date) ?? []), c]);
    return [...m.entries()];
  }, [data]);
  const students = useMemo(() => (data?.students ?? []).filter((s) => !query || s.name.toLowerCase().includes(query.toLowerCase())), [data, query]);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground-950">Trainer workspace</h1>
          {/* // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the line under the title; no configurable value. */}
          <p className="text-sm text-foreground-600">{data?.name ? `${data.name}: classes` : "Classes"}, attendance and marking to do, and each student's units and results.</p>
        </div>
        {data?.admin ? <label className="text-sm font-semibold text-foreground-700">Trainer{" "}
          <SearchableSelect value={staff || data.staffId || ""} onChange={(e) => setStaff(e.target.value)} className="ml-1 rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm">
            {!data.staffId ? <option value="">Choose a trainer</option> : null}
            {data.trainers.map((t) => <option key={t.id} value={t.id}>{t.name ?? "Trainer"}{t.classes ? ` (${t.classes} classes in 2 weeks)` : ""}</option>)}
          </SearchableSelect></label> : null}
      </header>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {!data && !error ? <LoadingState variant="cards" rows={3} label="Loading your work" /> : null}
      {data && !data.staffId ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{data.admin ? "Choose a trainer above." : "Your login is not linked to a staff profile yet: ask an Admin."}</p> : null}
      {data && data.staffId ? <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[["Attendance to mark", data.attendanceDue.length, data.attendanceDue.length ? "border-red-200 bg-red-50 text-red-700" : "border-green-200 bg-green-50 text-green-700"],
            ["To mark", data.marking.length, data.marking.length ? "border-amber-200 bg-amber-50 text-amber-800" : "border-green-200 bg-green-50 text-green-700"],
            ["Classes in 2 weeks", data.classes.length, "border-background-200 bg-white text-foreground-950"],
            ["Students", data.students.length, "border-background-200 bg-white text-foreground-950"]].map(([l, v, t]) =>
            <div key={String(l)} className={`rounded-xl border px-4 py-3 ${t}`}><p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{l}</p><p className="font-heading text-2xl font-bold">{v}</p></div>)}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Attendance to mark" count={data.attendanceDue.length} tone={data.attendanceDue.length ? "border-red-200" : "border-background-200"}>
            {data.attendanceDue.length ? <ul>{data.attendanceDue.map((a, k) => <li key={k} className="flex items-center gap-3 border-b border-background-100 px-4 py-2.5 last:border-b-0">
              <span className="min-w-0 flex-1 text-sm"><b>{day(a.date)} {a.start}</b> · {a.unit} · {a.course}{a.room ? ` · ${a.room}` : ""}</span>
              <Link to={attendanceTo} className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700">Mark</Link></li>)}</ul>
              : <p className="px-4 py-4 text-sm text-green-700">All attendance is marked.</p>}
          </Card>
          <Card title="Submissions to mark" count={data.marking.length} tone={data.marking.length ? "border-amber-200" : "border-background-200"}>
            {data.marking.length ? <ul>{data.marking.map((m) => <li key={m.id} className="flex items-center gap-3 border-b border-background-100 px-4 py-2.5 last:border-b-0">
              <span className="min-w-0 flex-1 text-sm"><b>{m.student}</b> · {m.assessment} · attempt {m.attempt}{m.submitted ? ` · ${new Date(m.submitted).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: rtoZone() })}` : ""}</span>
              <Link to={`/staff/assessments/attempts/${m.id}`} className="rounded-md border border-background-300 px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">Mark</Link></li>)}</ul>
              : <p className="px-4 py-4 text-sm text-green-700">Nothing waiting to be marked.</p>}
            {data.marking.length ? <p className="border-t border-background-100 px-4 py-2 text-xs"><Link to={markTo} className="font-semibold text-primary-700 hover:underline">All assessments</Link></p> : null}
          </Card>
        </div>

        <Card title="Classes in the next 2 weeks" count={data.classes.length}>
          {byDay.length ? <div className="divide-y divide-background-100">{byDay.map(([d, list]) => <div key={d} className="px-4 py-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{day(d)}</p>
            <ul className="mt-1 space-y-1">{list.map((c, k) => <li key={k} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-24 font-semibold">{c.start}–{c.end}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${TAG[c.load] ?? ""}`}>{c.load}</span>
              <span title={c.unitName}>{c.unit} · {c.course}</span>
              <span className="text-foreground-600">{c.room ?? "No room"} · {c.students} student{c.students === 1 ? "" : "s"}</span></li>)}</ul>
          </div>)}</div> : <p className="px-4 py-4 text-sm text-foreground-500">No classes in the next 2 weeks.</p>}
        </Card>

        <Card title="Students and their units" count={data.students.length}>
          {data.students.length > 6 ? <div className="border-b border-background-100 px-4 py-2"><input aria-label="Find a student" placeholder="Find a student" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-md border border-background-300 px-2.5 py-1.5 text-sm" /></div> : null}
          {students.length ? <ul className="divide-y divide-background-100">{students.map((s) => <li key={s.studentId} className="px-4 py-3">
            <p className="text-sm"><Link to={`/admin/students/${s.studentId}`} className="font-semibold text-foreground-950 hover:text-primary-700">{s.name}</Link>{s.course ? <span className="text-foreground-500"> · {s.course}</span> : null}
              <span className="ml-2 text-xs text-foreground-500">{s.units.filter((u) => u.achieved).length} of {s.units.length} units achieved</span></p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">{s.units.map((u) => { const r = RESULT(u); return <span key={u.code} title={u.name} className="inline-flex items-center gap-1 rounded-md border border-background-200 px-2 py-0.5 text-xs">
              {u.code} <span className={`rounded px-1.5 font-semibold ${r.tone}`}>{r.text}</span></span>; })}</div>
          </li>)}</ul> : <p className="px-4 py-4 text-sm text-foreground-500">No students in this trainer's classes.</p>}
        </Card>
      </> : null}
    </div>
  );
}
