import { rtoZone } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import PdfPages from "@/components/signing/PdfPages";
import { SignatureImage } from "@/components/assessment/SignatureField";
import { resultNoticeLine } from "@/lib/assessment/studentFlow";
import { setViewedAttempt } from "@/lib/viewAs";
import { ensureAcknowledgedCopy, loadPdfAttempt } from "@/lib/assessment/pdfTemplate/api";
import { attemptPdf, savePdf } from "@/lib/assessment/officialPdf";
import { reviewName } from "@/lib/assessment/pdfTemplate/student";
import type { PdfBundle } from "@/lib/assessment/pdfTemplate/output";
import LoadingState from "@/components/ui/LoadingState";

/**
 * ASM-PDF-TEMPLATE phase 3: the student's view of a submitted attempt on a workbook PDF (replaces the old results view for these
 * assessments): its state, once released the marks with the trainer's comments and the overall result, when the result notice was sent
 * (ASM-RESULT-NOTICE: no acknowledgement step since 2026-12-02; earlier acknowledgements still shown), and the workbook with everything
 * printed in place (drawn from the submission snapshot).
 */
const CARD = "rounded-2xl border border-background-200 bg-white p-4 sm:p-5";
const SECONDARY = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-background-300 bg-white px-4 py-2.5 text-sm font-semibold text-foreground-800 hover:border-primary-300 disabled:opacity-50";

