import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/hrTime";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { Link } from "react-router-dom";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { EMPLOYMENT_TYPE_LABEL, STAFF_EMPLOYMENT_TYPES, typeOptions } from "@/lib/jobs";
import { adminListStaff, adminSaveEmployment, type StaffDetail, type StaffEmployment, type StaffEmploymentForm, type StaffListRow } from "@/lib/staffApi";
import { listLocations, saveStartDate, staffXero, xeroCall, type HrLocation, type XeroStaff } from "@/lib/hrmsApi";
import ReasonBox from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { XeroOffer } from "./XeroPay";
import { detailText, xeroBlocked, xeroMatched } from "./xeroText";
import { STAFF_LOCATIONS_PATH } from "@/pages/admin/lib/staffRoutes";


/**
 * The employment fields of hr.employment (HR-02j; 2026-11-11: the work location is picked from HRMS > Locations and the job type is
 * Full time, Part time or Contract). The manager is an active employee (searched by name); the joining date is set with the pay
 * details, and for active people it is changed here with a reason (XERO-PAY-SYNC). Used on the onboarding page and on Staff > Employees for active people.
 */
export default function EmploymentDialog({ profileId, employment, active = false, onClose, onSaved }: {
  profileId: string; /** They work here already: the start date can be changed. */ active?: boolean; employment: StaffEmployment | null; onClose: () => void; onSaved: (detail: StaffDetail) => void;
}) {
  const [form, setForm] = useState<StaffEmploymentForm>({
    department: employment?.department ?? "", jobTitle: employment?.jobTitle ?? "",
    employmentType: employment?.employmentType === "casual" ? "" : (employment?.employmentType ?? ""), managerId: employment?.managerId ?? "", locationId: employment?.locationId ?? "",
  });
  const [managerSearch, setManagerSearch] = useState("");
  const [managers, setManagers] = useState<StaffListRow[]>([]);
  const [locations, setLocations] = useState<HrLocation[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<StaffEmploymentForm>) => setForm((f) => ({ ...f, ...p }));
  // XERO-PAY-SYNC: the start date of somebody who works here, with a reason; Xero gets it when the admin says so
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
  const [saved, setSaved] = useState(employment?.joiningDate ?? ""), [start, setStart] = useState(employment?.joiningDate ?? ""), [reason, setReason] = useState(""), [warning, setWarning] = useState("");
  const [x, setX] = useState<XeroStaff | null>(null), [ok, setOk] = useState(false), [failed, setFailed] = useState("");
  useEffect(() => { if (!active) return; let live = true; staffXero(profileId).then((r) => { if (live) setX(r); }, () => undefined); return () => { live = false; }; }, [active, profileId]);
  const moved = active && start !== saved, row = x?.person?.compare.find((c) => c.field === "startDate"), offer = xeroMatched(x) && !!row && !!start && (moved || !!failed) && row.there !== start;
  const needs = moved ? [start ? "" : "the start date", reasonMissing(reason)].filter(Boolean) : [], offerWhy = offer ? xeroBlocked(x!) || (x!.isDemo && !ok ? "Tick the Demo Company box first." : "") : "";

  useEffect(() => {
    let live = true;
    listLocations().then((rows) => { if (live) setLocations(rows); }, () => { if (live) setLocations([]); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void adminListStaff(["active"], managerSearch, 25, 0).then((data) => { if (current) setManagers(data.rows.filter((m) => m.id !== profileId)); }, () => { if (current) setManagers([]); });
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [managerSearch, profileId]);

  const save = async (toXero = false) => {
    setBusy(true); setError(""); setFailed("");
    try {
      if (moved) {
        const r = await saveStartDate(profileId, start, reason, !!warning);
        if ("warning" in r) { setWarning(r.warning); return; }
        setSaved(start); setWarning(""); setReason("");
      }
      const detail = await adminSaveEmployment(profileId, form);
      if (toXero) {
        try { await xeroCall({ action: "update", profileId, fields: ["startDate"], seen: { startDate: row?.there ?? "" }, confirmDemo: ok }); }
        catch (e) { setFailed(e instanceof Error ? e.message : "Xero could not be reached."); setX(await staffXero(profileId)); return; }
      }
      onSaved(detail);
    }
    catch (e) { setError(e instanceof Error ? e.message : "The employment details could not be saved."); }
    finally { setBusy(false); }
  };
  const currentManager = employment?.managerId && !managers.some((m) => m.id === employment.managerId) ? { id: employment.managerId, name: employment.managerName ?? "Current manager" } : null;
  const choices = (locations ?? []).filter((l) => l.isActive || l.id === form.locationId);
  return (
    <Modal closable={!busy} open title="Employment details" fresh={failed && !moved ? "saved" : ""} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button variant="outline" disabled={busy} onClick={onClose}>{failed ? "Close" : "Cancel"}</Button><Button variant={offer ? "outline" : "primary"} disabled={busy || needs.length > 0} title={needs.length ? `Still needed: ${needs.join(" and ")}` : ""} onClick={() => void save()} data-testid="staff-employment-save">{busy ? "Saving…" : `${warning ? "Save anyway" : "Save"}${offer ? (warning ? ", here only" : " here only") : ""}`}</Button>
        {offer ? <Button disabled={busy || needs.length > 0 || !!offerWhy} title={needs.length ? `Still needed: ${needs.join(" and ")}` : offerWhy} onClick={() => void save(true)} data-testid="staff-employment-save-xero">{busy ? "Saving…" : failed && !moved ? "Retry" : `${warning ? "Save anyway" : "Save"} and update Xero`}</Button> : null}</>}>
      <div className="space-y-3" data-testid="staff-employment-dialog">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Job title"><TextInput maxLength={150} value={form.jobTitle} onChange={(e) => patch({ jobTitle: e.target.value })} data-testid="staff-employment-title" /></Field>
          <Field label="Department"><TextInput maxLength={120} value={form.department} onChange={(e) => patch({ department: e.target.value })} data-testid="staff-employment-department" /></Field>
          <Field label="Job type"><Select value={form.employmentType} onChange={(e) => patch({ employmentType: e.target.value as StaffEmploymentForm["employmentType"] })} data-testid="staff-employment-type">
            <option value="">Not set</option>{typeOptions(STAFF_EMPLOYMENT_TYPES, form.employmentType).map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as keyof typeof EMPLOYMENT_TYPE_LABEL] ?? t}</option>)}
          </Select></Field>
          <Field label="Work location" hint={locations && locations.length === 0 ? "No locations yet: add one under HR › Locations." : undefined}>
            <Select value={form.locationId} onChange={(e) => patch({ locationId: e.target.value })} data-testid="staff-employment-location">
              <option value="">Not set</option>
              {choices.map((l) => <option key={l.id} value={l.id}>{l.name}{l.isActive ? "" : " (inactive)"}</option>)}
            </Select>
          </Field>
          <Field label="Find a manager" hint="Active employees only."><TextInput placeholder="Search by name or email" value={managerSearch} onChange={(e) => setManagerSearch(e.target.value)} /></Field>
          <Field label="Manager"><Select value={form.managerId} onChange={(e) => patch({ managerId: e.target.value })} data-testid="staff-employment-manager">
            <option value="">No manager assigned</option>
            {currentManager ? <option value={currentManager.id}>{currentManager.name}</option> : null}
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
          </Select></Field>
        </div>
        <p className="text-xs text-foreground-600">
          Locations are managed under <Link to={STAFF_LOCATIONS_PATH} className="font-semibold text-foreground-950 hover:underline">HR › Locations</Link>. The pay type (fortnightly or monthly) is the pay schedule chosen in the pay details.
          {active ? null : <>The start date comes from the pay details and is confirmed at activation{employment?.joiningDate ? ` (${fmtDate(employment.joiningDate)})` : ""}.</>}
        </p>
        {active ? <div className="space-y-3 border-t border-background-200 pt-3">
          <Field label="Start date" hint="A past date is fine."><TextInput type="date" value={start} disabled={busy} onChange={(e) => { setStart(e.target.value); setWarning(""); }} data-testid="staff-start-date" /></Field>
          {moved ? <ReasonBox rows={2} value={reason} onChange={setReason} label="Why the start date changes" testId="staff-start-reason" /> : null}
          {warning ? <p role="alert" className={ALERT} data-testid="staff-start-warning">{warning} Check the date, or press Save anyway.</p> : null}
          {offer && x ? <XeroOffer now={detailText("startDate", row?.there ?? "")} next={detailText("startDate", start)} demo={x.isDemo} ok={ok} onOk={setOk} failed={failed} /> : null}
          {needs.length ? <p className="text-sm text-foreground-700">Still needed: {needs.join(" and ")}.</p> : offerWhy ? <p className="text-sm text-foreground-700">{offerWhy}</p> : null}
        </div> : null}
        {error ? <p role="alert" className={ALERT} data-testid="staff-employment-error">{error}</p> : null}
      </div>
    </Modal>
  );
}
