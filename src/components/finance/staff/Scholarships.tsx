// SCHOLARSHIPS (client 2026-12-10): a scholarship as staff see it (Student › Fees & payments, Finance › Payments › Scholarships and
// Approvals): its details, the schedule it changes, the approval steps, its credit notes and the letter (preview before approval; after
// it the official copy, its emails and Resend). Returned ones are changed and sent again; pending or returned ones can be cancelled.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge, Button } from "@/pages/admin/components/ui";
import Drawer from "@/components/ui/Drawer";
import PdfPreviewDrawer from "@/components/ui/PdfPreview";
import { openQualificationDocument, qualificationDocumentFile } from "@/lib/qualification";
import { scheduleFromPlan, usableSchedule } from "@/lib/scholarshipSchedule";
import {
  APPLY_MODES, SCHOLARSHIP_STATUS, buildScholarshipLetter, cancelScholarship, getScholarship, minus, resendScholarshipLetter, type Scholarship,
} from "@/lib/scholarships";
import { staffStudentPayments, type StaffPlan } from "@/lib/studentPayments";
import { IconAction } from "./FeeRows";
import { usePdfActions } from "./usePdfActions";
import ApprovalSteps from "./ApprovalSteps";
import ScholarshipForm, { ScholarshipSchedule } from "./ScholarshipForm";
import { day, errorText, linkButton, money, when, type Can } from "./format";

const statusOf = (s: string) => SCHOLARSHIP_STATUS[s as keyof typeof SCHOLARSHIP_STATUS] ?? { label: s.replace(/_/g, " "), tone: "muted" as const };
export const ScholarshipPill = ({ status }: { status: string }) => { const s = statusOf(status); return <Badge tone={s.tone}>{s.label}</Badge>; };

/** The letter as it would be made now (built in the browser); variables without a value are listed above it (they stop the official copy).
 *  PDF-PREVIEW (owner 2026-12-21): the shared preview drawer (loader, fade-in, Download, Try again). */
export function LetterPreviewModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [missing, setMissing] = useState<{ key: string; label: string }[]>([]);
  return <PdfPreviewDrawer title="Scholarship letter · preview" testId="scholarship-letter-preview" onClose={onClose}
    load={async () => { const l = await buildScholarshipLetter(id); setMissing(l.missing.map((k) => ({ key: k, label: l.labels[k] ?? k }))); return { bytes: l.bytes, fileName: l.fileName }; }}
    before={() => <div className="mb-3 space-y-2">
      <p className="text-xs text-foreground-600">A preview made from the active scholarship letter template (Documents &amp; Signatures › Templates). The official copy is made when the scholarship is approved.</p>
      {missing.length ? <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" data-testid="scholarship-letter-missing">
        <p className="font-semibold">Without a value (the official letter is not made while these are missing):</p>
        <ul className="list-disc pl-5">{missing.map((m) => <li key={m.key}>{m.label} <code className="text-xs">{`{{${m.key}}}`}</code></li>)}</ul></div> : null}
    </div>} />;
}

/** Asks in place before it runs (never a browser dialog). */
function ConfirmButton({ label, question, onRun }: { label: string; question: string; onRun: () => Promise<void> }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  if (!open) return <Button size="sm" variant="outline" icon="ri-close-circle-line" onClick={() => setOpen(true)} data-testid="scholarship-cancel">{label}</Button>;
  return <span className="flex w-full flex-wrap items-center gap-2 rounded-md border border-background-300 bg-white p-2 text-sm"><span className="flex-1">{question}</span>
    <Button size="sm" variant="danger" disabled={busy} onClick={() => { setBusy(true); void onRun().finally(() => { setBusy(false); setOpen(false); }); }} data-testid="scholarship-cancel-confirm">{busy ? "Working…" : label}</Button>
    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Keep it</Button></span>;
}

