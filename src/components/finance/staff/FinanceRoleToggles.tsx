// PAYMENT-CHARTS (owner 2026-12-09): Users › edit: the CEO and Accountant finance roles. They are permissions of an Admin login (not roles
// of their own): the CEO approves reductions, refunds and write-offs; the Accountant records exceptional payments, pays refunds and writes
// staff notes. Only an Admin changes them (finance_role_admin); saved straight away.
import { useEffect, useState } from "react";
import { Toggle } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { financeRpc } from "@/lib/financeAdmin";

// PROMO-RETIRED (owner 2026-12-18): the "Scholarships & promo codes" permission only set agency default scholarships and promo codes,
// both retired; it is no longer shown (the stored grants stay in the database as history).
interface RoleState { userId: string; isAdmin: boolean; hasLogin: boolean; rtoManager: boolean; ceo: boolean; accountant: boolean }
const ROLE_LABEL = { ceo: "CEO", accountant: "Accountant" } as const;

export default function FinanceRoleToggles({ userId }: { userId: string }) {
  const { push } = useToast();
  const [state, setState] = useState<RoleState | null>(null);
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let live = true;
    financeRpc<RoleState>("finance_role_admin", "get", { userId }).then((s) => { if (live) setState(s); }).catch(() => { if (live) setState(null); });
    return () => { live = false; };
  }, [userId]);
  if (!state) return null; // not an Admin signed in (or Switch view): nothing to show
  const change = async (role: "ceo" | "accountant", value: boolean) => {
    setBusy(role);
    try {
      setState(await financeRpc<RoleState>("finance_role_admin", "set", { userId, role, value }));
      push(`${ROLE_LABEL[role]} permission ${value ? "granted" : "removed"}.`);
    } catch (e) { push(e instanceof Error ? e.message : "Not changed.", "error"); }
    finally { setBusy(""); }
  };
  const off = !state.isAdmin || !state.hasLogin;
  return (
    <div className="space-y-2 rounded-md border border-background-200 p-3" data-testid="finance-role-toggles">
      <p className="text-sm font-medium text-foreground-800">Finance permissions of this Admin login</p>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Toggle checked={state.ceo} disabled={Boolean(busy) || (off && !state.ceo)} onChange={(v) => void change("ceo", v)} label="CEO" />
        <Toggle checked={state.accountant} disabled={Boolean(busy) || (off && !state.accountant)} onChange={(v) => void change("accountant", v)} label="Accountant" />
      </div>
      <p className="text-xs text-foreground-500">
        CEO and Accountant are permissions added to an Admin login, not separate roles. CEO: approves plan reductions, refunds, write-offs and fee library changes.
        Accountant: records exceptional payments (bank transfer or EFTPOS), pays approved refunds and writes staff-only notes. Saved straight away.
      </p>
      {!state.isAdmin ? <p className="text-xs text-amber-900">Give this user the Admin role (and save) before adding a finance permission.</p>
        : !state.hasLogin ? <p className="text-xs text-amber-900">This user has no login yet: send the sign-in link first.</p> : null}
    </div>
  );
}
