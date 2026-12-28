// LOGO-STEPS (owner 2026-12-28: "better Color a Font selection and image also plz and provide AI default help everywhere"): the logo
// wizard's Brand colours, Font and Image steps. Each step shows what is uploaded, ready-made suggestions, an "Ask the AI" box and a way to
// make a new one; picking only uses it for this logo, and "Save under ..." keeps it as its own item (sent for approval).
// rule-policy: technical logo-steps 2026-12-28 owner (LOGO-STEPS): brand colours, font and image steps of the logo wizard; display and steps the server enforces, no configurable value.
import { useEffect, useRef, useState } from "react";
import { initials, type LogoAnswers } from "@/lib/studioAi";
import { askDesigns, brandNow, engineFont, logoPng, logoSvgUrl } from "@/lib/studioDesign";
import { uploadPicture, type StudioContent, type StudioKind } from "@/lib/studioApi";
import { LOGO_SYMBOLS, onFill, paletteFrom, renderLogoSvg, type FontSpec, type LogoSpec } from "../../../../supabase/functions/_shared/studio-design";

export type SavePart = (kind: StudioKind, name: string, content: StudioContent, after: () => void) => Promise<void>;
type ColourSet = { name: string; colours: string[] };
type FontChoice = { name: string; css: string };

// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
const CARD = (on: boolean) => `flex flex-col overflow-hidden rounded-lg border bg-white text-left text-xs transition hover:border-primary-500 disabled:opacity-50 ${on ? "border-primary-600 ring-2 ring-primary-200" : "border-background-200"}`;
const HEAD = "text-xs font-semibold uppercase tracking-wide text-foreground-500";
const GRID = "grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4";
const SMALL = "rounded-md border border-background-300 bg-white px-3 py-1.5 text-xs font-medium text-foreground-800 hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50";
const ROLE_NAMES = ["Primary", "Secondary", "Accent", "Extra 1", "Extra 2", "Extra 3"];
const same = (a?: string[], b?: string[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
const cssOf = (family: string) => `"${family}", ${/Georgia|Merriweather|Garamond|Times|Palatino/.test(family) ? "Georgia, serif" : "Arial, sans-serif"}`;

/** One line under the cards: type to ask the AI for others (empty = from the business details). */
function AskAi({ label, placeholder, busy, onAsk, testId, fallback, again }: { label: string; placeholder: string; busy: boolean; onAsk: (text: string) => void; testId: string; fallback: string; again?: boolean }) {
  const [text, setText] = useState("");
  return <div className="flex gap-2" data-testid={testId}>
    {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
    <input className="block min-w-0 flex-1 rounded-md border border-purple-200 bg-white px-3 py-2 text-sm" value={text} maxLength={300} placeholder={placeholder} aria-label={label} onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && !busy) onAsk(text.trim() || fallback); }} />
    <button type="button" className="inline-flex items-center gap-1 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50" disabled={busy} onClick={() => onAsk(text.trim() || fallback)}>
      {busy ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" />Thinking…</> : <><i className="ri-sparkling-2-line" aria-hidden="true" />{again ? "Next 3" : "Suggest 3"}</>}</button>
  </div>;
}
// owner 2026-12-28 "dont show screen with half info ready": a step shows nothing but this until its AI suggestions are in
// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): a wizard step shows only a loader until its AI suggestions are ready; display only, no configurable value.
const Preparing = ({ what, testId }: { what: string; testId: string }) => <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 text-sm text-foreground-600" data-testid={testId} role="status">
  <i className="ri-loader-4-line animate-spin text-2xl text-purple-700" aria-hidden="true" />The AI is choosing {what} for you…</div>;

export function ColourStep({ ask, setAsk, sets, save, adding }: { ask: LogoAnswers; setAsk: (p: Partial<LogoAnswers>) => void; sets: ColourSet[]; save: SavePart; adding: string }) {
  const [ai, setAi] = useState<ColourSet[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [name, setName] = useState("Logo colours");
  const askAi = async (text: string) => {
    setBusy(true); setFailed("");
    try {
      const b = await brandNow();
      const r = await askDesigns({ component: "brand_colour", count: 3, brand: b.brand, palette: null, answers: { Mood: text }, instruction: ai.length ? `${text}. Give 3 new ones, different from: ${ai.map((x) => x.name).join(", ")}` : text });
      setAi(r.options.map((o) => ({ name: o.name, colours: [o.palette.primary, o.palette.secondary, o.palette.accent, o.palette.heading].filter((h, i, all) => h && all.indexOf(h) === i) })));
    } catch (e) { setFailed(e instanceof Error ? e.message : "The AI could not suggest colours just now."); } finally { setBusy(false); }
  };
  const uploaded = sets.some((s) => same(s.colours, ask.colours));
  const card = (s: ColourSet, k: string) => <button key={k} type="button" className={CARD(same(ask.colours, s.colours))} onClick={() => setAsk({ colours: s.colours })} data-testid="logo-ask-colours">
    <span className="flex h-12 w-full">{s.colours.slice(0, 6).map((h, i) => <span key={`${h}${i}`} className="flex-1" style={{ background: h }} title={h} />)}</span>
    <span className="truncate px-2 py-1.5 font-medium text-foreground-800">{same(ask.colours, s.colours) ? "✓ " : ""}{s.name}</span></button>;
  // AI help by default: three suggestions as soon as the step opens; click one, or type to ask for others
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; void askAi(`Colours that suit ${[ask.industry, ask.audience && `for ${ask.audience}`].filter(Boolean).join(" ") || "this business"}`); } });
  if (busy && !ai.length && !failed) return <Preparing what="3 colour sets" testId="logo-step-colours" />;
  return <div className="space-y-4" data-testid="logo-step-colours">
    <p className="text-sm text-foreground-700">Click the colours for the logo.</p>
    <div className={GRID}>{ai.map((s, i) => card(s, `a-${i}`))}{sets.map((s) => card(s, `u-${s.name}`))}</div>
    <AskAi label="Ask the AI for other colours" placeholder="Want something else? e.g. calm, navy and gold" busy={busy} onAsk={(t) => void askAi(t)} testId="logo-ai-colours" again={ai.length > 0} fallback={`Colours that suit ${[ask.industry, ask.audience && `for ${ask.audience}`].filter(Boolean).join(" ") || "this business"}`} />
    {failed ? <p className="rounded bg-red-50 p-2 text-xs text-red-900">{failed}</p> : null}
  </div>;
}

