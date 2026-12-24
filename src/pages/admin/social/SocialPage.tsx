import { useEffect, useRef, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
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
import SocialSwitchCard from "./SocialSwitchCard";

/** SOCIAL (owner 2026-12-23): Website › Social. The tabs appear as their parts are finished; the module itself stays off until an Admin
 * turns it on in Website Settings. The open tab is in the address. */
const TABS: { id: string; label: string; icon: string; hidden?: SocialRole; show: (role: SocialRole) => ReactNode }[] = [
  { id: "create", label: "Create", icon: "ri-add-circle-line", show: (role) => <CreateTab role={role} /> },
  { id: "planner", label: "Planner", icon: "ri-calendar-line", show: (role) => <PlannerTab role={role} /> },
  { id: "library", label: "Library", icon: "ri-archive-line", show: (role) => <LibraryTab role={role} /> },
  { id: "inbox", label: "Inbox", icon: "ri-chat-3-line", hidden: "writer", show: (role) => <InboxTab role={role} /> },
  { id: "campaigns", label: "Campaigns", icon: "ri-flag-line", hidden: "writer", show: () => <CampaignsTab /> },
  { id: "leads", label: "Leads", icon: "ri-user-heart-line", hidden: "writer", show: () => <LeadsTab /> },
  { id: "results", label: "Results", icon: "ri-bar-chart-2-line", hidden: "writer", show: () => <ResultsTab /> },
  { id: "accounts", label: "Accounts", icon: "ri-link", show: (role) => <AccountsTab role={role} /> },
];

export default function SocialPage() {
  const state = useSocialState();
  const [params, setParams] = useSearchParams(), nav = useRef<HTMLElement>(null), at = params.get("tab"), shown = !!state?.on;
  useEffect(() => { const n = nav.current, b = n?.querySelector<HTMLElement>("[aria-current=page]"); if (n && b) n.scrollLeft = b.offsetLeft - n.offsetLeft - (n.clientWidth - b.offsetWidth) / 2; }, [at, shown]);
  if (!state) return <Loading label="Opening Social" />;
  // SOCIAL-MENU (owner 2026-12-24): an Admin turns the module on right here.
  // rule-policy: technical social-menu 2026-12-24 owner (SOCIAL-MENU): where the existing on / off switch is shown; no configurable value.
  if (!state.on && state.canSwitch) return <div className="space-y-4" data-testid="social-off"><Empty icon="ri-share-circle-line" title="Social is switched off" note="Turn it on to plan, write and post to SLIT's social accounts. Admins and the Social team will then see it in the menu." /><SocialSwitchCard /></div>;
  if (!state.role || !state.on) return <Empty icon="ri-lock-2-line" title="Social is not open for you" note={state.canSwitch ? "It is switched off. An Admin turns it on in Website Settings." : "Ask an Admin if you need it."} />;
  const tabs = TABS.filter((t) => t.hidden !== state.role), tab = tabs.find((t) => t.id === params.get("tab")) ?? tabs[0];
  return <div className="-m-1 rounded-[20px] bg-[#ECEEF0] p-1 text-base text-[#23282D] sm:p-4" data-testid="social-page">
    <header className="mb-4 rounded-[20px] bg-[#23282D] px-4 pb-3 pt-5 text-white sm:px-6">
      <h1 className="m-0 font-heading text-2xl font-bold text-white">Social</h1>
      <nav ref={nav} className="mt-3 flex gap-1 overflow-x-auto" aria-label="Social">{tabs.map((t) => <button key={t.id} type="button" data-testid={`social-tab-${t.id}`} aria-current={t.id === tab.id ? "page" : undefined}
        onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (n.get("tab") !== t.id) { n.delete("open"); n.delete("topic"); } n.set("tab", t.id); return n; }, { replace: true })}
        className={`flex min-h-[44px] flex-none items-center gap-2 rounded-xl px-3 font-semibold ${t.id === tab.id ? "bg-[#F58220] text-[#23282D]" : "text-white hover:bg-white/10"}`}><i className={t.icon} aria-hidden="true" />{t.label}</button>)}</nav>
    </header>
    {tab.show(state.role)}
  </div>;
}
