import { brandText, rtoZone } from "@/lib/brandText";
import LoadingState, { BrandLoader } from "@/components/ui/LoadingState";
// rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): tentative classes hold no room or trainer, so they count as free. No configurable value.
import { withoutTentative } from "@/pages/admin/lib/tentative";
import { courseHasTuitionFee, todayIso as softToday } from "@/pages/admin/lib/rto";
import QuickCalendarsSetup from "@/pages/admin/lms/QuickCalendarsSetup";
import AxcelerateRecordImport from "@/components/axcelerate/AxcelerateRecordImport";
import { useImportAllowed } from "@/lib/axcelerateImport";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import ListPane from "@/pages/admin/components/ListPane";
import { paneGrid, useListPane, type Pane } from "@/pages/admin/lib/listPane";
import { courseWeeksLabel, generateClassSessions, HOURS_PER_WEEK, intakeDefaultName, registeredWeeks, loadIntakeLoads, loadUnitHours, rto, rtoFlow, setIntakeLoad, shownHours, type CourseDetail, type IntakeDetail, type RtoCourse, type StudyLoad, type UnitHours } from "@/pages/admin/lib/rto";
import TrainingGovCourseImport, { TrainingGovOverview } from "./TrainingGovCourseImport";
import CricosOverview from "./CricosOverview";
import CourseFeesPage from "@/pages/admin/CourseFeesPage";
import CourseInstalments from "@/pages/admin/finance/CourseInstalments";
import { CourseFacts } from "@/pages/admin/components/rto/CourseSteps";
import { supabase } from "@/pages/admin/lib/supabase";
import { Button, DangerDialog, Modal, SidePopups } from "@/pages/admin/components/ui";
import { WizardBarContext } from "@/pages/admin/components/sidePopups";
import CourseSetupSteps from "./CourseSetupSteps";
import CourseScopeStatus from "@/pages/admin/components/rto/CourseScopeStatus";
import { invokeTga } from "@/pages/admin/lib/tga";
import CricosCourseSection from "@/pages/admin/components/rto/CricosCourseSection";
import TrainingGovBulkSync from "@/pages/admin/components/rto/TrainingGovBulkSync";
import CourseFromDocuments from "@/pages/admin/components/rto/CourseFromDocuments";
import CourseFlyerDrawer from "@/pages/admin/components/rto/CourseFlyerDrawer";
import LmsUnitsPage from "./LmsUnitsPage";
import CourseTrainersTab from "./CourseTrainersTab";
import CourseRoomsTab from "./CourseRoomsTab";
import CourseExtrasStep, { type ExtrasPart } from "./CourseExtrasStep";
import CourseEnrolmentControl from "./CourseEnrolmentControl";
import CourseDefaultStaffDialog from "./CourseDefaultStaffDialog";
import { enrolmentTag, pauseEnrolments } from "@/pages/admin/lib/enrolmentPause";
import { useAuth } from "@/pages/admin/lib/authContext";
import UnitHoursEditor from "./UnitHoursEditor";
import StartDateBreaksEditor from "./StartDateBreaksEditor";
import MasterTimetableTab from "./MasterTimetableTab";
import AddUnitsFromTga from "./AddUnitsFromTga";
import VoeCalendarEditor, { VoeTab } from "./VoeCalendarEditor";
import { useNavigate, useSearchParams } from "react-router-dom";
import { loadCricos, lookupCricos, saveCricos } from "@/pages/admin/lib/cricos";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { isMissingDbObject } from "@/lib/dbErrors";
import { checkElectives, groupSizes, parseElectiveRules } from "../../../../supabase/functions/tga-course-import/packaging";
import { deleteAxcelerateLines, deleteStudentLines, type DeleteAxcelerate, type DeleteStudent } from "@/pages/admin/lib/deleteImpact";
import PrereqSourceDrawer from "./PrereqSourceDrawer";

type Tab = "overview" | "fees" | "units" | "trainers" | "rooms" | "master" | "voe" | "prereq" | "coeDaily" | "voeDaily";
const card = "rounded-2xl border border-background-200 bg-background-50 shadow-sm";
const icon = (name: string) => <i className={name + " text-xl text-primary-600"} aria-hidden="true" />;

interface SyncResult {
  code: string; filled: string[]; unitsUpdated: number; hoursFilled: number; unitsMatched: number; unitCount: number;
  failedSources: string[];
  coreAdded?: number; electivesAdded?: number; detailsSynced?: number; detailsFailed?: number; elementsAdded?: number; columnsMissing?: boolean;
  cricos: { registered: boolean; providerCode: string; courseCode: string | null } | null;
}
function describeSync(r: SyncResult) {
  const lines = [`Synced ${r.code} with Training.gov.au.`];
  lines.push(r.filled.length ? "Filled: " + r.filled.join(", ") + "." : "No empty course fields needed filling.");
  lines.push(`Units: ${r.unitsMatched} of ${r.unitCount} found in the release, ${r.unitsUpdated} refreshed (prerequisites, usage, groups)` +
    (r.hoursFilled ? `, ${r.hoursFilled} given nominal hours.` : "; units that already had nominal hours were left as they are."));
  const added = (r.coreAdded ?? 0) + (r.electivesAdded ?? 0);
  if (added) lines.push(`Added ${added} missing core unit${added === 1 ? "" : "s"}. Choose electives with Units › Add Unit.`);
  if (r.detailsSynced || r.elementsAdded) lines.push(`Unit content: details refreshed for ${r.detailsSynced ?? 0} active units; elements, criteria and evidence added for ${r.elementsAdded ?? 0}.`);
  if (r.detailsFailed) lines.push(`${r.detailsFailed} units could not be read from training.gov.au; run Sync again later.`);
  if (r.columnsMissing) lines.push("Unit release and application details need the database update (migration 20261115140000).");
  // CRICOS is reported on its own line (see fillCricos), never as a failed source.
  const failed = r.failedSources.filter(source => !source.startsWith("CRICOS"));
  if (failed.length) lines.push("Not reachable: " + failed.join("; "));
  return lines;
}

/** After a sync: fill the CRICOS register entry when the qualification is registered and the course has none yet. */
async function fillCricos(courseId: string, r: SyncResult): Promise<string> {
  if (!r.cricos) return "CRICOS: not checked (set the CRICOS provider code in Settings, or the register did not respond).";
  if (!r.cricos.registered || !r.cricos.courseCode) {
    return `CRICOS: ${r.code} is not registered on CRICOS for provider ${r.cricos.providerCode}, so there is no CRICOS code to fill.`;
  }
  const code = r.cricos.courseCode;
  try {
    const current = await loadCricos(courseId);
    if (current.fetchedAt || current.fields.cricos_course_code) {
      return `CRICOS: registered as ${code}. The course already has CRICOS details; use Edit › Fetch from CRICOS to compare and update them.`;
    }
    const lookup = await lookupCricos(code);
    await saveCricos(courseId, { fields: lookup.fields, locations: lookup.locations, snapshot: lookup.snapshot, fetchedAt: lookup.fetched_at, edited: [] });
    const weeks = lookup.fields.cricos_duration_weeks;
    const detail = await rto<CourseDetail>("course_get", { courseId });
    if (!detail.course.duration?.trim() && typeof weeks === "number") await rto("course_save", { courseId, duration: `${weeks} weeks` });
    return `CRICOS: filled from ${code} (fees, duration, institution, locations).` + (lookup.warnings.length ? " " + lookup.warnings.join(" ") : "");
  } catch (e) {
    return `CRICOS: registered as ${code}, but it could not be filled automatically (${e instanceof Error ? e.message : "error"}). Use Edit › Fetch from CRICOS.`;
  }
}

