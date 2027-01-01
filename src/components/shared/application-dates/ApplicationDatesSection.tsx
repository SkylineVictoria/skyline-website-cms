// APPLICATION-DATES (owner 2026-12-16): a compact "Dates" section in the application drawer, collapsed by default: only the dates, each with
// an Edit pencil (Admin / RTO Manager). Edit = date + reason (Correction / Earlier paper enrolment / Correct to match PRISMS) + note, with an
// optional evidence file. The documents that print the date are made again (only the dates differ; any other difference is shown and nothing
// is saved); earlier copies are kept and listed here for staff. The induction date opens the Induction's own Dates section.
// rule-policy: technical application-dates 2026-12-16 owner (APPLICATION-DATES): layout only; every check is in application_date_edit.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { auDate } from "@/lib/inductionPdf";
import type { ApplicationDetail } from "@/pages/agency/lib/portalApplications";
import {
  applicationDates, DATE_REASONS, DOC_LABELS, downloadDateEvidence, downloadDocumentVersion, editApplicationDate,
  type AppDateRow, type ApplicationDates, type DateReason,
} from "@/lib/applicationDates";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const INPUT = "rounded-md border border-background-300 bg-white px-2 py-1 text-sm";
const rowKey = (d: Pick<AppDateRow, "field" | "target">) => `${d.field}:${d.target ?? ""}`;
type Editing = { key: string; value: string; reasonKind: DateReason | ""; reason: string; evidence: File | null };
type Difference = { document: string; before: string; after: string; message: string };

