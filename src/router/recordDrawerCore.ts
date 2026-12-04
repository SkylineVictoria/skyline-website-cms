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
type Kind = { areas: DrawerArea[]; pattern: RegExp; title: (path: string) => string; list: string; ownList?: string };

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
  { areas: ["admin"], pattern: /^\/admin\/agents\/[^/]+$/, title: () => "Agent", list: "/admin/agents" },
  { areas: ["admin"], pattern: /^\/admin\/(?:businesses|agencies)\/(?!new$)[^/]+$/, title: () => "Business", list: "/admin/businesses" },
  { areas: ["admin"], pattern: /^\/admin\/tickets\/[^/]+$/, title: () => "Ticket", list: "/admin/tickets" },
  { areas: ["admin"], pattern: /^\/admin\/forms\/[^/]+$/, title: () => "Form", list: "/admin/forms" },
  { areas: ["admin"], pattern: /^\/admin\/courses\/[^/]+$/, title: () => "Course", list: "/admin/courses" },
  { areas: ["admin", "staff"], pattern: /^\/staff\/assessments\/attempts\/[^/]+$/, title: () => "Marking", list: "/staff/assessments" },
  { areas: ["agency"], pattern: /^\/agency\/applications\/[^/]+$/, title: (p) => (p.endsWith("/new") ? "New application" : "Application"), list: "/agency/applications" },
  { areas: ["agency"], pattern: /^\/agency\/tickets\/[^/]+$/, title: () => "Ticket", list: "/agency/tickets" },
  { areas: ["agency"], pattern: /^\/agency\/assessments\/[^/]+$/, title: () => "Assessment", list: "/agency/assessments", ownList: "/agency/assessments" },
];

export const trim = (p: string) => p.replace(/\/+$/, "") || "/";
export const split = (address: string) => { const u = new URL(address, "http://x"); return { path: trim(u.pathname), rest: u.search + u.hash }; };
const areaOf = (pathname: string): DrawerArea | null => {
  const m = /^\/(admin|agency|staff)(\/|$)/.exec(pathname);
  return m ? (m[1] as DrawerArea) : null;
};
export function drawerKind(area: DrawerArea, address: string): Kind | null {
  const { path } = split(address);
  return KINDS.find((k) => k.areas.includes(area) && k.pattern.test(path)) ?? null;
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
      { preventScrollReset: true, state: { ...((current.state as object | null) ?? {}), drawerDepth: depth + 1 } });
  }) as typeof router.navigate;
}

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

export type Ctx = { close: () => void; leave: (address: string) => void };
export const DrawerContext = createContext<Ctx | null>(null);
/** Inside a record drawer: closes it (null on a page). */
export function useCloseRecordDrawer(): (() => void) | null { return useContext(DrawerContext)?.close ?? null; }

