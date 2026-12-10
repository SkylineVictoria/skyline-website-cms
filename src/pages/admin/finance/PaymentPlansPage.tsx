// PAYMENT-CHARTS (owner 2026-12-09): the old Finance › Payment plans page (payment_plan_admin, revoked for signed-in users) is replaced by
// Finance › Payments › Plan library; student plans are on each student's Fees & payments tab. The old address keeps working.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the old address points at the library; no configurable value.
import { Navigate } from "react-router-dom";

export default function PaymentPlansPage() {
  return <Navigate to="/admin/finance/payments?view=library" replace />;
}
