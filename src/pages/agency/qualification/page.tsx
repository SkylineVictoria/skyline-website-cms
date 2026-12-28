import { useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { institutionToday } from "@/lib/timeZone";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { EnrolmentDetail } from "@/pages/admin/lms/EnrolmentsWorkspacePage";
import { PageHeading, PortalEmpty, PortalError, PortalLoading, PortalModal } from "@/pages/agency/components/PortalUI";
import { supabase } from "@/pages/admin/lib/supabase";
import MissedClassesBox, { useDeferralMissed } from "@/components/qualification/MissedClassesBox";
import StudentTimelineDrawer from "@/components/qualification/StudentTimeline";
import { deferralReturnOptions, DOCUMENT_KIND_LABELS, formatQualificationDate, openQualificationDocument, qualificationTone, returnOptionLabel, type PortalQualification, type ReturnOption } from "@/lib/qualification";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { useCloseOutside } from "@/hooks/useCloseOutside";

/** plain (MC-7): the course in plain words (running now, waiting for the course before it, finished, cancelled). */
export type MyQualification = PortalQualification & { type: string; plain?: string | null };
// DEFERRAL-REQUESTS-PORTAL (owner, 2026-12-04: "not able to see where the student can request a deferral"): the student asks for a
// deferral here; an Admin approves or rejects it; the answer (and the reason of a rejection) is shown on the course.
// rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value.
export type MyDeferral = { id: string; enrolmentId: string; effectiveOn: string; resumeDate: string; reason: string; status: "pending" | "approved" | "rejected";
  requestedAt: string; decidedAt: string | null; rejectReason: string | null };
export type DeferralInfo = { reasons: { label: string; isOther: boolean }[]; requests: MyDeferral[] };

const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const today = () => institutionToday();
const yesterday = () => new Date(Date.parse(`${institutionToday()}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

// PORTAL-MY-RECORD (owner, 2026-12-04): the admin's enrolment view of the student's own Qualification, read-only.
// PORTAL-MENU-SPLIT (owner, 2026-12-04: "change the name of My record to My Qualification; Profile, Fees and Attendance on the menu"):
// the page is the Qualification only; the old tabs are menu entries (My Profile, My fees, My attendance) and their old links go there.
// rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): old tab links lead to the new pages; fixed layout, no configurable value.
const OLD_TABS: Record<string, string> = { profile: "/agency/profile", fees: "/agency/fees", progress: "/agency/attendance" };

/** Student portal › My Qualification: the student's own Qualification (units, details, fees of the course, status requests). */
export default function MyRecordPage() {
  const [params] = useSearchParams();
  const moved = OLD_TABS[params.get("tab") ?? ""];
  if (moved) return <Navigate to={moved} replace />;
  return (
    <div data-testid="my-record">
      <PageHeading eyebrow="Study" title="My Qualification" description="Your course, its units and dates, and where you are in it." />
      <div className="mt-5"><MyQualification /></div>
    </div>
  );
}

/** Qualification tab: each course the student is enrolled in (status, intake, dates), the documents they may see, and their deferral requests. */
function MyQualification() {
  const [rows, setRows] = useState<MyQualification[] | null>(null);
  const [deferral, setDeferral] = useState<DeferralInfo>({ reasons: [], requests: [] });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  useDataChanged(() => setReload((n) => n + 1));
  const [asking, setAsking] = useState<MyQualification | null>(null);
  const [timeline, setTimeline] = useState<MyQualification | null>(null); // PREREQ-ON-DEMAND: one timeline in a drawer
  // DEFERRAL-RETURN-ALERTS (owner, 2026-12-04: "a student can join back early and request it"): early-return requests while deferred / suspended.
  const [returns, setReturns] = useState<ReturnRequestRow[]>([]);
  const [returning, setReturning] = useState<{ q: MyQualification; kind: ReturnKind } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([supabase.rpc("portal_my_qualifications"), supabase.rpc("portal_deferral_info"), supabase.rpc("portal_return_info")]).then(([q, d, r]) => {
      if (!live) return;
      if (q.error) { setError(q.error.message); setRows([]); return; }
      setError(""); setRows((q.data ?? []) as MyQualification[]);
      if (!d.error && d.data) setDeferral(d.data as DeferralInfo);
      setReturns(r.error ? [] : (r.data ?? []) as ReturnRequestRow[]);
    });
    return () => { live = false; };
  }, [reload]);
  const open = (id: string) => { void openQualificationDocument(id).catch((e) => setError(e instanceof Error ? e.message : String(e))); };
  return (
    <div data-testid="my-qualification">
      {/* // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): wording only, intake becomes start date; fixed, no configurable value. */}
      <div className="space-y-4">
        {error ? <PortalError message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
        {notice ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p> : null}
        {rows === null ? <PortalLoading label="Loading your qualification…" />
          : rows.length === 0 ? <PortalEmpty icon="ri-graduation-cap-line" title="No qualification yet" message="Your qualification appears here once you are enrolled in a course." />
          : <>
          {/* MULTI-COURSE MC-7 (owner 2026-12-23): with more than one course, all of them first, in plain words (what is running and what is waiting). */}
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value. */}
          {rows.length > 1 ? (
            <section className="rounded-card border border-background-200 bg-white p-4 sm:p-5" data-testid="my-courses-summary">
              <h2 className="font-heading text-sm font-semibold text-foreground-900">Your courses</h2>
              <ol className="mt-2 divide-y divide-background-200">
                {[...rows].sort((a, b) => String(a.startDate ?? "").localeCompare(String(b.startDate ?? ""))).map((q) => (
                  <li key={q.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3" data-testid="my-courses-row">
                    <span className="text-sm font-medium text-foreground-900">{[q.courseCode, q.courseName].filter(Boolean).join(" ")}</span>
                    <span className="text-sm text-foreground-700">{q.plain ?? q.label}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {rows.map((q) => {
            const latest = deferral.requests.find((r) => r.enrolmentId === q.id);
            // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value.
            const paused = ["deferred", "suspended"].includes(q.status);
            const back = returns.find((r) => r.enrolmentId === q.id);
            // rule-policy: technical deferral-requests-portal 2026-12-04 owner (DEFERRAL-REQUESTS-PORTAL): a deferral can be asked for while In Progress or Tentative, one at a time; no configurable value.
            return (
            <div key={q.id} className="space-y-3">
            <div className="flex justify-end"><button type="button" onClick={() => setTimeline(q)} data-testid="my-timeline-open"
              className="rounded-md border border-primary-300 bg-primary-50 px-3 py-1.5 text-sm font-semibold text-primary-800 hover:bg-primary-100"><i className="ri-route-line mr-1" aria-hidden="true" />My timeline</button></div>
            {/* // rule-policy: technical deferral-on-top 2026-12-04 owner (DEFERRAL-ON-TOP): layout order only; no configurable value. */}
            {/* DEFERRAL-ON-TOP (owner, 2026-12-04: "it should be on top"): the deferral answer and course documents above the enrolment view. */}
            {/* MY-UNITS-WITH-CLASSES (owner, 2026-12-04: "my application seems clutter fix ui"): this card only when it has something to say */}
            {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
            {q.documents.length || paused || latest?.status === "pending" || latest?.status === "rejected" || (latest?.status === "approved" && q.status === "deferred") ? <section className="rounded-card border border-background-200 bg-background-50 p-4 sm:p-5">
              <h2 className="font-heading text-sm font-semibold text-foreground-900">{q.documents.length ? "Your documents and requests" : "Your requests"}</h2>
              {latest?.status === "pending" ? <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="my-deferral-pending">
                <i className="ri-time-line mr-1" aria-hidden="true" />Deferral requested on {formatQualificationDate(latest.requestedAt.slice(0, 10))}: {formatQualificationDate(latest.effectiveOn)} to {formatQualificationDate(latest.resumeDate)}. Waiting for approval.</p>
                : latest?.status === "rejected" ? <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
                  Your deferral request ({formatQualificationDate(latest.effectiveOn)} to {formatQualificationDate(latest.resumeDate)}) was not approved{latest.rejectReason ? `: ${latest.rejectReason}` : "."}</p>
                : latest?.status === "approved" && q.status === "deferred" ? <p className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                  Your deferral was approved: {formatQualificationDate(latest.effectiveOn)} to {formatQualificationDate(latest.resumeDate)}.</p> : null}
              {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value. */}
              {paused && back?.status === "pending" ? <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="my-return-pending">
                <i className="ri-time-line mr-1" aria-hidden="true" />{back.kind === "return" && back.note?.startsWith(BACK_NOTE) ? `You told the college you're back, from ${formatQualificationDate(back.returnOn)}. Waiting for the college to resume you.` : back.kind === "extend" ? `You asked for more time, back on ${formatQualificationDate(back.returnOn)}. Waiting for the college.` : `You asked to come back on ${formatQualificationDate(back.returnOn)}. Waiting for the college to resume you.`}</p>
                // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value.
                : paused && back?.status === "rejected" ? <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="my-return-rejected">
                  Your {back.kind === "extend" ? "request for more time" : "early return"} ({formatQualificationDate(back.returnOn)}) was not approved{back.decisionNote ? `: ${back.decisionNote}` : "."}</p>
                // rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): more time / early return asked while deferred or suspended; no configurable value.
                : paused && back?.status === "extended" ? <p className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="my-return-extended">
                  Your break was extended: back on {formatQualificationDate(q.resumeDate ?? back.returnOn)}.</p> : null}
              {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value. */}
              {paused && back?.status !== "pending" ? <div className="mt-3 flex flex-wrap gap-2">
                {/* // rule-policy: technical deferral-im-back 2026-12-04 owner (DEFERRAL-IM-BACK): the student says they are back (a return request at the next unit start); no configurable value. */}
                <button type="button" data-testid="my-back-request" onClick={() => { setNotice(""); setReturning({ q, kind: "back" }); }}
                  className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700">
                  <i className="ri-checkbox-circle-line" aria-hidden="true" />I'm back</button>
                <button type="button" data-testid="my-return-request" onClick={() => { setNotice(""); setReturning({ q, kind: "return" }); }}
                  className="inline-flex items-center gap-1 rounded-md border border-primary-300 bg-white px-3 py-1.5 text-sm font-semibold text-primary-800 hover:bg-primary-50">
                  {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value. */}
                  <i className="ri-user-received-line" aria-hidden="true" />I'm coming back early</button>
                <button type="button" data-testid="my-extend-request" onClick={() => { setNotice(""); setReturning({ q, kind: "extend" }); }}
                  className="inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">
                  {/* // rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): more time asked while deferred or suspended; no configurable value. */}
                  <i className="ri-calendar-event-line" aria-hidden="true" />I need more time</button></div> : null}
              {q.documents.length ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {q.documents.map((d) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => open(d.id)} className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-background-300 px-2.5 py-1.5 text-xs text-foreground-800 hover:bg-background-100">
                        <i className="ri-file-download-line" aria-hidden="true" />{d.title}<span className="text-foreground-500">({DOCUMENT_KIND_LABELS[d.kind] ?? d.kind})</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section> : null}
            {/* // rule-policy: technical deferral-on-top 2026-12-04 owner (DEFERRAL-ON-TOP): layout order only; no configurable value. */}
            {/* PORTAL-MY-QUALIFICATION (owner, 2026-12-04): the admin's enrolment view, read-only (header, Units / Details / Fees). */}
            {/* // rule-policy: technical deferral-on-top 2026-12-04 owner (DEFERRAL-ON-TOP): layout order only; no configurable value. */}
            <EnrolmentDetail id={q.id} student compact onChanged={async () => undefined}
              statusControl={<StatusMenu status={q.status} label={q.label} pending={latest?.status === "pending"} onRequest={() => { setNotice(""); setAsking(q); }}
                /* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value. */
                returnPending={back?.status === "pending"} onReturn={(kind) => { setNotice(""); setReturning({ q, kind }); }} />} />
            </div>
            );
          })}
          </>}
      </div>
      {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the student's own timeline (student_timeline), read-only. */}
      {timeline ? <StudentTimelineDrawer enrolmentId={timeline.id} title={`My timeline · ${timeline.courseCode ?? ""}`} onClose={() => setTimeline(null)} /> : null}
      {asking ? <RequestDeferral q={asking} reasons={deferral.reasons} onClose={() => setAsking(null)}
        onDone={() => { setAsking(null); setNotice("Your deferral request was sent. You will see the answer here."); setReload((n) => n + 1); }} /> : null}
      {returning ? <RequestReturn q={returning.q} kind={returning.kind} onClose={() => setReturning(null)}
        onDone={() => { setNotice(returning.kind === "extend" ? "Your request for more time was sent. You will see the answer here." : returning.kind === "back" ? "The college knows you're back. They will resume you and plan any catch-up." : "Your request to come back early was sent. The college will resume you and plan any catch-up."); setReturning(null); setReload((n) => n + 1); }} /> : null}
    </div>
  );
}

