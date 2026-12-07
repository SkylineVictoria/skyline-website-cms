// PORTAL-MENU-SPLIT (owner, 2026-12-04: "Fees should be My fees on the menu"): the student's invoices, what was the Fees tab of My record.
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import { MyPaymentPlan } from "@/components/finance/PaymentNotices";
import { PageHeading } from "@/pages/agency/components/PortalUI";

/** Student portal › My fees: every invoice of the signed-in student with totals, read-only. */
export default function MyFeesPage() {
  return <div data-testid="my-fees">
    <PageHeading eyebrow="Study" title="My fees" description="Your invoices, what is paid and what is still due." />
    {/* // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value. */}
    {/* PAYMENT-PLANS (owner 2026-12-07): notices, Pay by card and the plan schedule. */}
    <div className="mt-5"><MyPaymentPlan /></div>
    <div className="mt-5"><StudentFeesPanel mine /></div>
  </div>;
}
