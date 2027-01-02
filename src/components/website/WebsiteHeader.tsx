// WEBSITE-CMS-1 (owner, 2027-01-02): the public header. Codes, contact details, menu, button label and wording all come from the CMS.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): draws the header from Website Settings, the menu and the site wording; no configurable value here.
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { setAudience, useAudience, type Audience } from "@/lib/audience";
import { targetPath } from "@/lib/website";
import { SearchResults } from "@/components/website/parts";
import { BTN_MAIN, useSiteText, WRAP } from "@/components/website/siteKit";

function AudienceSwitch() {
  const t = useSiteText();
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

function HeaderSearch() {
  const t = useSiteText();
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const location = useLocation();
  useEffect(() => { setQuery(""); }, [location.pathname]);
  useEffect(() => {
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setQuery(""); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);
  if (!t("search.label")) return null;
  return (
    <div ref={box} className="relative min-w-[120px] flex-[0_1_240px]">
      <label className="flex min-h-11 items-center gap-2 rounded-[var(--w-radius)] border border-[var(--w-border)] px-3">
        <span className="text-sm text-[var(--w-muted-text)]">{t("search.label")}</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }}
          aria-label={t("search.label")} placeholder={t("search.placeholder")} className="w-full min-w-0 bg-transparent text-[var(--w-text)] outline-none" />
      </label>
      {query.trim() ? <div className="absolute right-0 top-full z-40 mt-2 w-[min(360px,90vw)]"><SearchResults query={query} onPick={() => setQuery("")} /></div> : null}
    </div>
  );
}

export default function WebsiteHeader() {
  const { data } = usePublicSite();
  const t = useSiteText();
  const s = data.settings;
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => { setOpen(false); }, [location.pathname]);
  const codes = [s.rto ? `${t("footer.rto")} ${s.rto}`.trim() : "", s.cricos ? `${t("footer.cricos")} ${s.cricos}`.trim() : ""].filter(Boolean).join(" · ");
  const applyTo = targetPath(data.website, "flow:application");
  const signInTo = targetPath(data.website, "flow:sign-in");
  const items = data.navigation.filter((item) => item.label);
  const linkClass = ({ isActive }: { isActive: boolean }) => `py-3 ${isActive ? "font-semibold underline underline-offset-8" : ""}`;
  return (
    <header className="relative z-30">
      {t("header.skip") ? <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-[var(--w-page-bg)] focus:p-3">{t("header.skip")}</a> : null}
      <div className="bg-[var(--w-dark-bg)] text-sm text-[var(--w-dark-text)]">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2`}>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">{codes ? <span>{codes}</span> : null}<AudienceSwitch /></span>
          <span className="flex flex-wrap items-center gap-x-6 gap-y-1">
            {s.phone ? <a href={s.phoneHref} className="py-1 hover:underline">{s.phone}</a> : null}
            {s.email ? <a href={s.emailHref} className="py-1 hover:underline">{s.email}</a> : null}
            {signInTo && t("header.sign_in") ? <Link to={signInTo} className="py-1 hover:underline">{t("header.sign_in")}</Link> : null}
          </span>
        </div>
      </div>
      <div className="border-b border-[var(--w-border)] bg-[var(--w-page-bg)] text-[var(--w-text)]">
        <div className={`${WRAP} flex flex-wrap items-center gap-x-6 gap-y-3 py-4`}>
          <Link to="/" aria-label={s.name} className="flex min-h-11 items-center">
            {s.logoConfigured ? <img src={s.logoConfigured} alt={s.logoAlt || s.name} className="h-12 w-auto" /> : <span className="font-[family-name:var(--w-font-heading)] text-xl font-bold">{s.name}</span>}
          </Link>
          {t("header.menu") ? <button type="button" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen((v) => !v)}
            className="ml-auto min-h-11 rounded-[var(--w-radius)] border border-[var(--w-border)] px-4 font-semibold lg:hidden">{t("header.menu")}</button> : null}
          <nav id="site-menu" aria-label={t("header.menu")} className={`${open ? "flex" : "hidden"} w-full flex-col gap-x-5 lg:flex lg:w-auto lg:flex-1 lg:flex-row lg:flex-wrap lg:items-center`}>
            {items.map((item, index) => {
              const children = item.children?.length ? item.children : (item.columns ?? []).flatMap((column) => column.links);
              if (!children.length) return item.to ? <NavLink key={index} to={item.to} end={item.to === "/"} className={linkClass}>{item.label}</NavLink> : null;
              return (
                <details key={index} className="group relative">
                  <summary className="cursor-pointer list-none py-3 [&::-webkit-details-marker]:hidden">{item.label} <span aria-hidden="true">▾</span></summary>
                  <div className="flex flex-col pb-2 pl-4 lg:absolute lg:left-0 lg:top-full lg:z-40 lg:min-w-[230px] lg:rounded-[var(--w-radius)] lg:border lg:border-[var(--w-border)] lg:bg-[var(--w-page-bg)] lg:p-2 lg:shadow-lg">
                    {item.to ? <NavLink to={item.to} className="rounded px-2 py-2 font-semibold hover:bg-[var(--w-soft-bg)]">{item.label}</NavLink> : null}
                    {children.map((child, at) => <NavLink key={at} to={child.to} className="rounded px-2 py-2 hover:bg-[var(--w-soft-bg)]">{child.label}</NavLink>)}
                  </div>
                </details>
              );
            })}
          </nav>
          <div className={`${open ? "flex" : "hidden"} w-full flex-wrap items-center gap-3 lg:flex lg:w-auto`}>
            <HeaderSearch />
            {applyTo && t("header.apply") ? <Link to={applyTo} className={BTN_MAIN}>{t("header.apply")}</Link> : null}
          </div>
        </div>
      </div>
    </header>
  );
}
