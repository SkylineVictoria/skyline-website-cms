import { useCallback, useEffect, useState } from "react";
import { ALERT, Badge } from "@/components/hr/HrUi";
import InfoCard from "@/components/hr/InfoCard";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { BalanceTable } from "@/pages/admin/LeaveAdminPage";
import { adjustLeave, leaveBalances, type LeaveBalances } from "@/lib/hrmsApi";
import { hoursLabel } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { reasonMissing } from "@/lib/reason";

/** Staff > Employees > person: the leave balances. Their pay is on the Payroll card. */
export default function LeaveBalancesCard({ profileId, className = "" }: { profileId: string; className?: string }) {
  const [balances, setBalances] = useState<LeaveBalances | null>(null), [error, setError] = useState("");
  const [adjust, setAdjust] = useState<{ leaveTypeId: string; hours: string; reason: string } | null>(null), [dialogError, setDialogError] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setBalances(await leaveBalances(profileId)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The leave balances could not be loaded."); }
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const saveAdjust = async () => {
    if (!adjust) return;
    setBusy(true); setDialogError("");
    try { setBalances(await adjustLeave(profileId, adjust.leaveTypeId, Number(adjust.hours), adjust.reason)); setAdjust(null); }
    catch (e) { setDialogError(e instanceof Error ? e.message : "The balance could not be adjusted."); }
    finally { setBusy(false); }
  };
  const first = balances?.balances.find((b) => b.requiresBalance), annual = balances?.balances.find((b) => b.code === "annual"), open = (leaveTypeId: string) => { setAdjust({ leaveTypeId, hours: "", reason: "" }); setDialogError(""); };
  return (
    <InfoCard title="Leave" testId="staff-leave-balances" className={className} action="Adjust" onEdit={first ? () => open(first.leaveTypeId) : undefined}
      status={annual?.requiresBalance ? <Badge tone="muted">{hoursLabel(annual.balanceHours)} annual leave</Badge> : null}
      editing={adjust && balances ? <form className="space-y-3" onSubmit={(e) => e.preventDefault()} data-testid="staff-leave-adjust">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Leave type"><Select value={adjust.leaveTypeId} onChange={(e) => setAdjust({ ...adjust, leaveTypeId: e.target.value })}>
          {balances.balances.filter((b) => b.requiresBalance).map((b) => <option key={b.leaveTypeId} value={b.leaveTypeId}>{b.name}</option>)}
        </Select></Field>
        <Field label="Hours (negative to deduct)" required><TextInput type="number" step="0.25" value={adjust.hours} onChange={(e) => setAdjust({ ...adjust, hours: e.target.value })} data-testid="staff-leave-adjust-hours" /></Field></div>
        <ReasonBox rows={2} value={adjust.reason} onChange={(reason) => setAdjust({ ...adjust, reason })} testId="staff-leave-adjust-reason" />
        {dialogError ? <p role="alert" className={ALERT}>{dialogError}</p> : null}
        <div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => setAdjust(null)}>Cancel</Button><NeedsButton size="sm" missing={[Number(adjust.hours) ? "" : "the hours", reasonMissing(adjust.reason)]} disabled={busy} onClick={() => void saveAdjust()} data-testid="staff-leave-adjust-save">{busy ? "Saving…" : "Save"}</NeedsButton></div>
      </form> : null}>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
      {balances ? <BalanceTable data={balances} onAdjust={open} /> : error ? null : <LoadingState variant="table" rows={3} label="Loading leave balances" />}
    </InfoCard>
  );
}
