import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { WIZARD_PRIMARY_CLASS, WizardBackButton, WizardNotice } from "@/components/shared/wizard/WizardShell";
import { Badge, Card, StatusBadge } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { useAdminData } from "@/pages/admin/lib/storeContext";
import { Drawer, ErrorNote, FeesEditor, ReadOnlyNote } from "@/pages/admin/components/rto/shared";
import { supabase } from "@/pages/admin/lib/supabase";
import { CourseFacts, UnitsTab, WebsiteTab } from "@/pages/admin/components/rto/CourseSteps";
import IntakesStep from "@/pages/admin/components/rto/IntakesStep";
import CricosCourseSection from "@/pages/admin/components/rto/CricosCourseSection";
import CourseAssessmentsStep from "@/pages/admin/components/rto/CourseAssessmentsStep";
import { depositLimitCents, money, rto, shortDate, stepPath, todayIso, type CourseDetail, type CourseStep, type FeeItem, type RtoCourse } from "@/pages/admin/lib/rto";

const STEPS: { id: CourseStep; short: string; title: string; icon: string; hint: string }[] = [
  { id: "details", short: "Details", title: "Course details", icon: "ri-information-line", hint: "Name, codes, category, duration and campus." },
  { id: "timetable", short: "Units & Timetable", title: "Units & master timetable", icon: "ri-list-check-2", hint: "The units in delivery order with their weeks and hours. Every intake is generated from this." },
  { id: "fees", short: "Fees", title: "Fees", icon: "ri-money-dollar-circle-line", hint: "The fee lines as the offer letter prints them. Every intake uses these unless its fees are changed for that intake." },
  { id: "intakes", short: "Intakes", title: "Intakes", icon: "ri-calendar-event-line", hint: "Each intake is one run of the course with its own dates. Open one for its timeline, class setup and students." },
  { id: "assessments", short: "Assessments", title: "Assessments per unit", icon: "ri-edit-box-line", hint: "The form-built assessments mapped to each unit of competency; versions are published, then assigned to intakes." },
  { id: "website", short: "Website", title: "Website", icon: "ri-global-line", hint: "Marketing settings and the publish checklist; facts come from the steps before." },
];

/** What a step still needs (empty: done). Short notes, shown on the step pill and above the step. */
function attention(d: CourseDetail): Record<CourseStep, string[]> {
  const c = d.course, today = todayIso();
  const active = d.units.filter((u) => u.isActive);
  const noHours = active.filter((u) => u.nominalHours === null).length;
  const deposit = d.fees.filter((f) => f.type === "initial_deposit").reduce((s, f) => s + f.amountCents, 0);
  return {
    details: [!c.name.trim() && "Add a name", !c.code.trim() && "Add the course code", !c.category && "Choose a category"].filter(Boolean) as string[],
    timetable: [active.length === 0 && "Add the units", active.some((u) => !(u.defaultWeeks >= 0.5)) && "Units missing weeks", noHours > 0 && `${noHours} unit${noHours === 1 ? " has" : "s have"} no hours`].filter(Boolean) as string[],
    fees: [!d.fees.some((f) => f.type === "tuition") && "No tuition fee", deposit > depositLimitCents() && `Deposit ${money(deposit)} is above ${money(depositLimitCents())}`].filter(Boolean) as string[],
    intakes: [!d.intakes.some((i) => i.status === "open" && i.startDate >= today) && "No open intake"].filter(Boolean) as string[],
    assessments: [],
    website: [c.status !== "Published" && "Unpublished"].filter(Boolean) as string[],
  };
}

