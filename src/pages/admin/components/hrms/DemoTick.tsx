import { NOTICE } from "@/components/hr/HrUi";

// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): screen only; the server refuses without the tick (fixedRules.ts).
/** Asked before anything is sent to Xero's demo company. */
export function DemoTick({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return <label className={`flex items-start gap-2 ${NOTICE}`} data-testid="xero-demo"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-500" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid="xero-demo-tick" />
    <span><b>Demo Company: do not send real staff details.</b> I am sending test details only.</span></label>;
}