export function FontStep({ ask, setAsk, fonts, save, adding }: { ask: LogoAnswers; setAsk: (p: Partial<LogoAnswers>) => void; fonts: FontChoice[]; save: SavePart; adding: string }) {
  const [ai, setAi] = useState<FontChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const sample = ask.name?.trim() || "Your organisation";
  // the fonts are shown in the colours picked on the previous step (the name on the main colour, the accent as a line)
  const pal = paletteFrom(ask.colours?.length ? ask.colours : ["#1F2A44", "#F26B21"]);
  const askAi = async (text: string) => {
    setBusy(true); setFailed("");
    try {
      const b = await brandNow();
      const r = await askDesigns({ component: "font", count: 3, brand: b.brand, palette: null, answers: { Style: text }, instruction: ai.length ? `${text}. Give 3 new ones, different from: ${ai.map((x) => x.name).join(", ")}` : text });
      setAi(r.options.map((o) => { const f = (o.spec as FontSpec).family; return { name: `${f} (${o.name})`, css: cssOf(f) }; }));
    } catch (e) { setFailed(e instanceof Error ? e.message : "The AI could not suggest fonts just now."); } finally { setBusy(false); }
  };
  const card = (f: FontChoice, k: string) => <button key={k} type="button" className={CARD(ask.font === f.css)} onClick={() => setAsk({ font: f.css })} data-testid="logo-ask-font">
    <span className="flex h-16 flex-col justify-center gap-1 px-3" style={{ background: pal.primary }}>
      <span className="text-base font-bold leading-tight" style={{ fontFamily: f.css, color: onFill(pal.primary, pal) }}>{sample}</span>
      <span className="h-0.5 w-10 rounded" style={{ background: pal.accent }} /></span>
    <span className="truncate border-t border-background-100 px-2 py-1.5 font-medium text-foreground-700">{ask.font === f.css ? "✓ " : ""}{f.name}</span></button>;
  const uploaded = fonts.some((f) => f.css === ask.font);
  const family = /^"([^"]+)"/.exec(ask.font ?? "")?.[1] ?? "";
  // AI help by default: three suggestions as soon as the step opens; click one, or type to ask for others
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; void askAi(`A font that suits ${[ask.industry, ask.audience && `for ${ask.audience}`].filter(Boolean).join(" ") || "this business"}`); } });
  if (busy && !ai.length && !failed) return <Preparing what="3 fonts" testId="logo-step-font" />;
  return <div className="space-y-4" data-testid="logo-step-font">
    <p className="text-sm text-foreground-700">Click the font for the logo's name.</p>
    <div className={GRID}>{ai.map((f, i) => card(f, `a-${i}`))}{fonts.map((f) => card(f, `u-${f.name}`))}</div>
    <AskAi label="Ask the AI for other fonts" placeholder="Want something else? e.g. modern, formal" busy={busy} onAsk={(t) => void askAi(t)} testId="logo-ai-font" again={ai.length > 0} fallback={`A font that suits ${[ask.industry, ask.audience && `for ${ask.audience}`].filter(Boolean).join(" ") || "this business"}`} />
    {failed ? <p className="rounded bg-red-50 p-2 text-xs text-red-900">{failed}</p> : null}
  </div>;
}

