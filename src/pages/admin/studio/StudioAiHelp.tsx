// STUDIO-AI-HELP (owner 2026-12-25): the "AI help" panel above every Document Studio editor. Click an option to put it in; it can be
// changed freely afterwards and nothing is saved until the admin saves.
// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
import { useEffect, useRef, useState } from "react";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import {
  IDEAS, PAGE_PRESETS, STARTERS, aiWrite, colourSets, designedParts, fontChoices, logoOptions, signatureFile,
  type HtmlOption, type PictureOption,
} from "@/lib/studioAi";
import {
  HTML_KINDS, byNumber, uploadPicture,
  type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

const CARD = "group flex flex-col overflow-hidden rounded-md border border-background-200 bg-white text-left hover:border-primary-500 hover:shadow-sm disabled:opacity-50";
const CHIP = "rounded-full border border-background-300 bg-white px-3 py-1 text-xs text-foreground-700 hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50";

function HtmlCards({ options, onPick }: { options: HtmlOption[]; onPick: (o: HtmlOption) => void }) {
  return <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{options.map((o, i) => <button key={i} type="button" className={CARD} onClick={() => onPick(o)} data-testid="studio-ai-option">
    <div className="studio-html pointer-events-none h-36 overflow-hidden p-2 text-[9px] leading-tight" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(o.html) }} />
    <span className="border-t border-background-100 bg-background-50 px-2 py-1 text-xs font-medium text-foreground-800 group-hover:text-primary-700">{o.name} · Use this</span>
  </button>)}</div>;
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

