// WEBSITE-CMS-1 (owner, 2027-01-02): the home page is the list of sections an Admin arranges under Website > Pages. Its search title
// and description come from the page's own record. Nothing is written here.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): the home page draws the sections the CMS publishes; no configurable value here.
import Seo from "@/components/feature/Seo";
import PageSections from "@/components/website/Sections";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { cmsPageAtPath } from "@/lib/cmsPath";

export default function Home() {
  const { data } = usePublicSite();
  const page = cmsPageAtPath(data.pages, "/");
  return (
    <>
      <Seo title={page?.seoTitle || page?.title || data.settings.name} description={page?.seoDescription || ""} path="/" />
      <PageSections slug="/" />
    </>
  );
}
