// EMPLOYEES-TEACHES-STATUS (owner 2026-12-09): an Active / Inactive drop-down for an employee (hr_admin_staff_deactivate / _activate).
// TRAINER-STATUS-COURSES (owner 2026-12-09) + TRAINER-TAE-REQUIRED (owner 2026-12-20: "trainor must be assigned course via tae"): a Trainer
// is activated only with courses, and their courses come only from the certificates they upload. Choosing Active for a Trainer without
// courses explains that instead of offering a pick list. The database refuses a Trainer without a course too.
// rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): status drop-down; courses come only from certificates; the database decides. No configurable value.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { adminDeactivateStaff, adminReactivateStaff } from "@/lib/staffApi";
import { NO_CERT_COURSES, staffCoursesGet } from "@/pages/admin/lib/courseTrainers";
import SearchableSelect from "@/components/ui/SearchableSelect";

const NEEDS_COURSES = /This trainer has no courses yet/;

export default function StaffStatusPick({ id, name, status, isTrainer, onDone, onError, size = "sm" }: {
  id: string; name?: string; status: string; /** Known to be a Trainer: courses are checked before activating. */ isTrainer?: boolean;
  onDone: (message: string) => void; onError: (message: string) => void; size?: "sm" | "md";
}) {
  const [busy, setBusy] = useState(false);
  const [noCourses, setNoCourses] = useState(false);
  const activate = () => adminReactivateStaff(id, "").then(() => onDone(`${name ?? "They"} ${name ? "is" : "are"} active again.`));

  const change = async (next: string) => {
    if (next === status) return;
    setBusy(true);
    try {
      // INACTIVE-PULLED (owner 2026-12-09): an inactive trainer is taken off their courses and upcoming classes (the database does it).
      if (next === "inactive") {
        if (!window.confirm(`Make ${name ?? "this person"} inactive?${isTrainer ? " They are taken off all their courses and out of every upcoming class (those classes show \"No trainer\" until one is picked)." : ""} Past classes keep them.`)) return;
        await adminDeactivateStaff(id, ""); onDone(isTrainer ? "Marked inactive, and taken off their courses and upcoming classes." : "Marked inactive."); return;
      }
      if (isTrainer) {
        const mine = await staffCoursesGet(id).catch(() => []);
        // rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): courses come only from certificates; no configurable value.
        if (!mine.some((c) => c.status === "confirmed")) { setNoCourses(true); return; }
      }
      await activate();
    } catch (e) {
      const m = e instanceof Error ? e.message : "That could not be done.";
      if (NEEDS_COURSES.test(m)) setNoCourses(true); else onError(m);
    } finally { setBusy(false); }
  };

  const text = size === "md" ? "text-sm" : "text-xs";
  return <>
    <SearchableSelect aria-label="Status" value={status} disabled={busy} onChange={(e) => void change(e.target.value)} data-testid={`staff-status-${id}`}
      className={`cursor-pointer rounded-full border px-2.5 py-1 font-semibold ${text} ${status === "active" ? "border-accent-300 bg-accent-50 text-accent-900" : "border-background-300 bg-background-100 text-foreground-700"}`}>
      <option value="active">Active</option><option value="inactive">Inactive</option>
    </SearchableSelect>
    {/* // rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): a trainer without courses stays inactive; courses come from certificates. No configurable value. */}
    {noCourses ? <Modal open title={`${name ?? "This trainer"} has no courses yet`} width="max-w-lg" onClose={() => setNoCourses(false)}
      footer={<Button variant="outline" onClick={() => setNoCourses(false)} data-testid="staff-status-no-courses-close">Close (stays inactive)</Button>}>
      {/* // rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): courses come only from certificates; no configurable value. */}
      <p className="text-sm text-foreground-700" data-testid="staff-status-no-courses">A trainer is activated only with the courses they teach. {NO_CERT_COURSES}</p>
    </Modal> : null}
  </>;
}
