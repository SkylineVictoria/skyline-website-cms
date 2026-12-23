/**
 * COMPLIANCE-RULES (owner 2026-12-23, section C4 "What staff see, on the real screens where they work"): one compliance rule's list on
 * an action screen: a green tick or red cross per item, "Add now" opening the right form in a drawer, and the action button locked
 * until all is there. Warn: "Go on anyway" (logged). Block: an Admin may "Override" with a written reason (10 letters or more), for
 * this record and this action only. Switch view is read-only. The database runs the same check on the record (the gate), so a screen
 * that skips this list is still stopped.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import { fileForDb, modeText, oshcGet, oshcSave, ruleLets, ruleOverride, useRuleCheck, visaStepsSave, type RuleCheck, type RuleFix } from "@/lib/complianceRules";

const INPUT = "block w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none";
const BTN = "inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60";

/** The list and its controls; `goOn` is "Go on anyway" (Warn). Use ruleLets(check, goOn) to unlock the action button. */
export default function RuleGate({ check, recheck, goOn = false, setGoOn = () => undefined, testId = "rule-gate", compact = false }: {
  check: RuleCheck | null | undefined; recheck: () => void; goOn?: boolean; setGoOn?: (v: boolean) => void; testId?: string;
  /** compact: the list and Add now only (a status line on a record, not before an action). */
  compact?: boolean;
}) {
  const [form, setForm] = useState<RuleFix | null>(null);
  const [overriding, setOverriding] = useState(false);
  if (check === undefined) return <p className="text-xs text-foreground-500" data-testid={`${testId}-loading`}>Checking the compliance rule…</p>;
  if (check === null) return null;
  if (check.error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid={`${testId}-error`}>{check.error} Nothing can be saved until the check runs.</p>;
  if (check.items.length === 0) return null;
  const all = check.missing.length === 0;
  const tone = all ? "border-emerald-200 bg-emerald-50" : check.mode === "block" && !check.overridden ? "border-red-200 bg-red-50" : "border-amber-200 bg-amber-50";
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${tone}`} data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground-900"><i className="ri-shield-check-line mr-1" aria-hidden="true" />Compliance rule: {check.name}</p>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${check.mode === "block" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`} data-testid={`${testId}-mode`}>{modeText(check.mode)}</span>
      </div>
      <ul className="mt-2 space-y-1.5">
        {check.items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid={`${testId}-item-${i.id}`}>
            {i.ok ? <i className="ri-checkbox-circle-fill text-emerald-600" aria-label="There" /> : <i className="ri-close-circle-fill text-red-600" aria-label="Missing" />}
            <span className="text-foreground-900">{i.label}</span>
            {i.detail ? <span className="text-xs text-foreground-600">{i.detail}</span> : null}
            {!i.ok && i.fix && !check.switchView ? (i.fix.kind === "link"
              ? <Link to={i.fix.to} className="text-xs font-medium text-primary-700 underline" data-testid={`${testId}-add-${i.id}`}>Add now</Link>
              : <button type="button" onClick={() => setForm(i.fix)} className="text-xs font-medium text-primary-700 underline" data-testid={`${testId}-add-${i.id}`}>Add now</button>) : null}
          </li>))}
      </ul>
      {all ? <p className="mt-2 text-xs text-emerald-800">Everything this rule needs is there.</p>
        : check.old ? <p className="mt-2 text-xs text-foreground-700" data-testid={`${testId}-old`}>Started before this rule began: it is on the To fix list in Compliance › Rules and is not stopped.</p>
        : compact ? null
        : check.overridden ? <p className="mt-2 text-xs text-foreground-800" data-testid={`${testId}-overridden`}>An Admin has overridden this rule for this record, once. The next try goes ahead and is logged.</p>
        : check.mode === "warn" ? (
          <label className="mt-2 flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-amber-900">
            <input type="checkbox" checked={goOn} disabled={check.switchView} onChange={(e) => setGoOn(e.target.checked)} data-testid={`${testId}-go-on`} />
            Go on anyway (this rule is on Warn; going on is logged)
          </label>)
        : (
          <div className="mt-2 space-y-2">
            <p className="text-sm text-red-800">This rule is on Block: add what is missing first.</p>
            {check.canOverride ? <button type="button" className={`${BTN} border border-red-300 bg-background-50 text-red-800 hover:bg-red-100`} onClick={() => setOverriding(true)} data-testid={`${testId}-override`}>
              <i className="ri-key-2-line" aria-hidden="true" />Override</button> : null}
          </div>)}
      {check.switchView ? <p className="mt-2 text-xs text-foreground-600">Switch view is read-only.</p> : null}
      {form?.kind === "oshc" ? <OshcDrawer applicationId={form.applicationId} onClose={() => { setForm(null); recheck(); }} /> : null}
      {form?.kind === "visa_steps" ? <VisaStepsDrawer taskId={form.taskId} onClose={() => { setForm(null); recheck(); }} /> : null}
      {overriding ? <OverrideDrawer check={check} onClose={() => { setOverriding(false); recheck(); }} /> : null}
    </div>
  );
}


