// WEBSITE-CMS-2 (owner, 2027-01-02: "social and blogs also coming from cms"): one published article, written in the CMS. A line that
// starts with "## " is a heading; a blank line starts a new paragraph. The college's codes show under every article.
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): draws a published article; wording from the database; no configurable value here.
import { useEffect } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Link, useParams } from "react-router-dom";
import Seo from "@/components/feature/Seo";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { BTN_MAIN, formatDay, HEADING, LINK, useSiteText, WRAP } from "@/components/website/siteKit";

export default function ArticlePage() {
  const { slug = "" } = useParams();
  const { data, status } = usePublicSite();
  const t = useSiteText();
  const article = data.website.articles.find((item) => item.slug === slug);
  const publishedSlug=article?.slug;
  useEffect(()=>{if(publishedSlug)void supabase.rpc("cms_blog_view",{p_slug:publishedSlug});},[publishedSlug]);
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  if (!article) return status === "loading" || !t("articles.missing") ? null : <div className={`${WRAP} py-16 text-[var(--w-muted-text)]`} role="status">{t("articles.missing")}</div>;
  const course = article.course_slug ? data.courses.find((item) => item.slug === article.course_slug) : undefined;
  const s = data.settings;
  const codes = [s.name, s.rto && `${t("footer.rto")} ${s.rto}`.trim(), s.cricos && `${t("footer.cricos")} ${s.cricos}`.trim()].filter(Boolean).join(" · ");
  const blocks = article.body.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return (
    <>
      <Seo title={article.seo_title||article.title} description={article.seo_description||article.summary} path={`/news/${article.slug}`} image={article.image || undefined} type="article" />
      <section className="bg-[var(--w-soft-bg)]">
        <div className={`${WRAP} flex max-w-[860px] flex-col gap-3 py-10 sm:py-12`}>
          {t("articles.back") ? <Link to="/news" className={`${LINK} self-start text-sm`}>{t("articles.back")}</Link> : null}
          {article.topic ? <span className="self-start rounded-full bg-[var(--w-badge-bg)] px-3 py-1 text-sm font-semibold text-[var(--w-link)]">{article.topic}</span> : null}
          <h1 className={`${HEADING} text-4xl font-bold leading-[1.08] sm:text-5xl`}>{article.title}</h1>
          <p className="text-sm text-[var(--w-muted-text)]">{[formatDay(article.published_at.slice(0, 10)), article.author].filter(Boolean).join(" · ")}</p>
        </div>
      </section>
      <article className={`${WRAP} flex max-w-[860px] flex-col gap-5 py-12`} data-testid="article">
        {article.image ? <img src={article.image} alt={article.image_alt} className="aspect-[16/9] w-full rounded-[var(--w-radius)] object-cover" /> : null}
        {article.summary ? <p className="text-xl leading-relaxed text-[var(--w-text)]">{article.summary}</p> : null}
        {blocks.map((block, index) => block.startsWith("## ")
          ? <h2 key={index} className={`${HEADING} pt-2 text-2xl font-semibold`}>{block.slice(3)}</h2>
          : <p key={index} className="whitespace-pre-line text-lg leading-relaxed text-[var(--w-muted-text)]">{block}</p>)}
        {course ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--w-radius)] border border-[var(--w-border)] p-5">
            <span className="flex min-w-0 flex-col gap-1">
              {t("articles.course") ? <span className="text-sm text-[var(--w-muted-text)]">{t("articles.course")}</span> : null}
              <span className={`${HEADING} text-lg font-semibold`}>{course.name}</span>
              <span className="text-sm text-[var(--w-muted-text)]">{[course.code, course.duration].filter(Boolean).join(" · ")}</span>
            </span>
            {t("course.view") ? <Link to={`/courses/${course.slug}`} className={BTN_MAIN}>{t("course.view")}</Link> : null}
          </div>
        ) : null}
        {codes ? <p className="border-t border-[var(--w-border)] pt-4 text-sm text-[var(--w-muted-text)]">{codes}</p> : null}
      </article>
    </>
  );
}
