// CAREER-GUIDED step 3 (owner 2026-12-23): the resume and cover letter designs of the "Career builder" design page. Each design is a short
// description; careerPdf.ts and careerDocx.ts draw it from shared parts (header, colour strip, side panel, headings, skills). Adding a design
// is adding a description here. Modern is an extra that keeps its first look (resumePdf.ts).
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the resume and letter designs, their colours and measures; no configurable value.
export type DesignId = "classic" | "modern" | "site" | "hangline" | "bigname" | "warmstart" | "onepager" | "nightpanel" | "photocard"
  | "blueprint" | "fullcolour" | "timeline" | "highlighter" | "letterpress" | "boxed"
  | "colourrail" | "softside" | "monogram" | "poster" | "rounded" | "specsheet";
export type ColourId = "green" | "blue" | "orange" | "plum" | "black";
export type SectionId = "about" | "skills" | "education" | "licences" | "projects" | "work" | "volunteering" | "languages" | "referees";
export type DesignSpec = {
  /** Font files in /career-fonts (heading, text, bold text). */
  fonts: { head: string; body: string; bold: string; /** An italic for the line under the name, or a typewriter font for the contacts. */ alt?: string };
  /** Text size, line height; every measure is in the design's own pixels (794 wide). */
  size: number; lead: number; padX: number; padTop: number; padBottom: number;
  header: "split" | "giant" | "card" | "line" | "side" | "frame" | "full" | "stack" | "mark" | "centre" | "strip" | "rail" | "soft" | "initials" | "poster" | "pill" | "cells"; nameSize: number; nameTrack: number;
  /** The split header: how far down, contact lines with icons on the left edge, a thick and a thin line around it. */
  split?: { top: number; icons?: boolean; lines?: boolean; ink?: boolean; gap: number };
  /** band: on a pale bar; mark: on a marker stroke; box: a bar on a framed section; under: a line below. */
  heading: "plain" | "rule" | "label" | "band" | "mark" | "box" | "under"; under?: { w: number; hex: string }; caps?: boolean; dots?: boolean; headSize: number; headAccent: boolean;
  skills: "columns" | "chips"; order: SectionId[];
  /** A strip of colour down the left edge of every page: its width, and the room on its right. */
  rail?: { width: number; gap: number };
  /** White rounded cards on a pale page. */
  cards?: boolean;
  /** The second column. look: a dark, full colour or pale panel, or no colour. padR and gap: when the room on the right of the panel, or between the columns, is not padX. */
  side?: { width: number; look: "night" | "accent" | "tint" | "clear"; right?: boolean; padX: number; padR?: number; gap?: number; padTop: number; nameInside: boolean; photo: boolean; headSize: number; /** Contacts are in the header. */ noContact?: boolean; /** Fine lines between items. */ lines?: string };
};
export type Design = { id: DesignId; label: string; text: string; group: "online" | "creative"; accent: string; spec: DesignSpec; /** The Word file's fonts: ones every computer has. */ word: { head: string; body: string }; keepsLook?: boolean };

