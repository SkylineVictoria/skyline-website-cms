// HR-JOB-FORM-TIDY (owner 2026-12-30): the three boxes of a Job form that are searched and picked: job title, department (with its division) and manager. One look: the choice with “Change”, or the search box.
// rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): screen only; what may be added and saved is decided in the database (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import SearchPick, { type PickOption } from "@/pages/admin/components/SearchPick";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { addDepartment, managerChoices, nameKey, useJobChoices, type DepartmentChoice, type ManagerChoice } from "@/lib/jobChoices";

const has = (text: string, q: string) => nameKey(text).includes(nameKey(q));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "That could not be done.");

/** The choice that is made, or the search to make one. Leaving the search without a choice puts the old one back. */
function PickBox({ label, required, chosen, meta, disabled, invalid, testId, extra, note, children }: {
  label: string; required?: boolean; chosen: string; meta?: string; disabled?: boolean; invalid?: boolean; testId: string; /** Beside “Change”. */ extra?: ReactNode; note?: ReactNode; children: (close: () => void) => ReactNode;
}) {
  const [editing, setEditing] = useState(false), close = useCallback(() => setEditing(false), []);
  return <div className="min-w-0" data-testid={`${testId}-box`}>
    {chosen && !editing ? <><p className="mb-1.5 text-label font-medium text-foreground-800">{label} {required ? <span className="text-primary-600">*</span> : null}</p>
      <div className={`flex min-h-[2.375rem] items-center justify-between gap-2 rounded-md border bg-background-50 px-3 py-1.5 text-sm ${invalid ? "border-primary-500" : "border-background-300"}`}>
        <span className="min-w-0 break-words text-foreground-950" data-testid={`${testId}-value`}>{chosen}{meta ? <span className="block break-all text-xs text-foreground-600">{meta}</span> : null}</span>
        <span className="flex shrink-0 items-center gap-3">{extra}<button type="button" disabled={disabled} aria-label={`Change ${label.toLowerCase()}`} onClick={() => setEditing(true)} className="cursor-pointer font-semibold text-primary-700 hover:underline disabled:opacity-50" data-testid={`${testId}-change`}>Change</button></span></div></>
      : children(close)}
    {note}</div>;
}

/** What is typed is the title, also without pressing the last row; a title that is in use is saved the way it is written there. */
export function TitlePick({ value, onChange, disabled, required, invalid, testId, label = "Job title" }: { value: string; onChange: (title: string) => void; disabled?: boolean; required?: boolean; invalid?: boolean; testId: string; label?: string }) {
  const { choices } = useJobChoices(), [typing, setTyping] = useState(false), titles = choices?.titles;
  const search = useCallback(async (q: string): Promise<PickOption[]> => (titles ?? []).filter((t) => has(t, q)).map((t) => ({ id: t, label: t })), [titles]);
  return <PickBox label={label} required={required} chosen={typing ? "" : value} disabled={disabled} invalid={invalid} testId={testId}>{(close) => {
    const done = () => { setTyping(false); close(); };
    return <SearchPick label={label} required={required} invalid={invalid} placeholder={value && !typing ? `Now ${value}` : "Search or type a title"} addNoun="job title" addPlain searchWhenEmpty autoFocus={!!value} openOnMount={!!value} maxLength={150} disabled={disabled} testId={testId}
      search={search} resetKey={String(titles?.length ?? -1)} onType={(t) => { setTyping(true); onChange(t); }} onPick={(o) => { onChange(o.label); done(); }} onAddNew={(t) => { onChange(t.replace(/\s+/g, " ")); done(); }} onDismiss={done} />; }}</PickBox>;
}

