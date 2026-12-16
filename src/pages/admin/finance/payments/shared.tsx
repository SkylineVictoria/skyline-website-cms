// PAYMENT-CHARTS (owner 2026-12-09): the small pieces every Finance › Payments view shares: error and note boxes, the approval trail, an
// inline action with a comment, the money field, and the student / Qualification picker used to start a record.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): display of database values; the database enforces every rule.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { APPROVAL_STATUS, errorText, statusOf, when, type ApprovalStep, type RoleState, type Tone } from "./model";

export function ErrorBox({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">{text}</p> : null;
}
export function WarnBox({ children }: { children: ReactNode }) {
  return <div role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{children}</div>;
}
export function Pill({ label, tone }: { label: string; tone: Tone }) { return <Badge tone={tone}>{label}</Badge>; }
export function Empty({ text }: { text: string }) {
  return <p className="rounded-lg border border-dashed border-background-300 p-6 text-center text-sm text-foreground-600">{text}</p>;
}
export function ReadOnlyBanner({ roles }: { roles: RoleState }) {
  if (!roles.roles?.switchView) return null;
  return <WarnBox>Switch view is read-only: nobody approves, pays or changes finance records in Switch view. Go back to your own account to act.</WarnBox>;
}
/** A table frame like the other finance pages. */
export function Table({ head, children, min = "min-w-[900px]", testId }: { head: ReactNode[]; children: ReactNode; min?: string; testId?: string }) {
  return <div className="overflow-x-auto rounded-md border border-background-300"><table className={`w-full ${min} text-left text-sm`} data-testid={testId}>
    <thead className="bg-background-100 text-xs text-foreground-600"><tr>{head.map((h, i) => <th key={i} className="px-3 py-2">{h}</th>)}</tr></thead>
    <tbody>{children}</tbody></table></div>;
}
export const rowClass = "cursor-pointer border-t border-background-200 hover:bg-background-100";
export function Details({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">{items.map(([k, v]) => <div key={k}>
    <dt className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{k}</dt><dd className="mt-0.5 whitespace-pre-line text-foreground-900">{v ?? "—"}</dd></div>)}</dl>;
}
export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="space-y-2 rounded-lg border border-background-300 bg-background-50 p-4">
    <div className="flex flex-wrap items-center gap-2"><h3 className="flex-1 text-sm font-semibold text-foreground-900">{title}</h3>{actions}</div>{children}</section>;
}
/** The student's own record (its Fees & payments tab) opens in the record drawer over this screen. */
export function StudentLink({ id, name, number }: { id: string | null | undefined; name: string | null | undefined; number?: string | null }) {
  const label = <>{name || "—"}{number ? <span className="block text-xs text-foreground-500">{number}</span> : null}</>;
  return id ? <Link to={`/admin/students/${id}`} onClick={(e) => e.stopPropagation()} className="text-primary-700 hover:underline">{label}</Link> : label;
}

/** Every approval step of a subject, newest round first, with who decided, the role acted as and their comments. */
export function ApprovalTrail({ steps }: { steps: ApprovalStep[] | null | undefined }) {
  if (!steps?.length) return <p className="text-sm text-foreground-500">Not submitted for approval yet.</p>;
  return <ol className="space-y-2 text-sm" data-testid="approval-trail">{steps.map((a) => { const s = statusOf(APPROVAL_STATUS, a.status); return <li key={a.id} className="rounded border border-background-200 bg-white p-2">
    <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-foreground-500">Round {a.round} · step {a.step}</span><b>{a.roleLabel}</b><Pill label={s.label} tone={s.tone} /></div>
    <p className="mt-1 text-xs text-foreground-600">Asked by {a.requestedBy ?? "staff"} on {when(a.requestedAt)}{a.decidedAt ? ` · ${s.label.toLowerCase()} by ${a.decidedBy ?? "—"}${a.decidedRole ? ` (${a.decidedRole})` : ""} on ${when(a.decidedAt)}` : ""}</p>
    {a.comments ? <p className="mt-1 whitespace-pre-line text-foreground-800">“{a.comments}”</p> : null}
  </li>; })}</ol>;
}

/**
 * One action that needs (or may take) a written comment: the button opens a short form under it; Confirm runs it. `disabledWhy` explains
 * why the signed-in roles cannot do it (the button stays visible, disabled).
 */
