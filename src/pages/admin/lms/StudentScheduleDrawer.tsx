// STUDENT-UNIT-SCHEDULE (owner, 2026-12-10: "when you click on the student, a drawer should display his unit calendar; inside the unit start date
// and end date show his day-wise schedule of classes too"): the student's units in order (student_timeline: PreReq, Regular, Catch-up, waiting),
// each with its start and end date, and under it every class of that unit for this student, day by day, with time, trainer and room
// (class_sessions_read by the student's unit places, batch_allocations). The current unit opens by itself. Read only.
// rule-policy: technical student-unit-schedule 2026-12-10 owner (STUDENT-UNIT-SCHEDULE): read-only display of the student's units and classes; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type StaffOption } from "@/pages/admin/lib/rto";
import { toMin } from "@/pages/admin/lib/weekClasses";
import { StudentBatches } from "@/pages/admin/lms/ChangeBatch";
import { useToast } from "@/pages/admin/components/toastContext";
import { InheritSign } from "@/components/ui/InheritSign";
import { useInheritSigns } from "@/components/ui/inheritSigns";

type Item = { kind: "prereq" | "regular" | "catch_up" | "waiting"; unitId?: string; code?: string; name?: string; start: string | null; end: string | null;
  batch?: string; status?: string; done?: boolean; label?: string; note?: string };
type ClassRow = { id: string; unit_batch_id: string | null; unit_id: string | null; session_date: string; start_time: string; end_time: string;
  room_id: string | null; trainer_id: string | null; soft: boolean; status: string };