const SKILLS_FIRST: SectionId[] = ["about", "skills", "education", "projects", "licences", "work", "volunteering", "languages", "referees"], WORK_FIRST: SectionId[] = ["about", "education", "projects", "work", "skills", "licences", "volunteering", "languages", "referees"];
const SIDE: SectionId[] = ["about", "education", "projects", "work", "volunteering", "referees"];
const base = { padBottom: 46, lead: 1.45, skills: "columns" as const, headAccent: true };
export const DESIGNS: Design[] = [
  { id: "hangline", label: "Hang line", text: "Headings on the left, fine colour lines.", group: "online", accent: "#0F5C4D", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "Manrope-800", body: "Manrope-500", bold: "Manrope-700" }, size: 14.2, padX: 56, padTop: 0, header: "split", nameSize: 52, nameTrack: -0.035, heading: "label", headSize: 14,
      order: ["about", "skills", "education", "projects", "licences", "work", "volunteering", "languages", "referees"] } },
  { id: "bigname", label: "Big name", text: "Your name across the page.", group: "online", accent: "#D4380D", word: { head: "Arial Black", body: "Arial" },
    spec: { ...base, fonts: { head: "Archivo-900", body: "Archivo-500", bold: "Archivo-700" }, size: 14.2, padX: 48, padTop: 24, padBottom: 40, header: "giant", nameSize: 138, nameTrack: -0.065, heading: "plain", headSize: 21, headAccent: false,
      order: ["about", "skills", "education", "projects", "licences", "work", "volunteering", "languages", "referees"] } },
  { id: "site", label: "Site ready", text: "Bold header, licences first. Suits trade jobs.", group: "online", accent: "#F2B705", word: { head: "Arial Narrow", body: "Arial" },
    spec: { ...base, fonts: { head: "Oswald-700", body: "LibreFranklin-400", bold: "LibreFranklin-700" }, size: 14.2, padX: 52, padTop: 28, padBottom: 44, header: "strip", caps: true, nameSize: 66, nameTrack: 0, heading: "under", under: { w: 3, hex: "#1B1E22" }, headSize: 19, headAccent: false, order: SKILLS_FIRST } },
  { id: "warmstart", label: "Warm start", text: "Friendly and soft. Good for a first job.", group: "online", accent: "#B5475B", word: { head: "Trebuchet MS", body: "Calibri" },
    spec: { ...base, fonts: { head: "BricolageGrotesque-800", body: "Figtree-400", bold: "Figtree-700" }, size: 14.6, padX: 60, padTop: 24, padBottom: 42, header: "card", nameSize: 54, nameTrack: -0.03, heading: "plain", headSize: 18, skills: "chips",
      order: ["about", "skills", "education", "projects", "licences", "work", "volunteering", "languages", "referees"] } },
  { id: "classic", label: "Classic", text: "Clean and formal. Suits any job.", group: "online", accent: "#6B1F2E", word: { head: "Garamond", body: "Garamond" },
    spec: { ...base, fonts: { head: "EBGaramond-500", body: "EBGaramond-400", bold: "EBGaramond-700", alt: "EBGaramond-400i" }, size: 16.2, lead: 1.32, padX: 84, padTop: 20, padBottom: 48, header: "centre", nameSize: 58, nameTrack: 0, heading: "under", under: { w: 1, hex: "#C9BFC1" }, headSize: 20, order: WORK_FIRST } },
  { id: "blueprint", label: "Blueprint", text: "Framed like a plan. Good for building and technical work.", group: "online", accent: "#1746A2", word: { head: "Consolas", body: "Calibri" },
    spec: { ...base, fonts: { head: "CareerMono-600", body: "CareerPlain-400", bold: "CareerPlain-700" }, size: 14.2, padX: 34, padTop: 20, padBottom: 34, header: "frame", nameSize: 44, nameTrack: -0.05, heading: "band", headSize: 14, order: SKILLS_FIRST } },
  { id: "fullcolour", label: "Full colour", text: "A block of colour with your name.", group: "online", accent: "#5B2A86", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "Outfit-600", body: "Outfit-400", bold: "Outfit-600" }, size: 14.8, padX: 60, padTop: 28, padBottom: 42, header: "full", nameSize: 74, nameTrack: -0.04, heading: "plain", headSize: 20, order: SKILLS_FIRST } },
  { id: "timeline", label: "Timeline", text: "Dots and lines for study and work.", group: "online", accent: "#0B6E8A", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "DMSans-700", body: "DMSans-400", bold: "DMSans-700" }, size: 14.4, padX: 58, padTop: 24, padBottom: 42, header: "stack", nameSize: 46, nameTrack: -0.035, heading: "plain", headSize: 18, headAccent: false, dots: true, order: WORK_FIRST } },
  { id: "highlighter", label: "Highlighter", text: "Headings marked like a highlighter pen.", group: "online", accent: "#FFE14D", word: { head: "Arial", body: "Arial" },
    spec: { ...base, fonts: { head: "WorkSans-800", body: "WorkSans-400", bold: "WorkSans-700" }, size: 14.2, padX: 58, padTop: 24, padBottom: 42, header: "mark", nameSize: 60, nameTrack: -0.045, heading: "mark", headSize: 17, order: SKILLS_FIRST } },
  { id: "letterpress", label: "Letterpress", text: "Classic print look with fine lines.", group: "online", accent: "#1C3D2E", word: { head: "Georgia", body: "Georgia" },
    spec: { ...base, fonts: { head: "CareerTitle-700", body: "CareerSerif-400", bold: "CareerSerif-700" }, size: 14.2, padX: 60, padTop: 22, padBottom: 42, header: "split", split: { top: 44, lines: true, gap: 0 }, nameSize: 56, nameTrack: -0.02, heading: "plain", headSize: 19, order: WORK_FIRST } },
  { id: "boxed", label: "Boxed", text: "Every part in its own box.", group: "online", accent: "#23404F", word: { head: "Arial Narrow", body: "Arial" },
    spec: { ...base, fonts: { head: "ArchivoNarrow-700", body: "Archivo-400", bold: "Archivo-700" }, size: 13.8, lead: 1.42, padX: 40, padTop: 22, padBottom: 36, header: "split", split: { top: 38, icons: true, ink: true, gap: 0 }, nameSize: 50, nameTrack: -0.02, heading: "box", headSize: 16, order: SKILLS_FIRST } },
  { id: "onepager", label: "One pager", text: "Fits the most on one page.", group: "online", accent: "#1B1E22", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "CareerSans-800", body: "CareerSans-400", bold: "CareerSans-700" }, size: 15.4, lead: 1.36, padX: 56, padTop: 16, header: "line", nameSize: 38, nameTrack: -0.02, heading: "rule", headSize: 16,
      order: ["about", "education", "projects", "work", "skills", "licences", "volunteering", "languages", "referees"] } },
  { id: "nightpanel", label: "Night panel", text: "Dark side panel with your skills.", group: "creative", accent: "#F07F2A", word: { head: "Arial", body: "Arial" },
    spec: { ...base, fonts: { head: "Sora-800", body: "Inter-400", bold: "Inter-700" }, size: 14.4, lead: 1.5, padX: 42, padTop: 52, padBottom: 54, header: "side", nameSize: 46, nameTrack: -0.04, heading: "plain", headSize: 18, headAccent: false, order: SIDE,
      side: { width: 262, look: "night", padX: 30, padTop: 52, nameInside: true, photo: false, headSize: 15 } } },
  { id: "photocard", label: "Photo card", text: "Colour panel, with room for a photo.", group: "creative", accent: "#2C5C8F", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "Outfit-600", body: "Outfit-400", bold: "Outfit-600" }, size: 14.8, lead: 1.46, padX: 42, padTop: 56, padBottom: 54, header: "side", nameSize: 62, nameTrack: -0.045, heading: "plain", headSize: 20, order: SIDE,
      side: { width: 258, look: "accent", padX: 28, padTop: 48, nameInside: false, photo: true, headSize: 17 } } },
  { id: "colourrail", label: "Colour rail", text: "A strip of colour down the page.", group: "creative", accent: "#0E7C66", word: { head: "Trebuchet MS", body: "Calibri" },
    spec: { ...base, fonts: { head: "BricolageGrotesque-800", body: "Inter-400", bold: "Inter-700" }, size: 14.2, padX: 48, padTop: 4, padBottom: 44, header: "rail", rail: { width: 74, gap: 36 }, nameSize: 66, nameTrack: -0.045, heading: "plain", headSize: 18, order: SKILLS_FIRST } },
  { id: "softside", label: "Soft side", text: "Pale panel on the right. Calm and easy to read.", group: "creative", accent: "#3F6B4F", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "Figtree-800", body: "Figtree-400", bold: "Figtree-700" }, size: 15, lead: 1.5, padX: 48, padTop: 4, padBottom: 50, header: "soft", nameSize: 58, nameTrack: -0.04, heading: "plain", headSize: 18, order: SIDE,
      side: { width: 268, look: "tint", right: true, padX: 28, gap: 38, padTop: 32, nameInside: false, photo: false, headSize: 18 } } },
  { id: "monogram", label: "Monogram", text: "Your initials in a block, elegant headings.", group: "creative", accent: "#8A2B3D", word: { head: "Georgia", body: "Calibri" },
    spec: { ...base, fonts: { head: "CareerDisplay-400", body: "DMSans-400", bold: "DMSans-700" }, size: 14.4, lead: 1.48, padX: 50, padTop: 4, padBottom: 54, header: "initials", nameSize: 58, nameTrack: 0, heading: "plain", headSize: 23, order: SIDE,
      side: { width: 262, look: "clear", padX: 50, padR: 20, padTop: 4, nameInside: false, photo: false, headSize: 23, lines: "#E1D8DA" } } },
  { id: "poster", label: "Poster", text: "A very big name on a block of colour.", group: "creative", accent: "#E02B20", word: { head: "Arial", body: "Arial" },
    spec: { ...base, fonts: { head: "Inter-800", body: "Inter-400", bold: "Inter-700" }, size: 14, padX: 40, padTop: 32, padBottom: 50, header: "poster", nameSize: 158, nameTrack: -0.075, heading: "plain", headSize: 16, headAccent: false, order: SIDE,
      side: { width: 250, look: "clear", padX: 40, padR: 20, padTop: 32, nameInside: false, photo: false, headSize: 16, noContact: true } } },
  { id: "rounded", label: "Rounded", text: "Soft cards on a pale page.", group: "creative", accent: "#2F5DA8", word: { head: "Calibri", body: "Calibri" },
    spec: { ...base, fonts: { head: "Manrope-800", body: "Manrope-500", bold: "Manrope-700" }, size: 13.9, lead: 1.46, padX: 26, padTop: 14, padBottom: 26, header: "pill", cards: true, nameSize: 46, nameTrack: -0.04, heading: "plain", headSize: 16.5, order: SIDE,
      side: { width: 250, look: "clear", padX: 26, padR: 0, gap: 14, padTop: 14, nameInside: false, photo: false, headSize: 16.5, noContact: true } } },
  { id: "specsheet", label: "Spec sheet", text: "Ruled like a product sheet. Good for technical jobs.", group: "creative", accent: "#1B1E22", word: { head: "Arial", body: "Arial" },
    spec: { ...base, fonts: { head: "SpaceGrotesk-700", body: "SpaceGrotesk-400", bold: "SpaceGrotesk-700", alt: "SpaceMono-400" }, size: 14.4, lead: 1.46, padX: 54, padTop: 24, padBottom: 48, header: "cells", nameSize: 62, nameTrack: -0.05, heading: "plain", headSize: 16, headAccent: false, order: SIDE,
      side: { width: 252, look: "clear", padX: 54, padR: 6, padTop: 24, nameInside: false, photo: false, headSize: 16, noContact: true, lines: "#1B1E22" } } },
  { id: "modern", label: "Modern", text: "Skills and contact in a side panel. Suits office and IT jobs.", group: "creative", accent: "#1C4554", word: { head: "Arial", body: "Arial" }, keepsLook: true,
    spec: { ...base, fonts: { head: "", body: "", bold: "" }, size: 13.4, padX: 38, padTop: 52, header: "side", nameSize: 28, nameTrack: 0, heading: "plain", headSize: 17, order: SIDE, side: { width: 240, look: "accent", padX: 28, padTop: 48, nameInside: true, photo: false, headSize: 13 } } },
];
export const COLOURS: { id: ColourId; label: string; hex: string }[] = [{ id: "green", label: "Green", hex: "#0B6B5C" }, { id: "blue", label: "Blue", hex: "#1D4E9E" }, { id: "orange", label: "Orange", hex: "#C2410C" }, { id: "plum", label: "Plum", hex: "#7A2348" }, { id: "black", label: "Black", hex: "#1B1E22" }];
/** A design from a newer version of the page opens as Classic. */
export const designOf = (id: string | undefined): Design => DESIGNS.find((d) => d.id === id) ?? DESIGNS.find((d) => d.id === "classic")!;
export const accentOf = (d: Design, colour: string | undefined) => (d.keepsLook ? d.accent : COLOURS.find((c) => c.id === colour)?.hex ?? d.accent);