export function CommentAction({ label, icon, variant = "outline", prompt, required = true, placeholder, disabledWhy, onRun, extra, testId }: {
  label: string; icon?: string; variant?: "primary" | "outline" | "danger"; prompt?: string; required?: boolean; placeholder?: string; disabledWhy?: string | null;
  onRun: (text: string) => Promise<unknown>; extra?: ReactNode; testId?: string;
}) {
  const [open, setOpen] = useState(false); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const run = async () => {
    setBusy(true); setError("");
    try { await onRun(text.trim()); setOpen(false); setText(""); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(false); }
  };
  if (!open) return <Button size="sm" variant={variant} icon={icon} disabled={Boolean(disabledWhy)} title={disabledWhy ?? undefined} onClick={() => setOpen(true)} data-testid={testId}>{label}</Button>;
  return <div className="w-full space-y-2 rounded-md border border-background-300 bg-white p-3">
    {extra}
    <Field label={prompt ?? (required ? "Comment (required)" : "Comment (optional)")}><TextArea rows={3} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} /></Field>
    <ErrorBox text={error} />
    <div className="flex gap-2"><Button size="sm" variant={variant === "outline" ? "primary" : variant} disabled={busy || (required && !text.trim())} onClick={() => void run()}>{busy ? "Working…" : `Confirm: ${label}`}</Button>
      <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setError(""); }}>Cancel</Button></div>
  </div>;
}

/** A button that runs at once and shows the database's message when it is refused. */
export function RunButton({ label, icon, variant = "outline", disabledWhy, onRun, testId }: { label: string; icon?: string; variant?: "primary" | "outline" | "danger";
  disabledWhy?: string | null; onRun: () => Promise<unknown>; testId?: string }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <span className="inline-flex flex-col gap-1">
    <Button size="sm" variant={variant} icon={icon} disabled={busy || Boolean(disabledWhy)} title={disabledWhy ?? undefined} data-testid={testId}
      onClick={() => { setBusy(true); setError(""); void onRun().catch((e) => setError(errorText(e, "That did not work."))).finally(() => setBusy(false)); }}>{busy ? "Working…" : label}</Button>
    {error ? <span role="alert" className="max-w-xs text-xs text-red-700">{error}</span> : null}
  </span>;
}

/** A button that asks "are you sure?" in place before it runs (delete a draft, cancel a request). */
export function ConfirmAction({ label, question, icon, disabledWhy, onRun, testId }: { label: string; question: string; icon?: string; disabledWhy?: string | null;
  onRun: () => Promise<unknown>; testId?: string }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  if (!open) return <Button size="sm" variant="outline" icon={icon} disabled={Boolean(disabledWhy)} title={disabledWhy ?? undefined} onClick={() => setOpen(true)} data-testid={testId}>{label}</Button>;
  return <div className="w-full space-y-2 rounded-md border border-background-300 bg-white p-3 text-sm"><p>{question}</p><ErrorBox text={error} />
    <div className="flex gap-2"><Button size="sm" variant="danger" disabled={busy} onClick={() => { setBusy(true); setError(""); void onRun().then(() => setOpen(false)).catch((e) => setError(errorText(e, "That did not work."))).finally(() => setBusy(false)); }}>{busy ? "Working…" : label}</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Keep it</Button></div></div>;
}

export function MoneyInput({ value, onChange, placeholder, testId }: { value: string; onChange: (v: string) => void; placeholder?: string; testId?: string }) {
  return <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-foreground-500">$</span>
    <TextInput inputMode="decimal" className="pl-7" value={value} placeholder={placeholder ?? "0.00"} onChange={(e) => onChange(e.target.value)} data-testid={testId} /></div>;
}

export interface PickerInvoice { id: string; number: string; kind: string | null; description: string | null; dueDate: string | null; totalCents: number; paidCents: number;
  creditedCents: number; balanceCents: number }
export interface PickedQualification { studentId: string; studentName: string; studentNumber: string | null; enrolmentId: string; courseCode: string | null; courseTitle: string | null;
  invoices: PickerInvoice[];
  /** REFUND-RULES-2: set (and enrolmentId empty) when an application with no Qualification was picked (withApplications only). */
  applicationId?: string | null }
interface PickerQualification { enrolmentId: string; courseId: string | null; courseCode: string | null; courseName: string | null; status: string | null; invoices: PickerInvoice[] }
interface PickerApplication { applicationId: string; reference: string | null; status: string | null; courseCode: string | null; courseName: string | null }
interface StudentHit { studentId: string; name: string | null; studentNumber: string | null; email: string | null; qualifications: PickerQualification[]; applications?: PickerApplication[] }

