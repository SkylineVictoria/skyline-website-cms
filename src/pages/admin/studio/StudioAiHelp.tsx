// STUDIO-AI-HELP (owner 2026-12-25): the "AI help" bar above every Document Studio editor. STUDIO-DESIGN (owner 2026-12-25) replaced its
// ready-made galleries with the AI Design Assistant (a drawer: questions, AI options on A4 pages, refinement, the design library); the bar
// keeps the signature pad and the one-click letterhead fill-in. Nothing is saved until the admin saves.
// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { logoOptions, signatureFile, type LogoAnswers, type PictureOption } from "@/lib/studioAi";
import { askDesigns, brandNow, contentFor, designKindOf, engineFont, logoSvgUrl, type DesignOption } from "@/lib/studioDesign";
import { paletteFrom, type LogoSpec } from "../../../../supabase/functions/_shared/studio-design";
import StudioDesignAssistant from "./StudioDesignAssistant";
import {
  byNumber, uploadPicture,
  type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

const CHIP = "rounded-full border border-background-300 bg-white px-3 py-1 text-xs text-foreground-700 hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50";

// LOGO-STARTERS (owner 2026-12-28: "Add default new logos here so user can select"): ready-made logos drawn in the browser from the
// organisation's name and colours (no AI call), five at a time; one click puts it in the working copy
// rule-policy: technical logo-starters 2026-12-28 owner (LOGO-STARTERS): ready-made logos to pick on the logo screen; display only, no configurable value.
function LogoStarters({ busy, chosen, onPick, ask }: { busy: boolean; chosen: string; onPick: (o: PictureOption, key: string) => void; ask?: LogoAnswers }) {
  const [round, setRound] = useState(1);
  const [list, setList] = useState<PictureOption[]>([]);
  const [loading, setLoading] = useState(true);
  const askKey = JSON.stringify(ask ?? {});
  useEffect(() => {
    let on = true; setLoading(true);
    void logoOptions(round, JSON.parse(askKey) as LogoAnswers).then((l) => { if (on) setList(l); }).catch(() => undefined).finally(() => { if (on) setLoading(false); });
    return () => { on = false; };
  }, [round, askKey]);
  return <div className="space-y-2" data-testid="studio-logo-starters">
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs font-semibold text-purple-900">{ask && (ask.colours?.length || ask.font || (ask.style && ask.style !== "Any")) ? "Logos made from your answers: pick one" : "Pick a ready-made logo"}</p>
      <button type="button" className="inline-flex items-center gap-1 rounded-md border border-purple-300 bg-white px-3 py-1.5 text-xs font-medium text-purple-800 hover:bg-purple-50 disabled:opacity-50" disabled={busy || loading} onClick={() => setRound((r) => r + 1)} data-testid="studio-logo-more">
        <i className={loading ? "ri-loader-4-line animate-spin" : "ri-refresh-line"} aria-hidden="true" />{loading ? "Drawing…" : "Get 5 new logos"}</button>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {list.map((o, i) => <button key={`${o.name}-${i}`} type="button" disabled={busy} onClick={() => onPick(o, `${round}-${i}`)} data-testid="studio-logo-starter"
        className={`flex flex-col items-center gap-1 rounded-md border bg-white p-2 text-xs hover:border-purple-500 disabled:opacity-50 ${chosen === `${round}-${i}` ? "border-purple-600 ring-2 ring-purple-200" : "border-background-200"}`}>
        <img src={o.preview} alt={o.name} className="h-16 w-full object-contain" />
        <span className="text-foreground-700">{chosen === `${round}-${i}` ? "✓ In use" : o.name}</span>
      </button>)}
    </div>
  </div>;
}

// LOGO-QUESTIONS (owner 2026-12-28: "ask chat bot with textbox what kind a logo to create"): the AI makes three logos from the admin's
// words in the chosen colours and font; the admin can ask again in the same box. Using one only fills the working copy.
// rule-policy: technical logo-questions 2026-12-28 owner (LOGO-QUESTIONS): AI logos from the admin's description; display only, no configurable value.
// LOGO-LOOKS (owner 2026-12-28 "aren't all 3 same"): each set of three uses three different looks, never the same one twice
const LOOKS: Array<{ wide: boolean; spec: Partial<LogoSpec> }> = [
  { wide: true, spec: { layout: "symbol_left", shape: "none", upper: false, spacing: 0, weight: 700, word: "heading", detail: "accent", mark: "primary" } },
  { wide: true, spec: { layout: "symbol_left", shape: "circle", upper: true, spacing: 0.04, weight: 700, word: "primary", detail: "accent", mark: "primary" } },
  { wide: true, spec: { layout: "split", shape: "none", upper: false, spacing: 0, weight: 700, word: "heading", detail: "accent", mark: "primary" } },
  { wide: false, spec: { layout: "symbol_above", shape: "none", upper: true, spacing: 0.05, weight: 700, word: "heading", detail: "accent", mark: "primary" } },
  { wide: true, spec: { layout: "symbol_left", shape: "rounded", upper: false, spacing: 0, weight: 600, word: "heading", detail: "accent", mark: "accent" } },
  { wide: false, spec: { layout: "emblem", shape: "shield", upper: false, spacing: 0, weight: 700, word: "primary", detail: "accent", mark: "primary" } },
];

function AiLogos({ ask, busy, value, onChange, onName, items, versions, onError, fallback }: { ask: LogoAnswers; busy: boolean; value: StudioContent; onChange: (c: StudioContent) => void; onName?: (n: string) => void; items: StudioItem[]; versions: StudioVersion[]; onError: (m: string) => void; fallback?: React.ReactNode }) {
  const [text, setText] = useState("");
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState("");
  const [options, setOptions] = useState<Array<DesignOption & { id: string }>>([]);
  const [used, setUsed] = useState("");
  const conv = useRef<string | null>(null);
  const round = useRef(0);
  const run = async (brief: string) => {
    if (!brief.trim()) return;
    setWorking(true); setFailed("");
    const before = options.map((o) => o.name);
    // what the admin typed about the shape of the logo is applied to every option, whatever the AI chose
    const wide = /full|fill|wide|horizontal|empty space|white ?space|bigger|larger|side by side|beside|one line/i.test(brief);
    const tall = !wide && /stack|vertical|above|centred|centered|badge|crest|emblem/i.test(brief);
    try {
      const b = await brandNow();
      const r = await askDesigns({ component: "logo", count: 3, brand: b.brand, palette: ask.colours?.length ? paletteFrom(ask.colours) : null, conversation: conv.current,
        answers: { Brief: brief.trim(), "Name on the logo": ask.name || b.brand.name, ...(ask.initials ? { Initials: ask.initials } : {}),
          ...(ask.types?.length ? { "Logo types": ask.types.join(", ") } : {}), ...(ask.taglineMode !== "none" && ask.tagline ? { Tagline: ask.tagline } : {}),
          ...(ask.industry ? { Industry: ask.industry } : {}), ...(ask.audience ? { Audience: ask.audience } : {}), ...([ask.description, ask.products].filter(Boolean).length ? { "What we do": [ask.description, ask.products].filter(Boolean).join(". ") } : {}), ...(ask.colours?.length ? { Colours: "Use the palette given (our brand colours)" } : {}), Font: engineFont(ask.font) }, instruction: `Only elegant, professional, balanced logos: a bold readable name, little letter spacing, no thin or tiny text, no clutter. Follow this request exactly, it comes before anything else: ${brief.trim()}${wide ? ". Use wide, horizontal layouts that fill the space (symbol beside the name, large text), no stacked layouts" : tall ? ". Use stacked layouts (symbol above the name)" : ""}${before.length ? `. Give 3 new ones, different from: ${before.join(", ")}` : ""}` });
      conv.current = r.conversation;
      // the admin's words and font are put on every option exactly
      // what the admin picked wins over what the AI chose: colours, font, symbol, words and tagline
      const sym = ask.symbol as { symbol: LogoSpec["symbol"]; shape: LogoSpec["shape"]; svg?: string } | undefined;
      const shapeOf = (l: LogoSpec["layout"]): LogoSpec["layout"] => (wide && ["symbol_above", "emblem", "badge", "monogram"].includes(l) ? "symbol_left" : tall && ["symbol_left", "split", "wordmark", "wordmark_rule"].includes(l) ? "symbol_above" : l);
      // only polished logos are shown: a long name is never squeezed into one thin line, letters are not spread wide,
      // the name is bold in the heading colour and the tagline in the accent colour
      const named = (ask.name || b.brand.name || "").replace(/\s*\|\s*/g, " ");
      const polish = (sp: LogoSpec): LogoSpec => {
        const layout = shapeOf(sp.layout === "split" || ((sp.layout === "wordmark" || sp.layout === "wordmark_rule") && named.length > 20) ? "symbol_left" : sp.layout);
        return { ...sp, layout, spacing: Math.min(sp.spacing, sp.upper ? 0.06 : 0.02), weight: sp.weight === 400 ? 600 : sp.weight, word: "heading", detail: "accent", mark: sp.mark === "background" ? "primary" : sp.mark };
      };
      // three clearly different looks every time (the AI's symbol, the admin's name, colours and font stay the same);
      // "Next 3" moves on to the next looks
      const pool = (wide ? LOOKS.filter((l) => l.wide) : tall ? LOOKS.filter((l) => !l.wide) : LOOKS);
      const start = (round.current++ * 3) % pool.length;
      setOptions(r.options.slice(0, 3).map((o, i) => {
        const look = pool[(start + i) % pool.length];
        const base = polish(o.spec as LogoSpec);
        const symbol = sym ? { symbol: sym.symbol, ...(sym.svg ? { svg: sym.svg } : {}) } : { symbol: base.symbol === "none" ? "initials" as const : base.symbol };
        return { ...o, ...(ask.colours?.length ? { palette: paletteFrom(ask.colours) } : {}),
          spec: { ...base, ...symbol, ...look.spec, ...(ask.name ? { text: ask.name } : {}), tagline: ask.taglineMode !== "none" && ask.tagline ? ask.tagline : base.tagline, ...(ask.font ? { font: engineFont(ask.font) as LogoSpec["font"] } : {}) } };
      }));
    } catch (e) { setFailed(e instanceof Error ? e.message : "The AI could not make logos just now."); } finally { setWorking(false); }
  };
  const first = useRef(false);
  // AI help by default: three logos from the wizard's answers as soon as the step opens (the box asks for more)
  useEffect(() => { if (!first.current && (ask.brief?.trim() || ask.name)) { first.current = true; void run(ask.brief?.trim() || "A professional logo built from my answers (name, colours, font, picture and tagline)"); } });
  const use = async (d: DesignOption & { id: string }) => {
    setWorking(true);
    try { const b = await brandNow(); const r = await contentFor("logo", d, value, { brand: b.brand, items, versions, catalogue: [] }); onChange(r.content); onName?.(d.name); setUsed(d.id); }
    catch (e) { onError(e instanceof Error ? e.message : "The logo could not be used."); } finally { setWorking(false); }
  };
  const auto = "A professional logo built from my answers (name, colours, font, picture and tagline)";
  const grid = "grid grid-cols-2 gap-2 sm:grid-cols-3";
  // owner 2026-12-28 "dont show screen with half info ready": only the loader until the first 3 logos are drawn
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): a wizard step shows only a loader until its AI suggestions are ready; display only, no configurable value.
  if (working && !options.length && !failed) return <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 text-sm text-foreground-600" role="status" data-testid="studio-ai-logos">
    <i className="ri-loader-4-line animate-spin text-2xl text-purple-700" aria-hidden="true" />The AI is designing 3 logos from your answers…</div>;
  return <div className="space-y-3" data-testid="studio-ai-logos">
    {options.length ? <div className={grid}>{options.map((o) => <button key={o.id} type="button" disabled={busy || working} onClick={() => void use(o)} data-testid="studio-ai-logo"
      className={`flex flex-col items-center gap-1 rounded-md border bg-white p-2 text-xs hover:border-purple-500 disabled:opacity-50 ${used === o.id ? "border-purple-600 ring-2 ring-purple-200" : "border-background-200"}`}>
      <img src={logoSvgUrl(o.spec as LogoSpec, o.palette)} alt={o.name} className="h-28 w-full object-contain" /><span className="text-foreground-700">{used === o.id ? "✓ In use" : o.name}</span></button>)}</div>
      : failed && fallback ? fallback : null}
    {failed ? <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">{failed}{fallback ? " These are drawn from your answers instead." : ""}</p> : null}
    {/* // rule-policy: technical logo-questions 2026-12-28 owner (LOGO-QUESTIONS): logos from the wizard's answers and the admin's words; display only, no configurable value. */}
    <div className="flex gap-2">
      <input className="block min-w-0 flex-1 rounded-md border border-purple-200 bg-white px-3 py-2 text-sm" maxLength={400} value={text} placeholder="Want something else? e.g. more modern, a shield, bolder letters" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !working && !busy) void run(text.trim() || auto); }} data-testid="studio-ai-logo-text" />
      <button type="button" className="rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50" disabled={busy || working} onClick={() => void run(text.trim() || auto)} data-testid="studio-ai-logo-ask">
        {working ? <><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Designing…</> : options.length ? "Next 3" : "Make 3"}</button>
    </div>
  </div>;
}

