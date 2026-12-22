import { useDataChanged } from "@/lib/liveData";
import PdfPages from "@/components/signing/PdfPages";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Completion } from "@/pages/CertificatePage";
import { documentPdfBlob, downloadDocument, verifyCodeOf, verifyUrlFor } from "@/lib/certificateIssue";
import Drawer from "@/components/ui/Drawer";
import { categoryLabels, downloadResource, listResources, splitCategoryTitle, type Category, type Resource } from "@/pages/admin/lib/bulkResources";
import { supabase } from "@/pages/admin/lib/supabase";
import { SectionTabs } from "@/pages/admin/components/ui";
import { PageHeading, PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import StudyProgress, { type ProgressCourse } from "@/pages/admin/components/StudyProgress";
import StudentPracticePage from "@/pages/agency/practice/page";
import AiTutor from "./AiTutor";
import MyAttendance from "./MyAttendance";
import { RateBadge } from "@/pages/admin/lms/AttendanceSummary";
import type { AttendanceCounts } from "@/pages/admin/lms/attendanceRate";
import { isMissingDbObject } from "@/lib/dbErrors";

type Item = { id: string; kind: "text" | "link" | "video" | "file"; title: string; body: string; url: string | null; path: string | null; fileName: string | null; sizeBytes: number | null };
type Unit = { unitId: string; code: string; name: string; startDate: string | null; endDate: string | null; items: Item[] };
type Course = { enrolmentId: string; status: string; batchName: string; courseName: string; courseCode: string; intakeStart: string | null; startDate?: string | null; attendance: AttendanceCounts; units: Unit[] };

const KIND_ICON: Record<Item["kind"], string> = { text: "ri-file-text-line", link: "ri-links-line", video: "ri-video-line", file: "ri-attachment-2-line" };
const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "");
const size = (n: number | null) => (!n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// MY-LEARNING-TABS (owner, 2026-12-04: "My learning should have Practice, Assessment, Progress and Self Assessment, coming from Units"): the
// unit resources in the categories staff use in LMS › Units (Learning Materials, Assessments, Self-Assessment; Assessor Resources are never
// shown to students), plus Practice and Progress. A unit file's category is the "Label:" at the start of its title (as in Units).
// rule-policy: technical my-learning-tabs 2026-12-04 owner (MY-LEARNING-TABS): the student's learning tabs; fixed layout, no configurable value.
type Tab = "learning" | "assessment" | "self_assessment" | "practice" | "progress";
const TABS: { id: Tab; label: string; icon: string }[] = [
  // LEARNING-SIDE-TUTOR (owner, 2026-12-04: "Practice should come next to Learning materials")
  { id: "learning", label: categoryLabels.learning, icon: "ri-book-open-line" },
  { id: "practice", label: "Practice", icon: "ri-focus-3-line" },
  { id: "assessment", label: categoryLabels.assessment, icon: "ri-clipboard-line" },
  { id: "self_assessment", label: categoryLabels.self_assessment, icon: "ri-list-check-3" },
  { id: "progress", label: "Progress", icon: "ri-line-chart-line" },
];
const EMPTY: Record<Category, string> = {
  learning: "Your trainer has not added learning materials for this unit yet.",
  assessment: "No assessment documents for this unit yet.",
  self_assessment: "No self-assessment for this unit yet.",
  assessor: "",
};
/** A unit item's category: files carry it in their title ("Assessments: Task 1"); notes, links and videos are learning materials. */
const itemCategory = (it: Item) => (it.kind === "file" ? splitCategoryTitle(it.title) : { category: "learning" as Category, title: it.title });

/** Student portal > My learning: each enrolled course's units with what staff share with students, by category; Practice; Progress. */
export default function StudentLearningPage() {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [error, setError] = useState("");
  const [imports, setImports] = useState<Record<string, Resource[]>>({});
  const [open, setOpen] = useState<string | null>(null);
  // From Practice › Learn: open this unit's materials and name the topic being revised.
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.some((t) => t.id === params.get("tab")) ? (params.get("tab") as Tab) : "learning";
  const category = (tab === "learning" || tab === "assessment" || tab === "self_assessment") ? tab : null;
  const wantUnit = params.get("unit");
  const wantTopic = params.get("topic");
  const setTab = (id: string) => { const unit = params.get("unit"); setParams({ ...(id !== "learning" ? { tab: id } : {}), ...(unit ? { unit } : {}) }); };
  useEffect(() => {
    if (!wantUnit || !courses) return;
    const course = courses.find((c) => c.units.some((u) => u.unitId === wantUnit));
    if (!course) return;
    const key = `${course.enrolmentId}:${wantUnit}`;
    setOpen(key);
    window.setTimeout(() => document.getElementById(`unit-${wantUnit}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }, [wantUnit, courses]);
  const [certs, setCerts] = useState<Completion[]>([]);
  const [progress, setProgress] = useState<ProgressCourse[] | null>(null);
  useEffect(() => { void supabase.rpc("student_my_progress").then(({ data }) => setProgress((data ?? []) as ProgressCourse[])); }, []);
  const [certBusy, setCertBusy] = useState("");
  const [certNote, setCertNote] = useState("");
  // CERT-PORTAL-PREVIEW (owner 2026-12-22: "Add a certificate design preview on the student portal"): the student sees their official
  // certificate and record of results in a drawer (the stored official copy, exactly as issued), with Download and Share there too.
  const [preview, setPreview] = useState<{ c: Completion; url: string } | null>(null);
  const openPreview = (c: Completion) => {
    setCertBusy(`p-${c.id}`); setCertNote("");
    documentPdfBlob(c).then((b) => setPreview({ c, url: URL.createObjectURL(b) }), (e) => setCertNote(e instanceof Error ? e.message : "The certificate could not be shown.")).finally(() => setCertBusy(""));
  };
  const closePreview = () => { if (preview) URL.revokeObjectURL(preview.url); setPreview(null); };
  useEffect(() => { void supabase.rpc("my_course_completions").then(({ data }) => setCerts((data ?? []) as Completion[])); }, []);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("student_my_learning");
    if (e) { setError(e.message); return; }
    setError("");
    const list = ((data as { courses?: Course[] } | null)?.courses ?? []);
    setCourses(list);
    const today = new Date().toISOString().slice(0, 10);
    const current = list[0]?.units.find((u) => u.startDate && u.endDate && u.startDate <= today && today <= u.endDate) ?? list[0]?.units[0];
    if (current) setOpen((o) => o ?? `${list[0].enrolmentId}:${current.unitId}`);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  // UNIT-UPLOADS (owner, 2026-12-04: unit rows showed "0" and "0+ learning materials"): the published resources of every unit are read
  // once, so each row counts the same way from the start (its own items + its published resources), not only the unit that is open.
  useEffect(() => {
    if (!courses) return;
    let active = true;
    const unitIds = courses.flatMap(c => c.units.map(u => u.unitId));
    const group = (rows: Resource[]) => Object.fromEntries(unitIds.map(id => [id, rows.filter(r => r.unit_id === id && r.published_at && r.audience === "student_staff" && r.category !== "assessor")]));
    void listResources(null).then(rows => { if (active) setImports(group(rows)); }).catch(e => {
      if (!active) return;
      setImports(group([]));
      if (!isMissingDbObject((e as Error)?.cause ?? e, "lms_bulk_resources")) setError("Published resources could not be loaded.");
    });
    return () => { active = false; };
  }, [courses]);

  // LEARNING-SIDE-TUTOR (owner, 2026-12-04: "the student can see the uploaded PDF for that unit"): a PDF opens on the page, others in a new tab
  const [viewing, setViewing] = useState<{ id: string; url: string } | null>(null);
  const viewFile = async (item: Item) => {
    if (!item.path) return;
    if (viewing?.id === item.id) { setViewing(null); return; }
    const { data, error: e } = await supabase.storage.from("unit-content").createSignedUrl(item.path, 600);
    if (e || !data?.signedUrl) { setError("This file could not be opened. Please try again."); return; }
    setViewing({ id: item.id, url: data.signedUrl });
  };
  const isPdf = (item: Item) => (item.fileName ?? "").toLowerCase().endsWith(".pdf");
  // rule-policy: technical learning-side-tutor 2026-12-04 owner (LEARNING-SIDE-TUTOR): layout and tab order only; no configurable value.
  const openUnit = open ? (courses ?? []).flatMap((c) => c.units.map((u) => ({ key: `${c.enrolmentId}:${u.unitId}`, u }))).find((x) => x.key === open)?.u ?? null : null;
  const openFile = async (item: Item) => {
    if (!item.path) return;
    const win = window.open("", "_blank");
    const { data, error: e } = await supabase.storage.from("unit-content").createSignedUrl(item.path, 300);
    if (e || !data?.signedUrl) { win?.close(); setError("This file could not be opened. Please try again."); return; }
    if (win) { win.opener = null; win.location.href = data.signedUrl; } else window.location.href = data.signedUrl;
  };
  const itemsOf = (u: Unit, cat: Category) => u.items.map((it) => ({ it, ...itemCategory(it) })).filter((x) => x.category === cat);
  const importsOf = (u: Unit, cat: Category) => (imports[u.unitId] ?? []).filter((r) => r.category === cat);

  return (
    <div>
      <PageHeading eyebrow="Learning" title="My learning" description="Your units' learning materials, assessment documents and self-assessments, practice questions and your progress." />
      <div className="mt-4"><SectionTabs tabs={TABS} active={tab} onChange={setTab} /></div>
      {error ? <div className="mt-4"><PortalError message={error} onRetry={() => void load()} /></div> : null}
      {tab === "practice" ? <StudentPracticePage embedded />
        : tab === "progress" ? <div className="space-y-6" data-testid="my-learning-progress">
          <MyAttendance />
          <section className="rounded-card border border-background-200 bg-background-50 p-4">
            <h2 className="font-heading text-base font-semibold text-foreground-950">My progress</h2>
            <p className="mb-3 text-sm text-foreground-600">How much of your course you have finished and what is left.</p>
            {progress === null ? <PortalLoading label="Loading your progress…" /> : progress.length ? <StudyProgress courses={progress} /> : <p className="text-sm text-foreground-600">No units yet.</p>}
          </section>
          {certs.length ? (
            <section className="rounded-card border border-green-200 bg-green-50 p-4">
              <h2 className="font-heading text-base font-semibold text-green-900">My certificates</h2>
              {/* CERT-OFFICIAL-COPY / CERT-VERIFY (owner 2026-12-22): download the official PDF and share the public verify link (e.g. with an employer). */}
              <ul className="mt-2 space-y-2 text-sm">{certs.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link to={`/certificate/${c.id}`} target="_blank" className="font-semibold text-green-800 underline">{c.kind === "certificate" ? "Certificate" : "Statement of attainment"}: {c.courseCode} {c.courseName}</Link>
                  <span className="text-green-900">No. {c.certificateNo}</span>
                  {c.revokedAt ? <span className="font-semibold text-red-700">Revoked</span> : <>
                    <button type="button" disabled={!!certBusy} data-testid="portal-certificate-preview" className="rounded-md bg-green-700 px-2 py-0.5 text-xs font-semibold text-white disabled:opacity-50"
                      onClick={() => openPreview(c)}>{certBusy === `p-${c.id}` ? "Opening…" : "Preview"}</button>
                    <button type="button" disabled={!!certBusy} className="rounded-md border border-green-700 px-2 py-0.5 text-xs font-semibold text-green-900 disabled:opacity-50"
                      onClick={() => { setCertBusy(c.id); setCertNote(""); downloadDocument(c).catch((e) => setCertNote(e instanceof Error ? e.message : "The PDF could not be downloaded.")).finally(() => setCertBusy("")); }}>{certBusy === c.id ? "Downloading…" : "Download PDF"}</button>
                    <button type="button" disabled={!!certBusy} className="rounded-md border border-green-700 px-2 py-0.5 text-xs font-semibold text-green-900 disabled:opacity-50"
                      onClick={() => { void verifyCodeOf(c.id).then(async (code) => { if (!code) return; await navigator.clipboard.writeText(verifyUrlFor(code)).catch(() => undefined); setCertNote(`Share this link so anyone can check your ${c.kind === "certificate" ? "certificate" : "statement"}: ${verifyUrlFor(code)}`); }, () => setCertNote("The link could not be made.")); }}>Copy share link</button>
                  </>}
                </li>
              ))}</ul>
              {/* // rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): part of the rule recorded in fixedRules.ts; no configurable value. */}
              {certNote ? <p role="status" className="mt-2 break-all text-xs text-green-900">{certNote}</p> : null}
              {preview ? <Drawer title={`${preview.c.kind === "certificate" ? "Certificate" : "Statement of attainment"} · ${preview.c.courseCode}`} onClose={closePreview} width="full" testId="portal-certificate-drawer"
                actions={<button type="button" className="rounded-md bg-green-700 px-3 py-1.5 text-sm font-semibold text-white" onClick={() => { void downloadDocument(preview.c).catch(() => undefined); }}>Download PDF</button>}>
                <p className="mb-2 text-sm text-foreground-600">Your {preview.c.kind === "certificate" ? "certificate and record of results" : "statement of attainment"}, exactly as issued. No. {preview.c.certificateNo}.</p>
                {/* // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value. */}
                <div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={preview.url} maxWidth={900} /></div>
              </Drawer> : null}
            </section>
          ) : null}
        </div>
        : category ? <>
          {courses === null && !error ? <PortalLoading label="Loading your courses…" /> : null}
          {courses && !courses.length ? <PortalEmpty icon="ri-book-open-line" title="No course yet" message="Once you are enrolled in a class, your units and learning materials appear here." /> : null}
          {category === "assessment" ? <p className="mb-4 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-foreground-800">
            <i className="ri-information-line mr-1 text-primary-700" aria-hidden="true" />These are the documents for your units&rsquo; assessments. You fill in and submit an assessment in <Link to="/agency/assessments" className="font-semibold text-primary-700 underline">My assessments</Link>.</p> : null}
          {/* // rule-policy: technical learning-side-tutor 2026-12-04 owner (LEARNING-SIDE-TUTOR): layout and tab order only; no configurable value. */}
          <div className={category === "learning" ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]" : ""}>
          <div className="space-y-6">
            {(courses ?? []).map((c) => (
              <section key={c.enrolmentId} className="rounded-card border border-background-200 bg-background-50">
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-background-200 p-4">
                  <div className="min-w-0">
                    <h2 className="font-heading text-lg font-semibold text-foreground-950">{c.courseName}</h2>
                    {/* // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): uploader display and checks; sizes from Business Rules, no new value. */}
                    <p className="text-xs text-foreground-600">{[c.courseCode, `Class ${c.batchName}`, (c.startDate ?? c.intakeStart) ? `Started ${fmt(c.startDate ?? c.intakeStart)}` : "", c.status !== "active" ? c.status : ""].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="text-right text-xs text-foreground-600">
                    <p className="mb-1 font-semibold text-foreground-800">My attendance</p>
                    <RateBadge counts={c.attendance} />
                    {c.attendance.classes ? <p className="mt-1">{c.attendance.present + c.attendance.late} of {c.attendance.classes - c.attendance.excused} classes</p> : null}
                  </div>
                </header>
                {!c.units.length ? <p className="p-4 text-sm text-foreground-500">No units have been set up for this class yet.</p> : (
                  <ul className="divide-y divide-background-200">
                    {c.units.map((u) => {
                      const key = `${c.enrolmentId}:${u.unitId}`;
                      const isOpen = open === key;
                      const items = itemsOf(u, category);
                      const files = importsOf(u, category);
                      const loaded = Boolean(imports[u.unitId]);
                      return (
                        <li key={key} id={`unit-${u.unitId}`} className={wantUnit === u.unitId ? "bg-primary-50/50" : undefined}>
                          <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}
                            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-background-100">
                            <span className="min-w-0">
                              <span className="block font-semibold text-foreground-950">{u.code ? `${u.code} ` : ""}{u.name}</span>
                              <span className="block text-xs text-foreground-500">{u.startDate ? `${fmt(u.startDate)} – ${fmt(u.endDate)} · ` : ""}{loaded ? `${items.length + files.length} ${categoryLabels[category].toLowerCase()}` : "Counting…"}</span>
                            </span>
                            <i className={isOpen ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" />
                          </button>
                          {isOpen ? (
                            <div className="space-y-3 px-4 pb-4">
                              {category === "learning" ? <>
                                {wantUnit === u.unitId && wantTopic ? <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-foreground-800">
                                  <i className="ri-lightbulb-line mr-1 text-primary-700" aria-hidden="true" />Revising <b>{wantTopic}</b>: read the materials below, then go back to practise.</p> : null}
                                <Link className="inline-flex items-center gap-1 rounded-md border border-primary-200 px-3 py-1.5 text-sm font-semibold text-primary-800 dark:text-primary-300"
                                  to={`/agency/learning?tab=practice&unit=${encodeURIComponent(u.unitId)}`}><i className="ri-focus-3-line" aria-hidden="true" />Practise this unit</Link>
                              </> : null}
                              {files.map(resource => <div key={resource.id} className="rounded-lg border border-background-200 bg-white p-3">
                                <p className="font-semibold text-foreground-900"><i className="ri-attachment-2-line mr-1" aria-hidden="true" />{resource.title}</p>
                                <button type="button" className="mt-2 text-sm font-semibold text-primary-700 underline"
                                  onClick={() => void downloadResource(resource.path, resource.name).catch(() => setError("This file could not be opened."))}>Open {resource.name}</button>
                              </div>)}
                              {items.map(({ it, title }) => (
                                <div key={it.id} className="rounded-lg border border-background-200 bg-white p-3">
                                  <p className="flex items-center gap-2 font-semibold text-foreground-900"><i className={KIND_ICON[it.kind]} aria-hidden="true" />{title}</p>
                                  {it.body ? <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-700">{it.body}</p> : null}
                                  {/* // rule-policy: technical learning-side-tutor 2026-12-04 owner (LEARNING-SIDE-TUTOR): layout and tab order only; no configurable value. */}
                                  {it.kind === "file" && it.path && isPdf(it) ? <button type="button" onClick={() => void viewFile(it)} data-testid="learning-view-pdf"
                                    className="mr-4 mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline"><i className={viewing?.id === it.id ? "ri-eye-off-line" : "ri-eye-line"} aria-hidden="true" />{viewing?.id === it.id ? "Hide" : "Read it here"}</button> : null}
                                  {it.kind === "file" && it.path ? (
                                    <button type="button" onClick={() => void openFile(it)} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline">
                                      <i className="ri-download-2-line" aria-hidden="true" />Open {it.fileName ?? "file"}{it.sizeBytes ? ` (${size(it.sizeBytes)})` : ""}
                                    </button>
                                  ) : null}
                                  {viewing?.id === it.id ? <iframe title={it.fileName ?? it.title} src={viewing.url} className="mt-3 h-[70vh] w-full rounded-md border border-background-200" /> : null}
                                  {(it.kind === "link" || it.kind === "video") && it.url ? (
                                    <a href={it.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline">
                                      <i className={it.kind === "video" ? "ri-play-circle-line" : "ri-external-link-line"} aria-hidden="true" />{it.kind === "video" ? "Watch video" : "Open link"}
                                    </a>
                                  ) : null}
                                </div>
                              ))}
                              {loaded && !items.length && !files.length ? <p className="text-sm text-foreground-500">{EMPTY[category]}</p> : null}
                              {!loaded ? <PortalLoading label="Loading…" /> : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          </div>
          {/* // rule-policy: technical learning-side-tutor 2026-12-04 owner (LEARNING-SIDE-TUTOR): layout and tab order only; no configurable value. */}
          {/* LEARNING-SIDE-TUTOR (owner, 2026-12-04: "learn by chatbot in the right-hand window, with 5 default questions for that unit from its PDF") */}
          {category === "learning" && openUnit ? <aside className="lg:sticky lg:top-4" data-testid="learning-side-tutor">
            <AiTutor key={openUnit.unitId} unitId={openUnit.unitId} unitName={`${openUnit.code ?? ""} ${openUnit.name}`.trim()} topic={wantUnit === openUnit.unitId ? wantTopic : null} />
          </aside> : null}
          </div>
        </> : null}
    </div>
  );
}