export default function ApplicationDatesSection({ application, onOpenInduction, onChanged }: {
  application: ApplicationDetail; onOpenInduction?: () => void; onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ApplicationDates | null>(null);
  const [error, setError] = useState("");
  const [difference, setDifference] = useState<Difference | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [step, setStep] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try { setData(await applicationDates(application.id)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [application.id]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  useDataChanged(useCallback(() => { if (open && !step) void load(); }, [open, step, load]));

  const row = editing && data ? data.dates.find((d) => rowKey(d) === editing.key) ?? null : null;
  const start = (d: AppDateRow) => {
    setEditing({ key: rowKey(d), value: d.value ?? "", reasonKind: d.reasons?.length === 1 ? d.reasons[0] : "", reason: "", evidence: null });
    setError(""); setNotice(""); setDifference(null);
  };
  const save = async () => {
    if (!editing || !row || step) return;
    if (!editing.value) { setError("Choose the date."); return; }
    if (!editing.reasonKind) { setError("Choose the reason for the change."); return; }
    if (!editing.reason.trim()) { setError("Give the reason for the change."); return; }
    setError(""); setNotice(""); setDifference(null); setStep("Saving…");
    try {
      setData(await editApplicationDate({ application, row, value: editing.value, reasonKind: editing.reasonKind, reason: editing.reason.trim(), evidence: editing.evidence, onStep: setStep }));
      setNotice(row.documents.length ? "Date saved. The documents were made again with the new date; the earlier copies are kept." : "Date saved.");
      setEditing(null);
      onChanged?.();
    } catch (e) {
      const d = e as { name?: string; document?: string; before?: string; after?: string; message?: string };
      if (d && typeof d.before === "string" && typeof d.after === "string") setDifference({ document: d.document ?? "", before: d.before, after: d.after, message: d.message ?? "" });
      else setError(e instanceof Error ? e.message : String(e));
    } finally { setStep(""); }
  };
  const labelOf = (field: string, target: string | null) => data?.dates.find((d) => d.field === field && (d.target ?? null) === (target ?? null))?.label
    ?? data?.dates.find((d) => d.field === field)?.label ?? field;

  return <section className="rounded-lg border border-background-200 bg-background-50" data-testid="application-dates">
    <button type="button" className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold text-foreground-900" aria-expanded={open}
      onClick={() => setOpen((o) => !o)} data-testid="application-dates-toggle">
      <i className={open ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />Dates</button>
    {open ? <div className="space-y-2 border-t border-background-200 px-4 py-3 text-sm">
      {!data ? (error ? <p role="alert" className="text-red-700">{error}</p> : <p className="text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading…</p>) : <>
        {data.dates.length ? <ul className="divide-y divide-background-100">{data.dates.map((d) => {
          const isEditing = editing?.key === rowKey(d);
          return <li key={rowKey(d)} className="py-1.5" data-testid={`application-date-${d.field}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-52 text-xs text-foreground-600">{d.label}</span>
              <span className="font-medium" data-testid="application-date-value">{d.value ? auDate(d.value) : "Not set"}</span>
              {d.opensInduction ? (data.canEdit || onOpenInduction ? <button type="button" className="ml-1 text-primary-700 hover:text-primary-900" title="Edit the induction date in the Induction's Dates"
                aria-label="Edit the induction date" onClick={() => onOpenInduction?.()} data-testid="application-date-edit"><i className="ri-pencil-line" aria-hidden="true" /></button> : null)
                : data.canEdit && d.editable && !isEditing ? <button type="button" className="ml-1 text-primary-700 hover:text-primary-900" title={`Edit ${d.label.toLowerCase()}`}
                  aria-label={`Edit ${d.label.toLowerCase()}`} onClick={() => start(d)} data-testid="application-date-edit"><i className="ri-pencil-line" aria-hidden="true" /></button> : null}
              {d.note ? <span className="text-xs text-foreground-500">{d.note}</span> : null}
            </div>
            {isEditing ? <div className="mt-2 space-y-2 rounded-md border border-background-200 bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <DatePicker type="date" className={INPUT} value={editing.value} min={d.min ?? undefined} max={d.max ?? undefined} aria-label={d.label}
                  onChange={(e) => setEditing({ ...editing, value: e.target.value })} data-testid="application-date-input" />
                <SearchableSelect className={INPUT} value={editing.reasonKind} aria-label="Reason" onChange={(e) => setEditing({ ...editing, reasonKind: e.target.value as DateReason | "" })}
                  data-testid="application-date-reason-kind">
                  {(d.reasons?.length ?? 0) > 1 ? <option value="">Reason…</option> : null}
                  {(d.reasons ?? []).map((r) => <option key={r} value={r}>{DATE_REASONS[r]}</option>)}
                </SearchableSelect>
              </div>
              <input className={`${INPUT} w-full`} placeholder="Note (required)" maxLength={1000} value={editing.reason}
                onChange={(e) => setEditing({ ...editing, reason: e.target.value })} data-testid="application-date-reason" />
              <label className="flex flex-wrap items-center gap-2 text-xs text-foreground-600">Evidence (optional, PDF / PNG / JPEG)
                <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(e) => setEditing({ ...editing, evidence: e.target.files?.[0] ?? null })}
                  data-testid="application-date-evidence" /></label>
              {d.min || d.max ? <p className="text-xs text-foreground-500">
                {d.min ? `Not before ${d.minLabel ?? "the earlier date"} (${auDate(d.min)}). ` : ""}{d.max ? `Not after ${d.maxLabel ?? "the later date"} (${auDate(d.max)}).` : ""}</p> : null}
              {d.documents.length ? <p className="text-xs text-foreground-600" data-testid="application-date-documents">Made again with the new date: {d.documents.map((x) => x.label).join(", ")}. The earlier copies are kept.</p> : null}
              <div className="flex items-center gap-2">
                <button type="button" disabled={!!step} onClick={() => void save()} data-testid="application-date-save"
                  className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">{step || "Save"}</button>
                <button type="button" disabled={!!step} onClick={() => { setEditing(null); setError(""); setDifference(null); }} className="rounded-md border border-background-300 px-2.5 py-1 text-xs">Cancel</button>
              </div>
            </div> : null}
          </li>;
        })}</ul> : <p className="text-foreground-600">No dates on this application yet.</p>}
        {!data.canEdit ? <p className="text-xs text-foreground-500">Only an Admin or RTO Manager can change these dates.</p> : null}
        {notice ? <p role="status" className="text-xs font-medium text-emerald-800">{notice}</p> : null}
        {error ? <p role="alert" className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-700" data-testid="application-date-error">{error}</p> : null}
        {difference ? <div role="alert" className="space-y-1 rounded-md bg-red-50 px-2 py-1.5 text-xs text-red-800" data-testid="application-date-difference">
          <p className="font-semibold">{difference.message}</p>
          <p><span className="font-medium">Stored:</span> {difference.before}</p>
          <p><span className="font-medium">Made again:</span> {difference.after}</p>
        </div> : null}
        {data.log.length ? <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Changes</p>
          <ol className="mt-1 space-y-0.5 text-xs text-foreground-700" data-testid="application-dates-log">{data.log.map((l) => <li key={l.id}>
            {new Date(l.at).toLocaleDateString("en-AU", { timeZone: rtoZone() })}{l.by ? ` · ${l.by}` : ""} · {labelOf(l.field, l.target)}: {l.old ? auDate(l.old) : "not set"} → {auDate(l.new)} · {DATE_REASONS[l.reasonKind]}: {l.reason}
            {l.evidence ? <> · <button type="button" className="text-primary-700 underline" onClick={() => void downloadDateEvidence(l.id).catch((e: Error) => setError(e.message))}>{l.evidence}</button></> : null}
            {l.documents.length ? ` · ${l.documents.length} ${l.documents.length === 1 ? "document" : "documents"} made again` : ""}</li>)}</ol>
        </div> : null}
        {data.versions.length ? <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Earlier copies (staff only)</p>
          <ol className="mt-1 space-y-0.5 text-xs text-foreground-700" data-testid="application-dates-versions">{data.versions.map((v) => <li key={v.id}>
            {DOC_LABELS[v.document]} · copy {v.revision} · replaced {new Date(v.at).toLocaleDateString("en-AU", { timeZone: rtoZone() })} ·{" "}
            <button type="button" className="text-primary-700 underline" onClick={() => void downloadDocumentVersion(v.id).catch((e: Error) => setError(e.message))}>Download</button></li>)}</ol>
        </div> : null}
      </>}
    </div> : null}
  </section>;
}
