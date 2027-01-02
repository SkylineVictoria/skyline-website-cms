// WEBSITE-CMS-1 (owner, 2027-01-02): a public page is a list of sections an Admin arranges in the CMS. This file only knows how each
// kind of section is drawn. Every word, picture, link and colour comes from the database; a blank value draws nothing.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): draws the sections the CMS publishes; wording, colours and order come from the database.
import { useMemo, useState, type ReactNode } from "react";
import { BTN_MAIN, BTN_SECOND, formatDay, HEADING, LINK, sideOf, useAudienceCourses, useSiteSearch, useSiteText, WRAP } from "@/components/website/siteKit";
import { Link, useNavigate } from "react-router-dom";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { useAudience } from "@/lib/audience";
import { cmsPageAtPath } from "@/lib/cmsPath";
import { list, str, targetPath, type Website, type WebsiteSection } from "@/lib/website";
import { Band, CourseTile, Paragraphs, Picture, SearchResults, SiteButton } from "@/components/website/parts";
import { AgentsList, Articles, Booking, CourseCatalogue, Documents, Events, Jobs, OutsideLinks, PageBody, PageHead, Policies } from "@/components/website/PageKinds";
import { SitePageContext, type SitePage } from "@/components/website/siteKit";
import type { Course } from "@/data/courses";

/* ------------------------------------------------------------------ the kinds */

