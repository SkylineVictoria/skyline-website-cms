import { useEffect, useState } from "react";
import { useBatchProblems } from "@/pages/admin/lib/batchProblems";
import LoadingState from "@/components/ui/LoadingState";
import { Link, useLocation } from "react-router-dom";
import { emailSections } from "@/pages/admin/lib/emailMenu";
import { LMS_WORKSPACES } from "@/pages/admin/lms/lmsConfig";
import { supabase } from "@/pages/admin/lib/supabase";
import { useAuth } from "@/pages/admin/lib/authContext";
import { moduleOn, routeOn } from "@/lib/modules";
import { useSocialState } from "@/pages/admin/social/api";
import { SOCIAL_TABS } from "@/pages/admin/social/tabs";
import { useBoardState } from "@/lib/board";
import { useFriendState } from "@/lib/friends";
import { FRIEND_TABS } from "@/pages/admin/friends/tabs";
import { boardTabsFor } from "@/pages/admin/board/tabs";
import { activePath, type MenuLink } from "@/lib/menuMatch";
import { menuIcon, menuTree, type AdminMenuItem, type MenuNode } from "@/pages/admin/lib/adminMenu";
import MenuEditorDialog, { type MenuLayout } from "@/pages/admin/components/MenuEditorDialog";
import "./AdminMenu.css";
import { attendanceWaiting, useApprovals } from "@/lib/approvals";
import { adminOnly } from "@/router/adminOnly";
import { needsTotal, refreshNeedsAction, useNeedsAction } from "@/lib/needsAction";
import { AppMenuItems } from "@/components/portal/InstallAppPrompt";

type Entry = {
  /** Active on the pages under its address too (links of the configured menu). */
  under?: boolean;
  id: string;
  label: string;
  icon: string;
  route?: string;
  external?: boolean;
  configured?: MenuNode;
  children?: Entry[];
  related?: Entry[];
  /** LMS-RESTRUCTURE phase 3: live count of things needing action, and a separator drawn above the entry. */
  badge?: number;
  divider?: boolean;
};
type Counts = { alerts: number; pendingEnrolments: number; classesToday: number; toMark: number; batchesToFix?: number };

const dashboard: Entry = { id: "dashboard", label: "Dashboard", icon: "ri-dashboard-3-line", route: "/admin" };
const publicWebsite: Entry = { id: "public_website", label: "View public website", icon: "ri-global-line", route: "/" };

// SIMPLE-MENU (owner 2026-11-29: "remove unwanted screens and calendars ... so a dumb admin can follow navigation"): the sidebar is
// grouped by task with plain names. Each link keeps its access from the configured menu (admin_menu_items) or, for LMS screens, from
// LMS workspace links. Weekly calendar, the old Master calendar address, the Sign status tabs and integration sub-pages
// still work by URL. Unplaced links from the configured menu are listed under "Other".
const email: Entry = { id: "email-management", label: "Email", icon: "ri-mail-settings-line", route: "/admin/email-management" };

function fromMenu(node: MenuNode): Entry {
  return { id: node.id, label: node.label, icon: menuIcon(node.icon_key), route: node.route ?? undefined, external: node.open_in_new_tab, configured: node, under: true,
    children: node.children.map(fromMenu) };
}

/** Every link of the configured menu (leaves only), by route; a group's own route counts when it has no children. */
function leaves(entries: Entry[], into = new Map<string, Entry>()): Map<string, Entry> {
  for (const entry of entries) {
    if (entry.children?.length) leaves(entry.children, into);
    else if (entry.route && !into.has(entry.route)) into.set(entry.route, entry);
  }
  return into;
}

type Slot = string | Entry | null | { route: string; label: string };
type MenuGroup = { id: string; label: string; icon: string; items: Slot[]; divider?: boolean };

