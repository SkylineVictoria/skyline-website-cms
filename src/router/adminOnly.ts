/**
 * MULTI-TENANT: which CMS addresses are for Admins only. The router registers its own pages here, so the menu never offers an Editor a page that sends
 * them back to the start page. Kept apart from the router: the menu is part of the pages the router imports.
 */
let pages: { path: string; admin: boolean }[] = [];
export const registerAdminPages = (list: { path: string; admin: boolean }[]) => { pages = list; };

const fits = (path: string, address: string): boolean => {
  const want = path.split("/"), have = address.split("/");
  return want.length === have.length && want.every((part, i) => part === have[i] || (part.startsWith(":") && have[i] !== ""));
};
/** True when the page at this menu address opens for an Admin only. A page named in full counts before a pattern such as "lms/:area". */
export const adminOnly = (route: string | undefined): boolean => {
  const address = (route ?? "").split(/[?#]/)[0].replace(/\/$/, "");
  return (pages.find((p) => p.path === address) ?? pages.find((p) => fits(p.path, address)))?.admin ?? false;
};
