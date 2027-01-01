import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import BulkUploadDialog from "./BulkUploadDialog";
import UnitResourcesPanel from "./UnitResourcesPanel";
import UnitContentPanel from "./UnitContentPanel";
import UnitAssessmentsPanel from "./UnitAssessmentsPanel";
import RtoHoursSelect from "./RtoHoursSelect";
import { RTO_HOURS_MESSAGE, rtoHoursAllowed, defaultRtoHours, HOURS_PER_WEEK, loadUnitHours, rto, saveUnitHours, shownHours, suggestHours, weeksForHours, type CourseDetail, type HoursSplit, type RtoCourse, type RtoUnit, type UnitHours } from "@/pages/admin/lib/rto";
import AddUnitsFromTga from "./AddUnitsFromTga";
import UnitHoursEditor from "./UnitHoursEditor";
import { supabase } from "@/pages/admin/lib/supabase";
import { ruleObject } from "@/lib/businessRules";
import { UnitDetail } from "./UnitTgaList";
import UnitPrerequisitesPicker from "./UnitPrerequisitesPicker";
import UnitAvetmissFields from "./UnitAvetmissFields";

import { bulkAdmin, categories, categoryLabel, listResources, splitCategoryTitle, type ImportFile, type ImportJob, type Resource } from "@/pages/admin/lib/bulkResources";
import { asmAdmin, type AssessmentRow } from "@/pages/admin/lib/assessments";
import SearchableSelect from "@/components/ui/SearchableSelect";

type Entry = { course: RtoCourse; unit: RtoUnit; index: number };
/** A unit's documents for the list (owner, 2026-11-23: "see all docs inside units on the main page"): its Learning content,
 *  its Resources (AI bulk upload) and its Assessments. */
type UnitDocs = { learning: { id: string; title: string; kind: string }[]; resources: Resource[]; assessments: AssessmentRow[];
  /** AI Bulk Upload files for this unit not approved yet: they become Resources only after review (or failed / still reading). */
  pending: { name: string; state: ImportFile["state"] }[] };
