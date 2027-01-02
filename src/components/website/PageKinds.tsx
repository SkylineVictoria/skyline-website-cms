// WEBSITE-CMS-2 (owner, 2027-01-02: "finish all remaining pages"): the sections that draw a page's own title and written text and the
// lists kept elsewhere in the system (courses, policies, documents, open positions, the booking calendar, articles, events).
// Every word comes from the database; a list with nothing in it draws its CMS "nothing yet" line or nothing at all.
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): draws the page sections the CMS publishes; wording, colours and order come from the database.
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import HtmlContent from "@/components/feature/HtmlContent";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { useAudience } from "@/lib/audience";
import { calendlyEmbedSrc } from "@/lib/calendly";
import { jobPath } from "@/lib/jobs";
import { listOpenJobs, type Job } from "@/lib/jobsApi";
import { str, targetPath, type Website, type WebsiteSection } from "@/lib/website";
import { Band, CourseTile, Paragraphs, SiteButton } from "@/components/website/parts";
import { formatDateTime, formatDay, HEADING, LINK, sideOf, useAudienceCourses, useSitePage, useSiteText, WRAP } from "@/components/website/siteKit";

type Props = { section: WebsiteSection; site: Website };
const CHIP = "min-h-11 rounded-full border px-4 py-2 font-medium";
const chip = (on: boolean) => `${CHIP} ${on ? "border-[var(--w-text)] bg-[var(--w-text)] text-[var(--w-page-bg)]" : "border-[var(--w-border)] bg-[var(--w-page-bg)] text-[var(--w-text)]"}`;
const H2 = `${HEADING} text-2xl font-semibold sm:text-3xl`;

export function PageHead({ section }: Props) {
  const page = useSitePage();
  const t = useSiteText();
  const title = str(section.content.heading) || page?.title || "";
  if (!title) return null;
  return (
    <section data-section={section.id} className="bg-[var(--w-soft-bg)]">
      <div className={`${WRAP} flex flex-col gap-3 py-10 sm:py-12`}>
        {t("crumb.home") && page && page.slug !== "/" ? <nav aria-label={t("crumb.home")} className="flex gap-2 text-sm text-[var(--w-muted-text)]"><Link to="/" className="hover:underline">{t("crumb.home")}</Link><span aria-hidden="true">/</span><span>{page.title}</span></nav> : null}
        <h1 className={`${HEADING} text-4xl font-bold leading-[1.08] sm:text-5xl`}>{title}</h1>
        <Paragraphs text={str(section.content.intro)} className="max-w-2xl text-lg leading-relaxed text-[var(--w-muted-text)]" />
      </div>
    </section>
  );
}

export function PageBody({ section }: Props) {
  const page = useSitePage();
  if (!page?.body.trim()) return null;
  return <Band tone="page" id={section.id}><div className="max-w-4xl"><HtmlContent html={page.body} className="!text-[var(--w-text)]" /></div></Band>;
}

export function CourseCatalogue({ section, site }: Props) {
  const t = useSiteText();
  const audience = useAudience();
  const courses = useAudienceCourses();
  const { data, status } = usePublicSite();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const [level, setLevel] = useState("");
  const levels = useMemo(() => [...new Set(courses.map((course) => course.category).filter(Boolean))], [courses]);
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return courses.filter((course) => (!level || course.category === level)
      && words.every((word) => `${course.name} ${course.code ?? ""} ${course.cricos ?? ""} ${course.category} ${course.summary ?? ""}`.toLowerCase().includes(word)));
  }, [courses, level, query]);
  const empty = !data.courses.length ? t("courses.empty") : !courses.length ? t("courses.empty_audience") : t("catalogue.none");
  return (
    <Band tone="page" id={section.id}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {t("catalogue.all") ? (
            <div role="group" aria-label={t("course.level")} className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={!level} onClick={() => setLevel("")} className={chip(!level)}>{t("catalogue.all")}</button>
              {levels.map((name) => <button key={name} type="button" aria-pressed={level === name} onClick={() => setLevel(name)} className={chip(level === name)}>{name}</button>)}
            </div>
          ) : null}
          <input type="search" value={query} aria-label={t("catalogue.search") || t("search.label")} placeholder={t("catalogue.search")}
            onChange={(event) => setParams((p) => { const n = new URLSearchParams(p); if (event.target.value) n.set("q", event.target.value); else n.delete("q"); return n; }, { replace: true })}
            className="min-h-11 min-w-0 flex-[0_1_320px] rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] px-4 text-[var(--w-text)]" />
        </div>
        {shown.length ? (
          // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
          <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]" data-testid="course-catalogue">
            {shown.map((course) => <CourseTile key={course.slug} course={course} start={site.starts[course.slug]?.[sideOf(audience)] ?? ""} />)}
          </div>
        // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
        ) : status === "loading" || !empty ? null : <p role="status" className="text-[var(--w-muted-text)]">{empty}</p>}
      </div>
    </Band>
  );
}

