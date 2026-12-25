// LOGI-DESIGN-MORE (owner 2026-12-25: "Add Logi to letterhead designer and flyers certificates and also all screens on designer"): Logi designs
// the settings of a letterhead, a course flyer template or a certificate template from the admin's message. The AI only returns design
// settings (layout, colours, fonts, sizes, which parts show, a short tagline); each answer is rebuilt here from an allow-list, so nothing
// else (names of signers, signatures, logos, photos, links, scripts) can come from it. Nothing is saved: the screen shows the result and
// the admin saves as usual.
// rule-policy: technical logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): the AI changes design settings only, rebuilt from an allow-list; no configurable value.
import { LETTERHEAD_STYLES, checkLetterhead, isHex, normaliseSpec, type Brand, type LetterheadSpec, type LetterheadStyle } from "./letterhead-design.ts";

export type SettingsPlace = "letterhead" | "flyer" | "certificate";
export const SETTINGS_PLACES: readonly SettingsPlace[] = ["letterhead", "flyer", "certificate"];
export interface SettingsAsk { instruction: string; earlier: string[]; picture: boolean }

const FLYER_LAYOUTS = ["classic", "bold", "clean", "split"] as const;
const CERT_LAYOUTS = ["classic", "modern", "formal", "minimal"] as const;
const hex = (v: unknown, d: string | null) => (isHex(v) ? String(v).toLowerCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? v as T : d);
const text = (v: unknown, max: number, d: string | null) => (typeof v === "string" ? v.replace(/[<>{}]/g, "").replace(/\s+/g, " ").trim().slice(0, max) || null : d);

/** What the AI may change, per place, with the current values (from the screen, cleaned the same way). */
// rule-policy: technical logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): a flyer tagline is up to 80 characters; no configurable value.
export function cleanSettings(place: SettingsPlace, raw: unknown, current: Record<string, unknown>): Record<string, unknown> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const c = current;
  if (place === "flyer") return {
    layout: pick(r.layout, FLYER_LAYOUTS, pick(c.layout, FLYER_LAYOUTS, "classic")),
    accent: hex(r.accent, hex(c.accent, null)), dark: hex(r.dark, hex(c.dark, null)),
    tagline: "tagline" in r ? text(r.tagline, 80, null) : text(c.tagline, 80, null),
    show_fees: typeof r.show_fees === "boolean" ? r.show_fees : (typeof c.show_fees === "boolean" ? c.show_fees : null),
    show_intakes: bool(r.show_intakes, bool(c.show_intakes, true)), show_units: bool(r.show_units, bool(c.show_units, true)),
  };
  if (place === "certificate") return {
    layout: pick(r.layout, CERT_LAYOUTS, pick(c.layout, CERT_LAYOUTS, "classic")),
    accent: hex(r.accent, hex(c.accent, null)), dark: hex(r.dark, hex(c.dark, null)),
    show_logo: bool(r.show_logo, bool(c.show_logo, true)), show_qr: bool(r.show_qr, bool(c.show_qr, true)), show_contact: bool(r.show_contact, bool(c.show_contact, true)),
  };
  const style = pick(r.style, LETTERHEAD_STYLES.map((s) => s.style), pick(c.style, LETTERHEAD_STYLES.map((s) => s.style), "classic" as LetterheadStyle));
  return normaliseSpec({ ...c, ...r, palette: { ...(c.palette as object ?? {}), ...(r.palette as object ?? {}) }, fonts: { ...(c.fonts as object ?? {}), ...(r.fonts as object ?? {}) } }, style) as unknown as Record<string, unknown>;
}

