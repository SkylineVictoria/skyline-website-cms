// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): Compliance › Registers › Student support: the requests that wait for staff, the cases with their filters, and the exports.
// Everything opens in a drawer over the list (?open=support:<case> | support:new | support:request:<ticket>).
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): screen layout; the rules are in the database and on All rules.
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import HrTable, { type HrColumn } from "@/components/hr/HrTable";
import { ALERT, Badge, Choice, LINK, Pop, Saved, Toolbar } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { AREAS, AREA_LABEL, PRIORITY_WORD, areasText, caseQueue, caseStaff, dayText, exportCases, listCases, melbourneToday, problem, registerWorkbook, saveFile, timeText, type CaseRow, type Filters, type Person, type WaitingRequest } from "@/lib/studentSupport";
import CaseDrawer from "./CaseDrawer";
import NewCase from "./NewCase";
import { StatusChip } from "./CaseParts";

const STATUS = [{ id: "open", label: "Open" }, { id: "follow_up_due", label: "Follow-up due" }, { id: "closed", label: "Closed" }, { id: "", label: "All" }];

export default function SupportRegister({ open, readOnly, onOpen, onSaved, onClose }: { open: string | null; readOnly: boolean; onOpen: (v: string) => void; onSaved: (v: string) => void; onClose: () => void }) {
  const [f, setF] = useState<Filters>({ status: "open" }), [q, setQ] = useState(""), late = useDeferredValue(q);
  const [rows, setRows] = useState<CaseRow[] | null>(null), [known, setKnown] = useState<CaseRow[]>([]), [waiting, setWaiting] = useState<WaitingRequest[]>([]), [staff, setStaff] = useState<Person[]>([]);
  const [error, setError] = useState(""), [saved, setSaved] = useState(""), [making, setMaking] = useState("");
  const [view, setView] = useState<"cases" | "waiting">("cases");
  const load = useCallback(async () => {
    try {
      const [list, queue] = await Promise.all([listCases({}), caseQueue()]);
      setKnown(list.cases); setWaiting(queue); setError("");
    } catch (e) { setError(problem(e, "The register could not be loaded.")); }
  }, []);
  const filters = useMemo<Filters>(() => ({ ...f, q: late.trim() || undefined }), [f, late]);
  const find = useCallback(async () => { try { setRows((await listCases(filters)).cases); } catch (e) { setError(problem(e, "The register could not be loaded.")); } }, [filters]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void find(); }, [find]);
  useEffect(() => { void caseStaff().then(setStaff).catch(() => undefined); }, []);
  const again = useCallback(() => { void load(); void find(); }, [load, find]);
  useDataChanged(again);
  // the choices are what the register holds
  const students = useMemo(() => [...new Map(known.map((c) => [c.studentId, `${c.student}${c.studentNumber ? ` (${c.studentNumber})` : ""}`])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [known]);
  const courses = useMemo(() => [...new Map(known.filter((c) => c.courseId).map((c) => [c.courseId as string, [c.courseCode, c.course].filter(Boolean).join(" ")])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [known]);
  const count = (k: string) => (k === "open" ? known.filter((c) => c.status !== "closed").length : k ? known.filter((c) => c.status === k).length : known.length);
  const more = [f.from || f.to, f.student, f.course, f.area, f.staff].filter(Boolean).length;
  const save = async (kind: "excel" | "pdf") => {
    setMaking(kind); setError("");
    try {
      const data = await exportCases(kind, filters), name = `Student Support Register ${melbourneToday()}`;
      if (kind === "excel") saveFile(await registerWorkbook(data, filters), `${name}.xlsx`);
      else { const { registerPdf } = await import("@/lib/studentSupportPdf"); saveFile(await registerPdf(data, filters), `${name}.pdf`); }
      setSaved(`${data.cases.length} case${data.cases.length === 1 ? "" : "s"} exported. The export is in the log.`);
    } catch (e) { setError(problem(e, "The export could not be made.")); } finally { setMaking(""); }
  };
  const columns: HrColumn<CaseRow>[] = [
    { key: "case", label: "Case", width: "w-32", sort: (c) => c.caseNo, cell: (c) => <button type="button" className={LINK} onClick={() => onOpen(`support:${c.id}`)} data-testid="support-row-open">{c.caseNo}</button> },
    { key: "student", label: "Student", sort: (c) => c.student, cell: (c) => <span className="block min-w-0"><span className="block truncate font-semibold text-foreground-950">{c.student}{c.newMessage ? <span className="ml-2 inline-block h-2 w-2 rounded-full bg-primary-600" title="New message" aria-label="New message" /> : null}</span><span className="block truncate text-xs text-foreground-600">{c.studentNumber ?? c.studentEmail ?? "No student number"}</span></span> },
    { key: "course", label: "Course", extra: true, width: "w-28", sort: (c) => c.courseCode, cell: (c) => <span className="block truncate" title={c.course ?? ""}>{c.courseCode ?? "—"}</span> },
    { key: "area", label: "Area", extra: true, sort: (c) => areasText(c.areas), cell: (c) => areasText(c.areas) },
    { key: "need", label: "Support need", extra: true, width: "w-[22%]", cell: (c) => <span className="line-clamp-2 text-sm" title={c.need}>{c.need}</span> },
    { key: "staff", label: "Staff member", sort: (c) => c.assignedName, cell: (c) => c.assignedName ?? <span className="text-foreground-500">Nobody yet</span> },
    { key: "status", label: "Status", width: "w-36", sort: (c) => ["follow_up_due", "new", "in_progress", "closed"].indexOf(c.status), cell: (c) => <span className="inline-flex flex-wrap items-center gap-1"><StatusChip status={c.status} />{c.status !== "closed" && (c.priority === "high" || c.priority === "urgent") ? <Badge tone="warn">{PRIORITY_WORD[c.priority]}</Badge> : null}</span> },
    { key: "date", label: "Follow-up", sort: (c) => c.followUpOn ?? c.closedOn, cell: (c) => (c.status === "closed" ? `Closed ${dayText(c.closedOn)}` : c.followUpOn ? dayText(c.followUpOn) : <span className="text-foreground-500">None set</span>) },
  ];
  const [, what, id] = (open ?? "").split(":"), request = what === "request" ? waiting.find((w) => w.ticketId === id) : undefined;
  const done = (caseId: string, text: string) => { setSaved(text); again(); if (caseId) onSaved(`support:${caseId}`); else onClose(); };
  const reason = readOnly ? "Switch view is read-only." : undefined;
  return <section data-testid="support-register">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <Choice tabs label="Student support" items={[{ id: "cases", label: "Cases" }, { id: "waiting", label: `To confirm${waiting.length ? ` ${waiting.length}` : ""}` }]} active={view} onPick={(v) => setView(v as "cases" | "waiting")} testId="support-view" />
      <Button size="sm" icon="ri-add-line" disabled={readOnly} title={reason} onClick={() => onOpen("support:new")} data-testid="support-raise">Raise a support need</Button></div>
    {error ? <div role="alert" className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${ALERT}`}>{error}<Button size="sm" variant="outline" onClick={again}>Try again</Button></div> : null}
    {view === "waiting" ? <div key="waiting" className="fade-in">{waiting.length ? <HrTable rows={waiting} rowKey={(w) => w.ticketId} onOpen={(w) => { if (!readOnly) onOpen(`support:request:${w.ticketId}`); }} rowTestId={() => "support-waiting-row"} columns={[
      { key: "student", label: "Student", sort: (w) => w.student, cell: (w) => <span className="block min-w-0"><b className="block truncate font-semibold">{w.student}</b><span className="block truncate text-xs text-foreground-600">{w.studentNumber ?? w.studentEmail}</span></span> },
      { key: "subject", label: "Request", cell: (w) => <span className="block min-w-0"><span className="block truncate">{w.subject}</span><span className="block text-xs text-foreground-600">{w.ref}{w.openCases ? ` · ${w.openCases} open case${w.openCases === 1 ? "" : "s"}` : ""}</span></span> },
      { key: "area", label: "Area", cell: (w) => areasText(w.areas) }, { key: "at", label: "Sent", sort: (w) => w.at, cell: (w) => timeText(w.at) },
      { key: "go", label: "Confirm", quiet: true, width: "w-28", cell: (w) => <Button size="sm" disabled={readOnly} title={reason} onClick={() => onOpen(`support:request:${w.ticketId}`)} data-testid="support-confirm">Confirm</Button> }]} />
      : <p className="rounded-card border border-background-200 bg-background-50 p-8 text-center text-sm text-foreground-600">No request is waiting. A student&apos;s Student Support request shows here until staff add it to a case.</p>}</div>
    : <div key="cases" className="fade-in">
      <Toolbar testId="support-toolbar"><Choice label="Status" items={STATUS.map((s) => ({ id: s.id, label: <>{s.label} <span className="tabular-nums text-foreground-600">{rows ? count(s.id) : ""}</span></> }))} active={f.status ?? ""} onPick={(status) => setF({ ...f, status })} testId="support-status" />
        <TextInput type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search case, student or need" aria-label="Search" className="!w-full sm:!w-60" data-testid="support-search" />
        <span className="ml-auto flex flex-wrap items-center gap-2"><Pop label="Filters" icon="ri-filter-3-line" count={more} align="right" testId="support-filters">
          <Field label="Raised from"><TextInput type="date" max={f.to} value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value })} data-testid="support-from" /></Field><Field label="Raised to"><TextInput type="date" min={f.from} value={f.to ?? ""} onChange={(e) => setF({ ...f, to: e.target.value })} data-testid="support-to" /></Field>
          <Field label="Student"><Select value={f.student ?? ""} onChange={(e) => setF({ ...f, student: e.target.value, studentName: students.find(([k]) => k === e.target.value)?.[1] })} data-testid="support-filter-student"><option value="">Every student</option>{students.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="Course"><Select value={f.course ?? ""} onChange={(e) => setF({ ...f, course: e.target.value, courseName: courses.find(([k]) => k === e.target.value)?.[1] })} data-testid="support-filter-course"><option value="">Every course</option>{courses.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="Area"><Select value={f.area ?? ""} onChange={(e) => setF({ ...f, area: e.target.value })} data-testid="support-filter-area"><option value="">Both areas</option>{AREAS.map((a) => <option key={a} value={a}>{AREA_LABEL[a]}</option>)}</Select></Field>
          <Field label="Staff member"><Select value={f.staff ?? ""} onChange={(e) => setF({ ...f, staff: e.target.value, staffName: staff.find((p) => p.id === e.target.value)?.name })} data-testid="support-filter-staff"><option value="">Everybody</option><option value="none">Nobody yet</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
          {more ? <Button size="sm" variant="outline" onClick={() => setF({ status: f.status })}>Clear filters</Button> : null}</Pop>
          <Pop label={making ? "Exporting…" : "Export"} icon="ri-download-2-line" align="right" testId="support-export"><p className="text-xs text-foreground-600">The cases shown now, with their support, outcome and history. Each export is written down.</p>
            <Button size="sm" variant="outline" icon="ri-file-excel-2-line" className="w-full" disabled={!!making || !rows?.length} onClick={() => void save("excel")} data-testid="support-export-excel">Excel</Button><Button size="sm" variant="outline" icon="ri-file-pdf-2-line" className="w-full" disabled={!!making || !rows?.length} onClick={() => void save("pdf")} data-testid="support-export-pdf">PDF</Button></Pop></span></Toolbar>
      {!rows ? (error ? null : <LoadingState variant="table" rows={6} label="Loading the register" />) : <HrTable rows={rows} columns={columns} rowKey={(c) => c.id} onOpen={(c) => onOpen(`support:${c.id}`)} rowTestId={() => "support-row"} selected={(c) => id === undefined && what === c.id}
        empty={known.length ? "No case matches" : "No support cases yet"} emptyIcon="ri-hand-heart-line" emptyText={known.length ? "Change the status or the filters." : "Confirm a student's request, or raise a support need yourself."} testId="support-table" />}</div>}
    {open === "support:new" ? <NewCase onClose={onClose} onDone={done} /> : request ? <NewCase key={request.ticketId} request={request} onClose={onClose} onDone={done} /> : what && what !== "new" && what !== "request" ? <CaseDrawer key={what} id={what} readOnly={readOnly} onClose={onClose} /> : null}
    <Saved text={saved} onDone={() => setSaved("")} testId="support-saved" />
  </section>;
}