/** Courses › a course: one guided flow (Details → Units & Timetable → Fees → Intakes → Website), autosaved, one address per step. */
export default function CourseWizardPage() {
  const { id = "", step = "details" } = useParams();
  const navigate = useNavigate();
  const { push } = useToast();
  const { reload } = useAdminData();
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [role, setRole] = useState({ rtoManager: false, admin: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, me] = await Promise.all([rto<CourseDetail>("course_get", { courseId: id }), rto<{ rtoManager: boolean; admin: boolean }>("me")]);
      setDetail(d); setRole(me); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "The course did not load."); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  /** Saves quietly (autosave): the result replaces the course; a failure is shown. */
  const save = useCallback(async (action: string, data: Record<string, unknown>) => {
    setBusy(true);
    try {
      const out = await rto<CourseDetail | RtoCourse>(action, { courseId: id, ...data });
      if ("course" in out) setDetail(out); else setDetail((d) => (d ? { ...d, course: out } : d));
      setSavedAt(new Date().toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }));
      reload(); // the website editor's copy of the course stays in step
    } catch (e) { push(e instanceof Error ? e.message : "Not saved.", "error"); }
    finally { setBusy(false); }
  }, [id, push, reload]);

  const websiteOnly = !role.rtoManager && !role.admin;
  const steps = websiteOnly ? STEPS.filter((s) => s.id === "website") : STEPS;
  const index = steps.findIndex((s) => s.id === step);
  const notes = useMemo(() => (detail ? attention(detail) : null), [detail]);

  if (error) return <Card className="p-8"><ErrorNote text={error} /><div className="mt-4"><Link to="/admin/course-fees" className="text-sm text-primary-600">Back to Courses</Link></div></Card>;
  if (!detail || !notes) return <p className="py-10 text-center text-foreground-500">Loading course…</p>;
  if (index < 0) return <Navigate to={stepPath(id, steps[0].id)} replace />;
  const current = steps[index];
  const c = detail.course;
  const canEdit = role.rtoManager;
  const go = (to: number) => { if (to >= 0 && to < steps.length) navigate(stepPath(id, steps[to].id)); };

  return (
    <div className="w-full min-w-0">
      <div className="mb-5 rounded-xl border border-background-200 bg-background-50">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <Link to="/admin/course-fees" className="inline-flex items-center gap-1 text-sm font-medium text-foreground-500 hover:text-primary-600"><i className="ri-arrow-left-line" aria-hidden="true" /> All courses</Link>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-xl font-bold text-foreground-950">{c.label}</h1>
              <StatusBadge status={c.status} />
              {!c.isActive ? <Badge>Inactive</Badge> : null}
            </div>
            <p className="mt-1 text-xs text-foreground-500">{[c.cricos && `CRICOS ${c.cricos}`, c.duration, `${c.activeUnits} units`, c.totalCents ? `Total ${money(c.totalCents)}` : null, c.nextIntake ? `Next intake ${shortDate(c.nextIntake)}` : null].filter(Boolean).join(" · ")}</p>
          </div>
          <span role="status" className="text-xs text-foreground-500">{busy ? "Saving…" : savedAt ? `Saved ${savedAt}` : "Autosave on"}</span>
        </div>
        <nav aria-label="Course sections" className="flex gap-1 overflow-x-auto border-t border-background-200 px-3 py-2">
          {steps.map((section, sectionIndex) => (
            <Link
              key={section.id}
              to={stepPath(id, section.id)}
              aria-current={sectionIndex === index ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${sectionIndex === index ? "bg-primary-600 text-white" : "text-foreground-600 hover:bg-background-100 hover:text-foreground-900"}`}
            >
              <span>{section.id === "details" ? "Overview" : section.id === "timetable" ? "Curriculum" : section.id === "intakes" ? "Intakes" : section.short}</span>
              {notes[section.id].length > 0 ? <span aria-label={`${notes[section.id].length} items need attention`} title={notes[section.id].join(" · ")} className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs ${sectionIndex === index ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"}`}>{notes[section.id].length}</span> : null}
            </Link>
          ))}
        </nav>
      </div>
      <div className="mb-4">
        <h2 className="font-heading text-lg font-semibold text-foreground-950">{current.title}</h2>
        <p className="mt-1 text-sm text-foreground-600">{current.hint}</p>
      </div>
      {notes[current.id].length ? <div className="mb-3 overflow-hidden rounded-md border border-background-200"><WizardNotice tone="warn">Needs attention: {notes[current.id].join(" · ")}</WizardNotice></div> : null}
      {!canEdit && current.id !== "website" ? <div className="mb-3"><ReadOnlyNote>{role.admin ? "You can view this course and enrol students into existing intakes. Only an RTO Manager changes it." : "Read only."}</ReadOnlyNote></div> : null}

      {current.id === "details" ? <div className="space-y-5">
        <CourseFacts course={c} readOnly={!canEdit} busy={busy} autosave onSave={(data) => void save("course_save", data)} />
        <CricosCourseSection courseId={c.id} readOnly={!canEdit} />
      </div> : null}
      {current.id === "timetable" ? <UnitsTab units={detail.units} readOnly={!canEdit} busy={busy} autosave onSave={(units) => void save("units_save", { units })} /> : null}
      {current.id === "fees" ? <><Card className="p-5"><FeesEditor items={detail.fees} readOnly={!canEdit} busy={busy} autosave onSave={(items) => void save("fees_save", { items })} /></Card>
        <LoadPrices courseId={c.id} canEdit={canEdit} /></> : null}
      {current.id === "intakes" ? <IntakesStep detail={detail} canEdit={canEdit} canEnrol={role.rtoManager || role.admin} onChanged={() => void load()} /> : null}
      {current.id === "assessments" ? <CourseAssessmentsStep courseId={c.id} units={detail.units} /> : null}
      {current.id === "website" ? <WebsiteTab detail={detail} busy={busy} autosave onSave={(data) => void save("website_save", data)} /> : null}

      <div className="mt-5 flex items-center justify-between border-t border-background-200 pt-4">
        {index > 0 ? <WizardBackButton onClick={() => go(index - 1)} /> : <span />}
        {index < steps.length - 1
          ? <button type="button" className={WIZARD_PRIMARY_CLASS} onClick={() => go(index + 1)}>Next: {steps[index + 1].short}<i className="ri-arrow-right-line" aria-hidden="true" /></button>
          : <Link to="/admin/course-fees" className={WIZARD_PRIMARY_CLASS}>Done<i className="ri-check-line" aria-hidden="true" /></Link>}
      </div>
    </div>
  );
}

