// HR-PEOPLE-CLEAR (owner 2026-12-30): the one form that changes a leave balance by hand: on an employee's Leave tab and in HR › Leave (Balances, Opening balances).
// It asks first what is being done, takes days or hours, has Add and Take off instead of a minus sign, and says what the balance is now and will be.
// rule-policy: technical hr-people-clear 2026-12-30 owner (HR-PEOPLE-CLEAR): the form only; who may do it, the reason and the two entry kinds are checked by the database (hr_admin_leave_adjust); no configurable value.
import { useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Choice } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { adjustLeave, leaveBalances, type LeaveBalances } from "@/lib/hrmsApi";
import { plainDays, plainHours, round2, STARTING_REASON } from "@/lib/leaveWords";
import { reasonMissing } from "@/lib/reason";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";

type Kind = "opening" | "adjustment";
const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: "opening", label: "Set the starting balance from the old payroll", hint: "Type the whole balance as it should be today." },
  { id: "adjustment", label: "Fix a mistake", hint: "Add days or hours, or take them off." },
];
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "The balance could not be saved.");

export default function CorrectBalance({ profileId, name, data: given, first, kind: start = "", onClose, onSaved }: {
  profileId: string; name: string; data?: LeaveBalances | null; /** The leave type to start with. */ first?: string; kind?: Kind | ""; onClose: () => void; onSaved: (text: string, next: LeaveBalances) => void;
}) {
  const [data, setData] = useState<LeaveBalances | null>(given ?? null), [kind, setKind] = useState<Kind | "">(start), [typeId, setTypeId] = useState(first ?? ""), [unit, setUnit] = useState<"days" | "hours">("days"), [way, setWay] = useState<"add" | "off" | "">("");
  const [amount, setAmount] = useState(""), [reason, setReason] = useState(start === "opening" ? STARTING_REASON : ""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { if (given) return; let live = true; leaveBalances(profileId).then((d) => { if (live) setData(d); }, (e: unknown) => { if (live) setError(messageOf(e)); }); return () => { live = false; }; }, [given, profileId]);
  const types = (data?.balances ?? []).filter((b) => b.requiresBalance), type = types.find((b) => b.leaveTypeId === typeId) ?? types[0], daily = Number(data?.dailyHours ?? 0), now = Number(type?.balanceHours ?? 0);
  const typed = amount.trim() === "" ? NaN : Number(amount), hours = Number.isFinite(typed) && typed >= 0 ? round2(unit === "days" ? typed * daily : typed) : null;
  const change = hours === null || !kind ? null : kind === "opening" ? round2(hours - now) : !way ? null : way === "add" ? hours : -hours;
  const pick = (next: Kind) => { setKind(next); setReason((r) => (next === "opening" ? r || STARTING_REASON : r === STARTING_REASON ? "" : r)); };
  const save = async () => {
    if (!type || !change || !kind) return;
    setBusy(true); setError("");
    try { const next = await adjustLeave(profileId, type.leaveTypeId, change, reason.trim(), kind); onSaved(`${type.name}: ${plainHours(now)} before, ${plainHours(now + change)} now.`, next); }
    catch (e) { setError(messageOf(e)); setBusy(false); }
  };
  const missing = [!kind ? "what you want to do" : "", kind === "adjustment" && !way ? "Add or Take off" : "", !kind ? "" : hours === null ? `the ${unit}` : change === 0 ? (kind === "opening" ? "another balance than now" : `more than 0 ${unit}`) : "", kind ? reasonMissing(reason) : ""];
  return <Modal open title={`Correct a balance: ${name}`} width="max-w-lg" closable={!busy} onClose={onClose} footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
    <NeedsButton missing={missing} disabled={busy || !type} onClick={() => void save()} data-testid="leave-correct-save">{busy ? "Saving…" : "Save"}</NeedsButton></>}>
    {!data ? error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" rows={4} label="Loading their balances" /> : <div className="space-y-4" data-testid="leave-correct">
      <fieldset className="space-y-2"><legend className="mb-1.5 text-label font-medium text-foreground-800">What do you want to do?</legend>
        {KINDS.map((k) => <label key={k.id} className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm ${kind === k.id ? "border-primary-500 bg-primary-50" : "border-background-300 hover:bg-background-100"}`}>
          <input type="radio" name="leave-correct-kind" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-500" checked={kind === k.id} disabled={busy} onChange={() => pick(k.id)} data-testid={`leave-correct-${k.id}`} />
          <span className="min-w-0"><b className="font-semibold text-foreground-950">{k.label}</b><span className="block text-foreground-600">{k.hint}</span></span></label>)}</fieldset>
      {kind ? <>
        <Field label="Leave type"><Select value={type?.leaveTypeId ?? ""} disabled={busy} onChange={(e) => setTypeId(e.target.value)} data-testid="leave-correct-type">{types.map((b) => <option key={b.leaveTypeId} value={b.leaveTypeId}>{b.name}</option>)}</Select></Field>
        <div className="flex flex-wrap items-end gap-3">
          {kind === "adjustment" ? <Choice label="Add or take off" active={way} onPick={(id) => setWay(id as "add" | "off")} items={[{ id: "add", label: "Add" }, { id: "off", label: "Take off" }]} testId="leave-correct-way" /> : null}
          <div className="w-32"><Field label={kind === "opening" ? "Balance today" : "How much"} required><TextInput type="number" inputMode="decimal" min="0" step="any" value={amount} disabled={busy} onChange={(e) => setAmount(e.target.value)} data-testid="leave-correct-amount" /></Field></div>
          <Choice label="Days or hours" active={unit} onPick={(id) => setUnit(id as "days" | "hours")} items={[{ id: "days", label: "Days" }, { id: "hours", label: "Hours" }]} testId="leave-correct-unit" />
        </div>
        <p className="rounded-md bg-background-100 px-3 py-2 text-sm text-foreground-900" role="status" data-testid="leave-correct-after">Now <b className="font-semibold">{plainHours(now)}</b>{change ? <>, after <b className="font-semibold">{plainHours(now + change)}</b> ({plainDays(now + change, daily)})</> : null}
          <span className="block text-xs text-foreground-600">Their day is {plainHours(daily)}.</span></p>
        <ReasonBox rows={2} value={reason} onChange={setReason} hint="Kept in their history" testId="leave-correct-reason" />
      </> : null}
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    </div>}</Modal>;
}
