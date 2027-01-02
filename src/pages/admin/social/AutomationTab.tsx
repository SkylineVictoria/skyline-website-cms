import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { social, messageOf } from "./api";
import { Link, useSearchParams } from "react-router-dom";
import { Btn, Panel } from "./kit";
import SocialSwitchCard from "./SocialSwitchCard";

/** Entry points into the existing automation workflow. Settings are not duplicated. */
export default function AutomationTab() {
  const version = useDataVersion();
  const [status, setStatus] = useState<{ timerEnabled: boolean; timerRegistered: boolean; testing: boolean; imageLimit: number; autoFillWeeks: number; motionLimit: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): query server policy state.
    void social<typeof status>("social_automation_status").then((s) => { if (alive) { setStatus(s); setError(""); } }).catch((e) => { if (alive) { setStatus(null); setError(messageOf(e)); } });
    return () => { alive = false; };
  }, [version]);
  const [, setParams] = useSearchParams();
  const go = (tab: string, part?: string) => setParams({ tab, ...(part ? { part } : {}) });
  return <div className="space-y-4" data-testid="social-automation">
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
    <Panel title="Content workflow" note="Manage AI drafts, recurring posting times, and approval in the existing tools.">
      <div className="grid gap-3 md:grid-cols-2">
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
        <div className="rounded-xl bg-[#ECEEF0] p-4"><h3 className="m-0 font-semibold">1. Create</h3><p className="my-2 text-sm">Generate AI drafts or reusable library content. No content is automatically approved.</p><Btn kind="quiet" onClick={() => go("library")}>Content library</Btn></div>
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
        <div className="rounded-xl bg-[#ECEEF0] p-4"><h3 className="m-0 font-semibold">2. Recurring schedule</h3><p className="my-2 text-sm">Manage weekly posting times and fill the planner with drafts.</p><Btn kind="quiet" onClick={() => go("library", "times")}>Posting times</Btn></div>
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
        <div className="rounded-xl bg-[#ECEEF0] p-4"><h3 className="m-0 font-semibold">3. Review and approve</h3><p className="my-2 text-sm">Review exact words, media and dates in the planner.</p><Btn kind="quiet" onClick={() => go("planner")}>Planner</Btn></div>
        <div className="rounded-xl bg-[#ECEEF0] p-4"><h3 className="m-0 font-semibold">4. Results</h3><p className="my-2 text-sm">Track enquiries, published posts and audience activity.</p><Btn kind="quiet" onClick={() => go("results")}>Results</Btn></div>
      </div>
    </Panel>
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
    <Panel title="Automation status">
      {error ? <p role="alert">{error}</p> : !status ? <p>Checking the saved rules…</p> : <div className="space-y-2">
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display only. */}
        <p>Publishing timer: <strong>{status.timerEnabled && status.timerRegistered ? "Enabled" : "Paused"}</strong></p>
        <p>Communications testing: <strong>{status.testing ? "On – no real sending" : "Off"}</strong></p>
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display published budget. */}
        <p>Automatic draft horizon: <strong>{status.autoFillWeeks ? status.autoFillWeeks + " weeks" : "Paused"}</strong></p>
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-AUTO-FILL): display only. */}
        <p>Shared monthly AI image budget: <strong>{status.imageLimit || "Disabled"}</strong></p>
        {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-MOTION): display published budget. */}
        <p>Shared monthly AI video budget: <strong>{status.motionLimit || "Disabled"}</strong></p>
      </div>}
      {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): link to existing policy controls. */}
      <p className="text-sm">Admins manage these values in <Link to="/admin/business-rules" className="underline">Business Rules</Link>. Existing approval and consent checks always apply.</p>
    </Panel>
    <SocialSwitchCard />
  </div>;
}
