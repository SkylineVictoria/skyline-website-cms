import { brandText } from "@/lib/brandText";
import { Link } from "react-router-dom";
import PageHero from "@/components/feature/PageHero";
import Seo from "@/components/feature/Seo";
import { PRIVACY_PATH } from "@/data/privacyPolicy";
import { breadcrumbSchema } from "@/data/seo";
import { usePublicSite } from "@/hooks/publicSiteContext";

const ethicsUrl =
  "https://internationaleducation.gov.au/News/Latest-News/Documents/Australian%20International%20Education%20and%20Training%20-%20Agent%20Code%20of%20Ethics.pdf";

const AGENT_FORM = brandText("https://slit.edu.au/wp-content/uploads/2024/11/F04_AGENT-APPLICATION-FORM.pdf");

const declaration = [
  brandText("I am interested in representing INDOPACIFIC GLOBAL PTY LTD T/A SKYLINE INSTITUTE OF TECHNOLOGY (SLIT) as an education agent and I agree to do so in an honest and professional manner. I agree to:"),
  "Regularly monitor policies and changes to the policies as reported on the Department of Home Affairs (DHA) website.",
  "Regularly monitor policies and regulations and changes to these policies and regulations as reported on the www.education.gov.au website.",
  "I have read the National Code 2018 and agree to adhere to the relevant Standards.",
  brandText("I declare and take all reasonable steps to avoid conflicts of interest with my duties as an education agent of SLIT."),
  "I declare that I have read AUSTRALIAN INTERNATIONAL EDUCATION AND TRAINING Agent Code of Ethics attached with this application.",
];

export default function BecomeAnAgentPage() {
  const { data: { settings } } = usePublicSite();
  return (
    <>
      <Seo
        title={brandText("Become an Agent | Skyline Institute Of Technology")}
        description={brandText("Apply to become an education agent for Skyline Institute Of Technology. Complete the agent application form and our partnerships team will be in touch.")}
        path="/become-an-agent"
        jsonLd={[
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Become an Agent", path: "/become-an-agent" },
          ]),
        ]}
      />
      <PageHero title="Become an Agent" breadcrumb="Become an Agent" />
      <section className="bg-background-50 py-section-sm">
        <div className="site-container grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-4">
            <h2 className="font-heading text-xl font-bold text-ink md:text-2xl">AGENT APPLICATION FORM</h2>
            <p className="mt-4 text-base leading-relaxed text-foreground-700">
              Send us the completed agent application form and our partnerships team will be in touch.
            </p>

            <div className="mt-8 rounded-sm border border-background-200 bg-background-50 p-6">
              <h3 className="font-heading text-base font-semibold text-ink">Agent Declaration</h3>
              <ul className="mt-4 space-y-3">
                {declaration.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-sm leading-relaxed text-foreground-700">
                    <i className="ri-checkbox-circle-line mt-0.5 text-base text-primary-600" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <a
                href={ethicsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-primary-600 underline underline-offset-2 hover:text-primary-700"
              >
                <i className="ri-file-pdf-2-line text-base" aria-hidden="true" />
                Read the Australian International Education & Training Agent Code of Ethics (PDF)
              </a>
            </div>
          </div>

          <div className="lg:col-span-8">
            {/* FORM-DESTINATION: the application goes to SLIT's own mailbox, never to an outside form service. */}
            <div className="rounded-card border border-background-200 bg-background-50 p-6 md:p-8" data-testid="agent-apply">
              <h2 className="font-heading text-xl font-semibold text-ink md:text-2xl">How to apply</h2>
              <ol className="mt-4 list-decimal space-y-3 pl-5 text-base leading-relaxed text-foreground-700">
                <li>Download the Agent Application Form and complete every section.</li>
                <li>Attach your business registration, and your organisational chart and business profile if you have them.</li>
                <li>Email everything to <a href={settings.emailHref} className="font-semibold text-primary-700 underline">{settings.email}</a>{brandText(". SLIT will check your application and contact you.")}</li>
              </ol>
              <div className="mt-6 flex flex-wrap gap-3">
                <a href={AGENT_FORM} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md bg-primary-500 px-5 py-2.5 text-sm font-semibold text-background-50 hover:bg-primary-600">
                  <i className="ri-download-2-line" aria-hidden="true" />Agent Application Form (PDF)
                </a>
                <a href={`${settings.emailHref}?subject=Agent%20application`} className="inline-flex items-center gap-2 rounded-md border border-primary-300 bg-primary-50 px-5 py-2.5 text-sm font-semibold text-primary-700">
                  <i className="ri-mail-line" aria-hidden="true" />Email your application
                </a>
              </div>
              {/* // rule-policy: technical form-destination 2026-12-22 owner (FORM-DESTINATION): form answers go only to an approved address; no configurable value. */}
              <p className="mt-5 text-xs text-foreground-600">Applying confirms you have read the Agent Code of Ethics. We use your details to assess your application: see our <Link to={PRIVACY_PATH} className="font-medium text-primary-700 underline">Privacy Policy</Link>.</p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}