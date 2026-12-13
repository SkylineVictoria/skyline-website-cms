// PREREQ-START-EDIT (owner 2026-12-13: "allow prereq date to be changed from here by allowing edit date and show day off and vacation days,
// make it proper view so it's properly shown to admin and he can change"). One PreReq run (the one before a Regular unit start) in a drawer:
// a day-by-day calendar (its class days with hours and unit, weekends, weekdays without a PreReq class, public holidays, term breaks, the
// unit start), the automatic run and the chosen one, and for an Admin / RTO Manager a start day to pick (a tap on a class day or the date
// box), checked live by prereq_run_start_check and saved with a reason by prereq_run_start_set ("Back to automatic" removes the choice).
// rule-policy: technical prereq-start-edit 2026-12-13 owner (PREREQ-START-EDIT): every check is server-side (prereq_run_start_check); no configurable value.
import { useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";

interface Day { date: string; classDay: boolean; hours: number | null; codes: string | null; auto: boolean; holiday: string | null; break: string | null; unitStart: boolean; prevStart: boolean; past: boolean }
interface Run { start: string | null; end: string | null; hours: number; classDays: number }
interface Check {
  ok: boolean; problems: string[]; unitStart: string; previousStart: string | null; lastDay: string; today: string; tried: string | null;
  run: Run; auto: Run; chosen: { start: string; reason: string; at: string; by: string | null } | null; canChange: boolean; days: Day[];
}

const dayDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(",", "");
const monthName = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
const isoDow = (d: string) => { const w = new Date(d + "T00:00:00Z").getUTCDay(); return w === 0 ? 7 : w; };
const hrs = (n: number | null | undefined) => (n == null ? "" : `${Math.round(n * 10) / 10} h`);

export default function PrereqStartDrawer({ courseId, side, unitStart, onClose, onSaved }: {
  courseId: string; side: "coe" | "voe"; unitStart: string; onClose: () => void; onSaved: () => void;
}) {
  const [tried, setTried] = useState<string | null>(null);
  const [data, setData] = useState<Check | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    let live = true;
    setLoadError("");
    const t = window.setTimeout(() => {
      void supabase.rpc("prereq_run_start_check", { p_course: courseId, p_side: side, p_unit_start: unitStart, p_new: tried }).then(({ data: d, error }) => {
        if (!live) return;
        if (error) { setLoadError(error.message); return; }
        setData(d as Check);
      });
    }, tried ? 250 : 0);
    return () => { live = false; window.clearTimeout(t); };
  }, [courseId, side, unitStart, tried]);

  const chosen = data?.chosen?.start ?? null;
  const shown = tried ?? chosen ?? data?.auto.start ?? null;
  const changed = !!data && tried != null && tried !== (chosen ?? data.auto.start);
  const months = useMemo(() => {
    const out: { name: string; cells: (Day | null)[] }[] = [];
    for (const d of data?.days ?? []) {
      const name = monthName(d.date);
      let m = out[out.length - 1];
      if (!m || m.name !== name) { m = { name, cells: Array(isoDow(d.date) - 1).fill(null) }; out.push(m); }
      m.cells.push(d);
    }
    return out;
  }, [data]);
  const offList = useMemo(() => {
    const out: string[] = []; const seen = new Set<string>();
    for (const d of data?.days ?? []) {
      if (d.break && !seen.has(d.break)) { seen.add(d.break); const all = (data?.days ?? []).filter((x) => x.break === d.break); out.push(`${d.break}: ${dayDate(all[0].date)} – ${dayDate(all[all.length - 1].date)}`); }
      if (d.holiday && !d.break && isoDow(d.date) <= 5) out.push(`${d.holiday}: ${dayDate(d.date)}`);
    }
    return out;
  }, [data]);
  const canPick = (d: Day) => !!data?.canChange && d.classDay && !d.holiday && !d.break && !d.past && d.date < unitStart;

  const save = async (day: string | null) => {
    setSaving(true); setSaveError(""); setSaved("");
    const { data: d, error } = await supabase.rpc("prereq_run_start_set", { p_course: courseId, p_side: side, p_unit_start: unitStart, p_new: day, p_reason: reason.trim() });
    setSaving(false);
    if (error) { setSaveError(error.message); return; }
    setData(d as Check); setTried(null); setReason("");
    setSaved(day ? `Saved: the PreReq starts on ${dayDate(day)}.` : "Saved: the PreReq is automatic again.");
    onSaved();
  };

  const cellClass = (d: Day) => {
    const inRun = d.hours != null && d.hours > 0;
    if (d.unitStart) return "bg-primary-600 text-white ring-2 ring-primary-700";
    if (d.holiday) return "bg-red-100 text-red-800 ring-1 ring-red-300";
    if (d.break) return "bg-amber-100 text-amber-900 ring-1 ring-amber-300";
    if (inRun) return "bg-green-600 text-white" + (d.date === shown ? " ring-2 ring-green-900" : "");
    if (isoDow(d.date) >= 6) return "bg-background-200 text-foreground-500";
    if (!d.classDay) return "bg-background-100 text-foreground-400";
    return "bg-white text-foreground-800 ring-1 ring-background-200";
  };

  const title = `PreReq before ${dayDate(unitStart)}`;
  return <Drawer title={title} onClose={onClose} width="wide" testId="prereq-start-drawer" layer="z-[85]">
    {loadError && !data ? <p role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{loadError}</p>
      : !data ? <LoadingState variant="spinner" label="Laying the PreReq run" tips={["Counting the PreReq hours…", "Marking holidays and term breaks…", "Drawing the calendar…"]} />
      : <div className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-background-200 bg-white p-3" data-testid="prereq-start-auto">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Automatic run</p>
            <p className="text-sm font-semibold text-foreground-900">{data.auto.start && data.auto.end ? `${dayDate(data.auto.start)} → ${dayDate(data.auto.end)}` : "No room"}</p>
            <p className="text-xs text-foreground-600">Ends right before the unit start · {hrs(data.auto.hours)} over {data.auto.classDays} class days</p>
          </div>
          <div className="rounded-xl border border-background-200 bg-white p-3" data-testid="prereq-start-chosen">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Chosen by hand</p>
            {data.chosen ? <>
              <p className="text-sm font-semibold text-foreground-900">Starts {dayDate(data.chosen.start)}</p>
              <p className="text-xs text-foreground-600">{data.chosen.reason}{data.chosen.by ? ` · ${data.chosen.by}` : ""} · {new Date(data.chosen.at).toLocaleDateString("en-AU")}</p>
            </> : <p className="text-sm text-foreground-600">Not set: the run is automatic</p>}
          </div>
          <div className={"rounded-xl border p-3 " + (data.ok ? "border-green-200 bg-green-50" : "border-red-200 bg-red-50")} data-testid="prereq-start-shown">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{tried ? "With the day you picked" : "Now"}</p>
            <p className="text-sm font-semibold text-foreground-900">{data.run.start && data.run.end ? `${dayDate(data.run.start)} → ${dayDate(data.run.end)}` : "No room"}</p>
            <p className="text-xs text-foreground-700">{hrs(data.run.hours)} over {data.run.classDays} class days · unit starts {dayDate(unitStart)}</p>
          </div>
        </div>

        {data.problems.length ? <ul role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="prereq-start-problems">
          {data.problems.map((p, i) => <li key={i}>{p}</li>)}</ul> : null}

        <section className="rounded-xl border border-background-200 bg-white" aria-label="PreReq calendar">
          <div className="flex flex-wrap gap-x-3 gap-y-1.5 border-b border-background-200 px-3 py-2 text-[11px] text-foreground-700" data-testid="prereq-start-legend">
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded bg-green-600" />PreReq class</span>
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded border-2 border-dashed border-green-600" />Automatic run</span>
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded bg-red-100 ring-1 ring-red-300" />Public holiday</span>
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded bg-amber-100 ring-1 ring-amber-300" />Term break</span>
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded bg-background-200" />Weekend</span>
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded bg-background-100" />No PreReq class</span>
            <span className="inline-flex items-center gap-1"><i className="h-3 w-3 rounded bg-primary-600" />Unit start</span>
          </div>
          {data.canChange ? <p className="px-3 pt-2 text-xs text-foreground-600">Tap a class day to start the PreReq there.</p> : null}
          <div className="grid gap-4 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {months.map((m) => <div key={m.name}>
              <p className="mb-1 text-xs font-semibold text-foreground-800">{m.name}</p>
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-foreground-500">{["M", "T", "W", "T", "F", "S", "S"].map((w, i) => <span key={i}>{w}</span>)}</div>
              <div className="mt-0.5 grid grid-cols-7 gap-1">
                {m.cells.map((d, i) => d == null ? <span key={`b${i}`} /> : <button key={d.date} type="button" disabled={!canPick(d)} onClick={() => { setTried(d.date); setSaved(""); setSaveError(""); }}
                  title={[dayDate(d.date), d.holiday, d.break, d.hours ? `${hrs(d.hours)} ${d.codes ?? ""}` : null, d.unitStart ? "Unit start" : null, d.prevStart ? "Previous unit start" : null].filter(Boolean).join(" · ")}
                  aria-label={[dayDate(d.date), d.holiday, d.break, d.hours ? `PreReq ${hrs(d.hours)}` : null, d.unitStart ? "unit start" : null].filter(Boolean).join(", ")}
                  data-testid={`prereq-start-day-${d.date}`}
                  className={"relative flex min-h-10 flex-col items-center justify-center rounded-md text-xs font-semibold leading-tight disabled:cursor-default "
                    + cellClass(d) + (d.auto && !(d.hours && d.hours > 0) && !d.holiday && !d.break && d.classDay ? " outline-dashed outline-2 outline-green-600" : "")
                    + (d.past ? " opacity-50" : "") + (canPick(d) ? " hover:ring-2 hover:ring-primary-500" : "")}>
                  <span>{Number(d.date.slice(8))}</span>
                  {d.hours ? <span className="text-[9px] font-medium">{hrs(d.hours)}</span> : d.holiday ? <span className="text-[9px] font-medium">Hol</span> : d.break ? <span className="text-[9px] font-medium">Break</span> : d.unitStart ? <span className="text-[9px] font-medium">Start</span> : null}
                </button>)}
              </div>
            </div>)}
          </div>
          {offList.length ? <div className="border-t border-background-200 px-3 py-2 text-xs text-foreground-700" data-testid="prereq-start-days-off">
            <p className="font-semibold text-foreground-800">Days off in this view</p>
            <ul className="mt-0.5 list-disc pl-4">{offList.map((t) => <li key={t}>{t}</li>)}</ul>
          </div> : null}
        </section>

        <section className="space-y-2 rounded-xl border border-background-200 bg-white p-3" aria-label="Change the PreReq start">
          <p className="text-sm font-semibold text-foreground-900">Change the start</p>
          {!data.canChange ? <p className="text-xs text-foreground-600" data-testid="prereq-start-readonly">Only an Admin or RTO Manager can change PreReq dates.</p> : null}
          <label className="block text-xs font-semibold text-foreground-700">PreReq starts on
            <input type="date" disabled={!data.canChange} value={shown ?? ""} max={data.lastDay} min={data.today}
              onChange={(e) => { setTried(e.target.value || null); setSaved(""); setSaveError(""); }}
              className="mt-1 block min-h-10 w-full max-w-xs rounded-lg border border-background-300 bg-white px-2 text-sm disabled:bg-background-100" data-testid="prereq-start-date" />
          </label>
          <label className="block text-xs font-semibold text-foreground-700">Reason
            <textarea disabled={!data.canChange} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Why the PreReq moves (kept in the audit log)"
              className="mt-1 block w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm disabled:bg-background-100" data-testid="prereq-start-reason" />
          </label>
          {saveError ? <p role="alert" className="text-sm font-semibold text-red-700">{saveError}</p> : null}
          {saved ? <p className="text-sm font-semibold text-green-800" data-testid="prereq-start-saved">{saved}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!data.canChange || !changed || !data.ok || reason.trim().length < 3 || saving} onClick={() => void save(tried)}
              className="min-h-10 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50" data-testid="prereq-start-save">
              {saving ? "Saving…" : "Save this start"}</button>
            {data.chosen ? <button type="button" disabled={!data.canChange || reason.trim().length < 3 || saving} onClick={() => void save(null)}
              className="min-h-10 rounded-lg border border-background-300 bg-white px-4 text-sm font-semibold text-foreground-800 disabled:cursor-not-allowed disabled:opacity-50" data-testid="prereq-start-auto-back">
              Back to automatic</button> : null}
            {tried ? <button type="button" onClick={() => { setTried(null); setSaveError(""); }} className="min-h-10 rounded-lg px-3 text-sm font-semibold text-foreground-700 hover:bg-background-100">Undo pick</button> : null}
          </div>
          {data.canChange && changed && data.ok && reason.trim().length < 3 ? <p className="text-xs text-foreground-500">Give a reason to save.</p> : null}
        </section>
      </div>}
  </Drawer>;
}
