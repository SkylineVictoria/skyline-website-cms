// COURSE-ENROLMENT-PAUSE (owner 2026-12-08): the course header's "Published · Enrolments open" label, the Enrolments switch per side
// (CoE: Open / Paused, VoE: Open / Paused) and an amber banner per paused side with "Open enrolments". Admin only; RTO Managers read.
// rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): an Admin's on / off switch per course side; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

// ENROLMENT-NEEDS-SETUP (owner, 2026-12-08: "without setup finished we can't make enrolment open; let it stay paused till setup is finished and
// 3 batches are created"): a side (CoE / VoE) shows Paused and its Open is greyed until the course setup is finished and that side has an
// active PreReq, Regular and Catch-up batch. Screen only for now; the database check follows (needs the lab).
// rule-policy: technical enrolment-needs-setup 2026-12-08 owner (ENROLMENT-NEEDS-SETUP): a side shows Paused and cannot be opened until setup is finished and it has a PreReq, Regular and Catch-up batch; screen only (database check to follow), no configurable value.
// BATCH-AT-FIRST-STUDENT (owner 2026-12-11, replaces the three batches): batches are made when the first student is assigned, so a side opens
// once the setup is finished and it has its intake side (cohort_groups); the course still needs an active trainer and room on its tabs.
// rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a side opens with its intake side, no batch needed; no configurable value.
// OPEN-WITHOUT-PREREQ (owner 2026-12-09: "Open should be activated after the wizard, why still greyed out"): a course with no prerequisite
// units has no PreReq batch, so it needs only a Regular and a Catch-up batch to open.
// COURSE-ROOM-TRAINER (owner 2026-12-09: "before the course is active it must have one trainer and one room, so there is no orphan batch"):
// a side opens only when every class of its weekly timetable has a trainer and a room, and the course has a linked trainer and location.
// rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-ROOM-TRAINER): Open needs a trainer and a room on every weekly class and a linked trainer and location; no configurable value.
type Kinds = Record<Side, Set<string>> & { sides?: Set<string>; noPrereq?: boolean; staffed?: Record<Side, boolean>; linked?: { trainer: boolean; room: boolean } };
async function staffing(courseId: string): Promise<Pick<Kinds, "staffed" | "linked">> {
  const [coe, voe, t, l, gap] = await Promise.all([
    masterWeekCall("get", { courseId, calendar: "coe" }).catch(() => null),
    masterWeekCall("get", { courseId, calendar: "voe" }).catch(() => null),
    courseTrainersList(courseId).catch(() => null),
    courseLocationsList(courseId).catch(() => null),
    // COURSE-NEEDS-STAFF (owner 2026-12-10): the database's own check, an active trainer and an active room; null when it cannot be read
    supabase.rpc("course_staff_gap", { p_course: courseId }).then(({ data, error }) => (error ? null : { gap: (data as string | null) ?? null })),
  ]);
  const ok = (w: MasterWeekSet | null) => { const ss = w?.week ? sessionsOf(w.week) : []; return ss.length > 0 && ss.every((x) => !!x.roomId && !!x.trainerId); };
  // rule-policy: technical course-needs-staff 2026-12-10 owner (COURSE-NEEDS-STAFF): Open needs an active trainer and an active room; no configurable value.
  if (gap) return { staffed: { coe: ok(coe), voe: ok(voe) }, linked: { trainer: gap.gap !== "trainer", room: gap.gap !== "room" } };
  return { staffed: { coe: ok(coe), voe: ok(voe) },
    linked: { trainer: t === null || t.some((x) => x.status === "confirmed"), room: l === null || [...l.theory, ...l.practical].some((x) => x.status === "confirmed") } };
}
async function batchKinds(courseId: string): Promise<Kinds> {
  const out: Kinds = { coe: new Set(), voe: new Set() };
  Object.assign(out, await staffing(courseId));
  const pre = await supabase.rpc("course_prereq_units", { p_course: courseId });
  // NO-PREREQ-NO-WARNING (owner 2026-12-09: "if the course has no prereq there is no need for a PreReq batch, remove the warning"): a
  // PreReq batch is asked for only when the course is known to have prerequisite units; an unreadable answer never asks for one.
  out.noPrereq = pre.error ? true : ((pre.data as unknown[] | null) ?? []).length === 0;
  // The course's live intakes (cohort_groups, one per CoE / VoE calendar) and their live batches.
  const { data: groups } = await supabase.from("cohort_groups").select("id, calendar").eq("course_id", courseId).is("archived_at", null);
  const side = new Map(((groups ?? []) as { id: string; calendar: string | null }[]).map((g) => [g.id, (g.calendar ?? "").toLowerCase()]));
  // NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): a side may open once it is set up; its intake is made with the first student.
  // rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): a set-up side may open; no configurable value.
  const { data: ready } = await supabase.rpc("course_ready_sides", { p_course: courseId });
  out.sides = new Set([...side.values(), ...((ready ?? []) as string[])]);
  if (!side.size) return out;
  const { data: batches } = await supabase.from("intake_batches").select("group_id, cohort_type, is_active, archived_at").in("group_id", [...side.keys()]);
  for (const b of (batches ?? []) as { group_id: string; cohort_type: string | null; is_active: boolean | null; archived_at: string | null }[]) {
    const k = side.get(b.group_id);
    if ((k === "coe" || k === "voe") && !b.archived_at && b.is_active !== false && b.cohort_type) out[k].add(b.cohort_type);
  }
  return out;
}
import { masterWeekCall, sessionsOf, type MasterWeekSet } from "@/pages/admin/lib/masterWeek";
import { courseTrainersList } from "@/pages/admin/lib/courseTrainers";
import { courseLocationsList } from "@/pages/admin/lib/courseLocations";
import { OPEN_STATE, SIDE_LABEL, enrolmentLabel, pauseBanner, pauseEnrolments, pausedSides, reopenEnrolments, type EnrolmentState, type Side } from "@/pages/admin/lib/enrolmentPause";

