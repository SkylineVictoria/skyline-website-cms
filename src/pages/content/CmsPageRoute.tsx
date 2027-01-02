import { useLocation } from "react-router-dom";
import Seo from "@/components/feature/Seo";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { cmsPageAtPath, normalizeCmsPath } from "@/lib/cmsPath";
import NotFound from "@/pages/NotFound";
import PageSections, { SectionList } from "@/components/website/Sections";

/** The public snapshot already excludes drafts and unauthorized tenant rows. */
export default function CmsPageRoute() {
  const { data } = usePublicSite();
  const { pathname } = useLocation();
  const page = cmsPageAtPath(data.pages, pathname);
  if (!data.backedByDatabase || !page) return <NotFound />;
  // WEBSITE-CMS-1 (owner 2027-01-02): a page with published sections is drawn from them; one without keeps its written body.
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a CMS page draws its published sections; no configurable value here.
  const slug = normalizeCmsPath(pathname)!;
  if (data.website.layouts[slug]?.length) return <>
    <Seo title={page.seoTitle || page.title} description={page.seoDescription || ""} path={slug} />
    <PageSections slug={slug} />
  </>;
  // a page with no sections of its own: its title and its written text, drawn the same way
  return <>
    <Seo title={page.seoTitle || page.title} description={page.seoDescription || ""} path={slug} />
    <SectionList site={data.website} page={{ slug, title: page.title, body: page.body }} sections={[{ id: "page-head", kind: "page_head", content: {} }, { id: "page-body", kind: "page_body", content: {} }]} />
  </>;
}
