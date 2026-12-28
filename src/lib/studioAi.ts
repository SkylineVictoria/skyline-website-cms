// STUDIO-AI-HELP (owner 2026-12-25: "make AI help everywhere so its easy for user to click and select if they want make it admin friendly
// including Logos"): ready-made options for every Document Studio component, picked with one click and changed freely afterwards.
// Headers and footers come from the letterhead designer (built from Website Settings), logos from the website logo or drawn from the
// organisation's name, colours from the logo and the website, and wording from the AI writer (Edge Function document-signing, action
// studio_write) with ready-made starts when it is off. Nothing is saved until the admin saves.
// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
import { loadBrand } from "@/lib/letterheadDesigner";
import { signingAction } from "@/lib/signingApi";
import { renderLetterhead, type Brand } from "../../supabase/functions/_shared/letterhead-design";
import { generateDesigns } from "../../supabase/functions/_shared/letterhead-engine";
import { sanitizeRichHtml } from "../../supabase/functions/_shared/rich-html";
import { pictureUrl, type PageSettings } from "@/lib/studioApi";

export type BrandInfo = Brand & { warnings: string[] };
let brandCache: Promise<BrandInfo> | null = null;
/** The brand from Website Settings (loaded once per visit to the Studio). */
export const studioBrand = () => (brandCache ??= loadBrand().catch((e) => { brandCache = null; throw e; }));

export interface HtmlOption { name: string; html: string }

/** Five header or footer designs from the brand (a new round for each seed). The logo is its own component, so it is left out here. */
export async function designedParts(part: "header" | "footer", seed: number): Promise<HtmlOption[]> {
  const brand = await studioBrand();
  const plain: Brand = { ...brand, logoSrc: null };
  const designs = await generateDesigns(plain, seed);
  return designs.map((d) => {
    const parts = renderLetterhead(d.spec, plain, { mode: "literal", pageToken: { number: "{page}", total: "{pages}" } });
    return { name: d.spec.name, html: sanitizeRichHtml(part === "header" ? parts.header : parts.footer) };
  }).filter((o) => o.html.trim());
}

/** Three AI-written options for a component's wording. */
export async function aiWrite(kind: string, ask: string, html: string): Promise<HtmlOption[]> {
  let organisation = "";
  try { organisation = (await studioBrand()).name; } catch { /* the name is optional */ }
  const r = await signingAction<{ options: HtmlOption[] }>({ action: "studio_write", kind, ask, html, organisation });
  return (r.options ?? []).map((o) => ({ name: o.name, html: sanitizeRichHtml(o.html) })).filter((o) => o.html.trim());
}

/** Quick ideas shown as chips for each kind (clicking one asks the AI for it). */
export const IDEAS: Record<string, string[]> = {
  // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
  body: ["Letter of offer", "Welcome letter", "Enrolment confirmation", "Payment reminder", "Completion letter", "Employment contract"],
  // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
  policy: ["Refund policy", "Complaints and appeals", "Privacy", "Attendance and progress", "Deferral, suspension and cancellation", "Fees"],
  // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
  clause: ["Cooling-off period", "Payment terms", "Privacy notice", "Student responsibilities", "Termination"],
  declaration: ["Student declaration", "Agent declaration", "Information is true and complete", "Consent to share information"],
  signature_block: ["Student and organisation", "Employee and manager", "Witness"],
  header: ["Compact one line", "With registration codes", "Formal"],
  footer: ["Legal name and codes", "Contact details", "Page numbers and codes"],
  email_component: ["Friendly greeting", "Closing with contact details", "What happens next"],
  form_component: ["Personal details", "Emergency contact", "Bank details", "Declaration and signature"],
};

