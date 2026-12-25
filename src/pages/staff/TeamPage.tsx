import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import LoadingState from "@/components/ui/LoadingState";
import TimesheetTable from "@/pages/admin/components/hrms/TimesheetTable";
import LeaveApprovals from "@/pages/admin/components/hrms/LeaveApprovals";
import OptionalHolidayApprovals from "@/pages/admin/components/hrms/OptionalHolidayApprovals";
import { ALERT, HEAD, PageHeader, SectionTabs } from "@/components/hr/HrUi";
import { myTeam, type MyTeam } from "@/lib/hrmsApi";

/**
 * /staff/team/timesheets and /staff/team/leave: a manager's view of their direct reports (the same tables HR uses; the
 * server scopes every row to the manager's reports). Inside the Staff Portal menu (outside the admin shell), so it works for managers without CMS access.
 */
function TeamShell({ title, kind, children }: { title: string; kind: "timesheets" | "leave"; children: (team: MyTeam, countsIn: HTMLElement | null) => ReactNode }) {
  const navigate = useNavigate();
  const [team, setTeam] = useState<MyTeam | null | undefined>(undefined);
  const [signedOut, setSignedOut] = useState(false), [counts, setCounts] = useState<HTMLElement | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) { setSignedOut(true); return; }
      try { setTeam(await myTeam()); } catch (e) { setError(e instanceof Error ? e.message : "Your team could not be loaded."); setTeam(null); }
    });
  }, []);
  if (signedOut) return <Navigate to={`/login?next=${encodeURIComponent(`/staff/team/${kind}`)}`} replace />;
  const waiting = (team?.pendingLeave ?? 0) + (team?.pendingOptional ?? 0);
  const allowed = team ? team.isAdmin || team.isManager : false;
  return (
    <div>
      <div className="mx-auto max-w-6xl">
        <PageHeader title={title} />
        <SectionTabs active={kind} onChange={(id) => navigate(`/staff/team/${id}`)} tabs={[{ id: "timesheets", label: "Team timesheets", icon: "ri-time-line" }, { id: "leave", label: `Leave approvals${waiting ? ` (${waiting})` : ""}`, icon: "ri-sun-line" }]}><div ref={setCounts} /></SectionTabs>
        {error ? <p role="alert" className={`mt-4 ${ALERT}`}>{error}</p> : null}
        {team === undefined && !error ? <LoadingState variant="table" label="Loading your team" className="mt-4" /> : null}
        {team && !allowed ? <p className="mt-4 text-sm text-foreground-700" data-testid="team-none">Nobody reports to you, so there is nothing to approve here.</p> : null}
        {team && allowed ? <div>{children(team, counts)}</div> : null}
      </div>
    </div>
  );
}

export function TeamTimesheetsPage() {
  return <TeamShell title="Team timesheets" kind="timesheets">{(team, counts) => <TimesheetTable team={team} admin={team.isAdmin} countsIn={counts} />}</TeamShell>;
}
export function TeamLeavePage() {
  return <TeamShell title="Leave approvals" kind="leave">{() => <>
    <LeaveApprovals />
    <h2 className={`mb-2 mt-8 ${HEAD}`}>Optional holidays</h2>
    <OptionalHolidayApprovals />
  </>}</TeamShell>;
}