// SCHEDULE-REQUESTS (owner 2026-12-10): also opened from Student portal › My schedule, with the class day as "Defer from".
export function RequestDeferral({ q, reasons, onClose, onDone, initialFrom }: { q: MyQualification; reasons: DeferralInfo["reasons"]; onClose: () => void; onDone: () => void; initialFrom?: string }) {
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState(() => (initialFrom && initialFrom > today() ? initialFrom : today()));
  const [back, setBack] = useState("");
  // DEFERRAL-RETURN-AT-UNIT-START (owner, 2026-12-04: "Back on must be the start date of the next unit"): only days a unit of the student starts
  const [returns, setReturns] = useState<ReturnOption[] | null>(null);
  useEffect(() => {
    let live = true;
    setReturns(null);
    if (!from) return;
    deferralReturnOptions(q.id, from, true).then((r) => { if (live) { setReturns(r); setBack((d) => (r.some((o) => o.date === d) ? d : "")); } }, () => { if (live) setReturns([]); });
    return () => { live = false; };
  }, [q.id, from]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picked = reasons.find((r) => r.label === reason);
  // DEFERRAL-VIEW-SPEED (owner, 2026-12-04): the days away and the classes each unit would miss, as the admin sees them
  const { missed, loading: missedLoading } = useDeferralMissed(q.id, from, back, "student");
  const ready = Boolean(picked && (!picked.isOther || note.trim()) && from && back && back > from);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("portal_deferral_request", { p_enrolment: q.id, p_effective: from, p_resume: back, p_reason: reason, p_note: note.trim() || null });
    if (e) { setError(e.message); setBusy(false); return; }
    onDone();
  };
  return (
    <PortalModal open title="Request a deferral" description={[q.courseCode, q.courseName].filter(Boolean).join(" ")} onClose={onClose}
      footer={<div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold">Cancel</button>
        <button type="button" onClick={() => void send()} disabled={!ready || busy} data-testid="my-deferral-send"
          className="rounded-md bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Sending…" : "Send request"}</button>
      </div>}>
      <div className="space-y-3">
        <p className="text-sm text-foreground-600">Your college reviews the request and approves or rejects it. Your status stays {q.label} until then. You come back at the start of a unit, not in the middle of one.</p>
        <div><label className={LABEL} htmlFor="my-deferral-reason">Reason</label>
          <SearchableSelect id="my-deferral-reason" className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason</option>{reasons.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}</SearchableSelect></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={LABEL} htmlFor="my-deferral-from">Defer from</label><DatePicker id="my-deferral-from" type="date" className={INPUT} min={today()} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={LABEL} htmlFor="my-deferral-back">Back on (a unit's start)</label>
            <SearchableSelect id="my-deferral-back" className={INPUT} value={back} disabled={!returns?.length} onChange={(e) => setBack(e.target.value)}>
              <option value="">{returns === null ? "Loading…" : returns.length ? "Choose the unit to come back to" : "No unit starts after that date"}</option>
              {(returns ?? []).map((o) => <option key={o.date} value={o.date}>{returnOptionLabel(o)}</option>)}</SearchableSelect></div>
        </div>
        <MissedClassesBox from={from} to={back} missed={missed} loading={missedLoading} student />
        <div><label className={LABEL} htmlFor="my-deferral-note">{picked?.isOther ? "What is the reason?" : "Anything else (optional)"}</label>
          <textarea id="my-deferral-note" rows={3} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </PortalModal>
  );
}