const OFFICE_LAYOUT: MenuGroup[] = [
  { id: "admissions-records", label: "Students & Admissions", icon: "ri-team-line", divider: true, items: [
    "/admin/applications", "/admin/consultants", "/admin/agencies", "/agency/registrations",
    // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): sidebar link to the ID cards page; no configurable value.
    { id: "id-cards", label: "ID cards", icon: "ri-id-card-line", route: "/admin/id-cards" },
    // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): sidebar link to letter requests; no configurable value.
    { id: "letter-requests", label: "Letter requests", icon: "ri-mail-open-line", route: "/admin/letter-requests" }, "@board", "@friends"] },
  // COMPLIANCE-MODULE (owner 2026-12-23): Compliance is its own menu item (Overview, policies, calendar, pack, registers, auditor access).
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): sidebar link to the Compliance module; no configurable value.
  // COMPLIANCE-MENU (owner 2026-12-23: "compliance and sub menus fix proper ui"): every Compliance section is its own sub-menu link (the
  // page's tab in the address), with the complaints / notices register and the compliance settings that sat under LMS before.
  { id: "compliance", label: "Compliance", icon: "ri-shield-check-line", items: [
    { id: "compliance-home", label: "Overview", icon: "ri-dashboard-line", route: "/admin/compliance?tab=overview" },
    { id: "compliance-calendar", label: "Calendar", icon: "ri-calendar-event-line", route: "/admin/compliance?tab=calendar" },
    { id: "compliance-policies", label: "Policies", icon: "ri-file-shield-2-line", route: "/admin/compliance?tab=policies" },
    { id: "compliance-registers", label: "Registers", icon: "ri-list-check-3", route: "/admin/compliance?tab=registers" },
    { id: "compliance-validation", label: "Validation plan", icon: "ri-checkbox-multiple-line", route: "/admin/compliance?tab=validation" },
    { id: "compliance-more", label: "Plans and reviews", icon: "ri-briefcase-4-line", route: "/admin/compliance?tab=more" },
    { id: "compliance-pack", label: "Self-assurance pack", icon: "ri-file-list-3-line", route: "/admin/compliance?tab=pack" },
    { id: "compliance-auditor", label: "Auditor access", icon: "ri-user-shared-line", route: "/admin/compliance?tab=auditor" },
    // COMPLIANCE-RULES-MENU (owner 2026-12-31: "I don't see rules on menu"): the Rules tab (the values an Admin can change and the five gate rules) has its own menu link
    // rule-policy: technical compliance-rules-menu 2026-12-31 owner (COMPLIANCE-RULES-MENU): sidebar link to Compliance, Rules; no configurable value.
    { id: "compliance-rules", label: "Rules", icon: "ri-ruler-2-line", route: "/admin/compliance?tab=rules" },
    { id: "compliance-notices", label: "Complaints and notices", icon: "ri-scales-3-line", route: "/admin/lms/compliance-registers" },
    { id: "compliance-settings", label: "Compliance settings", icon: "ri-settings-3-line", route: "/admin/lms/setup-compliance" }] },
  { id: "finance", label: "Finance", icon: "ri-money-dollar-circle-line", items: ["/admin/finance/payments", "/admin/finance/commissions", "/admin/finance/invoices", "/admin/finance/payment-plans"] },
  { id: "signing", label: "Signing", icon: "ri-quill-pen-line", items: [{ route: "/admin/signing", label: "Requests" }] },
  { id: "communications-support", label: "Communication", icon: "ri-chat-3-line", items: [
    "/admin/communication", email, "/admin/notifications", "/admin/tickets"] },
  { id: "staff", label: "HR", icon: "ri-user-star-line", items: [
    // rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): sidebar link to the Attendance screen; no configurable value.
    { id: "staff-attendance", label: "Attendance", icon: "ri-user-follow-line", route: "/admin/staff/attendance" },
    "/admin/staff/employees", "/admin/staff/candidates", "/admin/jobs", "/admin/staff/trainer-hours", "/admin/staff/leave",
    "/admin/staff/holidays", "/admin/staff/locations", "/admin/staff/payroll"] },
  // TEMPLATES-HUB (owner 2026-12-22: "move templates as seprate part in menu where we can see module wise templates"): one Templates
  // section with a link per module, all on the Templates page (?module=).
  // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): sidebar layout of an existing link; no configurable value.
  { id: "templates", label: "Documents", icon: "ri-file-copy-2-line", items: ["@templates"] },
  // DOCUMENT-STUDIO (owner 2026-12-25: "Universal Document Studio"): its own section; each link opens a part of the Studio page (?s=).
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): sidebar links to Document Studio; no configurable value.
  { id: "studio", label: "Document Studio", icon: "ri-pen-nib-line", items: [
    // rule-policy: technical studio-tabs 2026-12-28 owner (STUDIO-TABS): sidebar links to the Document Studio tabs; no configurable value.
    { id: "studio-library", label: "Brand & Defaults", icon: "ri-palette-line", route: "/admin/studio?s=brand" },
    { id: "studio-policies", label: "Policies", icon: "ri-shield-check-line", route: "/admin/studio?s=needed" },
    { id: "studio-forms", label: "Forms", icon: "ri-survey-line", route: "/admin/studio?s=forms" },
    { id: "studio-emails", label: "Emails", icon: "ri-mail-settings-line", route: "/admin/studio?s=emails" },
    { id: "studio-certificates", label: "Certificates", icon: "ri-award-line", route: "/admin/studio?s=certificates" },
    { id: "studio-other", label: "Other", icon: "ri-more-2-line", route: "/admin/studio?s=documents" }] },
  { id: "website", label: "Website", icon: "ri-global-line", items: ["@website"] },
  { id: "system-integrations", label: "Settings", icon: "ri-settings-3-line", items: [
    "/admin/users", "/admin/institution", "/admin/business-rules", "/admin/settings/application-statuses",
    { route: "/admin/integrations", label: "Integrations" }, { id: "settings-backups", label: "Backups", icon: "ri-cloud-line", route: "/admin/backups" }, // SHAREPOINT-BACKUP
    // rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): sidebar link to the attendance settings; no configurable value.
    { id: "settings-attendance", label: "HR settings", icon: "ri-user-settings-line", route: "/admin/settings/attendance" },
    "/admin/activity", "/agency/audit-log", "/admin/knowledge"] },
];
/** Website links shown under Settings instead. */
// rule-policy: technical simple-menu 2026-11-29 owner (SIMPLE-MENU): sidebar layout of existing links; fixed, no configurable value.
const LATER = new Set(["/admin/settings/application-statuses"]);
/** Not in the sidebar on purpose (see SIMPLE-MENU above); never listed under "Other". */
// HR-PORTAL-TIDY (owner 2026-12-25): Timesheets is Attendance › Approve hours and Pay schedules is in HR settings; their old addresses still open.
const HIDDEN = new Set(["/admin/staff/timesheets", "/admin/staff/pay-schedules", "/admin/signing/templates", "/admin/signing/sent", "/admin/signing/signed", "/admin/signing/partial", "/admin/signing/declined", "/admin/signing/expired",
  "/admin/signing/void", "/admin/courses/intakes", "/admin/intakes", "/admin/qualifications", "/admin/lms/enrolments"]);

