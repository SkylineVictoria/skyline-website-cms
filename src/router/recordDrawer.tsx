// STAY-ON-SCREEN, whole application (owner, 2026-12-04: "Take whole application no jumps in application only drawers"): every link or
// navigate() to a record (an application, student, assessment, employee, candidate, agent, business, ticket, form, course, a marking) opens
// that record in a drawer over the screen the user is on, instead of changing screens. The screen stays mounted behind it as it was (scroll,
// filters, tabs). The address keeps the screen and adds ?drawer=<record address>, so a reload or a shared link reopens the drawer and the
// browser's Back closes it (or steps back to the record opened before). Inside the drawer the record runs in its own router: a link to
// another record stays in the drawer, a link to the record's own list closes it, and a link to any other screen closes it and goes there.
// Opening a record's address directly (a new tab, an email link) still shows it as a page.
// rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider, UNSAFE_LocationContext, UNSAFE_RouteContext, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { areaRoutes, CLOSED_EVENT, depthOf, DRAWER_PARAM, DrawerContext, drawerKind, LiveLocationContext, mounted, OverlayRootContext, split, trim, type Ctx, type DrawerArea, type NavigateFn, withDrawer } from "./recordDrawerCore";

/** An address the drawer does not show: the record's list (or the screen behind) closes the drawer, any other screen is opened. */
export function DrawerEscape() {
  const location = useLocation();
  const ctx = useContext(DrawerContext);
  useEffect(() => { ctx?.leave(location.pathname + location.search + location.hash, location.state); }, [ctx, location]);
  return null;
}

/** A screen the drawer shows for one item (a course's setup, office use): it stays in the drawer while the address is that item, the same
 *  screen (its own tabs and filters) or a redirect; moving to another screen leaves the drawer for it. */
export function DrawerScreen({ area, children }: { area: DrawerArea; children: ReactNode }) {
  const location = useLocation();
  const type = useNavigationType();
  const first = useRef(location.pathname);
  if (drawerKind(area, location.pathname + location.search + location.hash) || type === "REPLACE" || location.pathname === first.current) return <>{children}</>;
  return <DrawerEscape />;
}

/** The record drawer of an area; its layout renders it once, next to the screen's outlet. */
export function RecordDrawer({ area }: { area: DrawerArea }) {
  const location = useLocation();
  useEffect(() => {
    mounted.set(area, (mounted.get(area) ?? 0) + 1);
    return () => { mounted.set(area, (mounted.get(area) ?? 1) - 1); };
  }, [area]);
  const target = new URLSearchParams(location.search).get(DRAWER_PARAM);
  if (!target || !target.startsWith("/") || !drawerKind(area, target) || !areaRoutes.get(area)) return null;
  return <DrawerHost area={area} target={target} />;
}

const entry = (address: string, state: unknown) => { const u = new URL(address, "http://x"); return { pathname: u.pathname, search: u.search, hash: u.hash, state }; };