/** CHANGE-STATUS-PORTAL (owner, 2026-12-04: "add Change status drop-down on this page"; "combine drop-down"): the status badge is the
 * drop-down (as the admin's Students list); it lists the moves the student may ask for: a deferral (In Progress or Tentative), approved or
 * rejected by the college; one request at a time. */
// rule-policy: technical change-status-portal 2026-12-04 owner (CHANGE-STATUS-PORTAL): a student can only request a deferral; no configurable value.
function StatusMenu({ status, label, pending, onRequest, returnPending, onReturn }: { status: string; label: string; pending: boolean; onRequest: () => void; returnPending: boolean; onReturn: (kind: ReturnKind) => void }) {
  const [open, setOpen] = useState(false);
  const box = useCloseOutside(open, () => setOpen(false));
  const canAsk = ["active", "tentative"].includes(status) && !pending;
  // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value.
  const canReturn = ["deferred", "suspended"].includes(status) && !returnPending;
  return (
    <div className="relative" ref={box}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="my-status-menu" title="Change status"
        className={`inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-sm font-semibold hover:shadow-sm ${qualificationTone(status)}`}>
        {label}{pending ? <span className="text-xs font-normal">· deferral requested</span> : null} <i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
      {open ? <div role="menu" className="absolute left-0 z-30 mt-1 w-64 overflow-hidden rounded-lg border border-background-200 bg-white py-1 text-left shadow-lg">
        <p className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Change to (the college approves)</p>
        {canAsk ? <button type="button" role="menuitem" data-testid="my-deferral-request" onClick={() => { setOpen(false); onRequest(); }}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground-800 hover:bg-primary-50">
          <span className={`h-2.5 w-2.5 rounded-full border ${qualificationTone("deferred")}`} />Deferral requested</button>
          : canReturn ? <><button type="button" role="menuitem" data-testid="my-back-menu" onClick={() => { setOpen(false); onReturn("back"); }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground-800 hover:bg-primary-50">
            {/* // rule-policy: technical deferral-im-back 2026-12-04 owner (DEFERRAL-IM-BACK): the student says they are back (a return request at the next unit start); no configurable value. */}
            <span className={`h-2.5 w-2.5 rounded-full border ${qualificationTone("active")}`} />I'm back</button>
            <button type="button" role="menuitem" data-testid="my-return-menu" onClick={() => { setOpen(false); onReturn("return"); }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground-800 hover:bg-primary-50">
            <span className={`h-2.5 w-2.5 rounded-full border ${qualificationTone("active")}`} />Back early (return request)</button>
            <button type="button" role="menuitem" data-testid="my-extend-menu" onClick={() => { setOpen(false); onReturn("extend"); }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground-800 hover:bg-primary-50">
              {/* // rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): more time / early return asked while deferred or suspended; no configurable value. */}
              <span className={`h-2.5 w-2.5 rounded-full border ${qualificationTone(status)}`} />More time (extension request)</button></>
          : returnPending ? <p className="px-3 py-2 text-xs text-foreground-500">Your request is waiting for the college.</p>
          : <p className="px-3 py-2 text-xs text-foreground-500">{pending ? "Your deferral request is waiting for approval." : "No change can be asked for now. Contact the college."}</p>}
      </div> : null}
    </div>
  );
}

// rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value.
// DEFERRAL-IM-BACK (owner, 2026-12-04: "Student should be able to add I am back or returned"): "I'm back" is a return request for the
// first unit start from today (picked for the student), noted "I'm back" for the college, which resumes them and plans any catch-up.
// rule-policy: technical deferral-im-back 2026-12-04 owner (DEFERRAL-IM-BACK): the student says they are back (a return request at the next unit start); no configurable value.
type ReturnKind = "return" | "extend" | "back";
const BACK_NOTE = "I'm back.";
interface ReturnRequestRow { id: string; enrolmentId: string; kind: "return" | "extend"; returnOn: string; note: string | null; status: "pending" | "resumed" | "extended" | "rejected" | "withdrawn"; decisionNote: string | null }

/** DEFERRAL-RETURN-ALERTS (owner, 2026-12-04): the deferred / suspended student says they are back early; the college resumes them (Return
 * wizard, catch-up plan) or rejects the request with a reason. */
// rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): one pending early-return request, date from today; no configurable value.
function RequestReturn({ q, kind, onClose, onDone }: { q: MyQualification; kind: ReturnKind; onClose: () => void; onDone: () => void }) {
  // DEFERRAL-EXTEND-UNIT-START (owner, 2026-12-04: "allow to extend ... same logic"): both requests choose a day one of the student's units
  // starts, as a deferral request's "Back on": an early return from today on, more time after the current return date.
  const extend = kind === "extend";
  const imBack = kind === "back";
  const from = extend && q.resumeDate && q.resumeDate > today() ? q.resumeDate : extend ? today() : yesterday();
  const [options, setOptions] = useState<ReturnOption[] | null>(null);
  const [on, setOn] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    deferralReturnOptions(q.id, from, true).then((r) => { if (live) { setOptions(r); if (imBack && r.length) setOn(r[0].date); } }, (e: Error) => { if (live) { setOptions([]); setError(e.message); } });
    return () => { live = false; };
  }, [q.id, from, imBack]);
  const send = async () => {
    if (!on || busy) return;
    setBusy(true); setError("");
    // rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): more time / early return asked while deferred or suspended; no configurable value.
    const { error: e } = extend ? await supabase.rpc("portal_extend_request", { p_enrolment: q.id, p_until: on, p_note: note.trim() || null })
      : await supabase.rpc("portal_return_request", { p_enrolment: q.id, p_return: on, p_note: imBack ? [BACK_NOTE, note.trim()].filter(Boolean).join(" ") : note.trim() || null });
    if (e) { setError(e.message); setBusy(false); return; }
    onDone();
  };
  return (
    <PortalModal open title={extend ? "Ask for more time" : imBack ? "I'm back" : "Come back early"} description={[q.courseCode, q.courseName].filter(Boolean).join(" ")} onClose={onClose}
      footer={<div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold">Cancel</button>
        <button type="button" onClick={() => void send()} disabled={!on || busy} data-testid="my-return-send"
          className="rounded-md bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Sending…" : imBack ? "Tell the college" : "Send request"}</button>
      </div>}>
      <div className="space-y-3">
        {/* // rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): more time / early return asked while deferred or suspended; no configurable value. */}
        <p className="text-sm text-foreground-600">{imBack ? "Tell the college you're back. You restart at the start of your next unit (picked below; change it if you need to). The college resumes you and plans catch-up classes for the units you missed." : extend ? `Your college approves or rejects the new date${q.resumeDate ? ` (now back on ${formatQualificationDate(q.resumeDate)})` : ""}.` : "Your college resumes you and plans catch-up classes for the units you missed."} Your status stays {q.label} until then. You come back at the start of a unit, not in the middle of one.</p>
        <div><label className={LABEL} htmlFor="my-return-on">Back on (a unit's start)</label>
          <SearchableSelect id="my-return-on" className={INPUT} value={on} disabled={!options?.length} onChange={(e) => setOn(e.target.value)}>
            <option value="">{options === null ? "Loading…" : options.length ? "Choose the unit to come back to" : "No unit starts after that date"}</option>
            {(options ?? []).map((o) => <option key={o.date} value={o.date}>{returnOptionLabel(o)}</option>)}</SearchableSelect></div>
        <div><label className={LABEL} htmlFor="my-return-note">{extend ? "Why do you need more time? (optional)" : imBack ? "Anything the college should know (optional)" : "Anything else (optional)"}</label>
          <textarea id="my-return-note" rows={3} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </PortalModal>
  );
}
