// INDUCTION-ONLINE (owner 2026-12-08): the student's online induction, one short dialog. 1 Your details (read-only, "Something's wrong?"
// asks staff for a change), 2 Health insurance (OSHC, international only) and an optional photo, 3 Checklist (one tick), 4 CCTV and the
// media consent (owner change 2026-12-08: both boxes pre-ticked, "Optional: untick if you don't agree..."), 5 Sign once. The database
// checks everything again (public.induction_submit) and records the induction; the signed PDF is built here from its values.
// rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the induction dialog's steps and checks; the database checks again; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/pages/agency/components/Dialog";
import DrawSignature from "@/pages/agency/components/DrawSignature";
import { openQualificationDocument } from "@/lib/qualification";
import {
  auDate, buildInductionPdf, fileToInductionFile, inductionForm, requestInductionChange, submitInduction,
  type InductionFile, type InductionForm, type InductionMedia, type InductionOshc,
} from "@/lib/induction";

const INPUT = "w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none";
const LABEL = "mb-1 block text-xs font-semibold text-foreground-700";
const BTN = "inline-flex items-center justify-center gap-1.5 rounded-md px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
// rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): upload size limit for the OSHC card and photo (the database refuses larger files too).
const MAX_FILE = 5 * 1024 * 1024;

type Step = "details" | "insurance" | "checklist" | "consent" | "sign" | "done";