export default function CourseEnrolmentControl({ courseId, status, state, isAdmin, onChanged, setupDone, onOpenSetup, onPickStaff }: { courseId: string; status: string;
  state: EnrolmentState | null | undefined; isAdmin: boolean; onChanged: (s: EnrolmentState) => void;
  /** ENROLMENT-NEEDS-SETUP: the course setup is finished (null while it is being worked out). */ setupDone?: boolean | null;
  /** COURSE-STAFF-LINK: opens the course setup on its last screen (trainer and room). */ onOpenSetup?: () => void;
  /** DEFAULT-TRAINER-ROOM: opens the default trainer and room dialog. */ onPickStaff?: () => void }) {
  const s = state ?? OPEN_STATE;
  const [kinds, setKinds] = useState<Kinds | null>(null);
  useEffect(() => {
    let live = true;
    setKinds(null);
    void batchKinds(courseId).then((k) => { if (live) setKinds(k); }).catch(() => undefined);
    return () => { live = false; };
  }, [courseId, setupDone]);
  // Why a side cannot open yet ("" = it may).
  const notReady = (k: Side): string => {
    if (setupDone === false) return "the course setup is not finished";
    if (kinds && !kinds.sides?.has(k)) return "its master calendar or weekly timetable is not set up yet";
    // rule-policy: technical course-needs-staff 2026-12-10 owner (COURSE-NEEDS-STAFF): Open needs an active trainer and an active room; no configurable value.
    if (kinds?.linked && (!kinds.linked.trainer || !kinds.linked.room)) return `the course has no active ${!kinds.linked.trainer ? "trainer" : "room"} (Choose the default trainer and room)`;
    return "";
  };
  const blocked = { coe: notReady("coe"), voe: notReady("voe") };
  // COURSE-STAFF-PANEL (owner 2026-12-09): a side held back only by its trainer / room gets a link to the course setup's last screen.
  // rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-ROOM-TRAINER): a link to the trainer and room on the setup's last screen; no configurable value.
  const needsStaff = setupDone !== false && !!kinds && !!kinds.linked && (!kinds.linked.trainer || !kinds.linked.room);
  // PAUSED-MEANS-PAUSED (owner 2026-12-09: "if it is paused then move it to paused, don't confuse the user"): a side that is not ready
  // (setup unfinished, a batch missing, no trainer / room) shows Paused, the same as the header says.
  // rule-policy: technical paused-means-paused 2026-12-09 owner (PAUSED-MEANS-PAUSED): a side not ready shows Paused; no configurable value.
  const shownOpen = (k: Side) => s[k].open && setupDone !== false && !blocked[k];
  const openRefused = (k: Side) => !!blocked[k] && !shownOpen(k);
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
    {/* // rule-policy: technical enrolment-needs-setup 2026-12-08 owner (ENROLMENT-NEEDS-SETUP): the header says paused while the setup is unfinished; no configurable value. */}
    <p className="text-xs font-semibold text-foreground-700" data-testid="course-status-label">{status || "Draft"} · {blocked.coe && blocked.voe ? "Enrolments paused until the setup is finished" : enrolmentLabel({ ...s, coe: { ...s.coe, open: shownOpen("coe") }, voe: { ...s.voe, open: shownOpen("voe") } })}</p>
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-xs font-semibold text-foreground-600">Enrolments</span>
      {(["coe", "voe"] as Side[]).map((k) => <span key={k} className="inline-flex items-center gap-1.5">
        <span className="text-xs font-semibold text-foreground-800">{SIDE_LABEL[k]}</span>
        <span role="group" aria-label={`${SIDE_LABEL[k]} enrolments`} className="inline-flex">
          {/* // rule-policy: technical enrolment-needs-setup 2026-12-08 owner (ENROLMENT-NEEDS-SETUP): Open refused while the side is not ready; no configurable value. */}
          <button type="button" aria-pressed={shownOpen(k)} disabled={!isAdmin || busy || shownOpen(k) || openRefused(k)} className={seg(shownOpen(k), "open") + (openRefused(k) ? " cursor-not-allowed opacity-50" : "")}
            title={openRefused(k) ? `Stays paused: ${blocked[k]}.` : undefined} onClick={() => void run(() => reopenEnrolments(courseId, k))}>Open</button>
          <button type="button" aria-pressed={!shownOpen(k)} disabled={!isAdmin || busy || (setupDone === false)} className={seg(!shownOpen(k), "paused")}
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
    {/* // rule-policy: technical enrolment-needs-setup 2026-12-08 owner (ENROLMENT-NEEDS-SETUP): why a side cannot open yet, and the pause banners of the sides that can; wording only, no configurable value. */}
    {(["coe", "voe"] as Side[]).filter((k) => blocked[k]).map((k) => <p key={`ready-${k}`} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-950" data-testid={`enrolment-needs-setup-${k}`}>
      <b>{SIDE_LABEL[k]}</b>{shownOpen(k) ? ` is open, but ${blocked[k]}: create it so every student has a place.` : ` stays paused: ${blocked[k]}. It can be opened once the setup is finished and its intake is made (its batches come with the first student assigned).`}</p>)}
    {/* // rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-ROOM-TRAINER): a link to the trainer and room on the setup's last screen; no configurable value. */}
    {(needsStaff || blocked.coe || blocked.voe) && setupDone !== false && isAdmin && onOpenSetup ? <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline" data-testid="course-staff-open"
      onClick={needsStaff && onPickStaff ? onPickStaff : onOpenSetup}>{needsStaff ? "Add the course's trainer and room" : "Make the missing intake (course setup, last screen)"}<i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
    {/* // rule-policy: technical enrolment-needs-setup 2026-12-08 owner (ENROLMENT-NEEDS-SETUP): the pause banners of the sides that may open; no configurable value. */}
    {pausedSides(s).filter((k) => !openRefused(k)).map((k) => <div key={k} role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid={`pause-banner-${k}`}>
      <span><b>{SIDE_LABEL[k]}:</b> {pauseBanner(s[k])}</span>
      {isAdmin ? <button type="button" disabled={busy} onClick={() => void run(() => reopenEnrolments(courseId, k))}
        className="rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-400 hover:bg-amber-100 disabled:opacity-50">Open enrolments</button> : null}
    </div>)}
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">{error}</p> : null}
  </div>;
}