export function Policies({ section, site }: Props) {
  const t = useSiteText();
  const [area, setArea] = useState("");
  const areas = [...new Set(site.policies.map((policy) => policy.area).filter(Boolean))];
  const shown = site.policies.filter((policy) => !area || policy.area === area);
  return (
    <Band tone="page" id={section.id}>
      <div className="flex max-w-4xl flex-col gap-5">
        {str(section.content.heading) ? <h2 className={H2}>{str(section.content.heading)}</h2> : null}
        <Paragraphs text={str(section.content.intro)} className="text-lg text-[var(--w-muted-text)]" />
        {areas.length > 1 && t("articles.all") ? (
          <div role="group" className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!area} onClick={() => setArea("")} className={chip(!area)}>{t("articles.all")}</button>
            {areas.map((name) => <button key={name} type="button" aria-pressed={area === name} onClick={() => setArea(name)} className={chip(area === name)}>{name}</button>)}
          </div>
        ) : null}
        {shown.length ? (
          // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
          <ul className="flex flex-col gap-3" data-testid="policy-list">
            {shown.map((policy) => (
              // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
              <li key={policy.slug} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--w-radius)] border border-[var(--w-border)] p-4">
                <span className="flex min-w-0 flex-col gap-1">
                  {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                  <span className="font-semibold text-[var(--w-text)]">{policy.title}</span>
                  {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                  <span className="text-sm text-[var(--w-muted-text)]">{[policy.version && `${t("policy.version")} ${policy.version}`, policy.approved_on && `${t("policy.approved")} ${formatDay(policy.approved_on)}`, policy.review_on && `${t("policy.review")} ${formatDay(policy.review_on)}`].filter(Boolean).join(" · ")}</span>
                </span>
                {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                {t("policy.read") ? <Link to={`/policies/${policy.slug}`} className={`${LINK} py-2`}>{t("policy.read")}</Link> : null}
              </li>
            ))}
          </ul>
        // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
        ) : t("policy.none") ? <p role="status" className="text-[var(--w-muted-text)]">{t("policy.none")}</p> : null}
      </div>
    </Band>
  );
}

export function Documents({ section }: Props) {
  const { data } = usePublicSite();
  const groups = data.documentGroups.filter((group) => group.items.length);
  if (!groups.length) return null;
  return (
    <Band tone="soft" id={section.id}>
      <div className="flex max-w-4xl flex-col gap-8">
        {str(section.content.heading) ? <h2 className={H2}>{str(section.content.heading)}</h2> : null}
        {groups.map((group) => (
          <div key={group.title} className="flex flex-col gap-3">
            <h3 className={`${HEADING} text-xl font-semibold`}>{group.title}</h3>
            <ul className="flex flex-col divide-y divide-[var(--w-border)] rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)]">
              {group.items.map((item, index) => <li key={index}><a href={item.href} target={item.external ? "_blank" : undefined} rel={item.external ? "noreferrer" : undefined} className="block px-4 py-3 text-[var(--w-text)] hover:bg-[var(--w-soft-bg)]">{item.label}</a></li>)}
            </ul>
          </div>
        ))}
      </div>
    </Band>
  );
}

