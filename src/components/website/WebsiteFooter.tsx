// WEBSITE-CMS-1 (owner, 2027-01-02): the public footer. The name, codes, address, link lists, acknowledgement and copyright line come
// from Website Settings and the Footer screen of the CMS.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): draws the footer from the CMS; no configurable value here.
import { Link } from "react-router-dom";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { useSiteText, WRAP } from "@/components/website/siteKit";
import type { NavChild } from "@/data/site";

function Links({ title, links }: { title: string; links: NavChild[] }) {
  if (!links.length) return null;
  return (
    <div className="flex min-w-[150px] flex-col gap-1">
      {title ? <p className="pb-1 font-semibold">{title}</p> : null}
      {links.map((link, index) => <Link key={index} to={link.to} className="py-1.5 opacity-80 hover:underline hover:opacity-100">{link.label}</Link>)}
    </div>
  );
}

export default function WebsiteFooter() {
  const { data } = usePublicSite();
  const t = useSiteText();
  const s = data.settings;
  const f = data.footer;
  const codes = [s.rto ? `${t("footer.rto")} ${s.rto}`.trim() : "", s.cricos ? `${t("footer.cricos")} ${s.cricos}`.trim() : ""].filter(Boolean).join(" · ");
  return (
    <footer className="bg-[var(--w-dark-bg)] text-[var(--w-dark-text)]">
      <div className={`${WRAP} flex flex-wrap justify-between gap-10 py-14`}>
        <div className="flex min-w-0 max-w-md flex-[1_1_320px] flex-col gap-2">
          <p className="font-[family-name:var(--w-font-heading)] text-lg font-semibold">{s.name}</p>
          {codes ? <p className="opacity-80">{codes}</p> : null}
          {s.address ? <p className="opacity-80">{s.address}</p> : null}
          {f.about ? <p className="pt-2 opacity-80">{f.about}</p> : null}
          {s.social.length ? <p className="flex flex-wrap gap-4 pt-2">{s.social.map((link, index) => <a key={index} href={link.href} target="_blank" rel="noreferrer" className="py-1 hover:underline">{link.label}</a>)}</p> : null}
        </div>
        <div className="flex flex-wrap gap-12">
          <Links title={f.quickLinksTitle} links={data.footerLinks} />
          <Links title={f.studentLinksTitle} links={data.studentLinks} />
        </div>
      </div>
      {f.showAcknowledgement && f.acknowledgement ? (
        <div className={`${WRAP} border-t border-[color-mix(in_srgb,var(--w-dark-text)_18%,transparent)] py-5`}><p className="max-w-3xl leading-relaxed opacity-80">{f.acknowledgement}</p></div>
      ) : null}
      {f.copyright ? <div className={`${WRAP} pb-6 text-sm opacity-70`}>{f.copyright}</div> : null}
    </footer>
  );
}
