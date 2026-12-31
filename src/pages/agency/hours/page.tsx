// MY-HOURS (owner, 2026-12-06: "Hours delivered should be the same as admin for staff and student based on what they can do"; "the student
// can see the class as rescheduled in a proper view, so the student knows the class is rescheduled"). The student's own units, read only,
// laid out as the admin's Hours delivered: each unit's hours delivered against the RTO hours, and its class days: delivered (greyed),
// upcoming, rescheduled (the old time struck through, the new time and why), or waiting for a new time. Data: portal_my_delivery.
// rule-policy: technical my-hours 2026-12-06 owner (MY-HOURS): the student's own units and classes, read only; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { PageHeading, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { institutionToday } from "@/lib/timeZone";

interface Cls { id: string; date: string; start: string; end: string; hours: number; trainer: string | null; room: string | null; online: boolean;
  // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
  state: "delivered" | "upcoming" | "in_class" | "waiting" | "replaced"; movedFrom: { date: string; start: string; end: string; reason: string | null } | null }
interface Unit { unitBatchId: string; code: string; name: string; start: string | null; end: string | null; needed: number | null; delivered: number; classes: Cls[] }

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const h = (n: number | null | undefined) => `${Math.round(Number(n ?? 0) * 100) / 100} h`;
const tag = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold";

function ClassRow({ c }: { c: Cls }) {
  const moved = c.movedFrom && c.state !== "replaced";
  return <li className={`flex flex-wrap items-start justify-between gap-2 py-2.5 ${c.state === "delivered" ? "text-foreground-500" : ""}`}>
    <div className="min-w-0">
      <p className={`font-semibold ${c.state === "delivered" ? "text-foreground-500" : "text-foreground-950"}`}>{day(c.date)} · {c.start}–{c.end}</p>
      {moved ? <p className="text-sm text-amber-900">Moved from <span className="line-through">{day(c.movedFrom!.date)} {c.movedFrom!.start}–{c.movedFrom!.end}</span>
        {c.movedFrom!.reason ? ` · ${c.movedFrom!.reason}` : ""}</p> : null}
      {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value. */}
      <p className="text-xs text-foreground-600">{[h(c.hours), c.trainer ? `Trainer: ${c.trainer}` : "", c.online ? "Online" : c.room ? `Room: ${c.room}` : ""].filter(Boolean).join(" · ")}</p>
    </div>
    {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value. */}
    {c.state === "waiting" ? <span className={`${tag} bg-amber-100 text-amber-900`}><i className="ri-time-line" aria-hidden="true" />Being rescheduled · new time to come</span>
      : c.state === "replaced" ? <span className={`${tag} bg-background-100 text-foreground-600`}>Replaced by longer classes</span>
      // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
      : moved && c.state !== "delivered" ? <span className={`${tag} bg-amber-100 text-amber-900`}><i className="ri-calendar-event-line" aria-hidden="true" />Rescheduled</span>
      : c.state === "delivered" ? <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground-400"><i className="ri-check-line" aria-hidden="true" />Delivered</span>
      : c.state === "in_class" ? <span className={`${tag} bg-primary-100 text-primary-900`}>In class now</span>
      // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
      : <span className={`${tag} bg-background-100 text-foreground-700`}>Upcoming</span>}
  </li>;
}

export default function MyHoursPage() {
  const [units, setUnits] = useState<Unit[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string>("");
  const dataVersion = useDataVersion();
  useEffect(() => {
    void supabase.rpc("portal_my_delivery").then(({ data, error: e }) => {
      if (e) { setError(e.message); setUnits([]); return; }
      const list = (data as Unit[]) ?? [];
      setUnits(list);
      const today = institutionToday();
      setOpen((old) => old && list.some((u) => u.unitBatchId === old) ? old : (list.find((u) => (u.start ?? "") <= today && (u.end ?? "9999") >= today) ?? list[0])?.unitBatchId ?? "");
    });
  }, [dataVersion]);
  const changes = useMemo(() => (units ?? []).flatMap((u) => u.classes.filter((c) => (c.movedFrom && c.state !== "delivered" && c.state !== "replaced") || c.state === "waiting").map((c) => ({ u, c }))), [units]);
  // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
  return <div data-testid="my-hours">
    {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value. */}
    <PageHeading eyebrow="Study" title="My hours & classes" description="Each unit's hours delivered against its RTO hours, and every class day. A class is never cancelled: when it cannot run it is rescheduled and shows here." />
    {error ? <PortalError message={error} /> : null}
    {units === null ? <PortalLoading label="Loading your classes…" /> : <div className="mt-5 space-y-5">
      {changes.length ? <section aria-labelledby="changes-h" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
        <h2 id="changes-h" className="font-heading text-base font-semibold text-amber-950"><i className="ri-calendar-event-line mr-1" aria-hidden="true" />Class changes ({changes.length})</h2>
        <ul className="mt-1 divide-y divide-amber-200">{changes.map(({ u, c }) => <li key={c.id} className="py-2 text-sm">
          <p className="font-semibold text-foreground-950">{u.code} · {u.name}</p>
          {c.state === "waiting" ? <p className="text-amber-900"><span className="line-through">{day(c.date)} {c.start}–{c.end}</span> → new time to come</p>
            : <p className="text-foreground-800"><span className="line-through text-foreground-500">{day(c.movedFrom!.date)} {c.movedFrom!.start}–{c.movedFrom!.end}</span> → <b>{day(c.date)} {c.start}–{c.end}</b>{c.movedFrom!.reason ? <span className="text-foreground-600"> · {c.movedFrom!.reason}</span> : null}</p>}
        </li>)}</ul>
      </section> : null}
      {!units.length ? <p className="text-sm text-foreground-600">No units with classes yet. They show here once the college places you in a class.</p> : null}
      <ul className="space-y-3">{units.map((u) => {
        const pct = u.needed ? Math.min(100, Math.round((Number(u.delivered) / Number(u.needed)) * 100)) : 0;
        const isOpen = open === u.unitBatchId;
        return <li key={u.unitBatchId} className="rounded-xl border border-background-200 bg-background-50">
          <button type="button" onClick={() => setOpen(isOpen ? "" : u.unitBatchId)} aria-expanded={isOpen} className="block w-full p-4 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-foreground-950">{u.code} · {u.name}</p>
              <span className="text-sm text-foreground-700"><b>{h(u.delivered)}</b> of {u.needed ? h(u.needed) : "—"} delivered</span>
            </div>
            {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value. */}
            <div className="mt-2 h-2 rounded-full bg-background-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${u.code} hours delivered`}>
              <div className="h-2 rounded-full bg-primary-500" style={{ width: `${pct}%` }} /></div>
            <p className="mt-1 text-xs text-foreground-500">{u.start ? day(u.start) : "—"} – {u.end ? day(u.end) : "—"} · {u.classes.length} class{u.classes.length === 1 ? "" : "es"}</p>
          </button>
          {isOpen ? <ul className="divide-y divide-background-200 border-t border-background-200 px-4">{u.classes.map((c) => <ClassRow key={c.id} c={c} />)}
            {!u.classes.length ? <li className="py-3 text-sm text-foreground-500">No classes set for this unit yet.</li> : null}</ul> : null}
        </li>;
      })}</ul>
    </div>}
  </div>;
}