export function Jobs({ section }: Props) {
  const t = useSiteText();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [type, setType] = useState("");
  useEffect(() => { let live = true; listOpenJobs().then((rows) => { if (live) setJobs(rows); }, () => { if (live) setJobs([]); }); return () => { live = false; }; }, []);
  if (!jobs) return null;
  const types = [...new Set(jobs.map((job) => job.employmentType as string))];
  const shown = jobs.filter((job) => !type || job.employmentType === type);
  return (
    <Band tone="page" id={section.id}>
      <div className="flex max-w-4xl flex-col gap-5">
        {str(section.content.heading) ? <h2 className={H2}>{str(section.content.heading)}</h2> : null}
        {types.length > 1 && t("jobs.all") ? (
          <div role="group" className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!type} onClick={() => setType("")} className={chip(!type)}>{t("jobs.all")}</button>
            {types.map((name) => <button key={name} type="button" aria-pressed={type === name} onClick={() => setType(name)} className={chip(type === name)}>{t(`jobs.type.${name}`) || name}</button>)}
          </div>
        ) : null}
        {shown.length ? (
          <ul className="flex flex-col gap-4" data-testid="job-list">
            {shown.map((job) => (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--w-radius)] border border-[var(--w-border)] p-5">
                <span className="flex min-w-0 flex-col gap-2">
                  <span className="flex flex-wrap gap-2">
                    {t(`jobs.type.${job.employmentType}`) ? <span className="rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{t(`jobs.type.${job.employmentType}`)}</span> : null}
                    {job.role ? <span className="rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{job.role}</span> : null}
                    {job.department ? <span className="rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{job.department}</span> : null}
                  </span>
                  <span className={`${HEADING} text-xl font-semibold`}>{job.title}</span>
                  <span className="text-sm text-[var(--w-muted-text)]">{[job.location, job.salary, job.closesOn && t("jobs.closes") ? `${t("jobs.closes")} ${formatDay(job.closesOn)}` : t("jobs.posted") && `${t("jobs.posted")} ${formatDay(job.postedAt.slice(0, 10))}`].filter(Boolean).join(" · ")}</span>
                </span>
                {t("jobs.view") ? <Link to={jobPath(job.id)} className={`${LINK} py-2`}>{t("jobs.view")}</Link> : null}
              </li>
            ))}
          </ul>
        // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
        ) : t("jobs.none") ? <p role="status" className="text-[var(--w-muted-text)]">{t("jobs.none")}</p> : null}
      </div>
    </Band>
  );
}

export function Booking({ section }: Props) {
  const t = useSiteText();
  const { data } = usePublicSite();
  const src = data.settings.calendlyUrl ? calendlyEmbedSrc(data.settings.calendlyUrl, typeof window === "undefined" ? "" : window.location.hostname) : "";
  if (!src) return null; // no booking calendar saved in Website Settings: the section does not show
  return (
    <Band tone="soft" id={section.id}>
      <div className="flex flex-col gap-4">
        {str(section.content.heading) ? <h2 className={H2}>{str(section.content.heading)}</h2> : null}
        <Paragraphs text={str(section.content.intro)} className="text-lg text-[var(--w-muted-text)]" />
        <iframe title={t("booking.title")} src={src} className="block h-[820px] w-full rounded-[var(--w-radius)] border-0 bg-[var(--w-page-bg)] sm:h-[720px]" />
      </div>
    </Band>
  );
}

function SectionHead({ section, site }: Props) {
  const c = section.content;
  if (!str(c.heading) && !str(c.link_label)) return null;
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : <span />}
      <SiteButton site={site} label={c.link_label} target={c.link_target} className={LINK} />
    </div>
  );
}

export function Articles({ section, site }: Props) {
  const c = section.content;
  const t = useSiteText();
  const [topic, setTopic] = useState("");
  const topics = [...new Set(site.articles.map((article) => article.topic).filter(Boolean))];
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const limit = typeof c.limit === "number" && c.limit > 0 ? c.limit : site.articles.length;
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const shown = site.articles.filter((article) => !topic || article.topic === topic).slice(0, limit);
  if (!site.articles.length) return null; // nothing published: the section does not show
  return (
    <Band tone="page" id={section.id}>
      <div className="flex flex-col gap-7">
        <SectionHead section={section} site={site} />
        {c.filters === true && topics.length > 1 && t("articles.all") ? (
          <div role="group" className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!topic} onClick={() => setTopic("")} className={chip(!topic)}>{t("articles.all")}</button>
            {topics.map((name) => <button key={name} type="button" aria-pressed={topic === name} onClick={() => setTopic(name)} className={chip(topic === name)}>{name}</button>)}
          </div>
        ) : null}
        {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
        <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]" data-testid="article-list">
          {shown.map((article) => (
            <Link key={article.slug} to={`/news/${article.slug}`} className="flex flex-col gap-3 rounded-[var(--w-radius)] border-t-2 border-[var(--w-accent)] pt-4">
              {article.image ? <img src={article.image} alt={article.image_alt} loading="lazy" className="aspect-[16/10] w-full rounded-[var(--w-radius)] object-cover" /> : null}
              {article.topic ? <span className="self-start rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{article.topic}</span> : null}
              <span className={`${HEADING} text-xl font-semibold`}>{article.title}</span>
              {article.summary ? <span className="text-[var(--w-muted-text)]">{article.summary}</span> : null}
              <span className="text-sm text-[var(--w-muted-text)]">{formatDay(article.published_at.slice(0, 10))}</span>
            </Link>
          ))}
        </div>
      </div>
    </Band>
  );
}