function Hero({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  const t = useSiteText();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const image = str(c.image);
  return (
    <section data-section={section.id} className="bg-[var(--w-soft-bg)]">
      <div className={`${WRAP} flex flex-wrap items-center gap-12 py-14 sm:py-[72px]`}>
        <div className="flex min-w-0 flex-[1_1_440px] flex-col gap-6">
          {str(c.eyebrow) ? <p className="text-sm font-semibold uppercase tracking-widest text-[var(--w-link)]">{str(c.eyebrow)}</p> : null}
          {str(c.headline) ? <h1 className={`${HEADING} text-4xl font-bold leading-[1.05] sm:text-6xl`}>{str(c.headline)}</h1> : null}
          <Paragraphs text={str(c.intro)} className="max-w-xl text-lg leading-relaxed text-[var(--w-muted-text)]" />
          {c.search === true ? (
            <div className="relative max-w-xl">
              {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
              <form role="search" onSubmit={(event) => { event.preventDefault(); navigate(`/our-courses${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`); }}
                className="flex flex-wrap gap-2 rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-2">
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("search.hero_placeholder") || t("search.label")}
                  placeholder={t("search.hero_placeholder")} className="min-h-12 min-w-0 flex-[1_1_220px] bg-transparent px-3 text-[var(--w-text)] outline-none" />
                {t("search.button") ? <button type="submit" className={BTN_MAIN}>{t("search.button")}</button> : null}
              </form>
              {query.trim() ? <div className="absolute inset-x-0 top-full z-20 mt-2"><SearchResults query={query} onPick={() => setQuery("")} /></div> : null}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <SiteButton site={site} label={c.button1_label} target={c.button1_target} className={BTN_MAIN} />
            <SiteButton site={site} label={c.button2_label} target={c.button2_target} className={BTN_SECOND} />
          </div>
        </div>
        <Picture src={image} alt={str(c.image_alt)} className="aspect-[4/3] min-w-0 flex-[1_1_380px]" />
      </div>
    </section>
  );
}

function Intake({ section, site }: { section: WebsiteSection; site: Website }) {
  const t = useSiteText();
  const audience = useAudience();
  const courses = useAudienceCourses();
  const side = sideOf(audience);
  const dated = courses.map((course) => ({ course, day: site.starts[course.slug]?.[side] ?? "" })).filter((row) => row.day).sort((a, b) => a.day.localeCompare(b.day));
  if (!dated.length) return null; // no start date on record: the band does not show
  const first = dated[0].day;
  const names = dated.filter((row) => row.day === first).map((row) => row.course.name).join(", ");
  const to = targetPath(site, section.content.link_target);
  return (
    <div data-section={section.id} className="bg-[var(--w-badge-bg)] text-[var(--w-text)]">
      <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-3`}>
        <span><span className="font-semibold">{t("intake.prefix")} {formatDay(first)}.</span> {names}</span>
        {to && t("intake.link") ? <Link to={to} className={LINK}>{t("intake.link")}</Link> : null}
      </div>
    </div>
  );
}

function CourseList({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  const t = useSiteText();
  const audience = useAudience();
  const { data, status } = usePublicSite();
  const open = useAudienceCourses();
  // featured courses lead, as the Courses screen of the CMS says
  const all = useMemo(() => [...open.filter((course) => data.featuredCourses.some((f) => f.slug === course.slug)), ...open.filter((course) => !data.featuredCourses.some((f) => f.slug === course.slug))], [open, data.featuredCourses]);
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  const limit = typeof c.limit === "number" && c.limit > 0 ? c.limit : all.length;
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  const courses = all.slice(0, limit);
  const empty = data.courses.length ? t("courses.empty_audience") : t("courses.empty");
  return (
    <Band tone="page" id={section.id}>
      <div className="flex flex-col gap-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-2">
            {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
            <Paragraphs text={str(c.intro)} className="text-lg text-[var(--w-muted-text)]" />
          </div>
          <SiteButton site={site} label={c.link_label} target={c.link_target} className={LINK} />
        </div>
        {courses.length ? (
          // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
          <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
            {courses.map((course) => <CourseTile key={course.slug} course={course} start={site.starts[course.slug]?.[sideOf(audience)] ?? ""} />)}
          </div>
        // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
        ) : status === "loading" ? null : empty ? <p className="text-[var(--w-muted-text)]">{empty}</p> : null}
      </div>
    </Band>
  );
}

function Steps({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  const steps = list(c.steps);
  return (
    <section data-section={section.id} className="bg-[var(--w-dark-bg)] text-[var(--w-dark-text)]">
      <div className={`${WRAP} flex flex-col gap-8 py-14 sm:py-[72px]`}>
        <div className="flex max-w-2xl flex-col gap-2">
          {str(c.heading) ? <h2 className="font-[family-name:var(--w-font-heading)] text-3xl font-semibold tracking-tight sm:text-4xl">{str(c.heading)}</h2> : null}
          <Paragraphs text={str(c.intro)} className="text-lg opacity-80" />
        </div>
        {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
        <ol className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(230px,1fr))]">
          {steps.map((step, index) => {
            const to = targetPath(site, step.link_target);
            return (
              <li key={index} className="flex flex-col gap-3 rounded-[var(--w-radius)] border border-[color-mix(in_srgb,var(--w-dark-text)_18%,transparent)] p-6">
                <span className="font-[family-name:var(--w-font-heading)] text-2xl font-bold text-[var(--w-accent)]">{index + 1}</span>
                {str(step.title) ? <span className="text-lg font-semibold">{str(step.title)}</span> : null}
                {str(step.text) ? <span className="opacity-80">{str(step.text)}</span> : null}
                {to && str(step.link_label) ? <Link to={to} className="mt-auto pt-2 font-semibold text-[var(--w-accent)] underline-offset-4 hover:underline">{str(step.link_label)}</Link> : null}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function Cards({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  const cards = list(c.cards);
  if (!cards.length && !str(c.heading)) return null;
  return (
    <Band tone="page" id={section.id}>
      <div className="flex flex-col gap-7">
        {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
        {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
        <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
          {cards.map((card, index) => (
            <div key={index} className="flex flex-col gap-2 rounded-[var(--w-radius)] bg-[var(--w-soft-bg)] p-6">
              {str(card.title) ? <h3 className={`${HEADING} text-xl font-semibold`}>{str(card.title)}</h3> : null}
              {str(card.text) ? <p className="text-[var(--w-muted-text)]">{str(card.text)}</p> : null}
              <span className="mt-auto pt-2"><SiteButton site={site} label={card.link_label} target={card.link_target} className={LINK} /></span>
            </div>
          ))}
        </div>
      </div>
    </Band>
  );
}

function PictureText({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  return (
    <Band tone="soft" id={section.id}>
      <div className="flex flex-wrap items-center gap-12">
        <Picture src={str(c.image)} alt={str(c.image_alt)} className="aspect-[4/3] min-w-0 flex-[1_1_380px]" />
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-4">
          {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
          <Paragraphs text={str(c.body)} className="text-lg leading-relaxed text-[var(--w-muted-text)]" />
          <span><SiteButton site={site} label={c.link_label} target={c.link_target} className={LINK} /></span>
        </div>
      </div>
    </Band>
  );
}

function TextBlock({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  if (!str(c.heading) && !str(c.body)) return null;
  return (
    <Band tone="page" id={section.id}>
      <div className="flex max-w-3xl flex-col gap-4">
        {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
        <Paragraphs text={str(c.body)} className="text-lg leading-relaxed text-[var(--w-muted-text)]" />
        <span><SiteButton site={site} label={c.link_label} target={c.link_target} className={LINK} /></span>
      </div>
    </Band>
  );
}

function Partners({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  const logos = list(c.partners).filter((partner) => str(partner.image));
  if (!logos.length) return null; // no partner entered: the section does not show
  return (
    <Band tone="page" id={section.id}>
      <div className="flex flex-col gap-6">
        <div className="flex max-w-2xl flex-col gap-2">
          {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
          <Paragraphs text={str(c.intro)} className="text-lg text-[var(--w-muted-text)]" />
        </div>
        {/* // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value. */}
        <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
          {logos.map((partner, index) => <img key={index} src={str(partner.image)} alt={str(partner.name)} loading="lazy" className="aspect-[3/2] w-full rounded-[var(--w-radius)] bg-[var(--w-soft-bg)] object-contain p-4" />)}
        </div>
        <span><SiteButton site={site} label={c.button1_label} target={c.button1_target} className={BTN_SECOND} /></span>
      </div>
    </Band>
  );
}

function Questions({ section }: { section: WebsiteSection }) {
  const c = section.content;
  const items = list(c.questions).filter((item) => str(item.question));
  if (!items.length) return null;
  return (
    <Band tone="page" id={section.id}>
      <div className="flex max-w-3xl flex-col gap-5">
        {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
        {items.map((item, index) => (
          <details key={index} className="rounded-[var(--w-radius)] border border-[var(--w-border)] p-5">
            <summary className="cursor-pointer font-semibold text-[var(--w-text)]">{str(item.question)}</summary>
            <Paragraphs text={str(item.answer)} className="pt-3 text-[var(--w-muted-text)]" />
          </details>
        ))}
      </div>
    </Band>
  );
}

function CallToAction({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  return (
    <Band tone="badge" id={section.id}>
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
          {str(c.heading) ? <h2 className={`${HEADING} text-2xl font-semibold sm:text-3xl`}>{str(c.heading)}</h2> : null}
          <Paragraphs text={str(c.text)} className="text-lg text-[var(--w-muted-text)]" />
        </div>
        <div className="flex flex-wrap gap-3">
          <SiteButton site={site} label={c.button1_label} target={c.button1_target} className={BTN_MAIN} />
          <SiteButton site={site} label={c.button2_label} target={c.button2_target} className={BTN_SECOND} />
        </div>
      </div>
    </Band>
  );
}

function ContactDetails({ section, site }: { section: WebsiteSection; site: Website }) {
  const c = section.content;
  const t = useSiteText();
  const { data } = usePublicSite();
  const s = data.settings;
  const rows: [string, ReactNode][] = [
    [t("contact.campus"), s.address],
    [t("contact.phone"), s.phone ? <a href={s.phoneHref} className="hover:underline">{s.phone}</a> : ""],
    [t("contact.email"), s.email ? <a href={s.emailHref} className="hover:underline">{s.email}</a> : ""],
    [t("contact.admissions"), s.admissionsEmail ? <a href={s.admissionsHref} className="hover:underline">{s.admissionsEmail}</a> : ""],
  ];
  return (
    <Band tone="page" id={section.id}>
      <div className="flex flex-wrap gap-12">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
          {str(c.heading) ? <h2 className={`${HEADING} text-3xl font-semibold sm:text-4xl`}>{str(c.heading)}</h2> : null}
          <dl className="flex flex-col gap-4">
            {rows.filter(([, value]) => value).map(([label, value], index) => (
              <div key={index}><dt className="text-sm text-[var(--w-muted-text)]">{label}</dt><dd className="text-lg text-[var(--w-text)]">{value}</dd></div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-3">
            <SiteButton site={site} label={c.button1_label} target={c.button1_target} className={BTN_MAIN} />
            <SiteButton site={site} label={c.button2_label} target={c.button2_target} className={BTN_SECOND} />
          </div>
        </div>
        {s.mapEmbedSrc.startsWith("https://") ? <iframe title={t("contact.map")} src={s.mapEmbedSrc} loading="lazy" className="min-h-[320px] min-w-0 flex-[1_1_420px] rounded-[var(--w-radius)] border-0" /> : null}
      </div>
    </Band>
  );
}

const KINDS: Record<string, (props: { section: WebsiteSection; site: Website }) => ReactNode> = {
  hero: Hero, intake: Intake, course_list: CourseList, steps: Steps, cards: Cards, picture_text: PictureText, text: TextBlock,
  partners: Partners, questions: Questions, cta: CallToAction, contact: ContactDetails,
  page_head: PageHead, page_body: PageBody, course_catalogue: CourseCatalogue, policies: Policies, documents: Documents, jobs: Jobs,
  booking: Booking, articles: Articles, events: Events, links: OutsideLinks, agents_list: AgentsList,
};

/** The sections of one section list, in order. A kind this code cannot draw is skipped. */
export function SectionList({ sections, site, page = null }: { sections: WebsiteSection[]; site: Website; page?: SitePage | null }) {
  return (
    <SitePageContext.Provider value={page}>
      {sections.filter((section) => !section.hidden).map((section) => { const Kind = KINDS[section.kind]; return Kind ? <Kind key={section.id} section={section} site={site} /> : null; })}
    </SitePageContext.Provider>
  );
}

/** The published sections of a page; while the page has none, the CMS's own "no content yet" line. */
export default function PageSections({ slug }: { slug: string }) {
  const { data, status } = usePublicSite();
  const t = useSiteText();
  const sections = data.website.layouts[slug] ?? [];
  const record = cmsPageAtPath(data.pages, slug);
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  if (!sections.length) return status === "loading" || !t("page.empty") ? null : <div className={`${WRAP} py-16 text-[var(--w-muted-text)]`}>{t("page.empty")}</div>;
  return <SectionList sections={sections} site={data.website} page={{ slug, title: record?.title ?? "", body: record?.body ?? "" }} />;
}
