import { otherRto, rto } from "@/lib/rto";

/** An organisation's checked address as a page origin. Addresses ending in .localhost exist only on a developer's computer. */
export const siteOriginOf = (host: string): string => (host === "localhost" || host.endsWith(".localhost") ? `http://${host}${window.location.port ? `:${window.location.port}` : ""}` : `https://${host}`);

/**
 * The public origin is deployment configuration, not request data.  In
 * particular, never use window.location.origin for links sent in email: a
 * preview, compromised host header, or local browser must not choose where an
 * authentication token is delivered.
 */
const configured = import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined;
// A Vercel preview build has no fixed address: Vercel's own build-time system variables name it (also build configuration, not request data).
const vercelPreview = import.meta.env.VITE_VERCEL_ENV === "preview" && typeof import.meta.env.VITE_VERCEL_URL === "string" && import.meta.env.VITE_VERCEL_URL
  ? `https://${import.meta.env.VITE_VERCEL_URL}` : "";

export function publicSiteOrigin(): string {
  // Another organisation's links open its own main address, as the server knows it (never the first organisation's, never request data).
  if (otherRto()) {
    const host = rto().mainHost;
    if (!host) throw new Error("This organisation has no web address yet.");
    return siteOriginOf(host);
  }
  const candidate = configured?.trim() || vercelPreview || (import.meta.env.DEV ? `http://localhost:${window.location.port || "3000"}` : "");
  if (!candidate) throw new Error("Password recovery is not configured for this deployment.");

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("VITE_PUBLIC_SITE_URL must be an absolute http(s) URL.");
  }
  if (url.protocol !== "https:" && !(import.meta.env.DEV && url.protocol === "http:")) {
    throw new Error("VITE_PUBLIC_SITE_URL must use HTTPS outside local development.");
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("VITE_PUBLIC_SITE_URL must be an origin without a path, query, or credentials.");
  }
  return url.origin;
}

export function passwordRecoveryUrl(): string {
  const base = __BASE_PATH__.split("/").filter(Boolean).join("/");
  return `${publicSiteOrigin()}${base ? `/${base}` : ""}/reset-password`;
}
