import { brandText } from "@/lib/brandText";
import HtmlContent from "@/components/feature/HtmlContent";
import PageHero from "@/components/feature/PageHero";
import Seo from "@/components/feature/Seo";
import { breadcrumbSchema } from "@/data/seo";
import { PRIVACY_PATH, PRIVACY_UPDATED, privacySections } from "@/data/privacyPolicy";
import { usePublicSite } from "@/hooks/publicSiteContext";

/** PRIVACY-POLICY: a page published in the CMS at /privacy-policy replaces the built-in text. */
export default function PrivacyPolicyPage() {
  const { data } = usePublicSite();
  const { settings } = data;
  const own = data.pages[PRIVACY_PATH.slice(1)]?.body?.trim();
  return (
    <>
      <Seo
        // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
        title={brandText("Privacy Policy | Skyline Institute Of Technology")}
        description={brandText("How Skyline Institute Of Technology collects, uses, shares and protects personal information, and how to see or correct yours.")}
        path={PRIVACY_PATH}
        // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
        jsonLd={[breadcrumbSchema([{ name: "Home", path: "/" }, { name: "Privacy Policy", path: PRIVACY_PATH }])]}
      />
      {/* // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value. */}
      <PageHero title="Privacy Policy" breadcrumb="Privacy Policy" />
      <section className="bg-background-50 py-section-sm">
        <div className="site-container">
          {/* // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value. */}
          <div className="mx-auto max-w-4xl" data-testid="privacy-policy">
            {own ? <HtmlContent html={own} /> : (
              <>
                <p className="text-sm text-foreground-600">Last updated {PRIVACY_UPDATED}</p>
                {privacySections({ name: settings.name, legal: "INDOPACIFIC GLOBAL PTY LTD, ABN 20 643 760 721", address: settings.address, phone: settings.phone, email: settings.email }).map((s) => (
                  <section key={s.title} className="mt-8">
                    <h2 className="font-heading text-xl font-bold text-ink">{s.title}</h2>
                    {s.paragraphs?.map((p) => <p key={p} className="mt-3 text-base leading-relaxed text-foreground-700">{p}</p>)}
                    {s.items ? <ul className="mt-3 list-disc space-y-2 pl-5 text-base leading-relaxed text-foreground-700">{s.items.map((i) => <li key={i}>{i}</li>)}</ul> : null}
                  </section>
                ))}
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
