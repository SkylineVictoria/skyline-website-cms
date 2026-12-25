// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): the pieces every Student Support drawer shares, in the look and motion of the HR pages.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): screen layout; the rules are in the database and on All rules.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, FILE, HEAD } from "@/components/hr/HrUi";
import { Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { openTicketFile, supportAttachmentCount, type TicketAttachment } from "@/lib/supportTickets";
import { AREAS, AREA_LABEL, PRIORITY_WORD, STATUS_WORD, caseStaff, dayText, problem, timeText, type CaseFields, type CaseMessage, type CaseOptions, type CaseStatus, type Person, type Priority, type SupportArea } from "@/lib/studentSupport";

const TONE: Record<CaseStatus, "accent" | "warn" | "primary" | "success"> = { new: "accent", in_progress: "accent", follow_up_due: "primary", closed: "success" };
export const StatusChip = ({ status }: { status: CaseStatus }) => <Badge tone={TONE[status]}>{STATUS_WORD[status]}</Badge>;

export function Section({ title, action, children, testId }: { title: string; action?: ReactNode; children: ReactNode; testId?: string }) {
  return <section className="border-t border-background-200 py-4 first:border-t-0 first:pt-0" data-testid={testId}><div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-2"><h3 className={HEAD}>{title}</h3>{action}</div>{children}</section>;
}
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">{rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => <div key={k} className="flex min-w-0 gap-3"><dt className="w-28 shrink-0 text-foreground-600">{k}</dt><dd className="min-w-0 break-words text-foreground-950">{v}</dd></div>)}</dl>;
}
export function Files({ files, onError }: { files: TicketAttachment[]; onError: (text: string) => void }) {
  if (!files.length) return null;
  return <ul className="mt-2 flex flex-wrap gap-1.5">{files.map((a) => <li key={a.path}><button type="button" onClick={() => openTicketFile(a.path).catch((e: unknown) => onError(problem(e)))}
    className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border border-background-300 px-2 py-1 text-xs text-foreground-800 transition-colors hover:bg-background-100"><i className="ri-attachment-2" aria-hidden="true" /><span className="truncate">{a.name}</span></button></li>)}</ul>;
}
/** The words of a request, oldest first. */
export function Messages({ items, onError }: { items: CaseMessage[]; onError: (text: string) => void }) {
  return <ol className="space-y-3">{items.filter((m) => m.kind !== "event").map((m) => <li key={m.id} className={`border-l-2 pl-3 text-sm ${m.fromStaff ? "border-background-300" : "border-foreground-500"}`}>
    <p className="text-xs text-foreground-600"><b className="font-semibold text-foreground-900">{m.by}</b> · {m.internal ? "Internal note" : m.fromStaff ? "Staff" : "Student"} · {timeText(m.at)}</p>
    <p className="mt-0.5 whitespace-pre-wrap break-words text-foreground-900">{m.body}</p><Files files={m.attachments} onError={onError} /></li>)}</ol>;
}
export function FilePick({ files, onChange, label = "Files (optional)" }: { files: File[]; onChange: (f: File[]) => void; label?: string }) {
  const [cap, setCap] = useState<number | null>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => { void supportAttachmentCount().then(setCap).catch(() => setCap(null)); }, []);
  useEffect(() => { if (!files.length && input.current) input.current.value = ""; }, [files]);
  return <Field label={label} hint={cap === null ? undefined : `Up to ${cap} files: PDF, picture, Word, Excel or text`}><input ref={input} type="file" multiple disabled={!cap} className={FILE} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.doc,.docx,.xls,.xlsx" onChange={(e) => onChange(Array.from(e.target.files ?? []))} data-testid="support-files" /></Field>;
}
export function Tick({ checked, onChange, label, hint, disabled, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean; testId?: string }) {
  return <label className={`flex items-start gap-2 text-sm ${disabled ? "text-foreground-500" : "cursor-pointer text-foreground-900"}`}><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
    <span>{label}{hint ? <span className="block text-xs text-foreground-600">{hint}</span> : null}</span></label>;
}
/** Academic, Financial Plan, or both. */
export function AreaPick({ value, onChange }: { value: SupportArea[]; onChange: (v: SupportArea[]) => void }) {
  return <fieldset><legend className="mb-1.5 text-label font-medium text-foreground-800">What is it about? Choose one or both.</legend><div className="flex flex-wrap gap-2">{AREAS.map((a) => { const on = value.includes(a);
    return <label key={a} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors duration-200 ${on ? "border-primary-300 bg-primary-100 text-primary-900" : "border-background-300 text-foreground-800 hover:bg-background-100"}`}>
      <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== a) : AREAS.filter((x) => x === a || value.includes(x)))} data-testid={`support-area-${a}`} />{AREA_LABEL[a]}</label>; })}</div></fieldset>;
}

/** The fields of a case; what the student does not have is left out. */
export function CaseFieldsForm({ value: v, onChange, options, today }: { value: CaseFields; onChange: (v: CaseFields) => void; options: CaseOptions; today: string }) {
  const [staff, setStaff] = useState<Person[]>([]);
  useEffect(() => { void caseStaff().then(setStaff).catch(() => setStaff([])); }, []);
  const set = <K extends keyof CaseFields>(k: K) => (e: { target: { value: string } }) => onChange({ ...v, [k]: e.target.value as CaseFields[K] });
  return <div className="space-y-4">
    <AreaPick value={v.areas} onChange={(areas) => onChange({ ...v, areas })} />
    <Field label="Support need" required><TextArea rows={4} maxLength={4000} value={v.need} onChange={set("need")} placeholder="What does the student need help with?" data-testid="case-need" /></Field>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Assigned to"><Select value={v.assignedTo} onChange={set("assignedTo")} data-testid="case-assigned"><option value="">Nobody yet</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.name}{staff.filter((x) => x.name === p.name).length > 1 ? ` (${p.email})` : ""}</option>)}</Select></Field>
      <Field label="Priority"><Select value={v.priority} onChange={set("priority")} data-testid="case-priority">{(Object.keys(PRIORITY_WORD) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_WORD[p]}</option>)}</Select></Field>
      <Field label="Date raised"><TextInput type="date" max={today} value={v.raisedOn} onChange={set("raisedOn")} data-testid="case-raised-on" /></Field>
      <Field label="Follow-up date (optional)"><TextInput type="date" min={v.raisedOn} value={v.followUpOn} onChange={set("followUpOn")} data-testid="case-follow-up" /></Field>
      {options.enrolments.length ? <Field label="Course and Qualification"><Select value={v.enrolmentId} onChange={set("enrolmentId")} data-testid="case-enrolment"><option value="">Not about one course</option>{options.enrolments.map((e) => <option key={e.id} value={e.id}>{[e.courseCode, e.course].filter(Boolean).join(" ")} ({e.status}{e.start ? `, starts ${dayText(e.start)}` : ""})</option>)}</Select></Field> : null}
      {v.areas.includes("financial") ? options.plans.length ? <Field label="Payment plan" hint="A link only: the plan is changed in Finance, with its own approvals."><Select value={v.paymentPlanId} onChange={set("paymentPlanId")} data-testid="case-plan"><option value="">No payment plan</option>{options.plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.status.replace(/_/g, " ")})</option>)}</Select></Field>
        : <p className="self-end pb-2 text-xs text-foreground-600">This student has no payment plan to link yet.</p> : null}
      {options.wellbeing.length ? <Field label="Wellbeing record (optional)"><Select value={v.wellbeingId} onChange={set("wellbeingId")}><option value="">None</option>{options.wellbeing.map((w) => <option key={w.id} value={w.id}>{dayText(w.on)}, {w.kind.replace(/_/g, " ")} ({w.status})</option>)}</Select></Field> : null}
      {options.complaints.length ? <Field label="Complaint or appeal (optional)"><Select value={v.complianceCaseId} onChange={set("complianceCaseId")}><option value="">None</option>{options.complaints.map((w) => <option key={w.id} value={w.id}>{w.kind === "appeal" ? "Appeal" : "Complaint"}, {dayText(w.on)}: {w.summary.slice(0, 60)}</option>)}</Select></Field> : null}
    </div>
  </div>;
}
