import { useDataChanged } from "@/lib/liveData";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, LINK, NOTICE, Saved } from "@/components/hr/HrUi";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { STAFF_XERO_PATH } from "@/pages/admin/lib/staffRoutes";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Card, Field, Select, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { BalanceTable } from "@/pages/admin/LeaveAdminPage";
import { adjustLeave, getEmployeePay, leaveBalances, saveEmployeePay, xeroCall, type EmployeePay, type EmployeePayForm, type LeaveBalances } from "@/lib/hrmsApi";
import { WEEKDAY_SHORT, fmtDateTime, hoursLabel, money, weekdayNames } from "@/lib/hrTime";
import { hrNumber } from "@/lib/hrRules";
import { XeroFillDrawer, XeroUpdateDrawer } from "./XeroPeopleDrawers";
import { XeroOffer } from "./XeroPay";
import { payText, xeroBlocked, xeroMatched } from "./xeroText";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-xs font-medium text-foreground-600">{label}</dt><dd className="text-sm text-foreground-900">{children || "—"}</dd></div>;
}

/** Staff > Employees > person: the pay setup (schedule, basis, rate, ordinary hours, usual days, award, Xero id) and the leave balances. */
export default function PaySetupCard({ profileId, hasEmployment }: { profileId: string; hasEmployment: boolean }) {
  const [pay, setPay] = useState<EmployeePay | null>(null);
  const [balances, setBalances] = useState<LeaveBalances | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<EmployeePayForm | null>(null);
  const [adjust, setAdjust] = useState<{ leaveTypeId: string; hours: string; reason: string } | null>(null);
  const [dialogError, setDialogError] = useState(""); const [busy, setBusy] = useState(false);
  // XERO-PAY-SYNC: the pay in Xero, and the question whether a change goes there too
  const [ok, setOk] = useState(false), [failed, setFailed] = useState(""), [notice, setNotice] = useState(""), [side, setSide] = useState<"" | "update" | "fill">("");

  const load = useCallback(async () => {
    try { setError(""); const [p, b] = await Promise.all([getEmployeePay(profileId), leaveBalances(profileId)]); setPay(p); setBalances(b); }
    catch (e) { setError(e instanceof Error ? e.message : "The pay setup could not be loaded."); }
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const open = () => {
    if (!pay) return;
    setEditing({ payScheduleId: pay.payScheduleId ?? "", payBasis: pay.payBasis ?? "", rate: pay.rate === null ? "" : String(pay.rate), ordinaryHoursWeek: pay.ordinaryHoursWeek === null ? "" : String(pay.ordinaryHoursWeek), usualWorkDays: pay.usualWorkDays ?? pay.effectiveUsualWorkDays, award: pay.award ?? "" });
    setDialogError(""); setOk(false); setFailed("");
  };
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
  const x = pay?.xero ?? null, person = x?.person ?? null, matched = xeroMatched(x), row = person?.compare.find((c) => c.field === "pay") ?? null;
  const amount = Number(editing?.rate) > 0 ? Number(editing?.rate).toFixed(2) : "", next = editing ? { kind: editing.payBasis, amount, hoursWeek: editing.payBasis === "salary" ? editing.ordinaryHoursWeek || (pay?.ordinaryHoursWeek === null ? String(pay.effectiveOrdinaryHoursWeek) : "") : "" } : null;
  const payChanged = !!editing && !!pay && (editing.payBasis !== (pay.payBasis ?? "") || Number(editing.rate || 0) !== Number(pay.rate ?? 0) || (editing.payBasis === "salary" && editing.ordinaryHoursWeek !== (pay.ordinaryHoursWeek === null ? "" : String(pay.ordinaryHoursWeek))));
  const offer = matched && !!row && !!next?.kind && !!amount && (payChanged || !!failed) && payText(next) !== row.there;
  const payNote = !offer ? "" : row.state === "unread" ? "The pay in Xero was not read yet. Press Read now under Pay setup first" : row.state === "payroll" ? row.note : x?.pay?.kind && x.pay.kind !== next?.kind ? "Moving somebody between hourly and salary is done by payroll in Xero" : "";
  const offerWhy = !offer ? "" : payNote || xeroBlocked(x!) || (x!.isDemo && !ok ? "Tick the Demo Company box first." : "");
  const save = async (toXero = false) => {
    if (!editing) return;
    const seen = row?.there ?? "";
    setBusy(true); setDialogError(""); setFailed("");
    try {
      if (!failed || payChanged) { setPay({ ...(await saveEmployeePay(profileId, editing)), schedules: pay?.schedules }); setBalances(await leaveBalances(profileId)); }
      if (toXero) {
        try { await xeroCall({ action: "update", profileId, fields: ["pay"], seen: { pay: seen }, confirmDemo: ok }); setNotice("Saved here and in Xero."); }
        catch (e) { setFailed(e instanceof Error ? e.message : "Xero could not be reached."); setPay(await getEmployeePay(profileId)); return; }
        setPay(await getEmployeePay(profileId));
      }
      setEditing(null);
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The pay setup could not be saved."); }
    finally { setBusy(false); }
  };
  const readNow = async () => {
    setBusy(true); setError("");
    try { await xeroCall({ action: "details", profileIds: [profileId] }); setPay(await getEmployeePay(profileId)); }
    catch (e) { setError(e instanceof Error ? e.message : "Xero could not be read."); } finally { setBusy(false); }
  };
  const mine = pay ? (pay.payBasis === "salary" ? `Salary ${money(pay.rate)} a year` : pay.payBasis === "hourly" ? `Hourly ${money(pay.rate)}` : "") : "";
  const small = (text: React.ReactNode) => <span className="block text-xs text-foreground-600">{text}</span>;
  /** The pay in Xero is the current pay of a matched person; never without the time it was read. */
  const current = !x?.connected && !person?.xeroEmployeeId ? mine : !x?.inPayroll ? mine : !person?.xeroEmployeeId ? (mine ? <>{mine}{small("Not in Xero yet")}</> : "")
    : !row || row.state === "unread" ? <>{mine}{small("In Skyline. The pay in Xero was not read yet.")}<button type="button" className={`${LINK} text-xs`} disabled={busy || !x?.connected} onClick={() => void readNow()} data-testid="staff-pay-read">{busy ? "Reading…" : "Read now"}</button></>
    : row.there ? <>{row.there}{small(`From Xero, read ${fmtDateTime(person.detailsAt)}`)}</> : <>{mine}{small(`Not in Xero yet, read ${fmtDateTime(person.detailsAt)}`)}</>;
  const differs = matched && !!row && (row.state === "different" || row.state === "missing_there" || (row.state === "payroll" && !!row.here));
  const saveAdjust = async () => {
    if (!adjust) return;
    setBusy(true); setDialogError("");
    try { setBalances(await adjustLeave(profileId, adjust.leaveTypeId, Number(adjust.hours), adjust.reason)); setAdjust(null); }
    catch (e) { setDialogError(e instanceof Error ? e.message : "The balance could not be adjusted."); }
    finally { setBusy(false); }
  };
  const toggleDay = (d: number) => editing && setEditing({ ...editing, usualWorkDays: editing.usualWorkDays.includes(d) ? editing.usualWorkDays.filter((x) => x !== d) : [...editing.usualWorkDays, d].sort() });

  return (
    <>
      <Card className="mt-6 p-5"><div data-testid="staff-pay-setup">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-base font-bold text-foreground-950">Pay setup</h2>
          <Button size="sm" variant="outline" disabled={!pay || !hasEmployment} title={hasEmployment ? "" : "Add the employment details first"} onClick={open} data-testid="staff-pay-edit">{pay?.payScheduleId ? "Edit pay setup" : "Set up pay"}</Button>
        </div>
        {error ? <p role="alert" className={`mb-3 ${ALERT}`}>{error}</p> : null}
        <Saved text={notice} onDone={() => setNotice("")} />
        {differs && row ? <div className={`mb-3 ${NOTICE}`} data-testid="staff-pay-differs">
          <p className="text-sm"><b>{row.state === "different" ? "The pay is different in Xero." : row.state === "missing_there" ? "Xero has no pay for them yet." : "Payroll sets this pay in Xero."}</b></p>
          <dl className="mt-1 grid gap-1 text-sm sm:grid-cols-2"><div><dt className="text-xs text-foreground-600">Skyline</dt><dd className="tabular-nums">{row.here}</dd></div><div><dt className="text-xs text-foreground-600">Xero, read {fmtDateTime(person?.detailsAt)}</dt><dd className="tabular-nums">{row.there || "Blank"}</dd></div></dl>
          {row.note ? <p className="mt-1 text-xs text-foreground-700">{row.note}.</p> : null}
          {row.send || row.fill ? <div className="mt-2 flex flex-wrap gap-2">
            {row.send ? <Button size="sm" disabled={busy || !!xeroBlocked(x!)} title={xeroBlocked(x!)} onClick={() => setSide("update")} data-testid="staff-pay-update">Update in Xero</Button> : null}
            {row.fill && row.there ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setSide("fill")} data-testid="staff-pay-take">Take Xero's amount</Button> : null}</div> : null}
          {row.send && xeroBlocked(x!) ? <p className="mt-1 text-xs text-foreground-700">{xeroBlocked(x!)}</p> : null}
        </div> : null}
        {pay ? (
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Row label="Pay schedule">{pay.payScheduleName ?? <span className="text-foreground-950">Not on a schedule</span>}</Row>
            <Row label="Pay"><span data-testid="staff-pay-current">{current || "—"}</span></Row>
            <Row label="Ordinary hours / week">{hoursLabel(pay.effectiveOrdinaryHoursWeek)}{pay.ordinaryHoursWeek === null ? <span className="ml-1 text-xs text-foreground-500">(default)</span> : null}</Row>
            <Row label="Usual work days">{weekdayNames(pay.effectiveUsualWorkDays)} · {hoursLabel(pay.dailyHours)} a day</Row>
            <Row label="Award">{pay.award}</Row>
            {/* XERO-EMPLOYEE-EXCHANGE (2026-12-28): the match is made in one place, HR › Xero export */}
            <Row label="Xero employee">{pay.xeroEmployeeId ? pay.xeroEmployeeName || pay.xeroEmployeeId : <Link to={STAFF_XERO_PATH} className={LINK}>Not matched yet</Link>}</Row>
          </dl>
        ) : error ? null : <LoadingState variant="panel" rows={2} label="Loading the pay setup" />}
      </div></Card>
      <Card className="mt-6 p-5"><div data-testid="staff-leave-balances">
        <h2 className="mb-3 font-heading text-base font-bold text-foreground-950">Leave balances</h2>
        {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
        {balances ? <BalanceTable data={balances} onAdjust={(leaveTypeId) => { setAdjust({ leaveTypeId, hours: "", reason: "" }); setDialogError(""); }} /> : error ? null : <LoadingState variant="table" rows={3} label="Loading leave balances" />}
      </div></Card>
      {side === "update" && person ? <XeroUpdateDrawer person={person} only={["pay"]} demo={!!x?.isDemo} blocked={xeroBlocked(x!)} onClose={() => setSide("")} onDone={(text) => { setSide(""); setNotice(text); void load(); }} /> : null}
      {side === "fill" && person ? <XeroFillDrawer people={[person]} only={["pay"]} onClose={() => setSide("")} onDone={(text) => { setSide(""); setNotice(text); void load(); }} /> : null}
      <Modal open={editing !== null} title="Pay setup" closable={!busy} fresh={failed && !payChanged ? "saved" : ""} onClose={() => setEditing(null)}
        footer={<><Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>{failed ? "Close" : "Cancel"}</Button>
          {!failed || payChanged ? <Button variant={offer ? "outline" : "primary"} disabled={busy} onClick={() => void save()} data-testid="staff-pay-save">{busy ? "Saving…" : offer ? "Save here only" : "Save"}</Button> : null}
          {offer && !payNote ? <Button disabled={busy || !!offerWhy} title={offerWhy} onClick={() => void save(true)} data-testid="staff-pay-save-xero">{busy ? "Saving…" : failed && !payChanged ? "Retry" : "Save and update Xero"}</Button> : null}</>}>
        {editing && pay ? (
          <div className="space-y-3" data-testid="staff-pay-dialog">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Pay schedule"><Select value={editing.payScheduleId} onChange={(e) => setEditing({ ...editing, payScheduleId: e.target.value })} data-testid="staff-pay-schedule">
                <option value="">Not on a schedule</option>{(pay.schedules ?? []).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.frequency})</option>)}
              </Select></Field>
              <Field label="Pay basis"><Select value={editing.payBasis} onChange={(e) => setEditing({ ...editing, payBasis: e.target.value as EmployeePayForm["payBasis"] })} data-testid="staff-pay-basis">
                <option value="">Not set</option><option value="salary">Salary (annual)</option><option value="hourly">Hourly</option>
              </Select></Field>
              <Field label={editing.payBasis === "hourly" ? "Hourly rate (AUD)" : "Annual salary (AUD)"} hint={matched ? "Xero pays by the amount in Xero. After a change you choose whether Xero gets it too." : x?.inPayroll === false ? undefined : "Goes to Xero when they are added there."}><TextInput type="number" step="0.01" min="0" value={editing.rate} onChange={(e) => setEditing({ ...editing, rate: e.target.value })} data-testid="staff-pay-rate" /></Field>
              <Field label="Ordinary hours per week" hint={`Blank = the HR default (${pay.effectiveOrdinaryHoursWeek} h); at most ${hrNumber("hrms.staff_weekly_hours_cap", 80)} h`}><TextInput type="number" step="0.5" min="1" max={hrNumber("hrms.staff_weekly_hours_cap", 80)} value={editing.ordinaryHoursWeek} onChange={(e) => setEditing({ ...editing, ordinaryHoursWeek: e.target.value })} data-testid="staff-pay-hours" /></Field>
              <Field label="Award (optional)"><TextInput maxLength={150} value={editing.award} onChange={(e) => setEditing({ ...editing, award: e.target.value })} /></Field>
            </div>
            <div>
              <span className="mb-1.5 block text-label font-medium text-foreground-800">Usual work days</span>
              <div className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5, 6, 7].map((d) => <label key={d} className="inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={editing.usualWorkDays.includes(d)} onChange={() => toggleDay(d)} /> {WEEKDAY_SHORT[d]}</label>)}</div>
            </div>
            {offer && row && x ? <><XeroOffer pay now={row.there} next={payText(next)} note={payNote} demo={x.isDemo} ok={ok} onOk={setOk} failed={failed} />{offerWhy && !payNote ? <p className="text-sm text-foreground-700">{offerWhy}</p> : null}</> : null}
            {dialogError ? <p role="alert" className={ALERT} data-testid="staff-pay-error">{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
      <Modal open={adjust !== null} title="Adjust a leave balance" onClose={() => setAdjust(null)}
        footer={<><Button variant="outline" disabled={busy} onClick={() => setAdjust(null)}>Cancel</Button><NeedsButton missing={[Number(adjust?.hours) ? "" : "the hours", reasonMissing(adjust?.reason ?? "")]} disabled={busy} onClick={() => void saveAdjust()} data-testid="staff-leave-adjust-save">Save</NeedsButton></>}>
        {adjust && balances ? (
          <div className="space-y-3">
            <Field label="Leave type"><Select value={adjust.leaveTypeId} onChange={(e) => setAdjust({ ...adjust, leaveTypeId: e.target.value })}>
              {balances.balances.filter((b) => b.requiresBalance).map((b) => <option key={b.leaveTypeId} value={b.leaveTypeId}>{b.name}</option>)}
            </Select></Field>
            <Field label="Hours (negative to deduct)" required><TextInput type="number" step="0.25" value={adjust.hours} onChange={(e) => setAdjust({ ...adjust, hours: e.target.value })} data-testid="staff-leave-adjust-hours" /></Field>
            <ReasonBox rows={2} value={adjust.reason} onChange={(reason) => setAdjust({ ...adjust, reason })} testId="staff-leave-adjust-reason" />
            {dialogError ? <p role="alert" className={ALERT}>{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