/** Ready-made starts when the AI writer is off ({{...}} are placeholders filled when a document is made). */
export const STARTERS: Record<string, HtmlOption[]> = {
  body: [
    { name: "Letter", html: "<p>{{today}}</p><p>{{student_name}}<br>{{student_address}}</p><p>Dear {{student_first_name}},</p><p><strong>Re: {{subject}}</strong></p><p>Thank you for choosing to study with {{organisation_name}}. This letter sets out the details below and the next steps.</p><p>If you have any questions, please contact us.</p><p>Kind regards,</p><p><strong>{{sender_name}}</strong><br>{{sender_position}}</p>" },
    { name: "Key facts table", html: "<h2>{{document_title}}</h2><p>Dear {{student_first_name}},</p><table style=\"width:100%\"><tr><td><strong>Course</strong></td><td>{{course_name}}</td></tr><tr><td><strong>Start date</strong></td><td>{{start_date}}</td></tr><tr><td><strong>End date</strong></td><td>{{end_date}}</td></tr><tr><td><strong>Campus</strong></td><td>{{campus}}</td></tr></table><p>Please read the details and contact us with any questions.</p>" },
  ],
  // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
  policy: [{ name: "Policy outline", html: "<h2>{{policy_title}}</h2><h3>1. Purpose</h3><p>This policy explains …</p><h3>2. Scope</h3><p>It applies to all students and staff of {{organisation_name}}.</p><h3>3. Policy</h3><ol><li>…</li><li>…</li></ol><h3>4. Responsibilities</h3><p>…</p><h3>5. Review</h3><p>This policy is reviewed every year.</p>" }],
  clause: [{ name: "Clause", html: "<h3>Clause title</h3><p>The student agrees that …</p>" }],
  // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
  declaration: [{ name: "Student declaration", html: "<h3>Declaration</h3><ul><li>I declare that the information I have given is true and complete.</li><li>I understand that giving false information may lead to my enrolment being cancelled.</li><li>I have read and understood the terms and conditions.</li></ul>" }],
  signature_block: [{ name: "Two signatures", html: "<table style=\"width:100%\"><tr><td><p><strong>Student</strong></p><p>Name: {{student_name}}</p><p>Signature: ______________________</p><p>Date: ____ / ____ / ______</p></td><td><p><strong>For {{organisation_name}}</strong></p><p>Name: {{signer_name}}</p><p>Signature: ______________________</p><p>Date: ____ / ____ / ______</p></td></tr></table>" }],
  email_component: [{ name: "Greeting", html: "<p>Hi {{first_name}},</p><p>Thank you for getting in touch with {{organisation_name}}.</p>" }, { name: "Closing", html: "<p>Kind regards,</p><p><strong>{{sender_name}}</strong><br>{{organisation_name}}<br>{{organisation_phone}} · {{organisation_email}}</p>" }],
  form_component: [{ name: "Personal details", html: "<h3>Personal details</h3><table style=\"width:100%\"><tr><td><strong>Full name</strong></td><td>&nbsp;</td></tr><tr><td><strong>Date of birth</strong></td><td>&nbsp;</td></tr><tr><td><strong>Email</strong></td><td>&nbsp;</td></tr><tr><td><strong>Mobile</strong></td><td>&nbsp;</td></tr></table>" }],
  header: [], footer: [],
};

/** Colour sets: from the logo, from the website, and two ready-made ones. */
export async function colourSets(): Promise<Array<{ name: string; colours: Array<{ name: string; hex: string }> }>> {
  const names = ["Primary", "Secondary", "Accent", "Extra 1", "Extra 2", "Extra 3"];
  const sets: Array<{ name: string; colours: Array<{ name: string; hex: string }> }> = [];
  try {
    const b = await studioBrand();
    if (b.logoColors.length) sets.push({ name: "From your logo", colours: b.logoColors.slice(0, 4).map((hex, i) => ({ name: names[i], hex: hex.toUpperCase() })) });
    if (b.siteColors.length) sets.push({ name: "From your website", colours: b.siteColors.map((hex, i) => ({ name: names[i], hex: hex.toUpperCase() })) });
  } catch { /* the ready-made sets below */ }
  sets.push({ name: "Navy and orange", colours: [{ name: "Primary", hex: "#1F2A44" }, { name: "Accent", hex: "#F26B21" }, { name: "Light", hex: "#F3F4F6" }] });
  sets.push({ name: "Teal and grey", colours: [{ name: "Primary", hex: "#0F766E" }, { name: "Text", hex: "#374151" }, { name: "Light", hex: "#E5F4F2" }] });
  return sets;
}

