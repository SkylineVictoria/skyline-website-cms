// BOARD-MENU (owner 2026-12-24: "have sub menu"): the Student board sections, shared by the main menu (one sub-link each) and the page (?tab=).
// rule-policy: technical board-menu 2026-12-24 owner (BOARD-MENU): which board sections each person sees in the menu; no configurable value.
import { brandText } from "../../../lib/brandText";
export type BoardTab = "overview" | "approve" | "ads" | "jobs" | "topics" | "news" | "students" | "settings";
export const BOARD_TABS: { id: BoardTab; label: string; icon: string }[] = [
    // rule-policy: technical board-menu 2026-12-24 owner (BOARD-MENU): board sub-links in the menu; no configurable value.
  { id: "overview", label: "Overview", icon: "ri-layout-grid-line" },
  { id: "approve", label: "To approve", icon: "ri-checkbox-multiple-line" },
  { id: "ads", label: "All ads", icon: "ri-price-tag-3-line" },
  { id: "jobs", label: brandText("SLIT posts"), icon: "ri-briefcase-4-line" },
  { id: "topics", label: "Discussions", icon: "ri-discuss-line" },
  { id: "news", label: "Announcements", icon: "ri-megaphone-line" },
  { id: "students", label: "Students", icon: "ri-user-line" },
  { id: "settings", label: "Settings", icon: "ri-settings-3-line" },
];
/** An Admin sees every section; other staff see the overview and write SLIT jobs and ads, discussions and announcements. While the board is off only Settings works. */
export const boardTabsFor = (admin: boolean, on: boolean) =>
  !on ? BOARD_TABS.filter((t) => admin && t.id === "settings") : admin ? BOARD_TABS : BOARD_TABS.filter((t) => t.id === "overview" || t.id === "jobs" || t.id === "topics" || t.id === "news");