function OverrideDrawer({ check, onClose }: { check: RuleCheck; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): an override needs a written reason of 10 letters or more (the database checks it too); no configurable value.
  const ok = reason.trim().length >= 10;
  const save = async () => {
    setBusy(true); setError("");
    try { await ruleOverride(check.rule, check.record, check.action, reason.trim()); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Drawer title="Override this rule once" width="narrow" onClose={onClose} testId="rule-override-drawer"
      actions={<button type="button" className={`${BTN} bg-red-600 text-white hover:bg-red-700`} disabled={!ok || busy} onClick={() => void save()} data-testid="rule-override-save">Override for this record</button>}>
      <div className="space-y-3 text-sm">
        <p>The rule &quot;{check.name}&quot; stays on Block. This override lets the next try of this action on this record go ahead, once. It is logged with your name and reason.</p>
        <p className="font-medium">Missing: {check.missing.map((m) => m.label).join(", ")}</p>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">Why (10 letters or more)</span>
          <textarea rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT} data-testid="rule-override-reason" /></label>
        {!ok ? <p className="text-xs text-foreground-500">Write the reason first.</p> : null}
        {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    </Drawer>
  );
}

export function OshcDrawer({ applicationId, onClose }: { applicationId: string; onClose: () => void }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [had, setHad] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { void oshcGet(applicationId).then((o) => { if (o) { setStart(o.start); setEnd(o.end); setHad(o.fileName); } }, () => undefined); }, [applicationId]);
  const ok = Boolean(start && end && end > start && (file || had));
  const save = async () => {
    setBusy(true); setError("");
    try { await oshcSave(applicationId, start, end, file ? await fileForDb(file) : null); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Drawer title="OSHC cover" width="narrow" onClose={onClose} testId="rule-oshc-drawer"
      actions={<button type="button" className={`${BTN} bg-primary-500 text-background-50 hover:bg-primary-600`} disabled={!ok || busy} onClick={() => void save()} data-testid="rule-oshc-save">Save</button>}>
      <div className="space-y-3 text-sm">
        <p className="text-foreground-700">The student&apos;s health cover for their stay: the policy&apos;s start and end dates and the policy file.</p>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">OSHC start date</span>
          <DatePicker type="date" value={start} onChange={(e) => setStart(e.target.value)} className={INPUT} data-testid="rule-oshc-start" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">OSHC end date</span>
          <DatePicker type="date" value={end} onChange={(e) => setEnd(e.target.value)} className={INPUT} data-testid="rule-oshc-end" /></label>
        {start && end && end <= start ? <p className="text-xs text-red-700">The end date must be after the start date.</p> : null}
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">OSHC policy file (PDF or picture, up to 10 MB)</span>
          <input type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block min-h-[44px] text-sm" data-testid="rule-oshc-file" /></label>
        {had && !file ? <p className="text-xs text-foreground-600">On file: {had}</p> : null}
        {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    </Drawer>
  );
}

export function VisaStepsDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const [date, setDate] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [letter, setLetter] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ok = Boolean(date || proof || letter);
  const save = async () => {
    setBusy(true); setError("");
    try { await visaStepsSave(taskId, date || null, proof ? await fileForDb(proof) : null, letter ? await fileForDb(letter) : null); onClose(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Drawer title="PRISMS report and student letter" width="narrow" onClose={onClose} testId="rule-visa-drawer"
      actions={<button type="button" className={`${BTN} bg-primary-500 text-background-50 hover:bg-primary-600`} disabled={!ok || busy} onClick={() => void save()} data-testid="rule-visa-save">Save</button>}>
      <div className="space-y-3 text-sm">
        <p className="text-foreground-700">Add what you have; the change stays Not finished until the PRISMS date, the PRISMS proof and the student letter are all there.</p>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">Date reported in PRISMS</span>
          <DatePicker type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} data-testid="rule-visa-date" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">PRISMS proof (PDF or picture)</span>
          <input type="file" accept=".pdf,image/*" onChange={(e) => setProof(e.target.files?.[0] ?? null)} className="block min-h-[44px] text-sm" data-testid="rule-visa-proof" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">Letter sent to the student (PDF)</span>
          <input type="file" accept=".pdf,image/*" onChange={(e) => setLetter(e.target.files?.[0] ?? null)} className="block min-h-[44px] text-sm" data-testid="rule-visa-letter" /></label>
        {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    </Drawer>
  );
}

/** Give a trainer a class: one rule list per trainer newly given this batch; onOk(false) while any of them is not ready. */
export function TrainerRules({ batchId, trainerIds, onOk }: { batchId: string; trainerIds: string[]; onOk: (ok: boolean) => void }) {
  const [state, setState] = useState<Record<string, boolean>>({});
  const key = trainerIds.join(",");
  useEffect(() => { onOk(trainerIds.every((t) => state[t])); }, [state, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const report = useCallback((id: string, ok: boolean) => setState((cur) => (cur[id] === ok ? cur : { ...cur, [id]: ok })), []);
  if (!trainerIds.length) return null;
  return <div className="space-y-2" data-testid="trainer-rules">{trainerIds.map((t) => <TrainerRule key={t} batchId={batchId} trainerId={t} report={report} />)}</div>;
}

function TrainerRule({ batchId, trainerId, report }: { batchId: string; trainerId: string; report: (id: string, ok: boolean) => void }) {
  const { check, recheck } = useRuleCheck("trainer_class", `${batchId}:${trainerId}`, "give_class");
  const [goOn, setGoOn] = useState(false);
  useEffect(() => { report(trainerId, ruleLets(check, goOn)); }, [check, goOn, trainerId, report]);
  return <RuleGate check={check} recheck={recheck} goOn={goOn} setGoOn={setGoOn} testId={`trainer-rule-${trainerId}`} />;
}
