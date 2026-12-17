import { useEffect, useState } from "react";
import { centsToDollars, decideApproval } from "@/lib/financeAdmin";
import { coursesNotFound, dollarsToCents, offerTuition, setOfferTuition, type OfferTuition, type OfferTuitionCourse, type TuitionChoice } from "@/lib/offerTuition";
import { useDataChanged } from "@/lib/liveData";

/**
 * OFFER-TUITION (owner 2026-12-14): the tuition of each course on the offer: Standard, the agency's scholarship (pre-filled), a promo code,
 * or a manual tuition. The agency default or a code at its amount, a lower amount or none apply at once; a bigger scholarship or a manual
 * tuition waits for the CEO (with the reason), and the offer cannot be sent meanwhile. The CEO approves or rejects here or in Finance › Approvals.
 */
export default function OfferTuitionPanel({ applicationId, onChanged, onCoursesMissing }: { applicationId: string; onChanged: (t: OfferTuition) => void; onCoursesMissing?: (count: number) => void }) {
  const [data, setData] = useState<OfferTuition | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState("");
  // OFFER-TUITION-SLUG: a course stored by anything but its id would show $0 tuition: "Course not found" instead, and Send stays blocked.
  const load = () => void offerTuition(applicationId).then(async (t) => {
    const lost = await coursesNotFound(t.courses.map((c) => c.courseId));
    setData(t); setMissing(lost); onChanged(t); onCoursesMissing?.(lost.length);
  }, (e: Error) => setError(e.message));
  useEffect(load, [applicationId]); // eslint-disable-line react-hooks/exhaustive-deps
  useDataChanged(load);
  if (error && !data) return <p className="text-xs text-red-700" data-testid="offer-tuition-error">{error}</p>;
  if (!data) return null;
  return (
    <div className="mt-2 space-y-2" data-testid="offer-tuition">
      {data.courses.map((c) => missing.includes(c.courseId)
        ? <p key={c.courseId} className="rounded-md border border-red-300 bg-red-50 px-2.5 py-2 text-xs font-semibold text-red-800" data-testid="offer-tuition-course-missing">Course not found: check the application's course</p>
        : <CourseTuition key={c.courseId} data={data} course={c} applicationId={applicationId} onSaved={(t) => { setData(t); onChanged(t); }} />)}
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}

const CHOICES: { value: TuitionChoice; label: string }[] = [
  { value: "standard", label: "Standard tuition" }, { value: "agency", label: "Agency scholarship" }, { value: "promo", label: "Promo code" }, { value: "override", label: "Manual tuition (CEO approves)" },
];

function CourseTuition({ data, course, applicationId, onSaved }: { data: OfferTuition; course: OfferTuitionCourse; applicationId: string; onSaved: (t: OfferTuition) => void }) {
  const s = course.state;
  const current: TuitionChoice = (s.choice as TuitionChoice) ?? "standard";
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<TuitionChoice>(current);
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const awaiting = s.status === "awaiting_ceo";
  const locked = data.signed || !data.canSet;
  const typedCents = amount.trim() ? dollarsToCents(amount) : null;
  // The CEO is asked when the scholarship is above the approved amount (agency default / code) or for any manual tuition.
  const approvedCents = choice === "agency" ? data.agencyDefault?.cents ?? null : null;
  const needsCeo = choice === "override" || (choice === "agency" && typedCents !== null && approvedCents !== null && typedCents > approvedCents);

  const start = () => {
    setChoice(current); setCode(s.code ?? ""); setReason("");
    setAmount(current === "override" ? String((s.overrideCents ?? 0) / 100) : s.scholarshipCents ? String(s.scholarshipCents / 100) : "");
    setEditing(true); setError("");
  };
  const save = async () => {
    setBusy("save"); setError("");
    try {
      if ((choice === "override" || (choice !== "standard" && amount.trim())) && typedCents === null) throw new Error("Enter the amount in dollars.");
      const t = await setOfferTuition(applicationId, course.courseId, {
        choice, code: choice === "promo" ? code.trim() : undefined, reason: reason.trim() || undefined,
        amountCents: choice === "agency" || choice === "promo" ? typedCents : undefined, overrideCents: choice === "override" ? typedCents : undefined,
      });
      setEditing(false); onSaved(t);
    } catch (e) { setError(e instanceof Error ? e.message : "The tuition could not be saved."); }
    finally { setBusy(""); }
  };
  const decide = async (decision: "approve" | "reject") => {
    if (!course.approvalId) return;
    setBusy(decision); setError("");
    try { await decideApproval(course.approvalId, decision, comment, "ceo"); onSaved(await offerTuition(applicationId)); setComment(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The decision could not be saved."); }
    finally { setBusy(""); }
  };

  return (
    <div className="rounded-md border border-background-200 bg-background-50 px-2.5 py-2 text-sm" data-testid="offer-tuition-course" data-choice={current} data-status={s.status ?? ""}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground-900">{course.code ?? course.courseId} tuition</p>
        {!editing ? (
          <button type="button" onClick={start} disabled={locked || awaiting} data-testid="offer-tuition-change"
            title={data.signed ? "The offer is signed: change the tuition with a scholarship on the payment plan" : awaiting ? "Waiting for the CEO" : undefined}
            className="text-xs font-medium text-foreground-700 underline underline-offset-2 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50">Change tuition</button>
        ) : null}
      </div>
      {course.legacyPercent && !s.applies ? (
        <p className="mt-1 text-xs text-foreground-600">Saved earlier with a {course.legacyPercent}% discount; choose the tuition again to use a scholarship instead.</p>
      ) : null}
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-foreground-600">Standard tuition</dt><dd className="text-right text-foreground-900">{course.standardCents !== null ? centsToDollars(course.standardCents) : "not set"}</dd>
        {s.applies && s.choice !== "standard" ? <>
          <dt className="text-foreground-600">{s.choice === "override" ? "Manual tuition" : s.label}</dt>
          <dd className="text-right text-emerald-800">{s.choice === "override" ? `difference ${centsToDollars((s.finalCents ?? 0) - (course.standardCents ?? 0))}` : `− ${centsToDollars(s.scholarshipCents)}`}</dd>
        </> : null}
        <dt className="font-semibold text-foreground-950">Final tuition</dt>
        <dd className="text-right font-semibold text-foreground-950" data-testid="offer-tuition-final">{centsToDollars(s.applies ? s.finalCents : course.standardCents)}</dd>
      </dl>
      {s.virtual ? <p className="mt-1 text-xs text-foreground-600">Pre-filled from the agency's default scholarship.</p> : null}
      {awaiting ? (
        <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950" data-testid="offer-tuition-awaiting">
          <p className="font-semibold">Awaiting CEO approval: the offer can be sent once the CEO approves.</p>
          <p className="mt-0.5">Asked by {course.requestedBy ?? "staff"}{course.reason ? <>: {course.reason}</> : null}</p>
          {data.canDecide && course.approvalId ? (
            <div className="mt-2 space-y-1.5">
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Reason (needed to reject)" data-testid="offer-tuition-comment"
                className="w-full rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm text-foreground-900" />
              <div className="flex gap-2">
                <button type="button" onClick={() => void decide("approve")} disabled={Boolean(busy)} data-testid="offer-tuition-approve" className="h-8 rounded-lg bg-primary-500 px-3 text-xs font-medium text-background-50 disabled:opacity-60">Approve</button>
                <button type="button" onClick={() => void decide("reject")} disabled={Boolean(busy) || !comment.trim()} data-testid="offer-tuition-reject"
                  title={!comment.trim() ? "Enter the reason first" : undefined} className="h-8 rounded-lg border border-background-300 px-3 text-xs font-medium text-foreground-800 disabled:cursor-not-allowed disabled:opacity-60">Reject</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      {!awaiting && course.lastDecision && course.lastDecision !== "approved" ? (
        <p className="mt-1 text-xs text-red-800" data-testid="offer-tuition-rejected">The CEO rejected the requested tuition{course.decidedBy ? ` (${course.decidedBy})` : ""}: {course.decisionComment ?? ""}. It went back to {s.choice === "standard" || !s.applies ? "the standard tuition" : s.label}.</p>
      ) : null}
      {editing ? (
        <div className="mt-2 space-y-2 border-t border-background-200 pt-2" data-testid="offer-tuition-form">
          <div className="flex flex-wrap gap-1.5">
            {CHOICES.map((o) => {
              const unavailable = o.value === "agency" && !data.agencyDefault;
              return <button key={o.value} type="button" disabled={unavailable} onClick={() => { setChoice(o.value); setAmount(o.value === "agency" && data.agencyDefault ? String(data.agencyDefault.cents / 100) : ""); }}
                title={unavailable ? "The agency has no default scholarship" : undefined} data-testid={`offer-tuition-choice-${o.value}`}
                className={`rounded-full border px-2.5 py-1 text-xs ${choice === o.value ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : "border-background-300 text-foreground-700"} disabled:cursor-not-allowed disabled:opacity-50`}>{o.label}</button>;
            })}
          </div>
          {choice === "agency" && data.agencyDefault ? <p className="text-xs text-foreground-600">{data.agencyDefault.name}: {centsToDollars(data.agencyDefault.cents)} (lower it or keep it without approval; more goes to the CEO)</p> : null}
          {choice === "promo" ? (
            <label className="block text-xs text-foreground-700">Promo code
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="offer-tuition-code" className="mt-0.5 w-full rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm" />
            </label>
          ) : null}
          {choice !== "standard" ? (
            <label className="block text-xs text-foreground-700">{choice === "override" ? "Tuition for this student ($)" : choice === "promo" ? "Scholarship ($, blank = the code's amount)" : "Scholarship ($)"}
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" data-testid="offer-tuition-amount" className="mt-0.5 w-full rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm" />
            </label>
          ) : null}
          {needsCeo || choice === "promo" ? (
            <label className="block text-xs text-foreground-700">Reason{needsCeo ? " (the CEO sees it)" : " (needed above the code's amount)"}
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} data-testid="offer-tuition-reason" className="mt-0.5 w-full rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm" />
            </label>
          ) : null}
          {error ? <p className="text-xs text-red-700" data-testid="offer-tuition-form-error">{error}</p> : null}
          <div className="flex gap-2">
            <button type="button" onClick={() => void save()} disabled={Boolean(busy) || (needsCeo && !reason.trim())} data-testid="offer-tuition-save"
              title={needsCeo && !reason.trim() ? "Give the reason for the CEO" : undefined}
              className="h-8 rounded-lg bg-primary-500 px-3 text-xs font-medium text-background-50 disabled:cursor-not-allowed disabled:opacity-60">{needsCeo ? "Send to the CEO" : "Save"}</button>
            <button type="button" onClick={() => setEditing(false)} className="h-8 rounded-lg border border-background-300 px-3 text-xs font-medium text-foreground-700">Cancel</button>
          </div>
        </div>
      ) : error ? <p className="mt-1 text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
