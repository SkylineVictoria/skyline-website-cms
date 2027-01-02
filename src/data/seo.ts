// The breadcrumb structured data of a page. The site's name, address and share picture come from Website Settings (Seo.tsx).
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): structured-data helper; holds no site wording; no configurable value.
export function breadcrumbSchema(items: { name: string; path: string }[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: `${window.location.origin}${item.path === "/" ? "" : item.path}`,
    })),
  };
}
