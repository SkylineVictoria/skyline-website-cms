import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import { useDataChanged } from "@/lib/liveData";
import {
  ACTION_TEXT, STATUS_TEXT, letterBlob, letterCancel, letterDecide, letterMake, letterStaffOpen, letterWhen, lettersStaff, missingText, type LetterRequest,
} from "@/lib/studentLetters";

/**
 * STUDENT-LETTERS (owner 2026-12-23): staff answer letter requests. Open requests first; a request opens in a drawer (?open=<id>) with the
 * student's note, the history and the next step: approve (an "other" letter needs its text), refuse with a reason, make the letter
 * again after a missing detail was added, open the PDF, cancel a letter with a reason.
 */
const FILTERS: [string, string][] = [["open", "To answer"], ["ready", "Ready"], ["refused", "Not made"], ["cancelled", "Cancelled"], ["all", "All"]];
// rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): staff words for what each request needs next; no configurable value.
const NEXT: Record<string, string> = { requested: "Approve or refuse", approved: "Make the letter", ready: "Done", refused: "Closed", cancelled: "Closed" };

export default function LetterRequestsPage() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState(params.get("show") ?? "open");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<LetterRequest[] | null>(null);
  const [error, setError] = useState("");
  const open = params.get("open");
  const load = useCallback(async () => {
    try { setRows(await lettersStaff(filter, search.trim())); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The letter requests could not be loaded."); }
  }, [filter, search]);
  useEffect(() => { const t = setTimeout(() => void load(), search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);
  useDataChanged(load);
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div><h1 className="text-2xl font-bold text-foreground-900">Letter requests</h1><p className="text-sm text-foreground-600">Letters students asked for. Standard letters are made at once; the rest wait for you here.</p></div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium text-foreground-700">Search
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Student name, student ID or letter number" className="min-h-[44px] rounded-lg border border-background-300 px-3" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-foreground-700 sm:w-52">Show
          <select value={filter} onChange={(e) => { setFilter(e.target.value); setParams((p) => { const n = new URLSearchParams(p); n.set("show", e.target.value); return n; }, { replace: true }); }} className="min-h-[44px] rounded-lg border border-background-300 px-3">
            {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {!rows ? <LoadingState variant="panel" label="Loading letter requests" /> : !rows.length ? <p className="rounded-lg bg-background-100 p-4 text-sm text-foreground-700">{filter === "open" ? "Nothing to answer." : "No letters here."}</p> : (
        <ul className="space-y-2" data-testid="letter-rows">
          {rows.map((r) => {
            const s = STATUS_TEXT[r.status];
            return (
              <li key={r.id}>
                <button type="button" onClick={() => setOpen(r.id)} className="flex w-full items-start justify-between gap-3 rounded-xl border border-background-200 bg-white p-3 text-left">
                  <span className="min-w-0">
                    <span className="block font-semibold text-foreground-900">{r.studentName} <span className="font-normal text-foreground-600">{r.studentNumber ?? ""}</span></span>
                    <span className="block text-sm text-foreground-700">{r.label}{r.letterNo ? ` · ${r.letterNo}` : ""}</span>
                    {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                    <span className="block text-sm text-foreground-500">{letterWhen(r.createdAt)} · {NEXT[r.status]}</span>
                  </span>
                  {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold ${s.tone}`}><i className={s.icon} aria-hidden="true" />{r.status === "requested" ? "To answer" : r.status === "approved" ? "To make" : s.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {open ? <StaffDrawer id={open} onClose={() => setOpen(null)} onChanged={() => void load()} /> : null}
    </div>
  );
}

function StaffDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [r, setR] = useState<LetterRequest | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  const [mode, setMode] = useState<"" | "approve" | "refuse" | "cancel">("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState(false);
  const load = useCallback(async () => {
    try { setR(await letterStaffOpen(id)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The request could not be opened."); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(""); setNote("");
    try { await fn(); setMode(""); setText(""); if (done) setNote(done); await load(); onChanged(); }
    catch (e) {
      // the step may have half-happened (approved, but the letter could not be made yet): show the request as it is now, then the reason
      const message = e instanceof Error ? e.message : "That did not work.";
      setMode(""); await load(); onChanged(); setError(message);
    }
    finally { setBusy(false); }
  };
  const make = async (rid: string) => {
    const res = await letterMake(rid);
    if (res.ok === false) throw new Error(res.missing?.length ? `This letter cannot be made yet. Add ${missingText(res.missing)}, then choose Make the letter again.` : res.message);
  };
  return (
    <Drawer title={r ? `${r.label} · ${r.studentName}` : "Letter request"} onClose={onClose} width="narrow" testId="letter-staff-drawer">
      {!r ? (error ? <p role="alert" className="py-4 text-sm text-red-700">{error}</p> : <LoadingState variant="panel" label="Opening the request" />) : (
        <div className="space-y-4 py-4 text-sm text-foreground-800">
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          <p className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold ${STATUS_TEXT[r.status].tone}`}>{STATUS_TEXT[r.status].label}{r.letterNo ? ` · ${r.letterNo}` : ""}</p>
          {r.details ? <p className="rounded-lg bg-background-50 p-3"><span className="font-semibold">The student wrote: </span>{r.details}</p> : null}
          {r.refusedReason ? <p><span className="font-semibold">Refused: </span>{r.refusedReason}</p> : null}
          {r.cancelledReason ? <p><span className="font-semibold">Cancelled: </span>{r.cancelledReason}</p> : null}
          {error ? <p role="alert" className="text-red-700">{error}</p> : null}
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          {note ? <p role="status" className="text-green-800">{note}</p> : null}
          <div className="flex flex-wrap gap-2">
            {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
            {r.status === "requested" ? <>
              <button type="button" onClick={() => setMode("approve")} className="min-h-[44px] rounded-lg bg-primary-600 px-4 font-semibold text-white">Approve</button>
              <button type="button" onClick={() => setMode("refuse")} className="min-h-[44px] rounded-lg border border-background-300 px-4 font-semibold">Refuse</button>
            </> : null}
            {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
            {r.status === "approved" ? <>
              <button type="button" disabled={busy} onClick={() => void act(() => make(r.id), "Letter made. The student was emailed once.")} className="min-h-[44px] rounded-lg bg-primary-600 px-4 font-semibold text-white disabled:opacity-50">Make the letter</button>
              <button type="button" onClick={() => setMode("refuse")} className="min-h-[44px] rounded-lg border border-background-300 px-4 font-semibold">Refuse</button>
            </> : null}
            {r.hasFile ? <button type="button" onClick={() => setPdf(true)} className="min-h-[44px] rounded-lg border border-background-300 px-4 font-semibold">Open letter</button> : null}
            {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
            {r.status === "ready" ? <button type="button" onClick={() => setMode("cancel")} className="min-h-[44px] rounded-lg border border-red-300 px-4 font-semibold text-red-800">Cancel letter</button> : null}
          </div>
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          {mode === "approve" ? (
            <div className="space-y-2 rounded-lg border border-background-200 p-3">
              {r.type === "other" ? <label className="block font-medium">The letter text (printed under "To Whom It May Concern")
                {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={4000} className="mt-1 w-full rounded-lg border border-background-300 p-2" /></label>
                : <p>The letter is made from the student's record with its template.</p>}
              <button type="button" disabled={busy || (r.type === "other" && text.trim().length < 5)}
                // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
                onClick={() => void act(async () => { await letterDecide(r.id, true, "", text.trim()); await make(r.id); }, "Approved and made. The student was emailed once.")}
                className="min-h-[44px] rounded-lg bg-foreground-900 px-4 font-semibold text-white disabled:opacity-50">Approve and make the letter</button>
            </div>
          ) : null}
          {mode === "refuse" || mode === "cancel" ? (
            <div className="space-y-2 rounded-lg border border-background-200 p-3">
              <label className="block font-medium">{mode === "refuse" ? "Why can the letter not be made? The student sees this." : "Why is this letter cancelled? It will check as Not valid."}
                {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} className="mt-1 w-full rounded-lg border border-background-300 p-2" /></label>
              <button type="button" disabled={busy || text.trim().length < 3}
                onClick={() => void act(() => mode === "refuse" ? letterDecide(r.id, false, text.trim(), "") : letterCancel(r.id, text.trim()), mode === "refuse" ? "Refused. The student was emailed once." : "Letter cancelled.")}
                className="min-h-[44px] rounded-lg bg-foreground-900 px-4 font-semibold text-white disabled:opacity-50">{mode === "refuse" ? "Refuse the request" : "Cancel the letter"}</button>
            </div>
          ) : null}
          <div>
            <h3 className="mb-2 font-semibold">History</h3>
            <ol className="space-y-2" data-testid="letter-staff-history">
              {(r.history ?? []).map((h, i) => <li key={i} className="rounded-lg bg-background-50 p-2"><span className="font-semibold">{ACTION_TEXT[h.action] ?? h.action}</span> · {letterWhen(h.at)} · {h.by}{h.note ? <span className="block text-foreground-600">{h.note}</span> : null}</li>)}
            </ol>
          </div>
        </div>
      )}
      {pdf && r ? <PdfDrawer title={`${r.label} ${r.letterNo ?? ""}`} fileName={`${r.label} ${r.letterNo ?? ""}.pdf`.replace(/[^A-Za-z0-9 ._-]/g, "_")} load={() => letterBlob(r.id)} onClose={() => setPdf(false)} testId="letter-staff-pdf" /> : null}
    </Drawer>
  );
}