// ready-made symbols drawn by the logo engine (no AI): a symbol in a shape, in the logo's colours
const SYMBOLS = LOGO_SYMBOLS.filter((s) => !["none", "custom", "initials"].includes(s));
const symbolSpec = (symbol: LogoSpec["symbol"], shape: LogoSpec["shape"], svg?: string): LogoSpec => ({ layout: "monogram", symbol, shape, font: "Arial", weight: 700, upper: false, spacing: 0, text: "", tagline: "", mark: "primary", word: "heading", detail: "accent", ...(svg ? { svg } : {}) });

// the symbol alone, cropped to its own square so it shows full size on the card (the words area of the layout is left out)
const symbolUrl = (spec: LogoSpec, p: ReturnType<typeof paletteFrom>) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderLogoSvg({ ...spec, layout: "symbol_above" }, p).svg.replace(/width="\d+" height="\d+" viewBox="[^"]*"/, 'width="150" height="150" viewBox="225 15 150 150"'))}`;
export function ImageStep({ ask, setAsk, images, thumbs, onThumb, save, adding }: {
  ask: LogoAnswers; setAsk: (p: Partial<LogoAnswers>) => void; images: Array<{ name: string; path: string }>; thumbs: Record<string, string>; onThumb: (path: string, url: string) => void; save: SavePart; adding: string;
}) {
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState("");
  const [ai, setAi] = useState<Array<{ name: string; spec: LogoSpec }>>([]);
  const [chosen, setChosen] = useState("");
  const [saved, setSaved] = useState("");
  const [picked, setPicked] = useState<{ file: NonNullable<StudioContent["file"]>; name: string } | null>(null);
  const palette = paletteFrom(ask.colours?.length ? ask.colours : ["#1F2A44", "#F26B21"]);
  // a monogram always shows initials: symbol pictures are drawn as a symbol without words
  const drawn = (s: LogoSpec): LogoSpec => ({ ...s, layout: "symbol_above" });
  const pickPicture = async (key: string, name: string, spec: LogoSpec) => {
    setBusy(key); setFailed("");
    try {
      const file = await uploadPicture(await logoPng(drawn(spec), palette, name));
      onThumb(file.path, symbolUrl(spec, palette));
      setAsk({ image: file.path, symbol: { symbol: spec.symbol, shape: spec.shape, ...(spec.svg ? { svg: spec.svg } : {}) } }); setPicked({ file, name }); setChosen(key);
    } catch (e) { setFailed(e instanceof Error ? e.message : "The picture could not be used."); } finally { setBusy(""); }
  };
  const askAi = async (text: string) => {
    setBusy("ai"); setFailed("");
    try {
      const b = await brandNow();
      const r = await askDesigns({ component: "logo", count: 3, brand: b.brand, palette, answers: { Brief: `Only a symbol, no words: ${text}`, "Symbol idea": text }, instruction: `Draw only the symbol (a custom symbol), no words: ${text}${ai.length ? `. Give 3 new ones, different from: ${ai.map((x) => x.name).join(", ")}` : ""}` });
      setAi(r.options.map((o) => { const s = o.spec as LogoSpec; return { name: o.name, spec: symbolSpec(s.symbol, s.symbol === "custom" ? "none" : s.shape, s.svg) }; }));
    } catch (e) { setFailed(e instanceof Error ? e.message : "The AI could not draw symbols just now."); } finally { setBusy(""); }
  };
  const thumb = (url: string) => <span className="flex h-20 w-full items-center justify-center bg-background-50 p-1">{url ? <img src={url} alt="" className="h-full w-full object-contain" /> : null}</span>;
  // AI help by default: three suggestions as soon as the step opens; click one, or type to ask for others
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; void askAi(`A symbol for ${[ask.industry, ask.products].filter(Boolean).join(": ") || "this business"}`); } });
  if (busy === "ai" && !ai.length && !failed) return <Preparing what="3 symbols" testId="logo-step-image" />;
  return <div className="space-y-4" data-testid="logo-step-image">
    <p className={HEAD}>Your own</p>
    <div className={GRID}>
      {images.map((im) => <button key={im.path} type="button" className={CARD(ask.image === im.path)} onClick={() => setAsk({ image: im.path, symbol: undefined })} data-testid="logo-ask-image">{thumb(thumbs[im.path] ?? "")}<span className="truncate px-2 py-1.5 font-medium">{ask.image === im.path ? "✓ " : ""}{im.name}</span></button>)}
      <button type="button" className={CARD(!ask.image)} onClick={() => setAsk({ image: "", symbol: undefined })}><span className="flex h-20 items-center justify-center text-2xl font-bold text-foreground-400">ABC</span><span className="px-2 py-1.5 font-medium">{!ask.image ? "✓ " : ""}No picture (initials)</span></button>
      <label className={`${CARD(false)} cursor-pointer`}><span className="flex h-20 flex-col items-center justify-center gap-1 text-foreground-600"><i className={adding === "image" || busy === "upload" ? "ri-loader-4-line animate-spin text-xl" : "ri-upload-2-line text-xl"} aria-hidden="true" />Upload</span><span className="px-2 py-1.5 font-medium">PNG, JPG or WebP</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" data-testid="logo-add-image" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
          setBusy("upload"); void uploadPicture(f).then((file) => { onThumb(file.path, URL.createObjectURL(f)); setAsk({ image: file.path, symbol: undefined }); setPicked({ file, name: f.name.replace(/\.[^.]+$/, "").slice(0, 80) || "Logo picture" }); }).catch((er) => setFailed(er instanceof Error ? er.message : "The picture could not be uploaded.")).finally(() => setBusy("")); }} /></label>
    </div>
    <p className={HEAD}>AI suggestions</p>
    <div className={GRID}>
      {ai.length ? ai.map((o, i) => <button key={`ai${i}`} type="button" className={CARD(chosen === `ai-${i}` && ask.image === picked?.file.path)} disabled={Boolean(busy)} onClick={() => void pickPicture(`ai-${i}`, o.name, o.spec)}>{thumb(symbolUrl(o.spec, palette))}<span className="truncate px-2 py-1.5 font-medium">{busy === `ai-${i}` ? "Using…" : o.name}</span></button>) : null}
      {ai.length || busy === "ai" || !failed ? null : SYMBOLS.slice(0, 3).map((sy) => { const sp = symbolSpec(sy, "circle"); return <button key={sy} type="button" className={CARD(chosen === `rm-${sy}` && ask.image === picked?.file.path)} disabled={Boolean(busy)} onClick={() => void pickPicture(`rm-${sy}`, `${sy[0].toUpperCase()}${sy.slice(1)} symbol`, sp)}>{thumb(symbolUrl(sp, palette))}<span className="truncate px-2 py-1.5 font-medium">{busy === `rm-${sy}` ? "Using…" : `${sy[0].toUpperCase()}${sy.slice(1)}`}</span></button>; })}
    </div>
    <AskAi label="Ask the AI for other symbols" placeholder="Want something else? e.g. an open book turning into a building" busy={busy === "ai"} onAsk={(t) => void askAi(t)} testId="logo-ai-image" again={ai.length > 0} fallback={`A symbol for ${[ask.industry, ask.products].filter(Boolean).join(": ") || "this business"}`} />
    {failed ? <p className="rounded bg-red-50 p-2 text-xs text-red-900">{failed}</p> : null}
  </div>;
}

