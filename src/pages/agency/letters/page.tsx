import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import { useDataChanged } from "@/lib/liveData";
import { inSwitchView } from "@/lib/viewAs";
import {
  ACTION_TEXT, STATUS_TEXT, letterBlob, letterMake, letterRequest, letterWhen, lettersMine, missingText,
  type LetterChoice, type LetterRequest, type LetterType,
} from "@/lib/studentLetters";

/**
 * STUDENT-LETTERS (owner 2026-12-23): Letters in the student portal. LETTERS-CALM (owner 2026-12-23: "some are stuck in being made clear clutter
 * and fix all letters"): one row per letter with where it stands (Ask, Waiting for SLIT with the reason, Being made, Ready to download);
 * every approved letter without its PDF is made again when the page opens; a letter that lacks a detail says which one. Each request opens
 * in a drawer (?open=<id>); every earlier letter is under "All my letters". In Switch view the admin asks for the student.
 */
const studentReason = (missing: string[] | undefined, message: string) =>
  // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): a letter waiting for a detail says which one to the student; no configurable value.
  missing?.some((k) => k.startsWith("letter.attendance")) ? brandText("No classes are marked for you yet, so SLIT staff will finish it once your attendance is in.")
    : missing?.length ? brandText(`A detail is missing from your record (${missingText(missing)}). SLIT staff will add it and finish the letter.`) : message;

