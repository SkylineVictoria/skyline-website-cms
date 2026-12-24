// MENU-ONE-ACTIVE (owner 2026-12-24): which menu link belongs to the open page. Only the longest matching link is active, and only its group opens:
// /admin/settings/attendance is Settings › Attendance, never also Website › Website settings. Used by the admin menu and the staff, agency and student menus.
// rule-policy: technical menu-one-active 2026-12-24 owner (MENU-ONE-ACTIVE): menu highlight only; no configurable value.

export interface MenuLink { id: string; route?: string; /** Also active on the pages under its address. */ under?: boolean; children?: MenuLink[]; related?: MenuLink[] }

/** Pages whose address starts like theirs belong to other links. */
const ALONE = new Set(["/", "/admin", "/admin/settings"]);
/** The section shown when the address names none. */
const FIRST: Record<string, [string, string]> = { "/admin/email-management": ["section", "accounts"], "/admin/compliance": ["tab", "overview"], "/admin/staff/templates": ["module", "students"] };

/** 0 = not this link; else the longer the match, the higher. An exact address beats one that only starts the same. */
export function matchScore(route: string, under: boolean, pathname: string, search: string): number {
  const [path, query] = route.split("?");
  const at = under && /^\/admin\/courses\/[^/]+\/[a-z]+$/.test(pathname) ? "/admin/course-fees/wizard" : pathname; // a course's fee pages are under Course fees
  if (at !== path) {
    if (query || !under || ALONE.has(path) || !at.startsWith(path + "/")) return 0;
    if (path === "/admin/integrations" && at.startsWith("/admin/integrations/axcelerate")) return 0; // the import centre has its own link
    return path.length * 10;
  }
  if (!query) return path.length * 10 + 1;
  const actual = new URLSearchParams(search), first = FIRST[path], wanted = [...new URLSearchParams(query)];
  return wanted.every(([k, v]) => (actual.get(k) || (first?.[0] === k ? first[1] : null)) === v) ? path.length * 10 + 1 + wanted.length : 0;
}

/** The ids from the top of the menu down to the one active link; empty when no link belongs to the page. Of two equal matches a link of the open
 *  branch's own parent wins over the parent, otherwise the first one nearest the top. */
export function activePath(menu: MenuLink[], pathname: string, search = ""): string[] {
  let best: string[] = [], score = 0;
  const visit = (links: MenuLink[], above: string[]) => {
    for (const link of links) {
      const here = [...above, link.id];
      if (link.route && !link.children?.length) {
        const s = matchScore(link.route, !!link.under, pathname, search), inBest = best.length > 0 && best.length < here.length && best.every((id, i) => here[i] === id);
        if (s > score || (s > 0 && s === score && (inBest || here.length < best.length))) { best = here; score = s; }
      }
      visit(link.children ?? [], here); visit(link.related ?? [], here);
    }
  };
  visit(menu, []);
  return best;
}

/** The one active entry of a flat menu (`end`: only its exact address). */
export function activeNav<T extends { to: string; end?: boolean }>(nav: T[], pathname: string): T | null {
  let best: T | null = null, score = 0;
  for (const item of nav) {
    const path = item.to.split("?")[0], s = path === pathname ? path.length * 10 + 1 : !item.end && path !== "/" && pathname.startsWith(path + "/") ? path.length * 10 : 0;
    if (s > score) { best = item; score = s; }
  }
  return best;
}
