import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { inSwitchView } from "@/lib/viewAs";
import {
  ACTION_TEXT, STATUS_TEXT, letterBlob, letterMake, letterRequest, letterWhen, lettersMine,
  type LetterChoice, type LetterRequest, type LetterType,
} from "@/lib/studentLetters";

/**
 * STUDENT-LETTERS (owner 2026-12-23): Letters in the student portal. The student asks for a letter; enrolment, holiday / term break and
 * bank or address letters are made at once when Skyline has every detail, the others after SLIT approves them. Each request shows its
 * progress and history in a drawer (?open=<id>). In Switch view the admin asks for the student (STUDENT-LETTERS-SWITCH-VIEW).
 */
export default function MyLettersPage() {
  const [params, setParams] = useSearchParams();
  // STUDENT-LETTERS-SWITCH-VIEW: in Switch view the admin asks for the student; the history names the admin.
  const acting = inSwitchView();
  const [data, setData] = useState<{ choices: LetterChoice[]; requests: LetterRequest[] } | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState<LetterChoice | null>(null);
  const [pdf, setPdf] = useState<LetterRequest | null>(null);
  const open = params.get("open");
  const load = useCallback(async () => {
    try { setData(await lettersMine()); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Your letters could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  const opened = data?.requests.find((r) => r.id === open) ?? null;

  return (
    <div className="mx-auto max-w-2xl space-y-5 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground-900">Letters</h1>
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        <p className="mt-1 text-[15px] text-foreground-700">Ask SLIT for a letter. Most are ready in a minute; some need staff to check them first.</p>
      </div>
      {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-[15px] text-red-800">{error} <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button></p> : null}
      {!data && !error ? <LoadingState variant="panel" label="Loading your letters" /> : null}
      {data ? (
        <>
          <section aria-labelledby="ask-h" className="space-y-2">
            <h2 id="ask-h" className="text-lg font-semibold text-foreground-900">Ask for a letter</h2>
            <ul className="space-y-2">
              {data.choices.map((c) => {
                // LETTER-OPEN (owner 2026-12-23: "after request allow to download in case u need"): a letter already asked for opens its request
                // (progress, and the download once it is ready); the latest ready letter of the kind can be downloaded from here too.
                // rule-policy: technical letter-open 2026-12-23 owner (LETTER-OPEN): a letter already asked for opens its request and its download; no configurable value.
                const pending = data.requests.find((r) => r.type === c.type && (r.status === "requested" || r.status === "approved"));
                // rule-policy: technical letter-open 2026-12-23 owner (LETTER-OPEN): a letter already asked for opens its request and its download; no configurable value.
                const ready = data.requests.find((r) => r.type === c.type && r.status === "ready" && r.hasFile);
                const clickable = c.available || !!pending;
                const st = pending ? STATUS_TEXT[pending.status] : null;
                return (
                <li key={c.type} className="overflow-hidden rounded-xl border border-background-200 bg-white">
                  <button type="button" disabled={!clickable} onClick={() => (pending ? setOpen(pending.id) : setAsking(c))} data-testid={`ask-${c.type}`}
                    // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left disabled:cursor-not-allowed disabled:bg-background-50">
                    <span className="min-w-0">
                      <span className={`block font-semibold ${clickable ? "text-foreground-900" : "text-foreground-500"}`}>{c.label}</span>
                      {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                      <span className="block text-sm text-foreground-600">{pending ? "Asked for: open it to see its progress" : c.available ? (c.needsApproval ? "SLIT checks it first" : "Ready straight away") : c.why}</span>
                    </span>
                    {st ? <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold ${st.tone}`}><i className={st.icon} aria-hidden="true" />{st.label}</span>
                      : c.available ? <i className="ri-arrow-right-s-line text-xl text-foreground-500" aria-hidden="true" /> : <i className="ri-lock-line text-foreground-400" aria-hidden="true" />}
                  </button>
                  {ready ? <button type="button" onClick={() => setPdf(ready)} data-testid={`download-${c.type}`}
                    className="flex min-h-[44px] w-full items-center gap-2 border-t border-background-100 px-4 text-left text-sm font-semibold text-primary-700">
                    <i className="ri-download-2-line" aria-hidden="true" />Download your letter {ready.letterNo ?? ""} ({letterWhen(ready.readyAt ?? ready.createdAt)})</button> : null}
                </li>
                );
              })}
            </ul>
            {acting ? <p className="text-sm text-foreground-600" data-testid="letters-switch-note">You are asking for this student in Switch view; the letter's history shows your name.</p> : null}
          </section>
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          <section aria-labelledby="mine-h" className="space-y-2">
            <h2 id="mine-h" className="text-lg font-semibold text-foreground-900">My letters</h2>
            {!data.requests.length ? <p className="rounded-xl bg-background-50 p-4 text-[15px] text-foreground-700">You have not asked for a letter yet.</p> : (
              <ul className="space-y-2" data-testid="my-letters">
                {data.requests.map((r) => {
                  const s = STATUS_TEXT[r.status];
                  return (
                    <li key={r.id} className="rounded-xl border border-background-200 bg-white p-3">
                      <button type="button" onClick={() => setOpen(r.id)} className="flex w-full items-start justify-between gap-3 text-left">
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground-900">{r.label}</span>
                          <span className="block text-sm text-foreground-600">{r.letterNo ? `${r.letterNo} · ` : ""}{letterWhen(r.readyAt ?? r.createdAt)}</span>
                        </span>
                        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold ${s.tone}`}><i className={s.icon} aria-hidden="true" />{s.label}</span>
                      </button>
                      {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
                      {r.status === "ready" ? <button type="button" onClick={() => setPdf(r)} className="mt-2 min-h-[44px] w-full rounded-lg bg-primary-600 font-semibold text-white">Open letter</button> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      ) : null}
      {asking ? <AskDrawer choice={asking} onClose={() => setAsking(null)} onDone={async (id) => { setAsking(null); await load(); setOpen(id); }} /> : null}
      {opened ? <RequestDrawer r={opened} onClose={() => setOpen(null)} onOpenPdf={() => setPdf(opened)} /> : null}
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
  return (
    <Drawer title={choice.label} onClose={onClose} width="narrow" testId="letter-ask">
      <div className="space-y-4 py-4 text-[15px] text-foreground-800">
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        <p>{choice.needsApproval ? "SLIT staff check this letter before it is made. You will get one email when it is ready." : "Your letter is made from your Skyline record. It is ready straight away if every detail is there."}</p>
        <label className="block font-medium">{other ? "What should the letter say, and who is it for?" : "Anything SLIT should know? (optional)"}
          {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={4} maxLength={1000} className="mt-1 w-full rounded-lg border border-background-300 p-2" />
        </label>
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}
        <button type="button" disabled={busy || (other && details.trim().length < 5)} onClick={() => void send()} data-testid="letter-send"
          className="min-h-[48px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : "Ask for this letter"}</button>
      </div>
    </Drawer>
  );
}

function RequestDrawer({ r, onClose, onOpenPdf }: { r: LetterRequest; onClose: () => void; onOpenPdf: () => void }) {
  const s = STATUS_TEXT[r.status];
  // LETTER-RETRY (owner 2026-12-23: "it is stuck on student side"): an approved letter still being made is tried again once when it is opened
  // (the database refuses anything not allowed); a missing detail still leaves it with staff.
  const [tried, setTried] = useState("");
  useEffect(() => {
    // rule-policy: technical letter-preview 2026-12-23 owner (LETTER-PREVIEW): business card editor fields and display; no configurable value.
    if (r.status !== "approved" || r.hasFile || tried === r.id) return;
    setTried(r.id);
    void letterMake(r.id).then((res) => { if (res.ok) announceDataChanged(); });
  }, [r.id, r.status, r.hasFile, tried]);
  return (
    <Drawer title={r.label} onClose={onClose} width="narrow" testId="letter-request">
      <div className="space-y-4 py-4 text-[15px] text-foreground-800">
        <p className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold ${s.tone}`}><i className={s.icon} aria-hidden="true" />{s.label}</p>
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        {r.status === "requested" ? <p>SLIT staff will check your request. You will get one email when it is answered.</p> : null}
        {r.status === "approved" ? <p>Your letter is being made. If a detail is missing from your record, SLIT staff will finish it.</p> : null}
        {/* // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value. */}
        {r.status === "refused" ? <p><span className="font-semibold">Why: </span>{r.refusedReason}</p> : null}
        {r.status === "cancelled" ? <p><span className="font-semibold">SLIT cancelled this letter: </span>{r.cancelledReason} It now checks as Not valid.</p> : null}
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