export function Events({ section, site }: Props) {
  const c = section.content;
  const t = useSiteText();
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const limit = typeof c.limit === "number" && c.limit > 0 ? c.limit : site.events.length;
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const shown = site.events.slice(0, limit);
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  if (!shown.length) return c.show_empty === true && t("events.none") ? <Band tone="page" id={section.id}><p role="status" className="text-[var(--w-muted-text)]">{t("events.none")}</p></Band> : null;
  return (
    <Band tone="soft" id={section.id}>
      <div className="flex flex-col gap-7">
        <SectionHead section={section} site={site} />
        {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
        <ul className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]" data-testid="event-list">
          {shown.map((event) => {
            const at = formatDateTime(event.starts_at);
            // an event that takes bookings opens its own address in the existing enquiry flow; when full, the waiting list
            const full = event.places_left === "0";
            const to = event.book_code ? `/enquire/${event.book_code}` : targetPath(site, event.button_target);
            const label = event.book_code ? (full ? t("events.waitlist") : event.button_label || t("events.book")) : event.button_label;
            const places = event.book_code && event.places_left !== "" ? (full ? t("events.full") : `${event.places_left} ${t("events.places")}`.trim()) : "";
            return (
              <li key={event.id} className="flex items-start gap-4 rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-5">
                <span className="min-w-[64px] rounded-[var(--w-radius)] bg-[var(--w-dark-bg)] px-3 py-2 text-center text-[var(--w-dark-text)]" title={at.full}>
                  <span className="block text-sm">{at.month}</span><span className="block font-[family-name:var(--w-font-heading)] text-2xl font-bold">{at.day}</span>
                </span>
                <span className="flex min-w-0 flex-col gap-1.5">
                  {event.kind ? <span className="self-start rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{event.kind}</span> : null}
                  <span className={`${HEADING} text-lg font-semibold`}>{event.title}</span>
                  <span className="text-sm text-[var(--w-muted-text)]">{[at.full, at.time, event.place, places].filter(Boolean).join(" · ")}</span>
                  {event.summary ? <span className="text-[var(--w-muted-text)]">{event.summary}</span> : null}
                  {to && label ? <Link to={to} className={`${LINK} pt-1`}>{label}</Link> : null}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Band>
  );
}

/** Outside links (documents and other websites), each opening in a new tab. */
export function OutsideLinks({ section }: Props) {
  const links = (Array.isArray(section.content.links) ? (section.content.links as Record<string, unknown>[]) : []).filter((link) => str(link.label) && str(link.url).startsWith("https://"));
  if (!links.length) return null;
  return (
    <Band tone="page" id={section.id}>
      <div className="flex max-w-3xl flex-col gap-4">
        {str(section.content.heading) ? <h2 className={H2}>{str(section.content.heading)}</h2> : null}
        <ul className="flex flex-col divide-y divide-[var(--w-border)] rounded-[var(--w-radius)] border border-[var(--w-border)]">
          {links.map((link, index) => <li key={index}><a href={str(link.url)} target="_blank" rel="noopener noreferrer" className="block px-4 py-3 font-semibold text-[var(--w-link)] hover:bg-[var(--w-soft-bg)]">{str(link.label)}</a></li>)}
        </ul>
      </div>
    </Band>
  );
}

/** The agencies whose signed agreement is in force, from the agency records. */
export function AgentsList({ section, site }: Props) {
  const t = useSiteText();
  return (
    <Band tone="page" id={section.id}>
      <div className="flex max-w-4xl flex-col gap-4">
        {str(section.content.heading) ? <h2 className={H2}>{str(section.content.heading)}</h2> : null}
        <Paragraphs text={str(section.content.intro)} className="text-lg text-[var(--w-muted-text)]" />
        {site.agents.length ? (
          <div className="overflow-x-auto rounded-[var(--w-radius)] border border-[var(--w-border)]" data-testid="agents-list">
            <table className="w-full min-w-[420px] text-left">
              <thead className="bg-[var(--w-soft-bg)] text-sm"><tr><th className="px-4 py-2.5 font-semibold">{t("agents.agency")}</th><th className="px-4 py-2.5 font-semibold">{t("agents.country")}</th><th className="px-4 py-2.5 font-semibold">{t("agents.city")}</th></tr></thead>
              <tbody>{site.agents.map((agent, index) => <tr key={index} className="border-t border-[var(--w-border)]"><td className="px-4 py-2.5 font-semibold">{agent.name}</td><td className="px-4 py-2.5">{agent.country}</td><td className="px-4 py-2.5">{agent.city}</td></tr>)}</tbody>
            </table>
          </div>
        // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
        ) : t("agents.none") ? <p role="status" className="text-[var(--w-muted-text)]">{t("agents.none")}</p> : null}
      </div>
    </Band>
  );
}
