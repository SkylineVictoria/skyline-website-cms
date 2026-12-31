import type { ContentPageData } from "@/data/pages";
import HtmlContent from "@/components/feature/HtmlContent";
import LoadingState from "@/components/ui/LoadingState";
import PageHero from "@/components/feature/PageHero";
import Seo from "@/components/feature/Seo";
import { rtoCodes } from "@/lib/rto";
import { breadcrumbSchema, siteName } from "@/data/seo";
import { usePublicSite } from "@/hooks/publicSiteContext";

function buildDescription(page: ContentPageData): string {
  if (page.lead) return page.lead;
  const paragraphBlock = page.blocks.find((block) => block.type === "paragraphs");
  if (paragraphBlock && paragraphBlock.type === "paragraphs" && paragraphBlock.paragraphs[0]) {
    return paragraphBlock.paragraphs[0].length > 168
      ? `${paragraphBlock.paragraphs[0].slice(0, 165).trim()}...`
      : paragraphBlock.paragraphs[0];
  }
  return `${page.title} — ${[siteName, rtoCodes(" and ")].filter(Boolean).join(", ")}.`;
}

export default function ContentPageRoute({ data: page }: { data: ContentPageData }) {
  const { data: siteData, status } = usePublicSite();
  const live = siteData.pages[page.slug];
  const body = live?.body?.trim();
  const title = live?.title?.trim() || page.title;

  return (
    <>
      <Seo
        title={`${page.title} | ${siteName}`}
        description={buildDescription(page)}
        path={`/${page.slug}`}
        jsonLd={[
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: page.breadcrumb, path: `/${page.slug}` },
          ]),
        ]}
      />
      <PageHero title={title} breadcrumb={page.breadcrumb} lead={undefined} />
      <section className="relative overflow-hidden bg-background-50 py-section">
        <div className="site-container relative">
          <div className="mx-auto max-w-4xl">
            {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
            {body ? <HtmlContent html={body} /> : status === "loading" ? <LoadingState variant="panel" label="Loading information" /> : <p role="status" className="text-foreground-600">No information is currently published for this page.</p>}
          </div>
        </div>
      </section>
    </>
  );
}