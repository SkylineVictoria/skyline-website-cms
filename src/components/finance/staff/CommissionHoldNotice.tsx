// COMMISSION-HOLD-VISIBLE (owner 2026-12-18): "Commission on hold: decision needed" on the student's plan / payments card and the
// enrolment's commission screen, as soon as a payment is received for an agent-brought Qualification whose commission is held (the
// Standard 4 check is not settled). Display only: the hold rule is unchanged. Finance roles see it; the database returns nothing to others.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";

// rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
type Hold = { enrolmentId: string; result: "pending" | "prohibited"; reason: string | null };

export default function CommissionHoldNotice({ studentId, enrolmentId }: { studentId?: string; enrolmentId: string }) {
  const [hold, setHold] = useState<Hold | null>(null);
  const load = useCallback(async () => {
    // rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
    const { data, error } = await supabase.rpc("acm_commission_hold", { p_student: studentId ?? null, p_enrolment: enrolmentId });
    if (error) return; // the notice is extra information; the screens show their own errors
    setHold(((data ?? []) as Hold[]).find((h) => h.enrolmentId === enrolmentId) ?? null);
  }, [studentId, enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!hold) return null;
  const prohibited = hold.result === "prohibited";
  // rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
  const title = prohibited ? "Commission not payable: decision recorded" : "Commission on hold: decision needed";
  // rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
  const text = prohibited ? "A payment has been received, but commission on this Qualification is prohibited (Standard 4)."
    : "A payment has been received. Commission on this Qualification stays on hold until the Standard 4 prior-study check is decided (Finance › Commissions › the student's enrolment).";
  // rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
  return <div role="status" data-testid="commission-hold-notice" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
    <p className="font-semibold">{title}</p>
    <p className="text-xs">{text}</p>
  </div>;
}
