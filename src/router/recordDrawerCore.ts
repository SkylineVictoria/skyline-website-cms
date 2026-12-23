// STAY-ON-SCREEN, whole application (owner, 2026-12-04: "Take whole application no jumps in application only drawers"): every link or
// navigate() to a record (an application, student, assessment, employee, candidate, agent, business, ticket, form, course, a marking) opens
// that record in a drawer over the screen the user is on, instead of changing screens. The screen stays mounted behind it as it was (scroll,
// filters, tabs). The address keeps the screen and adds ?drawer=<record address>, so a reload or a shared link reopens the drawer and the
// browser's Back closes it (or steps back to the record opened before). Inside the drawer the record runs in its own router: a link to
// another record stays in the drawer, a link to the record's own list closes it, and a link to any other screen closes it and goes there.
// Opening a record's address directly (a new tab, an email link) still shows it as a page.
// The routing half (no components): which addresses are records, and the navigate() hook that sends them to the drawer.
// rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
import { createContext, useContext, useEffect, useRef } from "react";
import type { Location, RouteObject } from "react-router-dom";

export type DrawerArea = "admin" | "agency" | "staff";
type Kind = {
  areas: DrawerArea[]; pattern: RegExp; title: (path: string) => string; list: string; ownList?: string;
  /** A tool screen opened for one item: the query (and hash) that names the item; without it the address is the screen itself. */
  item?: (query: URLSearchParams, hash: string) => boolean;
};

export const DRAWER_PARAM = "drawer";
export const CLOSED_EVENT = "record-drawer-closed";