function DrawerHost({ area, target }: { area: DrawerArea; target: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const live = useRef({ location, navigate });
  live.current = { location, navigate };
  const shown = useRef(target);
  const opened = useRef(target);
  const [router] = useState(() => createMemoryRouter(
    [...(areaRoutes.get(area) ?? []), { path: "*", element: <DrawerEscape /> }],
    // a navigation that carried state (a message for the record) hands it to the record
    { initialEntries: [entry(target, (location.state as { drawerEntryState?: unknown } | null)?.drawerEntryState ?? null)] },
  ));

  const withoutDrawer = () => {
    const search = new URLSearchParams(live.current.location.search);
    search.delete(DRAWER_PARAM);
    const s = search.toString();
    return { pathname: live.current.location.pathname, search: s ? `?${s}` : "", hash: live.current.location.hash };
  };
  const ctx = useRef<Ctx>({
    close: (given?: unknown) => {
      // DRAWER-CLOSE-FIX (owner, 2026-12-07: "Close is not closing the drawer"): a click event handed in by a button is not a message for the
      // screen; storing it in the history failed, so the drawer stayed open
      const state = given && typeof given === "object" && ("nativeEvent" in given || given instanceof Event) ? undefined : given;
      const depth = depthOf(live.current.location);
      // a message for the screen (e.g. "application submitted") replaces the drawer's entry so the screen gets it
      if (state) void live.current.navigate(withoutDrawer(), { replace: true, preventScrollReset: true, state });
      else if (depth > 0) void live.current.navigate(-depth);
      else void live.current.navigate(withoutDrawer(), { replace: true, preventScrollReset: true });
    },
    leave: (address: string, state?: unknown) => {
      const { path } = split(address);
      const kind = drawerKind(area, opened.current);
      if (path === trim(live.current.location.pathname) || (kind && path === kind.list)) ctx.current.close(state);
      else void live.current.navigate(address, state ? { state } : undefined);
    },
  });

  // the drawer's own navigation shows in the address (a new entry per record, so Back steps back through them)
  useEffect(() => {
    const innerNavigate = router.navigate.bind(router) as NavigateFn;
    // Back inside the drawer is the browser's Back: it steps back through the records, then closes the drawer
    (router as { navigate: unknown }).navigate = ((to: unknown, opts?: Record<string, unknown>) =>
      typeof to === "number" ? live.current.navigate(to) : innerNavigate(to, opts)) as typeof router.navigate;
    const stop = router.subscribe((state) => {
      const address = state.location.pathname + state.location.search + state.location.hash;
      if (address === shown.current || !drawerKind(area, address)) return;
      shown.current = address;
      const replace = state.historyAction === "REPLACE";
      const depth = depthOf(live.current.location);
      void live.current.navigate({ pathname: live.current.location.pathname, search: withDrawer(live.current.location.search, address), hash: live.current.location.hash },
        { replace, preventScrollReset: true, state: { ...((live.current.location.state as object | null) ?? {}), drawerDepth: replace ? depth : depth + 1 } });
    });
    return () => { stop(); router.dispose(); window.dispatchEvent(new Event(CLOSED_EVENT)); };
  }, [area, router]);

  // the browser's Back / Forward (or a new link) moves the drawer to the record in the address
  useEffect(() => {
    if (target === shown.current) return;
    shown.current = target;
    void router.navigate(target, { replace: true });
  }, [router, target]);

  const kind = drawerKind(area, target);
  const [liveLocation] = useState(() => () => router.state.location);
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);
  return (
    <Drawer title={kind?.title(split(target).path) ?? "Record"} onClose={() => ctx.current.close()} layer="z-[110]" testId="record-drawer"
      width={/^\/admin\/students\/[^/?]+/.test(split(target).path) ? "full" : "wide"} /* PAYMENTS-LAYOUT (owner 2026-12-18): a student's record (Payments) gets the wider drawer */
      overlay={<div ref={setOverlayRoot} data-testid="record-drawer-overlays" />}
      actions={<a href={`${__BASE_PATH__.replace(/\/$/, "")}${target}`} target="_blank" rel="noreferrer" title="Open on its own page in a new tab"
        className="grid h-9 w-9 place-items-center rounded-lg text-foreground-600 hover:bg-background-100" data-testid="record-drawer-page">
        <i className="ri-external-link-line" aria-hidden="true" /><span className="sr-only">Open on its own page</span></a>}>
      <OverlayRootContext.Provider value={overlayRoot}><DrawerContext.Provider value={ctx.current}><LiveLocationContext.Provider value={liveLocation}>
        {/* a router of its own inside the screen's router: the outer location and route matches are cleared for it */}
        <UNSAFE_LocationContext.Provider value={null as never}>
          <UNSAFE_RouteContext.Provider value={{ outlet: null, matches: [], isDataRoute: false }}>
            <RouterProvider router={router} />
          </UNSAFE_RouteContext.Provider>
        </UNSAFE_LocationContext.Provider>
      </LiveLocationContext.Provider></DrawerContext.Provider></OverlayRootContext.Provider>
    </Drawer>
  );
}