export default function StudioAiHelp({ kind, value, onChange, items, versions, onError, onName }: {
  kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[];
  onError: (m: string) => void; onName?: (name: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [ask, setAsk] = useState("");
  const [before, setBefore] = useState<string | null>(null);
  const [seed, setSeed] = useState(1);
  const [html, setHtml] = useState<HtmlOption[]>([]);
  const [pictures, setPictures] = useState<PictureOption[]>([]);
  const [colours, setColours] = useState<Awaited<ReturnType<typeof colourSets>>>([]);
  const [fonts, setFonts] = useState<Awaited<ReturnType<typeof fontChoices>>>([]);
  const isHtml = HTML_KINDS.includes(kind);
  const writes = isHtml && kind !== "header" && kind !== "footer";

  useEffect(() => {
    let live = true;
    setHtml([]); setNote(""); setPictures([]);
    // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
    if (kind === "logo") void logoOptions(1).then((o) => { if (live) { setPictures(o); setSeed(1); } }).catch(() => { if (live) setNote("Add the organisation name and logo in Website Settings to get logo options."); });
    if (kind === "brand_colour") void colourSets().then((s) => { if (live) setColours(s); });
    if (kind === "font") void fontChoices().then((f) => { if (live) setFonts(f); });
    return () => { live = false; };
  }, [kind]);

  const design = async (round: number) => {
    setBusy(true); setNote("");
    try { const o = await designedParts(kind as "header" | "footer", round); setHtml(o); setSeed(round); if (!o.length) setNote("Add the organisation name, RTO and CRICOS codes in Website Settings first: the designs need them."); }
    catch (e) { setNote(e instanceof Error ? e.message : "The designs could not be made."); } finally { setBusy(false); }
  };
  useEffect(() => { if (kind === "header" || kind === "footer") void design(1); /* first round on open */ }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const write = async (request: string) => {
    setBusy(true); setNote(""); setHtml([]);
    try { setHtml(await aiWrite(kind, request, value.html ?? "")); }
    catch (e) {
      const said = e instanceof Error ? e.message : "";
      setNote(`${said || "The AI writer is not available just now."} Ready-made starts are shown instead.`);
      setHtml(STARTERS[kind] ?? []);
    } finally { setBusy(false); }
  };
  const pickHtml = (o: HtmlOption) => {
    setBefore(value.html?.trim() ? value.html : null);
    onChange({ ...value, html: o.html }); onName?.(o.name);
  };
  const moreLogos = async () => {
    setBusy(true);
    try { const next = seed + 1; setPictures(await logoOptions(next)); setSeed(next); } catch { setNote("The logos could not be drawn just now."); } finally { setBusy(false); }
  };
  const pickPicture = async (make: () => Promise<File>, name: string) => {
    setBusy(true);
    try { onChange({ ...value, file: await uploadPicture(await make()) }); onName?.(name); } catch (e) { onError(e instanceof Error ? e.message : "The picture could not be used."); } finally { setBusy(false); }
  };
  // A letterhead from the latest published logo, header, footer, colours, font and page layout, in one click.
  const latest = (k: StudioKind): Ref | undefined => {
    // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
    for (const i of items.filter((x) => x.kind === k && x.status === "active")) {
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

  if (kind === "image" || kind === "document_template" || kind === "form_template" || kind === "email_template") return null;
  return <section className="rounded-lg border border-purple-200 bg-purple-50/60 p-3" data-testid="studio-ai-help">
    <button type="button" className="flex w-full items-center gap-2 text-left text-sm font-semibold text-purple-900" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
      <i className="ri-magic-line" aria-hidden="true" />AI help: click an option to use it<span className="ml-auto text-xs font-normal text-purple-700">{open ? "Hide" : "Show"}</span>
    </button>
    {open ? <div className="mt-3 space-y-3">
      {note ? <p className="text-xs text-purple-900">{note}</p> : null}
      {before !== null ? <button type="button" className={CHIP} onClick={() => { onChange({ ...value, html: before }); setBefore(null); }} data-testid="studio-ai-undo">Put back what was there before</button> : null}

      {kind === "logo" && pictures.length ? <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-purple-900">Logos made from your name and brand colours:</span>
        <button type="button" className={CHIP} disabled={busy} onClick={() => void moreLogos()} data-testid="studio-ai-more-logos">{busy ? "Drawing…" : "Show 5 more"}</button>
      </div> : null}
      {kind === "logo" ? (pictures.length ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{pictures.map((p, i) => <button key={i} type="button" disabled={busy} className={CARD} onClick={() => void pickPicture(p.file, p.name)} data-testid="studio-ai-logo">
        <div className="flex h-28 items-center justify-center bg-white p-2"><img src={p.preview} alt={p.name} className="max-h-24 max-w-full object-contain" /></div>
        <span className="border-t border-background-100 bg-background-50 px-2 py-1 text-xs font-medium text-foreground-800">{busy ? "Working…" : `${p.name} · Use this`}</span></button>)}</div>
        : !note ? <p className="text-xs text-purple-900">Making logo options…</p> : null) : null}

      {kind === "signature" ? <><p className="text-xs text-purple-900">Draw the signature below with the mouse or a finger, or upload a picture of it underneath.</p>
        <SignaturePad busy={busy} onDone={(c) => void pickPicture(() => signatureFile(c), "Signature")} /></> : null}

      {kind === "brand_colour" ? <div className="grid gap-2 sm:grid-cols-2">{colours.map((s, i) => <button key={i} type="button" className={`${CARD} p-2`} onClick={() => { onChange({ ...value, colours: s.colours }); onName?.(s.name === "From your logo" || s.name === "From your website" ? "Brand colours" : s.name); }} data-testid="studio-ai-colours">
        <span className="flex gap-1">{s.colours.map((c, j) => <span key={j} className="h-8 flex-1 rounded" style={{ background: c.hex }} title={`${c.name} ${c.hex}`} />)}</span>
        <span className="mt-1 text-xs font-medium text-foreground-800">{s.name} · Use these</span></button>)}</div> : null}

      {kind === "font" ? <div className="grid gap-2 sm:grid-cols-2">{fonts.map((f) => <button key={f.family} type="button" className={`${CARD} p-2`} onClick={() => { onChange({ ...value, family: f.family, fallback: f.fallback }); onName?.(f.family); }} data-testid="studio-ai-font">
        <span className="text-base" style={{ fontFamily: `${f.family}, ${f.fallback}` }}>{f.family}: The quick brown fox</span>
        <span className="text-xs text-foreground-500">Use this font</span></button>)}</div> : null}

      {kind === "page_layout" ? <div className="flex flex-wrap gap-2">{PAGE_PRESETS.map((p) => <button key={p.name} type="button" className={CHIP} onClick={() => { onChange({ ...value, page: p.page }); onName?.(p.name); }} data-testid="studio-ai-page">{p.name}</button>)}</div> : null}

      {kind === "letterhead" ? <div className="space-y-2">
        <button type="button" className={CHIP} onClick={autoLetterhead} data-testid="studio-ai-letterhead">Fill in the latest logo, header, footer, colours, font and page layout</button>
        <div className="flex flex-wrap gap-2">{PAGE_PRESETS.map((p) => <button key={p.name} type="button" className={CHIP} onClick={() => onChange({ ...value, page: p.page })}>{p.name}</button>)}</div>
      </div> : null}

      {kind === "header" || kind === "footer" ? <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-purple-900">Designs from your brand (Website Settings):</span>
          <button type="button" className={CHIP} disabled={busy} onClick={() => void design(seed + 1)} data-testid="studio-ai-more">{busy ? "Designing…" : "Show 5 more"}</button>
        </div>
        <HtmlCards options={html} onPick={pickHtml} />
      </div> : null}

      {writes ? <div className="space-y-2">
        <div className="flex flex-wrap gap-2">{(IDEAS[kind] ?? []).map((idea) => <button key={idea} type="button" className={CHIP} disabled={busy} onClick={() => { setAsk(idea); void write(idea); }} data-testid="studio-ai-idea">{idea}</button>)}</div>
        <div className="flex gap-2">
          {/* // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): a request to the AI writer is up to 1,000 characters; display only. */}
          <input className="block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={ask} maxLength={1000} onChange={(e) => setAsk(e.target.value)} placeholder={value.html?.trim() ? "Or say how to improve it, e.g. shorter and friendlier" : "Or describe what you need, e.g. refund rules for international students"}
            onKeyDown={(e) => { if (e.key === "Enter" && ask.trim()) void write(ask); }} data-testid="studio-ai-ask" />
          <button type="button" className="shrink-0 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50" disabled={busy || !ask.trim()} onClick={() => void write(ask)} data-testid="studio-ai-write">{busy ? "Writing…" : "Write 3 options"}</button>
        </div>
        {busy ? <p className="flex items-center gap-2 text-xs text-purple-900"><i className="ri-loader-4-line animate-spin" aria-hidden="true" />The AI is writing three options…</p> : null}
        <HtmlCards options={html} onPick={pickHtml} />
      </div> : null}
    </div> : null}
  </section>;
}
