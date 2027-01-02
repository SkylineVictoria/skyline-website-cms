import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import AutomationTab from "./AutomationTab";
import DashboardTab from "./DashboardTab";
import AccountsTab from "./AccountsTab";
import PlannerTab from "./PlannerTab";
import LeadsTab from "./LeadsTab";
import LibraryTab from "./LibraryTab";
import InboxTab from "./InboxTab";
import ResultsTab from "./ResultsTab";
import CampaignsTab from "./CampaignsTab";
import CreateTab from "./CreateTab";
import { useSocialState, type SocialRole } from "./api";
import { Empty, Loading } from "./kit";
import { SOCIAL_TABS } from "./tabs";
import SocialSwitchCard from "./SocialSwitchCard";

/** SOCIAL (owner 2026-12-23): Website › Social. The tabs appear as their parts are finished; the module itself stays off until an Admin
 * turns it on in Website Settings. The open tab is in the address. */
const SHOW: Record<string, (role: SocialRole) => ReactNode> = {
  automation: () => <AutomationTab />,
  dashboard: (role) => <DashboardTab role={role} />,
  create: (role) => <CreateTab role={role} />, planner: (role) => <PlannerTab role={role} />, library: (role) => <LibraryTab role={role} />,
  inbox: (role) => <InboxTab role={role} />, campaigns: () => <CampaignsTab />, leads: () => <LeadsTab />, results: () => <ResultsTab />,
  accounts: (role) => <AccountsTab role={role} />,
};

export default function SocialPage() {
  const state = useSocialState();
  const [params] = useSearchParams();
  if (!state) return <Loading label="Opening Social" />;
  // SOCIAL-MENU (owner 2026-12-24): an Admin turns the module on right here.
  // rule-policy: technical social-menu 2026-12-24 owner (SOCIAL-MENU): where the existing on / off switch is shown; no configurable value.
  if (!state.on && state.canSwitch) return <div className="space-y-4" data-testid="social-off"><Empty icon="ri-share-circle-line" title="Social is switched off" note="Turn it on to plan, write and post to SLIT's social accounts. Admins and the Social team will then see it in the menu." /><SocialSwitchCard /></div>;
  if (!state.role || !state.on) return <Empty icon="ri-lock-2-line" title="Social is not open for you" note={state.canSwitch ? "It is switched off. An Admin turns it on in Website Settings." : "Ask an Admin if you need it."} />;
  // SOCIAL-MENU (owner 2026-12-24: "fix ui clutter"): the sections are sub-links in the main menu; the page shows only the open one.
  const tabs = SOCIAL_TABS.filter((t) => t.hidden !== state.role), tab = tabs.find((t) => t.id === params.get("tab")) ?? tabs.find(t => t.id === "create") ?? tabs[0];
  return <div className="space-y-4 text-base text-[#23282D]" data-testid="social-page">
    <h1 className="m-0 flex items-center gap-2 font-heading text-2xl font-bold text-foreground-950" data-testid={`social-tab-${tab.id}`}>
      <i className={`${tab.icon} text-[#F58220]`} aria-hidden="true" />Social <span className="font-normal text-foreground-400">/</span> {tab.label}</h1>
    {SHOW[tab.id](state.role)}
  </div>;
}
