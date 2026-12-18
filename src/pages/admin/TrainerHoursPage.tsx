import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AdminError, AdminLoading, PageHeader } from "@/pages/admin/components/ui";
import { addShift, trainerHours, trainerHoursDetail, type TrainerHoursDetail, type TrainerHoursFlag, type TrainerHoursRow } from "@/lib/hrmsApi";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const TAG = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold";
const INPUT = "mt-1 block rounded-md border border-background-300 bg-white px-3 py-2 text-sm font-normal";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
// rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
const hrs = (n: number) => `${Number(n).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h`;

function presets() {
  const t = new Date(); const y = t.getFullYear(); const m = t.getMonth();
  const mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const lastMon = new Date(mon); lastMon.setDate(mon.getDate() - 7); const lastSun = new Date(mon); lastSun.setDate(mon.getDate() - 1);
  return [
    { key: "month", label: "This month", from: iso(new Date(y, m, 1)), to: iso(t) },
    { key: "last-month", label: "Last month", from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) },
    // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    { key: "fortnight", label: "Last 14 days", from: iso(new Date(y, m, t.getDate() - 13)), to: iso(t) },
    { key: "week", label: "This week", from: iso(mon), to: iso(t) },
    { key: "last-week", label: "Last week", from: iso(lastMon), to: iso(lastSun) },
  ];
}

function flagText(flags: TrainerHoursFlag[]) {
  const noPunch = flags.filter((f) => f.kind === "class_no_punch").length;
  const noOut = flags.filter((f) => f.kind === "no_punch_out").length;
  return [noPunch ? `${noPunch} class day${noPunch === 1 ? "" : "s"} with no punch` : "", noOut ? `${noOut} day${noOut === 1 ? "" : "s"} with no punch out` : ""].filter(Boolean);
}