function groupedModules(configured: Entry[], counts: Counts | null = null, socialOn = false, socialAdmin = false, socialRole: string | null = null, board: { show: boolean; badge?: number; admin?: boolean; on?: boolean } = { show: false }, friend: { show: boolean; badge?: number } = { show: false }): Entry[] {
  const byRoute = leaves(configured);
  const used = new Set<string>();
  const take = (route: string, label?: string): Entry | null => {
    const entry = byRoute.get(route);
    if (!entry || used.has(route)) return null;
    used.add(route);
    return label ? { ...entry, label } : entry;
  };
  const lmsEntries: Entry[] = configured.length ? LMS_WORKSPACES.map(({ id, icon, route, label, badge, links }) => {
    used.add(route);
    type MenuLink = NonNullable<typeof links>[number];
    const toEntries = (list: readonly MenuLink[] | undefined): Entry[] | undefined => list?.flatMap((link): Entry[] => {
      if (link.configured) {
        const entry = take(link.route, link.label);
        return entry && !link.hidden ? [entry] : [];
      }
      if (link.hidden) { used.add(link.route); return []; }
      used.add(link.route);
      // MENU-REARRANGE (owner, 2026-12-01): a link can hold its own links (Cohort / Intake › Batches › CoE batches).
      return [{ id: link.route, label: link.label, route: link.route, icon, related: toEntries(link.links) }];
    });
    const related = toEntries(links);
    return { id: `lms-${id}`, icon, route, label, related, badge: badge ? counts?.[badge] : undefined };
  }) : [];
  const workspacesByRoute = new Map(lmsEntries.map((entry) => [entry.route, entry]));
  // MENU-REPORTS-FIX (owner 2026-12-22: "Where r reports"): an entry is nested only under ANOTHER entry; a group that opens one of its own
  // links (Reports opens Compliance check) stays in the menu (it hid itself before).
  // rule-policy: technical menu-reports-fix 2026-12-22 owner (MENU-REPORTS-FIX): menu placement only; no configurable value.
  const nestedIn = (entry: Entry) => lmsEntries.some((other) => other !== entry && (other.related ?? []).some((link) => link.route === entry.route));
  const lmsGroups: Entry[] = lmsEntries.filter((entry) => !nestedIn(entry)).map((entry) => ({
    ...entry,
    // a group's link to its own page stays a plain link (Compliance › Compliance check), never the group inside itself
    related: entry.related?.map((link) => { const w = workspacesByRoute.get(link.route); return w && w !== entry ? w : link; }),
  }));
  // MENU-EDITOR (owner, 2026-12-04: "move student as seprate menu under learning management system under cources and above master calenders").
  // STUDENTS-ONE-LIST (owner, 2026-12-02): Students holds the Qualification / Enrolment list, so it carries that badge (pending enrolments).
  // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): Students placed in the LMS group after Courses; fixed default layout, no configurable value.
  const students = lmsGroups.length ? take("/admin/students") : null;
  if (students) {
    const at = lmsGroups.findIndex((entry) => entry.id === "lms-courses");
    // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): Students after Courses, with the pending enrolments badge; no configurable value.
    lmsGroups.splice(at < 0 ? lmsGroups.length : at + 1, 0, counts?.pendingEnrolments ? { ...students, badge: counts.pendingEnrolments } : students);
  }
  // INDUCTION-DRAWER (owner 2026-12-15): Students › Induction opens a drawer. INDUCTIONS-PAGE (owner 2026-12-18): the menu item (same access)
  // is LMS › Inductions, opening the sessions list. INDUCTIONS-MENU-PLACE (owner 2026-12-21): it sits between Attendance and Hours delivered.
  // rule-policy: technical inductions-page 2026-12-21 owner (INDUCTIONS-MENU-PLACE): Inductions placed in the LMS group after Attendance; no configurable value.
  const inductions = take("/admin/inductions");
  if (inductions && lmsGroups.length) {
    const at = lmsGroups.findIndex((entry) => entry.id === "lms-attendance");
    lmsGroups.splice(at < 0 ? lmsGroups.length : at + 1, 0, { ...inductions, label: "Inductions", icon: "ri-user-follow-line", route: "/admin/lms/inductions" });
  }
  // BOOKINGS-OWN-ITEM (owner 2026-12-22: "Booking must be seprate not under report"): Bookings (same access as before) is its own LMS
  // item after Reports, no longer a Reports link.
  // rule-policy: technical bookings-own-item 2026-12-22 owner (BOOKINGS-OWN-ITEM): menu placement only; no configurable value.
  const bookings = lmsGroups.length ? take("/admin/bookings") : null;
  if (bookings) {
    const at = lmsGroups.findIndex((entry) => entry.id === "lms-reports");
    lmsGroups.splice(at < 0 ? lmsGroups.length : at + 1, 0, { ...bookings, label: "Bookings", icon: "ri-calendar-check-line" });
  }
  const websiteNode = configured.find((item) => item.id === "website");
  const groups = OFFICE_LAYOUT.flatMap(({ id, label, icon, items, divider }): Entry[] => {
    const children = items.flatMap((slot): Entry[] => {
      if (!slot) return [];
      if (slot === "@templates") {
        const hub = take("/admin/staff/templates");
        // DOCUMENT-LIBRARY (owner 2026-12-24: "create just one document library"): one Documents link; its sections are filters on the page.
        return hub ? [{ ...hub, configured: undefined, under: false, id: "templates-all", label: "All documents", icon: "ri-folders-line", route: "/admin/staff/templates" },
          // DOCUMENT-FOLDERS (owner 2026-12-25: "create under All documents"): folders get their own page under Documents.
          // rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): menu placement only; no configurable value.
          { id: "templates-folders", label: "Folders", icon: "ri-folder-line", route: "/admin/staff/templates/folders" }] : [];
      }
      // rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the link shows for an Admin always (to reach its settings) and for other staff while it is on; no configurable value.
      // BOARD-MENU (owner 2026-12-24: "have sub menu"): one sub-link per section the person may open; while off, an Admin gets Settings to turn it on.
      // BRING-A-FRIEND: part of the Student board's sub-menu while the board is on; its own entry while the board is off.
      // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): where its links sit in the menu; no configurable value.
      const inBoard = board.show && Boolean(board.on);
      const friendLinks: Entry[] = friend.show ? FRIEND_TABS.map((t) => ({ id: `friends-${t.id}`, label: inBoard ? t.boardLabel : t.label, icon: t.icon, route: `/admin/friends?tab=${t.id}`, badge: t.id === "credits" ? friend.badge || undefined : undefined })) : [];
      if (slot === "@board") return board.show ? [{ id: "student-board", label: board.on ? "Student board" : "Student board (off)", icon: "ri-layout-grid-line", badge: (board.badge ?? 0) + (inBoard && friend.show ? friend.badge ?? 0 : 0) || undefined,
        children: [...boardTabsFor(Boolean(board.admin), Boolean(board.on)).map((t) => ({ id: `board-${t.id}`, label: t.id === "settings" && !board.on ? "Settings: turn on" : t.label, icon: t.icon,
    // rule-policy: technical board-menu 2026-12-24 owner (BOARD-MENU): board sub-links in the menu; no configurable value.
          route: `/admin/board?tab=${t.id}`, badge: t.id === "approve" ? board.badge || undefined : undefined })), ...(inBoard ? friendLinks : [])] }] : [];
      if (slot === "@friends") return friendLinks.length && !inBoard ? [{ id: "bring-a-friend", label: "Bring a friend", icon: "ri-user-add-line", badge: friend.badge || undefined, children: friendLinks }] : [];
      if (slot === "@website") return (websiteNode?.children ?? []).flatMap((child) => { const e = child.route && !LATER.has(child.route) ? take(child.route) : null; return e ? [e] : []; });
      if (typeof slot === "string") {
        // The Communication Hub is shown wherever the configured menu shows Communications.
        if (slot === "/admin/communication") return configured.some((item) => item.id === "communications") ? [{ id: "shortcut-communication", label: "Communication Hub", icon: "ri-chat-3-line", route: slot }] : [];
        const e = take(slot);
        return e ? [e] : [];
      }
      // DOCUMENT-STUDIO: its links show to the people who may open Documents (Admins)
      if ("id" in slot) return configured.length && (!slot.id.startsWith("studio-") || byRoute.has("/admin/staff/templates")) ? [slot] : [];
      const e = take(slot.route, slot.label); return e ? [e] : [];
    });
    if (!children.length) return [];
    return [{ id, label, icon, children, divider }];
  });
  if (lmsGroups.length) groups.unshift({
    id: "learning-management", label: "Learning Management System", icon: "ri-graduation-cap-line", children: lmsGroups,
  });
  const other = [...byRoute.values()].filter((entry) => entry.route && !used.has(entry.route) && !HIDDEN.has(entry.route)
    && entry.route !== "/admin" && entry.route !== "/");
  // rule-policy: security social 2026-12-23 owner (SOCIAL): the link shows while the module is on and for its team; no configurable value.
  // SOCIAL-MENU (owner 2026-12-24: "on main menu link plz"): Social is its own main menu link, after Website; an Admin always sees it
  // (marked "off" while it is off, to turn it on there).
  if (socialOn || socialAdmin) {
    const at = groups.findIndex((g) => g.id === "website");
    // SOCIAL-MENU (owner 2026-12-24: "i dont see sub menus of social"): one sub-link per section the person may open.
    const children: Entry[] = socialOn
      ? SOCIAL_TABS.filter((t) => t.hidden !== socialRole).map((t) => ({ id: `social-${t.id}`, label: t.label, icon: t.icon, route: `/admin/social?tab=${t.id}` }))
      : [{ id: "social-switch", label: "Turn on", icon: "ri-toggle-line", route: "/admin/social" }];
    groups.splice(at < 0 ? groups.length : at + 1, 0, { id: "social-module", label: socialOn ? "Social" : "Social (off)", icon: "ri-share-circle-line", children });
  }
  return other.length ? [...groups, { id: "other-modules", label: "Other", icon: "ri-more-2-line", children: other }] : groups;
}

