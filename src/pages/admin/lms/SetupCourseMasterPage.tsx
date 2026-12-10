import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";

interface Unit { id: string; code: string; name: string; sort: number | null; unit_type: "core" | "elective" | null; default_sessions: number | null; prerequisite_ids: string[] | null }
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const card = "rounded-xl border border-background-200 bg-background-50";

/** Setup › Course master (LMS-RESTRUCTURE phase 1): each course's units in delivery order, core or elective, default number of sessions and
 * prerequisites. Cohort dates are generated from this order and these sessions (phase 2). Prerequisites are saved on the unit; the database keeps
 * unit_prerequisite_links in step and refuses a loop. */
export default function SetupCourseMasterPage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [units, setUnits] = useState<Unit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => { rto<RtoCourse[]>("course_list").then((c) => { setCourses(c); setCourseId((cur) => cur || c[0]?.id || ""); }).catch((e: Error) => setError(e.message)); }, []);
  const load = useCallback(async () => {
    if (!courseId) return;
    const { data, error: e } = await supabase.from("cms_course_units").select("id, code, name, sort, unit_type, default_sessions, prerequisite_ids")
      .eq("course_id", courseId).is("archived_at", null).order("sort", { nullsFirst: false }).order("code");
    if (e) { setError(e.message); return; }
    setUnits((data ?? []) as Unit[]);
  }, [courseId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const byId = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);

  const save = async (id: string, values: Partial<Unit>, label: string) => {
    setBusy(true); setError(""); setNotice("");
    const { error: e } = await supabase.from("cms_course_units").update(values).eq("id", id);
    setBusy(false);
    if (e) { setError(e.message); await load(); return; }
    setNotice(label); await load();
  };
  // Moving a unit renumbers the whole course 1..n so the order is unambiguous.
  const move = async (index: number, delta: number) => {
    const next = [...units]; const [u] = next.splice(index, 1); next.splice(index + delta, 0, u);
    setBusy(true); setError(""); setNotice("");
    for (let i = 0; i < next.length; i++) {
      if (next[i].sort === i + 1) continue;
      const { error: e } = await supabase.from("cms_course_units").update({ sort: i + 1 }).eq("id", next[i].id);
      if (e) { setBusy(false); setError(e.message); await load(); return; }
    }
    setBusy(false); setNotice("Unit order saved."); await load();
  };
  const togglePrereq = (u: Unit, otherId: string) => {
    const cur = u.prerequisite_ids ?? [];
    const next = cur.includes(otherId) ? cur.filter((x) => x !== otherId) : [...cur, otherId];
    void save(u.id, { prerequisite_ids: next }, `Prerequisites of ${u.code} saved.`);
  };
  const orderWarnings = useMemo(() => units.flatMap((u, i) => (u.prerequisite_ids ?? []).filter((p) => units.findIndex((x) => x.id === p) > i)
    .map((p) => `${u.code} comes before its prerequisite ${byId.get(p)?.code ?? ""}.`)), [units, byId]);

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 pb-12">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Setup</p>
        <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Course master</h1>
        <p className="mt-1 max-w-3xl text-sm text-foreground-600">The units of each course in the order they are taught, how many sessions each takes, and what must be done first. New cohorts are planned from this.</p>
      </header>
      <label className="block max-w-xl text-sm font-medium text-foreground-700">Course
        <SearchableSelect className={`mt-1 ${input}`} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </SearchableSelect>
      </label>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {orderWarnings.length ? <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><b>Order breaks a prerequisite:</b><ul className="mt-1 list-disc pl-5">{orderWarnings.map((w) => <li key={w}>{w}</li>)}</ul></div> : null}
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-background-100 text-xs uppercase text-foreground-500"><tr><th className="p-3">Order</th><th className="p-3">Unit</th><th className="p-3">Type</th><th className="p-3">Sessions</th><th className="p-3">Must be done first</th></tr></thead>
          <tbody>
            {units.map((u, i) => <tr key={u.id} className="border-t border-background-200 align-top">
              <td className="p-3 whitespace-nowrap"><span className="mr-2 font-semibold tabular-nums">{i + 1}</span>
                <button aria-label={`Move ${u.code} up`} disabled={busy || i === 0} onClick={() => void move(i, -1)} className="rounded border border-background-300 px-2 disabled:opacity-40">↑</button>
                <button aria-label={`Move ${u.code} down`} disabled={busy || i === units.length - 1} onClick={() => void move(i, 1)} className="ml-1 rounded border border-background-300 px-2 disabled:opacity-40">↓</button></td>
              <td className="p-3"><div className="font-semibold">{u.code}</div><div className="text-xs text-foreground-500">{u.name}</div></td>
              <td className="p-3"><SearchableSelect aria-label={`Type of ${u.code}`} className={input} value={u.unit_type ?? "core"} onChange={(e) => void save(u.id, { unit_type: e.target.value as "core" | "elective" }, `${u.code} saved.`)}>
                <option value="core">Core</option><option value="elective">Elective</option></SearchableSelect></td>
              <td className="p-3"><input aria-label={`Sessions for ${u.code}`} type="number" min={1} max={500} className={`${input} w-24`} defaultValue={u.default_sessions ?? ""} placeholder="—"
                onBlur={(e) => { const v = e.target.value ? Number(e.target.value) : null; if (v !== u.default_sessions) void save(u.id, { default_sessions: v }, `${u.code} sessions saved.`); }} /></td>
              <td className="p-3"><div className="flex flex-wrap gap-1">{units.filter((o) => o.id !== u.id).map((o) => {
                const on = (u.prerequisite_ids ?? []).includes(o.id);
                return <button key={o.id} disabled={busy} aria-pressed={on} onClick={() => togglePrereq(u, o.id)}
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${on ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-600"}`}>{o.code}</button>;
              })}</div></td>
            </tr>)}
            {!units.length ? <tr><td colSpan={5} className="p-6 text-center text-foreground-500">This course has no units yet.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
