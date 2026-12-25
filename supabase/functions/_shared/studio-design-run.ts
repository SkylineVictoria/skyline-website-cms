// STUDIO-DESIGN: one request to the AI Design Assistant (document-signing action studio_design). Checks the request, asks the AI for
// structured options (one retry when the answer cannot be read), checks every option, and keeps the round in the design library.
// Nothing here is a Studio component: "Use" in the browser puts a chosen candidate into a Studio draft.
// Runtime-neutral: document-signing (Deno) and the offline tests (Node) load it.
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): how an AI design request is checked and kept; no configurable value.
import {
  DESIGN_KINDS, KIND_OF, MAX_OPTIONS, MIN_OPTIONS, designPrompt, fixPalette, paletteFrom, readDesignAnswer,
  type DesignKind, type DesignOption, type Palette, type PublicBrand,
} from "./studio-design.ts";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** The organisation's public details only (anything else in the request is dropped). */
export function publicBrand(v: unknown): PublicBrand {
  const b = (v ?? {}) as Record<string, unknown>;
  return {
    name: str(b.name, 120), legalName: str(b.legalName, 160), rto: str(b.rto, 12), cricos: str(b.cricos, 12), abn: str(b.abn, 20),
    address: str(b.address, 200), phone: str(b.phone, 40), email: str(b.email, 120), website: str(b.website, 120),
  };
}
/** The admin's answers: short text values under short keys (at most 20). */
export function cleanAnswers(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 20)
    .map(([k, x]) => { const key = k.replace(/[^\w ]/g, "").slice(0, 40); return [key, typeof x === "string" ? x.slice(0, key === "Brief" ? 1500 : 400) : ""]; }).filter(([k, x]) => k && x));
}

export type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
/** A picture of a design idea the admin uploaded: a PNG / JPEG / WebP data address under about 4 MB, else nothing. */
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): one design-idea picture per request, PNG / JPEG / WebP, at most about 4 MB; no configurable value.
export function ideaPicture(v: unknown): string | null {
  return typeof v === "string" && v.length < 5_600_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : null;
}
/** The conversation so far: at most 12 short turns, plain text. */
export function cleanChat(v: unknown): Array<{ role: "admin" | "designer"; text: string }> {
  if (!Array.isArray(v)) return [];
  return v.slice(-12).flatMap((m) => {
    const x = (m ?? {}) as Record<string, unknown>;
    const text = str(x.text, 600).replace(/[<>]/g, "");
    return text && (x.role === "admin" || x.role === "designer") ? [{ role: x.role, text }] : [];
  });
}
export async function runStudioDesign(body: Record<string, unknown>, ask: (prompt: string, pictures: string[]) => Promise<string>, who: { provider: string; model: string }, rpc: Rpc) {
  const component = str(body.component, 40);
  const kind = (DESIGN_KINDS as readonly unknown[]).includes(body.design_kind) ? body.design_kind as DesignKind : KIND_OF[component];
  if (!kind) throw new Error("Choose what to design.");
  const brand = publicBrand(body.brand);
  const given = body.palette && typeof body.palette === "object" ? fixPalette(body.palette as Record<string, unknown>) : null;
  const base: Palette = given ?? paletteFrom([]);
  const previous = body.previous && typeof body.previous === "object" ? body.previous as DesignOption : null;
  const count = Math.min(MAX_OPTIONS, Math.max(MIN_OPTIONS, Number(body.count) || MIN_OPTIONS));
  const request = {
    kind, component: component || kind, answers: cleanAnswers(body.answers), instruction: str(body.instruction, 600), count, brand,
    palette: given, previous: previous ? { name: str(previous.name, 40), why: "", palette: fixPalette((previous.palette ?? {}) as Record<string, unknown>, base), spec: previous.spec ?? {} } : null,
    // Approved wording to start from: only a component's own text (never a person's record); capped.
    existing: str(body.existing, 6000),
    chat: cleanChat(body.chat), picture: false,
  };
  const picture = ideaPicture(body.picture);
  request.picture = !!picture;
  const prompt = designPrompt(request);
  let options: DesignOption[] = [], reply = "";
  for (let tries = 0; tries < 2 && options.length < MIN_OPTIONS; tries++) {
    const got = readDesignAnswer(await ask(prompt, picture ? [picture] : []), kind, brand, base);
    if (got.options.length > options.length) { options = got.options; reply = got.reply; }
  }
  if (!options.length) throw new Error("The AI did not return usable designs. Try again, or pick a design from your library.");
  const kept = await rpc("studio_design", {
    p_action: "keep",
    p_args: {
      conversation: typeof body.conversation === "string" && /^[0-9a-f-]{36}$/i.test(body.conversation) ? body.conversation : null,
      design_kind: kind, component_kind: component || kind, answers: picture ? { ...request.answers, "Design idea": "a picture was attached (not kept)" } : request.answers, instruction: request.instruction, source: "ai",
      provider: who.provider, model: who.model, based_on: typeof body.based_on === "string" && /^[0-9a-f-]{36}$/i.test(body.based_on) ? body.based_on : null,
      options: options.map((o) => ({ name: o.name, why: o.why, palette: o.palette, spec: o.spec })),
    },
  }) as { conversation: string; round: number; ids: string[] };
  // the exact text the AI was given (public details and the admin's own words only), shown to the admin
  return { conversation: kept.conversation, round: kept.round, reply, prompt, options: options.map((o, i) => ({ id: kept.ids[i], ...o })), provider: who.provider, model: who.model };
}
