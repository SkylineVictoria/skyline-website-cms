import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { readForm } from "../../../supabase/functions/_shared/document-form";
import { letterAnswers } from "../../../supabase/functions/_shared/letter-questions";
import { useDataChanged, useDataVersion } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import {
  ACTION_TEXT, STATUS_TEXT, letterAnswersSave, letterBlob, letterCancel, letterDecide, letterMake, letterPreview, letterStaffChoices, letterStaffNew, letterStaffOpen, letterWhen, lettersStaff, missingText,
  type LetterChoice, type LetterRequest, type LetterType,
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
  const [creating, setCreating] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await lettersStaff(filter, search.trim())); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The letter requests could not be loaded."); }
  }, [filter, search]);
  useEffect(() => { const t = setTimeout(() => void load(), search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);
  useDataChanged(load);
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold text-foreground-900">Letter requests</h1><p className="text-sm text-foreground-600">Letters students asked for. Standard letters are made at once; the rest wait for you here.</p></div>
      <button type="button" onClick={() => setCreating(true)} data-testid="letter-new" className="min-h-[44px] rounded-lg bg-primary-600 px-4 font-semibold text-white hover:bg-primary-700"><i className="ri-add-line mr-1" aria-hidden="true" />New letter</button></div>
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
      {creating ? <NewLetterDrawer onClose={() => setCreating(false)} onMade={(id) => { setCreating(false); void load(); setOpen(id); }} /> : null}
    </div>
  );
}

type Pick = { id: string; full_name: string | null; student_number: string | null };
/** STUDENT-LETTER-STAFF-NEW (owner 2026-12-23): staff make a letter for a student: student, letter type (with the reason a type is not
 *  available), an optional note, the text of an "other" letter; it is approved and made at once, then opens in the request drawer. */
function LetterQuestions({ form, answers, onChange }: { form: unknown; answers: Record<string, string>; onChange: (key: string, value: string) => void }) {
  const questions = readForm(form)?.added ?? [];
  if (!questions.length) return null;
  const { problems } = letterAnswers(form, answers);
  return <section className="rounded-lg border border-amber-300 bg-amber-50/60 p-3" data-testid="letter-questions"><p className="font-semibold">This letter asks</p>
    <AddedFields idPrefix="letter-" fields={questions} answers={answers} errors={Object.fromEntries(Object.entries(problems).filter(([k]) => answers[k] !== undefined))} onChange={onChange} /></section>;
}

