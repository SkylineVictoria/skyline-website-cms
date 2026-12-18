// PRIOR-UNITS (owner 2026-12-18: "before a student is placed, Skyline asks whether they have already finished units (other college, other
// course, RPL), lets the Admin tick them, upload proof and mark them finished; finished units are never placed"). The first step of Place
// student / Add to batch (both views) and the "Record prior units" drawer on the Qualification: "Has the student already finished any units of
// this course?" Yes shows every unit of the course (PreReq first); finished units are ticked and locked; units finished in another Skyline
// course or in aXcelerate are suggested (ticked, not saved). Each ticked unit: Credit transfer (default) or RPL granted, activity start and
// end dates (AVETMISS), a proof file (one file can cover several ticked units) and a note. Save is prior_units_save (the database refuses a
// unit without proof or dates with its own message); then the summary line, then the normal placement.
// rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): layout and wording only; the database checks every rule; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { sendOutcomeEvidence } from "@/pages/admin/lms/unitFileUpload";
import { useDataVersion } from "@/lib/liveData";
import { btnGhost, btnPrimary, btnSoft, dayShort, field, melbourneToday, refusal } from "@/pages/admin/components/cohorts-simple/batchUtil";
import { Skeleton } from "@/pages/admin/components/cohorts-simple/batchKit";
import { PROOF_ACCEPT, openProof, priorSummary, proofName, type PriorCounts, type PriorOptions } from "./priorUnits";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

type Row = { tick: boolean; outcome: "60" | "51"; start: string; end: string; proof: string; note: string; from?: string };
const blank: Row = { tick: false, outcome: "60", start: "", end: "", proof: "", note: "" };

/** A "Proof" link that opens the file in a new tab. */
export function ProofLink({ path, label = "Proof" }: { path: string | null | undefined; label?: string }) {
  const [err, setErr] = useState("");
  if (!path) return null;
  return <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline" title={err || proofName(path)}
    onClick={() => { void openProof(path).then((m) => setErr(m ?? "")); }} data-testid="proof-link"><i className="ri-attachment-2" aria-hidden="true" />{err ? "Could not open" : label}</button>;
}