function SignaturePad({ onDone, busy }: { onDone: (c: HTMLCanvasElement) => void; busy: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const down = useRef(false);
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => { const r = e.currentTarget.getBoundingClientRect(); return [(e.clientX - r.left) * (e.currentTarget.width / r.width), (e.clientY - r.top) * (e.currentTarget.height / r.height)] as const; };
  return <div className="space-y-2">
    <canvas ref={ref} width={900} height={260} className="h-32 w-full touch-none rounded-md border border-dashed border-background-400 bg-white" aria-label="Draw the signature here" data-testid="studio-signature-pad"
      onPointerDown={(e) => { down.current = true; const x = e.currentTarget.getContext("2d")!; const [px, py] = at(e); x.lineWidth = 5; x.lineCap = "round"; x.strokeStyle = "#111827"; x.beginPath(); x.moveTo(px, py); }}
      onPointerMove={(e) => { if (!down.current) return; const x = e.currentTarget.getContext("2d")!; const [px, py] = at(e); x.lineTo(px, py); x.stroke(); setDrawn(true); }}
      onPointerUp={() => { down.current = false; }} onPointerLeave={() => { down.current = false; }} />
    <div className="flex gap-2">
      <button type="button" className={CHIP} disabled={!drawn || busy} onClick={() => ref.current && onDone(ref.current)}>{busy ? "Saving…" : "Use this signature"}</button>
      <button type="button" className={CHIP} disabled={!drawn || busy} onClick={() => { const c = ref.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); setDrawn(false); }}>Clear</button>
    </div>
  </div>;
}