/** Fonts: the website's fonts first, then common safe choices. */
export async function fontChoices(): Promise<Array<{ family: string; fallback: string }>> {
  let site: string[] = [];
  try { site = (await studioBrand()).siteFonts; } catch { /* common ones only */ }
  const common = [{ family: "Arimo", fallback: "Arial, sans-serif" }, { family: "Inter", fallback: "Helvetica, Arial, sans-serif" }, { family: "Georgia", fallback: "Times New Roman, serif" }, { family: "Calibri", fallback: "Arial, sans-serif" }];
  const fromSite = site.map((family) => ({ family, fallback: /serif|georgia|times|garamond|merriweather|playfair/i.test(family) && !/sans/i.test(family) ? "Georgia, serif" : "Arial, sans-serif" }));
  const seen = new Set<string>();
  return [...fromSite, ...common].filter((f) => (seen.has(f.family.toLowerCase()) ? false : (seen.add(f.family.toLowerCase()), true)));
}

// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): ready-made page settings; display only.
export const PAGE_PRESETS: Array<{ name: string; page: PageSettings }> = [
  { name: "A4 standard (20 mm margins)", page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 20, bottom: 20, left: 20 }, header_space: 8, footer_space: 8, first_page: { header: true, footer: true }, later_pages: { header: true, footer: true }, numbering: { show: true, format: "Page {page} of {pages}" } } },
  { name: "A4 narrow (12 mm margins)", page: { size: "A4", orientation: "portrait", margins: { top: 12, right: 12, bottom: 12, left: 12 }, header_space: 6, footer_space: 6, first_page: { header: true, footer: true }, later_pages: { header: true, footer: true }, numbering: { show: true, format: "Page {page} of {pages}" } } },
  { name: "A4 letter (header on page 1 only)", page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 22, bottom: 20, left: 22 }, header_space: 8, footer_space: 8, first_page: { header: true, footer: true }, later_pages: { header: false, footer: true }, numbering: { show: true, format: "Page {page} of {pages}" } } },
  { name: "A4 landscape", page: { size: "A4", orientation: "landscape", margins: { top: 15, right: 15, bottom: 15, left: 15 }, header_space: 6, footer_space: 6, first_page: { header: true, footer: true }, later_pages: { header: true, footer: true }, numbering: { show: true, format: "Page {page} of {pages}" } } },
];

const dataUrlToFile = async (url: string, name: string) => { const blob = await (await fetch(url)).blob(); return new File([blob], name, { type: blob.type || "image/png" }); };
const canvasFile = (c: HTMLCanvasElement, name: string) => new Promise<File>((resolve, reject) => c.toBlob((b) => (b ? resolve(new File([b], name, { type: "image/png" })) : reject(new Error("The picture could not be made."))), "image/png"));
export const initials = (name: string) => name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(of|and|the|pty|ltd)$/i.test(w)).slice(0, 4).map((w) => w[0].toUpperCase()).join("") || "LOGO";