/** LMS course information workspace. Reads authoritative course records only; children manage their own records. */
type PurgeCounts = Record<string, { deleted?: number; cleared?: number }>;
/** Plain names for the tables a course delete touches; others are shown by their table name. */
const PURGE_LABELS: Record<string, string> = {
  "cms_courses": "course", "cms_course_units": "unit", "course_intakes": "intake", "class_sessions": "class", "intake_enrolments": "Qualification",
  "intake_enrolment_units": "student unit placement", "intake_units": "intake unit", "intake_class_times": "weekly class time", "intake_trainers": "intake trainer",
  "unit_contents": "learning content item", "lms_unit_resources": "unit resource", "asm_assessments": "assessment", "asm_submissions": "submission",
  "asm_unit_outcomes": "unit result", "course_completions": "certificate / statement", "class_attendance": "attendance mark", "attendance_marks": "attendance mark",
  "course_fee_items": "fee line", "course_fee_setups": "fee setup", "course_coe_units": "CoE master calendar row", "course_voe_units": "VoE master calendar row", "intake_batches": "class batch", "batch_students": "batch membership", "enrollment_application_courses": "application course choice",
  "rto_enrolment_units": "student unit", "lms_intake_students": "intake allocation", "course_term_breaks": "term break", "intake_groups": "intake group",
};
/** Our own labels are singular ("class" -> "classes"); labels made from a table name are already plural and stay as they are. */
const plural = (n: number, word: string, known: boolean) => !known || n === 1 ? `${n} ${word}`
  : `${n} ${/(s|x|ch|sh)$/.test(word) ? `${word}es` : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`}`;
function describePurge(tables: PurgeCounts): string[] {
  const rows = Object.entries(tables).map(([table, c]) => {
    const short = table.replace(/^public\./, "").replace(/^"|"$/g, "");
    const label = PURGE_LABELS[short] ?? short.replace(/^hr\./, "").replace(/_/g, " ");
    return { short, label, known: short in PURGE_LABELS, deleted: c.deleted ?? 0, cleared: c.cleared ?? 0 };
  }).filter(r => r.short !== "cms_courses");
  rows.sort((x, y) => y.deleted - x.deleted);
  const lines = rows.filter(r => r.deleted).map(r => `${plural(r.deleted, r.label, r.known)} deleted`);
  const cleared = rows.filter(r => r.cleared && !r.deleted);
  if (cleared.length) lines.push(`Links cleared (rows kept): ${cleared.map(r => `${r.cleared} ${r.label}`).join(", ")}`);
  return lines;
}

export default function LmsCoursesPage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [addingCourse, setAddingCourse] = useState<null | "tga">(null);
  const [selectedId, setSelectedId] = useState("");
  // COURSES-LIST-OPEN (owner, 2026-12-01: "not all courses are displayed"): the course list starts open (a new key, so an earlier fold is not kept).
  const savedPane = useListPane("courses-open", false);
  const [addMenu, setAddMenu] = useState(false);
  // The Master calendar is a wide table: on that tab the course list is folded unless it is opened there.
  const [masterList, setMasterList] = useState(false);
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  /** Whether the selected course's master calendar (wizard step 4) is saved; null while unknown. */
  const [masterSaved, setMasterSaved] = useState<boolean | null>(null);
  // FEE-BEFORE-SETUP (owner 2026-12-12: "Without course fee don't allow wizard to go ahead"): the calendars wait for a tuition fee.
  const [hasFee, setHasFee] = useState<boolean | null>(null);
  // Whether the course's VoE master calendar is saved (null: not read yet, or not available on this database).
  const [voeSaved, setVoeSaved] = useState<boolean | null>(null);
  const [unitHours, setUnitHours] = useState<Record<string, UnitHours>>({});
  const [query, setQuery] = useState("");
  const [campus, setCampus] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  // COURSE-ENROLMENT-PAUSE: filter by Enrolments (Open / CoE paused / VoE paused / Paused)
  const [enrolFilter, setEnrolFilter] = useState("");
  const isAdmin = useAuth().user?.role === "Admin";
  // COURSE-ROOMS-MANY (owner 2026-12-09: "Show trainor and room screen here"): the course page has Trainers and Rooms tabs again
  // (replaces NO-COURSE-RESOURCE-TABS); several of each, one main.
  const [tab, setTab] = useState<Tab>("overview");

  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [editing, setEditing] = useState(false);
  const [bulkSync, setBulkSync] = useState(false);
  const [fromDocs, setFromDocs] = useState(false);
  /** COURSE-FLYER: the from-documents reader in flyer mode (one flyer, its units; the flyer is not filed on a unit). */
  const [fromFlyer, setFromFlyer] = useState(false);
  const [flyerFor, setFlyerFor] = useState("");
  // CRM-COURSE-IMPORT (owner, 2026-12-01: "allow importing a course and its units as the student import from the CRM does"): aXcelerate's
  // course import (the course, its units, classes and trainers; a missing course is created as a Draft), from the Add course menu.
  const [crmImport, setCrmImport] = useState(false);
  // FINISH-ASK (owner, 2026-12-01: "you can't use this course until you create the intake with the VoE and CoE master calendars and the
  // VoE and CoE batches: continue creating it or save and finish the setup later?"): the course id asked about.
  const crmAllowed = useImportAllowed();
  const [menuOpen, setMenuOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  // New course wizard: 1 course (Add course / Sync), 2 units in the Add units popup (packaging rules met), 3 the units' SLIT
  // hours (required), 4 the master calendar (start date and term breaks: every unit's dates are calculated), 5 its first
  // intake with its class timetable (the week grid, room and trainer). Students are added only through the enrolment wizard.
  // A step closed with X stays waiting (hidden): "Continue setup" on the unfinished course opens it again.
  // ?setup=1 (Cohorts › Finish setup, owner 2026-11-30): open the setup wizard at the step the course is on.
  const [autoSetup, setAutoSetup] = useState(false);
  // rule-policy: technical wizard-steps The course setup wizard steps (screens in order), including the CoE / VoE PreReq master calendars.
  const [wizard, setWizard] = useState<{ courseId: string; step: "units" | "hours" | "extras" | "master" | "voe" | "classes" | "quick"; intakeId?: string; startDate?: string; cycles?: number; hidden?: boolean; load?: StudyLoad; review?: boolean; part?: ExtrasPart } | null>(null);
  // QUICK-REMEMBER (owner, 2026-12-01): the start date and cycles picked on the quick screen, per course, for the Master CoE calendar.
  const [quickPick, setQuickPick] = useState<Record<string, { start: string; cycles: number }>>({});
  const rememberPick = useCallback((courseId: string, start: string, cycles: number) =>
    setQuickPick((m) => (m[courseId]?.start === start && m[courseId]?.cycles === cycles ? m : { ...m, [courseId]: { start, cycles } })), []);
  const navigate = useNavigate();
  // Step 4 to 5 (owner, 2026-11-20: no intake screen): the intake is made by itself on the master calendar's dates, named
  // "Intake N", CoE (changed to VoE in the timetable form), and the weekly timetable opens. Without a saved master the old
  // intake form opens instead.
  // CoE / VoE, chosen first on step 4 and kept for the course's wizard (saved on the intake when it is made).
  const [wizardLoad, setWizardLoad] = useState<{ courseId: string; load: StudyLoad } | null>(null);
  const loadFor = (courseId: string) => (wizardLoad?.courseId === courseId ? wizardLoad.load : null);
  // The intake's name, typed on step 4 (null: the default from CoE / VoE and the start date).
  const [wizardName, setWizardName] = useState<{ courseId: string; name: string | null } | null>(null);
  const nameFor = (courseId: string) => (wizardName?.courseId === courseId ? wizardName.name?.trim() || null : null);
  useEffect(() => {
    if (wizard?.step !== "master" || loadFor(wizard.courseId)) return;
    const courseId = wizard.courseId;
    let live = true;
    void loadIntakeLoads(courseId).then(m => {
      const first = Object.values(m)[0];
      if (live && first) setWizardLoad(w => (w?.courseId === courseId ? w : { courseId, load: first }));
    }).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per step 4 of a course
  }, [wizard?.step, wizard?.courseId]);
  const [finishing, setFinishing] = useState(false);
  const creatingRef = useRef(false);
  // SAVE-LATER (owner 2026-12-02: "each screen: save and finish later"): the screen saves what it holds, then the wizard closes; the course
  // stays unfinished and Continue setup comes back to the step still to do (the batch weeks stay kept on this page until Finish).
  const saveLater = () => { void releaseLock(); setWizard(null); setTab("overview"); setReloadKey(k => k + 1); };
  // COURSE-GO-LIVE-REPORT (owner 2026-12-01: "the wizard got finished without the course becoming active"): what the course still needs.
  const [pausing, setPausing] = useState(false);
  const [liveReport, setLiveReport] = useState<{ courseId: string; active: boolean; missing: string[]; failed: string[] } | null>(null);
  // PREREQ-SOURCE (owner 2026-12-21): the "Choose the PreReq for VoE students" step opens its drawer over this screen.
  const [prereqSourceFor, setPrereqSourceFor] = useState<{ courseId: string; code: string } | null>(null);
  // DEFAULT-TRAINER-ROOM (owner 2026-12-09): after Finish has created the batches, the course's default trainer and room are asked first.
  const [defaultsFor, setDefaultsFor] = useState("");
  // FIX-CLASHES (owner 2026-12-08: "No buttons are doing anything here"): a refused Finish opens the weekly timetables with the clashes listed,
  // instead of trying again and failing silently.
  const [clashNote, setClashNote] = useState<{ courseId: string; lines: string[] } | null>(null);
  const splitClashes = (msgs: string[]) => msgs.flatMap((m) => m.split(/(?<=\.)\s+(?=(?:CoE|VoE|COE|VOE)[^:]{0,30}:)/)).map((x) => x.trim()).filter(Boolean);
  const fixClashes = (courseId: string, msgs: string[]) => {
    setClashNote({ courseId, lines: splitClashes(msgs) });
    void acquireLock(courseId).then((ok) => { if (ok) { setTab("overview"); setWizard({ courseId, step: "quick" }); } }).catch(() => undefined);
  };
  /** Daily timetable of one kind: an existing intake of that kind opens as before (editing); otherwise the draft screen opens. */
  // OPENING (owner, 2026-12-01: "the CoE regular batch didn't open on one click; the second click opened it"): the batch screen reads the lock,
  // the course and the master calendar first; meanwhile an overlay says so and further clicks wait.
  const [opening, setOpening] = useState("");
  // NO-REGULAR-BATCH-SCREEN (owner 2026-12-08: "We can't open this at all nor voe batch one too just delete it"): the CoE / VoE Regular
  // Batch screens are gone from Course setup; every way to them opens the weekly timetables (the batch weeks come from them at Finish).
  // rule-policy: technical no-silent-go-live 2026-12-13 owner (NO-SILENT-GO-LIVE): continuing at the last step opens the Unit schedule; no configurable value.
  const openClasses = async (courseId: string, _load?: StudyLoad, schedule = false) => {
    void _load;
    if (opening) return;
    try {
      if (!await acquireLock(courseId)) return; // another manager's wizard session holds the course
      // COURSE-SETUP-ORDER (owner 2026-12-18): the calendar comes before the payment plan, so the fee no longer sends the setup back here;
      // the tuition fee and a payment plan are needed on step 5 before Publish.
      // rule-policy: technical no-silent-go-live 2026-12-13 owner (NO-SILENT-GO-LIVE): the Unit schedule with its Finish; no configurable value.
      setWizard(schedule ? { courseId, step: "quick", review: true } : { courseId, step: "quick" });
    } catch (e) { setDetailError(e instanceof Error ? e.message : "The course could not be opened."); }
  };
  /** Finish: both intakes are created now, each with its booked week and dated classes; nothing is left behind if a step fails. */
  /** The course's CoE and VoE intakes with their batches, one request per calendar; the course goes live when everything is set. */
  const createIntakes = async (courseId: string) => {
    // WIZARD-LOCK (owner 2026-12-02: "don't allow the user to click anything before it's over"): one run at a time; the overlay blocks the page.
    if (creatingRef.current) return;
    creatingRef.current = true;
    // rule-policy: technical wizard-lock 2026-12-02 owner (WIZARD-LOCK): Finish runs once at a time; fixed, no configurable value.
    try { await createIntakesOnce(courseId); } finally { creatingRef.current = false; }
  };
  const createIntakesOnce = async (courseId: string) => {
    const failed: string[] = [];
    setClashNote(null);
    // WEEKLY-HOURS-ONLY (owner 2026-12-12): no PreReq week is saved at Finish; each PreReq batch gets its days and times when it is made.
    // NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12: "No intake until a student"): Finish makes no intake; the course goes live from its
    // master calendars and weekly timetables, and each side's intake is made when its first student is placed.
    // rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): intake made with the first student; no configurable value.
    setOpening("Checking that the course can go live…");
    const live = await supabase.rpc("course_go_live", { p_course: courseId });
    setOpening("");
    const report = (live.data ?? null) as { active?: boolean; missing?: string[] } | null;
    await releaseLock();
    setWizard(null); setReloadKey(k => k + 1);
    // LAND-ON-INTAKES (owner 2026-12-01: "after finishing the wizard land on the intake page, not on batch"): Cohort / Intake opens with
    // the course's intakes folded and says whether the course is live or what is still missing.
    // STAY-ON-COURSE (owner 2026-12-08: "don't move the user to cohort, let him stay at course only"): the course stays open here and says
    // whether it is live or what is still missing (replaces LAND-ON-INTAKES' move to Cohort / Intake).
    // rule-policy: technical stay-on-course 2026-12-08 owner (STAY-ON-COURSE): where the wizard ends; no configurable value.
    setTab("overview"); void load(courseId);
    setLiveReport({ courseId, active: !!report?.active, failed, missing: live.error ? [live.error.message] : report?.missing ?? [] });
    // STAFF-BEFORE-FINISH (replaces DEFAULT-TRAINER-ROOM's dialog after Finish): the trainer and room were picked before Finish.
  };
  /** WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule"): Finish needs the master calendars and their hours a week only; no
   *  weekly timetables are read and no batch week is asked here. Each Regular and PreReq batch gets its days and times when it is made with
   *  its first student. A side that already has an open intake keeps it. */
  // rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): Finish from the master calendars and hours a week; no configurable value.
  const finishFromWeekly = async (courseId: string) => {
    if (opening || finishing) return;
    setOpening("Reading the master calendars…");
    try {
      if (!await acquireLock(courseId)) { setOpening(""); return; }
      const master = await supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId } });
      const startDate = (master.data as { startDate?: string | null } | null)?.startDate ?? "";
      if (!startDate) { setOpening(""); void openClasses(courseId, "coe"); return; }
      setOpening("");
      await finishWizard(courseId);
    } catch (e) {
      setOpening(""); await releaseLock(); setWizard(null); setTab("overview"); void load(courseId); setReloadKey(k => k + 1);
      setLiveReport({ courseId, active: false, failed: [], missing: [e instanceof Error ? e.message : "The intakes were not created."] });
    }
  };
  const finishWizard = async (courseId: string) => {
    if (finishing) return;
    setFinishing(true);
    // HOLD-SCREEN (owner, 2026-12-01: "while the intakes are created, hold the screen showing it is creating so the user does not keep clicking").
    setOpening("Getting ready…");
    const discard = () => supabase.rpc("rto_intake_wizard", { p_action: "discard", p_data: { courseId } });
    try {
      await discard();
      // course_go_live names what is still missing (e.g. the VoE hours a week); no batch is made here (BATCH-AT-FIRST-STUDENT).
      // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no batches at Finish; no configurable value.
      await supabase.rpc("rto_intake_wizard", { p_action: "finish", p_data: { courseId } });
      await createIntakes(courseId);
    } catch (e) {
      await discard();
      throw new Error(`The course setup was not finished: ${e instanceof Error ? e.message : "error"} Nothing was saved.`);
    } finally { setOpening(""); setFinishing(false); setReloadKey(k => k + 1); }
  };
  // Wizard lock: only one manager runs a course's wizard at a time (20261121180000). The page acquires the lock when the
  // wizard opens, pings while it is open and releases it on Finish or when the page closes; a crashed page stops pinging
  // and the lock goes stale after lms.wizard_lock_minutes (15), so another manager can take over.
  const lockRef = useRef<string | null>(null);
  const [lockHeld, setLockHeld] = useState<{ by: string; since: string } | null>(null);
  const acquireLock = async (courseId: string): Promise<boolean> => {
    const { data, error } = await supabase.rpc("rto_wizard_session", { p_action: "acquire", p_data: { courseId } });
    if (error) return true; // the lock function is not on this database yet: the wizard still opens
    const d = data as { ok?: boolean; lockedBy?: string; since?: string } | null;
    if (d?.ok) { lockRef.current = courseId; setLockHeld(null); return true; }
    setLockHeld({ by: d?.lockedBy ?? "another manager", since: d?.since ?? "" });
    return false;
  };
  // PREREQ-SOURCE: once the PreReq for VoE students is chosen, the go-live check runs again and says whether the course is live now.
  const finishGoLive = async (courseId: string) => {
    const live = await supabase.rpc("course_go_live", { p_course: courseId });
    const report = (live.data ?? null) as { active?: boolean; missing?: string[] } | null;
    if (live.error) { setDetailError(live.error.message); return; }
    setLiveReport({ courseId, active: !!report?.active, missing: report?.missing ?? [], failed: [] });
    setReloadKey(k => k + 1);
  };
  const releaseLock = async () => {
    const courseId = lockRef.current;
    lockRef.current = null;
    if (courseId) await supabase.rpc("rto_wizard_session", { p_action: "release", p_data: { courseId } }).then(() => undefined, () => undefined);
  };
  useEffect(() => {
    if (!wizard || wizard.hidden) return;
    const courseId = wizard.courseId;
    const t = window.setInterval(() => { void supabase.rpc("rto_wizard_session", { p_action: "ping", p_data: { courseId } }).then(() => undefined, () => undefined); }, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ping for as long as this wizard screen is open
  }, [wizard?.courseId, wizard?.hidden]);
  // Leaving the page with the wizard open releases the lock (the drafts stay; the wizard resumes from Continue setup).
  useEffect(() => () => { void releaseLock(); }, []);

  // Only the latest load picks the course: an older one finishing later must not switch back (it hid the wizard after Sync).
  const loadSeq = useRef(0);
  const load = useCallback(async (courseId?: string, quiet = false) => {
    const mine = ++loadSeq.current;
    if (!quiet) setLoading(true);
    try {
      const [cs, me] = await Promise.all([
        rto<RtoCourse[]>("course_list"),
        rto<{rtoManager:boolean}>("me"),
      ]);
      if (mine !== loadSeq.current) return;
      setCourses(cs); setCanEdit(me.rtoManager); setError("");
      setSelectedId(previous => {
        const preferred = courseId ?? previous;
        return cs.some(c => c.id === preferred) ? preferred : (cs[0]?.id ?? "");
      });
    } catch (e) { if (mine === loadSeq.current) setError(e instanceof Error ? e.message : "Could not load courses."); }
    finally { if (mine === loadSeq.current) setLoading(false); }
  }, []);
  const [params, setParams] = useSearchParams();
  useEffect(() => { void load(params.get("course") ?? undefined); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  // LIVE-DATA: the list and the picked course load again in place after a change; never under the open setup wizard or while editing
  useDataChanged(() => { if (wizard || editing || saving) return; void load(undefined, true); setReloadKey(k => k + 1); });
  useEffect(() => {
    setMasterSaved(null);
    if (!selectedId) return;
    let live = true;
    void supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: selectedId } })
      .then(({ data }) => { if (live) setMasterSaved(!!(data as { saved?: boolean } | null)?.saved); });
    setHasFee(null);
    void courseHasTuitionFee(selectedId).then((f) => { if (live) setHasFee(f); });
    setVoeSaved(null);
    void supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId: selectedId } })
      .then(({ data, error }) => { if (live && !error) setVoeSaved(!!(data as { saved?: boolean } | null)?.saved); });
    return () => { live = false; };
  }, [selectedId, reloadKey]);
  // A link such as the dashboard's "Open master calendar" names the course and the tab.
  useEffect(() => {
    const wanted = params.get("tab");
    if (!params.get("course") || !courses.length) return;
    // The calendars are their own screens (LMS › Master calendar): an old link to the course's calendar tab opens it there.
    if (wanted === "master" || wanted === "voe") { navigate(`/admin/lms/master-calendar?course=${encodeURIComponent(params.get("course") ?? "")}${wanted === "voe" ? "&load=voe" : ""}`, { replace: true }); return; }
    if (wanted === "units") setTab(wanted);
    if (params.get("setup")) setAutoSetup(true);
    setParams({}, { replace: true });
  }, [courses, params, setParams, navigate]);
  useEffect(() => {
    setDetail(null); setDetailError("");
    if (!selectedId) return;
    let current = true;
    setDetailLoading(true);
    rto<CourseDetail>("course_get", { courseId: selectedId })
      .then(result => { if (current) setDetail(result); })
      .catch(e => { if (current) setDetailError(e instanceof Error ? e.message : "Could not load course units."); })
      .finally(() => { if (current) setDetailLoading(false); });
    return () => { current = false; };
  }, [selectedId, reloadKey]);
  // your RTO hours per unit (accepted, or the nominal hours until accepted) give the course duration.
  useEffect(() => {
    setUnitHours({});
    if (!selectedId) return;
    let current = true;
    loadUnitHours(selectedId)
      .then(list => { if (current) setUnitHours(Object.fromEntries(list.map(h => [h.unitId, h]))); })
      .catch(() => { /* without saved hours the nominal hours are used */ });
    return () => { current = false; };
  }, [selectedId, reloadKey]);

  const save = useCallback(async (action: "course_save" | "units_save", data: Record<string, unknown>) => {
    if (!canEdit || !selectedId || saving) return;
    setSaving(true); setDetailError("");
    try {
      const out = await rto<CourseDetail | RtoCourse>(action, { courseId: selectedId, ...data });
      if ("course" in out) {
        setDetail(out);
        setCourses(previous => previous.map(c => c.id === selectedId ? out.course : c));
      } else {
        setDetail(previous => previous ? { ...previous, course: out } : previous);
        setCourses(previous => previous.map(c => c.id === selectedId ? out : c));
      }
      setSavedAt(new Date().toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: rtoZone() }));
    } catch (e) { setDetailError(e instanceof Error ? e.message : "Unable to save course."); }
    finally { setSaving(false); }
  }, [canEdit, selectedId, saving]);
  // Deleting a course deletes everything under it (owner, 2026-11-24: "delete any course; if it has sub records delete those too, just ask
  // one time"): the dialog lists what goes (rto_course_delete_preview) and Yes deletes it all (rto_course_delete_all, 20261124121517).
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deletePreview, setDeletePreview] = useState<string[] | null>(null);
  // COURSE-DELETE-GUARD (owner 2026-12-10): a course with fee lines, intakes or applications needs its code typed and a logged reason.
  const [deleteGuard, setDeleteGuard] = useState<{ code: string; needsCode: boolean; feeLines: number; intakes: number; applications: number } | null>(null);
  const remove = useCallback(() => {
    if (!canEdit || !selectedId || saving) return;
    setDeleteError(""); setDeletePreview(null); setDeleteGuard(null); setDeleteOpen(true);
    void supabase.rpc("admin_delete_course", { p_course: selectedId, p_dry: true }).then(({ data, error: e }) => {
      if (e) { setDeletePreview([]); setDeleteError(isMissingDbObject(e, "admin_delete_course") ? "Deleting a course with everything under it needs a database update that is not applied yet (COURSE-DELETE-EVERYTHING)." : e.message); return; }  // rule-policy: technical friendly-errors a missing RPC reads as an update not applied yet
      const dry = data as { counts?: Record<string, number>; students?: DeleteStudent[]; axcelerate?: DeleteAxcelerate[]; guard?: { code: string; needsCode: boolean; feeLines: number; intakes: number; applications: number } } | null;
      setDeleteGuard(dry?.guard ?? null);
      // DELETE-CLEANUP (owner 2026-12-05): the affected students and the aXcelerate records a re-import would bring back
      setDeletePreview([...describePurge(Object.fromEntries(Object.entries(dry?.counts ?? {}).map(([t, n]) => [t, { deleted: n }]))),
        ...deleteStudentLines(dry?.students), ...deleteAxcelerateLines(dry?.axcelerate)]);
    });
  }, [canEdit, saving, selectedId]);
  const confirmRemove = useCallback(async (reason: string) => {
    const course = courses.find(c => c.id === selectedId);
    if (!course) return;
    setSaving(true); setDeleteError("");
    // rule-policy: technical course-delete-guard COURSE-DELETE-GUARD (owner 2026-12-10): a course with fee lines, intakes or applications is deleted with its code typed and a logged reason; no configurable value.
    const { error: failed } = await supabase.rpc("admin_delete_course", { p_course: course.id, p_confirm: deleteGuard?.needsCode ? deleteGuard.code : "DELETE", p_reason: reason || null });
    setSaving(false);
    if (failed) { setDeleteError(failed.message || "Unable to delete the course."); return; }
    setDeleteOpen(false); setSavedAt(""); setSelectedId("");
    void load();
  }, [courses, deleteGuard, load, selectedId]);
  const sync = useCallback(async () => {
    if (!canEdit || !selectedId || syncing) return;
    setSyncing(true); setDetailError(""); setSyncNote([]);
    const { data, error: syncError } = await invokeTga<SyncResult>({ action: "sync", courseId: selectedId });
    setSyncing(false);
    if (syncError || !data) {
      const detail = syncError && "context" in syncError && syncError.context instanceof Response ? await syncError.context.json().catch(() => null) : null;
      setDetailError(typeof detail?.error === "string" ? detail.error : "Could not sync with Training.gov.au.");
      return;
    }
    setSyncNote([...describeSync(data), await fillCricos(selectedId, data)]);
    setReloadKey(k => k + 1);
    void load(selectedId);
  }, [canEdit, load, selectedId, syncing]);
  const campuses = useMemo(() => Array.from(new Set(courses.map(c => c.campus).filter((x): x is string => !!x))).sort(), [courses]);
  const visible = useMemo(() => courses.filter(c =>
    (!activeOnly || c.isActive) && (!campus || c.campus === campus) &&
    // rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): paused course sides shown / refused with an Admin override; no configurable value.
    (!enrolFilter || (enrolFilter === "paused" ? enrolmentTag(c.enrolment) !== "Open" : enrolmentTag(c.enrolment) === enrolFilter)) &&
    (c.label + " " + c.code).toLowerCase().includes(query.trim().toLowerCase())
  ), [courses, query, campus, activeOnly, enrolFilter]);
  const selected = courses.find(c => c.id === selectedId);
  // Inactive units (electives not delivered) do not count toward the course.
  const units = (detail?.units ?? []).filter(unit => unit.isActive);
  // ELECTIVES-BEFORE-HOURS (owner 2026-12-10: "without electives we can't move further"; "Save and finish later" then Continue setup opened
  // Unit hours with only the core units): the Units step is done only when the course's electives meet the qualification's packaging rules
  // (the same check as the Units step, from training.gov.au). Unknown (not a training.gov.au qualification, or it cannot be read) = done.
  // rule-policy: technical electives-before-hours 2026-12-10 owner (ELECTIVES-BEFORE-HOURS): the Units step stays open until the packaging rules are met; no configurable value.
  const [electivesShort, setElectivesShort] = useState<Record<string, boolean>>({});
  const electivesAsked = useRef(new Set<string>());
  const unitKey = detail ? `${detail.course.id}:${units.map(u => u.code).sort().join(",")}` : "";
  useEffect(() => {
    if (!detail || !units.length || unitKey in electivesShort || electivesAsked.current.has(unitKey)) return;
    const key = unitKey; electivesAsked.current.add(key);
    type Rel = { core: { code: string }[]; electives: { code: string; groups: string[] }[]; groups: Record<string, unknown>; requiredElectives: number | null; packagingRules: string };
    void invokeTga<Rel>({ action: "details", code: detail.course.code.trim().toUpperCase() }).then(({ data }) => {
      if (!data?.electives) { setElectivesShort(m => ({ ...m, [key]: false })); return; }
      const core = new Set(data.core.map(u => u.code.toUpperCase()));
      const groupsOf = new Map(data.electives.map(u => [u.code.toUpperCase(), u.groups]));
      const rules = parseElectiveRules(data.packagingRules, data.requiredElectives, Object.keys(data.groups), groupSizes(data.electives));
      const mine = units.map(u => u.code.trim().toUpperCase()).filter(c => !core.has(c)).map(c => ({ code: c, groups: groupsOf.get(c) ?? null }));
      setElectivesShort(m => ({ ...m, [key]: !checkElectives(rules, mine).complete }));
    }).catch(() => setElectivesShort(m => ({ ...m, [key]: false })));
  }, [unitKey, detail, units, electivesShort]);
  // NO-SKIP-ELECTIVES (owner 2026-12-13: "don't allow to move further"): while a course in setup is short of the electives its packaging
  // rules need, every later setup screen (hours, fees, calendars, Unit schedule), however it was opened, goes back to Units.
  // rule-policy: technical no-skip-electives 2026-12-13 owner (NO-SKIP-ELECTIVES): no setup step after Units before the packaging rules are met; no configurable value.
  const unitsShort = !!detail && !detail.course.isActive && electivesShort[unitKey] === true;
  useEffect(() => {
    if (!unitsShort || !detail || wizard?.courseId !== detail.course.id || wizard.step === "units") return;
    setWizard({ courseId: detail.course.id, step: "units" });
  }, [unitsShort, detail, wizard]);
  const slit = units.map(u => shownHours(u.id ? unitHours[u.id] : undefined, u.nominalHours));
  const slitHours = slit.reduce((sum, h) => sum + (h?.slitHours ?? 0), 0);
  const slitPending = slit.some(h => h && !h.confirmed);
  // COURSE-CARD-CRICOS (owner 2026-12-22: "in place of this duration use CRICOS hours", "hide RTO hours", "make it editable for weeks"):
  // the card shows the CRICOS duration in weeks (cms_courses.cricos_duration_weeks, from the CRICOS register); while the course is being
  // edited the weeks can be changed there (saved as an edited CRICOS field, like the CRICOS tab).
  // rule-policy: technical course-card-cricos 2026-12-22 owner (COURSE-CARD-CRICOS): which facts the course card shows; no configurable value.
  const [cricosWeeks, setCricosWeeks] = useState<number | null | undefined>(undefined);
  const [weeksDraft, setWeeksDraft] = useState("");
  const [weeksError, setWeeksError] = useState("");
  useEffect(() => {
    let live = true;
    setCricosWeeks(undefined); setWeeksError("");
    if (!selectedId) return;
    // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
    void supabase.from("cms_courses").select("cricos_duration_weeks").eq("id", selectedId).maybeSingle<{ cricos_duration_weeks: number | null }>()
      .then(({ data }) => { if (live) { setCricosWeeks(data?.cricos_duration_weeks ?? null); setWeeksDraft(data?.cricos_duration_weeks ? String(data.cricos_duration_weeks) : ""); } });
    return () => { live = false; };
  }, [selectedId, reloadKey]);
  const saveWeeks = async (courseId: string, text: string) => {
    const weeks = text.trim() === "" ? null : Number(text);
    // rule-policy: technical course-card-cricos 2026-12-22 owner (COURSE-CARD-CRICOS): whole weeks from 1 to 520; no configurable value.
    if (weeks !== null && (!Number.isInteger(weeks) || weeks < 1 || weeks > 520)) { setWeeksError("Whole weeks from 1 to 520."); return; }
    if (weeks === (cricosWeeks ?? null)) { setWeeksError(""); return; }
    try {
      const record = await loadCricos(courseId);
      await saveCricos(courseId, { ...record, fields: { ...record.fields, cricos_duration_weeks: weeks } });
      setCricosWeeks(weeks); setWeeksError("");
    // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
    } catch (e) { setWeeksError(e instanceof Error ? e.message : "The weeks could not be saved."); }
  };

  const pick = (id: string) => { setSelectedId(id); setTab("overview"); setSavedAt(""); setEditing(false); setSyncNote([]); setMenuOpen(false); };
  /** next: "units" opens Add units (then the first intake), "intake" opens New intake (units already chosen), "none" just shows it. */
  const reloadAfterAdd = (courseId: string, next: "units" | "intake" | "none" = "none") => {
    setAddingCourse(null); setQuery(""); setCampus(""); setActiveOnly(false); setSavedAt(""); setEditing(false); setSyncNote([]);
    setTab(next === "none" ? "overview" : "units"); setWizard(next === "none" ? null : { courseId, step: next === "intake" ? "master" : next });
    setReloadKey(k => k + 1); void load(courseId);
  };
  // A new (inactive) course is finished only through the wizard (owner, 2026-11-20): units, their hours, the master calendar,
  // then an intake with its weekly class times. Until then it cannot be made active, and the course shows where to carry on.
  // COURSE-GO-LIVE-REPORT (owner 2026-12-01): the setup is done when the course is live; a VoE batch alone used to count as done, so a
  // course without its CoE batch week showed no Continue setup and stayed inactive.
  // rule-policy: technical course-go-live-report 2026-12-01 owner (COURSE-GO-LIVE-REPORT): setup done = course live; fixed, no configurable value.
  // BATCH-AT-FIRST-STUDENT (owner 2026-12-11): Finish makes no batches, so the setup is done once the course is live (its intake sides made);
  // the trainer and room are picked when the first student is assigned (no "Course trainer and room" step).
  const classesDone = !!detail?.course.isActive;
  // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): batch made with its first student, trainer and room picked then; no configurable value.
  // rule-policy: technical fee-before-setup 2026-12-12 owner (FEE-BEFORE-SETUP): no calendars before a tuition fee; no configurable value.
  const setupStep: "units" | "hours" | "fees" | "master" | "classes" | "done" | null = !detail || detail.course.id !== selectedId || masterSaved === null || hasFee === null ? null
  // rule-policy: technical electives-before-hours 2026-12-10 owner (ELECTIVES-BEFORE-HOURS): the Units step stays open until the packaging rules are met; no configurable value.
    // COURSE-SETUP-ORDER (owner 2026-12-18): units, hours, calendar, then the fee and payment plan, then publish.
    : !units.length || electivesShort[unitKey] ? "units" : slit.some(h => !h?.confirmed) ? "hours" : !masterSaved ? "master" : !hasFee && !detail.course.isActive ? "fees" : !classesDone ? "classes" : "done";
  // rule-policy: technical units-before-hours 2026-12-08 owner (UNITS-BEFORE-HOURS): the units table and hours stay hidden while the setup is on the units step; no configurable value.
  const UNITS_PENDING_NOTE = "Choose the units first in Course setup · Units. The units and their hours show here once they are added.";
  const unitsPending = setupStep === "units" || (wizard?.courseId === selectedId && wizard?.step === "units");
  // rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): the setup steps are numbered of 4 (course, units, hours, fees / trainers / locations); no configurable value.
  const SETUP_TEXT = { units: "Step 2 of 7 · Units", hours: "Step 3 of 7 · Hours", master: "Step 4 of 7 · Calendar", fees: "Step 5 of 7 · Course fees", classes: "Step 7 of 7 · Publish" } as const;
  // COURSE-SETUP-ORDER: the step bar at the top of each setup drawer; a step is opened only once the ones before it are finished.
  // COURSE-FEES-PAYMENTS-STEPS (owner 2026-12-22): 5 Course fees, 6 Payment plan, 7 Publish.
  // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
  const REACHED: Record<string, number> = { units: 2, hours: 3, master: 4, fees: 5, classes: 6, done: 6 };
  const WIZARD_AT: Record<string, number> = { units: 2, hours: 3, quick: 4, master: 4, voe: 4, extras: 5 };
  const wizardAt = (w: { step: string; part?: ExtrasPart }) => (w.step === "extras" && w.part === "payments" ? 6 : WIZARD_AT[w.step]);
  const stepBar = (courseId: string, current: number) => <CourseSetupSteps current={current} reached={Math.max(current, setupStep ? REACHED[setupStep] ?? current : current)}
    // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
    onGo={(n) => { if (n === 2) setTab("units"); setWizard({ courseId, step: n === 2 ? "units" : n === 3 ? "hours" : n === 4 ? "quick" : "extras", review: n === 4 && !!masterSaved, part: n === 6 ? "payments" : n === 5 ? "fees" : undefined }); setReloadKey(k => k + 1); }} />;
  const continueSetup = async () => {
    if (!selected || !setupStep || setupStep === "done") return;
    const courseId = selected.id;
    // TGA-FIRST (owner 2026-12-01: "it didn't ask for the CoE PreReq and VoE PreReq batch screens"): a course from the aXcelerate import has no
    // training.gov.au data, so its prerequisite units are not known (no PreReq steps) and it cannot be published (no AVETMISS level,
    // field of education, ANZSCO). Fetch it once before the setup continues.
    if (canEdit && detail?.course.id === courseId && !detail.course.tgaUrl) {
      setOpening("Fetching the course from training.gov.au (units, prerequisites, AVETMISS codes)…");
      try { await sync(); } finally { setOpening(""); }
    }
    // NO-SILENT-GO-LIVE (owner 2026-12-13: "making live and close wizard which is wrong"): continuing the setup never makes the course live
    // by itself; at the last step it reopens the Unit schedule and the course goes live only from its Finish.
    // rule-policy: technical no-silent-go-live 2026-12-13 owner (NO-SILENT-GO-LIVE): only Finish makes the course live; no configurable value.
    // NO-LOOP / NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): no intake is made here; the go-live check above says what is still missing.
    // WEEKLY-HOURS-ONLY: no weekly timetables; the unit schedule and Finish (class days and times are set on each batch).
    if (setupStep === "classes") { void openClasses(courseId, "coe", true); return; }
    void acquireLock(courseId).then(ok => {
      if (!ok) return;
      // QUICK-CALENDARS (owner, 2026-12-01): the master calendars start with the two-value screen (start date, cycles).
      setWizard({ courseId, step: setupStep === "master" ? "quick" : setupStep === "fees" ? "extras" : setupStep });
    }).catch(() => undefined);
  };
  useEffect(() => {
    if (!autoSetup || !setupStep || !selected) return;
    setAutoSetup(false);
    if (setupStep !== "done") { continueSetup(); return; }
    if (voeSaved === false) {
      const courseId = selected.id;
      void acquireLock(courseId).then(ok => { if (ok) { setTab("voe"); setWizard({ courseId, step: "voe" }); } }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the course and its setup step are known
  }, [autoSetup, setupStep, voeSaved, selected?.id]);
  // rule-policy: technical overview-until-hours 2026-12-08 owner (OVERVIEW-UNTIL-HOURS): until the units and hours are set, the course shows only its Overview; no configurable value.
  const setupBeforeHours = setupStep === "units" || setupStep === "hours" || (wizard?.courseId === selectedId && (wizard?.step === "units" || wizard?.step === "hours"));
  const facts: [string, string][] = selected ? [
    // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
    ["CRICOS duration", cricosWeeks === undefined ? "…" : cricosWeeks ? `${cricosWeeks} weeks` : "—"], ["Delivery", selected.mode || "—"],
    ["Units", detail ? String(units.length) : "…"],
  ] : [];
  /** The wizard is unfinished until both master calendars are saved and the weekly classes are booked. */
  const wizardUnfinished = !!(canEdit && selected && detail && masterSaved !== null && (masterSaved === false || voeSaved === false || !classesDone));
  // The course page shows the course and its units (owner, 2026-11-28: "no need to show weekly and daily in courses"). The weekly and
  // daily calendars are on each intake (Intakes › an intake › Weekly and daily calendars); here only while the setup wizard needs them.
  // Owner 2026-11-28: the course view shows the course and its units only (no intakes, master or weekly calendars: those are their own
  // LMS screens, Intakes, Master calendar and Weekly calendar).
  // COURSE-ROOMS-MANY (owner 2026-12-09): Trainers and Rooms tabs after Units.
  // OVERVIEW-UNTIL-HOURS (owner 2026-12-08): while the setup is on Units or Hours only the Overview tab is offered (no units table or hours behind the popup).
  // FEES-TAB (owner 2026-12-08: "make fees a separate tab on the course, don't mix with overview"): Fees and Payment options have their own tab.
  const allTabs = [{ id: "overview", label: "Overview" }, { id: "fees", label: "Fees" }, { id: "units", label: "Units" }, { id: "trainers", label: "Trainers" }, { id: "rooms", label: "Rooms" }] as const;
  // rule-policy: technical overview-until-hours 2026-12-08 owner (OVERVIEW-UNTIL-HOURS): only the Overview tab and no RTO hours until the units and hours are set; no configurable value.
  const tabs = setupBeforeHours ? allTabs.filter(t => t.id === "overview") : allTabs;
  const shownTab = tabs.some(t => t.id === tab) ? tab : "overview";
  const menuItem = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-background-100 disabled:opacity-50";

  const pane: Pane = tab === "prereq" ? { folded: !masterList, toggle: () => setMasterList(v => !v), grid: paneGrid(!masterList) } : savedPane;
  /** The three ways to add a course: the Add course menu and the empty page's cards. */
  // SYNC-ONLY (owner, 2026-12-08: "only let Sync from Training.gov.au; hide the other 3 options"): Add a course, Add from documents and
  // Import from aXcelerate are kept here but not offered.
  // rule-policy: technical sync-only-add-course 2026-12-08 owner (SYNC-ONLY): which ways to add a course are offered; no configurable value.
  const allAddWays = [
    { icon: "ri-search-line", label: "Add manually", hint: "Search Training.gov.au by code or name and add one qualification.", detail: "Search by code or name; the core units, packaging rules and nominal hours come with it.", run: () => setAddingCourse("tga") },
    { icon: "ri-refresh-line", label: "Sync from Training.gov.au", hint: brandText("Import one qualification from SLIT's scope of registration."), detail: brandText("Pick from the qualifications SLIT is registered to deliver."), run: () => setBulkSync(true) },
    // rule-policy: technical course-flyer 2026-12-22 owner (COURSE-FLYER): flyer wording on the add-a-course screen; no configurable value.
    { icon: "ri-file-list-3-line", label: "Add from course flyer", hint: "Upload the course flyer; the qualification and the units listed on it are read.", detail: "The units on the flyer are checked against Training.gov.au (core or elective) and added with their hours.", run: () => setFromFlyer(true) },
    { icon: "ri-file-upload-line", label: "Add from documents", hint: "Upload course documents; the qualification and units are found in them.", detail: "Drop in training and assessment documents; each file is filed under its unit.", run: () => setFromDocs(true) },
    ...(crmAllowed ? [{ icon: "ri-download-cloud-2-line", label: "Import from aXcelerate (CRM)", hint: "Bring in a course with its units, as the student import does.", detail: "Search aXcelerate by code or name; the course comes with its units, classes and trainers (a new course is a Draft).", run: () => setCrmImport(true) }] : []),
  ];
  // Offered (Add from documents and Import from aXcelerate stay hidden, SYNC-ONLY): Sync from Training.gov.au, and Add from course flyer
  // (COURSE-FLYER, owner 2026-12-22). FLYER-NOT-MANUAL (owner 2026-12-22: "Hide manual stuff if we need manual we will add with flyer"):
  // Add manually (ADD-MANUAL, 2026-12-18) is hidden again; a course that needs entering by hand is added from its flyer.
  // rule-policy: technical flyer-not-manual 2026-12-22 owner (FLYER-NOT-MANUAL): which ways to add a course are offered; no configurable value.
  const addWays = allAddWays.filter(w => w.label === "Sync from Training.gov.au" || w.label === "Add from course flyer");
  const noCourses = !loading && !error && courses.length === 0;
  // COURSE-DRAWERS (owner 2026-12-10: "convert all these popups to drawers for course"): every popup of the Courses page (the setup steps,
  // dialogs and the screens they open) slides in from the right (SidePopups).
  return <SidePopups><div className="mx-auto max-w-[1500px] space-y-5 pb-12">
    <header className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <h1 className="font-heading text-2xl font-bold text-foreground-950">Courses</h1>
        <p className="text-sm text-foreground-500">Qualifications, their CRICOS registration and units.</p>
      </div>
      {canEdit ? <div className="relative md:shrink-0">
        {/* One button, three ways to add a course (owner 2026-11-28: "the 3 buttons on the top right in one drop-down"). */}
        <button type="button" aria-haspopup="menu" aria-expanded={addMenu} onClick={() => setAddMenu(v => !v)}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-primary-700">
          <i className="ri-add-line" aria-hidden="true" />Add course<i className={"ri-arrow-down-s-line transition-transform " + (addMenu ? "rotate-180" : "")} aria-hidden="true" /></button>
        {addMenu ? <div className="fixed inset-0 z-10" aria-hidden="true" onClick={() => setAddMenu(false)} /> : null}
        {addMenu ? <div role="menu" className="absolute right-0 top-11 z-20 w-80 overflow-hidden rounded-xl border border-background-200 bg-background-50 py-1 shadow-lg">
          {addWays.map(({ icon: ic, label, hint, run }) => <button key={label} type="button" role="menuitem" onClick={() => { setAddMenu(false); run(); }}
            className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-background-100">
            <i className={ic + " mt-0.5 text-lg text-primary-600"} aria-hidden="true" />
            <span><span className="block text-sm font-semibold text-foreground-950">{label}</span><span className="block text-xs text-foreground-500">{hint}</span></span>
          </button>)}
        </div> : null}
      </div> : null}
    </header>

    {/* // rule-policy: technical live-on-website 2026-12-08 owner (LIVE-ON-WEBSITE): the go-live box shows the public course page, a link and Pause enrolments; no configurable value. */}
    {/* // rule-policy: technical course-room-trainer 2026-12-09 owner (DEFAULT-TRAINER-ROOM): the default trainer and room are asked before the go-live box; no configurable value. */}
    {defaultsFor ? <CourseDefaultStaffDialog courseId={defaultsFor} courseCode={courses.find(c => c.id === defaultsFor)?.code ?? ""}
      onClose={() => { const id = defaultsFor; setDefaultsFor(""); setReloadKey(k => k + 1); if (selected?.id === id) void load(id); }} /> : null}
    <Modal open={!!liveReport && !defaultsFor} title={liveReport?.active ? "Your course is live on the website" : "The course is not live yet"} width={liveReport?.active ? "max-w-2xl" : "max-w-lg"} onClose={() => setLiveReport(null)}
      footer={<div className="flex flex-wrap justify-end gap-2">
        {liveReport && !liveReport.active ? <Button variant="outline" onClick={() => { const r = liveReport; setLiveReport(null); setReloadKey(k => k + 1); if (r.failed.length) fixClashes(r.courseId, r.failed); else setAutoSetup(true); }}>Continue setup</Button> : null}
        {/* PAUSE-AFTER-WIZARD (owner 2026-12-09: "after wizard if I say don't make live still it's not pausing"): the button pauses new
            enrolments on both sides (course_enrolment_pause) instead of only pointing at the Enrolments switch. */}
        {liveReport?.active ? <Button variant="outline" icon="ri-pause-circle-line" disabled={pausing} onClick={() => {
          const r = liveReport;
          setPausing(true);
          // rule-policy: technical pause-after-wizard 2026-12-09 owner (PAUSE-AFTER-WIZARD): the go-live box pauses both sides through course_enrolment_pause; no configurable value.
          void pauseEnrolments(r.courseId, "both", "Not ready to take students yet (set at the end of the course setup).", "")
            // rule-policy: technical pause-after-wizard 2026-12-09 owner (PAUSE-AFTER-WIZARD): the result of course_enrolment_pause; no configurable value.
            .then(() => { setLiveReport(null); setReloadKey(k => k + 1); void load(r.courseId); },
              (e: unknown) => window.alert(e instanceof Error ? e.message : "Enrolments were not paused."))
            // rule-policy: technical pause-after-wizard 2026-12-09 owner (PAUSE-AFTER-WIZARD): the result of course_enrolment_pause; no configurable value.
            .finally(() => setPausing(false));
        }}>{pausing ? "Pausing…" : "Pause enrolments"}</Button> : null}
        <Button onClick={() => setLiveReport(null)}>{liveReport?.active ? "Keep it live" : "OK"}</Button>
      </div>}>
      {/* // rule-policy: technical course-go-live-report 2026-12-01 owner (COURSE-GO-LIVE-REPORT): go-live report wording; fixed, no configurable value. */}
      {liveReport?.active ? (() => {
        const c = courses.find(x => x.id === liveReport.courseId);
        const url = c?.slug ? `/courses/${encodeURIComponent(c.slug)}` : "/courses";
        return <div className="space-y-3" data-testid="course-live-box">
          <div className="flex items-start gap-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
            <i className="ri-checkbox-circle-fill text-2xl text-green-600" aria-hidden="true" />
            <div><p className="font-semibold">{c?.code ?? "The course"}{c?.name ? ` · ${c.name}` : ""} is now live on the main website.</p>
              {/* // rule-policy: technical live-on-website 2026-12-08 owner (LIVE-ON-WEBSITE): the go-live box wording and its Pause link; no configurable value. */}
              <p className="mt-0.5">Students can find it, apply and be enrolled from now on.</p></div>
          </div>
          <figure className="overflow-hidden rounded-lg border border-background-300 bg-white shadow-sm">
            <div className="flex items-center gap-1.5 border-b border-background-200 bg-background-100 px-2 py-1.5 text-[11px] text-foreground-500">
              <span className="h-2 w-2 rounded-full bg-red-400" /><span className="h-2 w-2 rounded-full bg-amber-400" /><span className="h-2 w-2 rounded-full bg-green-400" />
              <span className="ml-2 truncate">{window.location.host}{url}</span></div>
            <div className="relative h-64 overflow-hidden">
              <iframe title={`${c?.code ?? "Course"} on the website`} src={url} loading="lazy" tabIndex={-1} aria-hidden="true"
                className="pointer-events-none absolute left-0 top-0 origin-top-left border-0" style={{ width: "250%", height: "250%", transform: "scale(0.4)" }} />
            </div>
            <figcaption className="border-t border-background-200 px-3 py-2 text-xs text-foreground-600">What students see now. <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-primary-700 hover:underline">Open it on the website ↗</a></figcaption>
          </figure>
          {/* // rule-policy: technical live-on-website 2026-12-08 owner (LIVE-ON-WEBSITE): the go-live box wording and its Pause link; no configurable value. */}
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><b>Not ready to take students yet?</b> Press <b>Pause enrolments</b>: the course stays set up, but no new enrolments are taken (CoE and VoE) until you open them again under Enrolments.</p>
        </div>;
      })()
        : <>
          <p className="text-sm text-foreground-800">The setup is saved, but <b>{courses.find(c => c.id === liveReport?.courseId)?.code ?? "the course"}</b> stays inactive until this is done:</p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-sm text-foreground-800">
            {/* // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): the PreReq step opens its drawer; display only, no configurable value. */}
            {[...(liveReport?.failed ?? []).map(f => `Creating the intake failed: ${f}`), ...(liveReport?.missing ?? [])].map(m => <li key={m}>{m.startsWith("Choose the PreReq for VoE students") && liveReport
              ? <button type="button" className="font-semibold text-primary-700 underline" data-testid="go-live-prereq-source" onClick={() => { const r = liveReport; setPrereqSourceFor({ courseId: r.courseId, code: courses.find(c => c.id === r.courseId)?.code ?? "" }); setLiveReport(null); }}>{m}</button> : m}</li>)}
          </ul>
        </>}
    </Modal>
    {prereqSourceFor ? <PrereqSourceDrawer courseId={prereqSourceFor.courseId} courseCode={prereqSourceFor.code} onClose={() => setPrereqSourceFor(null)} onSaved={() => { const r = prereqSourceFor; setPrereqSourceFor(null); void finishGoLive(r.courseId); }} /> : null}
    {opening ? <div className="modal-backdrop-in fixed inset-0 z-[200] flex cursor-wait items-center justify-center bg-black/40 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-busy="true" aria-label={opening}
      onClickCapture={(e) => { e.stopPropagation(); e.preventDefault(); }} onKeyDownCapture={(e) => { e.stopPropagation(); e.preventDefault(); }}>
      <div className="modal-in w-[min(92vw,26rem)] rounded-2xl bg-white p-5 text-center shadow-2xl">
        <BrandLoader label={opening.replace(/…$/, "")} note="Please wait here; no need to click again." />
      </div>
    </div> : null}
    {crmImport && canEdit ? <AxcelerateRecordImport kind="courses" startOpen onClose={() => setCrmImport(false)} onDone={() => setReloadKey(k => k + 1)} /> : null}
    {flyerFor && selected?.id === flyerFor ? <CourseFlyerDrawer courseId={flyerFor} courseCode={selected.code} courseName={selected.name} onClose={() => setFlyerFor("")} /> : null}
    <CourseFromDocuments open={fromDocs && canEdit} courses={courses} onClose={() => setFromDocs(false)}
      // Units and hours settled by the documents: straight to the CoE master calendar; otherwise the step still to do.
      onCreated={(courseId, next, message) => {
        setFromDocs(false);
        if (next === "units") { reloadAfterAdd(courseId, "units"); setSyncNote([message]); return; }
        reloadAfterAdd(courseId, "none"); setSyncNote([message]);
        void acquireLock(courseId).then(ok => {
          if (!ok) return;
          if (next === "master") setTab("master");
          setWizard({ courseId, step: next });
        }).catch(() => undefined);
      }} />
    <CourseFromDocuments flyer open={fromFlyer && canEdit} courses={courses} onClose={() => setFromFlyer(false)}
      // Units and hours settled by the documents: straight to the CoE master calendar; otherwise the step still to do.
      onCreated={(courseId, next, message) => {
        setFromFlyer(false);
        if (next === "units") { reloadAfterAdd(courseId, "units"); setSyncNote([message]); return; }
        reloadAfterAdd(courseId, "none"); setSyncNote([message]);
        void acquireLock(courseId).then(ok => {
          if (!ok) return;
          if (next === "master") setTab("master");
          setWizard({ courseId, step: next });
        }).catch(() => undefined);
      }} />
    <WizardBarContext.Provider value={<CourseSetupSteps current={1} reached={1} />}>
    <TrainingGovBulkSync open={bulkSync && canEdit} courses={courses} onClose={() => setBulkSync(false)}
      onDone={() => { setReloadKey(k => k + 1); void load(selectedId || undefined); }}
      onAddUnits={courseId => { setBulkSync(false); reloadAfterAdd(courseId, "units"); }} />
    </WizardBarContext.Provider>
    <WizardBarContext.Provider value={wizard && wizardAt(wizard) ? stepBar(wizard.courseId, wizardAt(wizard)) : null}>
    {wizard?.step === "units" && !wizard.hidden && canEdit && detail?.course.id === wizard.courseId
      ? <AddUnitsFromTga course={detail.course} units={detail.units} stepLabel="Step 2 of 7 · Units" later={saveLater}
        // The course reloads when the popup closes: reloading earlier would close it before its result and next step show.
        // Closing keeps the wizard: the bar at the top of the page opens the step again.
        onClose={() => { setWizard(w => (w ? { ...w, hidden: true } : w)); setReloadKey(k => k + 1); }} onDone={() => undefined}
        // rule-policy: technical back-to-course 2026-12-10 owner (BACK-TO-COURSE): a way back to the course details; no configurable value.
        nextStep={{ label: "Next: unit hours", onClick: () => { setWizard({ courseId: wizard.courseId, step: "hours" }); setReloadKey(k => k + 1); } }}
        // BACK-TO-COURSE: step 1 is the course's details, edited on the course page; the bar at the top opens Units again.
        backStep={{ label: "Back: course details", onClick: () => { setWizard(w => (w ? { ...w, hidden: true } : w)); setTab("overview"); setEditing(true); setReloadKey(k => k + 1); } }} /> : null}
    {wizard?.step === "hours" && !wizard.hidden && canEdit && selected?.id === wizard.courseId
      // rule-policy: technical save-later 2026-12-02 owner (SAVE-LATER): each setup screen can be saved and finished later; fixed, no configurable value.
      ? <UnitHoursEditor course={selected} stepLabel="Step 3 of 7 · Hours" later={saveLater} onClose={() => { setWizard(w => (w ? { ...w, hidden: true } : w)); setReloadKey(k => k + 1); }} onSaved={() => undefined}
        // The wizard ends here (owner, 2026-11-21: "the course is finished after step 3"). The CoE and VoE master calendars and
        // the weekly classes follow from the course page (Continue setup and the calendar tabs).
        // FINISH-ASK (owner, 2026-12-01): finishing asks whether to go on to the calendars and batches now or later.
        // COURSE-WIZARD-EXTRAS (owner 2026-12-08): fees and payments come after the hours, then Finish (RESOURCES-FOLLOW-STUDENTS: no trainers or rooms).
        // COURSE-SETUP-ORDER (owner 2026-12-18): the calendar comes next, then the payment plan.
        nextStep={{ label: "Next: calendar", onClick: () => { setWizard({ courseId: wizard.courseId, step: "quick", review: !!masterSaved }); setReloadKey(k => k + 1); } }}
        backStep={{ label: "Back: units", onClick: () => { setWizard({ courseId: wizard.courseId, step: "units" }); setTab("units"); setReloadKey(k => k + 1); } }} /> : null}
    {wizard?.step === "extras" && !wizard.hidden && canEdit && selected?.id === wizard.courseId
      // rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): step 4 of 4 shows fees and payments; no configurable value.
      ? <CourseExtrasStep courseId={wizard.courseId} courseCode={selected.code} stepLabel={wizard.part === "payments" ? "Step 6 of 7 · Payment plan" : "Step 5 of 7 · Course fees"} later={saveLater}
        part={wizard.part ?? "fees"} onPart={(part) => setWizard(w => (w ? { ...w, part } : w))}
        onClose={() => { setWizard(w => (w ? { ...w, hidden: true } : w)); setReloadKey(k => k + 1); }}
        // rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): Back from step 4 returns to the hours step; no configurable value.
        // COURSE-SETUP-ORDER: Back returns to the calendar (its unit schedule); Publish makes the course live (step 6).
        onBack={() => { setWizard({ courseId: wizard.courseId, step: "quick", review: true }); setReloadKey(k => k + 1); }}
        onFinish={() => { setReloadKey(k => k + 1); void finishFromWeekly(wizard.courseId); }} /> : null}
    {wizard?.step === "quick" && canEdit && selected?.id === wizard.courseId
      ? <QuickCalendarsSetup course={selected} stepLabel="Step 4 of 7 · Calendar" clashes={clashNote?.courseId === wizard.courseId ? clashNote.lines : []} later={saveLater} picked={quickPick[wizard.courseId]} onPick={(s, c) => rememberPick(wizard.courseId, s, c)}
        onClose={() => { setWizard(null); setReloadKey(k => k + 1); }}
        // rule-policy: technical wizard-steps Back from the master calendars screen returns to the unit hours step of the course setup wizard.
        backStep={{ label: "Back: hours", onClick: () => { setWizard({ courseId: wizard.courseId, step: "hours" }); setReloadKey(k => k + 1); } }}
        // BATCHES-AFTER-CALENDARS (owner, 2026-12-01: "once the calendars are created we must select the batches; no need to create the calendars again").
        // UNIT-SCHEDULE (owner 2026-12-08): Change on the unit schedule opens that calendar's editor; its Next comes back here.
        onOpenCalendar={(cal) => { if (cal === "voe") { setWizard({ courseId: wizard.courseId, step: "voe" }); setTab("voe"); } else { setTab("master"); setWizard({ courseId: wizard.courseId, step: "master" }); } }}
        // REVIEW-AFTER-HOLIDAYS (owner 2026-12-09: "only allow check or change Master Calendar once they are finished, then show finish on the last page").
        startOnSchedule={!!wizard.review}
        onChangeCalendar={(cal) => { if (cal === "voe") { setTab("voe"); setWizard({ courseId: wizard.courseId, step: "voe", review: true }); }
          else { setTab("master"); setWizard({ courseId: wizard.courseId, step: "master", review: true }); } }}
        // COURSE-SETUP-ORDER: the calendar's Next goes on to the payment plan (step 5); Publish is there.
        onDone={() => { setReloadKey(k => k + 1); setWizard({ courseId: wizard.courseId, step: "extras" }); }} /> : null}
    {wizard?.step === "master" && !wizard.hidden && canEdit && selected?.id === wizard.courseId
      ? <StartDateBreaksEditor course={selected} stepLabel="Course setup" later={saveLater} review={!!wizard.review} initialStart={wizard.startDate ?? (quickPick[wizard.courseId]?.start || undefined)} initialCycles={wizard.cycles ?? quickPick[wizard.courseId]?.cycles}
        onStudyLoad={load => setWizardLoad({ courseId: selected.id, load })} registeredWeeks={registeredWeeks(selected.duration)}
        // With an intake already on the course this is the last step: closing ends the wizard.
        onClose={() => { setWizard(w => (w && !detail?.intakes.length ? { ...w, hidden: true } : null)); setReloadKey(k => k + 1); }}
        // VoE master calendar next (owner, 2026-11-20), then rooms.
        // WIZARD-ORDER-2 (owner 2026-12-02): start date and cycles, CoE master, VoE master, CoE PreReq master, VoE PreReq master, then the batches;
        // every screen has Back and Next.
        // rule-policy: technical wizard-order 2026-12-02 owner (WIZARD-ORDER-2): the order of the course setup screens; fixed, no configurable value.
        nextStep={wizard.review ? { label: "Next: unit schedule", onClick: () => { setReloadKey(k => k + 1); setWizard({ courseId: wizard.courseId, step: "quick", review: true }); } }
          : { label: "Next: VoE master calendar", onClick: () => { setWizard({ courseId: wizard.courseId, step: "voe" }); setTab("voe"); } }}
        // QUICK-TO-DETAILED (owner, 2026-12-01: "clicking hours takes me back to the wrong screen"): the step before is the start date and cycles screen.
        backStep={wizard.review ? { label: "Back: unit schedule", onClick: () => { setReloadKey(k => k + 1); setWizard({ courseId: wizard.courseId, step: "quick", review: true }); } }
          : { label: "Back: start date and cycles", onClick: () => { setWizard({ courseId: wizard.courseId, step: "quick" }); setReloadKey(k => k + 1); } }} /> : null}
    {wizard?.step === "voe" && !wizard.hidden && canEdit && selected?.id === wizard.courseId
      ? <VoeCalendarEditor course={selected} stepLabel="Course setup" later={saveLater}
        onClose={() => { setWizard(w => (w && !detail?.intakes.length ? { ...w, hidden: true } : null)); setReloadKey(k => k + 1); }}
        backStep={wizard.review ? { label: "Back: unit schedule", onClick: () => { setReloadKey(k => k + 1); setWizard({ courseId: wizard.courseId, step: "quick", review: true }); } }
          : { label: "Back: CoE master calendar", onClick: () => { setWizard({ courseId: wizard.courseId, step: "master" }); setTab("master"); setReloadKey(k => k + 1); } }}
        // The last step: the wizard ends; rooms, trainers and class times are set later from the course ("Continue setup").
        // Next: the daily timetables, the CoE intake's weekly classes then the VoE intake's (owner, 2026-11-21); or finish here.
        nextStep={wizard.review ? { label: "Save and next: unit schedule", onClick: () => { setReloadKey(k => k + 1); setWizard({ courseId: wizard.courseId, step: "quick", review: true }); } }
          // WEEKLY-HOURS-ONLY (owner 2026-12-12): no PreReq master calendars and no weekly timetables; next is the unit schedule and Finish.
          : { label: "Save and next: unit schedule", onClick: () => { setReloadKey(k => k + 1); setWizard({ courseId: wizard.courseId, step: "quick" }); } }} /> : null}
    </WizardBarContext.Provider>
    {selected ? <DangerDialog open={deleteOpen} title={`Delete ${selected.code} and everything in it?`} intro={`${selected.name}. Students and applications stay; they lose this course.`} busy={saving || deletePreview === null} error={deleteError}
      items={deletePreview === null ? ["Checking what is in this course…"] : [
        ...(deleteGuard?.needsCode ? [`This course has ${[[deleteGuard.feeLines, "fee line"], [deleteGuard.intakes, "intake"], [deleteGuard.applications, "application"]]
          .filter(([n]) => Number(n) > 0).map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(", ")}. Making it inactive keeps all of it.`] : []),
        ...(deletePreview.length ? deletePreview : ["Only the course itself"])]}
      confirmLabel={deletePreview === null ? "Checking…" : "Yes, delete everything"}
      confirmWord={deleteGuard?.needsCode ? deleteGuard.code : undefined}
      reasonLabel={deleteGuard?.needsCode ? "Reason for deleting (kept in the audit log)" : undefined}
      alternative={deleteGuard?.needsCode && selected.isActive ? { label: "Make inactive instead", icon: "ri-pause-circle-line",
        onClick: () => { setDeleteOpen(false); void save("course_save", { isActive: false }); } } : undefined}
      onCancel={() => setDeleteOpen(false)} onConfirm={(reason) => void confirmRemove(reason)} /> : null}
    {addingCourse === "tga" && canEdit && <TrainingGovCourseImport onClose={() => setAddingCourse(null)} onSaved={reloadAfterAdd} />}
    {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error} <button className="ml-3 underline" onClick={() => void load()}>Retry</button></div> : null}

    {noCourses && addingCourse !== "tga" ? <section className="relative overflow-hidden rounded-2xl border border-background-200 bg-background-50 shadow-sm">
      <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-primary-100/70 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-28 -left-20 h-72 w-72 rounded-full bg-primary-50 blur-3xl" aria-hidden="true" />
      <div className="relative px-6 py-10 sm:px-10 sm:py-12">
        <div className="mx-auto max-w-2xl text-center">
          <div className="relative mx-auto mb-6 h-20 w-28" aria-hidden="true">
            <span className="absolute left-0 top-4 flex h-14 w-14 -rotate-12 items-center justify-center rounded-2xl border border-background-200 bg-background-50 text-2xl text-foreground-400 shadow-sm"><i className="ri-government-line" /></span>
            <span className="absolute right-0 top-4 flex h-14 w-14 rotate-12 items-center justify-center rounded-2xl border border-background-200 bg-background-50 text-2xl text-foreground-400 shadow-sm"><i className="ri-earth-line" /></span>
            <span className="absolute left-1/2 top-0 flex h-16 w-16 -translate-x-1/2 items-center justify-center rounded-2xl bg-primary-600 text-3xl text-white shadow-lg ring-4 ring-background-50"><i className="ri-graduation-cap-line" /></span>
          </div>
          <h2 className="font-heading text-2xl font-bold text-foreground-950 sm:text-3xl">Build your course catalogue</h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground-600 sm:text-base">{canEdit
            ? brandText("No courses yet. Add your first qualification and Skyline fills in its Training.gov.au and CRICOS details for you.")
            : "No courses yet. An RTO Manager adds them; they will appear here as soon as they do."}</p>
        </div>
        {canEdit ? <div className={"mx-auto mt-8 grid gap-4 " + (addWays.length > 2 ? "max-w-5xl md:grid-cols-3" : addWays.length === 2 ? "max-w-3xl md:grid-cols-2" : "max-w-md")}>
          {addWays.map((way) => <button key={way.label} type="button" onClick={way.run}
            className={"group flex flex-col rounded-xl border p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 "
              + (way.label === "Sync from Training.gov.au" ? "border-primary-300 bg-primary-50/60 hover:border-primary-400" : "border-background-200 bg-background-50 hover:border-primary-300")}>
            <span className={"flex h-11 w-11 items-center justify-center rounded-xl text-xl " + (way.label === "Sync from Training.gov.au" ? "bg-primary-600 text-white" : "bg-primary-100 text-primary-700")}><i className={way.icon} aria-hidden="true" /></span>
            <span className="mt-4 flex flex-wrap items-center gap-2 font-heading text-base font-semibold text-foreground-950">{way.label}{way.label === "Sync from Training.gov.au" ? <span className="rounded-full bg-primary-600 px-2 py-0.5 text-2xs font-semibold text-white">Recommended</span> : null}</span>
            <span className="mt-1 text-sm text-foreground-600">{way.detail}</span>
            <span className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-semibold text-primary-700">Start<i className="ri-arrow-right-line transition-transform group-hover:translate-x-1" aria-hidden="true" /></span>
          </button>)}
        </div> : null}
        <div className="mx-auto mt-10 max-w-5xl border-t border-background-200 pt-8">
          <p className="text-center text-xs font-semibold uppercase tracking-wider text-foreground-500">How a course is set up</p>
          <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {([["ri-book-open-line", "Qualification", "Code, name and details read from Training.gov.au and CRICOS."],
              ["ri-stack-line", "Units and hours", "Core units added; choose electives under the packaging rules."],
              ["ri-calendar-2-line", "Master calendars", "CoE and VoE calendars give every unit its dates."],
              ["ri-team-line", "Intakes, batches and classes", "Open batches, set weekly class times, then make it active."]] as const).map(([icon, title, text], index) =>
              <li key={title} className="flex gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-background-300 bg-background-50 text-sm font-bold text-foreground-700">{index + 1}</span>
                <span className="min-w-0"><span className="flex items-center gap-1.5 text-sm font-semibold text-foreground-900"><i className={icon + " text-primary-600"} aria-hidden="true" />{title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-foreground-500">{text}</span></span>
              </li>)}
          </ol>
        </div>
      </div>
    </section> : null}

    {/* A narrow course list (codes and names) leaves the room to the course itself. */}
    <div className={(noCourses ? "hidden " : "") + "grid items-start gap-5 " + (pane.folded ? pane.grid : "lg:grid-cols-[250px_minmax(0,1fr)]")}>
      <ListPane pane={pane} label="Courses" current={selected?.code}>
      <section className={card + " p-3"}>
        <label className="relative block"><span className="sr-only">Search courses</span>
          <i className="ri-search-line absolute left-3 top-2.5 text-foreground-400" aria-hidden="true" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search code or name" className="w-full rounded-lg border border-background-300 bg-background-50 py-2 pl-9 pr-2 text-sm" />
        </label>
        <div className="mt-2 flex items-center gap-2 text-xs">
          <button type="button" aria-pressed={activeOnly} onClick={() => setActiveOnly(v => !v)}
            className={"rounded-full border px-2.5 py-1 font-semibold " + (activeOnly ? "border-primary-500 bg-primary-50 text-primary-700" : "border-background-300 text-foreground-600")}>Active only</button>
          {/* // rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): filter by the Enrolments switch; no configurable value. */}
          <SearchableSelect aria-label="Enrolments" value={enrolFilter} onChange={e => setEnrolFilter(e.target.value)} data-testid="courses-enrolment-filter"
            className="rounded-full border border-background-300 bg-transparent px-2 py-1 font-semibold text-foreground-600">
            {/* // rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): paused course sides shown / refused with an Admin override; no configurable value. */}
            <option value="">All enrolments</option><option value="Open">Open</option><option value="paused">Any paused</option>
            <option value="CoE paused">CoE paused</option><option value="VoE paused">VoE paused</option><option value="Paused">Paused</option>
          </SearchableSelect>
          {campuses.length ? <SearchableSelect aria-label="Campus" className="rounded-full border border-background-300 bg-transparent px-2 py-1 text-foreground-600" value={campus} onChange={e => setCampus(e.target.value)}>
            <option value="">All campuses</option>{campuses.map(x => <option key={x} value={x}>{x}</option>)}
          </SearchableSelect> : null}
          <span className="ml-auto text-foreground-500">{visible.length} course{visible.length === 1 ? "" : "s"}</span>
        </div>
        <div className="mt-3 max-h-[70vh] space-y-1 overflow-auto">
          {loading ? <LoadingState variant="list" rows={7} label="Loading courses" /> : visible.length === 0 ? <div className="px-3 py-8 text-center"><i className="ri-search-eye-line text-3xl text-foreground-300" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-foreground-700">No matching courses</p>
            {query || activeOnly || campus ? <button type="button" onClick={() => { setQuery(""); setActiveOnly(false); setCampus(""); }} className="mt-2 text-xs font-semibold text-primary-700 underline">Clear search and filters</button> : null}</div> : visible.map(c =>
            <button key={c.id} type="button" aria-pressed={selectedId === c.id} onClick={() => { pick(c.id); }}
              className={"flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left transition-colors " + (selectedId === c.id ? "bg-primary-50 ring-1 ring-primary-300" : "hover:bg-background-100")}>
              <span className={"mt-1.5 h-2 w-2 shrink-0 rounded-full " + (c.isActive ? "bg-green-500" : "bg-background-300")} title={c.isActive ? "Active" : "Inactive"} />
              <span className="min-w-0"><span className="block text-sm font-semibold text-foreground-950">{c.code}</span>
                <span className="line-clamp-2 block text-xs text-foreground-600">{c.name}</span>
                {/* // rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): the Enrolments value per course; no configurable value. */}
                {enrolmentTag(c.enrolment) !== "Open" ? <span className="mt-0.5 inline-block rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900" data-testid="course-enrolment-tag">Enrolments: {enrolmentTag(c.enrolment)}</span> : null}
              </span>
            </button>)}
        </div>
      </section>
      </ListPane>

      <section className={card + " min-w-0 p-5"}>
        {!selected && loading ? <LoadingState variant="panel" rows={5} label="Loading the course" /> : !selected ? <div className="flex flex-col items-center py-20 text-center">{<>
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-50 text-2xl text-primary-600"><i className="ri-cursor-line" aria-hidden="true" /></span>
          <p className="mt-3 font-heading text-base font-semibold text-foreground-900">Select a course</p>
          <p className="mt-1 max-w-sm text-sm text-foreground-500">Pick a course on the left to see its Training.gov.au and CRICOS details and its units.</p></>}</div> : <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">{selected.code}</p>
              <h2 className="line-clamp-2 font-heading text-lg font-bold leading-snug text-foreground-950" title={selected.name}>{selected.name}</h2>
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold">
                <span className={"rounded-full px-2 py-0.5 " + (selected.isActive ? "bg-green-100 text-green-800" : "bg-background-200 text-foreground-600")}>{selected.isActive ? "Active" : "Inactive"}</span>
                <span className="rounded-full bg-background-200 px-2 py-0.5 text-foreground-600">{selected.cricos ? "CRICOS Code " + selected.cricos : "No CRICOS Code"}</span>
                {!selected.isActive && setupStep && setupStep !== "done" ? <button type="button" onClick={() => continueSetup()} disabled={!canEdit || !detail}
                  title={canEdit ? `Next: ${SETUP_TEXT[setupStep]}. Click to continue the setup.` : `Next: ${SETUP_TEXT[setupStep]}.`}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 hover:bg-amber-200 disabled:cursor-default disabled:hover:bg-amber-100">Setup not finished{canEdit ? <i className="ri-arrow-right-line" aria-hidden="true" /> : null}</button> : null}
              </div>
              {/* // rule-policy: technical enrolment-needs-setup 2026-12-08 owner (ENROLMENT-NEEDS-SETUP): the switch is told whether the setup is finished; no configurable value. */}
              <CourseEnrolmentControl courseId={selected.id} status={selected.status} state={selected.enrolment} isAdmin={isAdmin} setupDone={setupStep === null ? null : setupStep === "done"}
                onChanged={enrolment => setCourses(list => list.map(c => c.id === selected.id ? { ...c, enrolment } : c))}
                // rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-STAFF-LINK): the link opens the setup on its last screen (trainer and room); no configurable value.
                onOpenSetup={canEdit ? () => { const id = selected.id; void acquireLock(id).then(ok => { if (ok) { setTab("overview"); setWizard({ courseId: id, step: "quick", review: true }); } }).catch(() => undefined); } : undefined}
                onPickStaff={canEdit ? () => setDefaultsFor(selected.id) : undefined} />
              {/* SCOPE-END (owner 2026-12-18): on scope until …, amber within 6 months, red once ended */}
              <CourseScopeStatus courseId={selected.id} className="mt-2" />
            </div>
            {/* COURSE-FLYER-MAKE (owner 2026-12-22): a new branded flyer from the course's own data, previewed in a drawer and downloaded. */}
            <button type="button" onClick={() => setFlyerFor(selected.id)} disabled={!detail} title="Make a branded flyer from this course's details"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-background-300 px-3 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50">
              <i className="ri-file-paper-2-line" aria-hidden="true" />Flyer</button>
            {canEdit ? <div className="relative flex shrink-0 items-center gap-2">
              {editing ? <span className="text-xs text-foreground-500" role="status">{saving ? "Saving…" : savedAt ? "Saved " + savedAt : "Changes save automatically"}</span> : null}
              <button type="button" onClick={() => { setEditing(v => !v); setMenuOpen(false); }} disabled={!detail}
                className={"rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50 " + (editing ? "bg-primary-600 text-white hover:bg-primary-700" : "border border-background-300 text-foreground-800 hover:bg-background-100")}>
                {editing ? "Done" : "Edit"}</button>
              <button type="button" aria-label="More actions" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}
                className="rounded-lg border border-background-300 px-2.5 py-2 text-foreground-700 hover:bg-background-100"><i className="ri-more-2-fill" aria-hidden="true" /></button>
              {menuOpen ? <div className="fixed inset-0 z-10" aria-hidden="true" onClick={() => setMenuOpen(false)} /> : null}
              {menuOpen ? <div className="absolute right-0 top-11 z-20 w-64 overflow-hidden rounded-lg border border-background-200 bg-background-50 py-1 shadow-lg">
                <button type="button" className={menuItem} disabled={syncing || saving} onClick={() => { setMenuOpen(false); void sync(); }}>
                  <i className="ri-refresh-line" aria-hidden="true" />Sync with Training.gov.au and CRICOS</button>
                {wizardUnfinished ? <button type="button" className={menuItem} disabled={!detail} title="Resume the course setup at its next unfinished step" onClick={() => { setMenuOpen(false); continueSetup(); }}>
                  <i className="ri-magic-line" aria-hidden="true" />Continue setup</button> : null}
                <button type="button" className={menuItem} disabled={saving || !detail}
                  title={!selected.isActive && setupStep !== "done" ? "Setup is not finished yet: the course can still be made active." : undefined}
                  onClick={() => { setMenuOpen(false); void save("course_save", { isActive: !selected.isActive }); }}>
                  <i className={selected.isActive ? "ri-pause-circle-line" : "ri-play-circle-line"} aria-hidden="true" />Mark as {selected.isActive ? "inactive" : "active"}</button>
                <button type="button" className={menuItem + " text-red-700"} disabled={saving} onClick={() => { setMenuOpen(false); void remove(); }}>
                  <i className="ri-delete-bin-line" aria-hidden="true" />Delete course</button>
              </div> : null}
            </div> : null}
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            {facts.map(([label, value]) => <div key={label} className="rounded-lg bg-background-100 px-3 py-2">
              <dt className="text-[11px] font-medium uppercase tracking-wide text-foreground-500">{label}</dt>
              {/* // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value. */}
              {label === "CRICOS duration" && editing && canEdit && selected && cricosWeeks !== undefined
                ? <dd className="flex items-center gap-1.5 text-sm font-semibold text-foreground-950">
                    {/* // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value. */}
                    <input type="number" min={1} max={520} step={1} inputMode="numeric" aria-label="CRICOS duration in weeks" value={weeksDraft}
                      onChange={(e) => setWeeksDraft(e.target.value)} onBlur={() => void saveWeeks(selected.id, weeksDraft)}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                      // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
                      className="w-20 rounded-md border border-background-300 bg-white px-2 py-0.5 text-sm" data-testid="course-cricos-weeks" /> weeks
                    {/* // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value. */}
                    {weeksError ? <span role="alert" className="text-xs font-medium text-red-700">{weeksError}</span> : null}</dd>
                : <dd className="text-sm font-semibold text-foreground-950">{value}</dd>}
            </div>)}
          </dl>

          {syncing ? <p role="status" className="mt-3 text-sm text-foreground-600">Syncing with Training.gov.au and CRICOS…</p> : null}
          {syncNote.length ? <div role="status" className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
            <ul className="space-y-0.5">{syncNote.map(line => <li key={line}>{line}</li>)}</ul>
            <button type="button" aria-label="Dismiss" onClick={() => setSyncNote([])}><i className="ri-close-line" aria-hidden="true" /></button></div> : null}
          {detailError ? <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{detailError}</div> : null}
          {lockHeld ? <div role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            The course wizard is open by <b>{lockHeld.by}</b>{lockHeld.since ? ` since ${new Date(lockHeld.since).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: rtoZone() })}` : ""}.
            You can view the course but not run its wizard until it is finished or the lock expires (Business Rules › lms.wizard_lock_minutes).</div> : null}

          {editing && canEdit && detail ? <div className="mt-5 space-y-5">
            <CourseFacts key={selectedId + ":" + reloadKey} course={detail.course} readOnly={false} busy={saving} autosave onSave={data => void save("course_save", data)} />
            <CricosCourseSection key={selectedId + ":edit"} courseId={selectedId} onSaved={() => { setReloadKey(k => k + 1); void load(selectedId); }} />
          </div> : <>
            <div role="tablist" aria-label="Course sections" className="mt-5 flex gap-5 overflow-x-auto border-b border-background-200">
              {tabs.map(t => <button key={t.id} role="tab" aria-selected={shownTab === t.id} type="button" onClick={() => setTab(t.id)}
                className={"-mb-px shrink-0 whitespace-nowrap border-b-2 px-1 py-2 text-sm font-semibold " + (shownTab === t.id ? "border-primary-600 text-primary-700" : "border-transparent text-foreground-500 hover:text-foreground-800")}>{t.label}</button>)}
            </div>
            <div role="tabpanel" className="pt-4">
              {/* FEES-TAB: the course's fees and payment options on their own tab (no longer in the Overview). */}
              {shownTab === "fees" && detail && selected ? <section className="mb-4"><h3 className="mb-2 flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900"><i className="ri-money-dollar-circle-line text-primary-600" aria-hidden="true" />Fees</h3>
                <CourseFeesPage key={selectedId + ":fees:" + reloadKey} courseId={selectedId} /></section> : null}
              {/* // rule-policy: technical course-payment-options 2026-12-08 owner (COURSE-PAYMENT-OPTIONS): the course's payment options sit right after its fees; no configurable value. */}
              {shownTab === "fees" && detail && selected ? <section className="mb-4"><h3 className="mb-2 flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900"><i className="ri-bank-card-line text-primary-600" aria-hidden="true" />Payment options</h3>
                <CourseInstalments key={selectedId + ":pay:" + reloadKey} fixedCourseId={selectedId} /></section> : null}
              {shownTab === "overview" && detail && selected ? <TrainingGovOverview key={selectedId + ":" + reloadKey} courseId={selectedId} courseCode={selected.code} units={detail.units} /> : null}
              {shownTab === "overview" && detail && selected ? <div className="mt-4"><CricosOverview key={selectedId + ":cricos:" + reloadKey} courseId={selectedId} cricosCode={selected.cricos ?? ""} /></div> : null}
              {/* UNITS-BEFORE-HOURS (owner 2026-12-08), see unitsPending above. */}
              {shownTab === "units" && selectedId && unitsPending ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="units-pending">
                {UNITS_PENDING_NOTE}</p> : null}
              {shownTab === "units" && selectedId && !unitsPending ? <LmsUnitsPage key={selectedId + ":" + reloadKey} embeddedCourseId={selectedId} /> : null}
              {shownTab === "trainers" && selectedId ? <CourseTrainersTab key={selectedId + ":tr:" + reloadKey} courseId={selectedId} canEdit={canEdit} /> : null}
              {shownTab === "rooms" && selectedId ? <CourseRoomsTab key={selectedId + ":rm:" + reloadKey} courseId={selectedId} canEdit={canEdit} /> : null}
            </div>
          </>}
        </>}
      </section>
    </div>
  </div></SidePopups>;
}