export default function PdfResults({ attemptId, unit, receipt, otherAttempts, nextOpen }: {
  attemptId: string; unit: string; receipt: string | null; otherAttempts: { id: string; attemptNo: number; state: string; round?: number }[]; nextOpen: boolean;
}) {
  const [bundle, setBundle] = useState<PdfBundle | null>(null);
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [drawing, setDrawing] = useState(false);
  const load = async () => { try { setBundle(await loadPdfAttempt(attemptId)); } catch (e) { setError(e instanceof Error ? e.message : "The result did not load."); } };
  useEffect(() => { setBundle(null); setPdf(null); void load(); }, [attemptId]); // eslint-disable-line react-hooks/exhaustive-deps
  // MARK-FROM-ADMIN (owner 2026-12-02): the Switch view banner offers "Mark this submission" for the attempt on screen.
  useEffect(() => { setViewedAttempt(attemptId); return () => setViewedAttempt(null); }, [attemptId]);
  // acknowledged a final result: its acknowledged copy is stored (the sign-off copy stays), then shown as the official record
  useEffect(() => {
    if (!bundle) return;
    let off = false;
    void ensureAcknowledgedCopy(bundle).then((stored) => { if (stored && !off) void load(); }).catch((e) => { if (!off) setError(e instanceof Error ? e.message : "The acknowledged PDF was not stored."); });
    return () => { off = true; };
  }, [bundle]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>;
  if (!bundle) return <LoadingState variant="panel" label="Loading your result" className="p-6" />;
  const a = bundle.attempts.find((x) => x.attemptNo === bundle.attemptNo)!;
  const released = a.state === "returned" || a.state === "final";
  const t = bundle.template;
  const competent = a.outcome === "S";
  // ASM-OFFICE-USE (owner 2026-12-01 decision G): a final result shows once the office checks it (the database withholds the outcome until then)
  const finalising = a.state === "final" && !a.outcome;
  // ONE-RENDERER (owner 2026-12-02): "Show my workbook" and "Download the official PDF" are the same file as every staff screen shows
  // (the newest stored official copy of a final attempt; a returned attempt drawn live)
  const show = async () => { setDrawing(true); try { setPdf((await attemptPdf(bundle)).bytes); } catch (e) { setError(e instanceof Error ? e.message : "The workbook could not be drawn."); } finally { setDrawing(false); } };
  const download = async () => {
    try { savePdf((await attemptPdf(bundle)).bytes, `${unit.replace(/\W+/g, "-")}-attempt-${a.attemptNo}.pdf`); }
    catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be downloaded."); }
  };

  return <div className="mx-auto max-w-4xl space-y-4 pb-16" data-testid="pdf-results">
    <div className={CARD}>
      <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">{unit} · attempt {a.attemptNo}</p>
      {released ? <>
        {finalising ? <p className="mt-1 font-heading text-2xl font-bold text-primary-800" data-testid="result-finalising">Result being finalised</p>
          : <p className={`mt-1 font-heading text-2xl font-bold ${competent ? "text-green-700" : "text-amber-800"}`} data-testid="overall-outcome">{competent ? "Competent" : "Not Yet Competent"}</p>}
        {finalising ? <p className="mt-1 text-sm text-foreground-700">Your trainer has finished marking. The office is checking it; your result appears here once that is done.</p> : null}
        {a.overallFeedback ? <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-800">{a.overallFeedback}</p> : null}
        {a.signoff ? <p className="mt-2 text-xs text-foreground-500">Signed off by {a.signoff.signerName} on {new Date(a.signoff.signedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}</p> : null}
        {a.state === "returned" && nextOpen ? <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="resubmit">
          Your trainer has returned this attempt for resubmission. Attempt {a.attemptNo + 1} is open with your answers filled in. <Link to="?" className="font-semibold underline">Open attempt {a.attemptNo + 1}</Link></div> : null}
      </> : <p className="mt-1 text-sm text-foreground-800" data-testid="submitted"><i className="ri-time-line mr-1 text-primary-600" aria-hidden="true" />Submitted{a.submittedAt ? ` on ${new Date(a.submittedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}` : ""}{receipt ? ` · receipt ${receipt}` : ""}. Your trainer is marking it.</p>}
      {a.snapshot ? <p className="mt-2 font-mono text-2xs text-foreground-400">Submission snapshot SHA-256 {a.snapshot.hash}</p> : null}
    </div>

    {released ? <div className={CARD} data-testid="result-marks">
      {t.tasks.map((tk) => {
        const r = a.taskResults.find((x) => x.taskId === tk.number);
        return <section key={tk.number} className="mb-4 last:mb-0">
          <div className="flex items-start justify-between gap-2"><h2 className="font-heading text-base font-semibold text-foreground-950">Task {tk.number} · {tk.title}</h2>
            {r?.outcome ? <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.outcome === "S" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`}>{r.outcome === "S" ? "Satisfactory" : "Not satisfactory"}</span> : null}</div>
          {r?.feedback ? <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-700">{r.feedback}</p> : null}
          <ul className="mt-2 divide-y divide-background-100">{t.questions.filter((q) => String(q.task) === tk.number).map((q) => { const m = a.results.find((x) => x.questionId === q.key && !x.criterionId); return <li key={q.key} className="flex items-start gap-3 py-2 text-sm">
            <span className="w-28 shrink-0 font-semibold text-foreground-900">{reviewName(t, q)}</span>
            <span className="min-w-0 flex-1 text-foreground-700"><span className="line-clamp-1">{q.label}</span>{m?.feedback ? <span className="mt-0.5 block whitespace-pre-wrap text-foreground-600">{m.feedback}</span> : null}</span>
            {m?.outcome ? <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${m.outcome === "S" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`}>{m.outcome === "S" ? "Yes" : "No"}{m.carried ? ` · attempt ${m.carried.attemptNo}` : ""}</span> : null}
          </li>; })}</ul>
        </section>;
      })}
    </div> : null}

    {/* ASM-RESULT-NOTICE (owner 2026-12-02): no acknowledgement step; the student is told when their result notice was sent, and an
        acknowledgement signed before this change is still shown (read-only). */}
    {released ? <ResultNotice state={a.state} notifiedAt={a.resultNotifiedAt} finalising={finalising} legacy={a.acknowledgement} /> : null}

    <div className={`${CARD} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-heading text-base font-semibold text-foreground-950">Your workbook</h2>
        <div className="flex gap-2">
          {a.output ? <button type="button" className={SECONDARY} onClick={() => void download()} data-testid="download-final">Download the official PDF</button> : null}
          {!pdf ? <button type="button" className={SECONDARY} disabled={drawing} onClick={() => void show()} data-testid="show-workbook">{drawing ? "Drawing…" : "Show my workbook"}</button> : null}
        </div></div>
      <p className="text-xs text-foreground-500">{released ? "Your answers, your trainer's marks and the signatures, printed on the workbook." : "Your answers as you submitted them, printed on the workbook."}{a.output ? <span data-testid="official-pdf">{a.output.kind === "acknowledged"
        ? ` Official record: the copy stored after your acknowledgement (SHA-256 ${a.output.pdfSha256.slice(0, 16)}…); the copy stored at sign-off is kept too.`
        : ` Official record: the copy stored at sign-off (SHA-256 ${a.output.pdfSha256.slice(0, 16)}…).`}</span> : null}</p>
      {pdf ? <div className="rounded-xl bg-background-200 p-2" data-testid="stamped-workbook"><PdfPages source={pdf} maxWidth={820} lazy /></div> : null}
    </div>
    {otherAttempts.length ? <p className="text-sm text-foreground-600">Other attempts: {otherAttempts.map((x) => <Link key={x.id} to={`?results=${x.id}`} className="mr-2 underline">Attempt {x.attemptNo}{otherAttempts.some((o) => (o.round ?? 1) > 1) ? ` (round ${x.round ?? 1})` : ""}</Link>)}</p> : null}
  </div>;
}

/**
 * ASM-RESULT-NOTICE (owner 2026-12-02): what replaced the acknowledgement. The student signs nothing after marking; this says when the
 * result notice (result, feedback, appeal rights) was sent, or that it follows office use. An acknowledgement signed before the change is
 * shown as it was recorded (read-only, also in Switch view: there is nothing to sign).
 */
function ResultNotice({ state, notifiedAt, finalising, legacy }: { state: string; notifiedAt?: string | null; finalising: boolean; legacy: PdfBundle["attempts"][number]["acknowledgement"] }) {
  const line = resultNoticeLine(state, notifiedAt, finalising);
  if (!line && !legacy) return null;
  return <div className={`${CARD} space-y-2`} data-testid="result-notice">
    {line ? <p className="text-sm text-foreground-800" data-testid={notifiedAt ? "result-notified" : "result-notice-pending"}><i className={`${notifiedAt ? "ri-mail-check-line" : "ri-time-line"} mr-1 text-primary-600`} aria-hidden="true" />{line}</p> : null}
    {legacy ? <div className="rounded-xl border border-green-200 bg-green-50 p-3" data-testid="acknowledged"><p className="text-sm font-semibold text-green-800">Acknowledged by {legacy.signerName} on {new Date(legacy.signedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}</p>
      <SignatureImage png={legacy.signaturePng} name={legacy.signerName} className="mt-1" /><p className="mt-1 text-xs text-green-800">Printed on the summary sheet for this attempt.</p></div> : null}
  </div>;
}