// ---- colours that stay readable, worked out from the one accent
type Rgb = [number, number, number];
export const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const hexOf = (c: number[]) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: string, b: string, k: number) => { const x = rgbOf(a), y = rgbOf(b); return hexOf(x.map((v, i) => v * k + y[i] * (1 - k))); };
const light = (hex: string) => { const l = rgbOf(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export const INK = "#1B1E22", MUTED = "#50565C", WHITE = "#FFFFFF", NIGHT = "#20262C";
export function palette(d: Design, accent: string) {
  const on = contrast(accent, WHITE) >= 4.5 ? WHITE : contrast(accent, INK) >= contrast(accent, WHITE) ? INK : WHITE;
  const look = d.spec.side?.look ?? "clear", tint = mix(accent, WHITE, 0.13), text = contrast(accent, WHITE) >= 4.5 ? accent : INK, bare = look === "tint" || look === "clear";
  const panel = look === "night" ? NIGHT : look === "accent" ? accent : look === "tint" ? tint : WHITE;
  let glow = mix(accent, WHITE, 0.72);
  for (let k = 0.6; contrast(glow, NIGHT) < 4.5 && k > 0; k -= 0.1) glow = mix(accent, WHITE, k);
  let deep = text; for (let k = 0.95; contrast(deep, panel) < 4.5 && k > 0; k -= 0.05) deep = mix(text, INK, k); // headings on a pale panel stay readable
  return { accent, on, tint, text, glow, panel, panelInk: look === "night" ? WHITE : bare ? INK : on, panelHead: look === "night" ? glow : bare ? (d.spec.headAccent ? deep : INK) : on,
    /** The contacts in the panel, and their icons. */ panelSoft: look === "night" ? WHITE : bare ? MUTED : on, panelIcon: look === "night" ? WHITE : bare ? deep : on };
}
export const SECTION_LABEL: Record<SectionId, string> = { about: "About me", skills: "Skills", education: "Education", licences: "Licences and tickets", projects: "Course projects", work: "Work experience", volunteering: "Volunteering", languages: "Languages", referees: "Referees" };