/** The record addresses that open in a drawer, per area (the area is the part of the app the user is in). */
const KINDS: Kind[] = [
  { areas: ["admin"], pattern: /^\/admin\/applications\/[^/]+$/, title: (p) => (p.endsWith("/new") ? "New application" : "Application"), list: "/admin/applications" },
  // the Students list and the Assessments list open their own panels (STUDENT-PANEL, ASSESSMENT-PANEL)
  { areas: ["admin"], pattern: /^\/admin\/students\/[^/]+$/, title: () => "Student", list: "/admin/students", ownList: "/admin/students" },
  { areas: ["admin"], pattern: /^\/admin\/assessments\/[^/]+$/, title: () => "Assessment", list: "/admin/assessments", ownList: "/admin/assessments" },
  { areas: ["admin"], pattern: /^\/admin\/staff\/employees\/(?!org-chart$)[^/]+$/, title: () => "Employee", list: "/admin/staff/employees" },
  { areas: ["admin"], pattern: /^\/admin\/staff\/candidates\/[^/]+$/, title: () => "Candidate", list: "/admin/staff/candidates" },
  { areas: ["admin"], pattern: /^\/admin\/(?:consultants|agents)\/[^/]+$/, title: () => "Consultant", list: "/admin/consultants" },
  { areas: ["admin"], pattern: /^\/admin\/(?:businesses|agencies)\/(?!new$)[^/]+$/, title: () => "Agency", list: "/admin/agencies" },
  { areas: ["admin"], pattern: /^\/admin\/tickets\/[^/]+$/, title: () => "Ticket", list: "/admin/tickets" },
  { areas: ["admin"], pattern: /^\/admin\/forms\/[^/]+$/, title: () => "Form", list: "/admin/forms" },
  { areas: ["admin"], pattern: /^\/admin\/courses\/[^/]+$/, title: () => "Course", list: "/admin/courses" },
  { areas: ["admin", "staff"], pattern: /^\/staff\/assessments\/attempts\/[^/]+$/, title: () => "Marking", list: "/staff/assessments" },
  // a course's setup or calendars, an enrolment, an old intake, an old course step, office use: the screen opens in the drawer on that item
  { areas: ["admin"], pattern: /^\/admin\/lms\/courses$/, item: (q) => q.has("course"), title: () => "Course setup", list: "/admin/lms/courses" },
  { areas: ["admin"], pattern: /^\/admin\/lms\/master-calendar$/, item: (q) => q.has("course"), title: () => "Master calendar", list: "/admin/lms/master-calendar" },
  // rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
  // BATCH-DRAWER (owner 2026-12-09): a batch opens in its drawer (Overview, Students, Classes, Units, Room and trainer, History)
  { areas: ["admin"], pattern: /^\/admin\/lms\/batch\/[^/]+$/, title: () => "Batch", list: "/admin/lms/cohorts" },
  { areas: ["admin"], pattern: /^\/admin\/lms\/enrolments$/, item: (q) => q.has("enrolment"), title: () => "Student", list: "/admin/students" },
  { areas: ["admin"], pattern: /^\/admin\/lms\/intakes$/, item: (_q, hash) => hash.length > 1, title: () => "Unit batches", list: "/admin/lms/unit-batches" },
  { areas: ["admin"], pattern: /^\/admin\/courses\/[^/]+\/[^/]+$/, title: () => "Course setup", list: "/admin/lms/courses" },
  { areas: ["admin"], pattern: /^\/admin\/assessments$/, item: (q) => q.get("tab") === "office-use", title: () => "Office use", list: "/admin/assessments" },
  // INDUCTION-SESSIONS (owner 2026-12-09): a student's stored induction form (Students › Inductions, past sessions)
  { areas: ["admin"], pattern: /^\/admin\/inductions\/document\/[^/]+$/, title: () => "Induction form", list: "/admin/students" },
  // INDUCTION-DRAWER (owner 2026-12-15): Students › Induction (students ready, the session running, past sessions) replaces the Inductions page
  { areas: ["admin"], pattern: /^\/admin\/inductions$/, title: () => "Induction", list: "/admin/students" },
  // EMAIL-IN-USE-WHERE (owner 2026-12-08): a CMS user (Administration › Users), e.g. from "email already in use"
  { areas: ["admin"], pattern: /^\/admin\/users$/, item: (q) => q.has("user"), title: () => "CMS user", list: "/admin/users" },
  // ALL-DRAWERS (owner 2026-12-09: "inside whole app find all pages who r opening another page and move it to drawer"): adding a business, a
  // batch or a unit opened from another screen, a payment, a new signing template, an old Qualification link, the agency's Add agent.
  { areas: ["admin"], pattern: /^\/admin\/agencies\/new$/, title: () => "New agency", list: "/admin/agencies" },
  { areas: ["admin"], pattern: /^\/admin\/lms\/cohorts$/, item: (q) => q.has("batch") || q.has("newBatch") || q.has("addBatch"), title: () => "Batches", list: "/admin/lms/cohorts", ownList: "/admin/lms/cohorts" },
  { areas: ["admin"], pattern: /^\/admin\/lms\/units$/, item: (q) => q.has("unit"), title: () => "Unit", list: "/admin/lms/units", ownList: "/admin/lms/units" },
  { areas: ["admin"], pattern: /^\/admin\/finance\/payments$/, item: (q) => q.has("open"), title: () => "Payment", list: "/admin/finance/payments", ownList: "/admin/finance/payments" },
  { areas: ["admin"], pattern: /^\/admin\/finance\/commissions$/, item: (q) => q.has("open"), title: () => "Commissions", list: "/admin/finance/commissions", ownList: "/admin/finance/commissions" },
  { areas: ["admin"], pattern: /^\/admin\/signing\/templates$/, item: (q) => q.has("new"), title: () => "New template", list: "/admin/signing/templates", ownList: "/admin/signing/templates" },
  { areas: ["admin"], pattern: /^\/admin\/qualifications\/[^/]+$/, title: () => "Student", list: "/admin/students" },
  // COMPLIANCE-MODULE (owner 2026-12-23): the screen where a compliance check is fixed, opened from Compliance, stays over Compliance
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): screens opened from Compliance stay in the drawer; no configurable value.
  { areas: ["admin"], pattern: /^\/admin\/(?:lms\/[a-z-]+|agencies|business-rules|communication|documents|finance\/(?:commissions|payments)|integrations|pages|settings|staff\/employees|students)$/,
    item: (q) => q.get("from") === "compliance", title: () => "From Compliance", list: "/admin/compliance" },
  { areas: ["agency"], pattern: /^\/agency\/users$/, item: (q) => q.has("add"), title: () => "Add user", list: "/agency/users", ownList: "/agency/users" },
  { areas: ["agency"], pattern: /^\/agency\/commissions$/, item: (q) => q.has("open"), title: () => "Commission batch", list: "/agency/commissions", ownList: "/agency/commissions" },
  { areas: ["agency"], pattern: /^\/agency\/applications\/[^/]+$/, title: (p) => (p.endsWith("/new") ? "New application" : "Application"), list: "/agency/applications" },
  { areas: ["agency"], pattern: /^\/agency\/tickets\/[^/]+$/, title: () => "Ticket", list: "/agency/tickets" },
  { areas: ["agency"], pattern: /^\/agency\/assessments\/[^/]+$/, title: () => "Assessment", list: "/agency/assessments", ownList: "/agency/assessments" },
];

export const trim = (p: string) => p.replace(/\/+$/, "") || "/";
export const split = (address: string) => { const u = new URL(address, "http://x"); return { path: trim(u.pathname), rest: u.search + u.hash, query: u.searchParams, hash: u.hash }; };
const areaOf = (pathname: string): DrawerArea | null => {
  const m = /^\/(admin|agency|staff)(\/|$)/.exec(pathname);
  return m ? (m[1] as DrawerArea) : null;
};
export function drawerKind(area: DrawerArea, address: string): Kind | null {
  const { path, query, hash } = split(address);
  return KINDS.find((k) => k.areas.includes(area) && k.pattern.test(path) && (!k.item || k.item(query, hash))) ?? null;
}

