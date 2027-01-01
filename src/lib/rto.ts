/**
 * MULTI-TENANT: the organisation this page belongs to. It is decided by the page's web address and answered by the server (rto_profile) before the
 * app starts; there is no choice in the address, in saved data or in the app itself. One page serves one organisation for as long as it is open:
 * switching opens the other organisation's own address. Everything that needs to know the organisation asks here.
 */
import { sayBuiltIn, setRtoHook } from "../../supabase/functions/_shared/per-rto";
import { cacheBrand } from "@/lib/brandCache";
import { pageHost } from "@/lib/tenantHost";

export interface Rto {
  id: string;
  /** The first organisation (SLIT). Its built-in website texts and pictures are used only for it. */
  founding: boolean;
  name: string; short: string; prefix: string; emailDomain: string | null; website: string | null; mainHost: string | null;
  legalName: string; rto: string; cricos: string; abn: string; phone: string; email: string; admissionsEmail: string; address: string;
  state: string | null; timezone: string; logo: string; favicon: string; primary: string | null; accent: string | null;
  settingsId: number | null; footerId: number | null; modulesOff?: string[];
}
export type RtoState = "ready" | "unknown" | "inactive" | "offline";

let current: Rto | null = null;
const KEPT = "rto-profile:";
const url = import.meta.env.VITE_PUBLIC_SUPABASE_URL as string | undefined, key = import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY as string | undefined;

/** The town in the organisation's address ("12 Wharf Road, Newcastle NSW 2300"), or nothing when the address does not say. */
export const townOf = (r: Pick<Rto, "address">): string => /(?:^|,)\s*([^,\d]+?)\s*,?\s+(?:VIC|NSW|QLD|SA|WA|TAS|NT|ACT)\b[\s,]*\d{4}/.exec(r.address ?? "")?.[1] ?? "";
const site = (r: Rto) => (typeof window === "undefined" ? r.website : window.location.origin);
const say = (r: Rto, text: string) => (r.founding ? text : sayBuiltIn(text, { name: r.name, short: r.short, prefix: r.prefix, emailDomain: r.emailDomain, website: r.website, site: site(r), zone: r.timezone, town: townOf(r) }));
setRtoHook({
  key: () => current?.id ?? "none", env: () => undefined, words: (text) => (current ? say(current, text) : text), builtIn: (text) => (current ? say(current, text) : text),
  short: () => (current && !current.founding ? current.short : "Skyline"), cricos: () => (current && !current.founding ? current.cricos : null),
  colour: () => (current && !current.founding ? current.primary : undefined),
  off: () => current?.modulesOff ?? [],
  zone: () => (current && !current.founding ? current.timezone : null),
  site: () => (current ? site(current) : null), path: () => (current && !current.founding ? `/rto/${current.id}` : ""),
});

function adopt(profile: Rto) {
  current = profile;
  if (!profile.founding) cacheBrand({ name: profile.name, logoUrl: profile.logo, primary: profile.primary ?? undefined, accent: profile.accent ?? undefined });
}
export const isRto = (v: unknown): v is Rto => Boolean(v && typeof v === "object" && typeof (v as Rto).id === "string" && typeof (v as Rto).name === "string" && typeof (v as Rto).founding === "boolean");

/** Asks the server whose address this is. */
export async function askRto(): Promise<{ state: RtoState; profile?: Rto }> {
  if (!url || !key) return { state: "offline" };
  try {
    const answer = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/rto_profile`, { method: "POST", body: "{}", signal: AbortSignal.timeout?.(20000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", "x-tenant-domain": pageHost() } });
    if (!answer.ok) return { state: "offline" };
    const said = await answer.json() as unknown;
    if ((said as { inactive?: boolean } | null)?.inactive) return { state: "inactive" };
    return isRto(said) ? { state: "ready", profile: said } : { state: "unknown" };
  } catch { return { state: "offline" }; }
}

/** Before the app starts. The answer kept from the last visit opens the page at once; the server's answer then replaces it (onChange when the organisation may no longer be used). */
export async function openRto(onChange: (state: RtoState) => void): Promise<RtoState> {
  const where = KEPT + pageHost();
  const keep = (p: Rto | null) => { try { if (p) window.localStorage.setItem(where, JSON.stringify(p)); else window.localStorage.removeItem(where); } catch { /* storage unavailable */ } };
  let kept: unknown = null;
  try { kept = JSON.parse(window.localStorage.getItem(where) ?? "null"); } catch { /* asked again */ }
  const asked = askRto().then(({ state, profile }) => {
    if (state === "ready" && profile) { adopt(profile); keep(profile); } else if (state !== "offline") keep(null);
    return state;
  });
  if (isRto(kept)) { adopt(kept); void asked.then((state) => { if (state === "unknown" || state === "inactive") onChange(state); }); return "ready"; }
  return asked;
}

/** The organisation of this page. The app only starts once it is known. */
export function rto(): Rto {
  if (!current) throw new Error("The organisation of this address is not known yet.");
  return current;
}
/** True for every organisation except the first: no built-in website texts, pictures or addresses of the first one are used for it. */
export const otherRto = (): boolean => current !== null && !current.founding;
/** The Victorian school calendar is offered only to an organisation in Victoria; another state's holidays are added by hand. */
export const inVictoria = (): boolean => (rto().state || "VIC") === "VIC";
/** The organisation's name and town as a resume says them. */
export const nameAndTown = (): string => (otherRto() ? [rto().name, townOf(rto())].filter(Boolean).join(", ") : "Skyline Institute of Technology, Melbourne");
/** The sample value an editor or a preview shows for one of the organisation's own details: its own for every organisation except the first. */
export function ownSample(key: string, sample: string): string {
  if (!otherRto()) return sample;
  const o = rto(), name = /^(institute\.|company_)(.+)$/.exec(key)?.[2] ?? (key === "work_location_address" ? "address" : "");
  const own: Record<string, string | null> = { name: o.name, legal_name: o.legalName, address: o.address, phone: o.phone, email: o.email, website: o.website, rto: o.rto, cricos: o.cricos, abn: o.abn, state: o.state };
  return name in own ? own[name] || "(not set yet)" : sample;
}
/** "RTO 45989 · CRICOS 04114B": the numbers of the organisation in hand, or nothing when they are not set. */
export const rtoCodes = (between = " · "): string => [rto().rto && `RTO ${rto().rto}`, rto().cricos && `CRICOS ${rto().cricos}`].filter(Boolean).join(between);
