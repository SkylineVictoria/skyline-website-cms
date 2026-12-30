/** The page's own web address picks the organisation (src/lib/rto.ts); it never gives anybody staff rights. */
export function normalizedHostname(value: string): string {
  const hostname = value.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname.length > 253 || !/^[a-z0-9.-]+$/.test(hostname) || hostname.split(".").some((part) => !part || part.length > 63 || part.startsWith("-") || part.endsWith("-"))) {
    throw new Error("Website unavailable for this hostname.");
  }
  return hostname;
}

/** Sent with every request to the server as x-tenant-domain. An address the server does not know sees nothing. */
export const pageHost = (): string => (typeof window === "undefined" ? "" : normalizedHostname(window.location.hostname));
