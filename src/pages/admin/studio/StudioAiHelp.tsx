// STUDIO-AI-HELP (owner 2026-12-25): the "AI help" bar above every Document Studio editor. STUDIO-DESIGN (owner 2026-12-25) replaced its
// ready-made galleries with the AI Design Assistant (a drawer: questions, AI options on A4 pages, refinement, the design library); the bar
// keeps the signature pad and the one-click letterhead fill-in. Nothing is saved until the admin saves.
// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { signatureFile } from "@/lib/studioAi";
import { designKindOf } from "@/lib/studioDesign";
import StudioDesignAssistant from "./StudioDesignAssistant";
import {
  byNumber, uploadPicture,
  type Ref, type StudioContent, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

const CHIP = "rounded-full border border-background-300 bg-white px-3 py-1 text-xs text-foreground-700 hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50";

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

export default function StudioAiHelp({ itemId, kind, value, onChange, items, versions, onError, onName }: {
  itemId?: string; kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[];
  onError: (m: string) => void; onName?: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const designs = designKindOf(kind) !== null;

  const pickPicture = async (make: () => Promise<File>, name: string) => {
    setBusy(true);
    try { onChange({ ...value, file: await uploadPicture(await make()) }); onName?.(name); } catch (e) { onError(e instanceof Error ? e.message : "The picture could not be used."); } finally { setBusy(false); }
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
    <div className="flex flex-wrap items-center gap-2">
      {designs ? <button type="button" className="inline-flex items-center gap-2 rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white hover:bg-purple-800" onClick={() => setOpen(true)} data-testid="studio-design-open" aria-label="Open the AI Design Assistant">
        <i className="ri-sparkling-2-line" aria-hidden="true" />AI Design Assistant</button> : null}
      {/* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */}
      {designs ? <span className="text-xs text-purple-900">Answer a few questions and pick from professional options, or reuse a saved design. A design you use goes into your working copy: check it in and get it approved to make a new version.</span> : null}
      {kind === "letterhead" ? <button type="button" className={CHIP} onClick={autoLetterhead} data-testid="studio-ai-letterhead">Fill in the default logo, header, footer, colours, font and page layout</button> : null}
    </div>
    {note ? <p className="mt-2 text-xs text-purple-900">{note}</p> : null}
    {kind === "signature" ? <div className="mt-2 space-y-2"><p className="text-xs text-purple-900">Draw the signature below with the mouse or a finger, or upload a picture of it underneath.</p>
      <SignaturePad busy={busy} onDone={(c) => void pickPicture(() => signatureFile(c), "Signature")} /></div> : null}
    {/* on the page body: the item drawer's own transform would otherwise squeeze it */}
    {open ? createPortal(<StudioDesignAssistant itemId={itemId} kind={kind} value={value} onChange={onChange} items={items} versions={versions} onClose={() => setOpen(false)} onName={onName} onError={onError} />, document.body) : null}
  </section>;
}
