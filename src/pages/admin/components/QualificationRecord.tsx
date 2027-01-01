import { rtoZone } from "@/lib/brandText";
import { melDay } from "@/lib/annualReports";
import { useEffect, useState } from "react";
import RuleGate from "@/components/compliance/RuleGate";
import { ruleLets, useRuleCheck } from "@/lib/complianceRules";
import { Link } from "react-router-dom";
import { institutionToday } from "@/lib/timeZone";
import { supabase } from "@/pages/admin/lib/supabase";
import MissedClassesBox, { useDeferralMissed } from "@/components/qualification/MissedClassesBox";
import { Button, Card, Modal } from "@/pages/admin/components/ui";
import {
  addQualificationDocument, openQualificationDocument, closeQualificationTask, DOCUMENT_KIND_LABELS, formatQualificationDate,
  decideDeferral, deferralReturnOptions, startQualificationLater, startNextQualification, setQualificationCoe, qualificationAgencyOptions, setQualificationAgency, type QualificationAgencyOption, listDeferralRequests, requestDeferral, returnOptionLabel, type ReturnOption, setQualificationDates, setQualificationStatus, leaveQualificationPackage, TASK_KIND_LABELS, undoQualification,
  type DeferralRequest, type QualificationDetail, type QualificationTask,
} from "@/lib/qualification";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { addDays } from "@/lib/hrTime";

const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const today = () => institutionToday();

export function TasksCard({ tasks, onClose }: { tasks: QualificationTask[]; onClose: (t: QualificationTask) => void }) {
  if (!tasks.length) return null;
  return (
    <Card className="mt-4">
      <h2 className="border-b border-background-200 px-4 py-3 font-heading text-[15px] font-semibold text-foreground-900">Tasks</h2>
      <ul className="divide-y divide-background-100" data-testid="qualification-tasks">{tasks.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
          <span>
            <b className="font-medium text-foreground-900">{t.title}</b>
            <span className="ml-2 text-xs text-foreground-500">{TASK_KIND_LABELS[t.kind]}{t.dueOn ? ` · due ${formatQualificationDate(t.dueOn)}` : ""}</span>
            {t.detail ? <span className="block text-xs text-foreground-600">{t.detail}</span> : null}
            {t.prismsReference ? <span className="block text-xs text-foreground-600">PRISMS reference {t.prismsReference}</span> : null}
            {t.kind === "prisms_report" ? <VisaChangeSteps taskId={t.id} /> : null}
          </span>
          {t.status === "open" ? <Button size="sm" variant="outline" onClick={() => onClose(t)}>Close task</Button> : <span className="text-xs text-green-800">Done {t.closedAt ? new Date(t.closedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() }) : ""}</span>}
        </li>))}
      </ul>
    </Card>
  );
}

/** COMPLIANCE-RULES (owner 2026-12-23): a deferral, suspension or cancellation is Not finished until the PRISMS date, proof and student letter are there; the days left show. */
function VisaChangeSteps({ taskId }: { taskId: string }) {
  const { check, recheck } = useRuleCheck("visa_change", taskId, "finish");
  return <span className="mt-1.5 block"><RuleGate check={check} recheck={recheck} compact testId={`visa-steps-${taskId}`} /></span>;
}

export function PersonalDocuments({ q, onError }: { q: QualificationDetail; onError: (message: string) => void }) {
  return (
    <Card className="mt-4">
      <div className="border-b border-background-200 px-4 py-3"><h2 className="font-heading text-[15px] font-semibold text-foreground-900">Personal documents <span className="font-normal text-foreground-500">{q.personalDocuments?.length ?? 0}</span></h2>
        <p className="text-xs text-foreground-600">From the <Link className="underline" to={`/admin/students/${q.studentId}`}>student's record</Link>: passport, visa, English test… (not copied onto the Qualification).</p></div>
      {q.personalDocuments?.length ? <ul className="divide-y divide-background-100" data-testid="qualification-personal-documents">{q.personalDocuments.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm" data-current={d.isCurrent}>
          <span><b className="font-medium text-foreground-900">{d.category}</b> <span className="text-xs text-foreground-500">{d.fileName}{d.isCurrent ? "" : " · earlier version"} · {formatQualificationDate(d.createdAt)}</span></span>
          <Button size="sm" variant="ghost" icon="ri-external-link-line" onClick={() => void openPersonal(d.bucket, d.path).catch((e) => onError(e instanceof Error ? e.message : String(e)))}>Open</Button>
        </li>))}</ul> : <p className="px-4 py-3 text-sm text-foreground-500">None on the student record.</p>}
    </Card>
  );
}

export function QualificationHistory({ q, open }: { q: QualificationDetail; open: (id: string) => void }) {
  return (
    <Card className="mt-4">
      <h2 className="border-b border-background-200 px-4 py-3 font-heading text-[15px] font-semibold text-foreground-900">History</h2>
      <ol className="divide-y divide-background-100" data-testid="qualification-history">{q.history.map((h) => (
        <li key={h.id} className="px-4 py-2.5 text-sm">
          <p className="text-foreground-900">{h.from ? <>{h.fromLabel} <i className="ri-arrow-right-line" aria-hidden="true" /> </> : null}<b>{h.toLabel}</b>
            <span className="ml-2 text-xs text-foreground-500">effective {formatQualificationDate(h.effectiveOn)} · {h.by || "System"} · {new Date(h.at).toLocaleString("en-AU", { timeZone: rtoZone() })}</span></p>
          {h.reason ? <p className="text-xs text-foreground-700">{h.reason}</p> : null}
          {h.note ? <p className="whitespace-pre-wrap text-xs text-foreground-600">{h.note}</p> : null}
          {h.evidenceId ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => open(h.evidenceId!)}>Evidence</button> : null}
        </li>))}
      </ol>
    </Card>
  );
}

