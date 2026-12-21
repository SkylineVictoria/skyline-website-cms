// INDUCTION-MOVE (owner 2026-12-21): "Change date" on one student (the session drawer's student row and the student's Induction section use
// this one panel). New date, start and end time (end = start + the current session's length), required reason. The sessions already on that
// Melbourne date are listed (the one overlapping the chosen time picked), with "Create a new session at this time"; with none, a session is
// made for it (Finished when the time has passed, Scheduled when ahead). A date before the application / offer signing / CoE is shown as a
// warning the Admin may save past (logged). The student moves; the old session keeps its date, time and other students. No email.
// rule-policy: technical induction-move 2026-12-21 owner (INDUCTION-MOVE): layout and warnings only; induction_student_move checks everything again.
import { useEffect, useMemo, useState } from "react";
import DatePicker from "@/components/ui/DatePicker";
import { auDate } from "@/lib/induction";
import { dateTimeOf, endAfter, hhmmOf, overlaps, sessionName, time12 } from "@/lib/inductionSession";
import { earlyWarnings, inductionMoveOptions, moveBlock, moveInductionStudent, type MoveOptions } from "@/lib/inductionMove";
import { useToast } from "@/pages/admin/components/toastContext";

const INPUT = "w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const NEW = "__new__";

export interface ChangeDateProps {
  applicationId: string;
  /** the session the student moves from (null: the student's latest session, if any) */
  fromSessionId?: string | null;
  onDone?: (r: { sessionId: string; fromEmpty: boolean }) => void;
  onCancel: () => void;
}