export interface PictureOption { name: string; preview: string; file: () => Promise<File> }
type Painter = { name: string; w: number; h: number; paint: (x: CanvasRenderingContext2D, k: { name: string; ini: string; codes: string; main: string; accent: string; font: string; fit: (t: string, weight: string, max: number, size: number) => void }) => void };
// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): the logo layouts the designer draws from the organisation's name; display only.
const LAYOUTS: Painter[] = [
  { name: "Initials badge", w: 600, h: 600, paint: (x, k) => { x.fillStyle = k.main; x.beginPath(); x.arc(300, 300, 290, 0, Math.PI * 2); x.fill(); x.fillStyle = "#FFFFFF"; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.ini, "bold", 440, 260); x.fillText(k.ini, 300, 310); } },
  { name: "Name wordmark", w: 1400, h: 360, paint: (x, k) => { x.fillStyle = k.main; x.textBaseline = "middle"; k.fit(k.name, "bold", 1340, 150); x.fillText(k.name, 30, 160); x.fillStyle = k.accent; x.fillRect(30, 270, 220, 22); } },
  { name: "Initials and name", w: 1600, h: 400, paint: (x, k) => { x.fillStyle = k.main; x.fillRect(20, 40, 320, 320); x.fillStyle = "#FFFFFF"; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.ini, "bold", 280, 170); x.fillText(k.ini, 180, 205); x.textAlign = "left"; x.fillStyle = k.main; k.fit(k.name, "bold", 1180, 110); x.fillText(k.name, 380, 170); x.fillStyle = k.accent; k.fit(k.codes, "normal", 1180, 60); x.fillText(k.codes, 384, 290); } },
  { name: "Banner", w: 1600, h: 360, paint: (x, k) => { x.fillStyle = k.main; x.fillRect(0, 0, 1600, 360); x.fillStyle = k.accent; x.fillRect(0, 320, 1600, 40); x.fillStyle = "#FFFFFF"; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.name, "bold", 1500, 140); x.fillText(k.name, 800, 165); } },
  { name: "Shield", w: 600, h: 680, paint: (x, k) => { x.fillStyle = k.main; x.beginPath(); x.moveTo(40, 40); x.lineTo(560, 40); x.lineTo(560, 380); x.quadraticCurveTo(560, 580, 300, 660); x.quadraticCurveTo(40, 580, 40, 380); x.closePath(); x.fill(); x.fillStyle = k.accent; x.fillRect(40, 40, 520, 60); x.fillStyle = "#FFFFFF"; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.ini, "bold", 420, 220); x.fillText(k.ini, 300, 360); } },
  { name: "Outlined square", w: 600, h: 600, paint: (x, k) => { x.strokeStyle = k.main; x.lineWidth = 28; x.strokeRect(30, 30, 540, 540); x.fillStyle = k.accent; x.fillRect(30, 480, 540, 90); x.fillStyle = k.main; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.ini, "bold", 440, 230); x.fillText(k.ini, 300, 260); } },
  { name: "Stacked name", w: 1200, h: 600, paint: (x, k) => { const words = k.name.split(/\s+/); const first = words[0] ?? k.name, rest = words.slice(1).join(" "); x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = k.main; k.fit(first.toUpperCase(), "bold", 1120, 260); x.fillText(first.toUpperCase(), 600, 220); x.fillStyle = k.accent; x.fillRect(400, 370, 400, 14); x.fillStyle = k.main; k.fit(rest.toUpperCase() || k.codes, "normal", 1120, 80); x.fillText(rest.toUpperCase() || k.codes, 600, 470); } },
  { name: "Ring and name", w: 1600, h: 400, paint: (x, k) => { x.strokeStyle = k.accent; x.lineWidth = 26; x.beginPath(); x.arc(200, 200, 160, 0, Math.PI * 2); x.stroke(); x.fillStyle = k.main; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.ini, "bold", 220, 140); x.fillText(k.ini, 200, 208); x.textAlign = "left"; k.fit(k.name, "bold", 1180, 110); x.fillText(k.name, 400, 200); } },
  { name: "Underlined wordmark", w: 1400, h: 360, paint: (x, k) => { x.fillStyle = k.accent; x.fillRect(0, 0, 40, 360); x.fillStyle = k.main; x.textBaseline = "middle"; k.fit(k.name, "300", 1280, 140); x.fillText(k.name, 80, 150); x.fillStyle = k.main; k.fit(k.codes, "bold", 1280, 54); x.fillText(k.codes, 82, 280); } },
  { name: "Pill", w: 1600, h: 360, paint: (x, k) => { x.fillStyle = k.main; x.beginPath(); x.roundRect(20, 40, 1560, 280, 140); x.fill(); x.fillStyle = k.accent; x.beginPath(); x.arc(160, 180, 110, 0, Math.PI * 2); x.fill(); x.fillStyle = "#FFFFFF"; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.ini, "bold", 170, 110); x.fillText(k.ini, 160, 186); x.textAlign = "left"; k.fit(k.name, "bold", 1250, 110); x.fillText(k.name, 300, 186); } },
];
const LOGO_FONTS = ["Arial, sans-serif", "Georgia, serif", "\"Trebuchet MS\", sans-serif", "Verdana, sans-serif", "\"Times New Roman\", serif", "Tahoma, sans-serif"];

