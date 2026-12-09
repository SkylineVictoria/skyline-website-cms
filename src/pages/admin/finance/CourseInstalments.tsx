// PAYMENT-CHARTS chart 02 (owner 2026-12-09): a course's payment options are its plans in the payment plan library (Finance › Payments ›
// Plan library), shown and edited here inside course setup (after Fees) and on the course page. The older COURSE-INSTALMENTS editor
// (course_instalments_admin) is replaced: it bypassed the approvals and is revoked for signed-in users.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the library fixed to one course; no configurable value.
import LibraryView from "@/pages/admin/finance/payments/LibraryView";
import { useFinanceRoles } from "@/pages/admin/finance/payments/model";

/** One course's library plans (fixedCourseId), or the whole library. `onOpen` is kept for older callers; student plans live on the student's Fees & payments tab. */
export default function CourseInstalments({ fixedCourseId, compact = false }: { onOpen?: (planId: string) => void; fixedCourseId?: string; compact?: boolean }) {
  const roles = useFinanceRoles();
  return <div className="space-y-3" data-testid="course-payment-options">
    {compact ? <p className="text-sm text-foreground-600">The course's payment plans for its tuition fee. Each plan is approved by the RTO Manager and the CEO before students can be offered it.</p> : null}
    <LibraryView roles={roles} fixedCourseId={fixedCourseId} compact={compact || Boolean(fixedCourseId)} />
  </div>;
}