/** The AI Bulk Upload files still in the queue (the latest 20 uploads), for the Documents column. */
async function pendingBulkFiles(): Promise<ImportFile[]> {
  const jobs = await bulkAdmin<ImportJob[]>("list");
  const lists = await Promise.all(jobs.slice(0, 20).map(job => bulkAdmin<ImportFile[]>("detail", { job: job.id }).catch(() => [] as ImportFile[])));
  return lists.flat().filter(file => !["imported", "excluded", "rejected"].includes(file.state));
}
/** Filled from Training.gov.au or calculated: shown greyed out, not typed in. */
const readOnlyClass = "w-full cursor-not-allowed rounded-lg border border-background-200 bg-background-100 px-3 py-2 text-sm text-foreground-600";
/** Hours SLIT enters by hand: white, outlined, bold, so they stand out from the greyed fields. */
const hoursInputClass = "w-full rounded-lg border-2 border-primary-300 bg-background-50 px-3 py-2 text-base font-semibold text-foreground-950 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-200 disabled:border-background-200 disabled:bg-background-100";
const HOUR_HEADS = ["Nominal", "Your RTO hours", "Theory", "Practical", "Assessment", "Weeks"] as const;
const HOUR_PARTS = [["theoryHours", "Theory hrs", "theoryPercent"], ["practicalHours", "Practical hrs", "practicalPercent"], ["assessmentHours", "Assessment hrs", "assessmentPercent"]] as const;
/** The suggested split (Business Rule lms.unit_hours_split, 40 / 40 / 20 today). */
const hoursSplit = () => ruleObject("lms.unit_hours_split", { theoryPercent: 40, practicalPercent: 40, assessmentPercent: 20 });
const splitText = (sep: string) => { const s = hoursSplit(); return [s.theoryPercent, s.practicalPercent, s.assessmentPercent].join(sep); };
/** Units of each course. On the Courses page (embeddedCourseId) it shows only that course's units, without the course list. */
export default function LmsUnitsPage({ embeddedCourseId }: { embeddedCourseId?: string } = {}) {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [details, setDetails] = useState<CourseDetail[]>([]);
  const [query, setQuery] = useState("");
  const [courseQuery, setCourseQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [page, setPage] = useState(1);
  const [drawerTab, setDrawerTab] = useState<"content" | "details" | "learning" | "assessments" | "resources" | "settings">("details");
  const [hours, setHours] = useState<Record<string, UnitHours>>({});
  const [hoursError, setHoursError] = useState("");
  const [hoursDraft, setHoursDraft] = useState<HoursSplit | null>(null);
  const [hoursBusy, setHoursBusy] = useState(false);
  const [editingHours, setEditingHours] = useState(false);
  const [courseId, setCourseId] = useState("");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const wantedCourse = embeddedCourseId ? "" : params.get("course") ?? "";
  const wantedUnit = embeddedCourseId ? "" : params.get("unit") ?? "";
  const wantedTab = params.get("tab");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Entry | null>(null);
  const [draft, setDraft] = useState<RtoUnit | null>(null);
  const [startContent, setStartContent] = useState(false);
  const [bulk, setBulk] = useState<{ job?: string } | null>(null);
  /** Counts files the AI Bulk Upload popup filed, so the Documents column recounts. */
  const [bulkFiled, setBulkFiled] = useState(0);
  const [canManageResources, setCanManageResources] = useState(false);
  useEffect(() => {
    void supabase.rpc("asm_is_admin").then(({ data }) => setCanManageResources(data === true));
  }, []);
  const [canEdit, setCanEdit] = useState(false);
  const [canEditContent, setCanEditContent] = useState(false);
  const [docs, setDocs] = useState<Record<string, UnitDocs>>({});
  const [showDocs, setShowDocs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, me] = await Promise.all([rto<RtoCourse[]>("course_list"), rto<{rtoManager:boolean; admin?:boolean}>("me")]);
      setCourses(list); setCanEdit(me.rtoManager);
      setCanEditContent(me.rtoManager || me.admin === true);
      setCourseId(prev => embeddedCourseId ?? (list.some(c => c.id === prev) ? prev : list.some(c => c.id === wantedCourse) ? wantedCourse : (list[0]?.id ?? "")));
      const wanted = embeddedCourseId ? list.filter(c => c.id === embeddedCourseId) : list;
      const results = await Promise.allSettled(wanted.map(c => rto<CourseDetail>("course_get", {courseId:c.id})));
      const loaded = results.filter((r):r is PromiseFulfilledResult<CourseDetail> => r.status === "fulfilled").map(r => r.value);
      setDetails(loaded);
      const failed = results.length - loaded.length;
      setError(failed ? `Unable to load units from ${failed} course(s). Showing available records only.` : "");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load units."); }
    finally { setLoading(false); }
  }, [embeddedCourseId, wantedCourse]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const refreshHours = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const list = await loadUnitHours(id);
      setHours(old => { const next = { ...old }; for (const h of list) next[h.unitId] = h; return next; });
      setHoursError("");
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      setHoursError(/rto_unit_hours_list|function/i.test(message)
        ? "Your RTO hours need the database update (migration 20261116100000). Suggested hours are shown but cannot be saved yet."
        : message || "Unable to load your RTO hours.");
    }
  }, []);
  useEffect(() => { void refreshHours(courseId); }, [courseId, refreshHours]);
  // The units each unit needs first, read from its Training.gov.au prerequisites (empty until the UNIT-PREREQUISITES update).
  const [needs, setNeeds] = useState<Record<string, { id: string; code: string }[]>>({});
  useEffect(() => {
    setNeeds({});
    if (!courseId) return;
    let live = true;
    supabase.rpc("rto_course_prereqs", { p_course: courseId }).then(({ data }) => { if (live && data) setNeeds(data as Record<string, { id: string; code: string }[]>); });
    return () => { live = false; };
  }, [courseId, details]);
  // Only the selected (active) units count: a unit is a prerequisite here when an active unit of this course needs it.
  const activeNeeded = useMemo(() => {
    const activeIds = new Set((details.find(d => d.course.id === courseId)?.units ?? []).filter(u => u.isActive && u.id).map(u => u.id as string));
    return new Set(Object.entries(needs).filter(([unitId]) => activeIds.has(unitId)).flatMap(([, list]) => list.map(n => n.id)));
  }, [needs, details, courseId]);
  const rows = useMemo(() => details.flatMap(d => d.units.map((unit, index) => ({course:d.course,unit,index}))), [details]);
  const filtered = rows.filter(r => (!courseId || r.course.id === courseId) &&
    (type === "all" || (type === "prereq" ? activeNeeded.has(r.unit.id ?? "") : type === "needs" ? Boolean(r.unit.id && needs[r.unit.id]?.length) : r.unit.unitType === type)) && (status === "all" || (r.unit.isActive ? "active" : "inactive") === status) &&
    (r.unit.code + " " + r.unit.name + " " + r.course.name).toLowerCase().includes(query.trim().toLowerCase()));
  const PAGE = 25;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE));
  const currentPage = Math.min(page, pageCount);
  const paged = filtered.slice((currentPage - 1) * PAGE, currentPage * PAGE);
  useEffect(() => { setPage(1); }, [query, courseId, type, status]);
  const selectedCourse = courses.find(c => c.id === courseId);
  const docsUnitIds = useMemo(() => (details.find(d => d.course.id === courseId)?.units ?? []).map(u => u.id).filter((id): id is string => !!id), [details, courseId]);
  const docsKey = docsUnitIds.join(",");
  useEffect(() => {
    if (!courseId || !docsUnitIds.length) { setDocs({}); return; }
    let live = true;
    const empty = (): UnitDocs => ({ learning: [], resources: [], assessments: [], pending: [] });
    void Promise.all([
      supabase.from("unit_contents").select("id,unit_id,kind,title,sort").in("unit_id", docsUnitIds).order("sort").then(({ data }) => (data ?? []) as { id: string; unit_id: string; kind: string; title: string }[], () => []),
      listResources(null).catch(() => [] as Resource[]),
      asmAdmin<AssessmentRow[]>("assessment_list", { courseId, includeArchived: false }).catch(() => [] as AssessmentRow[]),
      canManageResources ? pendingBulkFiles().catch(() => [] as ImportFile[]) : Promise.resolve([] as ImportFile[]),
    ]).then(([learning, resources, assessments, pending]) => {
      if (!live) return;
      const out: Record<string, UnitDocs> = Object.fromEntries(docsUnitIds.map(id => [id, empty()]));
      for (const row of learning) out[row.unit_id]?.learning.push({ id: row.id, title: row.title, kind: row.kind });
      for (const row of resources) out[row.unit_id]?.resources.push(row);
      for (const row of assessments) if (row.unitId) out[row.unitId]?.assessments.push(row);
      // A queued file belongs to the unit the AI named (its code on this course), else to its only matching unit.
      const byCode = new Map((details.find(d => d.course.id === courseId)?.units ?? []).filter(u => u.id).map(u => [u.code.trim().toUpperCase(), u.id as string]));
      for (const file of pending) {
        // A file the AI has not read yet has no unit code: the unit code in its file or folder name is used instead.
        const fromPath = `${file.source_path ?? ""}/${file.name}`.toUpperCase().match(/(?<![A-Z0-9])[A-Z]{5,8}\d{3,4}[A-Z]?(?![A-Z0-9])/g)?.find(code => byCode.has(code));
        const unitId = (file.result?.unitCode && byCode.get(file.result.unitCode.trim().toUpperCase())) || (file.matches?.length === 1 ? file.matches[0].id : "")
          || (fromPath ? byCode.get(fromPath) ?? "" : "");
        if (unitId) out[unitId]?.pending.push({ name: file.result?.title || file.name, state: file.state });
      }
      setDocs(out);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloaded when the course or its units change
  }, [courseId, docsKey, drawerTab, selected, canManageResources, bulk, bulkFiled]);
  /** Open a unit on one of its document tabs. */
  const unitPage = (entry: Entry, tab?: string) => navigate(`/admin/lms/units?course=${encodeURIComponent(entry.course.id)}${entry.unit.id ? `&unit=${encodeURIComponent(entry.unit.id)}` : ""}${tab ? `&tab=${tab}` : ""}`);
  const openOn = (entry: Entry, tab: "learning" | "resources" | "assessments") => { if (embeddedCourseId) { unitPage(entry, tab); return; } open(entry); setDrawerTab(tab === "assessments" ? "resources" : tab); };
  const shownCourses = courses.filter(c => (c.code+" "+c.name).toLowerCase().includes(courseQuery.toLowerCase()));
  const uniqueCount = new Set(rows.map(r => r.unit.code.trim().toLowerCase())).size;
  const hoursOf = (u: RtoUnit) => shownHours(u.id ? hours[u.id] : undefined, u.nominalHours);
  // Hours typed straight into the course's units table (owner, 2026-11-30: "editable on a single page"): kept per unit until Save.
  const [hourEdits, setHourEdits] = useState<Record<string, HoursSplit>>({});
  const [hourSaving, setHourSaving] = useState(false);
  const [hourSaveError, setHourSaveError] = useState("");
  const editedHours = (u: RtoUnit) => (u.id ? hourEdits[u.id] : undefined) ?? hoursOf(u);
  const editHours = (u: RtoUnit, patch: Partial<HoursSplit>) => {
    if (!u.id) return;
    const base = editedHours(u) ?? suggestHours(0);
    setHourEdits(all => ({ ...all, [u.id as string]: { slitHours: base.slitHours, theoryHours: base.theoryHours, practicalHours: base.practicalHours, assessmentHours: base.assessmentHours, ...patch } }));
    setHourSaveError("");
  };
  /** A part changed: the next part takes up the difference so the three always add up to your RTO hours (theory -> assessment,
   *  practical -> assessment, assessment -> practical); a part never goes above what your RTO hours leave for it. */
  const editPart = (u: RtoUnit, key: "theoryHours" | "practicalHours" | "assessmentHours", value: number) => {
    const base = editedHours(u) ?? suggestHours(0);
    const other = key === "assessmentHours" ? "practicalHours" : "assessmentHours";
    const fixed = (["theoryHours", "practicalHours", "assessmentHours"] as const).filter(k => k !== key && k !== other).reduce((s, k) => s + base[k], 0);
    const room = Math.max(0, base.slitHours - fixed);
    const next = Math.min(Math.max(0, value), room);
    editHours(u, { [key]: next, [other]: room - next } as Partial<HoursSplit>);
  };
  // HOURS-CHOICES (owner 2026-12-18): only 20, 40, 60, 80, 100 or 120
  const hourRowBad = (h: HoursSplit) => h.slitHours <= 0 || !rtoHoursAllowed(h.slitHours) || h.theoryHours + h.practicalHours + h.assessmentHours !== h.slitHours;
  const pendingHours = Object.entries(hourEdits);
  const saveTypedHours = async () => {
    if (hourSaving || !courseId || !pendingHours.length) return;
    if (pendingHours.some(([, h]) => hourRowBad(h))) { setHourSaveError(`Fix the red rows: ${RTO_HOURS_MESSAGE} Theory + practical + assessment must equal them.`); return; }
    setHourSaving(true); setHourSaveError("");
    try {
      const durations = new Map<string, number>();
      for (let i = 0; i < pendingHours.length; i += 6) {
        const done = await Promise.all(pendingHours.slice(i, i + 6).map(async ([unitId, h]) => ({ unitId, h, out: await saveUnitHours(unitId, h) })));
        for (const { unitId, h, out } of done) durations.set(out.unitId ?? unitId, weeksForHours(out.slitHours ?? h.slitHours));
      }
      const course = details.find(d => d.course.id === courseId);
      // Each unit's duration follows its RTO hours, as the Unit hours editor saves it.
      if (course && durations.size) await rto("units_save", { courseId, units: course.units.map(u => (u.id && durations.has(u.id) ? { ...u, defaultWeeks: durations.get(u.id) } : u)) });
      setHourEdits({});
      await refreshHours(courseId); await reloadCourse(courseId);
    } catch (e) { setHourSaveError(e instanceof Error ? e.message : "The hours were not saved."); }
    finally { setHourSaving(false); }
  };
  const open = useCallback((entry: Entry) => {
    const shown = shownHours(entry.unit.id ? hours[entry.unit.id] : undefined, entry.unit.nominalHours);
    setSelected(entry); setAdding(false); setDraft({...entry.unit}); setNotice("");
    setHoursDraft(shown ? { slitHours: shown.slitHours, theoryHours: shown.theoryHours, practicalHours: shown.practicalHours, assessmentHours: shown.assessmentHours } : null);
    setStartContent(false);
    setDrawerTab(embeddedCourseId ? "details" : "resources");
  }, [embeddedCourseId, hours]);
  useEffect(() => {
    if (embeddedCourseId || selected || picking || !courseId) return;
    const asked = wantedUnit ? rows.find(row => row.course.id === courseId && row.unit.id === wantedUnit) : undefined;
    const first = asked ?? rows.find(row => row.course.id === courseId && row.unit.isActive)
      ?? rows.find(row => row.course.id === courseId);
    if (!first) return;
    open(first);
    // UNIT-TABS (owner, 2026-12-04): the Units screen has Resources and Unit hours only; old ?tab= links open Resources.
    if (asked && wantedTab === "learning") setDrawerTab("learning");
  }, [courseId, embeddedCourseId, open, picking, rows, selected, wantedUnit, wantedTab]);
  const hoursSum = hoursDraft ? hoursDraft.theoryHours + hoursDraft.practicalHours + hoursDraft.assessmentHours : 0;
  const hoursValid = !!hoursDraft && [hoursDraft.slitHours, hoursDraft.theoryHours, hoursDraft.practicalHours, hoursDraft.assessmentHours]
    .every(n => Number.isInteger(n) && n >= 0) && hoursSum === hoursDraft.slitHours;
  /** Accepts the suggested split (lms.unit_hours_split) for every active unit of the course that has nominal hours and is not reviewed yet. */
  const acceptAllSuggested = async (pending: RtoUnit[]) => {
    if (!canEdit || hoursBusy || !pending.length) return;
    setHoursBusy(true); setHoursError("");
    try {
      const weeks = new Map<string, number>();
      for (const u of pending) {
        const saved = await saveUnitHours(u.id as string, suggestHours(defaultRtoHours(u.nominalHours)));
        setHours(old => ({ ...old, [saved.unitId]: saved }));
        weeks.set(saved.unitId, weeksForHours(saved.slitHours ?? 0));
      }
      // Durations follow the accepted RTO hours (HOURS_PER_WEEK, lms.unit_duration_weekly_hours).
      const courseDetail = details.find(d => d.course.id === courseId);
      if (courseDetail) {
        await rto("units_save", { courseId, units: courseDetail.units.map(u => u.id && weeks.has(u.id) ? { ...u, defaultWeeks: weeks.get(u.id) } : u) });
        await reloadCourse(courseId);
      }
    } catch (e) { setHoursError(e instanceof Error ? e.message : "Unable to accept the suggested hours."); }
    finally { setHoursBusy(false); }
  };
  // Units come from the course's Training.gov.au release (core and chosen electives), never typed in by hand.
  const add = () => { if (!selectedCourse || !canEdit) return; setSelected(null); setDraft(null); setPicking(true); setNotice(""); };
  const reloadCourse = async (id: string) => {
    const updated = await rto<CourseDetail>("course_get", { courseId: id });
    setDetails(old => old.some(d => d.course.id === id) ? old.map(d => d.course.id === id ? updated : d) : [...old, updated]);
  };
  const chooseCourse = (id:string) => { setCourseId(id); setSelected(null); setDraft(null); setAdding(false); setPage(1); };
  const save = async () => {
    if ((!selected && !adding) || !draft || !canEdit || busy || !courseId) return;
    if (!draft.code.trim() || !draft.name.trim()) { setNotice("Code and name are required."); return; }
    if (hoursDraft && !hoursValid) { setNotice("Theory, practical and assessment hours must be whole numbers that add up to your RTO hours."); return; }
    const unit = { ...draft, defaultWeeks: hoursDraft ? weeksForHours(hoursDraft.slitHours) : draft.defaultWeeks };
    const courseDetail = details.find(d => d.course.id === courseId);
    if (!courseDetail) return;
    setBusy(true); setNotice("");
    try {
      const units = adding ? [...courseDetail.units, unit] : courseDetail.units.map((u, index) => index === selected?.index ? unit : u);
      await rto("units_save", {courseId, units});
      if (hoursDraft && draft.id) {
        const saved = await saveUnitHours(draft.id, hoursDraft);
        setHours(old => ({ ...old, [saved.unitId]: saved }));
      }
      const updated = await rto<CourseDetail>("course_get", {courseId});
      setDetails(old => old.map(d => d.course.id === updated.course.id ? updated : d));
      if (!embeddedCourseId && selected) {
        const index = updated.units.findIndex(item => item.id === unit.id);
        if (index >= 0) {
          setSelected({ course: updated.course, unit: updated.units[index], index });
          setDraft({ ...updated.units[index] });
          setDrawerTab("resources");
        }
      } else {
        setSelected(null); setDraft(null);
      }
    } catch(e) { setNotice(e instanceof Error ? e.message : "Unable to save unit."); }
    finally { setBusy(false); }
  };
  const selectTab = (tab: typeof drawerTab) => {
    setStartContent(false);
    if (tab === "settings" && drawerTab !== "settings" && selected) {
      const current = hoursOf(selected.unit);
      setHoursDraft(current ? { slitHours: current.slitHours, theoryHours: current.theoryHours, practicalHours: current.practicalHours, assessmentHours: current.assessmentHours } : null);
    }
    setDrawerTab(tab);
  };
  const workspaceTabs = embeddedCourseId
    ? ([["details", "Unit details"], ["resources", "Resources"], ["assessments", "Assessment setup"], ["learning", "Learning content"]] as const)
    // UNIT-TABS (owner, 2026-12-04: "Unit details removed, Assessment setup removed, Settings becomes Unit hours: hours and AVETMISS, no prereqs").
    // rule-policy: technical unit-tabs 2026-12-04 owner (UNIT-TABS): the Units screen tabs; fixed, no configurable value.
    : ([["resources", "Resources"], ["settings", "Unit hours"]] as const);
  // rule-policy: technical unit-tabs 2026-12-04 owner (UNIT-TABS): every other Units-screen tab shows as Resources; fixed, no configurable value.
  const activeTab = !embeddedCourseId && drawerTab !== "settings" ? "resources" : drawerTab;
  const editingSettings = drawerTab === "settings" || (embeddedCourseId && drawerTab === "details");
  const documentSummary = (entry: Entry) => {
    const d = entry.unit.id ? docs[entry.unit.id] : undefined;
    if (!d) return <span className="text-foreground-400">—</span>;
    // Files on the unit are counted under their category (with the AI Bulk Upload resources of that category); notes and
    // links stay "Learning content".
    const files = d.learning.filter(x => x.kind === "file").map(x => splitCategoryTitle(x.title));
    const other = d.learning.filter(x => x.kind !== "file");
    const parts: (readonly ["learning" | "resources" | "assessments", string, number, string[]])[] = [
      ...categories.map(c => {
        const names = [...files.filter(x => x.category === c).map(x => x.title), ...d.resources.filter(x => x.category === c).map(x => x.title || x.name)];
        return ["resources", categoryLabel(c), names.length, names] as const;
      }),
      ["learning", "Learning content", other.length, other.map(x => x.title)] as const,
      ["assessments", "Assessments set", d.assessments.length, d.assessments.map(x => x.title)] as const,
    ];
    const waiting = d.pending.length ? <div>
      <button type="button" onClick={e => { e.stopPropagation(); setBulk({}); }}
        title={d.pending.map(x => `${x.name} (${x.state === "review" ? "waiting for your review" : x.state === "failed" ? "failed: open AI Bulk Upload to retry" : "being read"})`).join("\n")}
        className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100">Not approved yet {d.pending.length}</button>
      {showDocs ? <ul className="mt-1 space-y-0.5 pl-2 text-foreground-600">{d.pending.map((x, i) => <li key={i} className="break-words">{x.name} · {x.state === "review" ? "review" : x.state}</li>)}</ul> : null}
    </div> : null;
    if (!parts.some(([, , n]) => n)) return waiting ?? <span className="text-foreground-400">None</span>;
    return <div className="flex max-w-xs flex-col gap-1">{waiting}{parts.filter(([, , n]) => n).map(([tab, label, n, names]) => <div key={label}>
      <button type="button" onClick={e => { e.stopPropagation(); openOn(entry, tab); }} title={names.join("\n")}
        className="rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 font-semibold text-primary-800 hover:bg-primary-100">{label} {n}</button>
      {showDocs ? <ul className="mt-1 space-y-0.5 pl-2 text-foreground-600">{names.map((name, i) => <li key={i} className="break-words">{name}</li>)}</ul> : null}
    </div>)}</div>;
  };
  const unitPanel = draft ? <>
        <div className={"flex items-start justify-between gap-3 px-4 py-4 " + (embeddedCourseId ? "border-b border-background-200" : "rounded-t-2xl border-b border-background-200")}>
          <div className="flex min-w-0 gap-3">
            <i className="ri-book-open-line grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-50 text-xl text-primary-700 dark:bg-primary-950 dark:text-primary-300" aria-hidden="true" />
            <div className="min-w-0"><h2 className="font-heading text-lg font-bold text-foreground-950">{draft.code}</h2>
              <p className="text-sm text-foreground-700">{draft.name}</p></div>
          </div>
          {!embeddedCourseId && <span className={draft.isActive ? "rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-900" : "rounded-full bg-background-200 px-2.5 py-1 text-xs text-foreground-700"}>{draft.isActive ? "Active" : "Inactive"}</span>}
          {embeddedCourseId && <button type="button" onClick={()=>{setSelected(null);setDraft(null);}} className="shrink-0 rounded-lg border border-background-300 px-3 py-1.5 text-xs font-semibold">All units</button>}
        </div>
        <div role="tablist" className="flex flex-wrap gap-x-4 border-b border-background-200 px-4">
          {workspaceTabs.filter(([id]) => id === "details" || draft.id).map(([id, label]) =>
            <button key={id} type="button" role="tab" aria-selected={activeTab===id} onClick={()=>selectTab(id)}
              className={"-mb-px border-b-2 px-1 py-2 text-sm font-semibold " + (activeTab===id ? "border-primary-600 text-foreground-950" : "border-transparent text-foreground-500 hover:text-foreground-800")}>{label}</button>)}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {!embeddedCourseId && activeTab === "details" && draft.id && <div className="mb-4 flex flex-wrap gap-2">
            {([["details", "Unit information"], ["learning", "Learning content"], ["content", "Training.gov.au"]] as const).map(([id, label]) =>
              <button type="button" key={id} aria-pressed={drawerTab === id} onClick={() => selectTab(id)} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm aria-pressed:border-primary-500 aria-pressed:text-primary-700 dark:aria-pressed:text-primary-300">{label}</button>)}
          </div>}
          {drawerTab==="content" && draft.id ? <UnitDetail key={draft.id} unitId={draft.id} /> : null}
          {drawerTab==="learning" && draft.id ? <UnitContentPanel key={draft.id} unitId={draft.id} canEdit={canEditContent} initiallyAdding={startContent} /> : null}
          {drawerTab==="resources" && draft.id && selectedCourse ? <UnitResourcesPanel key={draft.id} courseId={selectedCourse.id} unitId={draft.id}
            canManage={canManageResources} canEdit={canEditContent} onReview={job => setBulk({ job })} onAddContent={canEditContent ? () => { setStartContent(true); setDrawerTab("learning"); } : undefined} /> : null}
          {drawerTab==="assessments" && embeddedCourseId && draft.id && selectedCourse ? <UnitAssessmentsPanel key={draft.id} courseId={selectedCourse.id} unitId={draft.id} canEdit={canEdit} /> : null}
          {(drawerTab==="details" || editingSettings) ? <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
            {drawerTab === "details" && <>
            <label className="block text-xs font-medium text-foreground-500">Unit code<input readOnly tabIndex={-1} className={readOnlyClass + " mt-1"} value={draft.code} /></label>
            <label className="block text-xs font-medium text-foreground-500">Unit name<input readOnly tabIndex={-1} className={readOnlyClass + " mt-1"} value={draft.name} /></label>
            </>}
            {editingSettings && embeddedCourseId && <label className="flex items-center gap-2 text-sm font-medium text-foreground-800 sm:col-span-2"><input type="checkbox" disabled={!canEdit} checked={draft.isActive} onChange={e=>setDraft(d=>d?{...d,isActive:e.target.checked}:d)}/>Active in this course</label>}
          </div>
          {editingSettings && embeddedCourseId && draft.id && selectedCourse ? <UnitPrerequisitesPicker key={draft.id} unitId={draft.id} canEdit={canEdit} needs={needs}
            courseUnits={details.find(d => d.course.id === selectedCourse.id)?.units ?? []} onSaved={setNeeds} /> : null}
          {editingSettings && draft.id ? <UnitAvetmissFields key={`avetmiss-${draft.id}`} unitId={draft.id} canEdit={canEdit} /> : null}
          {editingSettings && draft.id ? <div className="space-y-3 border-t border-background-200 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-heading text-sm font-bold uppercase tracking-wide text-foreground-500">Hours</h3>
              {(() => { const shown = hoursOf(draft); return shown && !shown.confirmed
                ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Suggested · review and accept</span>
                : shown?.confirmed ? <span className="text-xs text-foreground-500">Accepted {new Date(hours[draft.id]?.confirmedAt ?? "").toLocaleDateString("en-AU", { timeZone: rtoZone() })}</span> : null; })()}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-medium text-foreground-800">Your RTO hours
                <input disabled={!canEdit} type="number" min="0" step="1" className={hoursInputClass + " mt-1"} value={hoursDraft?.slitHours ?? ""}
                  onChange={e => { const v = e.target.value; setHoursDraft(v === "" ? null : suggestHours(Number(v))); }} /></label>
              <div className="block text-xs font-medium text-foreground-500">Nominal hours (Training.gov.au)
                <div className="mt-1 flex gap-2"><input readOnly tabIndex={-1} className={readOnlyClass} value={draft.nominalHours ?? "—"} />
                  {/* // rule-policy: technical nominal-to-20s 2026-12-12 owner (NOMINAL-TO-20S): RTO hours from nominal hours rounded to the nearest 20, 20 when none; no configurable value. */}
                  {canEdit && draft.nominalHours !== null ? <button type="button" title={`Set your RTO hours to the nominal hours rounded to the nearest 20 and split them ${splitText(" / ")}`}
                    onClick={() => setHoursDraft(suggestHours(defaultRtoHours(draft.nominalHours)))}
                    className="shrink-0 rounded-lg border border-background-300 px-2 text-xs font-semibold text-foreground-800 hover:bg-background-100">Use</button> : null}</div></div>
              <label className="block text-xs font-medium text-foreground-500">Duration ({HOURS_PER_WEEK} hrs a week)
                <input readOnly tabIndex={-1} className={readOnlyClass + " mt-1"}
                  value={hoursDraft ? `${weeksForHours(hoursDraft.slitHours)} week${weeksForHours(hoursDraft.slitHours) === 1 ? "" : "s"}` : `${draft.defaultWeeks} weeks`} /></label>
              {HOUR_PARTS.map(([key, label, pct]) => <label key={key} className="block text-sm font-medium text-foreground-800">{label} <span className="text-xs font-normal text-foreground-500">({String(hoursSplit()[pct])}%)</span>
                <input disabled={!canEdit || !hoursDraft} type="number" min="0" step="1" className={hoursInputClass + " mt-1"} value={hoursDraft?.[key] ?? ""}
                  onChange={e => { const v = e.target.value === "" ? 0 : Number(e.target.value); setHoursDraft(h => h ? { ...h, [key]: v } : h); }} /></label>)}
            </div>
            {hoursDraft ? <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className={hoursSum === hoursDraft.slitHours ? "text-foreground-600" : "font-semibold text-red-700"}>
                Theory + practical + assessment = {hoursSum} of {hoursDraft.slitHours} RTO hours{hoursSum === hoursDraft.slitHours ? "" : ` (${hoursDraft.slitHours - hoursSum > 0 ? hoursDraft.slitHours - hoursSum + " left" : hoursSum - hoursDraft.slitHours + " over"})`}</span>
              {canEdit ? <button type="button" className="underline" onClick={() => setHoursDraft(h => h ? suggestHours(h.slitHours) : h)}>Reset to 40 / 40 / 20</button> : null}
            </div> : <p className="text-sm text-foreground-600">Enter your RTO hours for this unit.</p>}
          </div> : null}
          {drawerTab === "details" && <div className="border-t border-background-200 pt-5">
            <h3 className="font-heading text-sm font-bold uppercase tracking-wide text-foreground-500">Courses with this unit</h3>
            <ul className="mt-2 divide-y divide-background-100 text-sm">{details.filter(d=>d.units.some(u=>u.code.toLowerCase()===draft.code.toLowerCase())).map(d=>
              <li key={d.course.id} className="py-2"><span className="font-semibold">{d.course.code}</span> <span className="text-foreground-600">{d.course.name}</span></li>)}</ul>
          </div>}
          </div> : null}
          {notice ? <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{notice}</p> : null}
        </div>
        {canEdit && editingSettings ? <div className="flex justify-end gap-2 border-t border-background-200 px-6 py-3">
          <button className="rounded-lg border border-background-300 px-3 py-2 text-sm font-semibold" onClick={()=>{ if (!embeddedCourseId && selected) open(selected); else { setSelected(null); setAdding(false); setDraft(null); } }}>Cancel</button>
          <button disabled={busy || (!!hoursDraft && !hoursValid)} className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" onClick={()=>void save()}>
            {busy ? "Saving…" : adding ? "Add unit" : hoursDraft && draft.id && !hours[draft.id]?.confirmedAt ? "Accept hours and save" : "Save unit"}</button>
        </div> : null}
  </> : null;
  const dialogs = <>
    {bulk && <BulkUploadDialog courses={courses} initialJob={bulk.job} onClose={() => setBulk(null)} onFiled={() => setBulkFiled(n => n + 1)}
      units={rows.flatMap(({ course, unit }) => unit.id ? [{ id: unit.id, code: unit.code, name: unit.name, course_id: course.id }] : [])} />}
    {editingHours && selectedCourse && <UnitHoursEditor course={selectedCourse} onClose={() => setEditingHours(false)}
      onSaved={() => { void refreshHours(selectedCourse.id); void reloadCourse(selectedCourse.id); }} />}
    {picking && selectedCourse && <AddUnitsFromTga course={selectedCourse} units={details.find(d => d.course.id === selectedCourse.id)?.units ?? []}
      onClose={() => setPicking(false)} onDone={() => void reloadCourse(selectedCourse.id)} />}
  </>;
  const loadError = error && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
    {error} <button type="button" className="ml-2 underline" onClick={() => void load()}>Retry</button>
  </p>;
  if (!embeddedCourseId) return <div className="mx-auto max-w-[1680px] space-y-4 pb-10">
    {dialogs}
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <i className="ri-book-open-line grid h-11 w-11 place-items-center rounded-xl bg-primary-50 text-2xl text-primary-700 dark:bg-primary-950 dark:text-primary-300" aria-hidden="true" />
        <div><h1 className="font-heading text-3xl font-bold text-foreground-950">Units</h1>
          <p className="text-sm text-foreground-600">Manage course units, learning materials and assessments.</p></div>
      </div>
      {canManageResources && <button type="button" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
        onClick={() => setBulk({})}><i className="ri-upload-cloud-2-line mr-2" aria-hidden="true" />AI Bulk Upload</button>}
    </header>
    {loadError}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(10rem,0.95fr)_minmax(11rem,1fr)_minmax(0,3fr)]">
      <section className="min-w-0 rounded-2xl border border-background-200 bg-background-50 p-3 shadow-sm" aria-label="Courses">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading font-bold">Courses <span className="text-sm text-foreground-500">({courses.length})</span></h2>
          <Link to="/admin/lms/courses" className="text-xs font-semibold text-primary-700 dark:text-primary-300">Manage courses</Link>
        </div>
        <input aria-label="Search courses" className="mb-3 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm" placeholder="Search courses…" value={courseQuery} onChange={event => setCourseQuery(event.target.value)} />
        <div className="max-h-56 space-y-1 overflow-auto xl:max-h-[64vh]">{shownCourses.map(course => <button type="button" key={course.id}
          aria-pressed={courseId === course.id} onClick={() => chooseCourse(course.id)}
          className={"flex w-full items-start gap-2 rounded-lg px-2.5 py-2.5 text-left " + (courseId === course.id ? "border-l-[3px] border-primary-500 bg-background-100 text-foreground-950 dark:bg-background-200" : "border-l-[3px] border-transparent text-foreground-800 hover:bg-background-100")}>
          <i className="ri-graduation-cap-line shrink-0 rounded-md bg-background-100 p-1 text-foreground-500 dark:bg-background-200" aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{course.code}</span>
            <span className="block break-words text-xs">{course.name}</span></span>
          <i className="ri-arrow-right-s-line" aria-hidden="true" />
        </button>)}</div>
        {!shownCourses.length && (loading ? <LoadingState variant="list" rows={6} label="Loading courses" /> : <p className="p-2 text-sm text-foreground-600">No courses found.</p>)}
      </section>
      <section className="min-w-0 rounded-2xl border border-background-200 bg-background-50 p-3 shadow-sm" aria-label="Course units">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading font-bold">Units <span className="text-sm text-foreground-500">({rows.filter(row => row.course.id === courseId).length})</span></h2>
          {canEdit && selectedCourse && <button type="button" onClick={add} className="rounded-lg bg-primary-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-primary-700">+ Add unit</button>}
        </div>
        <input aria-label="Search units" className="mb-3 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm" placeholder="Search units…" value={query} onChange={event => setQuery(event.target.value)} />
        <label className="mb-2 flex items-center gap-1.5 text-xs text-foreground-600"><input type="checkbox" checked={showDocs} onChange={event => setShowDocs(event.target.checked)} />Show document names</label>
        <div className="max-h-56 space-y-1 overflow-auto xl:max-h-[60vh]">{filtered.map(entry => <div key={entry.unit.id ?? entry.index}><button type="button"
          aria-pressed={selected?.course.id === entry.course.id && selected.index === entry.index} onClick={() => open(entry)}
          className={"flex w-full items-start gap-2 rounded-lg px-2.5 py-2.5 text-left " + (selected?.course.id === entry.course.id && selected.index === entry.index ? "border-l-[3px] border-primary-500 bg-background-100 text-foreground-950 dark:bg-background-200" : "border-l-[3px] border-transparent text-foreground-800 hover:bg-background-100")}>
          <i className="ri-book-read-line shrink-0 rounded-md bg-background-100 p-1 text-foreground-500 dark:bg-background-200" aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{entry.unit.code}</span>
            <span className="block break-words text-xs">{entry.unit.name}</span></span>
          <i className="ri-arrow-right-s-line" aria-hidden="true" />
        </button>
          {(showDocs || Boolean(entry.unit.id && docs[entry.unit.id]?.pending.length)) && <div className="px-2.5 pb-2 text-xs">{documentSummary(entry)}</div>}
        </div>)}</div>

        {!filtered.length && (loading ? <LoadingState variant="list" rows={6} label="Loading units" /> : <p className="p-2 text-sm text-foreground-600">No units found for this course.</p>)}
        {canEdit && selectedCourse && <button type="button" onClick={() => setEditingHours(true)} className="mt-3 text-xs font-semibold text-primary-700 dark:text-primary-300">Edit course hours</button>}
      </section>
      <section aria-label="Unit workspace" className="min-w-0 rounded-2xl border border-background-200 bg-background-50 shadow-sm sm:col-span-2 xl:col-span-1">
        {unitPanel ?? (loading ? <LoadingState variant="panel" label="Loading unit resources" /> : <p className="p-10 text-center text-sm text-foreground-600">Select a unit to manage its resources.</p>)}
      </section>
    </div>
  </div>;
  return <div className="space-y-4">
    {dialogs}
    {loadError}
    <section className={"min-w-0" + (draft ? " hidden" : "")}>
      {!selectedCourse ? (loading ? <LoadingState variant="table" rows={6} columns={5} label="Loading units" /> : <p className="py-20 text-center text-sm text-foreground-500">Select a course.</p>) : <>
      {(() => {
        const units = details.find(d => d.course.id === selectedCourse.id)?.units ?? [];
        const active = units.filter(u => u.isActive);
        const slit = active.reduce((sum, u) => sum + (hoursOf(u)?.slitHours ?? 0), 0);
        const review = active.some(u => hoursOf(u) && !hoursOf(u)?.confirmed);
        return <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-foreground-700">{loading ? <LoadingState variant="inline" label="Loading units" /> : <>
            <b>{active.length}</b> active unit{active.length === 1 ? "" : "s"} · {active.filter(u => u.unitType === "core").length} core · {active.filter(u => u.unitType === "elective").length} elective
            · {active.reduce((sum, u) => sum + (u.nominalHours ?? 0), 0).toLocaleString()} nominal hrs · {slit.toLocaleString()} RTO hrs
            {review ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">hours to review</span> : null}</>}</p>
          {canEdit ? <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setEditingHours(true)} title="Edit your RTO hours of every selected unit in one table"
              className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">
              <i className="ri-time-line mr-1" aria-hidden="true" />Edit hours</button>
            <button type="button" onClick={add} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700">Add or change units</button></div> : null}
        </div>;
      })()}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <label className="relative min-w-56 flex-1"><span className="sr-only">Search units</span>
          <i className="ri-search-line absolute left-3 top-2.5 text-sm text-foreground-400" aria-hidden="true" />
          <input aria-label="Search units" className="w-full rounded-lg border border-background-300 bg-background-50 py-2 pl-9 pr-2 text-sm" placeholder="Search units" value={query} onChange={e=>setQuery(e.target.value)} />
        </label>
        {([["all","All"],["core","Core"],["elective","Electives"],["prereq","Prerequisite units"],["needs","Needs prerequisites"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={type===value} onClick={()=>setType(value)}
          className={"rounded-full border px-2.5 py-1 font-semibold " + (type===value ? "border-primary-500 bg-primary-50 text-primary-700" : "border-background-300 text-foreground-600")}>{label}</button>)}
        <SearchableSelect aria-label="Unit status" className="rounded-full border border-background-300 bg-transparent px-2 py-1 text-foreground-600" value={status} onChange={e=>setStatus(e.target.value)}>
          <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></SearchableSelect>
        <label className="flex items-center gap-1.5 text-foreground-600"><input type="checkbox" checked={showDocs} onChange={event => setShowDocs(event.target.checked)} />Show document names</label>
      </div>
      {hoursError ? <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{hoursError}</p> : null}
      {(() => {
        // Columns with nothing to show are left out (prerequisites, documents), so the table fits beside the course list.
        const showNeeds = paged.some(r => r.unit.id && needs[r.unit.id]?.length);
        const showDocCol = showDocs || paged.some(r => { const d = r.unit.id ? docs[r.unit.id] : undefined; return !!d && d.learning.length + d.resources.length + d.assessments.length + d.pending.length > 0; });
        const heads = ["Code", "Unit", "Type", ...(showNeeds ? ["Needs first"] : []), ...(showDocCol ? ["Documents"] : []), ...HOUR_HEADS, "Status"];
        return <div className="mt-3 overflow-x-auto rounded-lg border border-background-200"><table className="w-full min-w-[960px] text-left text-sm">
        <thead className="bg-background-100"><tr className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{heads.map(x=><th key={x} className={"whitespace-nowrap px-3 py-2" + ((HOUR_HEADS as readonly string[]).includes(x) ? " text-right" : "")}>{x}</th>)}</tr></thead>
        <tbody>{paged.map(r=><tr key={r.course.id + ":" + r.index}
          className={"border-t border-background-200 hover:bg-background-100/60 " + (r.unit.isActive ? "" : "text-foreground-400")}>
          <td className="whitespace-nowrap px-3 py-2 font-semibold">{r.unit.code}</td>
          <td className="px-3 py-2"><button type="button" onClick={() => (embeddedCourseId ? unitPage(r) : open(r))} aria-label={`Open ${r.unit.code} ${r.unit.name}`}
            className="text-left font-medium text-primary-700 hover:underline focus:underline focus:outline-none">{r.unit.name}</button></td>
          <td className="whitespace-nowrap px-3 py-2"><span className="capitalize">{r.unit.unitType}</span>{r.unit.isActive && activeNeeded.has(r.unit.id ?? "") ? <span className="ml-1.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800" title="Another unit needs this one first, so it is taught earlier">Prerequisite</span> : null}</td>
          {showNeeds ? <td className="px-3 py-2 text-xs">{r.unit.id && needs[r.unit.id]?.length ? <span className="block max-w-xs space-y-0.5">{needs[r.unit.id].map(n => <span key={n.id} className="block"><b className="text-amber-800">{n.code}</b> <span className="text-foreground-600">{r.course && details.find(d => d.course.id === r.course.id)?.units.find(u => u.id === n.id)?.name}</span></span>)}</span> : <span className="text-foreground-400">—</span>}</td> : null}
          {showDocCol ? <td className="px-3 py-2 text-xs">{documentSummary(r)}</td> : null}
          {(() => { const h = hoursOf(r.unit); const num = "whitespace-nowrap px-3 py-2 text-right tabular-nums";
            const editable = canEdit && !!selectedCourse && !!r.unit.id && r.unit.isActive;
            const e = editable ? editedHours(r.unit) : h;
            const changed = !!(r.unit.id && hourEdits[r.unit.id]);
            const wrong = editable && changed && !!e && hourRowBad(e);
            const stop = { onClick: (ev: React.MouseEvent) => ev.stopPropagation(), onKeyDown: (ev: React.KeyboardEvent) => ev.stopPropagation() };
            const input = (value: number, label: string, onValue: (n: number) => void, main = false) => <input inputMode="numeric" aria-label={`${r.unit.code} ${label}`} {...stop}
              value={value || (main ? "" : 0)} onChange={ev => onValue(ev.target.value.trim() === "" ? 0 : Math.max(0, Math.round(Number(ev.target.value) || 0)))}
              className={"w-16 rounded-md bg-background-50 px-2 py-1 text-right text-sm " + (main ? "border-2 border-primary-300 font-semibold" : "border border-background-300") + (wrong ? " border-red-400" : "")} />;
            return <>
              <td className={num + " text-foreground-500"}>{r.unit.nominalHours ?? "—"}</td>
              <td className={num}>{editable && e ? <RtoHoursSelect label={`${r.unit.code} Your RTO hours`} value={e.slitHours} onValue={n => editHours(r.unit, suggestHours(n))} />
                : h ? <span className={h.confirmed ? "font-semibold" : "italic text-foreground-500"} title={h.confirmed ? "Accepted" : "Suggested, not accepted yet"}>{h.slitHours}</span> : "—"}</td>
              {HOUR_PARTS.map(([key, label]) => <td key={key} className={num}>{editable && e ? input(e[key], label.replace(/ hrs$/i, ""), n => editPart(r.unit, key, n)) : h ? h[key] : "—"}</td>)}
              <td className={num + (wrong ? " font-semibold text-red-700" : " text-foreground-700")}>{wrong && e ? (e.slitHours <= 0 ? "Enter hours" : `${e.theoryHours + e.practicalHours + e.assessmentHours} of ${e.slitHours}`) : e && e.slitHours ? weeksForHours(e.slitHours) : "—"}</td>
            </>; })()}
          <td className="px-3 py-2"><span className={"rounded-full px-2 py-0.5 text-xs font-semibold " + (r.unit.isActive ? "bg-green-100 text-green-800" : "bg-background-200 text-foreground-600")}>{r.unit.isActive ? "Active" : "Inactive"}</span></td>
        </tr>)}</tbody></table>
        {pendingHours.length ? <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-primary-200 bg-primary-50 px-3 py-2.5">
          <span className="text-sm text-foreground-800"><b>{pendingHours.length}</b> unit{pendingHours.length === 1 ? "" : "s"} changed{hourSaveError ? <span className="ml-2 font-semibold text-red-700">{hourSaveError}</span> : null}</span>
          <span className="flex gap-2">
            <button type="button" disabled={hourSaving} onClick={() => { setHourEdits({}); setHourSaveError(""); }} className="rounded-lg border border-background-300 bg-background-50 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50">Cancel</button>
            <button type="button" disabled={hourSaving} onClick={() => void saveTypedHours()} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{hourSaving ? "Saving…" : "Save hours"}</button>
          </span>
        </div> : null}
        {loading ? <LoadingState variant="table" rows={6} columns={5} label="Loading units" /> : !filtered.length ? <p className="py-10 text-center text-sm text-foreground-500">{rows.some(r => r.course.id === courseId) ? "No matching units." : "No units yet. Use Add units to pick them from Training.gov.au."}</p> : null}
      </div>; })()}
      {pageCount > 1 ? <div className="mt-3 flex items-center justify-between text-xs text-foreground-500">
        <span>{((currentPage-1)*PAGE+1) + "–" + Math.min(currentPage*PAGE,filtered.length) + " of " + filtered.length}</span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={currentPage===1} onClick={()=>setPage(p=>p-1)} className="rounded-lg border border-background-300 px-2.5 py-1 disabled:opacity-40" aria-label="Previous page">‹</button>
          <span>{currentPage} / {pageCount}</span>
          <button type="button" disabled={currentPage===pageCount} onClick={()=>setPage(p=>p+1)} className="rounded-lg border border-background-300 px-2.5 py-1 disabled:opacity-40" aria-label="Next page">›</button>
        </div>
      </div> : null}
      </>}
    </section>
    {(selected || adding) && draft && <section aria-label="Unit" className="min-w-0 rounded-2xl border border-background-200 bg-background-50 shadow-sm">
      {unitPanel}
    </section>}
  </div>;
}