/** DEFERRAL-REQUESTS (owner, 2026-12-04: "a student going to Deferred needs an Admin's approval: Deferral requested, then Deferral approved
 * or Deferral rejected, all in popups"). With no request waiting it records the student's request (reason from the list, dates checked
 * by the database, note, evidence); with one waiting, an Admin / RTO Manager approves it (the Qualification becomes Deferred with those
 * dates) or rejects it with a reason; other staff see that it is waiting. */
// rule-policy: technical deferral-requests 2026-12-04 owner (DEFERRAL-REQUESTS): request, then approve or reject; no configurable value.
export function DeferralDialog({ q, onClose, onDone, decision }: { q: QualificationDetail; onClose: () => void; onDone: (msg: string) => void; decision?: "approve" | "reject" }) {
  const [requests, setRequests] = useState<DeferralRequest[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reasonId, setReasonId] = useState("");
  const [note, setNote] = useState("");
  const [effectiveOn, setEffectiveOn] = useState(today());
  const [resumeDate, setResumeDate] = useState("");
  const [evidence, setEvidence] = useState<File | null>(null);
  const [approve, setApprove] = useState<boolean | null>(decision ? decision === "approve" : null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    listDeferralRequests(q.id).then((r) => { if (live) setRequests(r); }, (e) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [q.id]);
  const pending = requests?.find((r) => r.status === "pending") ?? null;
  // DEFERRAL-ADMIN-DIRECT (owner, 2026-12-04: "admin can't request deferral; admin can only defer or reject"): with no request waiting, an
  // Admin / RTO Manager defers the student here (the request is recorded and approved in one step, so the dates are checked the same way).
  // rule-policy: technical deferral-admin-direct 2026-12-04 owner (DEFERRAL-ADMIN-DIRECT): an Admin defers or rejects, never requests; other staff request; no configurable value.
  const direct = !pending && q.canChange;
  // DEFERRAL-VIEW-SPEED (owner, 2026-12-04): the days away and the classes each unit would miss, for the request and for the decision (Admins)
  const missedFrom = pending ? pending.effectiveOn : effectiveOn, missedTo = pending ? pending.resumeDate : resumeDate;
  const { missed, loading: missedLoading } = useDeferralMissed(q.id, missedFrom, missedTo, "admin", Boolean(requests && q.canChange));
  // DEFERRAL-RETURN-AT-UNIT-START (owner, 2026-12-04): "Back on" is a day one of the student's units starts (the database refuses others)
  const [returns, setReturns] = useState<ReturnOption[] | null>(null);
  useEffect(() => {
    let live = true;
    setReturns(null);
    if (!effectiveOn) return;
    deferralReturnOptions(q.id, effectiveOn).then((r) => { if (live) { setReturns(r); setResumeDate((d) => (r.some((o) => o.date === d) ? d : "")); } }, () => { if (live) setReturns([]); });
    return () => { live = false; };
  }, [q.id, effectiveOn]);
  const reasons = q.reasons.filter((r) => r.status === "deferred");
  const reason = reasons.find((r) => r.id === reasonId);
  // the dates are checked as they are picked (Admins; for other staff the database checks them when the request is sent)
  useEffect(() => {
    if (pending || !q.canChange || !effectiveOn || !resumeDate) { setProblems([]); return; }
    let live = true;
    const t = window.setTimeout(async () => {
      const { data, error: e } = await supabase.rpc("qualification_status_date_problems", { p_enrolment: q.id, p_status: "deferred", p_effective: effectiveOn, p_resume: resumeDate });
      if (live) setProblems(e ? [e.message] : ((data ?? []) as string[]));
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [pending, q.id, q.canChange, effectiveOn, resumeDate]);
  const breakFloor = q.history.filter((h) => ["deferred", "suspended"].includes(h.to) || ["deferred", "suspended"].includes(h.from ?? ""))
    .map((h) => h.effectiveOn?.slice(0, 10)).filter(Boolean).sort().pop() || undefined;
  const canSend = Boolean(!pending && reason && (!reason.isOther || note.trim()) && effectiveOn && resumeDate && !problems.length);
  const canDecide = Boolean(pending && q.canChange && approve !== null && (approve || note.trim()));
  const lastRejected = requests?.find((r) => r.status === "rejected");
  const send = async () => {
    if (!canSend || busy || !reason) return;
    setBusy(true); setError("");
    try {
      const evidenceId = evidence ? await addQualificationDocument({ id: q.id, kind: "evidence", title: "Evidence: Deferral request", file: evidence, studentVisible: false }) : undefined;
      const made = await requestDeferral({ id: q.id, effectiveOn, resumeDate, reason: reason.label, note: note.trim(), evidenceId });
      // rule-policy: technical deferral-admin-direct 2026-12-04 owner (DEFERRAL-ADMIN-DIRECT): an Admin defers or rejects, never requests; other staff request; no configurable value.
      if (direct) { await decideDeferral(made.id, true, note.trim()); onDone(`Deferred from ${formatQualificationDate(effectiveOn)}, back on ${formatQualificationDate(resumeDate)}.`); return; }
      onDone("Deferral requested: waiting for an Admin to approve or reject it.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const decide = async () => {
    if (!canDecide || busy || !pending || approve === null) return;
    setBusy(true); setError("");
    try {
      await decideDeferral(pending.id, approve, note.trim());
      onDone(approve ? "Deferral approved: the Qualification is now Deferred." : "Deferral rejected: the status did not change.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  // rule-policy: technical deferral-admin-direct 2026-12-04 owner (DEFERRAL-ADMIN-DIRECT): an Admin defers or rejects, never requests; other staff request; no configurable value.
  const title = pending ? (q.canChange ? "Approve or reject the deferral" : "Deferral requested") : direct ? "Defer the student" : "Request a deferral";
  const footer = pending
    ? (q.canChange ? <><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => void decide()} disabled={!canDecide || busy} data-testid="deferral-decide">{busy ? "Saving…" : approve === false ? "Reject deferral" : "Approve deferral"}</Button></>
      : <Button variant="outline" onClick={onClose}>Close</Button>)
    : <><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => void send()} disabled={!canSend || busy} data-testid="deferral-request-send">{busy ? "Saving…" : direct ? "Defer" : "Send request"}</Button></>;
  return (
    <Modal open title={title} onClose={onClose} footer={requests ? footer : undefined}>
      {!requests ? (loadError ? <p role="alert" className="text-sm text-red-700">{loadError}</p> : <p className="text-sm text-foreground-600">Loading…</p>) : pending ? <div className="space-y-3 text-sm">
        <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950" data-testid="deferral-pending">
          <dt className="text-xs font-semibold">Requested</dt><dd>{formatQualificationDate(melDay(pending.requestedAt))}{pending.requestedVia === "student" ? " by the student (portal)" : pending.requestedBy ? ` by ${pending.requestedBy}` : ""}</dd>
          <dt className="text-xs font-semibold">Deferred from</dt><dd>{formatQualificationDate(pending.effectiveOn)}</dd>
          <dt className="text-xs font-semibold">Back on</dt><dd>{formatQualificationDate(pending.resumeDate)}</dd>
          <dt className="text-xs font-semibold">Reason</dt><dd>{pending.reason}</dd>
          {pending.note ? <><dt className="text-xs font-semibold">Note</dt><dd className="whitespace-pre-wrap">{pending.note}</dd></> : null}
        </dl>
        {q.canChange ? <MissedClassesBox from={missedFrom} to={missedTo} missed={missed} loading={missedLoading} /> : null}
        {q.canChange ? <>
          <div className="flex gap-2" role="radiogroup" aria-label="Decision">
            {([[true, "Deferral approved", "border-emerald-400 bg-emerald-50 text-emerald-900"], [false, "Deferral rejected", "border-red-400 bg-red-50 text-red-900"]] as const).map(([v, label, tone]) =>
              <button key={label} type="button" role="radio" aria-checked={approve === v} onClick={() => setApprove(v)}
                className={`flex-1 rounded-md border px-3 py-2 text-sm font-semibold ${approve === v ? tone : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>{label}</button>)}
          </div>
          <div><label className={LABEL} htmlFor="deferral-note">{approve === false ? "Why is it rejected?" : "Note (optional)"}</label>
            <textarea id="deferral-note" className={INPUT} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          {approve ? <p className="text-xs text-foreground-600">Approving makes the Qualification Deferred from {formatQualificationDate(pending.effectiveOn)} to {formatQualificationDate(pending.resumeDate)} (PRISMS task and classes missed as for any deferral).</p> : null}
        </> : <p className="text-xs text-foreground-600">Waiting for an Admin or RTO Manager to approve or reject it.</p>}
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p> : null}
      </div> : <div className="space-y-3">
        {/* // rule-policy: technical deferral-admin-direct 2026-12-04 owner (DEFERRAL-ADMIN-DIRECT): an Admin defers or rejects, never requests; other staff request; no configurable value. */}
        <p className="text-xs text-foreground-600">{direct ? "The student is Deferred with these dates as soon as you save." : <>The request goes to an Admin, who approves or rejects it. The student stays {q.label} until then.</>}</p>
        <div><label className={LABEL} htmlFor="deferral-reason">Reason</label>
          <SearchableSelect id="deferral-reason" className={INPUT} value={reasonId} onChange={(e) => setReasonId(e.target.value)}>
            <option value="">Choose a reason</option>{reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</SearchableSelect></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={LABEL} htmlFor="deferral-from">Deferred from</label><DatePicker id="deferral-from" type="date" className={INPUT} min={breakFloor} value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} /></div>
          <div><label className={LABEL} htmlFor="deferral-back">Back on (a unit's start)</label>
            <SearchableSelect id="deferral-back" className={INPUT} value={resumeDate} disabled={!returns?.length} onChange={(e) => setResumeDate(e.target.value)}>
              <option value="">{returns === null ? "Loading…" : returns.length ? "Choose the unit to come back to" : "No unit starts after that date"}</option>
              {(returns ?? []).map((o) => <option key={o.date} value={o.date}>{returnOptionLabel(o)}</option>)}</SearchableSelect></div>
        </div>
        {problems.length ? <ul role="alert" className="list-disc rounded-md bg-red-50 py-2 pl-6 pr-3 text-xs text-red-800">{problems.map((x) => <li key={x}>{x}</li>)}</ul> : null}
        {q.canChange && !problems.length ? <MissedClassesBox from={missedFrom} to={missedTo} missed={missed} loading={missedLoading} /> : null}
        <div><label className={LABEL} htmlFor="deferral-request-note">{reason?.isOther ? "What is the reason?" : "Note (optional)"}</label>
          <textarea id="deferral-request-note" className={INPUT} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <div><label className={LABEL} htmlFor="deferral-evidence">Evidence (optional, staff only)</label>
          <input id="deferral-evidence" type="file" className="text-sm" onChange={(e) => setEvidence(e.target.files?.[0] ?? null)} /></div>
        {lastRejected ? <p className="text-xs text-foreground-500">Last request rejected {formatQualificationDate(melDay(lastRejected.decidedAt))}{lastRejected.decisionNote ? `: ${lastRejected.decisionNote}` : ""}</p> : null}
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p> : null}
      </div>}
    </Modal>
  );
}

/** Opens on the status move selected in the workspace. */
export function ChangeStatusDialog({ q, onClose, onDone, initial }: { q: QualificationDetail; onClose: () => void; onDone: (msg: string) => void; initial?: string }) {
  const [to, setTo] = useState(initial && q.moves.some((m) => m.status === initial) ? initial : q.moves[0]?.status ?? "");
  const [reasonId, setReasonId] = useState("");
  const [note, setNote] = useState("");
  const [effectiveOn, setEffectiveOn] = useState(today());
  const [resumeDate, setResumeDate] = useState("");
  const [evidence, setEvidence] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // QUALIFICATION-BRIEF: a reason from the list to defer, suspend, cancel or start a Tentative one by hand; resume and complete take none
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  const reasonList = to === "active" ? (q.status === "tentative" ? "active" : "") : ["deferred", "suspended", "withdrawn"].includes(to) ? to : "";
  const reasons = reasonList ? q.reasons.filter((r) => r.status === reasonList) : [];
  const reason = reasons.find((r) => r.id === reasonId);
  const needsResume = to === "deferred" || to === "suspended";
  // STATUS-DATES (owner, 2026-12-01): the date rules of every status are checked by the database as the dates are picked (and again on Save),
  // and the classes / hours each unit would miss are shown; the admin confirms them before saving.
  const [problems, setProblems] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [missed, setMissed] = useState<{ units: { unitId: string; code: string; name: string; classes: number; hours: number; from: string; to: string; unitHours: number | null }[]; classes: number; hours: number } | null>(null);
  const [ack, setAck] = useState(false);
  // MULTI-COURSE (MC-1): one course runs at a time; a Tentative course that may not start yet says why. After a cancelled course an RTO
  // Manager may start it with a reason; anyone else sees the reason Save is greyed out.
  // rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  const waits = to === "active" && q.status === "tentative" && q.startCheck?.message ? q.startCheck : null;
  const [override, setOverride] = useState("");
  // MULTI-COURSE (MC-4): a later course is started by an Admin / RTO Manager: payment plan confirmed and training plan allocated; an unpaid
  // material fee needs a reason.
  // rule-policy: technical multi-course 2026-12-23 owner (MC-4): an Admin starts the next course with its plans in place; no configurable value.
  const next = to === "active" && q.status === "tentative" && !waits && q.nextStart ? q.nextStart : null;
  const [feeReason, setFeeReason] = useState("");
  // MULTI-COURSE MC-7: withdrawing a course of a package can also cancel the later courses not started yet (the student leaves the package).
  // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  const [laterCourses, setLaterCourses] = useState<string[]>([]);
  const [leavePackage, setLeavePackage] = useState(false);
  useEffect(() => {
    setLeavePackage(false);
    if (to !== "withdrawn" || !q.canChange) { setLaterCourses([]); return; }
    let live = true;
    leaveQualificationPackage({ id: q.id, reason: "preview", preview: true }).then((r) => { if (live) setLaterCourses(r.cancelled ?? []); }, () => { if (live) setLaterCourses([]); });
    return () => { live = false; };
  }, [q.id, to, q.canChange]);
  const showsMissed = ["deferred", "suspended", "withdrawn", "cancelled"].includes(to);
  useEffect(() => {
    setAck(false);
    if (!to) return;
    let live = true;
    setChecking(true);
    const t = window.setTimeout(async () => {
      const args = { p_enrolment: q.id, p_status: to, p_effective: effectiveOn || null, p_resume: needsResume ? resumeDate || null : null };
      const [pr, ms] = await Promise.all([supabase.rpc("qualification_status_date_problems", args),
        showsMissed ? supabase.rpc("qualification_status_missed", args) : Promise.resolve({ data: null, error: null })]);
      if (!live) return;
      setChecking(false);
      setProblems(pr.error ? [pr.error.message] : ((pr.data ?? []) as string[]));
      setMissed(ms.error ? null : (ms.data as typeof missed));
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [q.id, to, effectiveOn, resumeDate, needsResume, showsMissed]);
  const missedHours = Number(missed?.hours ?? 0);
  const ready = Boolean(to) && (!reasons.length || (reason && (!reason.isOther || note.trim()))) && (!needsResume || resumeDate)
    // rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    && !checking && !problems.length && (!showsMissed || missedHours === 0 || ack)
    && (!waits || (Boolean(waits.canOverride) && override.trim().length >= 5))
    && (!next || (next.canStart && (!next.materialFeeUnpaid || feeReason.trim().length >= 5)));
  // DEFERRAL-GUARDS (owner, 2026-12-04: "Deferred should not allow dates which are already deferred; the first break can't be changed"):
  // dates before the last break started or ended are greyed out (the database refuses them too: qualification_status_date_problems).
  // rule-policy: technical deferral-guards 2026-12-04 owner (DEFERRAL-GUARDS): no change dated inside an earlier break; no configurable value.
  const breakFloor = q.history.filter((h) => ["deferred", "suspended"].includes(h.to) || ["deferred", "suspended"].includes(h.from ?? ""))
    .map((h) => h.effectiveOn?.slice(0, 10)).filter(Boolean).sort().pop() || undefined;
  // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged.
  const nextDay = (d: string) => (d ? addDays(d, 1) : undefined);
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    try {
      const evidenceId = evidence ? await addQualificationDocument({ id: q.id, kind: "evidence", title: `Evidence: ${q.moves.find((m) => m.status === to)?.label ?? to}`, file: evidence, studentVisible: false }) : undefined;
      const row = next ? await startNextQualification({ id: q.id, reason: reason ? reason.label : undefined, note: note.trim(), effectiveOn, feeReason: feeReason.trim() })
        : waits ? await startQualificationLater({ id: q.id, reason: reason ? reason.label : undefined, override: override.trim(), note: note.trim(), effectiveOn })
        : await setQualificationStatus({ id: q.id, status: to, reason: reason ? reason.label : undefined,
        note: note.trim(), effectiveOn, resumeDate: needsResume ? resumeDate : undefined, evidenceId });
      const left = leavePackage && laterCourses.length ? await leaveQualificationPackage({ id: q.id, reason: reason ? reason.label : "Left the package", note: note.trim() }) : null;
      onDone(`Qualification is now ${row.label}.${left?.cancelled.length ? ` Cancelled (not started): ${left.cancelled.join(", ")}.` : ""}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  // DEFERRAL-REQUESTS: Deferred goes through a request an Admin approves or rejects.
  if (to === "deferred") return <DeferralDialog q={q} onClose={onClose} onDone={onDone} />;
  return (
    <Modal open title="Change Qualification status" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={!ready || busy} data-testid="qualification-change-save">{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="space-y-3">
        <div><label className={LABEL} htmlFor="q-to">New status</label>
          <SearchableSelect id="q-to" className={INPUT} value={to} onChange={(e) => { setTo(e.target.value); setReasonId(""); }} data-testid="qualification-change-to">
            {/* // rule-policy: technical deferral-admin-direct 2026-12-04 owner (DEFERRAL-ADMIN-DIRECT): an Admin defers or rejects, never requests; other staff request; no configurable value. */}
            {q.moves.map((m) => <option key={m.status} value={m.status}>{m.status === "deferred" ? (q.canChange ? "Deferred" : "Deferral requested") : m.label}</option>)}
          </SearchableSelect></div>
        {reasons.length ? <div><label className={LABEL} htmlFor="q-reason">Reason</label>
          <SearchableSelect id="q-reason" className={INPUT} value={reasonId} onChange={(e) => setReasonId(e.target.value)} data-testid="qualification-change-reason">
            <option value="">Choose a reason</option>
            {reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </SearchableSelect></div> : null}
        <div><label className={LABEL} htmlFor="q-effective">Effective date</label><DatePicker id="q-effective" type="date" className={INPUT} value={effectiveOn} min={breakFloor} max={["withdrawn", "cancelled", "completed"].includes(to) ? today() : undefined} onChange={(e) => setEffectiveOn(e.target.value)} /></div>
        {needsResume ? <div><label className={LABEL} htmlFor="q-resume">Resume date</label><DatePicker id="q-resume" type="date" min={nextDay(effectiveOn)} className={INPUT} value={resumeDate} onChange={(e) => setResumeDate(e.target.value)} data-testid="qualification-change-resume" /></div> : null}
        {laterCourses.length ? <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="qualification-leave-package">
          <input type="checkbox" className="mt-0.5" checked={leavePackage} onChange={(e) => setLeavePackage(e.target.checked)} />
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value. */}
          <span>The student leaves the package: also cancel {laterCourses.join(", ")} (not started). Their scheduled material fees are removed and the refund rule for a course not started applies.</span>
        </label> : null}
        {waits ? <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="qualification-waits">
          <p>{waits.message}</p>
          {waits.canOverride ? <><label className={`${LABEL} mt-2`} htmlFor="q-override">Why does this course start after the cancelled one? (RTO Manager)</label>
            {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value. */}
            <textarea id="q-override" rows={2} maxLength={300} className={INPUT} value={override} onChange={(e) => setOverride(e.target.value)} data-testid="qualification-override" /></>
            : <p className="mt-1 text-xs">{waits.kind === "withdrawn" ? "Only an RTO Manager can start it, with a reason." : "It can start once the course before it is finished: study done and nothing owed."}</p>}
        </div> : null}
        {next ? <div className="rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="qualification-start-next">
          <p className="font-medium text-foreground-900">Start next course: {next.course}</p>
          <ul className="mt-2 space-y-1">
            {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-4): an Admin starts the next course with its plans in place; no configurable value. */}
            {([["Payment plan confirmed", next.paymentPlan, true], ["Training plan allocated", next.trainingPlan, true], ["Batch allocated", next.batch, false], ["CoE number recorded", next.coe, false]] as [string, boolean, boolean][]).map(([label, done, required]) =>
              <li key={label} className={done ? "text-emerald-800" : required ? "text-red-700" : "text-amber-800"}><i className={done ? "ri-checkbox-circle-line" : "ri-error-warning-line"} aria-hidden="true" /> {label}{done ? "" : required ? " (required)" : " (not yet)"}</li>)}
          </ul>
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-4): an Admin starts the next course with its plans in place; no configurable value. */}
          {!next.allowed ? <p className="mt-2 text-xs text-foreground-600">Only an Admin or RTO Manager starts the next course.</p> : null}
          {next.materialFeeUnpaid ? <><label className={`${LABEL} mt-2`} htmlFor="q-fee-reason">The material fee of {((next.materialFeeCents ?? 0) / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" })} is not paid. Why does the course start anyway?</label>
            {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-4): an Admin starts the next course with its plans in place; no configurable value. */}
            <textarea id="q-fee-reason" rows={2} maxLength={300} className={INPUT} value={feeReason} onChange={(e) => setFeeReason(e.target.value)} data-testid="qualification-fee-reason" /></> : null}
          {next.materialFeeMissing ? <p className="mt-2 text-xs text-amber-800">No material fee is set for this course.</p> : null}
        </div> : null}
        {problems.length ? <ul role="alert" className="list-disc rounded-md bg-red-50 py-2 pl-6 pr-3 text-xs text-red-800" data-testid="qualification-date-problems">{problems.map((x) => <li key={x}>{x}</li>)}</ul> : null}
        {showsMissed && !problems.length && missed ? <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="qualification-missed-hours">
          {missedHours > 0 ? <>
            <p className="text-sm font-semibold">{needsResume ? `Classes missed from ${formatQualificationDate(effectiveOn)} to ${formatQualificationDate(resumeDate)}` : `Classes not attended from ${formatQualificationDate(effectiveOn)}`}: {missed.classes} classes · {Math.round(missedHours * 10) / 10} h</p>
            <table className="mt-2 w-full text-left"><thead className="text-[10px] uppercase text-amber-900/70"><tr><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Classes</th><th className="py-1 pr-2">Hours missed</th><th className="py-1">Dates</th></tr></thead>
              <tbody>{missed.units.map((u) => <tr key={u.unitId} className="border-t border-amber-200 align-top">
                <td className="py-1 pr-2"><b>{u.code}</b> {u.name}</td><td className="py-1 pr-2">{u.classes}</td>
                <td className="py-1 pr-2 font-semibold">{Math.round(Number(u.hours) * 10) / 10} h{u.unitHours ? <span className="font-normal"> of {u.unitHours} h</span> : null}</td>
                <td className="py-1">{formatQualificationDate(u.from)} – {formatQualificationDate(u.to)}</td></tr>)}</tbody></table>
            <label className="mt-2 flex items-start gap-2 text-sm font-medium"><input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="qualification-missed-ack" />
              <span>{needsResume ? `I have checked the ${Math.round(missedHours * 10) / 10} h this student will miss in ${missed.units.length} unit${missed.units.length === 1 ? "" : "s"}; they are planned for catch-up when the student returns.`
                : `I have checked the ${Math.round(missedHours * 10) / 10} h in ${missed.units.length} unit${missed.units.length === 1 ? "" : "s"} this student will not attend.`}</span></label>
          </> : <p>{needsResume && !resumeDate ? "Choose the resume date to see the classes that would be missed." : "No class of the student's units falls in these dates."}</p>}
        </div> : null}
        <div><label className={LABEL} htmlFor="q-note">{reason?.isOther ? "Reason (required)" : "Internal note (optional)"}</label><textarea id="q-note" rows={3} maxLength={2000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <div><label className={LABEL} htmlFor="q-evidence">Evidence (optional, staff only)</label><input id="q-evidence" type="file" onChange={(e) => setEvidence(e.target.files?.[0] ?? null)} className="text-sm" /></div>
        {q.type === "CoE" && ["deferred", "suspended", "withdrawn"].includes(to) ? <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">This is a CoE student: a &ldquo;Report in PRISMS within 14 days&rdquo; task is created.</p> : null}
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}

export function UndoDialog({ q, onClose, onDone }: { q: QualificationDetail; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  const undoReasons = q.reasons.filter((r) => r.status === "undo");
  const other = undoReasons.find((r) => r.label === reason)?.isOther ?? false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await undoQualification(q.id, reason, note.trim()); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Undo ${q.label}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !reason || (other && !note.trim())} data-testid="qualification-undo-save">Undo</Button></>}>
      <p className="mb-3 text-sm text-foreground-700">{q.label} is final. An Admin can undo it with a reason; the Qualification goes back to In Progress (or Tentative) and the undo is kept in the history.</p>
      <label className={LABEL} htmlFor="q-undo">Reason</label>
      <SearchableSelect id="q-undo" className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qualification-undo-reason">
        <option value="">Choose a reason</option>{undoReasons.map((r) => <option key={r.id} value={r.label}>{r.label}</option>)}</SearchableSelect>
      {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
      <label className={LABEL + " mt-3"} htmlFor="q-undo-note">{other ? "Reason (required)" : "Note (optional)"}</label>
      {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
      <textarea id="q-undo-note" rows={2} maxLength={2000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} />
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}

/** MULTI-COURSE (MC-5): an Admin or RTO Manager records the CoE number of a later course while it is Tentative (each course has its own CoE). */
// rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
export function CoeDialog({ q, onClose, onDone }: { q: QualificationDetail; onClose: () => void; onDone: (msg: string) => void }) {
  const [number, setNumber] = useState(q.coeNumber ?? "");
  const [reason, setReason] = useState("");
  const [start, setStart] = useState(q.startDate ?? "");
  const [end, setEnd] = useState(q.endDate ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // rule-policy: technical multi-course 2026-12-23 owner (MC-6): a later course's CoE is recorded with its document and its start and end dates; earlier versions are kept; no configurable value.
  const valid = /^[A-Za-z0-9-]{6,20}$/.test(number.trim()) && reason.trim().length >= 5 && !!start && !!end && end >= start && !!file;
  const save = async () => {
    setBusy(true); setError("");
    try { const r = await setQualificationCoe(q.id, { coeNumber: number.trim(), reason: reason.trim(), start, end, file: file as File }); onDone(`CoE ${r.coeNumber} recorded.`); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Record the CoE number of ${[q.courseCode, q.courseName].filter(Boolean).join(" ") || "this course"}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !valid} data-testid="qualification-coe-save">Save</Button></>}>
      <p className="mb-3 text-sm text-foreground-700">Each course has its own CoE. This is a later course: record the CoE PRISMS issued for it, with its document and the course dates on it. {q.coeNumber ? <>It is now <b>{q.coeNumber}</b>; the earlier version is kept.</> : "It has none yet."}</p>
      <label className={LABEL} htmlFor="q-coe">CoE number</label>
      {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value. */}
      <input id="q-coe" className={INPUT} maxLength={20} value={number} onChange={(e) => setNumber(e.target.value)} data-testid="qualification-coe-number" />
      <label className={LABEL + " mt-3"} htmlFor="q-coe-reason">Where it comes from</label>
      {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value. */}
      <textarea id="q-coe-reason" rows={2} maxLength={300} className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qualification-coe-reason" />
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div><label className={LABEL} htmlFor="q-coe-start">Course start on the CoE</label><DatePicker id="q-coe-start" type="date" className={INPUT} value={start} onChange={(e) => setStart(e.target.value)} data-testid="qualification-coe-start" /></div>
        <div><label className={LABEL} htmlFor="q-coe-end">Course end on the CoE</label><DatePicker id="q-coe-end" type="date" className={INPUT} min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} data-testid="qualification-coe-end" /></div>
      </div>
      <label className={LABEL + " mt-3"} htmlFor="q-coe-file">CoE document (PDF, JPG or PNG, up to 15 MB)</label>
      <input id="q-coe-file" type="file" accept="application/pdf,image/jpeg,image/png" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="qualification-coe-file" />
      {q.coeVersions?.length ? <div className="mt-3" data-testid="qualification-coe-versions"><p className={LABEL}>Recorded before (kept)</p><ul className="space-y-1 text-xs text-foreground-700">
        {q.coeVersions.map((v) => <li key={v.documentId}><button type="button" className="underline" onClick={() => void openQualificationDocument(v.documentId)}>{v.coeNumber}</button> · {formatQualificationDate(v.start)} to {formatQualificationDate(v.end)} · {v.recordedByName}, {formatQualificationDate(melDay(v.recordedAt))}: {v.reason}</li>)}
      </ul></div> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}

/** MULTI-COURSE (MC-2): an Admin or RTO Manager sets the agency of this Qualification (or Direct), with a reason. Commission already earned stays. */
// rule-policy: technical multi-course 2026-12-23 owner (MC-2): agency per qualification; Admin / RTO Manager change with a reason; no configurable value.
export function AgencyDialog({ q, onClose, onDone }: { q: QualificationDetail; onClose: () => void; onDone: (msg: string) => void }) {
  const [options, setOptions] = useState<QualificationAgencyOption[] | null>(null);
  const [agencyId, setAgencyId] = useState(q.agency?.id ?? "");
  const [agentId, setAgentId] = useState(q.agency?.agentId ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { qualificationAgencyOptions().then(setOptions, (e) => setError(e instanceof Error ? e.message : String(e))); }, []);
  const agency = options?.find((o) => o.id === agencyId);
  const same = q.agency?.confirmed !== false && agencyId === (q.agency?.id ?? "") && (agentId || null) === (q.agency?.agentId ?? null);
  const save = async () => {
    setBusy(true); setError("");
    try {
      const r = await setQualificationAgency(q.id, agencyId, agency?.direct ? null : agentId || null, reason.trim());
      // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value.
      onDone(r.direct ? "This Qualification is now Direct (no agency, no commission)." : r.agreementInForce ? "Agency changed." : "Agency changed. Its commission starts once its agreement is signed and in force.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title={q.agency?.confirmed === false ? "Confirm the agency of this Qualification" : "Change the agency of this Qualification"} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy || !agencyId || same || reason.trim().length < 5} data-testid="qualification-agency-save">Save</Button></>}>
      {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
      <p className="mb-3 text-sm text-foreground-700">Only this course moves. The new agency sees this course only; commission already earned stays with the agency it was earned by.</p>
      <label className={LABEL} htmlFor="q-agency">Agency</label>
      <SearchableSelect id="q-agency" className={INPUT} value={agencyId} onChange={(e) => { setAgencyId(e.target.value); setAgentId(""); }} data-testid="qualification-agency">
        <option value="">{options ? "Choose an agency" : "Loading…"}</option>
        {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
        {(options ?? []).map((o) => <option key={o.id} value={o.id}>{o.direct ? "Direct (no agency, no commission)" : o.name}</option>)}
      </SearchableSelect>
      {agency && !agency.direct ? <>
        <label className={LABEL + " mt-3"} htmlFor="q-agent">Agent</label>
        <SearchableSelect id="q-agent" className={INPUT} value={agentId} onChange={(e) => setAgentId(e.target.value)} data-testid="qualification-agent">
          <option value="">No agent</option>{agency.agents.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </SearchableSelect>
        {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
        {!agency.agreementInForce ? <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900" data-testid="qualification-agency-no-agreement">This agency has no signed agreement in force: no commission until it has one.</p> : null}
      </> : null}
      {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
      <label className={LABEL + " mt-3"} htmlFor="q-agency-reason">Reason (required)</label>
      <textarea id="q-agency-reason" rows={2} maxLength={500} className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qualification-agency-reason" />
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}


/** QUALIFICATION-BRIEF: an Admin changes the start and the course end date; the change is kept in the history.
 * COURSE-END-DATE: a changed start works the end out again (start + weeks); a typed end is a correction and needs a reason. */
export function DatesDialog({ q, onClose, onDone }: { q: QualificationDetail; onClose: () => void; onDone: () => void }) {
  const [start, setStart] = useState(q.startDate ?? "");
  const [end, setEnd] = useState(q.endDate ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    // rule-policy: technical course-end-date 2026-12-24 owner (COURSE-END-DATE): a correction of the end needs a reason; the database checks it too; no configurable value.
    try { await setQualificationDates(q.id, start, end, note.trim()); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title="Qualification dates" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !start || !end || end < start || (end !== (q.endDate ?? "") && note.trim().length < 5)} data-testid="qualification-dates-save">Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={LABEL} htmlFor="q-start">Start date</label><DatePicker id="q-start" type="date" className={INPUT} value={start} onChange={(e) => setStart(e.target.value)} data-testid="qualification-dates-start" /></div>
        <div><label className={LABEL} htmlFor="q-end">Course end date</label><DatePicker id="q-end" type="date" min={start} className={INPUT} value={end} onChange={(e) => setEnd(e.target.value)} data-testid="qualification-dates-end" /></div>
        {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
        <div className="sm:col-span-2"><label className={LABEL} htmlFor="q-dates-note">{end !== (q.endDate ?? "") ? "Reason for the new course end date (at least 5 characters)" : "Note (optional, kept in the history)"}</label><textarea id="q-dates-note" rows={2} maxLength={500} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      {q.courseEnd?.basis === "rule" && end === (q.endDate ?? "") ? <p className="mt-2 text-xs text-foreground-600" data-testid="qualification-dates-rule">The end date is the start plus {q.courseEnd.weeks} weeks: change the start and it is worked out again.</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}

/** A personal document on the student record (its own bucket), opened for a short time. */
async function openPersonal(bucket: string | null, path: string | null) {
  if (!path) throw new Error("The document has no file path.");
  const tab = window.open("", "_blank");
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  const { data, error } = await supabase.storage.from(bucket || "enrollment-documents").createSignedUrl(path, 300);
  if (error || !data) { tab?.close(); throw new Error(error?.message ?? "The document could not be opened."); }
  if (tab) tab.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

export function CloseTaskDialog({ task, onClose, onDone }: { task: QualificationTask; onClose: () => void; onDone: () => void }) {
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const prisms = task.kind === "prisms_report";
  // COMPLIANCE-RULES (owner 2026-12-23): finishing waits for the PRISMS date, proof and student letter (Warn: "Go on anyway"; Block: all there or an Admin's override).
  const rule = useRuleCheck("visa_change", prisms ? task.id : null, "finish");
  const [goOn, setGoOn] = useState(false);
  const ruleOk = !prisms || ruleLets(rule.check, goOn);
  const save = async () => {
    setBusy(true); setError("");
    try { await closeQualificationTask(task.id, reference.trim(), note.trim()); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Close: ${task.title}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || (prisms && !reference.trim()) || !ruleOk}>Close task</Button></>}>
      <div className="space-y-3">
        {prisms ? <RuleGate check={rule.check} recheck={rule.recheck} goOn={goOn} setGoOn={setGoOn} testId="visa-rule" /> : null}
        {prisms ? <div><label className={LABEL} htmlFor="t-ref">PRISMS reference</label><input id="t-ref" className={INPUT} maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></div> : null}
        <div><label className={LABEL} htmlFor="t-note">Note (optional)</label><textarea id="t-note" rows={2} maxLength={1000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}

export function UploadDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState("evidence");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!file) return;
    setBusy(true); setError("");
    try { await addQualificationDocument({ id, kind, title: title.trim() || file.name, file, studentVisible: visible }); onDone(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title="Add a document" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !file}>{busy ? "Uploading…" : "Add"}</Button></>}>
      <div className="space-y-3">
        <div><label className={LABEL} htmlFor="d-kind">Kind</label>
          <SearchableSelect id="d-kind" className={INPUT} value={kind} onChange={(e) => { setKind(e.target.value); setVisible(e.target.value !== "evidence"); }}>
            {["evidence", "certificate", "coe", "voe", "other"].map((k) => <option key={k} value={k}>{DOCUMENT_KIND_LABELS[k]}</option>)}
          </SearchableSelect></div>
        <div><label className={LABEL} htmlFor="d-title">Title</label><input id="d-title" className={INPUT} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div><label className={LABEL} htmlFor="d-file">File</label><input id="d-file" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />The student and consultant can see it</label>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}
