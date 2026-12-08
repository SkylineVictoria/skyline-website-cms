import { Link } from "react-router-dom";
import { emailWhereAddress, type EmailWhere } from "@/lib/identity/email";

/**
 * EMAIL-IN-USE-WHERE (owner 2026-12-08): for an Admin or RTO Manager, a link to the record that already uses the email.
 * The record opens in the record drawer over the current screen (STAY-ON-SCREEN); nothing is shown when there is no record screen.
 */
export default function EmailWhereLink({ where }: { where: EmailWhere | null | undefined }) {
  const to = emailWhereAddress(where);
  if (!where || !to) return null;
  return <Link to={to} data-testid="email-in-use-open"
    className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-800">
    <i className="ri-external-link-line" aria-hidden="true" />Open {where.name && where.name !== where.ref ? where.name : "the record"}
  </Link>;
}
