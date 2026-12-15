// COHORT-STUDENT-SEARCH (owner, 2026-12-04: "inside Cohorts allow a search bar where we can search by student name, course, CoE / VoE, and
// all batches should open up"): find a student by name, number or course; each match lists its course, CoE / VoE and every batch the
// student is placed in (active allocations), and a batch opens on the Cohorts page with one click. Read only; the database decides what staff see.
// rule-policy: technical cohort-student-search 2026-12-04 owner (COHORT-STUDENT-SEARCH): search and links only; no configurable value.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { listQualifications, type QualificationRow } from "@/lib/qualification";

export interface SearchBatch { id: string; name: string; type: "regular" | "prerequisite" | "catch_up"; calendar: "coe" | "voe" | null; courseId: string | null;
  start: string | null; end: string | null }
type Hit = { q: QualificationRow; batches: SearchBatch[] };

const TYPE_LABEL: Record<SearchBatch["type"], string> = { regular: "Regular", prerequisite: "PreReq", catch_up: "Catch-up" };
const TYPE_TONE: Record<SearchBatch["type"], string> = {
  regular: "border-amber-300 bg-amber-50 text-amber-900", prerequisite: "border-violet-300 bg-violet-50 text-violet-900", catch_up: "border-sky-300 bg-sky-50 text-sky-900" };
const fmt = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

export default function CohortStudentSearch({ batches, onOpen }: { batches: SearchBatch[]; onOpen: (batch: SearchBatch) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setHits(null); setError(""); return; }
    let live = true;
    const t = window.setTimeout(async () => {
      setBusy(true); setError("");
      try {
        // rule-policy: technical cohort-student-search 2026-12-04 owner (COHORT-STUDENT-SEARCH): at most 15 matches shown; no configurable value.
        const rows = (await listQualifications({ search: term })).slice(0, 15);
        const ids = rows.map((r) => r.id);
        const { data, error: e } = ids.length
          // rule-policy: technical cohort-student-search 2026-12-04 owner (COHORT-STUDENT-SEARCH): the student's current placements only; no configurable value.
          ? await supabase.from("batch_allocations").select("enrolment_id,batch_id").in("enrolment_id", ids).eq("allocation_status", "active")
          : { data: [], error: null };
        if (e) throw new Error(e.message);
        const byId = new Map(batches.map((b) => [b.id, b]));
        const order: Record<SearchBatch["type"], number> = { prerequisite: 0, regular: 1, catch_up: 2 };
        const list = rows.map((q) => {
          const mine = [...new Set(((data ?? []) as { enrolment_id: string; batch_id: string }[]).filter((a) => a.enrolment_id === q.id).map((a) => a.batch_id))]
            .map((id) => byId.get(id)).filter((b): b is SearchBatch => Boolean(b))
            .sort((a, b) => order[a.type] - order[b.type] || (a.start ?? "").localeCompare(b.start ?? ""));
          return { q, batches: mine };
        });
        if (live) setHits(list);
      } catch (e) { if (live) setError(e instanceof Error ? e.message : "The search did not work. Try again."); }
      finally { if (live) setBusy(false); }
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [query, batches]);

  // HEADER-SLOT (owner 2026-12-15: "move up"): in the admin top bar when it has the slot (results drop down under it); else its own card.
  // rule-policy: technical cohort-student-search 2026-12-15 owner (HEADER-SLOT): placement only; no configurable value.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById("admin-header-slot")); }, []);
  const top = !!slot && window.matchMedia("(min-width: 768px)").matches;
  const box = <section className={top ? "relative" : "rounded-xl border border-background-200 bg-background-50 p-3 shadow-sm"} data-testid="cohort-student-search">
    <label className="relative block">
      <span className="sr-only">Find a student</span>
      <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-500" aria-hidden="true" />
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a student by name, student number or course…"
        className={`w-full rounded-lg border border-background-300 bg-white ${top ? "py-1.5" : "py-2"} pl-9 pr-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40`} />
    </label>
    {top && (busy || error || hits) ? <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-background-200 bg-background-50 p-2 shadow-xl">{results()}</div> : top ? null : results()}
  </section>;
  return top && slot ? createPortal(box, slot) : box;
  function results() {
    return <>
    {busy ? <p className="mt-2 text-xs text-foreground-500">Searching…</p> : null}
    {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    {hits && !busy ? (hits.length ? <ul className="mt-2 divide-y divide-background-200 overflow-hidden rounded-lg border border-background-200 bg-white">
      {/* // rule-policy: technical cohort-student-search 2026-12-04 owner (COHORT-STUDENT-SEARCH): search and links only; no configurable value. */}
      {hits.map(({ q, batches: mine }) => <li key={q.id} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 px-3 py-2 text-sm">
        <span className="min-w-[14rem]"><b className="text-foreground-950">{q.studentName ?? "Student"}</b>{q.studentNumber ? <span className="ml-1 text-xs text-foreground-500">{q.studentNumber}</span> : null}
          <span className="block text-xs text-foreground-600">{[q.courseCode, q.type, q.label].filter(Boolean).join(" · ")}</span></span>
        <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {/* // rule-policy: technical cohort-student-search 2026-12-04 owner (COHORT-STUDENT-SEARCH): search and links only; no configurable value. */}
          {mine.length ? mine.map((b) => <button key={b.id} type="button" onClick={() => onOpen(b)} title={`Open ${b.name}`} data-testid="cohort-search-batch"
            className={`rounded-md border px-2 py-0.5 text-left text-xs font-semibold hover:underline ${TYPE_TONE[b.type]}`}>
            {TYPE_LABEL[b.type]} · {b.name}{b.calendar ? ` (${b.calendar.toUpperCase()})` : ""}{b.start ? <span className="font-normal"> · {fmt(b.start)}{b.end ? ` – ${fmt(b.end)}` : ""}</span> : null}</button>)
            : <span className="text-xs text-foreground-500">No batch yet</span>}
        </span>
      </li>)}
    </ul> : <p className="mt-2 text-sm text-foreground-500">No student matches “{query.trim()}”.</p>) : null}
    </>;
  }
}