/** Logo options: the website's logo (first round), and five logos drawn from the organisation's name; each round (1, 2, 3 …) draws
 *  five new ones with other layouts, colours and fonts. */
// LOGO-QUESTIONS (owner 2026-12-28: "at time of creation of logo we ask these questions and create based on answers")
export interface LogoAnswers {
  name?: string; colours?: string[]; font?: string; style?: string;
  /** A published Studio image (its stored path) used as the logo's picture. */
  image?: string;
  /** What the admin wants, in their own words (the AI makes three logos from it). */
  brief?: string;
  // LOGO-WIZARD step 1 (owner 2026-12-28 spec): business information read from Website Settings; changing it here never changes Website Settings
  legalName?: string; tradingName?: string; initials?: string; industry?: string; description?: string; products?: string; audience?: string;
  tagline?: string; taglineMode?: "none" | "custom" | "ai";
  /** The symbol picked in the Image step (ready-made or drawn by the AI): every logo option uses it. */
  symbol?: { symbol: string; shape: string; svg?: string };
  /** LOGO-WIZARD step 2: the logo types to explore (several may be picked; "ai" = let the AI recommend). */
  types?: string[];
}
// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): the logo types and the drawn layouts that show each; display only, no configurable value.
export const LOGO_TYPES: Array<{ id: string; name: string; does: string; layouts: string[] }> = [
  { id: "wordmark", name: "Wordmark", does: "The business name only", layouts: ["Name wordmark", "Underlined wordmark", "Stacked name"] },
  { id: "lettermark", name: "Lettermark", does: "The initials", layouts: ["Initials badge", "Outlined square"] },
  { id: "combination", name: "Combination mark", does: "A symbol and the business name", layouts: ["Initials and name", "Ring and name", "Pill"] },
  { id: "emblem", name: "Emblem", does: "A crest or badge", layouts: ["Shield", "Banner"] },
  { id: "abstract", name: "Abstract", does: "A unique abstract symbol", layouts: ["Ring and name", "Outlined square"] },
  { id: "pictorial", name: "Pictorial", does: "A recognisable picture", layouts: ["Initials and name", "Ring and name"] },
  { id: "ai", name: "AI recommended", does: "Let the AI choose what suits you", layouts: [] },
];
/** Logo layouts drawn around a picture the admin uploaded under Image (it sits where the symbol would). */
// rule-policy: technical logo-questions 2026-12-28 owner (LOGO-QUESTIONS): the logo layouts drawn around the admin's own picture; display only, no configurable value.
type PicturePainter = { name: string; w: number; h: number; paint: (x: CanvasRenderingContext2D, k: { name: string; main: string; accent: string; img: ImageBitmap; fit: (t: string, weight: string, max: number, size: number) => void; put: (cx: number, cy: number, box: number) => void }) => void };
const PICTURE_LAYOUTS: PicturePainter[] = [
  { name: "Picture and name", w: 1600, h: 400, paint: (x, k) => { k.put(200, 200, 340); x.fillStyle = k.main; x.textBaseline = "middle"; k.fit(k.name, "bold", 1180, 110); x.fillText(k.name, 400, 200); } },
  { name: "Picture above name", w: 1200, h: 700, paint: (x, k) => { k.put(600, 250, 420); x.fillStyle = k.main; x.textAlign = "center"; x.textBaseline = "middle"; k.fit(k.name, "bold", 1120, 90); x.fillText(k.name, 600, 590); } },
  { name: "Picture in a circle", w: 1600, h: 400, paint: (x, k) => { x.fillStyle = k.accent; x.beginPath(); x.arc(200, 200, 180, 0, Math.PI * 2); x.fill(); x.fillStyle = "#FFFFFF"; x.beginPath(); x.arc(200, 200, 150, 0, Math.PI * 2); x.fill(); k.put(200, 200, 230); x.fillStyle = k.main; x.textBaseline = "middle"; k.fit(k.name, "bold", 1160, 110); x.fillText(k.name, 420, 200); } },
  { name: "Picture and name with a line", w: 1600, h: 420, paint: (x, k) => { k.put(190, 210, 320); x.fillStyle = k.accent; x.fillRect(380, 60, 12, 300); x.fillStyle = k.main; x.textBaseline = "middle"; k.fit(k.name, "bold", 1150, 100); x.fillText(k.name, 430, 210); } },
  { name: "Picture on a band", w: 1600, h: 400, paint: (x, k) => { x.fillStyle = k.main; x.fillRect(0, 0, 1600, 400); x.fillStyle = "#FFFFFF"; x.beginPath(); x.roundRect(40, 40, 320, 320, 40); x.fill(); k.put(200, 200, 280); x.fillStyle = "#FFFFFF"; x.textBaseline = "middle"; k.fit(k.name, "bold", 1160, 100); x.fillText(k.name, 410, 200); x.fillStyle = k.accent; x.fillRect(0, 370, 1600, 30); } },
];
/** The picture without its empty (transparent or white) edges, so it fills its place in the logo. */
async function trimmed(img: ImageBitmap): Promise<ImageBitmap> {
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
  const x = c.getContext("2d", { willReadFrequently: true })!; x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let l = c.width, t = c.height, r = -1, b = -1;
  for (let y = 0; y < c.height; y++) for (let px = 0; px < c.width; px++) {
    const k = (y * c.width + px) * 4;
    if (d[k + 3] > 16 && !(d[k] > 245 && d[k + 1] > 245 && d[k + 2] > 245)) { if (px < l) l = px; if (px > r) r = px; if (y < t) t = y; if (y > b) b = y; }
  }
  return r < l || b < t ? img : createImageBitmap(c, l, t, r - l + 1, b - t + 1);
}
async function bitmapOf(path: string): Promise<ImageBitmap | null> {
  try { const r = await fetch(await pictureUrl(path)); return await trimmed(await createImageBitmap(await r.blob())); } catch { return null; }
}
export const LOGO_STYLES: Record<string, string[]> = {
  "Any": [], "Initials": ["Initials badge", "Initials and name", "Outlined square"], "Shield": ["Shield"],
  "Name only": ["Name wordmark", "Underlined wordmark", "Stacked name"], "Name on a shape": ["Banner", "Pill", "Ring and name"],
};
export const LOGO_FONT_CHOICES = [{ name: "Clean (Arial)", css: "Arial, sans-serif" }, { name: "Classic (Georgia)", css: "Georgia, serif" }, { name: "Friendly (Trebuchet)", css: "\"Trebuchet MS\", sans-serif" },
  { name: "Wide (Verdana)", css: "Verdana, sans-serif" }, { name: "Formal (Times)", css: "\"Times New Roman\", serif" }, { name: "Compact (Tahoma)", css: "Tahoma, sans-serif" }];