/** Old addresses (/admin/course-fees/:id?tab=…) open the matching wizard step. */
export function CourseWizardRedirect() {
  const { id = "" } = useParams();
  const tab = new URLSearchParams(window.location.search).get("tab") ?? "course";
  const map: Record<string, CourseStep> = { course: "details", units: "timetable", fees: "fees", intakes: "intakes", batches: "intakes", website: "website" };
  return <Navigate to={stepPath(id, map[tab] ?? "details")} replace />;
}

// rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value.
type LoadPrice = { load: "coe" | "voe"; intakeId: string; name: string; hasOwnPrice: boolean; items: FeeItem[] };
const LOAD_LABEL = { voe: "VoE students (domestic / visa holders)", coe: "CoE students (international)" } as const;
/**
 * CONTINUOUS-ENROLMENT 6.3 fees (owner 2026-11-29): a course price (above) plus an optional price for CoE or VoE students. The price of a
 * study load is the fee lines of the course's bridge intake of that load (course_load_fees); offer letters use the student's study load.
 */
function LoadPrices({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const { push } = useToast();
  const [loads, setLoads] = useState<LoadPrice[] | null>(null);
  const [editing, setEditing] = useState<LoadPrice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("course_load_fees", { p_course: courseId });
    if (e) { setError(e.message); setLoads([]); return; }
    setLoads((data ?? []) as LoadPrice[]);
  }, [courseId]);
  useEffect(() => { void load(); }, [load]);
  const saveItems = async (l: LoadPrice, items: FeeItem[]) => {
    setBusy(true); setError("");
    // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value.
    try { await rto("intake_fees_save", { intakeId: l.intakeId, items }); push(items.length ? `Price saved for ${l.load.toUpperCase()} students.` : `${l.load.toUpperCase()} students use the course price again.`); setEditing(null); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save the price."); }
    finally { setBusy(false); }
  };
  const total = (items: FeeItem[]) => money(items.filter((i) => i.includedInTotal !== false).reduce((s, i) => s + i.amountCents, 0));
  if (loads && !loads.length) return null;
  return (
    // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value.
    <Card className="mt-3 p-5" data-testid="load-prices">
      <h3 className="text-base font-semibold text-foreground-900">Price by study load</h3>
      {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value. */}
      <p className="text-sm text-foreground-600">Optional: a different price for CoE or VoE students. Without one, they pay the course price above. Offer letters use the student&rsquo;s study load.</p>
      {error ? <div className="mt-2"><ErrorNote text={error} /></div> : null}
      {loads === null ? <p className="mt-2 text-sm text-foreground-500">Loading…</p> : <ul className="mt-3 divide-y divide-background-200">{loads.map((l) => (
        <li key={l.intakeId} className="flex flex-wrap items-center gap-3 py-2 text-sm">
          <span className="min-w-0 flex-1 font-medium text-foreground-900">{LOAD_LABEL[l.load]}</span>
          {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value. */}
          <span className="text-foreground-700">{l.hasOwnPrice ? `Own price: ${total(l.items)}` : "Course price"}</span>
          {canEdit ? <>
            {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value. */}
            <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setEditing(l)}>{l.hasOwnPrice ? "Change" : "Set a price"}</button>
            {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value. */}
            {l.hasOwnPrice ? <button type="button" disabled={busy} className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => void saveItems(l, [])}>Use the course price</button> : null}
          </> : null}
        </li>))}</ul>}
      {editing ? (
        // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value.
        <Drawer open width="max-w-3xl" title={`Price for ${editing.load.toUpperCase()} students`} onClose={() => setEditing(null)}>
          <p className="mb-3 text-sm text-foreground-600">These fee lines replace the course price for {editing.load.toUpperCase()} students only.</p>
          {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course price plus an optional CoE / VoE price; fixed, no configurable value. */}
          <FeesEditor items={editing.hasOwnPrice ? editing.items : []} busy={busy} saveLabel={`Save the ${editing.load.toUpperCase()} price`} onSave={(items) => void saveItems(editing, items)} />
        </Drawer>
      ) : null}
    </Card>
  );
}
