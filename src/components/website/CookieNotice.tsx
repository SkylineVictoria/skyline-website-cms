// WEBSITE-CMS-1 (owner, 2027-01-02): the cookie notice. Its wording is written in the CMS; while that is blank the notice does not show.
// The visitor's answer is kept on the device so the notice is not shown again.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): shows the cookie notice the CMS holds and remembers the answer on the device; no configurable value.
import { useState } from "react";
import { Link } from "react-router-dom";
import { BTN_MAIN, BTN_SECOND, useSiteText, WRAP } from "@/components/website/siteKit";

const KEY = "site.cookies";
const stored = (): string => { try { return window.localStorage.getItem(KEY) ?? ""; } catch { return ""; } };

export default function CookieNotice() {
  const t = useSiteText();
  const [answer, setAnswer] = useState(stored);
  if (answer || !t("cookie.text")) return null;
  const choose = (value: string) => { try { window.localStorage.setItem(KEY, value); } catch { /* private window: asked again next visit */ } setAnswer(value); };
  // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
  const privacy = "/privacy-policy";
  return (
    <div role="region" aria-label={t("cookie.privacy")} className="sticky bottom-0 z-40 border-t-2 border-[var(--w-text)] bg-[var(--w-page-bg)] text-[var(--w-text)]">
      <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pb-20 pt-4 sm:pb-4 sm:max-xl:pl-36`}>
        <p className="min-w-0 flex-[1_1_420px] leading-relaxed">{t("cookie.text")} {privacy && t("cookie.privacy") ? <Link to={privacy} className="font-semibold text-[var(--w-link)] underline">{t("cookie.privacy")}</Link> : null}</p>
        <div className="flex flex-wrap gap-2.5">
          {t("cookie.needed") ? <button type="button" onClick={() => choose("needed")} className={BTN_SECOND}>{t("cookie.needed")}</button> : null}
          {t("cookie.accept") ? <button type="button" onClick={() => choose("all")} className={BTN_MAIN}>{t("cookie.accept")}</button> : null}
        </div>
      </div>
    </div>
  );
}
