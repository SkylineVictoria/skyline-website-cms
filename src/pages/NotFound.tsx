// WEBSITE-CMS-3 (owner, 2027-01-02): shown when an address is not a page of the website. Its lines are the site wording of the CMS.
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): draws the page-not-found lines from the site wording; no configurable value here.
import { useContext } from "react";
import { Link } from "react-router-dom";
import { PublicSiteContext } from "@/hooks/publicSiteContext";

export default function NotFound() {
  const texts = useContext(PublicSiteContext)?.data.website.texts ?? {};
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-5 py-20 sm:px-8" data-testid="not-found">
      {texts["notfound.title"] ? <h1 className="font-[family-name:var(--w-font-heading)] text-4xl font-bold">{texts["notfound.title"]}</h1> : null}
      {texts["notfound.text"] ? <p className="text-lg opacity-80">{texts["notfound.text"]}</p> : null}
      {texts["notfound.link"] ? <Link to="/" className="self-start font-semibold underline underline-offset-4">{texts["notfound.link"]}</Link> : null}
    </div>
  );
}
