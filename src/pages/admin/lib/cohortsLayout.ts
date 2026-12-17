// COHORTS-VIEWS (owner 2026-12-11): the Cohorts page layouts (Columns, Board, Timeline, Table) and where the chosen one is kept.
// COHORTS-SIMPLE (owner 2026-12-17: "NEW VIEW IN COHORTS (don't replace anything)"): a 5th view, Simple (batch cards per course, PreReq and
// Regular), placed first and the default for everyone who has not picked another view; a picked view is remembered on this browser.
// COHORTS-SIMPLE-DEFAULT (owner 2026-12-17: "make simple view as default plz in cohorts"): the page always opens in Simple; another view
// stays only while its address (?layout=) is open, never remembered for the next visit.
export type CohortsLayout = "simple" | "columns" | "board" | "timeline" | "table";
// rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): the view names offered; layout only, no configurable value.
export const LAYOUTS: { id: CohortsLayout; label: string; icon: string }[] = [
  { id: "simple", label: "Simple", icon: "ri-sparkling-line" },
  { id: "columns", label: "Columns", icon: "ri-layout-column-line" },
  { id: "board", label: "Board", icon: "ri-layout-grid-line" },
  { id: "timeline", label: "Timeline", icon: "ri-bar-chart-horizontal-line" },
  { id: "table", label: "Table", icon: "ri-table-line" },
];
const LAYOUT_KEY = "skyline.cohorts.layout";
/** The view from the address (?layout=), else Simple (screens opened inside another screen: Columns). */
export function readLayout(fromAddress: boolean): CohortsLayout {
  const ok = (v: string | null): v is CohortsLayout => !!v && LAYOUTS.some((l) => l.id === v);
  const q = fromAddress ? new URLSearchParams(window.location.search).get("layout") : null;
  if (ok(q)) return q;
  if (!fromAddress) return "columns";
  return "simple";
}
export function saveLayout(v: CohortsLayout) {
  try { window.localStorage.removeItem(LAYOUT_KEY); } catch { /* storage unavailable */ }
  const q = new URLSearchParams(window.location.search);
  if (v === "simple") q.delete("layout"); else q.set("layout", v);
  const next = window.location.pathname + (q.toString() ? `?${q}` : "") + window.location.hash;
  window.history.replaceState(window.history.state, "", next);
}