export async function logoOptions(round = 1, ask: LogoAnswers = {}): Promise<PictureOption[]> {
  const b = await studioBrand();
  const out: PictureOption[] = [];
  const answered = Boolean(ask.colours?.length || ask.font || ask.image || ask.types?.length);
  if (b.logoSrc && !answered) { const src = b.logoSrc; out.push({ name: "Your website logo", preview: src, file: () => dataUrlToFile(src, "website-logo.png") }); }
  const name = ask.name?.trim() || b.name || "Organisation";
  const brandColours = [...b.logoColors, ...b.siteColors].filter((c, i, all) => all.indexOf(c) === i);
  const palette = ask.colours?.length ? ask.colours : [...brandColours, "#1F2A44", "#F26B21", "#0F766E", "#7C3AED", "#B91C1C", "#111827"];
  const fonts = ask.font ? [ask.font] : [...b.siteFonts.map((f) => `"${f}", Arial, sans-serif`), ...LOGO_FONTS];
  const byType = (ask.types ?? []).flatMap((t) => LOGO_TYPES.find((x) => x.id === t)?.layouts ?? []);
  const wanted = byType.length ? byType : LOGO_STYLES[ask.style ?? ""] ?? [];
  const layouts = wanted.length ? LAYOUTS.filter((l) => wanted.includes(l.name)) : LAYOUTS;
  const symbolTypes = ["combination", "emblem", "pictorial", "abstract", "ai"];
  const wantsPicture = !(ask.types ?? []).length || (ask.types ?? []).some((t) => symbolTypes.includes(t));
  const img = ask.image && wantsPicture ? await bitmapOf(ask.image) : null;
  if (img) {
    // the admin's own picture: five layouts around it, in the chosen colours and font
    for (let i = 0; i < 5; i++) {
      const n = (round - 1) * 5 + i, layout = PICTURE_LAYOUTS[n % PICTURE_LAYOUTS.length], cycle = Math.floor(n / PICTURE_LAYOUTS.length) + i;
      const main = palette[cycle % palette.length], accent = palette.length > 1 ? palette[(cycle + 1) % palette.length] : "#9CA3AF";
      const font = fonts[cycle % fonts.length];
      const c = document.createElement("canvas"); c.width = layout.w; c.height = layout.h;
      const x = c.getContext("2d")!;
      const fit = (t: string, weight: string, max: number, size: number) => { let sz = size; do { x.font = `${weight} ${sz}px ${font}`; sz -= 2; } while (x.measureText(t).width > max && sz > 10); };
      const put = (cx: number, cy: number, box: number) => { const r = Math.min(box / img.width, box / img.height); const w = img.width * r, h = img.height * r; x.drawImage(img, cx - w / 2, cy - h / 2, w, h); };
      layout.paint(x, { name, main, accent, img, fit, put });
      // the tagline under the name (in the picture layouts the name sits right of the picture, except "above")
      const tag = ask.taglineMode !== "none" ? ask.tagline?.trim() : "";
      if (tag) { x.save(); x.fillStyle = accent === "#FFFFFF" ? main : accent; x.textBaseline = "middle"; const above = layout.name === "Picture above name"; x.textAlign = above ? "center" : "left"; fit(tag, "normal", above ? 1000 : 1100, 44); x.fillStyle = layout.name === "Picture on a band" ? "#FFFFFF" : x.fillStyle; x.fillText(tag, above ? layout.w / 2 : layout.name === "Picture on a band" ? 410 : layout.name === "Picture in a circle" ? 420 : layout.name === "Picture and name with a line" ? 430 : 400, above ? 655 : layout.h / 2 + 85); x.restore(); }
      out.push({ name: layout.name, preview: c.toDataURL("image/png"), file: () => canvasFile(c, `${layout.name.toLowerCase().replace(/\s+/g, "-")}.png`) });
    }
    return out;
  }
  const codes = (ask.taglineMode !== "none" && ask.tagline?.trim()) || [b.rto && `RTO ${b.rto}`, b.cricos && `CRICOS ${b.cricos}`].filter(Boolean).join("  ·  ") || "Education and training";
  for (let i = 0; i < 5; i++) {
    const n = (round - 1) * 5 + i;
    const layout = layouts[n % layouts.length];
    const cycle = Math.floor(n / layouts.length) + (layouts.length < 5 ? i : 0);
    const main = palette[cycle % palette.length], accent = palette[(cycle + 1 + (i % 2)) % palette.length] === main ? palette[(cycle + 2) % palette.length] : palette[(cycle + 1 + (i % 2)) % palette.length];
    const font = fonts[(cycle + i) % fonts.length];
    const c = document.createElement("canvas"); c.width = layout.w; c.height = layout.h;
    const x = c.getContext("2d")!;
    const fit = (t: string, weight: string, max: number, size: number) => { let s = size; do { x.font = `${weight} ${s}px ${font}`; s -= 2; } while (x.measureText(t).width > max && s > 10); };
    layout.paint(x, { name, ini: ask.initials?.trim() || initials(name), codes, main, accent, font, fit });
    const preview = c.toDataURL("image/png");
    out.push({ name: layout.name, preview, file: () => canvasFile(c, `${layout.name.toLowerCase().replace(/\s+/g, "-")}.png`) });
  }
  return out;
}

/** A picture drawn with the mouse or a finger (for signatures), as a PNG. */
export const signatureFile = (c: HTMLCanvasElement) => canvasFile(c, "signature.png");
