import { useCallback, useEffect, useMemo, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";

interface Batch {
  id: string; unitId: string; unitCode: string; unitName: string; type: "prerequisite" | "regular" | "catchup"; name: string | null; start: string; end: string;
  status: "planned" | "open" | "closed" | "cancelled"; capacity: number | null; allocated: number; master: "coe" | "voe" | null; deviations: number; cohort: string | null;
}
const TYPE_LABEL: Record<Batch["type"], string> = { prerequisite: "Prerequisite", regular: "Regular", catchup: "Catch-up" };
const TYPE_STYLE: Record<Batch["type"], string> = { prerequisite: "bg-amber-100 text-amber-800", regular: "bg-primary-100 text-primary-800", catchup: "bg-purple-100 text-purple-800" };
const fmt = (s: string) => new Date(s + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const input = "rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";

/** LMS > Unit batches: every batch of a course (one unit each): prerequisite, regular (from the master timetable) and catch-up. */
export default function LmsUnitBatchesPage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [rows, setRows] = useState<Batch[]>([]);
  const [units, setUnits] = useState<{ id: string; code: string; name: string }[]>([]);
  const [role, setRole] = useState({ rtoManager: false });
  const [type, setType] = useState<"all" | Batch["type"]>("all");
  const [showCancelled, setShowCancelled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ open: false, unit: "", type: "catchup" as "prerequisite" | "catchup", start: "", end: "", capacity: "" });

  useEffect(() => {
    Promise.all([rto<RtoCourse[]>("course_list"), rto<{ rtoManager: boolean }>("me")])
      .then(([c, me]) => { setCourses(c); setRole(me); setCourseId(c[0]?.id ?? ""); })
      .catch((e: Error) => setError(e.message));
  }, []);

  const load = useCallback(async () => {
    if (!courseId) return;
    setError("");
    const [b, u] = await Promise.all([
      supabase.rpc("lms_batches_overview", { p_course: courseId }),
      supabase.from("cms_course_units").select("id, code, name").eq("course_id", courseId).order("code"),
    ]);
    if (b.error) { setError(b.error.message); return; }
    setRows((b.data ?? []) as Batch[]);
    setUnits((u.data ?? []) as { id: string; code: string; name: string }[]);
  }, [courseId]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => rows.filter((r) => (type === "all" || r.type === type) && (showCancelled || r.status !== "cancelled")), [rows, type, showCancelled]);
  const run = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null; data?: unknown }>) => {
    setBusy(true); setError(""); setNotice("");
    const res = await fn();
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    setNotice(label); await load();
  };
  const generate = (calendar: "coe" | "voe") => run(`Regular ${calendar.toUpperCase()} batches generated for the coming months (existing ones are never duplicated).`, () => supabase.rpc("batch_generate_regular", { p_course: courseId, p_calendar: calendar }));
  const create = () => run("Batch created.", () => supabase.rpc("batch_create", { p_unit: form.unit, p_type: form.type, p_start: form.start, p_end: form.end, p_capacity: form.capacity ? Number(form.capacity) : null }))
    .then(() => setForm((f) => ({ ...f, open: false })));
  const setStatus = (b: Batch, status: Batch["status"]) => run(`Batch ${status}.`, () => supabase.rpc("batch_set_status", { p_batch: b.id, p_status: status }));

  return (
    <div className="mx-auto max-w-[1300px] space-y-5 pb-12">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
        <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Unit batches</h1>
        <p className="mt-1 max-w-3xl text-sm text-foreground-600">One batch is one unit. Regular batches come from the CoE or VoE master timetable; prerequisite and catch-up batches have their own dates. Students are placed by the scheduler.</p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-[280px] flex-1 text-sm font-medium text-foreground-700">Course
          <SearchableSelect className={`mt-1 ${input}`} value={courseId} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</SearchableSelect>
        </label>
        <label className="text-sm font-medium text-foreground-700">Type
          <SearchableSelect className={`${input} mt-1 block`} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="all">All types</option><option value="regular">Regular</option><option value="prerequisite">Prerequisite</option><option value="catchup">Catch-up</option>
          </SearchableSelect>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm text-foreground-700"><input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />Show cancelled</label>
      </div>
      {role.rtoManager ? <div className="flex flex-wrap gap-2">
        <button disabled={busy || !courseId} onClick={() => void generate("coe")} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold hover:bg-background-100 disabled:opacity-50">Generate CoE batches</button>
        <button disabled={busy || !courseId} onClick={() => void generate("voe")} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold hover:bg-background-100 disabled:opacity-50">Generate VoE batches</button>
        <button disabled={!courseId} onClick={() => setForm((f) => ({ ...f, open: !f.open }))} className="rounded-md bg-primary-500 px-3 py-2 text-sm font-semibold text-background-50">New prerequisite or catch-up batch</button>
      </div> : null}
      {form.open ? <div className="grid gap-3 rounded-xl border border-background-200 bg-background-50 p-4 sm:grid-cols-5">
        <SearchableSelect className={input} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}><option value="">Unit</option>{units.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}</SearchableSelect>
        <SearchableSelect className={input} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "prerequisite" | "catchup" })}><option value="catchup">Catch-up</option><option value="prerequisite">Prerequisite</option></SearchableSelect>
        <input className={input} type="date" aria-label="Start" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
        <input className={input} type="date" aria-label="End" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
        <input className={input} type="number" min={1} placeholder="Seats" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
        <div className="sm:col-span-5"><button disabled={busy || !form.unit || !form.start || !form.end} onClick={() => void create()} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 disabled:opacity-50">Create batch</button></div>
      </div> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      <div className="overflow-x-auto rounded-xl border border-background-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-background-100 text-xs uppercase text-foreground-500"><tr><th className="p-3">Unit</th><th className="p-3">Type</th><th className="p-3">Dates</th><th className="p-3">Seats</th><th className="p-3">Source</th><th className="p-3">Status</th>{role.rtoManager ? <th className="p-3" /> : null}</tr></thead>
          <tbody>
            {shown.map((b) => <tr key={b.id} className="border-t border-background-200 align-top">
              <td className="p-3"><div className="font-semibold">{b.unitCode}</div><div className="text-xs text-foreground-500">{b.unitName}</div>{b.cohort ? <div className="text-xs text-foreground-400">{b.cohort}</div> : null}</td>
              <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TYPE_STYLE[b.type]}`}>{TYPE_LABEL[b.type]}</span></td>
              <td className="p-3 whitespace-nowrap">{fmt(b.start)} – {fmt(b.end)}{b.deviations ? <div className="text-xs text-amber-700">{b.deviations} change{b.deviations > 1 ? "s" : ""} from the master</div> : null}</td>
              <td className="p-3">{b.allocated}{b.capacity ? ` / ${b.capacity}` : ""}</td>
              <td className="p-3">{b.master ? `${b.master.toUpperCase()} master timetable` : b.type === "regular" ? <span className="text-amber-700">Not linked</span> : "Independent"}</td>
              <td className="p-3 capitalize">{b.status}</td>
              {role.rtoManager ? <td className="p-3 text-right whitespace-nowrap">
                {b.status === "open" ? <button disabled={busy} onClick={() => void setStatus(b, "closed")} className="mr-2 text-xs font-semibold text-primary-700 hover:underline">Close</button> : null}
                {b.status === "closed" || b.status === "planned" ? <button disabled={busy} onClick={() => void setStatus(b, "open")} className="mr-2 text-xs font-semibold text-primary-700 hover:underline">Open</button> : null}
                {b.status !== "cancelled" ? <button disabled={busy} onClick={() => { if (window.confirm(`Cancel this batch? ${b.allocated} student(s) will be released and re-planned.`)) void setStatus(b, "cancelled"); }} className="text-xs font-semibold text-red-700 hover:underline">Cancel</button> : null}
              </td> : null}
            </tr>)}
            {!shown.length ? <tr><td colSpan={7} className="p-6 text-center text-foreground-500">No batches for this course yet.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