/** The departments of HR settings; the last row adds one there. With more than one division it is asked which. */
export function DepartmentPick({ value, hint, onChange, disabled, problem, testId }: { value: string; /** A name that was typed before there was a list. */ hint?: string; onChange: (d: DepartmentChoice) => void; disabled?: boolean; problem?: string; testId: string }) {
  const { choices, setChoices, error } = useJobChoices(), [adding, setAdding] = useState<{ name: string; division: string } | null>(null), [busy, setBusy] = useState(false), [failed, setFailed] = useState("");
  const list = choices?.departments, many = (choices?.divisions.length ?? 0) > 1, now = list?.find((d) => d.id === value);
  const search = useCallback(async (q: string): Promise<PickOption[]> => (list ?? []).filter((d) => d.active && has(many ? `${d.name} ${d.division}` : d.name, q)).map((d) => ({ id: d.id, label: d.name, meta: many ? d.division : undefined })), [list, many]);
  const add = async (name: string, division?: string) => {
    setBusy(true); setFailed("");
    try { const r = await addDepartment(name, division); setChoices(r.choices); setAdding(null); const d = r.choices.departments.find((x) => x.id === r.id); if (d) onChange(d); }
    catch (e) { setFailed(messageOf(e)); } finally { setBusy(false); }
  };
  const bad = failed || problem || error;
  const note = <>{bad ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700" data-testid={`${testId}-problem`}>{bad}</p> : null}
    {now ? <p className="mt-1 text-xs text-foreground-600" data-testid={`${testId}-division`}>Division: {now.division}{now.active ? "" : ". This department is switched off in HR settings."}</p>
      : hint && list && !adding ? <p className="mt-1 text-xs text-foreground-600">“{hint}” was typed here before. Choose it from the list or add it.</p> : null}</>;
  if (adding) return <div className="space-y-3 rounded-md border border-primary-200 bg-primary-50/40 p-3" data-testid={`${testId}-new`}>
    <Field label="New department" required><TextInput value={adding.name} maxLength={80} autoFocus disabled={busy} onChange={(e) => setAdding({ ...adding, name: e.target.value })} data-testid={`${testId}-new-name`} /></Field>
    <Field label="Division" required><Select value={adding.division} disabled={busy} onChange={(e) => setAdding({ ...adding, division: e.target.value })} data-testid={`${testId}-new-division`}><option value="">Choose…</option>{choices?.divisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
    {failed ? <p role="alert" className="text-xs font-medium text-primary-700">{failed}</p> : null}
    <div className="flex justify-end gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => { setAdding(null); setFailed(""); }}>Cancel</Button><Button size="sm" disabled={busy || !adding.division || adding.name.trim().length < 2} onClick={() => void add(adding.name, adding.division)} data-testid={`${testId}-new-save`}>{busy ? "Adding…" : "Add department"}</Button></div></div>;
  return <PickBox label="Department" required chosen={now?.name ?? ""} disabled={disabled || busy} invalid={!!problem} testId={testId} note={note}>{(close) =>
    <SearchPick label="Department" required invalid={!!problem} placeholder={now ? `Now ${now.name}` : "Search or add a department"} addNoun="department" addPlain searchWhenEmpty autoFocus={!!now} openOnMount={!!now} maxLength={80} disabled={disabled || busy || !list} testId={testId} search={search} resetKey={String(list?.length ?? -1)}
      onPick={(o) => { const d = list?.find((x) => x.id === o.id); if (d) { setFailed(""); onChange(d); } close(); }} onAddNew={(t) => { close(); if (many) { setFailed(""); setAdding({ name: t.replace(/\s+/g, " "), division: "" }); } else void add(t); }} onDismiss={close} />}</PickBox>;
}

/** Every active employee, searched by name or email. Two with the same name also show their email. */
export function ManagerPick({ profileId, value, name, email, onChange, disabled, testId }: { profileId: string; value: string; /** The manager who is saved now. */ name?: string | null; email?: string | null; onChange: (id: string) => void; disabled?: boolean; testId: string }) {
  const [people, setPeople] = useState<ManagerChoice[] | null>(null), [failed, setFailed] = useState("");
  useEffect(() => { let live = true; managerChoices(profileId).then((p) => { if (live) setPeople(p); }, (e: unknown) => { if (live) setFailed(messageOf(e)); }); return () => { live = false; }; }, [profileId]);
  const search = useCallback(async (q: string): Promise<PickOption[]> => (people ?? []).filter((p) => has(`${p.name} ${p.email}`, q)).map((p) => ({ id: p.id, label: p.name, meta: p.twin ? p.email : undefined })), [people]);
  const now = people?.find((p) => p.id === value), gone = !!value && !!people && !now;
  return <PickBox label="Manager" chosen={value ? now?.name ?? name ?? "Current manager" : ""} meta={now?.twin ? now.email : gone ? email ?? undefined : undefined} disabled={disabled} testId={testId}
    extra={<button type="button" disabled={disabled} onClick={() => onChange("")} aria-label="Remove manager" className="cursor-pointer font-semibold text-foreground-700 hover:underline disabled:opacity-50" data-testid={`${testId}-remove`}>Remove</button>}
    note={failed ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700">{failed}</p> : gone ? <p className="mt-1 text-xs font-medium text-primary-700">They are not active any more. Choose another manager or remove them.</p> : null}>{(close) =>
    <SearchPick label="Manager" placeholder={now ? `Now ${now.name}` : "Search by name or email"} addNoun="employee" searchWhenEmpty emptyText="No other active employees yet." autoFocus={!!value} openOnMount={!!value} disabled={disabled} testId={testId} search={search} resetKey={String(people?.length ?? -1)} onPick={(o) => { onChange(o.id); close(); }} onDismiss={close} />}</PickBox>;
}
