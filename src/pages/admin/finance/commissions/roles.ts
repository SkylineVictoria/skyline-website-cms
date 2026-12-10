// ACM-004 (client 2026-12-10): who does what in Commissions (the database checks every action; the screens grey out what the signed-in
// roles cannot do and say who can). SLIT roles: CEO, RTO Manager, Accountant, Admin (a System admin has no financial authority).
// rule-policy: technical acm-ui 2026-12-10 client (ACM-004): role labels of the database's acm_require lists; no configurable value.
import { createContext, useContext } from "react";

export type StaffRole = "ceo" | "rto_manager" | "accountant" | "admin";
export const ROLE_LABEL: Record<StaffRole, string> = { ceo: "CEO", rto_manager: "RTO Manager", accountant: "Accountant", admin: "Admin" };
export const RolesContext = createContext<StaffRole[] | null>(null);
export const useRoles = () => useContext(RolesContext);

/** null when one of the signed-in roles may do it, else why not (shown on the greyed button). */
export function needs(roles: StaffRole[] | null, ...who: StaffRole[]): string | null {
  if (!roles) return "Reading your roles…";
  if (who.some((r) => roles.includes(r))) return null;
  return `Only the ${who.map((r) => ROLE_LABEL[r]).join(" or ")} can do this.`;
}