function csv(rows: TrainerHoursRow[], from: string, to: string) {
  const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  const lines = [["Trainer", "From", "To", "Days worked", "Class hours delivered", "Classes delivered", "Leave days", "Batches", "Needs checking"].map(q).join(",")];
  for (const r of rows) lines.push([r.name, from, to, r.daysWorked, r.classHours, r.classesDelivered, r.leaveDays,
    // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    r.batches.map((b) => `${b.batch}: ${b.hours} h`).join("; "), flagText(r.flags).join("; ")].map(q).join(","));
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv" }));
  // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  const a = document.createElement("a"); a.href = url; a.download = `trainer-hours-${from}-to-${to}.csv`; a.click(); URL.revokeObjectURL(url);
}

/** HRMS > Trainer hours (owner 2026-12-06): days worked from punch in / out, hours from the classes delivered in each batch. */
export default function TrainerHoursPage() {
  const [params, setParams] = useSearchParams();
  const ranges = useMemo(presets, []);
  const [preset, setPreset] = useState("month");
  const [from, setFrom] = useState(ranges[0].from);
  const [to, setTo] = useState(ranges[0].to);
  const [q, setQ] = useState("");
  const [data, setData] = useState<TrainerHoursRow[] | null>(null);
  const [error, setError] = useState("");
  const open = params.get("open");

  const load = useCallback(async () => {
    try { setError(""); setData(null); setData((await trainerHours(from, to)).rows); }
    // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    catch (e) { setError(e instanceof Error ? e.message : "The trainer hours could not be loaded."); }
  }, [from, to]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const rows = (data ?? []).filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()));
  // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  const total = (k: "daysWorked" | "classHours") => rows.reduce((s, r) => s + Number(r[k]), 0);
  const review = rows.filter((r) => r.flags.length).length;
  const pick = (key: string) => { setPreset(key); const p = ranges.find((x) => x.key === key); if (p) { setFrom(p.from); setTo(p.to); } };
  const setOpen = (id: string | null) => { const n = new URLSearchParams(params); if (id) n.set("open", id); else n.delete("open"); setParams(n, { replace: !id }); };

  return (
    <div>
      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      <PageHeader breadcrumb="HRMS" title="Trainer hours" description="Days worked come from punch in / out. Hours are the class hours each trainer delivered in the batches they teach. For Admin and Payroll." />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">Period
          <SearchableSelect className={INPUT} value={preset} onChange={(e) => pick(e.target.value)}>
            {ranges.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}<option value="custom">Custom dates</option>
          </SearchableSelect></label>
        {preset === "custom" ? <>
          <label className="text-sm font-semibold">From<DatePicker type="date" className={INPUT} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="text-sm font-semibold">To<DatePicker type="date" className={INPUT} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        </> : <p className="pb-2 text-sm text-foreground-600">{day(from)} – {day(to)}</p>}
        <label className="text-sm font-semibold">Search<input className={`${INPUT} w-56`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Trainer name" /></label>
        <button type="button" disabled={!rows.length} onClick={() => csv(rows, from, to)}
          className="ml-auto rounded-md border border-background-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50">
          <i className="ri-download-2-line mr-1" aria-hidden="true" />Export for payroll (CSV)</button>
      </div>

      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      {error ? <AdminError message={error} onRetry={() => void load()} /> : !data ? <AdminLoading label="Loading trainer hours…" variant="table" /> : <>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
          {[["Trainers", String(rows.length)], ["Days worked", String(total("daysWorked"))], ["Class hours delivered", hrs(total("classHours"))], ["Needs checking", String(review)]].map(([a, b]) =>
            <div key={a} className={`rounded-xl border p-3 ${a === "Needs checking" && review ? "border-amber-300 bg-amber-50" : "border-background-200 bg-background-50"}`}>
              <p className="text-xs text-foreground-600">{a}</p><p className="text-xl font-semibold text-foreground-950">{b}</p></div>)}
        </div>
        {!rows.length ? <p className="mt-6 rounded-xl border border-dashed border-background-300 p-6 text-center text-sm text-foreground-600">No trainer has classes or punches in this period.</p> :
          <div className="mt-4 overflow-x-auto rounded-xl border border-background-200">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-background-100 text-left text-xs uppercase text-foreground-600"><tr>
                {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                {["Trainer", "Days worked", "Batches and hours", "Total hours", "Check"].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-background-200">
                {rows.map((r) => <tr key={r.profileId} className="align-top">
                  <td className="px-3 py-2"><button type="button" className="font-semibold text-primary-700 underline" onClick={() => setOpen(r.profileId)}>{r.name}</button>
                    {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                    {r.leaveDays ? <p className="text-xs text-foreground-600">{r.leaveDays} leave day{r.leaveDays === 1 ? "" : "s"}</p> : null}</td>
                  {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                  <td className="px-3 py-2">{r.daysWorked}</td>
                  {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                  <td className="px-3 py-2">{r.batches.length ? r.batches.map((b) => <p key={b.batchId ?? b.batch}>{b.batch} · <b>{hrs(b.hours)}</b> <span className="text-xs text-foreground-500">({b.classes} class{b.classes === 1 ? "" : "es"})</span></p>) : <span className="text-foreground-500">No classes delivered</span>}</td>
                  {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                  <td className="px-3 py-2 text-base font-semibold">{hrs(r.classHours)}</td>
                  <td className="px-3 py-2 text-xs">{r.flags.length ? flagText(r.flags).map((f) => <span key={f} className={`${TAG} mb-1 bg-amber-100 text-amber-900`}><i className="ri-error-warning-line" aria-hidden="true" />{f}</span>)
                    : <span className="text-foreground-500"><i className="ri-check-line" aria-hidden="true" /> OK</span>}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
      </>}
      {open ? <TrainerDrawer profileId={open} from={from} to={to} onClose={() => setOpen(null)} onChanged={() => void load()} /> : null}
    </div>
  );
}

function TrainerDrawer({ profileId, from, to, onClose, onChanged }: { profileId: string; from: string; to: string; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<TrainerHoursDetail | null>(null);
  const [error, setError] = useState("");
  const [fix, setFix] = useState<{ date: string; in: string; out: string; reason: string; onlyOut: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixError, setFixError] = useState("");
  const load = useCallback(async () => {
    // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    try { setError(""); setD(await trainerHoursDetail(profileId, from, to)); } catch (e) { setError(e instanceof Error ? e.message : "The trainer's hours could not be loaded."); }
  }, [profileId, from, to]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const save = async () => {
    if (!fix) return;
    setBusy(true); setFixError("");
    try { await addShift(profileId, fix.date, fix.onlyOut ? null : fix.in, fix.out, fix.reason); setFix(null); await load(); onChanged(); }
    catch (e) { setFixError(e instanceof Error ? e.message : "The punch could not be added."); } finally { setBusy(false); }
  };

  return (
    // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    <Drawer title={d ? d.name : "Trainer hours"} onClose={onClose} testId="trainer-hours-drawer">
      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      {error ? <AdminError message={error} onRetry={() => void load()} compact /> : !d ? <AdminLoading label="Loading…" variant="inline" /> : <div className="space-y-5">
        <p className="text-sm text-foreground-600">{day(from)} – {day(to)}</p>
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
          {[["Days worked", String(d.daysWorked)], ["Class hours delivered", hrs(d.classHours)], ["Leave days", String(d.leaveDays)]].map(([a, b]) =>
            <div key={a} className="rounded-lg bg-background-100 p-2"><p className="text-xs text-foreground-600">{a}</p><p className="font-semibold">{b}</p></div>)}
        </div>
        <section>
          {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
          <h3 className="text-sm font-semibold text-foreground-950">Hours by batch and unit</h3>
          {!d.units.length ? <p className="text-sm text-foreground-600">No classes in this period.</p> :
            <table className="mt-1 w-full text-sm"><tbody className="divide-y divide-background-200">
              {d.units.map((u) => <tr key={`${u.batch}-${u.unit}`}>
                <td className="py-1.5">{u.batch} · {u.unit ?? "—"}{u.unitName ? <span className="block text-xs text-foreground-500">{u.unitName}</span> : null}</td>
                {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                <td className="py-1.5 text-right">{u.delivered} delivered · <b>{hrs(u.hours)}</b>
                  {u.pending ? <span className="block text-xs text-foreground-500">{u.pending} not delivered yet (not counted)</span> : null}</td>
              </tr>)}</tbody></table>}
        </section>
        <section>
          <h3 className="text-sm font-semibold text-foreground-950">Punch in / out, day by day</h3>
          <ul className="mt-1 divide-y divide-background-200 text-sm">
            {d.days.map((x) => {
              const delivered = x.classes.some((c) => c.state === "delivered");
              const open = x.shifts.some((s) => s.open);
              // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): a delivered class with no punch, or a shift with no punch out, needs a check; no configurable value.
              const noPunch = delivered && !x.shifts.length && !x.leave;
              return <li key={x.date} className={`grid grid-cols-[6.5rem_1fr] gap-2 py-2.5 ${noPunch || open ? "bg-amber-50" : ""}`}>
                <p className="font-semibold">{day(x.date)}</p>
                <div className="space-y-1">
                  {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                  {x.shifts.length ? x.shifts.map((s, i) => <p key={i}><i className="ri-time-line text-foreground-500" aria-hidden="true" /> In {s.in} · Out {s.out ?? <b className="text-amber-900">no punch out</b>}{s.out ? <span className="text-foreground-600"> · {hrs(Math.round(s.minutes / 6) / 10)}</span> : null}</p>)
                    : x.leave ? <span className={`${TAG} bg-sky-100 text-sky-900`}>On leave</span> : <p className="text-foreground-500">No punch</p>}
                  {x.classes.map((c) => <p key={c.id} className={c.state === "delivered" ? "text-foreground-700" : "text-foreground-500"}>
                    {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                    <i className="ri-book-open-line" aria-hidden="true" /> {c.unit ?? "Class"} · {c.batch ?? ""} · {c.start}–{c.end} · {c.state === "delivered" ? hrs(c.hours) : c.state === "waiting" ? "being rescheduled" : "not delivered yet"}</p>)}
                  {noPunch || open ? <button type="button" className="rounded-md border border-primary-500 px-2 py-0.5 text-xs font-semibold text-primary-700"
                    onClick={() => { setFixError(""); setFix({ date: x.date, in: x.classes[0]?.start ?? "09:00", out: x.classes[x.classes.length - 1]?.end ?? "17:00", reason: "", onlyOut: open }); }}>
                    {open ? "Add punch out" : "Add punch"}</button> : null}
                  {fix?.date === x.date ? <div className="mt-2 space-y-2 rounded-lg border border-background-200 bg-white p-3">
                    <div className="flex flex-wrap gap-3">
                      {!fix.onlyOut ? <label className="text-xs font-semibold">Punch in<DatePicker type="time" className={INPUT} value={fix.in} onChange={(e) => setFix({ ...fix, in: e.target.value })} /></label> : null}
                      <label className="text-xs font-semibold">Punch out<DatePicker type="time" className={INPUT} value={fix.out} onChange={(e) => setFix({ ...fix, out: e.target.value })} /></label>
                    </div>
                    {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
                    <label className="block text-xs font-semibold">Reason<input className={`${INPUT} w-full`} value={fix.reason} maxLength={500} placeholder="e.g. Forgot to punch, confirmed by the trainer" onChange={(e) => setFix({ ...fix, reason: e.target.value })} /></label>
                    {fixError ? <p className="text-xs font-semibold text-red-700" role="alert">{fixError}</p> : null}
                    <div className="flex justify-end gap-2">
                      <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold" onClick={() => setFix(null)}>Cancel</button>
                      <button type="button" disabled={busy || !fix.reason.trim() || !fix.out || (!fix.onlyOut && !fix.in)} onClick={() => void save()}
                        className="rounded-md bg-primary-500 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
                    </div>
                  </div> : null}
                </div>
              </li>;
            })}
            {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
            {!d.days.length ? <li className="py-3 text-foreground-600">No punches or classes in this period.</li> : null}
          </ul>
        </section>
      </div>}
    </Drawer>
  );
}