export default function StudioAiHelp({ itemId, kind, value, onChange, items, versions, onError, onName, logoAsk }: {
  itemId?: string; kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[];
  onError: (m: string) => void; onName?: (name: string) => void; logoAsk?: LogoAnswers;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [chosen, setChosen] = useState("");
  const designs = designKindOf(kind) !== null;

  const pickPicture = async (make: () => Promise<File>, name: string) => {
    setBusy(true);
    try { onChange({ ...value, file: await uploadPicture(await make()) }); onName?.(name); return true; } catch (e) { onError(e instanceof Error ? e.message : "The picture could not be used."); return false; } finally { setBusy(false); }
  };
  // A letterhead from the default (else the latest) published logo, header, footer, colours, font and page layout, in one click.
  const latest = (k: StudioKind): Ref | undefined => {
    // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
    // STUDIO-RELATIONS: the default of the kind first
    for (const i of items.filter((x) => x.kind === k && x.status === "active").sort((a, b) => Number(Boolean(b.is_default)) - Number(Boolean(a.is_default)))) {
      const v = versions.filter((x) => x.item_id === i.id && x.state === "published").sort(byNumber)[0];
      if (v) return { item: i.id, version: v.id };
    }
    return undefined;
  };
  const autoLetterhead = () => {
    const next: StudioContent = { ...value };
    const set = (key: "logo" | "header" | "footer" | "colours" | "font", r?: Ref) => { if (r) (next as Record<string, unknown>)[key] = r; };
    set("logo", latest("logo")); set("header", latest("header")); set("footer", latest("footer")); set("colours", latest("brand_colour")); set("font", latest("font"));
    const layout = latest("page_layout");
    const page = layout ? versions.find((v) => v.id === layout.version)?.content.page : undefined;
    if (page) next.page = page;
    if (!next.logo && !next.header && !next.footer) { setNote("Publish a logo, a header or a footer first (Component library), then this fills them in."); return; }
    onChange(next); onName?.("Standard letterhead");
  };

  if (!designs && kind !== "signature") return null;
  return <section className="rounded-lg border border-purple-200 bg-purple-50/60 p-3" data-testid="studio-ai-help">
    {/* in the wizard: one list of logos made from the answers (the AI's, else drawn here), one box to ask for others */}
    {kind === "logo" && logoAsk ? <AiLogos ask={logoAsk} busy={busy} value={value} onChange={onChange} onName={onName} items={items} versions={versions} onError={onError}
      fallback={<LogoStarters ask={logoAsk} busy={busy} chosen={chosen} onPick={(o, key) => { void pickPicture(o.file, o.name).then((ok) => { if (ok) setChosen(key); }); }} />} /> : null}
    {kind === "logo" && !logoAsk ? <LogoStarters ask={logoAsk} busy={busy} chosen={chosen} onPick={(o, key) => { void pickPicture(o.file, o.name).then((ok) => { if (ok) setChosen(key); }); }} /> : null}
    {kind === "logo" && !logoAsk ? <div className="mt-3 border-t border-purple-200 pt-3"><AiLogos ask={{}} busy={busy} value={value} onChange={onChange} onName={onName} items={items} versions={versions} onError={onError} /></div> : null}
    <div className={`flex flex-wrap items-center gap-2 ${kind === "logo" ? "hidden" : ""}`}>
      {/* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */}
      {designs ? <button type="button" className="inline-flex items-center gap-2 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800" onClick={() => setOpen(true)} data-testid="studio-design-open" aria-label={kind === "logo" ? "Design my own logo with AI" : "Design with AI"}>
        <i className="ri-sparkling-2-line" aria-hidden="true" />{kind === "logo" ? "Design my own logo with AI" : "Design with AI"}</button> : null}
      {designs ? <span className="min-w-0 flex-1 text-xs text-purple-900">{kind === "logo"
        // rule-policy: technical logo-starters 2026-12-28 owner (LOGO-STARTERS): ready-made logos and the AI logo button on the logo screen; display only, no configurable value.
        ? "None of these right? Tell the AI what you have in mind, for example \u201ca shield with a book, navy and orange\u201d, and it draws 3 logos for you. Nothing changes until you pick one."
        : "Tell the AI what you want and pick one of the options it makes. Nothing is published until you press Save and publish."}</span> : null}
      {kind === "letterhead" ? <button type="button" className={CHIP} onClick={autoLetterhead} data-testid="studio-ai-letterhead">Fill in the default logo, header, footer, colours, font and page layout</button> : null}
    </div>
    {note ? <p className="mt-2 text-xs text-purple-900">{note}</p> : null}
    {kind === "signature" ? <div className="mt-2 space-y-2"><p className="text-xs text-purple-900">Draw the signature below with the mouse or a finger, or upload a picture of it underneath.</p>
      <SignaturePad busy={busy} onDone={(c) => void pickPicture(() => signatureFile(c), "Signature")} /></div> : null}
    {/* on the page body: the item drawer's own transform would otherwise squeeze it */}
    {open ? createPortal(<StudioDesignAssistant itemId={itemId} kind={kind} value={value} onChange={onChange} items={items} versions={versions} onClose={() => setOpen(false)} onName={onName} onError={onError} />, document.body) : null}
  </section>;
}