export default function PriorUnitsStep({ studentId, courseId, ask = true, onDone, onBusy }: { studentId: string; courseId: string;
  /** false: open straight on the checklist (the Record prior units drawer) */
  ask?: boolean; onDone: (counts: PriorCounts | null, saved: number) => void; onBusy?: (busy: boolean) => void }) {
  const version = useDataVersion();
  const [opts, setOpts] = useState<PriorOptions | null>(null);
  const [answer, setAnswer] = useState<"" | "yes" | "no">(ask ? "" : "yes");
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [shared, setShared] = useState("");
  const [busy, setBusyRaw] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ counts: PriorCounts; n: number } | null>(null);
  const today = melbourneToday();
  const setBusy = useCallback((b: string) => { setBusyRaw(b); onBusy?.(!!b); }, [onBusy]);

  useEffect(() => {
    let live = true;
    void supabase.rpc("prior_units_options", { p_student: studentId, p_course: courseId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(refusal(e).message); setOpts({ units: [], total: 0, done: 0, prereqTotal: 0, prereqDone: 0 }); return; }
      const o = data as PriorOptions;
      setOpts(o);
      // suggested ticks (not saved): the same unit finished in another Skyline course or in aXcelerate; a row being filled in is kept
      setRows((cur) => {
        const next: Record<string, Row> = {};
        for (const u of o.units) {
          if (u.done) continue;
          next[u.unitId] = cur[u.unitId] ?? (u.suggest ? { ...blank, tick: true, outcome: u.suggest.outcome === "51" ? "51" : "60", start: u.suggest.start ?? "",
            end: u.suggest.end ?? "", proof: u.suggest.proof ?? "", from: u.suggest.from } : { ...blank });
        }
        return next;
      });
    });
    return () => { live = false; };
  }, [studentId, courseId, version]);

  const ticked = useMemo(() => Object.entries(rows).filter(([, r]) => r.tick), [rows]);
  const set = (id: string, patch: Partial<Row>) => setRows((cur) => ({ ...cur, [id]: { ...(cur[id] ?? blank), ...patch } }));
  const proofOf = (r: Row) => r.proof || shared;
  // what Save still needs (the database checks it again and its message is shown as it is)
  const missing = useMemo(() => {
    const units = new Map((opts?.units ?? []).map((u) => [u.unitId, u.code]));
    for (const [id, r] of ticked) {
      const code = units.get(id) ?? id;
      if (!r.start || !r.end) return `Add the activity start and end dates for ${code}.`;
      if (r.end < r.start) return `The end date of ${code} is before its start date.`;
      if (r.end > today) return `The end date of ${code} is in the future: a finished unit ends on or before today.`;
      if (!proofOf(r)) return `Add the proof file for ${code} (a transcript, statement of attainment or RPL assessment).`;
    }
    return ticked.length ? "" : "Tick at least one unit the student has already finished.";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked, opts, shared, today]);

  const upload = async (file: File, unitId: string, target: "shared" | string) => {
    setBusy(`upload-${target}`); setError("");
    try {
      const path = await sendOutcomeEvidence(unitId, studentId, file);
      if (target === "shared") setShared(path); else set(target, { proof: path });
    } catch (e) { setError(e instanceof Error ? e.message : "The file could not be stored."); }
    setBusy("");
  };

  const save = async () => {
    if (missing) return;
    setBusy("save"); setError("");
    const p_rows = ticked.map(([unitId, r]) => ({ unitId, outcome: r.outcome, start: r.start, end: r.end, evidencePath: proofOf(r), note: r.note.trim() || (r.from ? `Suggested: ${r.from}` : "") }));
    const { data, error: e } = await supabase.rpc("prior_units_save", { p_student: studentId, p_course: courseId, p_rows });
    setBusy("");
    if (e) { setError(refusal(e).message); return; }
    const d = data as PriorCounts & { saved: number };
    setSaved({ counts: d, n: d.saved });
  };

  if (!opts) return <div className="space-y-2" data-testid="prior-units"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-24 w-full" /></div>;
  const counts: PriorCounts = saved?.counts ?? opts;

  if (saved) return <section className="space-y-3 text-sm" data-testid="prior-units-done">
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <p className="font-semibold text-emerald-900">{saved.n} unit{saved.n === 1 ? "" : "s"} recorded as finished</p>
      <p className="mt-1 text-emerald-900" data-testid="prior-units-summary">{priorSummary(counts)}</p>
    </div>
    <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={() => onDone(counts, saved.n)} data-testid="prior-units-continue">{ask ? "Continue to placement →" : "Done"}</button></div>
  </section>;

  return <section className="space-y-4 text-sm" data-testid="prior-units">
    {ask ? <div className="space-y-2">
      <p className="font-semibold text-foreground-900">Has the student already finished any units of this course?</p>
      <p className="text-xs text-foreground-600">Another college, another course or RPL. Finished units are recorded as Credit transfer or RPL and are never placed in a batch.</p>
      <div className="flex gap-2">
        <button type="button" className={answer === "yes" ? btnPrimary : btnSoft} onClick={() => setAnswer("yes")} data-testid="prior-units-yes">Yes</button>
        <button type="button" className={answer === "no" ? btnPrimary : btnSoft} onClick={() => { setAnswer("no"); onDone(opts, 0); }} data-testid="prior-units-no">No</button>
      </div>
      {opts.done ? <p className="text-xs text-foreground-600" data-testid="prior-units-summary">{priorSummary(opts)}</p> : null}
    </div> : <p className="text-xs text-foreground-600" data-testid="prior-units-summary">{priorSummary(opts)}</p>}

    {answer === "yes" ? <>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-background-200 bg-white px-3 py-2" data-testid="prior-units-shared">
        <span className="font-medium">One proof for every ticked unit</span>
        <span className="text-xs text-foreground-600">e.g. one transcript</span>
        <label className={`${btnGhost} cursor-pointer ${ticked.length ? "" : "pointer-events-none opacity-50"}`} title={ticked.length ? undefined : "Tick a unit first"}>
          {busy === "upload-shared" ? "Uploading…" : shared ? "Replace file" : "Upload file"}
          <input type="file" className="sr-only" accept={PROOF_ACCEPT} disabled={!ticked.length || !!busy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && ticked[0]) void upload(f, ticked[0][0], "shared"); }} data-testid="prior-units-shared-file" /></label>
        {shared ? <><span className="text-xs text-foreground-700">{proofName(shared)}</span><ProofLink path={shared} label="View" /></> : null}
      </div>
      <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="prior-units-list">
        {opts.units.map((u) => {
          const r = rows[u.unitId] ?? blank;
          return <li key={u.unitId} className={`space-y-2 px-3 py-2.5 ${u.done ? "bg-background-50" : ""}`} data-testid={`prior-unit-${u.unitId}`}>
            <label className={`flex items-start gap-2 ${u.done ? "cursor-not-allowed" : "cursor-pointer"}`}>
              <input type="checkbox" className="mt-0.5" checked={u.done || r.tick} disabled={u.done || !!busy} onChange={(e) => set(u.unitId, { tick: e.target.checked })} data-testid="prior-unit-tick" />
              <span className="min-w-0 flex-1"><b>{u.code}</b> <span className="text-foreground-700">{u.name}</span>
                {u.prereq ? <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">PreReq</span> : null}
                <span className="block text-xs text-foreground-500">{u.done ? <><span className="font-semibold text-emerald-700">{u.doneText ?? "Done"}</span> <ProofLink path={u.proof} /></> : u.status}
                  {!u.done && r.from ? <span className="ml-1 text-primary-700">· Suggested: {r.from}</span> : null}</span></span>
            </label>
            {!u.done && r.tick ? <div className="ml-6 grid gap-2 sm:grid-cols-2">
              <label className="block text-xs font-medium">Status
                <SearchableSelect className={`${field} mt-1`} value={r.outcome} onChange={(e) => set(u.unitId, { outcome: e.target.value === "51" ? "51" : "60" })} data-testid="prior-unit-outcome">
                  <option value="60">Credit transfer</option><option value="51">RPL granted</option></SearchableSelect></label>
              <div className="block text-xs font-medium">Proof
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <label className={`${btnGhost} cursor-pointer`}>{busy === `upload-${u.unitId}` ? "Uploading…" : r.proof ? "Replace file" : shared ? "Own file" : "Upload file"}
                    <input type="file" className="sr-only" accept={PROOF_ACCEPT} disabled={!!busy}
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f, u.unitId, u.unitId); }} data-testid="prior-unit-file" /></label>
                  {proofOf(r) ? <><span className="text-xs font-normal text-foreground-600">{r.proof ? proofName(r.proof) : "the shared file"}</span><ProofLink path={proofOf(r)} label="View" /></>
                    : <span className="text-xs font-normal text-amber-800">Needed</span>}
                </div></div>
              <label className="block text-xs font-medium">Activity start date
                <DatePicker type="date" className={`${field} mt-1`} value={r.start} max={today} onChange={(e) => set(u.unitId, { start: e.target.value })} data-testid="prior-unit-start" /></label>
              <label className="block text-xs font-medium">Activity end date
                <DatePicker type="date" className={`${field} mt-1`} value={r.end} min={r.start || undefined} max={today} onChange={(e) => set(u.unitId, { end: e.target.value })} data-testid="prior-unit-end" /></label>
              <label className="block text-xs font-medium sm:col-span-2">Note
                <input className={`${field} mt-1`} value={r.note} maxLength={1000} placeholder={r.from ? `Suggested: ${r.from}` : "Where it was finished, e.g. Statement of attainment, ABC College"} onChange={(e) => set(u.unitId, { note: e.target.value })} data-testid="prior-unit-note" /></label>
              {r.start && r.end ? <p className="text-[11px] text-foreground-500 sm:col-span-2">Studied {dayShort(r.start)} – {dayShort(r.end)}</p> : null}
            </div> : null}
          </li>; })}
      </ul>
      {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="prior-units-error">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {missing ? <span className="text-xs text-foreground-600" data-testid="prior-units-missing">{missing}</span> : null}
        {ask ? <button type="button" className={btnSoft} disabled={!!busy} onClick={() => onDone(opts, 0)} data-testid="prior-units-skip">Skip</button> : null}
        <button type="button" className={btnPrimary} disabled={!!busy || !!missing} title={missing || undefined} onClick={() => void save()} data-testid="prior-units-save">
          {busy === "save" ? "Saving…" : `Mark ${ticked.length || ""} as finished`}</button>
      </div>
    </> : error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
  </section>;
}

/** "Record prior units" from the student's Qualification: the same checklist in a drawer. */
export function PriorUnitsDrawer({ studentId, courseId, title, onClose }: { studentId: string; courseId: string; title?: string; onClose: (saved: number) => void }) {
  const [busy, setBusy] = useState(false);
  return <Drawer title={title ?? "Record prior units"} width="narrow" onClose={() => { if (!busy) onClose(0); }} testId="prior-units-drawer">
    <PriorUnitsStep studentId={studentId} courseId={courseId} ask={false} onBusy={setBusy} onDone={(_c, n) => onClose(n)} />
  </Drawer>;
}
