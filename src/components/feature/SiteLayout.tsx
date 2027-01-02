import { useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import SiteHeader from "./SiteHeader";
import SiteFooter from "./SiteFooter";
import { StructuredData } from "./Seo";
import { organizationSchema, websiteSchema } from "@/data/seo";
import { PublicSiteProvider } from "@/hooks/usePublicSite";
import { usePublicSite } from "@/hooks/publicSiteContext";
import PublicAssistant from "./PublicAssistant";
import TenantPublicContent from "./TenantPublicContent";
import { tenantThemeStyle } from "@/lib/tenantTheme";
import { websiteThemeStyle } from "@/lib/website";
import WebsiteHeader from "@/components/website/WebsiteHeader";
import WebsiteFooter from "@/components/website/WebsiteFooter";
import CookieNotice from "@/components/website/CookieNotice";

function ScrollToTop() {
  const location = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [location.pathname]);
  return null;
}

function ScrollProgress() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(scrollable > 0 ? (window.scrollY / scrollable) * 100 : 0);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-transparent" aria-hidden="true">
      <div
        className="h-full bg-primary-500 transition-[width] duration-150 ease-out"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="Back to top"
      className="fixed bottom-6 right-6 z-40 flex h-11 w-11 items-center justify-center rounded-full bg-primary-500 text-background-50 shadow-lg transition-colors hover:bg-primary-600"
    >
      <i className="ri-arrow-up-line text-xl" aria-hidden="true" />
    </button>
  );
}

/**
 * Silently refetches CMS content when the visitor navigates to a new route, so
 * edits made in another tab/session show up without a hard reload. It never
 * blocks rendering or hides already-loaded content.
 */
function RouteRefresh() {
  const { refresh } = usePublicSite();
  const location = useLocation();
  const isFirst = useRef(true);

  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    void refresh();
  }, [location.pathname, refresh]);

  return null;
}

/** WEBSITE-CMS-1: the fonts the published theme names are loaded from the address the CMS holds for each. */
function ThemeFonts() {
  const { data } = usePublicSite();
  const sheets = data.website.fonts.map((font) => font.stylesheet).filter(Boolean).join("|");
  useEffect(() => {
    const links = sheets ? sheets.split("|").map((href) => {
      const link = document.createElement("link");
      link.rel = "stylesheet"; link.href = href; link.dataset.websiteFont = "1";
      document.head.appendChild(link);
      return link;
    }) : [];
    return () => links.forEach((link) => link.remove());
  }, [sheets]);
  return null;
}

function SiteLayoutInner() {
  const { data } = usePublicSite();
  // WEBSITE-CMS-1 (owner 2027-01-02): the site is drawn from the theme the CMS publishes. A college site on its own domain keeps its own
  // look until it has a theme of its own.
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): the published theme styles the whole public site; no configurable value here.
  const themed = !data.tenantSite && Boolean(data.website.theme);
  const style = themed ? { ...tenantThemeStyle(data.theme), ...websiteThemeStyle(data.website.theme, data.website.fonts) } : tenantThemeStyle(data.theme);
  return (
    <div className={`site-public flex min-h-screen flex-col font-body text-base ${themed ? "bg-[var(--w-page-bg)] text-[var(--w-text)] [font-size:calc(1rem*var(--w-scale,1))]" : "bg-background-50"}`} data-tenant-site={data.tenantSite?.tenantId} style={style}>
      {!data.tenantSite ? <StructuredData data={[organizationSchema, websiteSchema]} /> : <StructuredData data={[
        { "@context": "https://schema.org", "@type": "EducationalOrganization", name: data.settings.name, url: window.location.origin, logo: data.settings.logo, email: data.settings.email, telephone: data.settings.phone, address: data.settings.address },
        { "@context": "https://schema.org", "@type": "WebSite", name: data.settings.name, url: window.location.origin },
      ]} />}
      {themed ? <ThemeFonts /> : null}
      <ScrollProgress />
      <ScrollToTop />
      <RouteRefresh />
      {themed ? <WebsiteHeader /> : <SiteHeader />}
      <main id="content" className="flex-1">
        {data.tenantSite ? <TenantPublicContent /> : <Outlet />}
      </main>
      {themed ? <WebsiteFooter /> : <SiteFooter />}
      {themed ? <CookieNotice /> : null}
      {!data.tenantSite ? <PublicAssistant /> : null}
      <BackToTop />
    </div>
  );
}

export default function SiteLayout() {
  return (
    <PublicSiteProvider>
      <SiteLayoutInner />
    </PublicSiteProvider>
  );
}
