// PAYMENT-PLANS (owner, 2026-12-07), replaced by PAYMENT-CHARTS (owner 2026-12-09): the old payment_plan_admin / course_instalments_admin
// editors are revoked for signed-in users. Library plans: src/pages/admin/finance/payments (payment_library_admin); a student's plan: the
// staff student tab (student_payment_plan_admin); the portal: src/lib/portalPayments.ts. Only the older plan step shape stays here, for
// the COURSE-INSTALMENTS scenarios that read plans made before the library.

/** A step of a plan made before the library (COURSE-INSTALMENTS, 2026-12-07): due relative to the course start. */
export interface PlanStep { label: string; kind: "amount" | "percent" | "rest"; value?: string; offset: string; unit: "days" | "weeks" | "months" }
