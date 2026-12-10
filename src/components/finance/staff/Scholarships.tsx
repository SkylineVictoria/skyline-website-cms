// SCHOLARSHIPS (client 2026-12-10): a scholarship as staff see it (Student › Fees & payments, Finance › Payments › Scholarships and
// Approvals): its details, the schedule it changes, the approval steps, its credit notes and the letter (preview before approval; after
// it the official copy, its emails and Resend). Returned ones are changed and sent again; pending or returned ones can be cancelled.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { openQualificationDocument } from "@/lib/qualification";
import {
  APPLY_MODES, SCHOLARSHIP_STATUS, buildScholarshipLetter, cancelScholarship, getScholarship, minus, resendScholarshipLetter, type Scholarship,
} from "@/lib/scholarships";
import type { StaffPlan } from "@/lib/studentPayments";
import ApprovalSteps from "./ApprovalSteps";
import ScholarshipForm, { ScholarshipSchedule } from "./ScholarshipForm";
import { errorText, linkButton, money, when, type Can } from "./format";

const statusOf = (s: string) => SCHOLARSHIP_STATUS[s as keyof typeof SCHOLARSHIP_STATUS] ?? { label: s.replace(/_/g, " "), tone: "muted" as const };
export const ScholarshipPill = ({ status }: { status: string }) => { const s = statusOf(status); return <Badge tone={s.tone}>{s.label}</Badge>; };

/** The letter as it would be made now (built in the browser); variables without a value are listed above it (they stop the official copy). */
export function LetterPreviewModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [letter, setLetter] = useState<Awaited<ReturnType<typeof buildScholarshipLetter>> | null>(null); const [error, setError] = useState("");
  useEffect(() => { let on = true; void buildScholarshipLetter(id).then((l) => { if (on) setLetter(l); }, (e) => { if (on) setError(errorText(e, "The letter could not be made.")); }); return () => { on = false; }; }, [id]);
  const download = () => {
    if (!letter) return;
    const url = URL.createObjectURL(new Blob([letter.bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
    const a = document.createElement("a"); a.href = url; a.download = letter.fileName.replace(/[^\w.-]+/g, "-"); document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  return <Modal open title="Scholarship letter · preview" width="max-w-4xl" onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button icon="ri-download-2-line" disabled={!letter} onClick={download}>Download this preview</Button></>}>
    <div className="space-y-3" data-testid="scholarship-letter-preview">
      <p className="text-xs text-foreground-600">A preview made from the active scholarship letter template (Documents &amp; Signatures › Templates). The official copy is made when the scholarship is approved.</p>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {letter?.missing.length ? <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" data-testid="scholarship-letter-missing">
        <p className="font-semibold">Without a value (the official letter is not made while these are missing):</p>
        <ul className="list-disc pl-5">{letter.missing.map((k) => <li key={k}>{letter.labels[k] ?? k} <code className="text-xs">{`{{${k}}}`}</code></li>)}</ul></div> : null}
      {letter ? <div className="max-h-[65vh] overflow-y-auto rounded-lg border border-background-200 bg-background-100 p-3"><PdfPages source={letter.bytes} maxWidth={720} /></div>
        : !error ? <p className="text-sm text-foreground-500" role="status">Making the letter…</p> : null}
    </div>
  </Modal>;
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
export function ScholarshipPanel({ s, can, decide = true, onChanged }: { s: Scholarship; can: Can; decide?: boolean; onChanged: (s: Scholarship | null, message: string) => void }) {
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [letter, setLetter] = useState(false); const [editing, setEditing] = useState(false);
  const act = async (key: string, run: () => Promise<Scholarship | void>, message: string) => {
    setBusy(key); setError("");
    try { const next = await run(); if (message) onChanged(next || null, message); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(""); }
  };
  const schedule = s.result ?? s.preview ?? null;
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
    {schedule ? <details className="rounded-lg border border-background-200 p-2" open={open}><summary className="cursor-pointer font-semibold">{s.result ? "Schedule as applied" : "Schedule if approved"}</summary>
      <div className="mt-2"><ScholarshipSchedule preview={schedule} /></div></details> : null}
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
      onDone={(next) => { setEditing(false); onChanged(next, "Scholarship sent for approval again: the RTO Manager decides first."); }} /> : null}
  </div>;
}

/** A scholarship read by its id (the Finance drawers). */
export function ScholarshipById({ id, can, decide = true, onChanged }: { id: string; can: Can; decide?: boolean; onChanged: () => void }) {
  const [s, setS] = useState<Scholarship | null>(null); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const load = useCallback(async () => { try { setS(await getScholarship(id)); setError(""); } catch (e) { setError(errorText(e, "The scholarship could not be loaded.")); } }, [id]);
  useEffect(() => { void load(); }, [load]);
  if (!s) return error ? <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-foreground-500" role="status">Loading the scholarship…</p>;
  return <div className="space-y-2">
    {message ? <p role="status" className="rounded-md bg-primary-50 p-2 text-sm text-primary-800">{message}</p> : null}
    <ScholarshipPanel s={s} can={can} decide={decide} onChanged={(next, text) => { setMessage(text); if (next) setS(next); else void load(); onChanged(); }} />
  </div>;
}

/** The plan's scholarships on the Qualification card (newest first); open ones are expanded. */
export function ScholarshipList({ plan, can, onChanged }: { plan: StaffPlan; can: Can; onChanged: (message: string) => void }) {
  const list = [...(plan.scholarships ?? [])].reverse();
  if (!list.length) return null;
  return <div className="space-y-2" data-testid="payments-scholarships">
    <p className="font-semibold text-foreground-900">Scholarships</p>
    {list.map((s) => <details key={s.id} className="rounded-lg border border-background-200 p-2" open={s.status === "pending" || s.status === "returned"}>
      <summary className="cursor-pointer text-sm"><span className="font-medium">{s.name}</span> · {s.typeLabel} · {minus(s.amountCents)} <ScholarshipPill status={s.status} /></summary>
      <div className="mt-2"><ScholarshipPanel s={s} can={can} onChanged={(_next, text) => onChanged(text)} /></div>
    </details>)}
  </div>;
}
