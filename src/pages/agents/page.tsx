import { brandText } from "@/lib/brandText";
import HtmlContent from "@/components/feature/HtmlContent";
import LoadingState from "@/components/ui/LoadingState";
import PageHero from "@/components/feature/PageHero";
import Seo from "@/components/feature/Seo";
import { breadcrumbSchema } from "@/data/seo";
import { usePublicSite } from "@/hooks/publicSiteContext";

export default function AgentsPage() {
  const { data, isLive, status } = usePublicSite();
  const body = data.pages.agents?.body ?? "";

  return (
    <>
      <Seo
        title={brandText("Registered Agents | Skyline Institute Of Technology")}
        description={brandText("Find a registered education agent of Skyline Institute Of Technology across Melbourne, Sydney, Brisbane, Perth, Adelaide and Canberra.")}
        path="/agents"
        jsonLd={[
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Registered Agents", path: "/agents" },
          ]),
        ]}
      />
      <PageHero title="Registered Agents" breadcrumb="Agents" />
      <section className="bg-background-50 py-12 md:py-16">
        <div className="site-container">
          {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
          {isLive && body.trim() ? <HtmlContent html={body} /> : status === "loading" ? <LoadingState variant="panel" label="Loading agents" /> : <p role="status">No agent information is currently published.</p>}
        </div>
      </section>
    </>
  );
}