export default function ChangeInductionDate({ applicationId, fromSessionId = null, onDone, onCancel }: ChangeDateProps) {
  const { push } = useToast();
  const [base, setBase] = useState<MoveOptions | null>(null);
  const [day, setDay] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [endTouched, setEndTouched] = useState(false);
  const [reason, setReason] = useState("");
  const [onDay, setOnDay] = useState<MoveOptions["onDay"] | null>(null);
  const [target, setTarget] = useState<string>(NEW);
  const [targetTouched, setTargetTouched] = useState(false);
  const [earlyOk, setEarlyOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    inductionMoveOptions(applicationId, null).then((o) => {
      if (!live) return;
      setBase(o);
      const from = o.sessions.find((s) => s.id === fromSessionId) ?? (fromSessionId ? null : o.sessions[0]) ?? null;
      setDay(from?.day ?? o.inductedOn ?? o.today);
      setStart(from ? hhmmOf(from.startsAt) : "10:00");
      setEnd(from ? hhmmOf(from.endsAt) : "12:00");
    }).catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [applicationId, fromSessionId]);

  const from = useMemo(() => base?.sessions.find((s) => s.id === fromSessionId) ?? (fromSessionId ? null : base?.sessions[0]) ?? null, [base, fromSessionId]);
  const lengthMin = from ? Math.max(5, Math.round((new Date(from.endsAt).getTime() - new Date(from.startsAt).getTime()) / 60000)) : 120;

  // the sessions on the chosen date
  useEffect(() => {
    if (!base || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { setOnDay(null); return; }
    let live = true;
    setOnDay(null);
    inductionMoveOptions(applicationId, day).then((o) => { if (live) setOnDay(o.onDay.filter((s) => s.id !== from?.id)); })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [applicationId, base, day, from?.id]);

  const startAt = dateTimeOf(day, start), endAt = dateTimeOf(day, end);
  // preselect the session overlapping the chosen time (until the Admin picks one)
  useEffect(() => {
    if (targetTouched || !onDay) return;
    const hit = startAt && endAt ? onDay.find((s) => overlaps(s.startsAt, s.endsAt, startAt, endAt)) : undefined;
    setTarget(hit?.id ?? NEW);
  }, [onDay, start, end, day, targetTouched]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!base) return <div className="rounded-lg border border-background-200 bg-white p-3 text-sm text-foreground-600" data-testid="change-date-panel">
    {error ? <p role="alert" className="text-red-700">{error}</p> : <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading…</>}</div>;

  const chosen = target !== NEW ? onDay?.find((s) => s.id === target) ?? null : null;
  const landsAt = chosen ? new Date(chosen.startsAt) : startAt;
  const block = moveBlock(base, from?.id ?? null, day, landsAt);
  const early = earlyWarnings(base.floors, day);
  const past = endAt ? endAt.getTime() <= Date.now() : false;
  const missing = [!day ? "date" : "", target === NEW && (!startAt || !endAt) ? "times" : "", target === NEW && startAt && endAt && endAt <= startAt ? "an end after the start" : "",
    reason.trim() ? "" : "reason", early.length && !earlyOk ? "tick Save anyway" : ""].filter(Boolean);
  const sameAsNow = from && target === NEW && day === from.day && start === hhmmOf(from.startsAt) && end === hhmmOf(from.endsAt);

  const save = async () => {
    if (busy || block || missing.length || sameAsNow) return;
    setBusy(true); setError("");
    try {
      const r = await moveInductionStudent({ applicationId, from: from?.id ?? null, to: target === NEW ? null : target, day, start, end, reason: reason.trim(), earlyOk: early.length > 0 && earlyOk, options: { ...base, onDay: onDay ?? [] } });
      push(`${base.name ?? "The student"} moved to ${sessionName(r.session)}${r.created ? " (new session)" : ""}.`, "success");
      onDone?.({ sessionId: r.session.id, fromEmpty: r.fromEmpty });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/40 p-3" data-testid="change-date-panel">
    <p className="text-sm font-semibold text-foreground-900">Change induction date{base.name ? ` · ${base.name}` : ""}</p>
    <p className="text-xs text-foreground-600">{from ? <>Now in <b>{sessionName(from)}</b>, {auDate(from.day)} · {time12(from.startsAt)} – {time12(from.endsAt)}. </> : null}
      The student moves; the session keeps its date and its other students.</p>
    <div className="grid gap-3 sm:grid-cols-3">
      <div><label className={LABEL} htmlFor={`cd-day-${applicationId}`}>New date</label>
        <DatePicker id={`cd-day-${applicationId}`} type="date" required value={day} max={base.inducted ? base.today : undefined}
          onChange={(e) => { setDay(e.target.value); setTargetTouched(false); }} className={INPUT} data-testid="change-date-day" /></div>
      <div><label className={LABEL} htmlFor={`cd-start-${applicationId}`}>Start time</label>
        <DatePicker id={`cd-start-${applicationId}`} type="time" required value={start} className={INPUT} data-testid="change-date-start"
          onChange={(e) => { setStart(e.target.value); if (!endTouched) setEnd(endAfter(e.target.value, lengthMin)); setTargetTouched(false); }} /></div>
      <div><label className={LABEL} htmlFor={`cd-end-${applicationId}`}>End time</label>
        <DatePicker id={`cd-end-${applicationId}`} type="time" required value={end} className={INPUT} data-testid="change-date-end"
          onChange={(e) => { setEnd(e.target.value); setEndTouched(true); setTargetTouched(false); }} /></div>
    </div>
    <fieldset className="space-y-1.5" data-testid="change-date-sessions">
      <legend className={LABEL}>Session on {day ? auDate(day) : "that date"}</legend>
      {onDay === null ? <p className="text-xs text-foreground-500"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Looking for sessions…</p> : <>
        {onDay.map((s) => <label key={s.id} className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-background-200 bg-white px-2.5 py-1.5 text-sm" data-testid="change-date-session">
          <input type="radio" name={`cd-target-${applicationId}`} checked={target === s.id} onChange={() => { setTarget(s.id); setTargetTouched(true); }} />
          <span className="font-medium">{sessionName(s)}</span>
          <span className="text-foreground-600">{time12(s.startsAt)} – {time12(s.endsAt)} · {s.attended} / {s.expectedCount} attended</span>
        </label>)}
        <label className="flex cursor-pointer items-center gap-2 rounded-md border border-background-200 bg-white px-2.5 py-1.5 text-sm" data-testid="change-date-new">
          <input type="radio" name={`cd-target-${applicationId}`} checked={target === NEW} onChange={() => { setTarget(NEW); setTargetTouched(true); }} />
          <span>{onDay.length ? "Create a new session at this time" : "No session on this date: create one at this time"}
            {target === NEW && startAt ? <span className="text-foreground-500"> ({past ? "made as Finished" : "made as Scheduled"})</span> : null}</span>
        </label>
      </>}
    </fieldset>
    <div><label className={LABEL} htmlFor={`cd-reason-${applicationId}`}>Reason (required)</label>
      <input id={`cd-reason-${applicationId}`} className={INPUT} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Induction actually held on this date" data-testid="change-date-reason" /></div>
    {base.inducted || base.signed ? <p className="text-xs text-foreground-600">{base.inducted ? "Completed inductions stay completed (Attended in the new session). " : ""}
      The dates on the student's induction form are updated and a new copy of the form is kept (earlier copies stay). No email is sent.</p> : null}
    {early.length ? <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" data-testid="change-date-early">
      <p><i className="ri-alert-line" aria-hidden="true" /> {auDate(day)} is before {early.map((w) => `${w.what} (${auDate(w.date)})`).join(", ")}. Correct the application dates first if they are wrong.</p>
      <label className="mt-1 flex items-center gap-2 font-semibold"><input type="checkbox" checked={earlyOk} onChange={(e) => setEarlyOk(e.target.checked)} data-testid="change-date-early-ok" />Save anyway (the reason is logged)</label>
    </div> : null}
    {block ? <p role="alert" className="text-xs font-medium text-red-700" data-testid="change-date-block">{block}</p> : null}
    {error ? <p role="alert" className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-700" data-testid="change-date-error">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !!block || missing.length > 0 || !!sameAsNow}
        onClick={() => void save()} data-testid="change-date-save">{busy ? "Moving…" : "Move student"}</button>
      <button type="button" className={`${BTN} border-background-300 text-foreground-800 hover:bg-background-100`} disabled={busy} onClick={onCancel}>Cancel</button>
      {missing.length ? <span className="text-xs text-foreground-500">Still needed: {missing.join(", ")}</span> : sameAsNow ? <span className="text-xs text-foreground-500">Choose another date or time.</span> : null}
    </div>
  </div>;
}