function NewLetterDrawer({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Pick[]>([]);
  const [student, setStudent] = useState<Pick | null>(null);
  const [choices, setChoices] = useState<LetterChoice[] | null>(null);
  const [type, setType] = useState<LetterType | "">("");
  const [details, setDetails] = useState("");
  const [text, setText] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = choices?.find((c) => c.type === type)?.form;
  const open = letterAnswers(form, answers).missing.length > 0;
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, "");
    if (t.length < 2) { setFound([]); return; }
    // rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value.
    const h = setTimeout(() => { void supabase.from("enrollment_students").select("id,full_name,student_number").or(`full_name.ilike.%${t}%,student_number.ilike.%${t}%`).limit(8)
      .then(({ data }) => setFound((data ?? []) as Pick[])); }, 250);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    setChoices(null); setType("");
    if (student) void letterStaffChoices(student.id).then(setChoices).catch((e) => setError(e instanceof Error ? e.message : "The letters could not be loaded."));
  }, [student]);
  const make = async () => {
    if (!student || !type) return;
    setBusy(true); setError("");
    try {
      const r = await letterStaffNew(student.id, type, details.trim(), text.trim());
      if (readForm(form)) await letterAnswersSave(r.id, answers);
      const res = await letterMake(r.id);
      if (res.ok === false) setError(res.missing?.length ? `Started, but it cannot be made yet. Add ${missingText(res.missing)}, then choose Make the letter in the request.` : res.message);
      onMade(r.id);
    } catch (e) { setError(e instanceof Error ? e.message : "The letter could not be made."); }
    finally { setBusy(false); }
  };
  const label = (s: Pick) => `${s.full_name ?? ""}${s.student_number ? ` (${s.student_number})` : ""}`;
  return (
    <Drawer title="New letter" onClose={onClose} width="narrow" testId="letter-new-drawer">
      <div className="space-y-4 py-4 text-sm text-foreground-800">
        <label className="block font-medium">Student
          {student ? <span className="mt-1 flex items-center justify-between rounded-lg border border-background-300 px-3 py-2 font-normal">{label(student)}
            <button type="button" className="text-primary-700" onClick={() => { setStudent(null); setQ(""); }}>Change</button></span>
            : <><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Student name or student ID" data-testid="letter-new-student"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-background-300 px-3 font-normal" />
              {found.map((s) => <button key={s.id} type="button" onClick={() => setStudent(s)} className="block w-full rounded px-3 py-2 text-left font-normal hover:bg-background-100">{label(s)}</button>)}</>}
        </label>
        {student && !choices ? <LoadingState variant="panel" label="Checking the letters" /> : null}
        {choices ? <fieldset className="space-y-1" data-testid="letter-new-types"><legend className="mb-1 font-medium">Letter</legend>
          {choices.map((c) => <label key={c.type} className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${c.available ? "border-background-300" : "border-background-200 opacity-60"}`}>
            <input type="radio" name="letter-type" disabled={!c.available} checked={type === c.type} onChange={() => setType(c.type)} className="mt-1" />
            <span><span className="block font-semibold">{c.label}</span>{c.available ? null : <span className="block text-foreground-600">{c.why}</span>}</span>
          </label>)}
        </fieldset> : null}
        {type === "other" || type === "leave" ? <label className="block font-medium">{type === "leave" ? "What the letter confirms (e.g. \"has been granted leave from 1/02/2027 to 28/02/2027; studies resume on 1/03/2027.\")" : "The letter text (printed under \"To Whom It May Concern\")"}
          {/* // rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value. */}
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={4000} className="mt-1 w-full rounded-lg border border-background-300 p-2 font-normal" /></label> : null}
        {type ? <LetterQuestions key={type} form={form} answers={answers} onChange={(k, v) => setAnswers((a) => ({ ...a, [k]: v }))} /> : null}
        {type ? <label className="block font-medium">Note on the request (optional, not printed)
          {/* // rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value. */}
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-background-300 p-2 font-normal" /></label> : null}
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}
        <button type="button" disabled={busy || !student || !type || open || ((type === "other" || type === "leave") && text.trim().length < 5)} onClick={() => void make()} data-testid="letter-new-make"
          className="min-h-[44px] rounded-lg bg-primary-600 px-4 font-semibold text-white disabled:opacity-50">{busy ? "Making the letter…" : "Make the letter"}</button>
        <p className="text-foreground-600">The letter is made from the student's record with its template, numbered, signed and stored; the student is emailed once.</p>
      </div>
    </Drawer>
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
  const [answers, setAnswers] = useState<Record<string, string> | null>(null);
  const given = answers ?? r?.answers ?? {};
  const asks = Boolean(readForm(r?.form)), unanswered = letterAnswers(r?.form, given).missing.length > 0;
  const [incomplete, setIncomplete] = useState(false);
  const saveAnswers = async () => { if (asks && answers) { await letterAnswersSave(id, given); setAnswers(null); } };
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
          <AskedBox r={r} />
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
              <button type="button" disabled={busy || unanswered || incomplete} onClick={() => void act(async () => { await saveAnswers(); await make(r.id); }, "Letter made. The student was emailed once.")} className="min-h-[44px] rounded-lg bg-primary-600 px-4 font-semibold text-white disabled:opacity-50">Make the letter</button>
              <button type="button" onClick={() => setMode("refuse")} className="min-h-[44px] rounded-lg border border-background-300 px-4 font-semibold">Refuse</button>
            </> : null}
            {r.hasFile ? <button type="button" onClick={() => setPdf(true)} className="min-h-[44px] rounded-lg border border-background-300 px-4 font-semibold">Open letter</button> : null}
            {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
            {r.status === "ready" ? <button type="button" onClick={() => setMode("cancel")} className="min-h-[44px] rounded-lg border border-red-300 px-4 font-semibold text-red-800">Cancel letter</button> : null}
          </div>
          {/* // rule-policy: technical letter-preview 2026-12-23 owner (LETTER-PREVIEW): business card editor fields and display; no configurable value. */}
          {(r.status === "approved" && !r.hasFile) || mode === "approve" ? <LetterQuestions form={r.form} answers={given} onChange={(k, v) => setAnswers({ ...given, [k]: v })} /> : null}
          {r.status === "approved" && answers ? <button type="button" disabled={busy || unanswered} onClick={() => void act(saveAnswers, "Answers saved.")} data-testid="letter-answers-save" className="min-h-[44px] rounded-lg border border-background-300 px-4 font-semibold disabled:opacity-50">Save and show the preview</button> : null}
          {/* // rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): a letter with missing details cannot be made yet; no configurable value. */}
          {r.status === "approved" && !r.hasFile && !unanswered && !answers ? <LetterPreviewBox key={JSON.stringify(r.answers ?? {})} id={r.id} onMissing={setIncomplete} /> : null}
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          {mode === "approve" ? (
            <div className="space-y-2 rounded-lg border border-background-200 p-3">
              {r.type === "other" || r.type === "leave" ? <label className="block font-medium">{r.type === "leave" ? "What the letter confirms (from the student's dates, e.g. \"has been granted leave from 1/02/2027 to 28/02/2027; studies resume on 1/03/2027.\")" : "The letter text (printed under \"To Whom It May Concern\")"}
                {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={4000} className="mt-1 w-full rounded-lg border border-background-300 p-2" /></label>
                : <p>The letter is made from the student's record with its template.</p>}
              <button type="button" disabled={busy || unanswered || ((r.type === "other" || r.type === "leave") && text.trim().length < 5)}
                // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
                onClick={() => void act(async () => { await saveAnswers(); await letterDecide(r.id, true, "", text.trim()); await make(r.id); }, "Approved and made. The student was emailed once.")}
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

/** LETTER-PREVIEW: what was asked for, in one box (who, which letter, when, by whom, the note). */
function AskedBox({ r }: { r: LetterRequest }) {
  const asked = (r.history ?? []).find((h) => h.action === "requested");
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-background-50 p-3" data-testid="letter-asked">
      <dt className="text-foreground-600">Student</dt><dd className="font-semibold">{r.studentName}{r.studentNumber ? ` · ${r.studentNumber}` : ""}</dd>
      <dt className="text-foreground-600">Letter</dt><dd>{r.label}</dd>
      <dt className="text-foreground-600">Asked</dt><dd>{letterWhen(r.createdAt)}{asked?.note ? ` · ${asked.note}` : asked?.by ? ` · ${asked.by}` : ""}</dd>
      <dt className="text-foreground-600">Note</dt><dd>{r.details || <span className="text-foreground-500">No note from the student</span>}</dd>
    </dl>
  );
}

/** LETTER-PREVIEW: the approved letter as it will be printed, before Make the letter; missing details are named with where to add them. */
function LetterPreviewBox({ id, onMissing }: { id: string; onMissing: (missing: boolean) => void }) {
  const version = useDataVersion();
  const [url, setUrl] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true, made = "";
    letterPreview(id).then((p) => { if (!live) return; setMissing(p.missing); onMissing(p.missing.length > 0); if (p.blob) { made = URL.createObjectURL(p.blob); setUrl(made); } })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "The preview could not be made."); });
    return () => { live = false; onMissing(false); if (made) URL.revokeObjectURL(made); };
  }, [id, version, onMissing]);
  return (
    <div className="space-y-2" data-testid="letter-preview">
      <h3 className="font-semibold text-foreground-900">Preview</h3>
      {error ? <p role="alert" className="text-red-700">{error}</p>
        : missing.length ? <p className="rounded-lg bg-primary-50 p-3 text-primary-900">Add {missingText(missing)} first, then the letter can be made.</p>
        : url ? <iframe title="Letter preview" src={url} className="h-[560px] w-full rounded-lg border border-background-200" />
        : <LoadingState variant="panel" label="Making the preview" />}
    </div>
  );
}
