import type { SocialRole } from "./api";

/** SOCIAL-MENU (owner 2026-12-24: "i dont see sub menus of social"): the Social sections, shared by the main menu (one sub-link each)
 * and the Social page (the open section is ?tab=). A writer does not see the sections marked hidden: "writer". */
export const SOCIAL_TABS: { id: string; label: string; icon: string; hidden?: SocialRole }[] = [
  { id: "dashboard", label: "Dashboard", icon: "ri-dashboard-line" },
  { id: "create", label: "Create", icon: "ri-add-circle-line" },
  { id: "planner", label: "Planner", icon: "ri-calendar-line" },
  { id: "library", label: "Library", icon: "ri-archive-line" },
  { id: "inbox", label: "Inbox", icon: "ri-chat-3-line", hidden: "writer" },
  { id: "campaigns", label: "Campaigns", icon: "ri-flag-line", hidden: "writer" },
  { id: "leads", label: "Leads", icon: "ri-user-heart-line", hidden: "writer" },
  { id: "results", label: "Results", icon: "ri-bar-chart-2-line", hidden: "writer" },
  { id: "accounts", label: "Accounts", icon: "ri-link" },
  { id: "automation", label: "Automation", icon: "ri-robot-line", hidden: "writer" },
];