const letterState = (s: Scholarship) => s.letterMadeAt ? `Made ${when(s.letterMadeAt)}` : s.letterError ? `Not made: ${s.letterError}`
  : s.letterQueuedAt ? `Being made (asked ${when(s.letterQueuedAt)})` : s.status === "applied" ? "Not made yet" : "Made when the CEO approves the scholarship";

/** One scholarship: details, schedule, steps, credit notes, letter and actions. `decide` false: the approval is decided elsewhere (Approvals). */
export function ScholarshipPanel({ s, can, decide = true, plan, onChanged }: { s: Scholarship; can: Can; decide?: boolean; plan?: StaffPlan | null; onChanged: (s: Scholarship | null, message: string) => void }) {
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [letter, setLetter] = useState(false); const [editing, setEditing] = useState(false);
  const act = async (key: string, run: () => Promise<Scholarship | void>, message: string) => {
    setBusy(key); setError("");
    try { const next = await run(); if (message) onChanged(next || null, message); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(""); }
  };
  // SCHOLARSHIP-SCHEDULE-FIX (owner 2026-12-21): a plan-made scholarship stores no schedule: it is read from the plan's versions
  const schedule = usableSchedule(s.result) ?? usableSchedule(s.preview) ?? scheduleFromPlan(s, plan);
  const scheduleTitle = s.result || s.status === "applied" ? "Schedule as applied" : "Schedule if approved";
  const open = s.status === "pending" || s.status === "returned";
  const row = (label: string, value: ReactNode) => <div><dt className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{label}</dt><dd className="mt-0.5 whitespace-pre-line">{value}</dd></div>;
  return <div className="space-y-3 text-sm" data-testid="scholarship-panel" data-status={s.status}>
    <div className="flex flex-wrap items-center gap-2"><p className="font-semibold text-foreground-950">{s.name}</p><Badge tone="muted">{s.typeLabel}</Badge><ScholarshipPill status={s.status} />
      <span className="font-semibold">{minus(s.amountCents)}{s.basis === "percent" && s.percent != null ? ` (${s.percent}% of the course fee)` : ""}</span></div>
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
      {row("Student", `${s.studentName}${s.studentNumber ? ` (${s.studentNumber})` : ""}`)}{row("Course", [s.courseCode, s.courseTitle].filter(Boolean).join(" ") || "—")}
      {row("Total payable", `${money(s.totalBeforeCents)} → ${money(s.totalAfterCents)}`)}
      {row("Applied as", APPLY_MODES.find((m) => m.value === s.applyMode)?.label ?? "—")}{row("Asked by", `${s.requestedBy ?? "—"} · ${when(s.submittedAt ?? s.createdAt)}`)}
      {row(s.status === "applied" ? "Applied" : "Decided", s.appliedAt ? `${when(s.appliedAt)}${s.appliedVersion ? ` · plan version ${s.appliedVersion}` : ""}` : when(s.decidedAt))}
      {row("Reason", s.reason ?? "—")}
      {row("Evidence", s.evidenceDocumentId ? <button type="button" className={linkButton} disabled={busy === "evidence"} onClick={() => void act("evidence", () => openQualificationDocument(s.evidenceDocumentId!), "")}>{s.evidenceName ?? "Download"}</button> : "None")}
      {row("Credit notes", s.creditNotes?.length ? s.creditNotes.map((c) => `${c.number ?? "Credit note"} ${minus(c.amountCents)}${c.invoiceNumber ? ` on ${c.invoiceNumber}` : ""}`).join("\n") : "None")}
    </dl>
    <div className="space-y-2" data-testid="scholarship-schedule-block"><p className="font-semibold">{scheduleTitle}</p>
      {schedule ? <ScholarshipSchedule preview={schedule} />
        : <p className="text-sm text-foreground-500">{plan === undefined && s.status === "applied" ? "Reading the schedule from the payment plan…" : "The schedule was not recorded for this scholarship."}</p>}</div>
    <ApprovalSteps steps={s.approvals} can={decide ? can : { ...can, decide: () => false }} onDecided={() => onChanged(null, "Decision saved.")} />
    <div className="rounded-lg border border-background-200 bg-background-50 p-2" data-testid="scholarship-letter">
      <p><span className="font-semibold">Letter:</span> {letterState(s)}</p>
      {s.emails?.length ? <ul className="mt-1 text-xs text-foreground-700">{s.emails.map((m, i) => <li key={i}>{when(m.at)} · {m.kind === "first" ? "Sent" : "Sent again"} to {m.to ?? "—"}{m.by ? ` by ${m.by}` : ""} · {m.state.replace(/_/g, " ")}{m.stateReason ? ` (${m.stateReason})` : ""}</li>)}</ul> : null}
    </div>
    <div className="flex flex-wrap gap-2">
      {s.status !== "cancelled" && s.status !== "rejected" ? <Button size="sm" variant="outline" icon="ri-eye-line" onClick={() => setLetter(true)} data-testid="scholarship-letter-preview-open">Preview letter</Button> : null}
      {s.status === "applied" && s.letterDocumentId ? <Button size="sm" variant="outline" icon="ri-download-2-line" disabled={busy === "download"} onClick={() => void act("download", () => openQualificationDocument(s.letterDocumentId!), "")}>Download letter</Button> : null}
      {s.status === "applied" && !can.readOnly ? <Button size="sm" variant="outline" icon="ri-mail-send-line" disabled={Boolean(busy)} data-testid="scholarship-resend"
        onClick={() => void act("resend", () => resendScholarshipLetter(s.id), s.letterDocumentId ? "The letter is emailed to the student again." : "The letter is being made; it is emailed to the student when it is ready.")}>
        {busy === "resend" ? "Working…" : s.letterDocumentId ? "Resend letter email" : "Make the letter"}</Button> : null}
      {s.status === "returned" && can.propose ? <Button size="sm" icon="ri-edit-line" onClick={() => setEditing(true)} data-testid="scholarship-edit">Change and send again</Button> : null}
      {open && can.propose ? <ConfirmButton label="Cancel scholarship" question="Cancel this scholarship? Its approval stops and the plan does not change."
        onRun={() => act("cancel", () => cancelScholarship(s.id), "Scholarship cancelled: the plan does not change.")} /> : null}
    </div>
    {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    {letter ? <LetterPreviewModal id={s.id} onClose={() => setLetter(false)} /> : null}
    {editing ? <ScholarshipForm planId={s.planId} enrolmentId={s.enrolmentId} title={s.courseCode ?? "Qualification"} existing={s} onClose={() => setEditing(false)}
      onDone={(next) => { setEditing(false); onChanged(next, "Scholarship sent to the CEO for approval again."); }} /> : null}
  </div>;
}

/** A scholarship read by its id (the Finance drawers). */
export function ScholarshipById({ id, can, decide = true, onChanged }: { id: string; can: Can; decide?: boolean; onChanged: () => void }) {
  const [s, setS] = useState<Scholarship | null>(null); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const [plan, setPlan] = useState<StaffPlan | null | undefined>(undefined);
  const load = useCallback(async () => { try { setS(await getScholarship(id)); setError(""); } catch (e) { setError(errorText(e, "The scholarship could not be loaded.")); } }, [id]);
  useEffect(() => { void load(); }, [load]);
  // SCHOLARSHIP-SCHEDULE-FIX: without a stored schedule, the plan (with its versions) is read to show it
  const needsPlan = Boolean(s && !usableSchedule(s.result) && !usableSchedule(s.preview));
  useEffect(() => {
    if (!needsPlan || !s) return;
    let on = true;
    void staffStudentPayments(s.studentId).then((r) => { if (on) setPlan(r.qualifications.map((q) => q.plan).find((p) => p?.id === s.planId) ?? null); }, () => { if (on) setPlan(null); });
    return () => { on = false; };
  }, [needsPlan, s]);
  if (!s) return error ? <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-foreground-500" role="status">Loading the scholarship…</p>;
  return <div className="space-y-2">
    {message ? <p role="status" className="rounded-md bg-primary-50 p-2 text-sm text-primary-800">{message}</p> : null}
    <ScholarshipPanel s={s} can={can} decide={decide} plan={needsPlan ? plan : null} onChanged={(next, text) => { setMessage(text); if (next) setS(next); else void load(); onChanged(); }} />
  </div>;
}

/** The pill of a scholarship row: Applied / Pending CEO / Returned / Rejected / Cancelled. */
const rowPill = (status: string) => status === "pending" ? { label: "Pending CEO", tone: "warn" as const } : statusOf(status);

/** PAYMENTS-ROWS (owner 2026-12-21): the plan's scholarships, one row each (type, amount, status, applied date, View / Download letter);
 *  the row opens the scholarship in a drawer (reason, asked by, applied as, evidence, credit notes, schedule, letter history, resend). */
export function ScholarshipRows({ plan, can, onChanged }: { plan: StaffPlan; can: Can; onChanged: (message: string) => void }) {
  const list = [...(plan.scholarships ?? [])].reverse();
  const pdf = usePdfActions(); const [open, setOpen] = useState<string | null>(null);
  const current = list.find((s) => s.id === open) ?? null;
  if (!list.length) return <p className="text-sm text-foreground-500">No scholarships.</p>;
  const letter = (s: Scholarship) => s.letterDocumentId ? () => qualificationDocumentFile(s.letterDocumentId!)
    : async () => { const l = await buildScholarshipLetter(s.id); return { bytes: l.bytes, fileName: l.fileName }; };
  const noLetter = (s: Scholarship) => s.status === "cancelled" || s.status === "rejected";
  return <div className="overflow-x-auto" data-testid="payments-scholarships">
    <table className="w-full text-sm">
      <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
        <th className="py-1.5 pr-2">Type</th><th className="pr-2 text-right">Amount</th><th className="pr-2">Status</th><th className="pr-2">Applied</th><th /></tr></thead>
      <tbody>{list.map((s) => { const p = rowPill(s.status); const why = noLetter(s) ? `No letter for a ${s.status} scholarship` : undefined; return <tr key={s.id}
        className="cursor-pointer border-t border-background-100 hover:bg-background-100/60" onClick={() => setOpen(s.id)} data-testid="payments-scholarship-row" data-status={s.status}>
        <td className="py-1.5 pr-2"><span className="font-medium">{s.typeLabel}</span>{s.name ? <span className="ml-1 text-xs text-foreground-500">{s.name}</span> : null}</td>
        <td className="pr-2 text-right font-semibold">{minus(s.amountCents)}</td>
        <td className="pr-2"><Badge tone={p.tone}>{p.label}</Badge></td>
        <td className="whitespace-nowrap pr-2">{s.appliedAt ? day(s.appliedAt) : "—"}</td>
        <td className="whitespace-nowrap text-right">
          <IconAction icon="ri-eye-line" label={why ?? (s.letterDocumentId ? "View letter" : "View letter (preview)")} disabled={Boolean(why)} testId="payments-scholarship-view"
            onClick={() => pdf.view({ title: s.letterDocumentId ? "Scholarship letter" : "Scholarship letter · preview", load: letter(s) })} />
          <IconAction icon="ri-download-2-line" label={why ?? "Download letter"} disabled={Boolean(why) || pdf.busy === s.id} testId="payments-scholarship-download"
            onClick={() => void pdf.download(s.id, letter(s))} />
          <IconAction icon="ri-arrow-right-s-line" label="Details" onClick={() => setOpen(s.id)} />
        </td></tr>; })}</tbody>
    </table>
    {pdf.error ? <p role="alert" className="text-sm text-red-700">{pdf.error}</p> : null}
    {pdf.drawer}
    {current ? <Drawer title={`Scholarship · ${current.name || current.typeLabel}`} onClose={() => setOpen(null)} testId="payments-scholarship-drawer">
      <div className="py-4"><ScholarshipPanel s={current} can={can} plan={plan} onChanged={(_next, text) => { if (text) onChanged(text); }} /></div>
    </Drawer> : null}
  </div>;
}