const clock = (t: string) => { const m = toMin(t.slice(0, 5)); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const month = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
const hoursOf = (c: ClassRow) => (toMin(c.end_time.slice(0, 5)) - toMin(c.start_time.slice(0, 5))) / 60;
// HOURS-ROUNDED (owner 2026-12-10: "fix the 3 cohort issues"): hours show at most 2 decimals (1h20 = 1.33 h, not 1.3333).
const hText = (n: number) => String(Math.round(n * 100) / 100);
const TAG: Record<Item["kind"], { label: string; tone: string }> = {
  prereq: { label: "PreReq", tone: "bg-violet-100 text-violet-900" },
  regular: { label: "Regular", tone: "bg-primary-100 text-primary-900" },
  catch_up: { label: "Catch-up", tone: "bg-sky-100 text-sky-900" },
  waiting: { label: "Waiting", tone: "bg-amber-100 text-amber-950" },
};

export default function StudentScheduleDrawer({ enrolmentId, studentId, name, number, onClose, onChanged }: {
  enrolmentId: string; studentId: string; name: string; number: string | null; onClose: () => void; onChanged?: () => void;
}) {
  // INHERIT-SIGNS: each unit's dates follow the batch week / PreReq run, or are changed here / kept (staff screen)
  const signs = useInheritSigns({ enrolment: enrolmentId });
  const { push } = useToast();
  const [items, setItems] = useState<Item[] | null>(null);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [unitOfPlace, setUnitOfPlace] = useState<Record<string, string>>({});
  const [rooms, setRooms] = useState<Record<string, string>>({});
  const [staff, setStaff] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [tl, al] = await Promise.all([
        supabase.rpc("student_timeline", { p_enrolment: enrolmentId }),
        supabase.from("batch_allocations").select("batch_id").eq("enrolment_id", enrolmentId).in("allocation_status", ["active", "suspended", "completed"]),
      ]);
      if (!live) return;
      if (tl.error) { setError(tl.error.message); setItems([]); return; }
      const list = (((tl.data as { items?: Item[] } | null)?.items) ?? []).slice().sort((a, b) => (a.start ?? "9999").localeCompare(b.start ?? "9999"));
      const places = [...new Set(((al.data ?? []) as { batch_id: string }[]).map((x) => x.batch_id))];
      const [ub, cs, rm, st] = await Promise.all([
        places.length ? supabase.from("intake_batch_units").select("id, unit_id").in("id", places) : Promise.resolve({ data: [] }),
        places.length ? supabase.rpc("class_sessions_read", { p_unit_batches: places }) : Promise.resolve({ data: [] }),
        supabase.from("classrooms").select("id, name"),
        rto<StaffOption[]>("staff_list").catch(() => [] as StaffOption[]),
      ]);
      if (!live) return;
      setUnitOfPlace(Object.fromEntries(((ub.data ?? []) as { id: string; unit_id: string }[]).map((x) => [x.id, String(x.unit_id)])));
      setClasses(((cs.data ?? []) as ClassRow[]).filter((c) => !c.soft));
      setRooms(Object.fromEntries(((rm.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name])));
      setStaff(Object.fromEntries(st.map((x) => [x.id, x.name])));
      // the unit running today opens by itself (else the next one)
      const now = today();
      const cur = list.findIndex((x) => x.start && x.end && x.start <= now && now <= x.end);
      const next = cur >= 0 ? cur : list.findIndex((x) => (x.start ?? "") >= now);
      if (next >= 0) setOpen({ [next]: true });
      setItems(list);
    })();
    return () => { live = false; };
  }, [enrolmentId, reload]);

  // the classes of each unit: that unit's places, inside the unit's start and end dates
  const classesOf = useMemo(() => (it: Item) => classes.filter((c) => {
    const unit = (c.unit_batch_id && unitOfPlace[c.unit_batch_id]) || c.unit_id || "";
    return !!it.unitId && unit === String(it.unitId) && (!it.start || c.session_date >= it.start) && (!it.end || c.session_date <= it.end);
  }), [classes, unitOfPlace]);
  const now = today();
  // rule-policy: technical schedule-count-in-units 2026-12-10 owner (SCHEDULE-COUNT-IN-UNITS): display count only; no configurable value.
  // SCHEDULE-COUNT-IN-UNITS (owner 2026-12-10): the header counts the classes shown under the units (inside each unit's start and end dates), once each.
  const total = useMemo(() => { const seen = new Map<string, ClassRow>(); for (const it of items ?? []) for (const c of classesOf(it)) if (c.status !== "cancelled") seen.set(c.id, c); return [...seen.values()]; }, [items, classesOf]);
  const left = total.filter((c) => c.session_date >= now);

  return <Drawer title={<span>{name}{number ? <span className="ml-2 text-sm font-normal text-foreground-500">{number}</span> : null}</span>} onClose={onClose} testId="student-schedule-drawer">
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
    {items === null ? <LoadingState variant="panel" rows={4} label="Loading the student's units and classes" /> : <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm">
        {/* // rule-policy: technical hours-rounded 2026-12-10 owner (HOURS-ROUNDED): display rounding only; no configurable value. */}
        <span><b>{items.filter((x) => x.kind !== "waiting").length}</b> units · <b>{total.length}</b> classes ({hText(total.reduce((n, c) => n + hoursOf(c), 0))} h) · <b>{left.length}</b> still to come</span>
        <Link to={`/admin/students/${studentId}`} className="text-xs font-semibold text-primary-700 hover:underline">Open the student&rsquo;s record</Link>
      </div>
      {/* // rule-policy: technical assign-change-batch 2026-12-11 owner (ASSIGN-CHANGE-BATCH): the student's batches with Change batch in the drawer; the server checks it. No configurable value. */}
      <StudentBatches enrolmentId={enrolmentId} studentName={name} onChanged={() => { setReload((n) => n + 1); onChanged?.(); }} onMoved={(m) => { push(m); onClose(); }} />
      {!items.length ? <p className="text-sm text-foreground-600">No units are placed for this student yet.</p> : null}
      <ol className="space-y-2" data-testid="student-schedule-units">
        {items.map((it, k) => {
          const list = classesOf(it);
          const state = it.done ? "Done" : it.start && it.end && it.start <= now && now <= it.end ? "Now" : it.end && it.end < now ? "Finished" : "Upcoming";
          const tone = state === "Now" ? "border-primary-400 bg-primary-50/40" : state === "Done" || state === "Finished" ? "border-background-200 bg-background-50" : "border-background-200 bg-white";
          if (it.kind === "waiting") return <li key={k} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
            <p className="font-semibold text-amber-950"><i className="ri-hourglass-line mr-1" aria-hidden="true" />{it.label ?? "Waiting"} · {fmt(it.start)}{it.end ? ` – ${fmt(it.end)}` : ""}</p>
            {it.note ? <p className="text-xs text-amber-900">{it.note}</p> : null}</li>;
          const months = [...new Set(list.map((c) => c.session_date.slice(0, 7)))];
          return <li key={k} className={`rounded-lg border ${tone}`} data-testid="student-schedule-unit">
            <button type="button" onClick={() => setOpen((m) => ({ ...m, [k]: !m[k] }))} aria-expanded={!!open[k]} className="flex w-full items-start gap-2 px-3 py-2 text-left">
              <i className={`${open[k] ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} mt-0.5 text-foreground-500`} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${TAG[it.kind].tone}`}>{TAG[it.kind].label}</span>
                  <b className="text-sm text-foreground-950">{it.code}</b>
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${state === "Now" ? "bg-primary-600 text-white" : state === "Done" ? "bg-emerald-100 text-emerald-800" : "bg-background-200 text-foreground-700"}`}>{state}</span>
                </span>
                <span className="block truncate text-xs text-foreground-700" title={it.name}>{it.name}</span>
                <span className="block text-xs text-foreground-600"><i className="ri-calendar-line mr-0.5" aria-hidden="true" />{fmt(it.start)} – {fmt(it.end)}<InheritSign sign={it.unitId ? signs[String(it.unitId)] : null} />{it.batch ? ` · ${it.batch}` : ""} · {list.filter((c) => c.status !== "cancelled").length} classes</span>
              </span>
            </button>
            {open[k] ? <div className="border-t border-background-200 px-3 py-2" data-testid="student-schedule-days">
              {!list.length ? <p className="text-xs text-foreground-500">No classes booked between {fmt(it.start)} and {fmt(it.end)}.</p>
                : months.map((m) => <div key={m} className="mb-2 last:mb-0">
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-foreground-500">{month(`${m}-01`)}</p>
                  <ul className="divide-y divide-background-100 rounded-md border border-background-200 bg-white text-xs">
                    {list.filter((c) => c.session_date.startsWith(m)).map((c) => {
                      const past = c.session_date < now, off = c.status === "cancelled";
                      return <li key={c.id} className={`grid grid-cols-[7.5rem_6.5rem_1fr] items-center gap-2 px-2 py-1.5 ${past ? "text-foreground-500" : "text-foreground-900"} ${c.session_date === now ? "bg-primary-50" : ""}`}>
                        <span className={`font-semibold ${off ? "line-through" : ""}`}>{day(c.session_date)}</span>
                        <span className={off ? "line-through" : ""}>{clock(c.start_time)}–{clock(c.end_time)}</span>
                        <span className="min-w-0 truncate" title={`${staff[c.trainer_id ?? ""] ?? "No trainer"} · ${rooms[c.room_id ?? ""] ?? "No room"}`}>
                          {off ? <span className="font-semibold text-red-700">Cancelled · </span> : null}
                          <i className="ri-user-star-line mr-0.5" aria-hidden="true" />{staff[c.trainer_id ?? ""] ?? "No trainer"} · <i className="ri-door-open-line mr-0.5" aria-hidden="true" />{rooms[c.room_id ?? ""] ?? "No room"}</span>
                      </li>;
                    })}
                  </ul>
                </div>)}
            </div> : null}
          </li>;
        })}
      </ol>
    </div>}
  </Drawer>;
}
