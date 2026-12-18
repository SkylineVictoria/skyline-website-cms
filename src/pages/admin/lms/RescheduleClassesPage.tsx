// RESCHEDULE-BOARD (owner, 2026-12-06: "trainer needs reschedule for all classes, also admin; give an easy and proper view which can
// be accessible"): one page for the admin LMS and the Staff Portal. "Needs a new time" lists the classes waiting for a time (Reschedule
// later, catch-up leftovers) and the classes whose trainer is off; "Coming classes" lists the next weeks' classes. Each row has one
// labelled Reschedule button. The database scopes the list (public.class_reschedule_board: admins every class, a trainer their own)
// and checks every move (class_reschedule_can). Classes are never cancelled (CLASS-NEVER-CANCELLED).
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import CantRunDialog from "@/pages/admin/components/rto/CantRunDialog";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import { supabase } from "@/pages/admin/lib/supabase";
import { whenText } from "@/pages/admin/lib/reschedule";
import SearchableSelect from "@/components/ui/SearchableSelect";

interface BoardRow {
  id: string; kind: "waiting" | "trainer_off" | "upcoming"; date: string; start: string; end: string;
  unit: string | null; unitName: string | null; batch: string | null; course: string | null; trainer: string | null; why: string | null; past: boolean;
}
interface Board { admin: boolean; needs: BoardRow[]; upcoming: BoardRow[] }

// rule-policy: technical reschedule-board 2026-12-06 owner (RESCHEDULE-BOARD): how far ahead the coming classes are listed; a view filter, the database caps it at 92 days. No configurable value.
const RANGES = [7, 14, 28, 56];

export default function RescheduleClassesPage({ title = "Reschedule classes", eyebrow = "Learning" }: { title?: string; eyebrow?: string }) {
  const [days, setDays] = useState(14);
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<{ id: string; waiting: boolean } | null>(null);

  const load = useCallback(() => {
    setError("");
    void supabase.rpc("class_reschedule_board", { p_days: days }).then(({ data, error: e }) => {
      if (e) { setError(e.message); setBoard({ admin: false, needs: [], upcoming: [] }); return; }
      setBoard(data as Board);
    });
  }, [days]);
  useEffect(() => { load(); }, [load]);
  useDataChanged(load);

  const match = useCallback((r: BoardRow) => {
    const q = search.trim().toLowerCase();
    return !q || [r.unit, r.unitName, r.batch, r.course, r.trainer].some((v) => v?.toLowerCase().includes(q));
  }, [search]);
  const needs = useMemo(() => (board?.needs ?? []).filter(match), [board, match]);
  const upcoming = useMemo(() => (board?.upcoming ?? []).filter(match), [board, match]);
  const byDay = useMemo(() => {
    const m = new Map<string, BoardRow[]>();
    for (const r of upcoming) m.set(r.date, [...(m.get(r.date) ?? []), r]);
    return [...m.entries()];
  }, [upcoming]);

  const row = (r: BoardRow) => (
    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid={`reschedule-row-${r.id}`}>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground-950">{r.unit ?? "Class"}{r.unitName ? ` · ${r.unitName}` : ""}</p>
        <p className="text-sm text-foreground-700">{whenText(r.date, r.start, r.end)}</p>
        <p className="text-xs text-foreground-600">{[r.course, r.batch, r.trainer ? `Trainer: ${r.trainer}` : ""].filter(Boolean).join(" · ")}</p>
        {r.why ? <p className="mt-1 text-xs font-semibold text-amber-800">{r.kind === "trainer_off" ? "Trainer off: " : "Why: "}{r.why}</p> : null}
      </div>
      <button type="button" onClick={() => { setNotice(""); setOpen({ id: r.id, waiting: r.kind === "waiting" }); }}
        aria-label={`Reschedule ${r.unit ?? "class"} on ${whenText(r.date, r.start, r.end)}`}
        className="min-h-[40px] rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 focus-visible:ring-offset-2">
        Reschedule
      </button>
    </li>
  );

  return (
    <div className="mx-auto max-w-5xl" data-testid="reschedule-classes">
      <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">{eyebrow}</p>
      <h1 className="font-heading text-2xl font-semibold text-foreground-950">{title}</h1>
      {/* // rule-policy: technical reschedule-board 2026-12-06 owner (RESCHEDULE-BOARD): classes are only rescheduled, never cancelled; text only, no configurable value. */}
      <p className="mt-1 max-w-3xl text-sm text-foreground-600">
        A class is never cancelled: when it can't run, give it a new time here. Every class counts as delivered once it ends.
        {board ? (board.admin ? " You see every class." : " You see your own classes.") : ""}
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold text-foreground-800">Search
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Unit, batch, course or trainer"
            className="mt-1 block w-72 max-w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-sm font-semibold text-foreground-800">Coming classes for
          <SearchableSelect value={days} onChange={(e) => setDays(Number(e.target.value))}
            className="mt-1 block rounded-md border border-background-300 bg-white px-3 py-2 text-sm font-normal">
            {RANGES.map((d) => <option key={d} value={d}>the next {d} days</option>)}
          </SearchableSelect>
        </label>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p> : null}
      {!board ? <div className="mt-6"><LoadingState variant="spinner" label="Loading classes" /></div> : (
        <>
          <section aria-labelledby="needs-h" className="mt-5 rounded-xl border border-amber-300 bg-amber-50/60 p-4">
            <h2 id="needs-h" className="font-heading text-lg font-semibold text-foreground-950">
              Needs a new time <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-xs font-bold text-amber-900">{needs.length}</span>
            </h2>
            <p className="text-sm text-foreground-600">Classes waiting for a time, and classes whose trainer is off.</p>
            {needs.length ? <ul className="mt-1 divide-y divide-amber-200">{needs.map(row)}</ul>
              : <p className="mt-2 text-sm text-foreground-700">Nothing to reschedule.</p>}
          </section>

          <section aria-labelledby="coming-h" className="mt-5 rounded-xl border border-background-200 bg-background-50 p-4">
            <h2 id="coming-h" className="font-heading text-lg font-semibold text-foreground-950">
              Coming classes <span className="ml-1 rounded-full bg-background-200 px-2 py-0.5 text-xs font-bold text-foreground-800">{upcoming.length}</span>
            </h2>
            <p className="text-sm text-foreground-600">Move any class to another day or time: once, or from that class on.</p>
            {byDay.length ? byDay.map(([d, rows]) => (
              <div key={d} className="mt-3">
                <h3 className="text-sm font-semibold text-foreground-800">{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}</h3>
                <ul className="divide-y divide-background-200">{rows.map(row)}</ul>
              </div>
            )) : <p className="mt-2 text-sm text-foreground-700">No classes in this period.</p>}
          </section>
        </>
      )}

      {open?.waiting ? <CantRunDialog sessionId={open.id} onClose={() => setOpen(null)} onDone={(msg) => { setOpen(null); setNotice(msg); load(); }} /> : null}
      {open && !open.waiting ? <RescheduleClassDialog sessionId={open.id} onClose={() => setOpen(null)} onDone={(msg) => { setOpen(null); setNotice(msg); load(); }} /> : null}
    </div>
  );
}