/** MENU-EDITOR: the Admin's saved arrangement applied to the menu a person can see. Only entries already in the menu move or get a new name;
 *  a link the layout does not place stays in its standard group (after the link it follows there), and a group the layout does not list keeps its standard place after them. */
function arranged(menu: Entry[], layout: MenuLayout | null, keepHidden = false): Entry[] {
  if (!layout) return menu;
  const names = layout.labels ?? {};
  // MENU-HIDE (owner, 2026-12-04: "allow me to hide from menu and delete option also"): hidden and deleted links are left out of the sidebar
  // (the page itself still opens by its address); the editor keeps them so they can be shown or restored.
  // rule-policy: technical menu-editor 2026-12-04 owner (MENU-HIDE): the admin's hidden / deleted sidebar links; no configurable value.
  const gone = new Set(keepHidden ? [] : [...(Array.isArray(layout.hidden) ? layout.hidden : []), ...(Array.isArray(layout.removed) ? layout.removed : [])]);
  const layoutGroups = Array.isArray(layout.groups) ? layout.groups : [];
  // MENU-SUBLINKS (owner, 2026-12-04: "Can't control sub menu since I can't see them"): sub-links (Courses › Units, Cohorts › Batches) are
  // renamed, hidden / deleted and reordered the same way; `subOrder` holds a parent's sub-link order (links it does not name keep their place after).
  // rule-policy: technical menu-editor 2026-12-04 owner (MENU-SUBLINKS): the admin's sub-link names, order and hidden state; no configurable value.
  const subOrder = layout.subOrder && typeof layout.subOrder === "object" ? layout.subOrder : {};
  const rename = (entry: Entry): Entry => {
    const order = Array.isArray(subOrder[entry.id]) ? subOrder[entry.id] : [];
    const related = entry.related?.filter((link) => !gone.has(link.id)).map(rename)
      .sort((x, y) => (order.indexOf(x.id) + 1 || order.length + 1) - (order.indexOf(y.id) + 1 || order.length + 1));
    return { ...entry, label: names[entry.id] || entry.label, related };
  };
  const groups = menu.filter((entry) => entry.children?.length);
  const items = new Map(groups.flatMap((group) => group.children ?? []).map((entry) => [entry.id, entry]));
  const placed = new Set<string>();
  const laid = layoutGroups.map((g): Entry => {
    const standard = groups.find((group) => group.id === g.id);
    const children = (g.items ?? []).flatMap((id) => { const entry = items.get(id); if (!entry || placed.has(id)) return []; placed.add(id); return [rename(entry)]; });
    return { ...(standard ?? { id: g.id, icon: "ri-folder-line" }), label: g.label?.trim() || standard?.label || "Menu", children };
  });
  const rest = (group: Entry) => (group.children ?? []).filter((entry) => !placed.has(entry.id)).map(rename);
  const shown = (group: Entry): Entry => ({ ...group, children: (group.children ?? []).filter((entry) => !gone.has(entry.id)) });
  // MENU-NEW-LINK-PLACE (owner 2026-12-21: Inductions "between Attendance and Hours delivered"): a link added after the layout was saved
  // goes right after the link it follows in the standard menu (else at the group's end), not always at the end.
  // rule-policy: technical menu-editor 2026-12-21 owner (INDUCTIONS-MENU-PLACE): position of links the saved layout does not name; no configurable value.
  const withNew = (laidChildren: Entry[], standard: Entry): Entry[] => {
    const out = [...laidChildren];
    const order = standard.children ?? [];
    rest(standard).forEach((entry) => {
      const before = order.slice(0, order.findIndex((c) => c.id === entry.id)).reverse().find((c) => out.some((o) => o.id === c.id));
      const at = before ? out.findIndex((o) => o.id === before.id) + 1 : out.length;
      out.splice(at, 0, entry);
    });
    return out;
  };
  const merged = laid.map((group) => { const standard = groups.find((g) => g.id === group.id); return standard ? { ...group, children: withNew(group.children ?? [], standard) } : group; });
  const unlisted = groups.filter((group) => !layoutGroups.some((g) => g.id === group.id)).map((group) => ({ ...group, children: rest(group) }));
  return [...menu.filter((entry) => !entry.children?.length), ...[...merged, ...unlisted].map(shown).filter((group) => group.children?.length)];
}

