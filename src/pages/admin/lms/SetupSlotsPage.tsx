import { useCallback, useEffect, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";

interface Slot { id: string; name: string; days_of_week: number[]; start_time: string; end_time: string; location_id: string | null; room_id: string | null; is_active: boolean }
type Draft = Omit<Slot, "id"> & { id: string | null };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const empty: Draft = { id: null, name: "", days_of_week: [1, 3], start_time: "09:00", end_time: "15:00", location_id: null, room_id: null, is_active: true };

/** Setup › Master timetable (LMS-RESTRUCTURE phase 1): the weekly time slots a cohort can run in (days, times, campus, room). A cohort picks a slot
 * and its class dates are generated on the slot's days (phase 2). Every change is written to the audit log by the database. */
export default function SetupSlotsPage() {
  const [rows, setRows] = useState<Slot[]>([]);
  const [rooms, setRooms] = useState<{ id: string; name: string; location_id: string | null }[]>([]);
  const [campuses, setCampuses] = useState<{ id: string; name: string }[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const [s, r, l] = await Promise.all([
      supabase.from("timetable_slots").select("id, name, days_of_week, start_time, end_time, location_id, room_id, is_active").order("name"),
      supabase.from("classrooms").select("id, name, location_id").eq("is_active", true).order("sort").order("name"),
      supabase.from("locations").select("id, name").eq("is_active", true).order("sort"),
    ]);
    if (s.error) { setError(/timetable_slots/.test(s.error.message) ? "The master timetable needs a database update that is not applied yet." : s.error.message); return; }
    setRows((s.data ?? []) as Slot[]); setRooms((r.data ?? []) as typeof rooms); setCampuses((l.data ?? []) as typeof campuses);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const problem = !draft ? "" : !draft.name.trim() ? "Enter a name." : !draft.days_of_week.length ? "Choose at least one day."
    : draft.end_time <= draft.start_time ? "The end time must be after the start time." : "";
  const save = async () => {
    if (!draft || problem) return;
    setBusy(true); setError(""); setNotice("");
    const values = { name: draft.name.trim(), days_of_week: [...draft.days_of_week].sort(), start_time: draft.start_time, end_time: draft.end_time,
      location_id: draft.location_id, room_id: draft.room_id, is_active: draft.is_active };
    const { error: e } = draft.id ? await supabase.from("timetable_slots").update(values).eq("id", draft.id) : await supabase.from("timetable_slots").insert(values);
    setBusy(false);
    if (e) { setError(e.message); return; }
    setNotice(draft.id ? "Slot saved." : "Slot added."); setDraft(null); await load();
  };
  const remove = async (s: Slot) => {
    if (!window.confirm(`Delete the slot "${s.name}"?`)) return;
    const { error: e } = await supabase.from("timetable_slots").delete().eq("id", s.id);
    if (e) { setError(e.message); return; }
    setNotice("Slot deleted."); await load();
  };
  const name = (list: { id: string; name: string }[], id: string | null, none: string) => (id ? list.find((x) => x.id === id)?.name ?? "—" : none);

  return (
    <div className="mx-auto max-w-[1100px] space-y-5 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Setup</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Master timetable</h1>
          <p className="mt-1 max-w-3xl text-sm text-foreground-600">The weekly time slots classes run in. A new cohort picks one slot, and its class dates are worked out on that slot's days. The unit calendars for CoE and VoE are under Course calendar.</p></div>
        {!draft ? <button onClick={() => { setDraft({ ...empty }); setNotice(""); }} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50">Add slot</button> : null}
      </header>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {draft ? <section aria-label={draft.id ? "Edit slot" : "Add slot"} className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-4">
        <label className="block text-sm font-medium text-foreground-700">Name<input id="slot-name" className={`${input} mt-1`} maxLength={80} placeholder="e.g. Mon and Wed day" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <fieldset><legend className="text-sm font-medium text-foreground-700">Days</legend><div className="mt-1 flex flex-wrap gap-1">{DAYS.map((d, i) => {
          const n = i + 1; const on = draft.days_of_week.includes(n);
          return <button key={d} type="button" aria-pressed={on} onClick={() => setDraft({ ...draft, days_of_week: on ? draft.days_of_week.filter((x) => x !== n) : [...draft.days_of_week, n] })}
            className={`rounded-md border px-3 py-1.5 text-sm font-semibold ${on ? "border-primary-500 bg-primary-500 text-background-50" : "border-background-300 bg-background-50 text-foreground-700"}`}>{d}</button>;
        })}</div></fieldset>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-sm font-medium text-foreground-700">Starts<input id="slot-start" type="time" className={`${input} mt-1`} value={draft.start_time.slice(0, 5)} onChange={(e) => setDraft({ ...draft, start_time: e.target.value })} /></label>
          <label className="text-sm font-medium text-foreground-700">Ends<input id="slot-end" type="time" className={`${input} mt-1`} value={draft.end_time.slice(0, 5)} onChange={(e) => setDraft({ ...draft, end_time: e.target.value })} /></label>
          <label className="text-sm font-medium text-foreground-700">Campus<SearchableSelect className={`${input} mt-1`} value={draft.location_id ?? ""} onChange={(e) => setDraft({ ...draft, location_id: e.target.value || null })}>
            <option value="">Any campus</option>{campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SearchableSelect></label>
          <label className="text-sm font-medium text-foreground-700">Room<SearchableSelect className={`${input} mt-1`} value={draft.room_id ?? ""} onChange={(e) => setDraft({ ...draft, room_id: e.target.value || null })}>
            <option value="">No fixed room</option>{rooms.filter((r) => !draft.location_id || r.location_id === draft.location_id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SearchableSelect></label>
        </div>
        <label className="flex items-center gap-2 text-sm text-foreground-700"><input id="slot-active" type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />In use (new cohorts can pick it)</label>
        {problem ? <p className="text-sm text-amber-800">{problem}</p> : null}
        <div className="flex gap-2"><button disabled={busy || !!problem} onClick={() => void save()} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 disabled:opacity-50">Save</button>
          <button onClick={() => setDraft(null)} className="rounded-md border border-background-300 px-4 py-2 text-sm font-semibold">Cancel</button></div>
      </section> : null}
      <div className="overflow-x-auto rounded-xl border border-background-200 bg-background-50">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-background-100 text-xs uppercase text-foreground-500"><tr><th className="p-3">Slot</th><th className="p-3">Days</th><th className="p-3">Time</th><th className="p-3">Campus</th><th className="p-3">Room</th><th className="p-3" /></tr></thead>
          <tbody>
            {rows.map((s) => <tr key={s.id} className={`border-t border-background-200 ${s.is_active ? "" : "text-foreground-400"}`}>
              <td className="p-3 font-semibold">{s.name}{s.is_active ? null : <span className="ml-2 text-xs font-normal">(not in use)</span>}</td>
              <td className="p-3">{s.days_of_week.map((d) => DAYS[d - 1]).join(", ")}</td>
              <td className="p-3 tabular-nums">{s.start_time.slice(0, 5)}–{s.end_time.slice(0, 5)}</td>
              <td className="p-3">{name(campuses, s.location_id, "Any")}</td>
              <td className="p-3">{name(rooms, s.room_id, "—")}</td>
              <td className="p-3 text-right whitespace-nowrap"><button className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => { setDraft({ ...s }); setNotice(""); }}>Edit</button>
                <button className="ml-3 text-xs font-semibold text-red-700 hover:underline" onClick={() => void remove(s)}>Delete</button></td>
            </tr>)}
            {!rows.length ? <tr><td colSpan={6} className="p-6 text-center text-foreground-500">No slots yet. Add the weekly times your classes run in.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
