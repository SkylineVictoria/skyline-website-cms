// SCHOLARSHIPS (client 2026-12-10): Add scholarship on a Qualification's active plan (or change a returned one and send it again): amount
// or percentage of the course fee, name, type, reason, optional evidence and how it is applied; a live preview of the new schedule (the
// database's own calculation, debounced) shows what happens to each instalment. "Send for approval" asks the CEO (CEO-PLAN-CHANGES, client 2026-12-14: the CEO alone).
import { useEffect, useState } from "react";
import { Badge, Button, Field, Modal, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import {
  APPLY_MODES, SCHOLARSHIP_TYPES, minus, previewScholarship, submitScholarship, uploadScholarshipEvidence,
  type ApplyMode, type Scholarship, type ScholarshipBasis, type ScholarshipPreview, type ScholarshipType,
} from "@/lib/scholarships";
import { centsToInput, day, errorText, money, parseMoney } from "./format";

/** The tag of one instalment in a preview: paid (untouched), reduced, waived, or a credit note on its invoice. */
function RowTag({ r }: { r: ScholarshipPreview["rows"][number] }) {
  if (r.paid) return <Badge tone="muted">Paid (not changed)</Badge>;
  if (r.action === "credit") return <Badge tone="secondary">Credit note on invoice {r.invoiceNumber ?? "—"}</Badge>;
  if (r.action === "waive") return <Badge tone="success">Waived</Badge>;
  if (r.action === "reduce") return <Badge tone="primary">Reduced</Badge>;
  return <span className="text-xs text-foreground-500">No change</span>;
}

/** The schedule with each instalment's reduction and the totals; in pick mode the unpaid rows have a tick box. */
export function ScholarshipSchedule({ preview, picked, onPick }: { preview: ScholarshipPreview; picked?: string[]; onPick?: (ids: string[]) => void }) {
  const toggle = (id: string, on: boolean) => onPick?.(on ? [...(picked ?? []), id] : (picked ?? []).filter((x) => x !== id));
  return <div className="space-y-2" data-testid="scholarship-schedule">
    <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full min-w-[560px] text-left text-sm">
      <thead className="bg-background-100 text-xs text-foreground-600"><tr>{onPick ? <th className="px-2 py-1.5">Pick</th> : null}<th className="px-2 py-1.5">Due</th>
        <th className="px-2 text-right">Current</th><th className="px-2 text-right">Reduction</th><th className="px-2 text-right">New amount</th><th className="px-2">What happens</th></tr></thead>
      <tbody>{preview.rows.map((r) => <tr key={r.id} className="border-t border-background-200" data-testid="scholarship-row" data-action={r.paid ? "paid" : r.action}>
        {onPick ? <td className="px-2">{r.paid ? null : <input type="checkbox" aria-label={`Pick the instalment due ${day(r.dueDate)}`} checked={(picked ?? []).includes(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} />}</td> : null}
        <td className="px-2 py-1.5 whitespace-nowrap">{day(r.dueDate)}{r.invoiceNumber ? <span className="block font-mono text-xs text-foreground-500">{r.invoiceNumber}</span> : null}</td>
        <td className="px-2 text-right whitespace-nowrap">{money(r.amountCents)}</td>
        <td className="px-2 text-right whitespace-nowrap">{r.reductionCents ? minus(r.reductionCents) : "—"}</td>
        <td className="px-2 text-right font-semibold whitespace-nowrap">{money(r.newAmountCents)}</td>
        <td className="px-2"><RowTag r={r} /></td></tr>)}</tbody></table></div>
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
      <div className="flex justify-between gap-2"><dt>{preview.fromPlan ? "Signed offer tuition" : "Course fee (before scholarships)"}</dt><dd>{money(preview.courseFeeCents)}</dd></div>
      {preview.scholarshipsBeforeCents > 0 ? <div className="flex justify-between gap-2"><dt>Scholarships already applied</dt><dd>{minus(preview.scholarshipsBeforeCents)}</dd></div> : null}
      <div className="flex justify-between gap-2"><dt>This scholarship{preview.basis === "percent" && preview.percent ? ` (${preview.percent}%)` : ""}</dt><dd>{minus(preview.amountCents)}</dd></div>
      {preview.fromPlan ? null : <div className="flex justify-between gap-2"><dt>Unpaid tuition it can reduce</dt><dd>{money(preview.unpaidCents)}</dd></div>}
      <div className="flex justify-between gap-2 font-semibold sm:col-span-2"><dt>Total payable</dt><dd>{money(preview.totalBeforeCents)} → {money(preview.totalAfterCents)}</dd></div>
    </dl>
  </div>;
}

export default function ScholarshipForm({ planId, enrolmentId, title, existing, onClose, onDone }: {
  planId: string; enrolmentId: string; title: string; existing?: Scholarship; onClose: () => void; onDone: (s: Scholarship) => void;
}) {
  const [basis, setBasis] = useState<ScholarshipBasis>(existing?.basis ?? "amount");
  const [amount, setAmount] = useState(existing && existing.basis === "amount" ? centsToInput(existing.amountCents) : "");
  const [percent, setPercent] = useState(existing?.percent != null ? String(existing.percent) : "");
  const [mode, setMode] = useState<ApplyMode>(existing?.applyMode ?? "last_first"); const [picked, setPicked] = useState<string[]>(existing?.picked ?? []);
  const [name, setName] = useState(existing?.name ?? ""); const [type, setType] = useState<ScholarshipType>(existing?.type ?? "merit");
  const [reason, setReason] = useState(existing?.reason ?? ""); const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ScholarshipPreview | null>(null); const [previewError, setPreviewError] = useState(""); const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const cents = parseMoney(amount); const pct = Number(percent.replace(/[%\s]/g, ""));
  const entered = basis === "amount" ? Boolean(amount.trim()) : Boolean(percent.trim());
  const valid = basis === "amount" ? cents !== null && cents > 0 : percent.trim() !== "" && Number.isFinite(pct) && pct > 0;
  const pickKey = picked.join(",");

  // The database's preview, 400 ms after the last change; without a value it still lists the current schedule (its errors are not shown).
  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      setChecking(true);
      const input = valid ? { planId, basis, amountCents: basis === "amount" ? cents : null, percent: basis === "percent" ? pct : null, applyMode: mode, picked }
        : { planId, basis: "amount" as const, amountCents: 0, applyMode: mode, picked };
      void previewScholarship(input).then((p) => { if (!cancelled) { setPreview(p); setPreviewError(""); } },
        (e) => { if (!cancelled) setPreviewError(errorText(e, "The preview could not be made.")); }).finally(() => { if (!cancelled) setChecking(false); });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the preview follows what was typed (picked as its key)
  }, [planId, basis, cents, pct, valid, mode, pickKey]);

  const errors = valid ? preview?.errors ?? [] : [];
  const ready = valid && Boolean(preview) && !errors.length && !previewError && !checking && Boolean(name.trim()) && Boolean(reason.trim());
  const send = async () => {
    setBusy(true); setError("");
    try {
      const evidenceDocumentId = file ? await uploadScholarshipEvidence(enrolmentId, file, name.trim()) : null;
      const s = await submitScholarship({ id: existing?.id, planId, basis, amountCents: basis === "amount" ? cents : null, percent: basis === "percent" ? pct : null,
        applyMode: mode, picked, name: name.trim(), type, reason: reason.trim(), evidenceDocumentId });
      onDone(s);
    } catch (e) { setError(errorText(e, "The scholarship could not be sent.")); setBusy(false); }
  };

  return <Modal open title={`${existing ? "Change and send again" : "Add scholarship"} · ${title}`} width="max-w-4xl" onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
      <Button icon="ri-send-plane-line" disabled={busy || !ready} onClick={() => void send()} data-testid="scholarship-submit">{busy ? "Sending…" : "Send for approval"}</Button></>}>
    <div className="space-y-3" data-testid="scholarship-form">
      <p className="text-sm text-foreground-700">The CEO approves it. The plan changes only when the CEO approves; the student is then sent the scholarship letter.</p>
      {existing?.status === "returned" ? <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-950">Returned for changes. Change what was asked, then send it again.</p> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Scholarship as"><Select value={basis} onChange={(e) => setBasis(e.target.value as ScholarshipBasis)} data-testid="scholarship-basis">
          <option value="amount">An amount ($)</option><option value="percent">A percentage of the course fee (%)</option></Select></Field>
        {basis === "amount"
          ? <Field label="Amount" required><TextInput inputMode="decimal" value={amount} placeholder="0.00" onChange={(e) => setAmount(e.target.value)} data-testid="scholarship-amount" /></Field>
          : <Field label="Percentage" required hint={preview && valid ? `${minus(preview.amountCents)} of ${money(preview.courseFeeCents)}` : "Of the course fee before scholarships."}>
            <TextInput inputMode="decimal" value={percent} placeholder="10" onChange={(e) => setPercent(e.target.value)} data-testid="scholarship-percent" /></Field>}
        <Field label="Type" required><Select value={type} onChange={(e) => setType(e.target.value as ScholarshipType)} data-testid="scholarship-type">
          {SCHOLARSHIP_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
      </div>
      <Field label="Scholarship name" required hint="Printed on the plan and the letter, for example: Academic excellence award."><TextInput value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="scholarship-name" /></Field>
      <Field label="Reason" required><TextArea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="scholarship-reason" /></Field>
      <Field label="Evidence (optional)" hint={existing?.evidenceName ? `Now: ${existing.evidenceName}. Choose a file only to replace it.` : "Kept on the Qualification, staff only."}>
        <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block text-sm" data-testid="scholarship-evidence" /></Field>
      <fieldset className="space-y-1"><legend className="text-sm font-semibold text-foreground-900">How to apply it</legend>
        {APPLY_MODES.map((m) => <label key={m.value} className="flex items-start gap-2 text-sm"><input type="radio" className="mt-1" checked={mode === m.value} onChange={() => setMode(m.value)} data-testid={`scholarship-mode-${m.value}`} />
          <span>{m.label}<span className="block text-xs text-foreground-500">{m.hint}</span></span></label>)}
      </fieldset>
      <div className="space-y-2 rounded-lg border border-background-200 bg-background-50 p-3" aria-live="polite">
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground-900">New schedule{checking ? <span className="text-xs font-normal text-foreground-500"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Updating…</span> : null}</p>
        {!entered ? <p className="text-xs text-foreground-600">Enter the amount or percentage to see the new schedule. Paid, part-paid and credited instalments are never changed.</p> : null}
        {entered && !valid ? <p role="alert" className="text-sm text-red-700">{basis === "amount" ? "Enter an amount above $0.00." : "Enter a percentage above 0."}</p> : null}
        {previewError ? <p role="alert" className="text-sm text-red-700">{previewError}</p> : null}
        {errors.length ? <ul role="alert" className="list-disc pl-5 text-sm text-red-700" data-testid="scholarship-errors">{errors.map((e) => <li key={e}>{e}</li>)}</ul> : null}
        {preview ? <ScholarshipSchedule preview={valid ? preview : { ...preview, amountCents: 0 }} picked={picked} onPick={mode === "pick" ? setPicked : undefined} />
          : !previewError ? <p className="text-sm text-foreground-500">Loading the schedule…</p> : null}
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
