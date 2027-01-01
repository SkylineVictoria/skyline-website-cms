import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";

// LMS-DASHBOARD (owner 2026-12-01: "a dashboard in the Learning Management System showing what needs to be taken care of in priority; we
// can't miss any problem"; mockup approved). One call (lms_dashboard): every check with its count, up to five examples and where it is
// fixed; urgent first, then to do soon, then good news; today's classes. Rows with nothing to do are not shown.
type Level = "urgent" | "soon" | "info";
type Item = { key: string; level: Level; count: number; title: string; detail: string; sample: string[]; action: string; to: string };
type BackupTask = { batchId: string; name: string; week: string; code: string; short: number };
type TodayClass = { start: string; end: string; unit: string; unitName: string; course: string; load: string; trainer: string | null; room: string | null; students: number; attendance: boolean };
type Dashboard = { generatedAt: string; admin: boolean; items: Item[]; today: TodayClass[]; summary: { courses: number; liveCourses: number } };

const LOOK: Record<Level, { box: string; num: string; dot: string; btn: string; title: string }> = {
  urgent: { box: "border-red-200", num: "bg-red-50 text-red-700", dot: "bg-red-600", btn: "bg-primary-600 text-white hover:bg-primary-700", title: "Urgent: blocks students or reporting" },
  soon: { box: "border-amber-200", num: "bg-amber-50 text-amber-800", dot: "bg-amber-500", btn: "border border-background-300 bg-white text-foreground-800 hover:bg-background-100", title: "To do soon" },
  info: { box: "border-background-200", num: "bg-background-100 text-foreground-700", dot: "bg-green-600", btn: "border border-background-300 bg-white text-foreground-800 hover:bg-background-100", title: "Good news" },
};
const LOAD_TAG: Record<string, string> = { CoE: "bg-primary-100 text-primary-800", VoE: "bg-sky-100 text-sky-800", PreReq: "bg-amber-100 text-amber-800" };

function Row({ item }: { item: Item }) {
  const look = LOOK[item.level];
  const more = item.count - item.sample.length;
  return (
    <li className="grid grid-cols-[2.75rem_1fr] gap-3 border-b border-background-100 px-4 py-3 last:border-b-0 sm:grid-cols-[2.75rem_1fr_auto]">
      <span className={`rounded-lg py-1.5 text-center text-lg font-extrabold ${look.num}`}>{item.count}</span>
      <div className="min-w-0">
        <p className="font-semibold text-foreground-950">{item.title}</p>
        <p className="text-xs text-foreground-600">{item.detail}</p>
        {item.sample.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">
          {item.sample.map((s) => <span key={s} className="rounded-md border border-background-200 bg-background-50 px-2 py-0.5 text-xs text-foreground-800">{s}</span>)}
          {more > 0 ? <span className="rounded-md border border-background-200 px-2 py-0.5 text-xs text-foreground-500">+{more} more</span> : null}
        </div> : null}
      </div>
      <div className="col-start-2 sm:col-start-auto">
        <Link to={item.to} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-semibold ${look.btn}`}>
          {item.action} <i className="ri-arrow-right-line" aria-hidden="true" /></Link>
      </div>
    </li>
  );
}

function Group({ level, items }: { level: Level; items: Item[] }) {
  if (!items.length) return null;
  const look = LOOK[level];
  return (
    <section className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${look.box}`} aria-label={look.title}>
      <header className="flex items-center gap-2 border-b border-background-200 px-4 py-3">
        <span className={`h-2.5 w-2.5 rounded-full ${look.dot}`} aria-hidden="true" />
        <h2 className="font-heading text-base font-semibold text-foreground-950">{look.title}</h2>
        <span className="ml-auto text-xs font-semibold text-foreground-500">{items.length} {items.length === 1 ? "item" : "items"}</span>
      </header>
      <ul>{items.map((i) => <Row key={i.key} item={i} />)}</ul>
    </section>
  );
}