/** The routes each area's drawer can show (registered by the route config, which imports the pages). */
export const areaRoutes = new Map<DrawerArea, RouteObject[]>();
export function registerDrawerRoutes(area: DrawerArea, routes: RouteObject[]) { areaRoutes.set(area, routes); }
/** Areas whose layout is on screen with its drawer layer. */
export const mounted = new Map<DrawerArea, number>();

/** The screen's query with the drawer's address last, slashes left readable (?drawer=/admin/applications/<id>). */
export function withDrawer(search: string, address: string): string {
  const rest = new URLSearchParams(search);
  rest.delete(DRAWER_PARAM);
  const value = encodeURIComponent(address).replace(/%2F/g, "/");
  return `?${rest.toString() ? `${rest}&` : ""}${DRAWER_PARAM}=${value}`;
}

type DrawerState = { drawerDepth?: number } | null;
export const depthOf = (location: { state: unknown }) => Number((location.state as DrawerState)?.drawerDepth ?? 0);

/** The address a navigation to `to` opens in the drawer instead, or null when it is an ordinary screen change. */
function drawerTarget(current: Location, to: unknown, opts?: { replace?: boolean }): string | null {
  let address: string | null = null;
  if (typeof to === "string") address = to;
  else if (to && typeof to === "object" && typeof (to as { pathname?: unknown }).pathname === "string") {
    const t = to as { pathname: string; search?: string; hash?: string };
    address = t.pathname + (t.search ?? "") + (t.hash ?? "");
  }
  if (!address || !address.startsWith("/")) return null;
  const area = areaOf(current.pathname);
  if (!area || !mounted.get(area)) return null;
  const kind = drawerKind(area, address);
  if (!kind) return null;
  const { path, rest } = split(address);
  const here = trim(current.pathname);
  if (here === path || (kind.ownList && here === kind.ownList)) return null;
  // a replacing navigation is a redirect (old addresses, a record shown as a page moving on to the next): it keeps doing so
  if (opts?.replace) return null;
  return path + rest;
}

export type NavigateFn = (to: unknown, opts?: Record<string, unknown>) => Promise<void>;

/** Routes every navigation (links, navigate(), window.REACT_APP_NAVIGATE) to a record through the drawer. */
export function installRecordDrawers(router: { navigate: unknown; state: { location: Location } }) {
  const original = (router.navigate as NavigateFn).bind(router);
  router.navigate = ((to: unknown, opts?: Record<string, unknown>) => {
    const current = router.state.location;
    const target = typeof to === "number" ? null : drawerTarget(current, to, opts as { replace?: boolean });
    if (!target) return original(to, opts);
    const depth = depthOf(current);
    return original({ pathname: current.pathname, search: withDrawer(current.search, target), hash: current.hash },
      { preventScrollReset: true, state: { ...((current.state as object | null) ?? {}), drawerDepth: depth + 1, drawerEntryState: opts?.state ?? null } });
  }) as typeof router.navigate;
}

// RECORD-DRAWER-ON-TOP (owner 2026-12-09, ALL-DRAWERS): a record opened from a popup shows above it; popups, menus and pickers opened inside
// the record drawer are placed in the drawer's own overlay layer, so they stay above the drawer.
export const OverlayRootContext = createContext<HTMLElement | null>(null);
/** Where a popup / menu portals to: the record drawer's overlay layer inside a record drawer, else the page body. */
export function useOverlayRoot(): HTMLElement { return useContext(OverlayRootContext) ?? document.body; }

/** Runs `refresh` whenever a record drawer closes, so a list behind it shows what was changed in it. */
export function useRecordDrawerClosed(refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const on = () => latest.current();
    window.addEventListener(CLOSED_EVENT, on);
    return () => window.removeEventListener(CLOSED_EVENT, on);
  }, []);
}

export type Ctx = { close: (state?: unknown) => void; leave: (address: string, state?: unknown) => void };
export const DrawerContext = createContext<Ctx | null>(null);
/** Inside a record drawer: closes it (null on a page). */
export function useCloseRecordDrawer(): (() => void) | null { return useContext(DrawerContext)?.close ?? null; }


/** The address as the router that renders the caller sees it, read at call time: the drawer's own inside a record drawer, else the page's. */
export type LiveLocation = { pathname: string; search: string; hash: string };
export const LiveLocationContext = createContext<(() => LiveLocation) | null>(null);
export function useLiveLocation(): () => LiveLocation {
  return useContext(LiveLocationContext) ?? pageLocation;
}
const pageLocation = (): LiveLocation => ({ pathname: window.location.pathname, search: window.location.search, hash: window.location.hash });
