// COURSE-ENROLMENT-PAUSE (owner 2026-12-08): the paused course's message on the offer / CoE / VoE / enrol screens. An Admin may
// "Enrol anyway" with a reason (sent as p_override_reason, audited as enrolment_pause_override); everyone else sees the message only.
// rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): Admin override with a reason; no configurable value.
import { useState } from "react";
import { useAuth } from "@/pages/admin/lib/authContext";

interface Props {
  /** The server's refusal message ("Not taking new enrolments right now (CoE): ..."). */
  message: string;
  /** Runs the same action again with the Admin's reason. */
  onOverride: (reason: string) => Promise<void> | void;
  busy?: boolean;
}

export default function EnrolAnyway({ message, onOverride, busy }: Props) {
  const isAdmin = useAuth().user?.role === "Admin";
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <div role="alert" data-testid="enrolment-paused" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <p className="flex items-start gap-2"><i className="ri-pause-circle-line mt-0.5" aria-hidden="true" /><span>{message}</span></p>
      {isAdmin && !asking ? (
        <button type="button" onClick={() => setAsking(true)} data-testid="enrol-anyway"
          className="mt-2 rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100">Enrol anyway</button>
      ) : null}
      {isAdmin && asking ? (
        <div className="mt-2 space-y-2">
          <label className="block text-xs font-semibold" htmlFor="enrol-anyway-reason">Why enrol while paused?</label>
          <textarea id="enrol-anyway-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} data-testid="enrol-anyway-reason"
            className="w-full rounded-md border border-amber-300 bg-white px-2 py-1.5 text-sm text-foreground-950" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || !reason.trim()} onClick={() => void onOverride(reason.trim())} data-testid="enrol-anyway-confirm"
              className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Working…" : "Enrol anyway"}</button>
            <button type="button" onClick={() => { setAsking(false); setReason(""); }} className="rounded-md px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100">Cancel</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
