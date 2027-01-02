// WEBSITE-CMS-2 (owner, 2027-01-02: "we can get course detail from cricos and course details too, start date also from back, duration
// also"; "show units also from back end, all detail from back also"). The course page: every fact is read from the course record
// (the national register and the CRICOS register), its units, its fee schedule and its start dates. Headings and button labels are
// the site wording of the CMS. A fact the record does not hold is not shown.
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): draws the course page from the course record; wording from the database; no configurable value here.
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import HtmlContent from "@/components/feature/HtmlContent";
import Seo from "@/components/feature/Seo";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { useAudience } from "@/lib/audience";
import { supabase } from "@/pages/admin/lib/supabase";
import { targetPath } from "@/lib/website";
import { CourseTile, Paragraphs } from "@/components/website/parts";
import { BTN_MAIN, BTN_SECOND, formatDay, HEADING, LINK, sideOf, useSiteText, WRAP } from "@/components/website/siteKit";

interface FeeItem { type: string; label: string; amountCents: number; includedInTotal: boolean; refundable: boolean | null }
interface Facts { showFees: boolean; feeNote: string | null; totalCents: number | null; gstCents: number | null; items: FeeItem[] | null }
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
const money = (cents: number) => `$${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const H2 = `${HEADING} text-2xl font-semibold`;

function Fees({ slug }: { slug: string }) {
  const t = useSiteText();
  const [facts, setFacts] = useState<Facts | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc("public_course_facts", { p_slug: slug, p_tenant: null }).then(({ data }) => { if (live) setFacts((data as Facts | null) ?? null); });
    return () => { live = false; };
  }, [slug]);
  const all = facts?.showFees ? facts.items ?? [] : [];
  const items = all.filter((item) => item.includedInTotal);
  if (!facts || !items.length || !facts.totalCents) return null;
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const deposit = all.filter((item) => item.type === "initial_deposit").reduce((sum, item) => sum + item.amountCents, 0);
  return (
    <div className="flex flex-col gap-2" data-testid="course-fees">
      {t("course.fees") ? <h2 className={`${HEADING} text-xl font-semibold`}>{t("course.fees")}</h2> : null}
      <dl className="flex flex-col gap-1.5">
        {items.map((item, index) => (
          // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
          <div key={index} className="flex justify-between gap-3"><dt>{item.label || t(`fee.${item.type}`)}{item.refundable === false && t("fee.not_refundable") ? ` (${t("fee.not_refundable")})` : ""}</dt><dd className="tabular-nums">{money(item.amountCents)}</dd></div>
        ))}
        <div className="flex justify-between gap-3 border-t border-[var(--w-border)] pt-2 font-semibold"><dt>{t("course.total")}</dt><dd className="tabular-nums">{money(facts.totalCents)}</dd></div>
        {facts.gstCents && t("fee.gst") ? <div className="flex justify-between gap-3 text-sm text-[var(--w-muted-text)]"><dt>{t("fee.gst")}</dt><dd className="tabular-nums">{money(facts.gstCents)}</dd></div> : null}
        {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
        {deposit && t("fee.deposit") ? <div className="flex justify-between gap-3 text-sm text-[var(--w-muted-text)]"><dt>{t("fee.deposit")}</dt><dd className="tabular-nums">{money(deposit)}</dd></div> : null}
      </dl>
      {facts.feeNote ? <p className="text-sm text-[var(--w-muted-text)]">{facts.feeNote}</p> : null}
    </div>
  );
}

function UnitTable({ title, units }: { title: string; units: Record<string, unknown>[] }) {
  const t = useSiteText();
  if (!units.length) return null;
  const hours = units.some((unit) => text(unit.nominal_hours));
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold text-[var(--w-text)]">{title} ({units.length})</h3>
      <div className="overflow-x-auto rounded-[var(--w-radius)] border border-[var(--w-border)]">
        <table className="w-full min-w-[480px] text-left">
          {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
          <thead className="bg-[var(--w-soft-bg)] text-sm"><tr><th className="px-4 py-2.5 font-semibold">{t("course.unit_code")}</th><th className="px-4 py-2.5 font-semibold">{t("course.unit_name")}</th>{hours ? <th className="px-4 py-2.5 text-right font-semibold">{t("course.unit_hours")}</th> : null}</tr></thead>
          <tbody>{units.map((unit, index) => (
            // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
            <tr key={index} className="border-t border-[var(--w-border)]"><td className="whitespace-nowrap px-4 py-2.5">{text(unit.code)}</td><td className="px-4 py-2.5">{text(unit.name)}</td>{hours ? <td className="px-4 py-2.5 text-right tabular-nums">{text(unit.nominal_hours)}</td> : null}</tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex flex-col gap-3">{title ? <h2 className={H2}>{title}</h2> : null}{children}</section>;
}

export default function CourseDetailPage() {
  const { slug = "" } = useParams();
  const { data, status } = usePublicSite();
  const t = useSiteText();
  const audience = useAudience();
  const course = data.courses.find((item) => item.slug === slug);
  const record = data.courseRecords[slug] ?? {};
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  if (!course) return status === "loading" || !t("course.missing") ? null : <div className={`${WRAP} py-16 text-[var(--w-muted-text)]`} role="status">{t("course.missing")}</div>;
  const site = data.website;
  const content = data.courseContent?.[course.slug];
  const units = Array.isArray(record._units) ? (record._units as Record<string, unknown>[]) : [];
  const kind = (unit: Record<string, unknown>) => `${text(unit.unit_type)} ${text(unit.category)}`.toLowerCase();
  const core = units.filter((unit) => kind(unit).includes("core"));
  const elective = units.filter((unit) => !kind(unit).includes("core"));
  const start = site.starts[course.slug]?.[sideOf(audience)] ?? "";
  const locations = Array.isArray(record.cricos_locations) ? (record.cricos_locations as Record<string, unknown>[]).map((place) => [text(place.city), text(place.state)].filter(Boolean).join(" ")).filter(Boolean).join(", ") : "";
  const boxes: [string, string][] = ([
    [t("course.duration"), course.duration ?? ""], [t("course.delivery"), course.mode ?? ""], [t("course.campus"), text(record.campus) || locations],
    [t("course.language"), text(record.cricos_language)], [t("course.level"), text(record.tga_qualification_level) || text(record.cricos_course_level)],
  ] as [string, string][]).filter(([label, value]) => label && value);
  const details: [string, string][] = ([
    [t("course.code"), [course.code, course.name].filter(Boolean).join(" ")], [t("course.package"), text(record.training_package)],
    [t("course.status"), text(record.tga_national_status)], [t("course.release"), text(record.tga_release_number)],
    [t("course.cricos_code"), course.cricos ?? ""], [t("course.provider_code"), text(record.cricos_provider_code)],
    [t("course.field"), text(record.cricos_field_of_education) || text(record.tga_field_of_education)], [t("course.work"), text(record.cricos_work_component)],
  ] as [string, string][]).filter(([label, value]) => label && value);
  const leads = [...texts(record.tga_occupations), ...texts(record.tga_industry_sectors)];
  const related = data.courses.filter((item) => item.category === course.category && item.slug !== course.slug).slice(0, 3);
  const applyTo = targetPath(site, "flow:application");
  const askTo = targetPath(site, "flow:enquiry");
  const codes = [course.code && `${t("course.code")} ${course.code}`, course.cricos && `${t("course.cricos_code")} ${course.cricos}`].filter(Boolean).join(" · ");
  return (
    <>
      <Seo title={text(record.seo_title) || course.name} description={text(record.seo_description) || course.summary || course.name} path={`/courses/${course.slug}`} image={course.image} />
      <section className="bg-[var(--w-soft-bg)]">
        <div className={`${WRAP} flex flex-col gap-4 py-10 sm:py-12`}>
          {t("crumb.home") ? <nav aria-label={t("crumb.home")} className="flex flex-wrap gap-2 text-sm text-[var(--w-muted-text)]"><Link to="/" className="hover:underline">{t("crumb.home")}</Link><span aria-hidden="true">/</span><span>{course.code || course.name}</span></nav> : null}
          {course.category ? <span className="self-start rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{course.category}</span> : null}
          <h1 className={`${HEADING} text-4xl font-bold leading-[1.08] sm:text-5xl`}>{course.name}</h1>
          {codes ? <p className="text-[var(--w-muted-text)]">{codes}</p> : null}
          {boxes.length ? (
            // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
            <dl className="grid gap-3 pt-2 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]" data-testid="course-facts">
              {boxes.map(([label, value]) => <div key={label} className="rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-4"><dt className="text-sm text-[var(--w-muted-text)]">{label}</dt><dd className="text-lg font-semibold text-[var(--w-text)]">{value}</dd></div>)}
            </dl>
          ) : null}
        </div>
      </section>
      <section className="bg-[var(--w-page-bg)]">
        <div className={`${WRAP} flex flex-wrap items-start gap-10 py-12`}>
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-10">
            {course.image ? <img src={course.image} alt={course.imageAlt} className="aspect-[16/9] w-full rounded-[var(--w-radius)] object-cover" /> : null}
            {content?.description || course.summary ? <Block title={t("course.about")}>{content?.description ? <HtmlContent html={content.description} className="!text-[var(--w-text)]" /> : <Paragraphs text={course.summary ?? ""} className="leading-relaxed text-[var(--w-muted-text)]" />}</Block> : null}
            <Block title={t("course.starts")}><p className="text-lg" data-testid="course-start">{start ? formatDay(start) : t("course.no_start")}</p></Block>
            {units.length ? (
              <Block title={t("course.units")}>
                <UnitTable title={t("course.core")} units={core} />
                <UnitTable title={t("course.elective")} units={elective} />
                {text(record.tga_packaging_rules) ? <div className="flex flex-col gap-1"><h3 className="font-semibold">{t("course.rules")}</h3><p className="whitespace-pre-line text-[var(--w-muted-text)]">{text(record.tga_packaging_rules)}</p></div> : null}
              </Block>
            ) : null}
            {course.entry ? <Block title={t("course.entry")}><p className="whitespace-pre-line leading-relaxed text-[var(--w-muted-text)]">{course.entry}</p></Block> : null}
            {content?.sections.map((section, index) => <Block key={index} title={section.title}><HtmlContent html={section.body} className="!text-[var(--w-text)]" /></Block>)}
            {leads.length ? <Block title={t("course.leads")}><ul className="list-disc pl-5 text-[var(--w-muted-text)]">{leads.map((lead, index) => <li key={index}>{lead}</li>)}</ul></Block> : null}
            {course.attachments?.length ? <Block title={t("course.documents")}><ul className="flex flex-col gap-1">{course.attachments.map((file) => <li key={file.id}><a href={file.url} target="_blank" rel="noreferrer" className={LINK}>{file.name}</a></li>)}</ul></Block> : null}
            {details.length ? (
              <Block title={t("course.details")}>
                <dl className="rounded-[var(--w-radius)] border border-[var(--w-border)]" data-testid="course-register">
                  {details.map(([label, value], index) => <div key={label} className={`flex flex-wrap gap-x-6 gap-y-1 px-4 py-2.5 ${index ? "border-t border-[var(--w-border)]" : ""}`}><dt className="min-w-[200px] flex-[0_0_auto] text-[var(--w-muted-text)]">{label}</dt><dd className="min-w-0 flex-1">{value}</dd></div>)}
                </dl>
                {text(record.tga_url) && t("course.register_link") ? <a href={text(record.tga_url)} target="_blank" rel="noreferrer" className={`${LINK} self-start`}>{t("course.register_link")}</a> : null}
              </Block>
            ) : null}
          </div>
          <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-5 rounded-[var(--w-radius)] border border-[var(--w-border)] p-6 lg:sticky lg:top-6">
            <Fees slug={course.slug} />
            {applyTo && t("course.apply") ? <Link to={applyTo} className={BTN_MAIN}>{t("course.apply")}</Link> : null}
            {askTo && t("course.ask") ? <Link to={askTo} className={BTN_SECOND}>{t("course.ask")}</Link> : null}
            {data.settings.admissionsEmail ? <a href={data.settings.admissionsHref} className={`${LINK} [overflow-wrap:anywhere]`}>{data.settings.admissionsEmail}</a> : null}
          </aside>
        </div>
      </section>
      {related.length && t("course.related") ? (
        <section className="bg-[var(--w-soft-bg)]"><div className={`${WRAP} flex flex-col gap-6 py-14`}>
          <h2 className={`${HEADING} text-3xl font-semibold`}>{t("course.related")}</h2>
          {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
          <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">{related.map((item) => <CourseTile key={item.slug} course={item} start={site.starts[item.slug]?.[sideOf(audience)] ?? ""} />)}</div>
        </div></section>
      ) : null}
    </>
  );
}
