// WEBSITE-CMS-1 / WEBSITE-MENU (owner, 2027-01-02: "fix menu too properly"): the public header. Codes, contact details, the menu, the
// button label and every word come from the CMS. On a wide screen the menu is one row: items that do not fit move into a last group
// (its name is site wording), a group opens on click or when the pointer rests on it and closes on Escape, on a click elsewhere and on
// navigation. On a narrow screen the Menu button opens the whole menu as a list with its groups folded. Search opens in its own panel.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): draws the header from Website Settings, the menu and the site wording; no configurable value here.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { setAudience, useAudience, type Audience } from "@/lib/audience";
import { targetPath } from "@/lib/website";
import { SearchResults } from "@/components/website/parts";
import { BTN_MAIN, useAudienceCourses, WRAP } from "@/components/website/siteKit";
import type { NavChild, NavItem } from "@/data/site";

export interface HeaderSettings { name: string; logo: string; logoAlt: string; phone: string; phoneHref: string; email: string; emailHref: string; codes: string }
export interface HeaderViewProps {
  navigation: NavItem[]; settings: HeaderSettings; texts: Record<string, string>; applyTo: string; signInTo: string;
  /** the narrow layout (the Menu button) instead of the one-row menu */
  compact: boolean;
  /** inside the CMS preview: not sticky, and links do not leave the editor */
  preview?: boolean;
}

