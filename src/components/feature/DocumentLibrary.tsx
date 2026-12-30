import { otherRto } from "@/lib/rto";
import { formsPoliciesPage } from "@/data/pages";
import { PRIVACY_PATH } from "@/data/privacyPolicy";
import { useEffect, useState } from "react";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { supabase } from "@/pages/admin/lib/supabase";

type DocGroup = {
  title: string;
  items: { label: string; href: string; external: boolean; id?: string }[];
};

/** Static fallback used only until the database responds or if it has no documents. */
function staticGroups(): DocGroup[] {
  return formsPoliciesPage.blocks
    .filter(
      (block): block is Extract<(typeof formsPoliciesPage.blocks)[number], { type: "links" }> =>
        block.type === "links",
    )
    .map((block) => ({
      title: block.heading ?? "Documents",
      items: block.items.map((item) => ({
        label: item.label,
        href: item.href,
        external: Boolean(item.external),
      })),
    }));
}

export default function DocumentLibrary() {
  const { data, isLive } = usePublicSite();
  // COMPLIANCE-MODULE section 2 (owner 2026-12-23): a website policy that has an approved version in Compliance › Policies opens its public
  // link (/policies/<slug>: the current version, or "no longer in use" once retired). Until then the document's own link is kept.
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): approved policies link to their current version; no configurable value.
  const [policyLinks, setPolicyLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    if (otherRto()) return;
    let live = true;
    void supabase.rpc("compliance_policy_links").then(({ data: rows }) => {
      if (live && Array.isArray(rows)) setPolicyLinks(Object.fromEntries((rows as { documentId: string; slug: string }[]).map((r) => [r.documentId, `/policies/${r.slug}`])));
    });
    return () => { live = false; };
  }, []);
  // Once the database is authoritative, use it verbatim (an intentionally empty
  // document list stays empty). Static links only fill the pre-load gap.
  const listed: DocGroup[] = (isLive ? data.documentGroups : staticGroups())
    .map((g) => ({ ...g, items: g.items.map((i) => (i.id && policyLinks[i.id] ? { ...i, href: policyLinks[i.id], external: false } : i)) }));
  // PRIVACY-POLICY: SLIT's own site always lists its privacy policy first.
  // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): link to or display of the privacy policy; no configurable value.
  const privacy = { label: "Privacy Policy", href: PRIVACY_PATH, external: false };
  const groups = otherRto() ? listed : listed.some((g) => g.title === "Policies")
    ? listed.map((g) => g.title === "Policies" && !g.items.some((i) => i.href === PRIVACY_PATH) ? { ...g, items: [privacy, ...g.items] } : g)
    : [...listed, { title: "Policies", items: [privacy] }];

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      {groups.map((group) => (
        <div key={group.title} className="rounded-card border border-background-200 bg-background-50">
          <div className="flex items-center justify-between gap-4 border-b border-background-200 px-5 py-4">
            <h2 className="font-heading text-lg font-bold text-foreground-950">{group.title}</h2>
            <span className="rounded-full bg-secondary-100 px-3 py-1 font-label text-xs font-semibold text-secondary-900">
              {group.items.length} documents
            </span>
          </div>

          <div className="max-h-[448px] overflow-y-auto overscroll-contain">
            <ul className="divide-y divide-background-200">
              {group.items.map((item) => (
                <li key={`${group.title}-${item.label}-${item.href}`}>
                  <a
                    href={item.href}
                    target={item.external ? "_blank" : undefined}
                    rel={item.external ? "noopener noreferrer" : undefined}
                    className="group flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-background-100"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-100 text-primary-700">
                      <i className="ri-file-pdf-2-line text-lg" aria-hidden="true" />
                    </span>
                    <span className="flex-1 text-sm leading-snug text-foreground-800 group-hover:text-primary-700">
                      {item.label}
                    </span>
                    <i className="ri-download-2-line text-lg text-foreground-400 group-hover:text-primary-600" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <p className="border-t border-background-200 px-5 py-3 text-xs text-foreground-500">
            <i className="ri-mouse-line mr-1.5 align-middle" aria-hidden="true" />
            Scroll within the list to view and download all documents.
          </p>
        </div>
      ))}
    </div>
  );
}