/* ------------------------------------------------------------------ LOGO-WIZARD steps 1 and 2 (owner 2026-12-28 spec) */
// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): business information and logo type steps of the logo wizard; Website Settings are read, never changed here; display only, no configurable value.
const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal";
const LABEL = "block text-xs font-medium text-foreground-700";

/** Step 1: business information, filled from Website Settings (the organisation's profile and its courses). Edits stay in this logo. */
export function BusinessStep({ ask, setAsk }: { ask: LogoAnswers; setAsk: (p: Partial<LogoAnswers>) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (ask.legalName !== undefined) { setLoaded(true); return; }
    void (async () => {
      const { supabase } = await import("@/pages/admin/lib/supabase");
      const [s, c] = await Promise.all([
        // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
        supabase.from("cms_settings").select("name, short_name, legal_name, org_trading_names, rto, cricos").order("id", { ascending: true }).limit(1),
        supabase.from("cms_courses").select("name").is("archived_at", null).limit(8),
      ]);
      const r = (s.data?.[0] ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");
      const display = str(r.name) || str(r.short_name) || str(r.legal_name);
      setAsk({
        legalName: str(r.legal_name) || str(r.name), tradingName: str(r.org_trading_names) || str(r.short_name) || str(r.name), name: ask.name || display,
        initials: initials(display), industry: r.rto ? `Education and training (registered training organisation${r.cricos ? ", CRICOS" : ""})` : "",
        description: "", products: ((c.data ?? []) as Array<{ name: string | null }>).map((x) => x.name ?? "").filter(Boolean).slice(0, 6).join(", "), audience: "", tagline: "", taglineMode: "none",
      });
    })().catch(() => setAsk({ legalName: "" })).finally(() => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the step first shows
  }, []);
  const suggest = async () => {
    setBusy(true); setFailed("");
    try {
      const b = await brandNow();
      const r = await askDesigns({ component: "logo", count: 3, brand: b.brand, palette: null, instruction: "Suggest a short tagline (at most 6 words) for each option.",
        answers: { "Name on the logo": ask.name ?? b.brand.name, Industry: ask.industry ?? "", "What we do": [ask.description, ask.products].filter(Boolean).join(". "), Audience: ask.audience ?? "" } });
      setLines(r.options.map((o) => (o.spec as LogoSpec).tagline).filter((t) => t && t.trim()));
    } catch (e) { setFailed(e instanceof Error ? e.message : "The AI could not suggest taglines just now."); } finally { setBusy(false); }
  };
  if (!loaded) return <p className="text-sm text-foreground-500"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Reading your business details…</p>;
  const mode = ask.taglineMode ?? "none";
  const BLOCK = "space-y-3 rounded-xl border border-background-200 bg-white p-4";
  const H = "flex items-center gap-2 text-sm font-semibold text-foreground-900";
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const SEG = (on: boolean) => `flex-1 rounded-md px-3 py-2 text-sm font-medium transition ${on ? "bg-white text-primary-800 shadow-sm ring-1 ring-primary-300" : "text-foreground-600 hover:text-foreground-900"}`;
  return <div className="space-y-4" data-testid="logo-step-business">
    <p className="flex items-start gap-2 rounded-lg bg-sky-50 p-3 text-xs text-sky-950"><i className="ri-information-line text-base" aria-hidden="true" />Filled in from Website Settings. Changes here are for this logo only; Website Settings stay as they are.</p>
    <section className={BLOCK}>
      <p className={H}><i className="ri-building-line text-primary-600" aria-hidden="true" />Names</p>
      <div className="grid gap-3 md:grid-cols-2">
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <label className={LABEL}>Legal business name<input className={FIELD} value={ask.legalName ?? ""} maxLength={160} onChange={(e) => setAsk({ legalName: e.target.value })} /></label>
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <label className={LABEL}>Trading name<input className={FIELD} value={ask.tradingName ?? ""} maxLength={160} onChange={(e) => setAsk({ tradingName: e.target.value })} /></label>
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_10rem]">
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <label className={LABEL}>Name shown on the logo<input className={`${FIELD} font-semibold`} value={ask.name ?? ""} maxLength={60} onChange={(e) => setAsk({ name: e.target.value })} data-testid="logo-ask-name" /></label>
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <label className={LABEL}>Initials<input className={`${FIELD} text-center font-mono font-semibold tracking-widest`} value={ask.initials ?? ""} maxLength={5} placeholder={initials(ask.name ?? "")} onChange={(e) => setAsk({ initials: e.target.value.toUpperCase() })} />
          {ask.initials !== initials(ask.name ?? "") ? <button type="button" className="mt-1 text-[11px] text-primary-700 hover:underline" onClick={() => setAsk({ initials: initials(ask.name ?? "") })}>Use {initials(ask.name ?? "")}</button> : null}</label>
      </div>
    </section>
    <section className={BLOCK}>
      <p className={H}><i className="ri-briefcase-4-line text-primary-600" aria-hidden="true" />About the business</p>
      <div className="grid gap-3 md:grid-cols-2">
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <label className={LABEL}>Industry<input className={FIELD} value={ask.industry ?? ""} maxLength={160} onChange={(e) => setAsk({ industry: e.target.value })} /></label>
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <label className={LABEL}>Who it is for <span className="font-normal text-foreground-400">(optional)</span><input className={FIELD} value={ask.audience ?? ""} maxLength={160} placeholder="e.g. international students, employers" onChange={(e) => setAsk({ audience: e.target.value })} /></label>
      </div>
      {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
      <label className={LABEL}>What the business does <span className="font-normal text-foreground-400">(optional)</span><textarea className={FIELD} rows={2} value={ask.description ?? ""} maxLength={400} placeholder="e.g. Hands-on vocational training in automotive, business and management" onChange={(e) => setAsk({ description: e.target.value })} /></label>
      {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
      <label className={LABEL}>Products and services<textarea className={FIELD} rows={2} value={ask.products ?? ""} maxLength={400} onChange={(e) => setAsk({ products: e.target.value })} /></label>
    </section>
    <section className={BLOCK}>
      <p className={H}><i className="ri-double-quotes-l text-primary-600" aria-hidden="true" />Tagline</p>
      <div className="flex gap-1 rounded-lg bg-background-100 p-1" role="radiogroup" aria-label="Tagline">{([["none", "No tagline"], ["custom", "Write my own"], ["ai", "AI suggestions"]] as const).map(([k, l]) =>
        <button key={k} type="button" role="radio" aria-checked={mode === k} className={SEG(mode === k)} onClick={() => { setAsk({ taglineMode: k }); if (k === "ai" && !lines.length && !busy) void suggest(); }}>{k === "ai" ? <i className="ri-sparkling-2-line mr-1 text-purple-700" aria-hidden="true" /> : null}{l}</button>)}</div>
      {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
      {mode === "custom" ? <input className={FIELD} value={ask.tagline ?? ""} maxLength={60} placeholder="e.g. Pathways to the future" onChange={(e) => setAsk({ tagline: e.target.value })} data-testid="logo-tagline" /> : null}
      {mode === "ai" ? <div className="space-y-2">
        {busy ? <div className="grid gap-2 sm:grid-cols-3">{[0, 1, 2].map((n) => <div key={n} className="h-11 animate-pulse rounded-lg bg-purple-100" />)}</div>
          : <div className="grid gap-2 sm:grid-cols-3">{lines.map((t) => <button key={t} type="button" onClick={() => setAsk({ tagline: t })}
            /* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */
            className={`rounded-lg border px-3 py-2.5 text-left text-sm transition ${ask.tagline === t ? "border-purple-500 bg-purple-50 font-semibold text-purple-900 ring-2 ring-purple-200" : "border-background-200 hover:border-purple-300"}`}>{ask.tagline === t ? "✓ " : ""}“{t}”</button>)}</div>}
        <div className="flex items-center gap-2 text-xs">{busy ? <span className="text-purple-900"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />The AI is writing 3 taglines from your details…</span>
          : <button type="button" className="text-purple-800 hover:underline" onClick={() => void suggest()}><i className="ri-refresh-line mr-1" aria-hidden="true" />3 more</button>}</div>
      </div> : null}
      {failed ? <p className="rounded bg-red-50 p-2 text-xs text-red-900">{failed}</p> : null}
    </section>
  </div>;
}