/** A group's links: its own children, or the links of its columns (the Courses menu), each column under its title. */
function groupsOf(item: NavItem): { title: string; links: NavChild[] }[] {
  if (item.children?.length) return [{ title: "", links: item.children }];
  return (item.columns ?? []).filter((column) => column.links.length).map((column) => ({ title: column.title, links: column.links }));
}
const isActive = (to: string | undefined, path: string) => Boolean(to) && (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`));
const groupActive = (item: NavItem, path: string) => isActive(item.to, path) || groupsOf(item).some((group) => group.links.some((link) => isActive(link.to, path)));

function AudienceSwitch({ t }: { t: (key: string) => string }) {
  const audience = useAudience();
  const choices: [Audience, string][] = [["international", t("audience.international")], ["local", t("audience.local")]];
  if (!choices.every(([, label]) => label)) return null;
  return (
    <span role="group" aria-label={t("audience.label")} className="inline-flex overflow-hidden rounded-full border border-[color-mix(in_srgb,var(--w-dark-text)_35%,transparent)]">
      {choices.map(([value, label]) => (
        <button key={value} type="button" aria-pressed={audience === value} onClick={() => setAudience(value)}
          className={`min-h-8 px-3.5 py-1 ${audience === value ? "bg-[var(--w-dark-text)] font-semibold text-[var(--w-dark-bg)]" : ""}`}>{label}</button>
      ))}
    </span>
  );
}

/** The links of one open group, as a panel (wide screen) or an indented list (narrow screen). */
function GroupLinks({ item, path, onPick, flat }: { item: NavItem; path: string; onPick: (event: ReactMouseEvent) => void; flat: boolean }) {
  const groups = groupsOf(item);
  const link = "block rounded-[calc(var(--w-radius)/2)] px-3 py-2.5 hover:bg-[var(--w-soft-bg)]";
  return (
    <div className={flat ? "flex flex-col pb-2 pl-3" : `flex gap-6 ${groups.length > 1 ? "flex-row" : "flex-col"}`}>
      {item.to ? <Link to={item.to} onClick={onPick} aria-current={path === item.to ? "page" : undefined} className={`${link} font-semibold ${flat || groups.length < 2 ? "" : "self-start whitespace-nowrap"}`}>{item.label}</Link> : null}
      {groups.map((group, at) => (
        <div key={at} className="flex min-w-[200px] flex-col">
          {group.title ? <p className="px-3 pb-1 pt-2 text-sm font-semibold text-[var(--w-muted-text)]">{group.title}</p> : null}
          {group.links.map((child, index) => <Link key={index} to={child.to} onClick={onPick} aria-current={isActive(child.to, path) ? "page" : undefined}
            className={`${link} ${isActive(child.to, path) ? "font-semibold text-[var(--w-link)]" : ""}`}>{child.label}</Link>)}
        </div>
      ))}
    </div>
  );
}

export function WebsiteHeaderView({ navigation, settings: s, texts, applyTo, signInTo, compact, preview = false }: HeaderViewProps) {
  const t = (key: string) => texts[key] ?? "";
  const { pathname } = useLocation();
  const items = navigation.filter((item) => item.label && (item.to || groupsOf(item).length));
  const [openGroup, setOpenGroup] = useState<number | "more" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [fit, setFit] = useState(items.length);
  const bar = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const closeAll = () => { setOpenGroup(null); setMenuOpen(false); setSearchOpen(false); setQuery(""); };
  const pick = (event: ReactMouseEvent) => { if (preview) event.preventDefault(); closeAll(); };

  useEffect(() => { setOpenGroup(null); setMenuOpen(false); setSearchOpen(false); setQuery(""); }, [pathname]);
  useEffect(() => {
    const away = (event: MouseEvent) => { if (bar.current && !bar.current.contains(event.target as Node)) { setOpenGroup(null); setSearchOpen(false); } };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpenGroup(null); setMenuOpen(false); setSearchOpen(false); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, []);
  // how many items fit on the row; the rest go under the last group
  const labels = items.map((item) => item.label).join("|");
  useLayoutEffect(() => {
    if (compact) return undefined;
    const work = () => {
      const space = row.current?.clientWidth ?? 0;
      const widths = Array.from(measure.current?.children ?? []).map((node) => (node as HTMLElement).offsetWidth);
      const more = widths.pop() ?? 0;
      const total = widths.reduce((sum, width) => sum + width, 0);
      if (total <= space) { setFit(widths.length); return; }
      let used = more, count = 0;
      for (const width of widths) { if (used + width > space) break; used += width; count += 1; }
      setFit(count);
    };
    work();
    const watch = new ResizeObserver(work);
    if (row.current) watch.observe(row.current);
    if (measure.current) watch.observe(measure.current);
    return () => watch.disconnect();
  }, [compact, labels]);

  const shown = compact ? items : items.slice(0, fit);
  const rest = compact ? [] : items.slice(fit);
  const moreLabel = t("header.more");
  const top = "inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded-[calc(var(--w-radius)/2)] px-3 font-medium hover:bg-[var(--w-soft-bg)]";
  const on = "text-[var(--w-link)] underline decoration-2 underline-offset-8";
  const panel = "absolute top-full z-40 mt-1 max-h-[70vh] overflow-y-auto rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-2 shadow-xl";
  const hover = (value: number | "more" | null) => (preview ? {} : { onMouseEnter: () => setOpenGroup(value), onMouseLeave: () => setOpenGroup(null) });
  // rule-policy: technical website-menu 2027-01-02 owner (WEBSITE-MENU): drawing of the website menu; wording and items come from the database; no configurable value here.
  const caret = (open: boolean) => <i className={`ri-arrow-down-s-line text-lg transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />;

  return (
    <header className={`${preview ? "" : "sticky top-0"} z-30`} data-testid="site-header">
      {t("header.skip") && !preview ? <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-[var(--w-page-bg)] focus:p-3">{t("header.skip")}</a> : null}
      <div className="bg-[var(--w-dark-bg)] text-sm text-[var(--w-dark-text)]">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2`}>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">{s.codes ? <span>{s.codes}</span> : null}<AudienceSwitch t={t} /></span>
          <span className="flex flex-wrap items-center gap-x-6 gap-y-1">
            {s.phone ? <a href={s.phoneHref} className="py-1 hover:underline">{s.phone}</a> : null}
            {s.email && !compact ? <a href={s.emailHref} className="py-1 hover:underline">{s.email}</a> : null}
            {signInTo && t("header.sign_in") ? <Link to={signInTo} onClick={pick} className="py-1 hover:underline">{t("header.sign_in")}</Link> : null}
          </span>
        </div>
      </div>
      <div ref={bar} className="relative border-b border-[var(--w-border)] bg-[var(--w-page-bg)] text-[var(--w-text)] shadow-sm">
        <div className={`${WRAP} flex items-center gap-4 py-3`}>
          <Link to="/" onClick={pick} aria-label={s.name} className="flex min-h-11 shrink-0 items-center">
            {s.logo ? <img src={s.logo} alt={s.logoAlt || s.name} className="h-11 w-auto max-w-[180px] object-contain" /> : <span className="font-[family-name:var(--w-font-heading)] text-xl font-bold">{s.name}</span>}
          </Link>
          {compact ? <span className="flex-1" /> : (
            <nav ref={row} aria-label={t("header.menu")} className="relative flex min-w-0 flex-1 items-center" data-testid="site-menu">
              {/* the same labels, unseen, to measure what fits */}
              <div ref={measure} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 flex h-0 overflow-hidden">
                {items.map((item, index) => <span key={index} className={top}>{item.label}{groupsOf(item).length ? caret(false) : null}</span>)}
                <span className={top}>{moreLabel}{caret(false)}</span>
              </div>
              {shown.map((item, index) => {
                if (!groupsOf(item).length) return <Link key={index} to={item.to ?? "/"} onClick={pick} aria-current={isActive(item.to, pathname) ? "page" : undefined} className={`${top} ${isActive(item.to, pathname) ? on : ""}`}>{item.label}</Link>;
                const open = openGroup === index;
                return (
                  <div key={index} className="relative" {...hover(index)}>
                    <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpenGroup(index)} className={`${top} ${groupActive(item, pathname) ? on : ""}`}>{item.label}{caret(open)}</button>
                    {open ? <div className={`${panel} left-0`} data-testid="site-menu-panel"><GroupLinks item={item} path={pathname} onPick={pick} flat={false} /></div> : null}
                  </div>
                );
              })}
              {rest.length && moreLabel ? (
                <div className="relative" {...hover("more")}>
                  <button type="button" aria-expanded={openGroup === "more"} aria-haspopup="true" onClick={() => setOpenGroup("more")} className={`${top} ${rest.some((item) => groupActive(item, pathname)) ? on : ""}`} data-testid="site-menu-more">{moreLabel}{caret(openGroup === "more")}</button>
                  {openGroup === "more" ? <div className={`${panel} right-0 min-w-[240px]`}>{rest.map((item, index) => <GroupLinks key={index} item={item} path={pathname} onPick={pick} flat />)}</div> : null}
                </div>
              ) : null}
            </nav>
          )}
          {t("search.label") ? <button type="button" aria-expanded={searchOpen} aria-controls="site-search" onClick={() => { setSearchOpen((v) => !v); setOpenGroup(null); setMenuOpen(false); }}
            className={`${top} shrink-0 border border-[var(--w-border)]`} data-testid="site-search-open"><i className="ri-search-line text-lg" aria-hidden="true" /><span className={compact ? "sr-only" : ""}>{t("search.label")}</span></button> : null}
          {applyTo && t("header.apply") && !compact ? <Link to={applyTo} onClick={pick} className={`${BTN_MAIN} shrink-0 whitespace-nowrap`}>{t("header.apply")}</Link> : null}
          {compact && t("header.menu") ? <button type="button" aria-expanded={menuOpen} aria-controls="site-menu-list" onClick={() => { setMenuOpen((v) => !v); setSearchOpen(false); }}
            className={`${top} shrink-0 border border-[var(--w-border)] font-semibold`} data-testid="site-menu-open"><i className={menuOpen ? "ri-close-line text-lg" : "ri-menu-line text-lg"} aria-hidden="true" />{t("header.menu")}</button> : null}
        </div>
        {searchOpen ? (
          <div id="site-search" className="border-t border-[var(--w-border)] bg-[var(--w-page-bg)]">
            <div className={`${WRAP} flex flex-col gap-3 py-4`}>
              <input type="search" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("search.label")} placeholder={t("search.placeholder")}
                className="min-h-12 w-full rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] px-4 text-[var(--w-text)]" data-testid="site-search-input" />
              {/* // rule-policy: technical website-menu 2027-01-02 owner (WEBSITE-MENU): drawing of the website menu; wording and items come from the database; no configurable value here. */}
              <div onClickCapture={(event) => { if (preview && (event.target as Element).closest("a")) event.preventDefault(); }}><SearchResults query={query} onPick={closeAll} /></div>
            </div>
          </div>
        ) : null}
        {compact && menuOpen ? (
          <nav id="site-menu-list" aria-label={t("header.menu")} className="max-h-[75vh] overflow-y-auto border-t border-[var(--w-border)] bg-[var(--w-page-bg)]" data-testid="site-menu-list">
            <div className={`${WRAP} flex flex-col pb-24 pt-3`}>
              {items.map((item, index) => {
                if (!groupsOf(item).length) return <Link key={index} to={item.to ?? "/"} onClick={pick} aria-current={isActive(item.to, pathname) ? "page" : undefined} className={`flex min-h-12 items-center border-b border-[var(--w-border)] font-medium ${isActive(item.to, pathname) ? "text-[var(--w-link)]" : ""}`}>{item.label}</Link>;
                const open = openGroup === index;
                return (
                  <div key={index} className="border-b border-[var(--w-border)]">
                    <button type="button" aria-expanded={open} onClick={() => setOpenGroup(open ? null : index)} className={`flex min-h-12 w-full items-center justify-between font-medium ${groupActive(item, pathname) ? "text-[var(--w-link)]" : ""}`}>{item.label}{caret(open)}</button>
                    {open ? <GroupLinks item={item} path={pathname} onPick={pick} flat /> : null}
                  </div>
                );
              })}
              {s.email ? <a href={s.emailHref} className="flex min-h-12 items-center text-[var(--w-muted-text)]">{s.email}</a> : null}
              {applyTo && t("header.apply") ? <Link to={applyTo} onClick={pick} className={`${BTN_MAIN} mt-2`}>{t("header.apply")}</Link> : null}
            </div>
          </nav>
        ) : null}
      </div>
    </header>
  );
}

/** True while the window is narrower than the one-row menu needs. */
function useCompact(): boolean {
  const query = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => setWide(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return !wide;
}

export default function WebsiteHeader() {
  const { data } = usePublicSite();
  const compact = useCompact();
  const s = data.settings;
  const texts = data.website.texts;
  const codes = [s.rto ? `${texts["footer.rto"] ?? ""} ${s.rto}`.trim() : "", s.cricos ? `${texts["footer.cricos"] ?? ""} ${s.cricos}`.trim() : ""].filter(Boolean).join(" · ");
  // WEBSITE-REMAINING: the Courses group lists the courses this kind of student can take (the switch in the top bar)
  // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server; no configurable value.
  const open = useAudienceCourses();
  const navigation = useMemo(() => { const can = new Set(open.map((course) => `/courses/${course.slug}`));
    return data.navigation.map((item) => (item.columns ? { ...item, columns: item.columns.map((column) => ({ ...column, links: column.links.filter((link) => !link.to.startsWith("/courses/") || can.has(link.to)) })) } : item)); }, [data.navigation, open]);
  return <WebsiteHeaderView navigation={navigation} texts={texts} compact={compact} applyTo={targetPath(data.website, "flow:application")} signInTo={targetPath(data.website, "flow:sign-in")}
    settings={{ name: s.name, logo: s.logoConfigured, logoAlt: s.logoAlt, phone: s.phone, phoneHref: s.phoneHref, email: s.email, emailHref: s.emailHref, codes }} />;
}