export default function InductionDialog({ applicationId, onClose, onDone }: { applicationId: string; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState<InductionForm | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState<Step>("details");
  const [oshc, setOshc] = useState<InductionOshc>({ provider: "", policyNumber: "", expiry: "" });
  const [card, setCard] = useState<File | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  // Owner 2026-12-08: the two media consent boxes start ticked; the student may untick either one.
  const [media, setMedia] = useState<InductionMedia>({ publications: true, events: true });
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ open: boolean; note: string; sent: boolean }>({ open: false, note: "", sent: false });
  const [fieldError, setFieldError] = useState("");

  useEffect(() => {
    let live = true;
    inductionForm(applicationId).then((f) => {
      if (!live) return;
      setForm(f);
      setOshc({ provider: f.oshc.provider ?? "", policyNumber: f.oshc.policyNumber ?? "", expiry: f.oshc.expiry ?? "" });
      if (f.submission || f.inducted) setStep("done");
    }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [applicationId]);

  const steps = useMemo<Step[]>(() => ["details", "insurance", "checklist", "consent", "sign"], []);
  const index = steps.indexOf(step);
  const c = form?.template.content;

  const next = () => {
    setFieldError("");
    if (!form) return;
    if (step === "insurance") {
      if (!form.domestic) {
        if (!oshc.provider?.trim()) return setFieldError("Enter your health insurance (OSHC) provider.");
        if (!oshc.policyNumber?.trim()) return setFieldError("Enter your OSHC policy or membership number.");
        if (!oshc.expiry) return setFieldError("Enter your OSHC expiry date.");
        if (oshc.expiry < form.today) return setFieldError("Your OSHC has expired: enter the policy that covers you now.");
      }
      for (const f of [card, photo]) if (f && f.size > MAX_FILE) return setFieldError(`${f.name} is larger than 5 MB.`);
    }
    if (step === "checklist" && !confirmed) return setFieldError("Tick the box to confirm you received and understood each topic.");
    setStep(steps[index + 1]);
  };

  const sendProblem = async () => {
    setBusy(true); setFieldError("");
    try { await requestInductionChange(applicationId, problem.note.trim()); setProblem({ open: false, note: "", sent: true }); }
    catch (e) { setFieldError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const submit = async () => {
    if (!form || !signature) { setFieldError("Draw your signature."); return; }
    setBusy(true); setFieldError("");
    try {
      const answers = { oshc: form.domestic ? { provider: null, policyNumber: null, expiry: null } : oshc, topicsConfirmed: confirmed, cctvAcknowledged: true, media };
      const pdf = await buildInductionPdf({ form, signedOn: form.today, signature, oshc: answers.oshc, media });
      const files: [InductionFile | null, InductionFile | null] = [card && !form.domestic ? await fileToInductionFile(card) : null, photo ? await fileToInductionFile(photo) : null];
      await submitInduction({ form, answers, signature, pdf, oshcCard: files[0], photo: files[1] });
      setForm(await inductionForm(applicationId));
      setStep("done");
      onDone();
    } catch (e) { setFieldError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const d = form?.details;
  const detailRows: [string, string][] = d ? [
    ["Name", d.fullName], ["Student ID", d.studentId], ["Email", d.email], ["Mobile", d.mobile], ["Course", d.course], ["Date of birth", auDate(d.dob)],
    ["Gender", d.gender], ...(form?.domestic ? [] : [["Passport number", d.passportNumber], ["Visa number", d.visaNumber], ["Visa expiry", auDate(d.visaExpiry)]] as [string, string][]),
    ["Address", d.address], ["USI", d.usi], ["Emergency contact", [d.emergencyName, d.emergencyRelationship, d.emergencyPhone].filter(Boolean).join(" · ")],
  ] : [];

  const title = step === "done" ? "Induction complete" : "Complete your induction";
  const footer = !form || step === "done" ? <button type="button" className={`${BTN} border border-background-300 text-foreground-800`} onClick={onClose}>Close</button>
    : <>
      {index > 0 ? <button type="button" className={`${BTN} border border-background-300 text-foreground-800`} disabled={busy} onClick={() => { setFieldError(""); setStep(steps[index - 1]); }}>Back</button> : null}
      {step === "sign"
        ? <button type="button" className={`${BTN} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !signature} onClick={() => void submit()} data-testid="induction-submit">
            {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-quill-pen-line" aria-hidden="true" />}Sign and submit</button>
        : <button type="button" className={`${BTN} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !form.canSign} onClick={next} data-testid="induction-next">Continue</button>}
    </>;

  return (
    <Dialog open title={title} busy={busy} onClose={onClose} footer={footer}
      description={form && step !== "done" ? `Step ${index + 1} of ${steps.length}: ${["Your details", "Health insurance and photo", "Checklist", "CCTV and photo consent", "Sign"][index]}` : undefined}>
      <div data-testid="induction-dialog" className="space-y-4 text-sm text-foreground-800">
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
        {!form && !error ? <p className="text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading your induction…</p> : null}
        {form && step !== "done" && !form.canSign ? <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
          {form.qualificationReady ? `Your induction is not open (your application is ${form.statusLabel}).` : "Your enrolment is still being set up, so the induction cannot be signed yet. Please contact student support."}</p> : null}

        {form && step === "details" && d ? <>
          <p>Check your details. They come from your application and student record.</p>
          <dl className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="induction-details">
            {detailRows.map(([label, value]) => <div key={label} className="grid grid-cols-3 gap-2 px-3 py-1.5"><dt className="text-xs text-foreground-500">{label}</dt><dd className="col-span-2 break-words">{value || "—"}</dd></div>)}
          </dl>
          {problem.sent ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-green-800">Sent to student support. You can still complete your induction; staff will correct your record.</p> : null}
          {problem.open ? <div className="space-y-2 rounded-md border border-background-300 p-3">
            <label htmlFor="induction-problem" className={LABEL}>What is wrong?</label>
            <textarea id="induction-problem" rows={3} maxLength={1000} className={INPUT} value={problem.note} onChange={(e) => setProblem({ ...problem, note: e.target.value })} />
            <div className="flex gap-2">
              <button type="button" className={`${BTN} bg-foreground-900 text-white`} disabled={busy || problem.note.trim().length < 5} onClick={() => void sendProblem()}>Send to staff</button>
              <button type="button" className={`${BTN} border border-background-300`} onClick={() => setProblem({ ...problem, open: false })}>Cancel</button>
            </div>
          </div> : <button type="button" className="text-sm font-semibold text-primary-700 underline" onClick={() => setProblem({ ...problem, open: true })} data-testid="induction-something-wrong">Something&apos;s wrong?</button>}
        </> : null}

        {form && step === "insurance" ? <>
          {form.domestic ? <p>Health insurance (OSHC) is for international students only, so there is nothing to enter here.</p> : <>
            <p>Overseas Student Health Cover (OSHC) is a condition of your student visa (condition 8501). Enter the policy that covers you now.</p>
            <div><label htmlFor="oshc-provider" className={LABEL}>Provider *</label><input id="oshc-provider" className={INPUT} maxLength={120} value={oshc.provider ?? ""} onChange={(e) => setOshc({ ...oshc, provider: e.target.value })} /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="oshc-number" className={LABEL}>Policy / membership number *</label><input id="oshc-number" className={INPUT} maxLength={60} value={oshc.policyNumber ?? ""} onChange={(e) => setOshc({ ...oshc, policyNumber: e.target.value })} /></div>
              <div><label htmlFor="oshc-expiry" className={LABEL}>Expiry date *</label><input id="oshc-expiry" type="date" min={form.today} className={INPUT} value={oshc.expiry ?? ""} onChange={(e) => setOshc({ ...oshc, expiry: e.target.value })} /></div>
            </div>
            <div><label htmlFor="oshc-card" className={LABEL}>OSHC card (optional, PDF, JPG or PNG, up to 5 MB)</label>
              <input id="oshc-card" type="file" accept="application/pdf,image/jpeg,image/png" className="text-sm" onChange={(e) => setCard(e.target.files?.[0] ?? null)} /></div>
          </>}
          <div><label htmlFor="id-photo" className={LABEL}>Passport-size photo for your student ID card (optional, JPG or PNG, up to 5 MB)</label>
            <input id="id-photo" type="file" accept="image/jpeg,image/png" className="text-sm" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /></div>
        </> : null}

        {form && step === "checklist" && c ? <>
          <p>Read each topic. Open the policy or handbook where there is a link.</p>
          <ul className="max-h-72 divide-y divide-background-200 overflow-y-auto rounded-md border border-background-200" data-testid="induction-topics">
            {c.topics.map((t) => <li key={t.key} className="px-3 py-1.5">
              {t.link ? <a href={t.link} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary-700 underline">{t.label}<i className="ri-external-link-line ml-1" aria-hidden="true" /></a> : <span className="font-semibold">{t.label}</span>}
              {t.details?.length ? <ul className="mt-0.5 text-xs text-foreground-600">{t.details.map((x) => <li key={x}>→ {x}</li>)}</ul> : null}
            </li>)}
          </ul>
          <label className="flex items-start gap-2 rounded-md bg-background-100 p-3 font-semibold">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="induction-confirm-topics" />
            <span>{c.checklistConfirm}</span>
          </label>
        </> : null}

        {form && step === "consent" && c ? <>
          <section className="rounded-md border border-background-300 p-3">
            <h3 className="font-semibold">CCTV / video surveillance</h3>
            <p className="mt-1">{c.cctvIntro}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">{c.cctvPoints.map((x) => <li key={x}>{x}</li>)}</ul>
            <p className="mt-2 text-xs">{c.cctvStatement}</p>
            <p className="mt-2 text-xs font-semibold text-foreground-700">This is a condition of being on campus. Your signature at the end acknowledges it.</p>
          </section>
          <section className="rounded-md border border-background-300 p-3" data-testid="induction-media">
            <h3 className="font-semibold">Photo and media consent</h3>
            <p className="mt-1 rounded bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-900">{c.consentNote}</p>
            {c.consentChoices.map((x) => <label key={x.key} className="mt-2 flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={media[x.key]} onChange={(e) => setMedia({ ...media, [x.key]: e.target.checked })} data-testid={`induction-media-${x.key}`} />
              <span className="text-xs">{x.label}</span>
            </label>)}
            <p className="mt-2 text-xs text-foreground-600">{c.consentWithdrawal}</p>
          </section>
        </> : null}

        {form && step === "sign" && c ? <>
          <p>Sign once. Your signature and today&apos;s date (<b>{auDate(form.today)}</b>) go on:</p>
          <ul className="list-disc pl-5 text-xs">
            <li>the Student Induction Checklist declaration</li><li>the Student Enrolment Form declaration</li><li>the CCTV acknowledgement</li>
            <li>{media.publications || media.events ? "the photo / media consent (you are consenting to " + [media.publications && "publications", media.events && "future events"].filter(Boolean).join(" and ") + ")" : "not the photo / media consent: you left both boxes unticked"}</li>
          </ul>
          <DrawSignature onChange={setSignature} />
        </> : null}

        {form && step === "done" ? <>
          <p className="rounded-md bg-green-50 px-3 py-2 text-green-900" role="status"><i className="ri-checkbox-circle-line" aria-hidden="true" /> {form.placementPending ? "Thanks, your induction is complete. We'll confirm your class timetable shortly." : <>Your induction is complete{form.submission ? ` (signed ${auDate(form.submission.signedOn)})` : form.inducted ? ` (recorded ${auDate(form.inducted.on)})` : ""}. Your enrolment is now active.</>}</p>
          {form.viewer === "staff" && form.placementProblem ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900" role="alert"><b>Induction done: placement needs attention.</b> {form.placementProblem}</p> : null}
          {form.submission?.documents.filter((x) => x.kind === "induction").slice(0, 1).map((x) => <button key={x.id} type="button" className="text-sm font-semibold text-primary-700 underline" onClick={() => void openQualificationDocument(x.id)}>Download your signed induction form</button>)}
          {c?.afterSteps.length ? <div><h3 className="font-semibold">Next steps</h3>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs">{c.afterSteps.map((s) => <li key={s.title}><b>{s.title}</b>{s.text ? `: ${s.text}` : ""}{s.link ? <> <a className="text-primary-700 underline" href={s.link} target="_blank" rel="noopener noreferrer">Open</a></> : null}</li>)}</ol></div> : null}
        </> : null}

        {fieldError ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-800" data-testid="induction-error">{fieldError}</p> : null}
      </div>
    </Dialog>
  );
}
