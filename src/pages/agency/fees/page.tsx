// PORTAL-MENU-SPLIT (owner, 2026-12-04: "Fees should be My fees on the menu"): the student's invoices, what was the Fees tab of My record.
// PAYMENT-CHARTS (2026-12-09): the plan per Qualification, the overdue payment, Pay early, invoices, receipts and notices (MyPayments).
import { PaymentNoticeList } from "@/components/finance/PaymentNotices";
import MyPayments from "@/components/finance/MyPayments";
import RefundForms from "@/components/finance/RefundForms";
import { PageHeading } from "@/pages/agency/components/PortalUI";

/** Student portal › Fees & payments (FEES-PAYMENTS-NAME, owner 2026-12-09; was My fees). */
export default function MyFeesPage() {
  return <div data-testid="my-fees">
    <PageHeading eyebrow="Study" title="Fees & payments" description="Your payment plan, invoices and receipts, what is paid and what is still due. Pay online by card." />
    {/* // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value. */}
    {/* REFUND-RULES (owner 2026-12-16): the refund form after a withdrawal, first */}
    <div className="mt-5"><RefundForms /></div>
    <div className="mt-5"><MyPayments /></div>
    <div className="mt-5"><PaymentNoticeList /></div>
  </div>;
}
