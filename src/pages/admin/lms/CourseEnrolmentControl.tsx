// COURSE-ENROLMENT-PAUSE (owner 2026-12-08): the course header's "Published · Enrolments open" label, the Enrolments switch per side
// (CoE: Open / Paused, VoE: Open / Paused) and an amber banner per paused side with "Open enrolments". Admin only; RTO Managers read.
// rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): an Admin's on / off switch per course side; no configurable value.
import { useState } from "react";
import { OPEN_STATE, SIDE_LABEL, enrolmentLabel, pauseBanner, pauseEnrolments, pausedSides, reopenEnrolments, type EnrolmentState, type Side } from "@/pages/admin/lib/enrolmentPause";

export default function CourseEnrolmentControl({ courseId, status, state, isAdmin, onChanged }: { courseId: string; status: string;
  state: EnrolmentState | null | undefined; isAdmin: boolean; onChanged: (s: EnrolmentState) => void }) {
  const s = state ?? OPEN_STATE;
  const [form, setForm] = useState<{ side: Side; reason: string; reopenOn: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<EnrolmentState>) => {
    setBusy(true); setError("");
    try { onChanged(await fn()); setForm(null); } catch (e) { setError(e instanceof Error ? e.message : "Enrolments were not changed."); } finally { setBusy(false); }
  };
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const seg = (on: boolean, tone: "open" | "paused") => "px-2.5 py-1 text-xs font-semibold first:rounded-l-md last:rounded-r-md border "
    + (on ? (tone === "open" ? "border-green-600 bg-green-600 text-white" : "border-amber-500 bg-amber-500 text-white") : "border-background-300 bg-white text-foreground-700 hover:bg-background-100");
  return <div className="mt-2 space-y-2" data-testid="course-enrolments">
    <p className="text-xs font-semibold text-foreground-700" data-testid="course-status-label">{status || "Draft"} · {enrolmentLabel(s)}</p>
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-xs font-semibold text-foreground-600">Enrolments</span>
      {(["coe", "voe"] as Side[]).map((k) => <span key={k} className="inline-flex items-center gap-1.5">
        <span className="text-xs font-semibold text-foreground-800">{SIDE_LABEL[k]}</span>
        <span role="group" aria-label={`${SIDE_LABEL[k]} enrolments`} className="inline-flex">
          <button type="button" aria-pressed={s[k].open} disabled={!isAdmin || busy || s[k].open} className={seg(s[k].open, "open")}
            onClick={() => void run(() => reopenEnrolments(courseId, k))}>Open</button>
          <button type="button" aria-pressed={!s[k].open} disabled={!isAdmin || busy} className={seg(!s[k].open, "paused")}
            onClick={() => setForm({ side: k, reason: s[k].reason ?? "", reopenOn: s[k].reopenOn ?? "" })}>Paused</button>
        </span></span>)}
      {!isAdmin ? <span className="text-[11px] text-foreground-500">Only an Admin can change this.</span> : null}
    </div>
    {form ? <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="pause-form">
      <p className="font-semibold text-amber-950">Pause new {SIDE_LABEL[form.side]} enrolments</p>
      <p className="mt-0.5 text-xs text-amber-900">Students already enrolled carry on. Applications submitted before now can still get an offer, CoE and a batch.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_11rem]">
        <label className="text-xs font-semibold text-foreground-800">Reason (optional)
          <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} maxLength={200} className="mt-1 w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm font-normal" /></label>
        <label className="text-xs font-semibold text-foreground-800">Reopen on (optional)
          <input type="date" min={tomorrow} value={form.reopenOn} onChange={(e) => setForm({ ...form, reopenOn: e.target.value })} className="mt-1 w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm font-normal" /></label>
      </div>
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <button type="button" className="rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
        <button type="button" className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50" disabled={busy}
          onClick={() => void run(() => pauseEnrolments(courseId, form.side, form.reason, form.reopenOn))} data-testid="pause-confirm">{busy ? "Saving…" : `Pause ${SIDE_LABEL[form.side]}`}</button>
      </div>
    </div> : null}
    {pausedSides(s).map((k) => <div key={k} role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid={`pause-banner-${k}`}>
      <span><b>{SIDE_LABEL[k]}:</b> {pauseBanner(s[k])}</span>
      {isAdmin ? <button type="button" disabled={busy} onClick={() => void run(() => reopenEnrolments(courseId, k))}
        className="rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-400 hover:bg-amber-100 disabled:opacity-50">Open enrolments</button> : null}
    </div>)}
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">{error}</p> : null}
  </div>;
}
