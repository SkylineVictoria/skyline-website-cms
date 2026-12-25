// COMPLIANCE-MODULE section 5 (owner 2026-12-23): Users › edit: the Student Support permission. It lets a staff login see and keep
// Compliance › Registers › Student wellbeing (Admins see it already). Only an Admin changes it; saved straight away.
import { useEffect, useState } from "react";
import { Toggle } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { supabase } from "@/pages/admin/lib/supabase";

interface State { userId: string; hasLogin: boolean; studentSupport: boolean }

export default function StudentSupportToggle({ userId }: { userId: string }) {
  const { push } = useToast();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void supabase.rpc("compliance_student_support_admin", { p_action: "get", p_user: userId }).then(({ data, error }) => { if (live) setState(error ? null : (data as State)); });
    return () => { live = false; };
  }, [userId]);
  if (!state) return null; // not an Admin signed in: nothing to show
  const change = async (value: boolean) => {
    setBusy(true);
    const { data, error } = await supabase.rpc("compliance_student_support_admin", { p_action: "set", p_user: userId, p_value: value });
    setBusy(false);
    if (error) { push(error.message || "Not changed.", "error"); return; }
    setState(data as State);
    push(`Student Support ${value ? "given" : "removed"}.`);
  };
  return (
    <div className="space-y-2 rounded-md border border-background-200 p-3" data-testid="student-support-toggle">
      <Toggle checked={state.studentSupport} disabled={busy || (!state.hasLogin && !state.studentSupport)} onChange={(v) => void change(v)} label="Student Support" />
      <p className="text-xs text-foreground-500">Sees and keeps the Student Support Register and the student wellbeing register (Compliance › Registers). Admins see it already. Saved straight away.</p>
      {!state.hasLogin ? <p className="text-xs text-amber-900">This user has no login yet: send the sign-in link first.</p> : null}
    </div>
  );
}
