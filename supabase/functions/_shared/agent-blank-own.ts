// MULTI-TENANT (owner 2026-12-31): the agency documents (F04, F05, P06) of an organisation other than the first. The neutral files name nobody
// (scripts/multi-tenant/neutral-blanks.mjs); when one is installed, the organisation's own name, numbers, address and logo are printed where they
// belong. The clauses are the shipped ones: an organisation reads them, and changes what differs, before it uses them.
// Runtime-neutral (Deno function and the offline tests), loaded lazily with the PDF engine.
import { beginText, endText, popGraphicsState, pushGraphicsState, rgb, setFillingRgbColor, setFontAndSize, setCharacterSqueeze, setTextMatrix, setWordSpacing, showText, StandardFonts, type PDFDocument, type PDFFont } from "pdf-lib";
import { BLANK_LINES } from "./agent-blank-lines.ts";
import type { OnboardingDoc } from "./agent-onboarding.ts";

export interface OwnDetails { name: string; short: string; legal: string; abn: string; rto: string; cricos: string; address: string; email: string; phone: string; website: string; color: string; logo: Uint8Array | null }

const STATES: Record<string, string> = { NSW: "the State of New South Wales", VIC: "the State of Victoria", QLD: "the State of Queensland", SA: "the State of South Australia", WA: "the State of Western Australia", TAS: "the State of Tasmania", ACT: "the Australian Capital Territory", NT: "the Northern Territory" };
export const stateOf = (address: string): string => STATES[/\b(NSW|VIC|QLD|SA|WA|TAS|ACT|NT)\b,?\s*\d{4}\b/i.exec(address)?.[1].toUpperCase() ?? ""] ?? "";

/** What Website Settings must hold before a document can carry the organisation's name; empty = nothing missing. */
export function missingOwnDetails(doc: OnboardingDoc, d: OwnDetails): string[] {
  const need: Array<[string, string]> = [["the organisation's name", d.name], ["the address with its state and postcode", stateOf(d.address)], ["the RTO number", d.rto], ["the CRICOS code", d.cricos], ["the email", d.email], ["the phone number", d.phone]];
  if (doc === "agreement") need.push(["the legal name", d.legal], ["the ABN", d.abn]);
  return need.filter(([, v]) => !v.trim()).map(([label]) => label);
}

/** The words of a line with the organisation's details in them. */
export function ownWords(words: string, d: OwnDetails): string {
  const cut = d.address.lastIndexOf(","), legal = d.legal || d.name;
  const abn = d.abn.replace(/\D/g, ""), values: Record<string, string> = {
    name: d.name, NAME: d.name.toUpperCase(), short: d.short || d.name, legal, abn: abn.length === 11 ? abn.replace(/(\d{2})(\d{3})(\d{3})(\d{3})/, "$1 $2 $3 $4") : d.abn, rto: d.rto, cricos: d.cricos,
    trading: legal.toLowerCase().includes(d.name.toLowerCase()) ? legal : `${legal} T/A ${d.name}`,
    address: d.address, address1: cut > 0 ? d.address.slice(0, cut).trim() : d.address, address2: cut > 0 ? d.address.slice(cut + 1).trim() : "", state: stateOf(d.address), email: d.email, phone: d.phone, website: d.website,
  };
  return words.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "").replace(/(\([^()]+\)) \1/g, "$1");
}

const latin = (t: string) => t.normalize("NFKC").replace(/[^\x20-\x7e\xa0-\xff\u2018\u2019\u201c\u201d\u2013\u2014\u2022\u2026]/g, "");

export async function printOwnDetails(pdf: PDFDocument, doc: OnboardingDoc, d: OwnDetails): Promise<void> {
  const fonts: PDFFont[] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  let logo = null;
  if (d.logo?.length) { try { logo = d.logo[0] === 0x89 ? await pdf.embedPng(d.logo) : d.logo[0] === 0xff ? await pdf.embedJpg(d.logo) : null; } catch { /* the name is printed instead */ } }
  const black = rgb(0, 0, 0), brand = /^#[0-9a-f]{6}$/i.test(d.color) ? rgb(...([1, 3, 5].map((i) => parseInt(d.color.slice(i, i + 2), 16) / 255) as [number, number, number])) : black;
  pdf.getPages().forEach((page, index) => {
    const keys = fonts.map((f) => page.node.newFontDictionary(f.name, f.ref));
    const put = (words: string, x: number, y: number, room: number, size: number, bold: number, as: number, color = black) => {
      const t = latin(words); if (!t.trim()) return;
      // the shipped files are set in a narrower typeface: a little smaller, then as small as it must be, then drawn narrower
      let s = size * 0.94; const width = () => fonts[bold].widthOfTextAtSize(t, s);
      while (width() > room && s > size * 0.8) s -= 0.1;
      const w = width(), narrow = w > room ? room / w : 1, gaps = t.split(" ").length - 1, spare = room - w * narrow;
      const spread = as === 1 && gaps && w > room * 0.82 && narrow === 1 ? spare / gaps : 0;
      page.pushOperators(pushGraphicsState(), setFillingRgbColor(color.red, color.green, color.blue), beginText(), setFontAndSize(keys[bold], s), setWordSpacing(spread), setCharacterSqueeze(narrow * 100),
        setTextMatrix(1, 0, 0, 1, as === 2 ? x + spare : as === 3 ? x + spare / 2 : x, y), showText(fonts[bold].encodeText(t)), endText(), popGraphicsState());
    };
    // the line under the letterhead is whole again where the first organisation's badge hung
    page.drawLine({ start: { x: 36, y: 758.5 }, end: { x: 164, y: 758.5 }, thickness: 0.7, color: rgb(0.651, 0.651, 0.651) });
    if (logo) { const k = Math.min(230 / logo.width, 56 / logo.height); page.drawImage(logo, { x: 40, y: 764 + (56 - logo.height * k) / 2, width: logo.width * k, height: logo.height * k }); }
    else put(d.name, 40, 782, 330, 19, 1, 0, brand);
    for (const [at, x, y, room, size, bold, as, words] of BLANK_LINES[doc]) if (at === index + 1) put(ownWords(words, d), x, y, room, size, bold, as);
  });
}
