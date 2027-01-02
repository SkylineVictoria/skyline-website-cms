// WEBSITE-CMS-1 (owner, 2027-01-02): shared pieces of the public website's sections: layout classes that draw from the theme's
// variables, the site wording lookup, the site search and the audience's courses. No wording and no colour value is written here.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): shared drawing helpers of the public website; wording and colours come from the database.
import { createContext, useContext, useMemo } from "react";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { useAudience } from "@/lib/audience";
import { rtoZone } from "@/lib/brandText";
import type { Course } from "@/data/courses";

export const WRAP = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
export const HEADING = "font-[family-name:var(--w-font-heading)] tracking-tight text-[var(--w-text)]";
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
const BTN = "inline-flex min-h-11 items-center justify-center rounded-[var(--w-radius)] px-5 py-3 text-center font-semibold transition-opacity hover:opacity-90";
export const BTN_MAIN = `${BTN} bg-[var(--w-button)] text-[var(--w-button-text)]`;
export const BTN_SECOND = `${BTN} border border-[var(--w-text)] bg-[var(--w-page-bg)] text-[var(--w-text)]`;
export const LINK = "font-semibold text-[var(--w-link)] underline-offset-4 hover:underline";

/** A site text by its name; "" when the CMS holds none. */
export function useSiteText(): (key: string) => string {
  const { data } = usePublicSite();
  return (key: string) => data.website.texts[key] ?? "";
}

/** Courses and pages whose name or code holds the words typed. */
export function useSiteSearch(query: string): { courses: Course[]; pages: { title: string; to: string }[] } {
  const { data } = usePublicSite();
  return useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return { courses: [], pages: [] };
    const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
    return {
      courses: data.courses.filter((course) => has(`${course.name} ${course.code ?? ""} ${course.cricos ?? ""} ${course.category}`)).slice(0, 8),
      pages: Object.entries(data.pages).filter(([slug, page]) => !slug.includes(":") && slug !== "/404" && has(page.title)).map(([slug, page]) => ({ title: page.title, to: slug })).slice(0, 6),
    };
  }, [query, data.courses, data.pages]);
}

export const sideOf = (audience: string) => (audience === "local" ? "voe" : "coe");

/** The courses this kind of student can take: an overseas student needs a course with a CRICOS code. */
export function useAudienceCourses(): Course[] {
  const { data } = usePublicSite();
  const audience = useAudience();
  return useMemo(() => (audience === "international" ? data.courses.filter((course) => Boolean(course.cricos)) : data.courses), [audience, data.courses]);
}

export function formatDay(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}


/** The page a section list belongs to: its address, title and written text (for the page title and written text sections). */
export interface SitePage { slug: string; title: string; body: string }
export const SitePageContext = createContext<SitePage | null>(null);
export const useSitePage = () => useContext(SitePageContext);

export function formatDateTime(iso: string): { day: string; month: string; time: string; full: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { day: "", month: "", time: "", full: "" };
  const timeZone = rtoZone(); // an event is at the organisation's own time, wherever the visitor is
  return {
    day: date.toLocaleDateString(undefined, { day: "numeric", timeZone }), month: date.toLocaleDateString(undefined, { month: "short", timeZone }),
    // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
    time: date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone }),
    full: date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone }),
  };
}
