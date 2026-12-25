import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Badge } from "@/components/hr/HrUi";
import { Button, Card, TextInput } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { readInvoice, type InvoiceRead } from "@/lib/invoiceHours";
import { attachTrainerInvoice, setTrainerInvoiceHours, setTrainerPaySchedule, staffSignedUrl, trainerPayPeriods, type TrainerPayPeriod, type TrainerPayPeriods } from "@/lib/staffApi";

/**
 * TRAINER-PAY-INVOICES (owner 2026-12-22): per pay period, the hours the trainer delivered (billable / non-billable, the weekly
 * running-total split) and the invoice attached for it. The invoice's hours are read from the PDF (staff confirm or correct
 * them); the row is green when they equal the billable hours.
 */
const h = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} h`;
const d = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const dy = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

const MATCH = {
  match: { tone: "success", label: "Matches billable", row: "border-l-4 border-l-emerald-500 bg-background-100/60" },
  mismatch: { tone: "primary", label: "Does not match", row: "border-l-4 border-l-red-400 bg-background-100" },
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
  no_hours: { tone: "warn", label: "Hours not read", row: "border-l-4 border-l-amber-400" },
  no_invoice: { tone: "muted", label: "No invoice", row: "border-l-4 border-l-transparent" },
} as const;

export default function TrainerPayInvoices({ profileId }: { profileId: string }) {
  const [data, setData] = useState<TrainerPayPeriods | null>(null);
  const [error, setError] = useState("");
  const [attaching, setAttaching] = useState<TrainerPayPeriod | null>(null);
  const load = useCallback(async () => {
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
    try { setData(await trainerPayPeriods(profileId)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be loaded."); }
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const open = async (path: string) => {
    try { window.open(await staffSignedUrl(path), "_blank", "noopener"); } catch (e) { setError(e instanceof Error ? e.message : "The invoice could not be opened."); }
  };
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
  const totals = (data?.periods ?? []).reduce((t, p) => ({ hours: t.hours + p.hours, billable: t.billable + p.billable, non: t.non + p.nonBillable }), { hours: 0, billable: 0, non: 0 });

  return (
    <Card className="p-5" data-testid="trainer-pay-invoices">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
        <h2 className="font-heading text-base font-bold text-foreground-950">Hours and invoices</h2>
        {data ? <PayScheduleSelect profileId={profileId} data={data} onSaved={load} onError={setError} /> : null}
      </div>
      {error ? <p role="alert" className="mb-3 text-sm text-foreground-950">{error}</p> : null}
      {data ? (<>
        <dl className="mb-4 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-background-200 bg-background-200 text-center">
          {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
          <div className="bg-background-50 px-2 py-2"><dt className="text-2xs text-foreground-500">Delivered</dt><dd className="font-heading text-lg font-bold tabular-nums">{h(totals.hours)}</dd></div>
          <div className="bg-background-50 px-2 py-2"><dt className="text-2xs text-foreground-500">Billable</dt><dd className="font-heading text-lg font-bold tabular-nums text-foreground-800">{h(totals.billable)}</dd></div>
          <div className="bg-background-50 px-2 py-2"><dt className="text-2xs text-foreground-500">Non-billable</dt><dd className="font-heading text-lg font-bold tabular-nums text-foreground-700">{h(totals.non)}</dd></div>
        </dl>
        <ul className="divide-y divide-background-200 overflow-hidden rounded-md border border-background-200">
          {data.periods.map((p) => {
            const m = MATCH[p.match];
            return (
              <li key={p.start} className={`px-3 py-2.5 ${m.row}`} data-testid={`trainer-pay-period-${p.start}`} data-match={p.match}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground-950">{d(p.start)} – {dy(p.end)}{p.current ? <span className="ml-2 text-2xs font-bold uppercase tracking-wide text-foreground-950">Current</span> : null}</p>
                    {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
                    <p className="text-xs tabular-nums text-foreground-600">{h(p.hours)} delivered · <span className="text-foreground-800">{h(p.billable)} billable</span> · {h(p.nonBillable)} non-billable</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): green when the invoice's hours equal the billable hours; display only. */}
                    {p.invoice ? <Badge tone={m.tone}>{m.label}</Badge> : null}
                    {data.canAttach ? <Button size="sm" variant={p.invoice ? "ghost" : "outline"} icon="ri-attachment-2" onClick={() => setAttaching(p)} data-testid={`trainer-pay-attach-${p.start}`}>{p.invoice ? "Replace" : "Attach invoice"}</Button> : null}
                  </div>
                </div>
                {p.invoice ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-600">
                    <button type="button" className="inline-flex max-w-full items-center gap-1 font-medium text-foreground-950 hover:underline" onClick={() => void open(p.invoice!.path)}>
                      <i className="ri-file-text-line" aria-hidden="true" /><span className="truncate">{p.invoice.number ? `Invoice ${p.invoice.number}` : p.invoice.filename}</span>
                    </button>
                    <InvoiceHours period={p} canEdit={data.canAttach} onSaved={load} onError={setError} />
                    {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
                    {p.invoice.amount !== null ? <span>${p.invoice.amount.toLocaleString("en-AU", { minimumFractionDigits: 2 })}</span> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </>) : !error ? <p className="text-sm text-foreground-500">Loading…</p> : null}
      {attaching ? <AttachDrawer profileId={profileId} period={attaching} onClose={() => setAttaching(null)} onSaved={async () => { setAttaching(null); await load(); }} /> : null}
    </Card>
  );
}

function InvoiceHours({ period, canEdit, onSaved, onError }: { period: TrainerPayPeriod; canEdit: boolean; onSaved: () => Promise<void>; onError: (m: string) => void }) {
  const inv = period.invoice!;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(inv.hours === null ? "" : String(inv.hours));
  const save = async () => {
    const n = Number(value);
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
    if (value.trim() === "" || !Number.isFinite(n) || n < 0) { onError("Type the hours on the invoice."); return; }
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
    try { await setTrainerInvoiceHours(inv.id, n); setEditing(false); await onSaved(); } catch (e) { onError(e instanceof Error ? e.message : "The hours could not be saved."); }
  };
  if (editing) return (
    <span className="inline-flex items-center gap-1">
      {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
      <TextInput className="!w-20 !py-1 text-xs" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Hours on the invoice" autoFocus />
      <Button size="sm" onClick={() => void save()}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1">
      {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
      {inv.hours === null ? "Hours not read" : `${h(inv.hours)} on invoice${inv.hoursSource === "typed" ? " (typed)" : ""}`}
      {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
      {canEdit ? <button type="button" className="text-foreground-950 hover:underline" onClick={() => setEditing(true)} aria-label="Correct the hours"><i className="ri-pencil-line" aria-hidden="true" /></button> : null}
    </span>
  );
}

function AttachDrawer({ profileId, period, onClose, onSaved }: { profileId: string; period: TrainerPayPeriod; onClose: () => void; onSaved: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<InvoiceRead | null>(null);
  const [reading, setReading] = useState(false);
  const [hours, setHours] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setFile(f); setRead(null); setError(""); setReading(true);
    const r = await readInvoice(f);
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
    setRead(r); setHours(r.hours === null ? "" : String(r.hours)); setReading(false);
  };
  const typed = hours.trim() === "" ? null : Number(hours);
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
  const source: "read" | "typed" = read?.hours !== null && read?.hours !== undefined && typed === read.hours ? "read" : "typed";
  const save = async () => {
    if (!file) return;
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
    if (typed !== null && (!Number.isFinite(typed) || typed < 0)) { setError("Hours must be a number."); return; }
    setBusy(true); setError("");
    try { await attachTrainerInvoice(profileId, period, file, { hours: typed, source, number: read?.number ?? null, amount: read?.amount ?? null }); await onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : "The invoice could not be saved."); }
    finally { setBusy(false); }
  };
  const diff = typed === null ? null : Math.round((typed - period.billable) * 100) / 100;
  return (
    <Modal open onClose={onClose} title={`Invoice for ${d(period.start)} – ${dy(period.end)}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={!file || busy || reading} data-testid="trainer-pay-save">{busy ? "Saving…" : "Save invoice"}</Button></>}>
      <div className="space-y-4">
        {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
        <p className="text-sm text-foreground-700">This period: <strong>{h(period.hours)}</strong> delivered, <strong className="text-foreground-800">{h(period.billable)} billable</strong>, {h(period.nonBillable)} non-billable.</p>
        {period.invoice ? <p className="text-xs text-foreground-600">The invoice already attached is replaced; the old one is kept in the record.</p> : null}
        <div>
          <Button variant="outline" icon="ri-upload-2-line" onClick={() => input.current?.click()}>{file ? "Choose another file" : "Choose the invoice (PDF)"}</Button>
          <input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg" className="hidden" aria-label="Invoice file" onChange={(e) => void pick(e.target.files?.[0])} />
          {file ? <p className="mt-1 truncate text-xs text-foreground-600">{file.name}</p> : null}
        </div>
        {reading ? <p className="text-sm text-foreground-600">Reading the invoice…</p> : null}
        {read ? (
          <div className="space-y-3 rounded-md bg-background-100 p-3">
            {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
            <p className="text-xs text-foreground-600">{read.how}{read.number ? ` · Invoice ${read.number}` : ""}{read.amount !== null ? ` · $${read.amount.toLocaleString("en-AU", { minimumFractionDigits: 2 })}` : ""}</p>
            {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
            <label className="block text-sm font-medium text-foreground-900">Hours on the invoice
              {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
              <TextInput className="mt-1 !w-32" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="e.g. 20" data-testid="trainer-pay-hours" />
            </label>
            {diff !== null ? (diff === 0
              // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
              ? <p className="text-sm font-semibold text-foreground-800"><i className="ri-checkbox-circle-line mr-1" aria-hidden="true" />Matches the billable hours.</p>
              // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
              : <p className="text-sm font-semibold text-foreground-950"><i className="ri-error-warning-line mr-1" aria-hidden="true" />{diff > 0 ? `${h(diff)} more` : `${h(-diff)} less`} than the billable hours.</p>) : null}
          </div>
        ) : null}
        {error ? <p role="alert" className="text-sm text-foreground-950">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** TRAINER-PAY-SCHEDULE: the schedule from the offer's pay details; Admin / RTO Manager can switch it. */
// rule-policy: technical trainer-pay-schedule 2026-12-22 owner (TRAINER-PAY-SCHEDULE): part of the rule recorded in fixedRules.ts; no configurable value.
export function PayScheduleSelect({ profileId, data, onSaved, onError }: { profileId: string; data: Pick<TrainerPayPeriods, "hasPayDetails" | "canAttach" | "schedule" | "schedules">; onSaved: () => Promise<void>; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (!data.hasPayDetails) return <span className="text-xs text-foreground-500">By calendar month · add pay details under Offer and pay to choose fortnightly or monthly</span>;
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
  if (!data.canAttach) return <span className="text-xs text-foreground-500">{data.schedule ? `Paid ${data.schedule.name.toLowerCase()}` : "By calendar month"}</span>;
  const change = async (id: string) => {
    if (!id || id === data.schedule?.id) return;
    setBusy(true);
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
    try { await setTrainerPaySchedule(profileId, id); await onSaved(); } catch (e) { onError(e instanceof Error ? e.message : "The pay schedule could not be changed."); } finally { setBusy(false); }
  };
  return (
    <label className="flex items-center gap-2 text-xs text-foreground-600">Paid
      {/* // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value. */}
      <select className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-xs font-medium text-foreground-900" value={data.schedule?.id ?? ""} disabled={busy}
        // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): display; the database enforces the rule; no configurable value.
        onChange={(e) => void change(e.target.value)} data-testid="trainer-pay-schedule">
        {data.schedule ? null : <option value="">Choose…</option>}
        {data.schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
  );
}
