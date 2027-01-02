// WEBSITE-CMS-1 (owner, 2027-01-02): small drawn pieces the website's sections share (a button, paragraphs, a picture, a band, a course
// tile, the search results). Every word and colour they show comes from the database.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): shared drawn pieces of the public website; wording and colours come from the database.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { formatDay, HEADING, LINK, useSiteSearch, useSiteText, WRAP } from "@/components/website/siteKit";
import { str, targetPath, type Website } from "@/lib/website";
import type { Course } from "@/data/courses";

/** A button drawn only when it has both a label and somewhere to go. */
export function SiteButton({ site, label, target, className }: { site: Website; label: unknown; target: unknown; className: string }) {
  const to = targetPath(site, target);
  const text = str(label);
  if (!to || !text) return null;
  return <Link to={to} className={className}>{text}</Link>;
}

export function Paragraphs({ text, className }: { text: string; className: string }) {
  const parts = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  return <>{parts.map((part, index) => <p key={index} className={className}>{part}</p>)}</>;
}

export function Picture({ src, alt, className }: { src: string; alt: string; className: string }) {
  if (!src) return null;
  return <img src={src} alt={alt} loading="lazy" className={`${className} rounded-[var(--w-radius)] object-cover`} />;
}

export function Band({ tone, id, children }: { tone: "page" | "soft" | "dark" | "badge"; id: string; children: ReactNode }) {
  const bg = { page: "bg-[var(--w-page-bg)]", soft: "bg-[var(--w-soft-bg)]", dark: "bg-[var(--w-dark-bg)]", badge: "bg-[var(--w-badge-bg)]" }[tone];
  return <section data-section={id} className={bg}><div className={`${WRAP} py-14 sm:py-[72px]`}>{children}</div></section>;
}

/* ------------------------------------------------------------------ search */

export function SearchResults({ query, onPick }: { query: string; onPick?: () => void }) {
  const t = useSiteText();
  const found = useSiteSearch(query);
  if (!query.trim()) return null;
  const none = !found.courses.length && !found.pages.length;
  return (
    // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
    <div role="status" className="rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-3 text-left shadow-lg">
      {none ? <p className="px-2 py-1 text-[var(--w-muted-text)]">{t("search.none")}</p> : null}
      {found.courses.length ? <p className="px-2 pt-1 text-sm text-[var(--w-muted-text)]">{t("search.courses")}</p> : null}
      {found.courses.map((course) => (
        <Link key={course.slug} to={`/courses/${course.slug}`} onClick={onPick} className="block rounded px-2 py-2 text-[var(--w-text)] hover:bg-[var(--w-soft-bg)]">
          <span className="font-semibold">{course.name}</span>{course.code ? <span className="text-[var(--w-muted-text)]"> · {course.code}</span> : null}
        </Link>
      ))}
      {found.pages.length ? <p className="px-2 pt-2 text-sm text-[var(--w-muted-text)]">{t("search.pages")}</p> : null}
      {found.pages.map((page) => <Link key={page.to} to={page.to} onClick={onPick} className="block rounded px-2 py-2 font-semibold text-[var(--w-text)] hover:bg-[var(--w-soft-bg)]">{page.title}</Link>)}
    </div>
  );
}

/* ------------------------------------------------------------------ course helpers */

export function CourseTile({ course, start }: { course: Course; start: string }) {
  const t = useSiteText();
  const codes = [course.code, course.cricos ? `${t("course.cricos")} ${course.cricos}`.trim() : t("course.local_only")].filter(Boolean).join(" · ");
  return (
    <Link to={`/courses/${course.slug}`} className="flex flex-col gap-3 rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-6 hover:border-[var(--w-text)]">
      {course.category ? <span className="self-start rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{course.category}</span> : null}
      <span className={`${HEADING} text-xl font-semibold`}>{course.name}</span>
      {codes ? <span className="text-sm text-[var(--w-muted-text)]">{codes}</span> : null}
      <span className="mt-auto flex flex-wrap items-end justify-between gap-3 pt-4 text-[var(--w-text)]">
        <span className="flex flex-col text-sm">
          {course.duration ? <span className="font-semibold">{course.duration}</span> : null}
          {start ? <span className="text-[var(--w-muted-text)]">{formatDay(start)}</span> : null}
        </span>
        {t("course.view") ? <span className={LINK}>{t("course.view")}</span> : null}
      </span>
    </Link>
  );
}

