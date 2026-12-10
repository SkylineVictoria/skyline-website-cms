// PAYMENT-CHARTS (2026-12-09): Contact Us › Fees & payments for students: what it is about (extension, hardship, payment made, incorrect
// invoice, waiver, plan change, refund), the Qualification when the student has several, and an optional amount for a refund. Sent with
// public.portal_fee_request (a Fees & payments ticket; a refund also opens a refund request). Its messages are shown as they are.
import { useEffect, useState, type ReactNode } from "react";
import { ruleNumber } from "@/lib/businessRules";
import { supportAttachmentCount, uploadTicketFiles } from "@/lib/supportTickets";
import { FEE_TOPICS, feeRequest, myPayments, type FeeTopic } from "@/lib/portalPayments";
import SearchableSelect from "@/components/ui/SearchableSelect";

export interface FeeEnrolment { id: string; label: string }
const field = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";

/** Parses "1,234.50" as cents; null when empty or not a positive amount. */
const toCents = (text: string) => { const n = Number(text.replace(/[$,\s]/g, "")); return text.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };

export default function FeeRequestForm({ enrolments: given, enrolmentId: initial = "", lead, title = "Fees & payments request", onCreated, onCancel }: {
  enrolments?: FeeEnrolment[]; enrolmentId?: string; lead?: ReactNode; title?: string; onCreated: (id: string, ref: string) => void; onCancel: () => void;
}) {
  const [enrolments, setEnrolments] = useState<FeeEnrolment[]>(given ?? []);
  const [enrolmentId, setEnrolmentId] = useState(initial);
  const [topic, setTopic] = useState<FeeTopic | "">("");
  const [subject, setSubject] = useState(""); const [body, setBody] = useState(""); const [amount, setAmount] = useState("");
  const [files, setFiles] = useState<File[]>([]); const [cap, setCap] = useState<number | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { void supportAttachmentCount().then(setCap).catch(() => setCap(null)); }, []);
  useEffect(() => {
    if (given) return;
    let live = true;
    myPayments().then((d) => { if (live) setEnrolments(d.plans.map((p) => ({ id: p.enrolmentId, label: [p.courseCode, p.courseTitle].filter(Boolean).join(" ") || "Course" }))); }).catch(() => undefined);
    return () => { live = false; };
  }, [given]);

  const submit = async () => {
    setError("");
    if (!topic) { setError("Choose what it is about."); return; }
    if (enrolments.length > 1 && !enrolmentId) { setError("Choose the course it is about."); return; }
    if (subject.trim().length < 3) { setError("Add a short subject."); return; }
    if (!body.trim()) { setError("Tell us what you need."); return; }
    if (topic === "refund" && amount.trim() && toCents(amount) === null) { setError("Enter the amount in dollars, e.g. 250.00, or leave it empty."); return; }
    setBusy(true);
    try {
      const attachments = await uploadTicketFiles(files);
      const r = await feeRequest({ topic, subject: subject.trim(), body: body.trim(), attachments, enrolmentId: enrolmentId || (enrolments.length === 1 ? enrolments[0].id : null),
        amountCents: topic === "refund" ? toCents(amount) : null });
      onCreated(r.id, r.ref);
    } catch (e) { setError(e instanceof Error ? e.message : "The request could not be sent."); }
    finally { setBusy(false); }
  };

  return <form className="space-y-4 rounded-lg border border-background-200 bg-background-50 p-5" data-testid="fee-request-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    <h2 className="font-heading text-lg font-semibold text-foreground-900">{title}</h2>
    {lead}
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block text-sm font-medium text-foreground-800">What is it about?
        <SearchableSelect className={field} value={topic} onChange={(e) => setTopic(e.target.value as FeeTopic)} data-testid="fee-request-topic">
          <option value="">Choose…</option>
          {FEE_TOPICS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </SearchableSelect>
      </label>
      {enrolments.length > 1 ? <label className="block text-sm font-medium text-foreground-800">Course
        <SearchableSelect className={field} value={enrolmentId} onChange={(e) => setEnrolmentId(e.target.value)} data-testid="fee-request-course">
          <option value="">Choose…</option>
          {enrolments.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </SearchableSelect>
      </label> : null}
    </div>
    {topic === "refund" ? <label className="block text-sm font-medium text-foreground-800">Amount you are asking for (optional, AUD)
      <input className={field} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 250.00" data-testid="fee-request-amount" />
      <span className="mt-1 block text-xs font-normal text-foreground-600">Leave it empty if you are not sure: Student Services works out what can be refunded.</span>
    </label> : null}
    {topic === "payment_made" ? <p className="text-sm text-foreground-700">Attach your payment receipt or bank transfer confirmation so we can match it.</p> : null}
    {topic === "hardship" || topic === "extension" ? <p className="text-sm text-foreground-700">Tell us what is happening and when you can pay. Attach any supporting documents.</p> : null}
    <label className="block text-sm font-medium text-foreground-800">Subject
      <input className={field} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="fee-request-subject" />
    </label>
    <label className="block text-sm font-medium text-foreground-800">Details
      <textarea className={`${field} min-h-[140px]`} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} data-testid="fee-request-body" />
    </label>
    <label className="block text-sm font-medium text-foreground-800">Attachments (optional, {cap === null ? "count unavailable" : `up to ${cap} files`}, {ruleNumber("support.ticket_attachment_limit_mib", 10)} MB each)
      <input disabled={cap === null || cap === 0} type="file" multiple className="mt-1 block w-full text-sm" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.doc,.docx,.xls,.xlsx"
        onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
    </label>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={busy} className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="fee-request-submit">
        {busy ? "Sending…" : "Send request"}
      </button>
      <button type="button" onClick={onCancel} className="rounded-md border border-background-300 px-4 py-2 text-sm font-semibold text-foreground-800">Cancel</button>
    </div>
  </form>;
}