/** Finds a student (name, student number or email; finance_student_search, every finance role) and one of their Qualifications with its invoices. */
// REFUND-RULES-2 (owner 2026-12-16): the Qualifications are a list of choices (the picked one ticked), not a drop-down, so a picked
// Qualification never shows "Choose the Qualification" again; withApplications also offers applications with no Qualification.
export function QualificationPicker({ onPick, testId = "qualification-picker", withApplications = false }: { onPick: (q: PickedQualification | null) => void; testId?: string; withApplications?: boolean }) {
  const [q, setQ] = useState(""); const [hits, setHits] = useState<StudentHit[] | null>(null); const [student, setStudent] = useState<StudentHit | null>(null);
  const [enrolmentId, setEnrolmentId] = useState(""); const [error, setError] = useState("");
  useEffect(() => {
    const term = q.trim();
    if (student || term.length < 2) { setHits(null); return; }
    const t = setTimeout(() => {
      void supabase.rpc("finance_student_search", { p_q: term }).then(({ data, error: e }) => {
        if (e) { setError(e.message); setHits(null); } else { setError(""); setHits((data ?? []) as StudentHit[]); }
      });
    }, 300);
    return () => clearTimeout(t);
  }, [q, student]);
  const pick = (s: StudentHit, x: PickerQualification | undefined) => {
    setEnrolmentId(x?.enrolmentId ?? "");
    onPick(x ? { studentId: s.studentId, studentName: s.name ?? "", studentNumber: s.studentNumber, enrolmentId: x.enrolmentId, courseCode: x.courseCode, courseTitle: x.courseName,
      invoices: x.invoices ?? [] } : null);
  };
  const pickApplication = (s: StudentHit, a: PickerApplication) => {
    setEnrolmentId(`app:${a.applicationId}`);
    onPick({ studentId: s.studentId, studentName: s.name ?? "", studentNumber: s.studentNumber, enrolmentId: "", applicationId: a.applicationId, courseCode: a.courseCode, courseTitle: a.courseName, invoices: [] });
  };
  const quals = student?.qualifications ?? [];
  const apps = withApplications ? student?.applications ?? [] : [];
  const choose = (s: StudentHit) => {
    setStudent(s); setHits(null); setEnrolmentId(""); onPick(null);
    const sApps = withApplications ? s.applications ?? [] : [];
    if (s.qualifications?.length === 1 && !sApps.length) pick(s, s.qualifications[0]);
    else if (!s.qualifications?.length && sApps.length === 1) pickApplication(s, sApps[0]);
  };
  const choice = (key: string, label: string, sub: string, on: () => void) => <li key={key}><label className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm ${enrolmentId === key ? "border-primary-500 bg-primary-50" : "border-background-300 bg-white hover:bg-background-100"}`}>
    <input type="radio" className="mt-0.5" checked={enrolmentId === key} onChange={on} data-testid="picker-choice" /><span><span className="font-medium">{label}</span>{sub ? <span className="block text-xs text-foreground-500">{sub}</span> : null}</span></label></li>;
  return <div className="space-y-2" data-testid={testId}>
    {student ? <div className="flex items-center gap-2 text-sm"><span className="font-medium">{student.name}</span><span className="text-foreground-500">{student.studentNumber}</span>
      <Button size="sm" variant="ghost" onClick={() => { setStudent(null); setEnrolmentId(""); onPick(null); }}>Change</Button></div>
      : <Field label="Student" hint="Type at least 2 letters of the name, the start of the student number or of the email."><TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a student" /></Field>}
    {hits?.length ? <ul className="max-h-56 overflow-y-auto rounded border border-background-300 bg-white text-sm">{hits.map((h) => <li key={h.studentId}>
      <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-background-100" onClick={() => choose(h)}>{h.name} <span className="text-xs text-foreground-500">{[h.studentNumber, h.email].filter(Boolean).join(" · ")}</span></button></li>)}</ul>
      : hits && !student ? <p className="text-xs text-foreground-500">No student found.</p> : null}
    {student ? quals.length || apps.length ? <Field label={apps.length ? "Qualification or application" : "Qualification"} hint={enrolmentId ? undefined : "Choose one."}>
      <ul className="space-y-1" data-testid="picker-choices">
        {quals.map((x) => choice(x.enrolmentId, [x.courseCode, x.courseName].filter(Boolean).join(" ") || "Qualification", x.status ? `Qualification · ${x.status.replace(/_/g, " ")}` : "Qualification", () => pick(student, x)))}
        {apps.map((a) => choice(`app:${a.applicationId}`, [a.courseCode, a.courseName].filter(Boolean).join(" ") || "Application", `Application ${a.reference ?? ""} · no Qualification yet${a.status ? ` · ${a.status.replace(/_/g, " ")}` : ""}`, () => pickApplication(student, a)))}
      </ul></Field>
      : <p className="text-sm text-foreground-600">{withApplications ? "This student has no Qualification and no application." : "This student has no Qualification."}</p> : null}
    <ErrorBox text={error} />
  </div>;
}