export default function LmsDashboardPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [backupTasks, setBackupTasks] = useState<BackupTask[]>([]);
  const load = useCallback(async () => {
    setError("");
    const [dashboard, backups] = await Promise.all([supabase.rpc("lms_dashboard"), supabase.rpc("lms_backup_tasks")]);
    if (dashboard.error) { setError(dashboard.error.message); return; }
    setData(dashboard.data as Dashboard);
    if (backups.error) setError(backups.error.message);
    else setBackupTasks((backups.data as BackupTask[]) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  // rule-policy: technical continuous-backups 2026-12-14 owner: upcoming shortages link to the batch's Backup hours drawer.
  const backupItems: Item[] = backupTasks.map((task) => ({
    key: `backup-${task.batchId}-${task.week}-${task.code}`,
    level: "soon",
    // rule-policy: technical continuous-backups 2026-12-14 owner: Show the upcoming holiday shortage and open its batch in a drawer.
    title: `${task.name} · Backup hours`,
    detail: `${task.code} is ${task.short} h short in the week of ${new Date(`${task.week}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}.`,
    count: 1, sample: [], action: "Open batch",
    to: `/admin/lms/batch/${task.batchId}?tab=backup`,
  }));
  const items = [...(data?.items ?? []), ...backupItems];
  const by = (l: Level) => items.filter((i) => i.level === l);
  const urgent = by("urgent"), soon = by("soon"), info = by("info");
  const tile = (label: string, value: string, tone: string) => (
    <div className={`rounded-xl border px-4 py-3 ${tone}`}><p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{label}</p><p className="font-heading text-2xl font-bold">{value}</p></div>
  );

  return (
    <div className="mx-auto max-w-[1200px] space-y-4 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground-950">LMS Dashboard</h1>
          <p className="text-sm text-foreground-600">What needs doing in courses, classes and students: most urgent first.
            {data ? ` Updated ${new Date(data.generatedAt).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: rtoZone() })}.` : ""}</p>
        </div>
      </header>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {!data && !error ? <LoadingState variant="page" label="Checking everything" /> : null}
      {data ? <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tile("Urgent", urgent.length ? `${urgent.reduce((n, i) => n + i.count, 0)} problems` : "None", urgent.length ? "border-red-200 bg-red-50 text-red-700" : "border-green-200 bg-green-50 text-green-700")}
          {tile("To do soon", soon.length ? `${soon.reduce((n, i) => n + i.count, 0)} items` : "None", soon.length ? "border-amber-200 bg-amber-50 text-amber-800" : "border-background-200 bg-white text-foreground-900")}
          {tile("Classes today", String(data.today.length), "border-background-200 bg-white text-foreground-950")}
          {data.admin ? tile("Live courses", `${data.summary.liveCourses} of ${data.summary.courses}`, "border-background-200 bg-white text-green-700") : null}
        </div>
        {!urgent.length && !soon.length ? <p className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm font-semibold text-green-800">
          <i className="ri-checkbox-circle-line mr-1" aria-hidden="true" />All clear: nothing urgent and nothing waiting.</p> : null}
        <Group level="urgent" items={urgent} />
        <Group level="soon" items={soon} />
        <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
          <section className="overflow-hidden rounded-2xl border border-background-200 bg-white shadow-sm" aria-label="Today's classes">
            <header className="flex items-center gap-2 border-b border-background-200 px-4 py-3">
              <span className="h-2.5 w-2.5 rounded-full bg-foreground-400" aria-hidden="true" />
              <h2 className="font-heading text-base font-semibold text-foreground-950">Today's classes</h2>
              <Link to="/admin/lms/timetable" className="ml-auto text-xs font-semibold text-primary-700 hover:underline">Timetable</Link>
            </header>
            {data.today.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
              <thead><tr className="text-[11px] uppercase tracking-wide text-foreground-500"><th className="px-4 py-2">Time</th><th className="px-4 py-2">Unit</th><th className="px-4 py-2">Intake</th><th className="px-4 py-2">Trainer · Room</th><th className="px-4 py-2">Students</th></tr></thead>
              <tbody>{data.today.map((c, k) => <tr key={k} className="border-t border-background-100">
                <td className="whitespace-nowrap px-4 py-2">{c.start}–{c.end}</td>
                <td className="px-4 py-2" title={c.unitName}>{c.unit || "Class"}</td>
                <td className="whitespace-nowrap px-4 py-2"><span className={`mr-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${LOAD_TAG[c.load] ?? ""}`}>{c.load}</span>{c.course}</td>
                <td className="px-4 py-2">{[c.trainer ?? "No trainer", c.room ?? "No room"].join(" · ")}</td>
                <td className="px-4 py-2">{c.students}{c.attendance ? <i className="ri-check-line ml-1 text-green-700" title="Attendance marked" aria-label="Attendance marked" /> : null}</td>
              </tr>)}</tbody></table></div>
              : <p className="px-4 py-6 text-sm text-foreground-500">No classes today.</p>}
          </section>
          <div className="space-y-4">
            <Group level="info" items={info} />
            {!info.length ? <section className="rounded-2xl border border-background-200 bg-white p-4 text-sm text-foreground-500 shadow-sm">Nothing ready for a certificate yet.</section> : null}
          </div>
        </div>
      </> : null}
    </div>
  );
}