/** LMS menu entries that list their pages under them (MENU-REARRANGE, owner 2026-12-01). */
const NESTED = new Set(["lms-courses", "lms-calendars", "lms-cohorts", "lms-reports", "lms-resources", "lms-completion"]);
function MenuEntry({ entry, close, trail, expanded = true, onToggle, expandRelated, nestRelated, active }: {
  /** MENU-ONE-ACTIVE: the ids from this entry down to the one active link; undefined when that link is elsewhere. */
  active?: string[];
  entry: Entry; close: () => void; trail?: string; expanded?: boolean; onToggle?: () => void; expandRelated?: boolean;
  /** A link that also lists its related pages under it (Courses › Units). */
  nestRelated?: boolean;
}) {
  const { pathname } = useLocation();
  const current = active?.[0] === entry.id;
  const below = (child: Entry) => (current && active?.[1] === child.id ? active.slice(1) : undefined);
  // the open page itself, or a link that only holds it
  const mark = !current ? undefined : active.length > 1 && entry.route !== pathname ? "location" as const : "page" as const;
  const [submenu, setSubmenu] = useState<{ pathname: string; open: boolean } | null>(null);
  const children = expandRelated ? entry.related : entry.children;
  const open = expandRelated ? (submenu?.pathname === pathname ? submenu.open : current) : expanded;
  const toggle = expandRelated ? () => setSubmenu({ pathname, open: !open }) : onToggle;
  // MENU-EXPAND (owner, 2026-12-01: "make Courses, Calendars and Cohort / Intake expandable; if you click on any view let it stay"): an entry
  // that lists its pages under it folds with its chevron; the choice is kept in this browser, so moving between pages does not change it.
  // MENU-SHRINK (owner, 2026-12-02: "don't open the menu expanded, make it shrunk by default"): folded until opened with its chevron;
  // a new key, so lists that were open by default before start folded too.
  const nestKey = "menu-open-v2:" + entry.id;
  const [nestOpen, setNestOpen] = useState<boolean>(() => { try { return window.localStorage.getItem(nestKey) === "open"; } catch { return false; } });
  // MENU-FOLD (owner, 2026-12-01: "Calendars is not expandable"): it folds even while one of its pages is open.
  const showNested = nestOpen;
  const chevronTurn = showNested ? "rotate-90" : "";
  const toggleNested = () => setNestOpen((v) => {
    const next = !v;
    try { window.localStorage.setItem(nestKey, next ? "open" : "closed"); } catch { /* private mode: not kept */ }
    return next;
  });
  const content = <>
    <i className={`${entry.icon} admin-nav-icon`} aria-hidden="true" />
    <span className="admin-nav-label">{entry.label}{trail ? <small>{trail}</small> : null}</span>
    {entry.badge ? <span className="admin-nav-badge" aria-label={`${entry.badge} need action`}>{entry.badge > 99 ? "99+" : entry.badge}</span> : null}
  </>;
  return (<>
    {entry.divider ? <li className="admin-nav-divider" role="separator" aria-hidden="true" /> : null}
    <li>
      {children?.length ? (
        <>
          {toggle ? (
            <button type="button" className="admin-nav-item admin-nav-module" aria-expanded={open}
              data-current-branch={current} title={entry.label} onClick={toggle}>
              {content}
              <i className="ri-arrow-right-s-line admin-nav-chevron" aria-hidden="true" />
            </button>
          ) : (
            <div className="admin-nav-item admin-nav-group" data-current-branch={current} title={entry.label}>{content}</div>
          )}
          {open ? <ul className="admin-nav-children" aria-label={entry.label}>
            {children.map((child) => <MenuEntry entry={child} key={child.id} close={close} active={below(child)} nestRelated={NESTED.has(child.id)} />)}
          </ul> : null}
        </>
      ) : entry.route && nestRelated && entry.related?.length ? (
        <div className="flex items-center">
          <Link to={entry.route} className="admin-nav-item min-w-0 flex-1" aria-current={mark}
            data-current-branch={current} title={entry.label} onClick={close}>{content}</Link>
          <button type="button" aria-expanded={showNested} aria-label={`${showNested ? "Fold" : "Open"} ${entry.label}`} onClick={toggleNested}
            className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-foreground-500 hover:bg-background-200">
            <i className={`ri-arrow-right-s-line text-base ${chevronTurn}`} aria-hidden="true" /></button>
        </div>
      ) : entry.route ? (
        <Link to={entry.route} className="admin-nav-item" aria-current={mark}
          data-current-branch={current} title={entry.label} onClick={close}
          target={entry.external ? "_blank" : undefined} rel={entry.external ? "noopener noreferrer" : undefined}>
          {content}
          {entry.external ? <i className="ri-arrow-right-up-line admin-nav-chevron" aria-hidden="true" /> : null}
        </Link>
      ) : null}
      {nestRelated && entry.related?.length && showNested ? <ul className="admin-nav-children" aria-label={entry.label}>
        {entry.related.map((child) => <MenuEntry entry={child.related?.length ? child : { ...child, related: undefined }} key={child.id} close={close} active={below(child)} nestRelated={!!child.related?.length} />)}
      </ul> : null}
    </li>
  </>);
}