const FIELDS: Record<SettingsPlace, string[]> = {
  flyer: [
    `layout: one of ${FLYER_LAYOUTS.join(", ")} (classic = photo on top; bold = big coloured header; clean = white and airy; split = photo beside the text)`,
    "accent: the highlight colour, #rrggbb", "dark: the dark band / heading colour, #rrggbb",
    "tagline: one short marketing line under the course name, at most 80 characters, no prices, no promises about jobs, visas or outcomes",
    "show_fees, show_intakes, show_units: true or false (which sections are printed)",
  ],
  certificate: [
    `layout: one of ${CERT_LAYOUTS.join(", ")} (classic = double frame, serif; modern = coloured band, sans; formal = gold corners and a seal; minimal = white, one accent line)`,
    "accent: the accent colour, #rrggbb", "dark: the heading colour, #rrggbb",
    "show_logo, show_qr, show_contact: true or false",
    "Never change the wording of the certificate, the signer, the signature or the Nationally Recognised Training logo: they are not yours to change.",
  ],
  letterhead: [
    `style: one of ${LETTERHEAD_STYLES.map((s) => `${s.style} (${s.brief})`).join("; ")}`,
    "name: a short name for this design, e.g. \"Formal, navy rule\"",
    "palette: { primary, accent, ink, muted, band, bandText } each #rrggbb; ink and muted need 4.5:1 contrast on white, bandText 4.5:1 on band, and it must read well in black and white",
    "fonts: { heading, body } each \"sans\" or \"serif\"",
    "logoHeight: 18 to 90 points (page 1); logoHeightLater: 12 to 30 and not above logoHeight; ruleWeight: 0 to 4 points",
    "showName: true only if the logo does not already show the organisation name; tagline: a short line or null",
    "The page 1 header must stay under 15% of the page and later pages under 8%: keep the logo modest.",
  ],
};
const WHAT: Record<SettingsPlace, string> = {
  letterhead: "an A4 letterhead (header on page 1, a smaller header on later pages, a footer with the RTO and CRICOS codes)",
  flyer: "a one-page A4 course flyer template (the course facts, units, intakes and fees come from the course record)",
  certificate: "a certificate (testamur) template for completed qualifications",
};

/** The prompt: what is designed, the organisation's public details, the current settings, the conversation, the allowed fields. */
// rule-policy: technical logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): only public organisation details go to the AI; no configurable value.
export function settingsPrompt(place: SettingsPlace, current: Record<string, unknown>, ask: SettingsAsk, org: { name?: string; rto?: string; cricos?: string; colours?: string[] }, problems: string[] = []): string {
  return [
    `You are a senior brand designer for an Australian registered training organisation. You are changing the design settings of ${WHAT[place]}.`,
    `Organisation (public details): ${[org.name, org.rto ? `RTO ${org.rto}` : "", org.cricos ? `CRICOS ${org.cricos}` : ""].filter(Boolean).join("; ") || "not given"}.${org.colours?.length ? ` Brand colours: ${org.colours.slice(0, 8).join(", ")}.` : ""}`,
    `The current settings: ${JSON.stringify(current)}`,
    ...(ask.earlier.length ? ["What the administrator asked earlier (oldest first):", ...ask.earlier.map((t) => `- ${t}`)] : []),
    `The administrator now asks: ${ask.instruction}`,
    ...(ask.picture ? ["A picture of a design the administrator likes is attached: take its colours and feel, not its words."] : []),
    "Change what they ask for and keep the rest. Keep it professional, print-friendly and readable.",
    "The settings you may set:", ...FIELDS[place].map((f) => `- ${f}`),
    ...(problems.length ? ["Your previous answer failed these checks; fix them:", ...problems.map((p) => `- ${p}`)] : []),
    'Answer with one JSON object: {"reply": "one or two sentences to the administrator saying what you changed", "settings": { ...only the settings above... }}.',
  ].join("\n");
}

/** One design: asks, cleans, and (letterheads) checks the rules, up to three tries. */
export async function designSettings(place: SettingsPlace, current: Record<string, unknown>, ask: SettingsAsk, org: { name?: string; rto?: string; cricos?: string; colours?: string[] },
  model: (prompt: string) => Promise<string>, brand: Brand | null): Promise<{ settings: Record<string, unknown>; reply: string; prompt: string }> {
  const base = cleanSettings(place, current, {});
  const first = settingsPrompt(place, base, ask, org);
  let problems: string[] = [];
  for (let tries = 1; tries <= 3; tries++) {
    const text0 = await model(tries === 1 ? first : settingsPrompt(place, base, ask, org, problems));
    let parsed: { reply?: unknown; settings?: unknown };
    try { parsed = JSON.parse(text0.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { problems = ["The answer was not one JSON object."]; continue; }
    const settings = cleanSettings(place, parsed.settings, base);
    if (place === "letterhead" && brand) {
      const check = await checkLetterhead(settings as unknown as LetterheadSpec, brand);
      if (!check.ok) { problems = check.problems; continue; }
    }
    const reply = typeof parsed.reply === "string" && parsed.reply.trim() ? parsed.reply.trim().slice(0, 600) : "Here is the new design.";
    return { settings, reply, prompt: first };
  }
  throw new Error(problems.length ? `The AI designer's design did not pass the checks: ${problems.slice(0, 3).join(" ")}` : "The AI designer gave no usable design. Please try again.");
}