export default function MyLettersPage() {
  const [params, setParams] = useSearchParams();
  const acting = inSwitchView();
  const [data, setData] = useState<{ choices: LetterChoice[]; requests: LetterRequest[] } | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState<LetterChoice | null>(null);
  const [pdf, setPdf] = useState<LetterRequest | null>(null);
  const [stuck, setStuck] = useState<Record<string, string>>({});
  const tried = useRef(new Set<string>());
  const open = params.get("open");
  const load = useCallback(async () => {
    try { setData(await lettersMine()); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Your letters could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  // Every approved letter still without its PDF is made now (once per visit); what stops one is shown on its row.
  useEffect(() => {
    // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
    const todo = (data?.requests ?? []).filter((r) => r.status === "approved" && !r.hasFile && !tried.current.has(r.id));
    if (!todo.length) return;
    todo.forEach((r) => tried.current.add(r.id));
    void Promise.all(todo.map(async (r) => [r.id, await letterMake(r.id)] as const)).then((results) => {
      const next: Record<string, string> = {};
      for (const [id, res] of results) if (res.ok === false) next[id] = studentReason(res.missing, res.message);
      setStuck((s) => ({ ...s, ...next }));
      if (results.some(([, res]) => res.ok)) void load();
    });
  }, [data, load]);
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  const opened = data?.requests.find((r) => r.id === open) ?? null;
  const latest = (type: string) => (data?.requests ?? []).filter((r) => r.type === type).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;

  return (
    <div className="mx-auto max-w-2xl space-y-5 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground-900">Letters</h1>
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        <p className="mt-1 text-[15px] text-foreground-700">{brandText("Choose a letter. Most are ready in a minute and signed by SLIT; some are checked by staff first.")}</p>
      </div>
      {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-[15px] text-red-800">{error} <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button></p> : null}
      {!data && !error ? <LoadingState variant="panel" label="Loading your letters" /> : null}
      {data ? (
        <>
          <ul className="divide-y divide-background-200 overflow-hidden rounded-2xl bg-white shadow-sm" data-testid="letters-list">
            {data.choices.map((c) => {
              const r = latest(c.type);
              // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
              const pending = r && (r.status === "requested" || r.status === "approved") ? r : null;
              // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
              const ready = r && r.status === "ready" && r.hasFile ? r : null;
              // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
              const wait = pending ? (pending.status === "requested" ? brandText("SLIT staff are checking it. You get one email when it is answered.") : stuck[pending.id] ?? null) : null;
              // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): one row per letter with its state and the one next step; no configurable value.
              const state = pending ? (pending.status === "approved" && !wait ? { text: "Being made", tone: "bg-sky-50 text-sky-900" } : { text: brandText("Waiting for SLIT"), tone: "bg-amber-50 text-amber-900" })
                : ready ? { text: "Ready", tone: "bg-green-50 text-green-900" } : null;
              const sub = pending ? (wait ?? "Your letter is being made now.") : ready ? `${ready.letterNo ?? ""} · ${letterWhen(ready.readyAt ?? ready.createdAt)}`
                // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
                : c.available ? (c.needsApproval ? brandText("SLIT checks it first") : "Ready in a minute") : c.why;
              return (
                <li key={c.type} className="flex items-center gap-3 px-4 py-3" data-testid={`letter-row-${c.type}`}>
                  <button type="button" disabled={!pending && !ready && !c.available} onClick={() => (pending ?? ready ? setOpen((pending ?? ready)!.id) : setAsking(c))}
                    // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
                    className="min-w-0 flex-1 text-left disabled:cursor-not-allowed" data-testid={`ask-${c.type}`}>
                    <span className={`flex items-center gap-2 font-semibold ${pending || ready || c.available ? "text-foreground-900" : "text-foreground-500"}`}>{c.label}
                      {state ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${state.tone}`}>{state.text}</span> : null}</span>
                    <span className={`block text-sm ${wait ? "text-amber-900" : "text-foreground-600"}`}>{sub}</span>
                  </button>
                  {ready ? <button type="button" onClick={() => setPdf(ready)} data-testid={`download-${c.type}`}
                    className="min-h-[40px] shrink-0 rounded-lg bg-primary-600 px-3 text-sm font-semibold text-white"><i className="ri-download-2-line" aria-hidden="true" /> Download</button> : null}
                  {ready && c.available ? <button type="button" onClick={() => setAsking(c)} className="min-h-[40px] shrink-0 rounded-lg border border-background-300 px-3 text-sm font-semibold">New</button> : null}
                  {!pending && !ready ? (c.available ? <i className="ri-arrow-right-s-line text-xl text-foreground-500" aria-hidden="true" /> : <i className="ri-lock-line text-foreground-400" aria-hidden="true" />) : null}
                </li>
              );
            })}
          </ul>
          {acting ? <p className="text-sm text-foreground-600" data-testid="letters-switch-note">You are asking for this student in Switch view; the letter's history shows your name.</p> : null}
          {data.requests.length ? (
            <details className="rounded-2xl bg-white px-4 py-3 shadow-sm" data-testid="my-letters">
              <summary className="cursor-pointer font-semibold text-foreground-900">All my letters ({data.requests.length})</summary>
              <ul className="mt-2 divide-y divide-background-100">
                {data.requests.map((r) => (
                  <li key={r.id}><button type="button" onClick={() => setOpen(r.id)} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm">
                    <span className="min-w-0"><span className="block font-medium">{r.label}</span><span className="block text-foreground-600">{r.letterNo ? `${r.letterNo} · ` : ""}{letterWhen(r.readyAt ?? r.createdAt)}</span></span>
                    {/* // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value. */}
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TEXT[r.status].tone}`}>{r.status === "approved" && stuck[r.id] ? brandText("Waiting for SLIT") : STATUS_TEXT[r.status].label}</span>
                  </button></li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
      {asking ? <AskDrawer choice={asking} onClose={() => setAsking(null)} onDone={async (id) => { setAsking(null); await load(); setOpen(id); }} /> : null}
      {opened ? <RequestDrawer r={opened} wait={stuck[opened.id] ?? null} onClose={() => setOpen(null)} onOpenPdf={() => setPdf(opened)} /> : null}
      {pdf ? <PdfDrawer title={pdf.label} fileName={`${pdf.label} ${pdf.letterNo ?? ""}.pdf`.replace(/[^A-Za-z0-9 ._-]/g, "_")} load={() => letterBlob(pdf.id)} onClose={() => setPdf(null)} testId="letter-pdf" /> : null}
    </div>
  );
}

function AskDrawer({ choice, onClose, onDone }: { choice: LetterChoice; onClose: () => void; onDone: (id: string) => void }) {
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true); setError("");
    try {
      const r = await letterRequest(choice.type as LetterType, details.trim());
      // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
      if (r.status === "approved") await letterMake(r.id); // a missing detail leaves it with staff; the request shows that
      onDone(r.id);
    } catch (e) { setError(e instanceof Error ? e.message : "The request could not be sent."); setBusy(false); }
  };
  const other = choice.type === "other";
  // STUDENT-LETTERS-MORE: a leave letter request says the dates and the reason.
  const leave = choice.type === "leave";
  return (
    <Drawer title={choice.label} onClose={onClose} width="narrow" testId="letter-ask">
      <div className="space-y-4 py-4 text-[15px] text-foreground-800">
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        <p>{choice.needsApproval ? brandText("SLIT staff check this letter before it is made. You will get one email when it is ready.") : brandText("Your letter is made from your Skyline record. It is ready straight away if every detail is there.")}</p>
        <label className="block font-medium">{other ? "What should the letter say, and who is it for?" : leave ? "The dates of your leave (from and to) and the reason" : brandText("Anything SLIT should know? (optional)")}
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={4} maxLength={1000} className="mt-1 w-full rounded-lg border border-background-300 p-2" />
        </label>
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}
        <button type="button" disabled={busy || ((other || leave) && details.trim().length < 5)} onClick={() => void send()} data-testid="letter-send"
          className="min-h-[48px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : "Ask for this letter"}</button>
      </div>
    </Drawer>
  );
}

function RequestDrawer({ r, wait, onClose, onOpenPdf }: { r: LetterRequest; wait: string | null; onClose: () => void; onOpenPdf: () => void }) {
  const s = STATUS_TEXT[r.status];
  return (
    <Drawer title={r.label} onClose={onClose} width="narrow" testId="letter-request">
      <div className="space-y-4 py-4 text-[15px] text-foreground-800">
        {/* // rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value. */}
        <p className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold ${r.status === "approved" && wait ? STATUS_TEXT.requested.tone : s.tone}`}><i className={r.status === "approved" && wait ? STATUS_TEXT.requested.icon : s.icon} aria-hidden="true" />{r.status === "approved" && wait ? brandText("Waiting for SLIT") : s.label}</p>
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        {r.status === "requested" ? <p>{brandText("SLIT staff will check your request. You will get one email when it is answered.")}</p> : null}
        {r.status === "approved" ? <p>{wait ?? "Your letter is being made now."}</p> : null}
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        {r.status === "refused" ? <p><span className="font-semibold">Why: </span>{r.refusedReason}</p> : null}
        {r.status === "cancelled" ? <p><span className="font-semibold">{brandText("SLIT cancelled this letter:")} </span>{r.cancelledReason} It now checks as Not valid.</p> : null}
        {r.details ? <p className="rounded-lg bg-background-50 p-3"><span className="font-semibold">You wrote: </span>{r.details}</p> : null}
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        {r.status === "ready" ? <button type="button" onClick={onOpenPdf} className="min-h-[48px] w-full rounded-xl bg-primary-600 font-semibold text-white">Open letter</button> : null}
        <div>
          <h3 className="mb-2 font-semibold">History</h3>
          <ol className="space-y-2" data-testid="letter-history">
            {(r.history ?? []).map((h, i) => (
              <li key={i} className="rounded-lg bg-background-50 p-2 text-sm"><span className="font-semibold">{ACTION_TEXT[h.action] ?? h.action}</span> · {letterWhen(h.at)} · {h.by === "Student" ? "You" : h.by}{h.note && h.action !== "requested" ? <span className="block text-foreground-600">{h.note}</span> : null}</li>
            ))}
          </ol>
        </div>
      </div>
    </Drawer>
  );
}
