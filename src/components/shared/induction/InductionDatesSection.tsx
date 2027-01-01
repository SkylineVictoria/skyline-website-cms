// INDUCTION-DATES (owner 2026-12-16): a compact "Dates" section on the student's induction, collapsed by default. Only the dates on that
// induction (induction date, form signed on, health insurance start / expiry). An Admin edits one with the pencil: date, required reason,
// Save. The database checks the date, saves it on the induction, logs old -> new (who, when, why) and keeps a new stored copy of the form.
// rule-policy: technical induction-dates 2026-12-16 owner (INDUCTION-DATES): layout only; every check is in induction_date_edit.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { auDate, editInductionDate, inductionDates, type InductionDateField, type InductionDates } from "@/lib/induction";
import DatePicker from "@/components/ui/DatePicker";
import ChangeInductionDate from "@/components/shared/induction/ChangeInductionDate";

const INPUT = "rounded-md border border-background-300 bg-white px-2 py-1 text-sm";

export default function InductionDatesSection({ applicationId, defaultOpen }: { applicationId: string; defaultOpen?: boolean }) {
  // APPLICATION-DATES: opened (and shown) when the application's Dates sends the Admin here for the induction date.
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const sectionRef = useRef<HTMLElement | null>(null);
  useEffect(() => { if (defaultOpen) { setOpen(true); sectionRef.current?.scrollIntoView({ block: "nearest" }); } }, [defaultOpen]);
  const [data, setData] = useState<InductionDates | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ field: InductionDateField; value: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  // INDUCTION-MOVE (owner 2026-12-21): the induction date is changed by moving the student to a session on that date (Change date)
  const [moving, setMoving] = useState(false);

  const load = useCallback(async () => {
    try { setData(await inductionDates(applicationId)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [applicationId]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  useDataChanged(useCallback(() => { if (open) void load(); }, [open, load]));

  const save = async () => {
    if (!editing || busy) return;
    if (!editing.value) { setError("Choose the date."); return; }
    if (!editing.reason.trim()) { setError("Give the reason for the change."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      setData(await editInductionDate(applicationId, editing.field, editing.value, editing.reason.trim()));
      setNotice("Date saved. A new copy of the induction form is stored; earlier copies are kept.");
      setEditing(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const labelOf = (f: InductionDateField) => data?.dates.find((d) => d.field === f)?.label ?? f;

  return <section ref={sectionRef} className="rounded-lg border border-background-200 bg-background-50" data-testid="induction-dates">
    <button type="button" className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold text-foreground-900" aria-expanded={open}
      onClick={() => setOpen((o) => !o)} data-testid="induction-dates-toggle">
      <i className={open ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />Dates</button>
    {open ? <div className="space-y-2 border-t border-background-200 px-4 py-3 text-sm">
      {!data ? (error ? <p role="alert" className="text-red-700">{error}</p> : <p className="text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading…</p>) : <>
        {data.dates.length ? <ul className="divide-y divide-background-100">{data.dates.map((d) => <li key={d.field} className="flex flex-wrap items-center gap-2 py-1.5" data-testid={`induction-date-${d.field}`}>
          <span className="w-44 text-xs text-foreground-600">{d.label}</span>
          {editing?.field === d.field ? <span className="flex flex-1 flex-wrap items-center gap-2">
            <DatePicker type="date" className={INPUT} value={editing.value} min={d.min ?? undefined} max={d.max ?? undefined} aria-label={d.label}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })} data-testid="induction-date-input" />
            <input className={`${INPUT} min-w-[12rem] flex-1`} placeholder="Reason (required)" maxLength={1000} value={editing.reason}
              onChange={(e) => setEditing({ ...editing, reason: e.target.value })} data-testid="induction-date-reason" />
            <button type="button" disabled={busy} onClick={() => void save()} data-testid="induction-date-save"
              className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
            <button type="button" disabled={busy} onClick={() => { setEditing(null); setError(""); }} className="rounded-md border border-background-300 px-2.5 py-1 text-xs">Cancel</button>
          </span> : <>
            <span className="font-medium" data-testid="induction-date-value">{d.value ? auDate(d.value) : "Not given"}</span>
            {data.canEdit ? <button type="button" className="ml-1 text-primary-700 hover:text-primary-900" title={`Edit ${d.label.toLowerCase()}`} aria-label={`Edit ${d.label.toLowerCase()}`}
              onClick={() => { if (d.field === "inducted_on") { setMoving(true); setEditing(null); } else { setEditing({ field: d.field, value: d.value ?? "", reason: "" }); setMoving(false); } setError(""); setNotice(""); }} data-testid="induction-date-edit">
              <i className="ri-pencil-line" aria-hidden="true" /></button> : null}
          </>}
        </li>)}</ul> : <p className="text-foreground-600">No dates on this induction yet.</p>}
        {moving ? <ChangeInductionDate applicationId={applicationId} onCancel={() => setMoving(false)} onDone={() => { setMoving(false); void load(); }} /> : null}
        {!data.canEdit ? <p className="text-xs text-foreground-500">Only an Admin can change these dates.</p> : null}
        {notice ? <p role="status" className="text-xs font-medium text-emerald-800">{notice}</p> : null}
        {error ? <p role="alert" className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-700" data-testid="induction-date-error">{error}</p> : null}
        {data.log.length ? <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Changes</p>
          <ol className="mt-1 space-y-0.5 text-xs text-foreground-700" data-testid="induction-dates-log">{data.log.map((l, i) => <li key={i}>
            {new Date(l.at).toLocaleDateString("en-AU", { timeZone: rtoZone() })}{l.by ? ` · ${l.by}` : ""} · {labelOf(l.field)}: {l.old ? auDate(l.old) : "not given"} → {auDate(l.new)} · {l.reason}</li>)}</ol>
        </div> : null}
      </>}
    </div> : null}
  </section>;
}