function destinations(entries: Entry[], parents: string[] = []): { entry: Entry; trail: string }[] {
  return entries.flatMap((entry) => {
    if (entry.children?.length) return destinations(entry.children, [...parents, entry.label]);
    if (!entry.route) return [];
    return [{ entry, trail: parents.join(" › ") }, ...destinations(entry.related ?? [], [...parents, entry.label])];
  });
}

export default function AdminMenu({ close, collapsed = false }: { close: () => void; collapsed?: boolean }) {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [openModule, setOpenModule] = useState<string | null>(null);
  const [followed, setFollowed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ identity: string; rows: AdminMenuItem[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const identity = `${user?.id}:${user?.role}:${user?.mustChangePassword}`;
  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    setFailed(false);
    setResult(null);
    setQuery("");
    setOpenModule(null);
    setFollowed(null);
    void (async () => {
      try {
        // rule-policy: security menu-read Uses the existing permission-filtered menu query.
        const { data, error } = await supabase.from("admin_menu_items")
          .select("id,parent_id,label,route,icon_key,sort_order,is_enabled,open_in_new_tab")
          .order("sort_order").abortSignal(controller.signal);
        if (error) throw error;
        if (!cancelled) setResult({ identity, rows: data ?? [] });
      } catch { if (!cancelled) setFailed(true); }
      finally { window.clearTimeout(timer); }
    })();
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timer); };
  }, [identity, attempt, user]);

  // LMS-RESTRUCTURE phase 3: live counts for the workspace badges and who is signed in (a trainer who is not an Admin or RTO Manager gets the
  // trainer menu). Either call failing only hides the badges.
  const [counts, setCounts] = useState<Counts | null>(null);
  const [me, setMe] = useState<{ admin: boolean; rtoManager: boolean; trainer: boolean; staffProfileId?: string | null } | null>(null);
  const seesNeeds = Boolean(user && !user.mustChangePassword && (user.role === "Admin" || me?.rtoManager));
  const [layout, setLayout] = useState<MenuLayout | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    let live = true;
    void supabase.rpc("lms_me").then(({ data }) => { if (live && data) setMe(data as typeof me); });
    // MENU-EDITOR: the Admin's saved arrangement (none = the standard menu); failing to read it shows the standard menu.
    // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): reads the stored sidebar arrangement; no configurable value.
    void supabase.from("admin_menu_layout").select("layout").maybeSingle().then(({ data }) => { if (live) setLayout((data?.layout as MenuLayout | undefined) ?? null); });
    const fetchCounts = () => void supabase.rpc("lms_menu_counts").then(({ data }) => { if (live && data) setCounts(data as Counts); });
    fetchCounts();
    const timer = window.setInterval(() => { fetchCounts(); if (seesNeeds) void refreshNeedsAction(); }, 120000);
    return () => { live = false; window.clearInterval(timer); };
  }, [identity, user, seesNeeds]);
  const socialState = useSocialState(Boolean(user && !user.mustChangePassword) && moduleOn("social"));
  const boardState = useBoardState(Boolean(user && !user.mustChangePassword) && moduleOn("board"));
  const friendState = useFriendState(Boolean(user && !user.mustChangePassword) && moduleOn("board"));
  const trainerOnly = Boolean(me?.trainer && !me.admin && !me.rtoManager);
  // BATCH-PROBLEM-FLAGS (owner 2026-12-10): batches needing a fix (classes without / with an off-course trainer or room) on Cohorts.
  // rule-policy: technical batch-problem-flags 2026-12-10 owner (BATCH-PROBLEM-FLAGS): menu badge from the shared batch-problems store; no configurable value.
  const fix = useBatchProblems(!!me && (me.admin || me.rtoManager), false);

  const nodes = result?.identity === identity ? menuTree(result.rows).map(fromMenu) : null;
  const main = nodes?.filter((entry) => entry.route !== "/") ?? [dashboard];
  // NEEDS-ACTION-COUNT (owner 2026-12-21): the Overview badge is the same total as the Overview cards ("n things waiting"), from the same data
  const needs = useNeedsAction(seesNeeds);
  const dashboardEntries = main.filter((entry) => entry.route === "/admin").map((entry) => ({ ...entry, label: "Overview", badge: needs ? needsTotal(needs) || undefined : undefined }));
  const trainerMenu: Entry[] = [
    // rule-policy: technical simple-menu One shortcut to the existing trainer timetable and register screen.
    // rule-policy: technical simple-menu TRAINER-WORKSPACE (owner 2026-12-01): the trainer's own workspace first.
    { id: "trainer-workspace", label: "My workspace", icon: "ri-user-star-line", route: "/staff/workspace" },
    { id: "trainer-timetable", label: "Timetable & attendance", icon: "ri-calendar-2-line", route: "/staff/timetable", badge: counts?.classesToday },
    { id: "trainer-assessments", label: "Assessments & results", icon: "ri-file-list-3-line", route: "/staff/assessments", badge: counts?.toMark },
  ];
  const standardMenu = [...dashboardEntries, ...(nodes ? groupedModules(main.filter((entry) => entry.route !== "/admin"), counts ? { ...counts, batchesToFix: fix.batches } : null, Boolean(socialState?.on), Boolean(socialState?.canSwitch), socialState?.role ?? null,
    // rule-policy: technical board-menu 2026-12-24 owner (BOARD-MENU): board sub-links in the menu; no configurable value.
    { show: Boolean(boardState?.role && (boardState.on || boardState.role === "admin")), badge: boardState?.unread?.toApprove, admin: boardState?.role === "admin", on: Boolean(boardState?.on) },
    { show: Boolean(friendState?.on && (friendState.role === "admin" || friendState.role === "rto")), badge: friendState?.waiting }) : [])];
  // ATTENDANCE-APPROVALS (owner 2026-12-24): the attendance requests waiting, the same rows as on the Overview card
  const { list: approvals } = useApprovals(false, Boolean(user && !user.mustChangePassword));
  const attendance = attendanceWaiting(approvals);
  const badged = (entries: Entry[]): Entry[] => entries.map((e) => (e.id === "staff-attendance" ? { ...e, badge: attendance || undefined } : e.children ? { ...e, children: badged(e.children) } : e));
  // MULTI-TENANT: a part that is switched off for the organisation has no entry, and a group left empty goes too
  // and an Editor is not offered a page that only an Admin can open; the links under it that do open stay
  const inUse = (entries: Entry[]): Entry[] => entries.flatMap((e): Entry[] => {
    if (!routeOn(e.route)) return [];
    const children = e.children && inUse(e.children), related = e.related && inUse(e.related);
    if (user?.role !== "Admin" && adminOnly(e.route)) return [...(related ?? []), ...(children ?? [])];
    return e.route || !children || children.length ? [{ ...e, children, related }] : [];
  });
  const menu = inUse(trainerOnly ? trainerMenu : badged(arranged(standardMenu, layout)));
  const footer = nodes?.filter((entry) => entry.route === "/") ?? [publicWebsite];
  const terms = collapsed ? [] : query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = terms.length ? destinations([...menu, ...footer]).filter(({ entry, trail }) =>
    terms.every((term) => `${entry.label} ${trail}`.toLowerCase().includes(term))) : [];
  // Owner 2026-11-25: clicking a page keeps its menu group open (it used to fold away after every click).
  const open = () => { setQuery(""); close(); };
  const { pathname, search } = useLocation();
  const active = activePath([...menu, ...footer] as MenuLink[], pathname, search);
  const currentModule = menu.find((entry) => entry.children?.length && entry.id === active[0])?.id ?? null;
  if (currentModule && currentModule !== followed) { setFollowed(currentModule); setOpenModule(currentModule); }

  return (
    <>
      {collapsed ? null : (
        <div className="admin-nav-search">
          <i className="ri-search-line" aria-hidden="true" />
          <input type="search" aria-label="Search navigation" placeholder="Find a page…" value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                setQuery("");
              }
            }} />
          {query ? <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><i className="ri-close-line" aria-hidden="true" /></button> : null}
        </div>
      )}
      <div className="admin-nav-scroll">
        {terms.length ? (
          matches.length
            ? <ul aria-label="Search results">{matches.map(({ entry, trail }) => <MenuEntry entry={entry} key={entry.id} close={open} trail={trail} active={entry.id === active[active.length - 1] ? [entry.id] : undefined} />)}</ul>
            : <p className="admin-nav-message" role="status">No pages found.</p> // rule-policy: technical menu-search-empty Reports no matches in navigation search.
        ) : <ul>{menu.map((entry) => <MenuEntry entry={entry} key={entry.id} close={open} active={entry.id === active[0] ? active : undefined}
          expanded={openModule === entry.id} onToggle={() => setOpenModule((current) => current === entry.id ? null : entry.id)} />)}</ul>}
        {nodes ? null : <>
          {/* // rule-policy: technical menu-load-feedback Reports a loading or failed request for navigation items. */}
          {failed ? <p role="status" className="admin-nav-message">Menu unavailable.</p> : <p className="admin-nav-message"><LoadingState variant="inline" label="Loading menu…" /></p>}
          {failed ? <button type="button" className="admin-nav-item" title="Retry menu" onClick={() => setAttempt((value) => value + 1)}>
            <i className="ri-refresh-line admin-nav-icon" aria-hidden="true" /><span className="admin-nav-label">Retry menu</span>
          </button> : null}
        </>}
        {/* // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): Admins open the menu editor from the sidebar. */}
        {me?.admin && nodes && !collapsed && !terms.length ? <button type="button" className="admin-nav-item" data-testid="menu-edit" onClick={() => setEditing(true)}>
          <i className="ri-drag-move-2-line admin-nav-icon" aria-hidden="true" /><span className="admin-nav-label">Edit menu</span>
        </button> : null}
        {/* INSTALL-BUTTON (owner 2026-12-24): the phone app on a phone, the desktop app or an install button on a computer; an Admin also sees that it is off */}
        {collapsed || terms.length ? null : <div className="px-2 pt-2"><AppMenuItems staff={user?.role === "Admin" || Boolean(me?.staffProfileId)} /></div>}
      </div>
      {editing ? <MenuEditorDialog menu={arranged(standardMenu, layout, true)} standard={standardMenu} layout={layout} onClose={() => setEditing(false)}
        onSaved={(saved) => { setLayout(saved); setEditing(false); }} /> : null}
      {footer.length ? <ul className="admin-nav-footer">{footer.map((entry) => <MenuEntry entry={entry} key={entry.id} close={open} active={entry.id === active[0] ? active : undefined} />)}</ul> : null}
    </>
  );
}
