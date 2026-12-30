import { rtoZone } from "@/lib/brandText";
import { useEffect, useMemo, useRef, useState } from "react";
import PdfPages from "@/components/signing/PdfPages";
import Drawer from "@/components/ui/Drawer";
import SignatureInput from "@/components/signing/SignatureInput";

/**
 * SIGN-LIKE-DOCUSIGN (owner 2026-12-22: "make it like docusign when trainer click on initial and sign, not like this, this is clutter"):
 * the contract is shown page by page with a yellow Initial tag on every page's initials box and a Sign tag on the signing panel, where
 * the contract has them (its PDF keywords carry "skyline-sign=", SIGN-INSIDE-CONTRACT). The first click opens a drawer to adopt a name,
 * initials and signature (type or draw); every later click puts them on the page. Next jumps to the next tag. The server stamps the
 * same initials and signature into the stored copy when the person signs. A letter without tags is only shown.
 */
export interface ContractSignState { needed: boolean; initials: string; complete: boolean; name: string; signature: string | null }
interface Box { page: number; x: number; y: number; w: number; h: number }
interface Layout { initials: Box[]; sign: (Box & { nameX: number; nameY: number; dateX: number; dateY: number }) | null }

const initialsOf = (name: string) => name.trim().split(/\s+/).filter(Boolean).map((w) => w[0]!.toUpperCase()).join("").slice(0, 4);
// rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): initials are letters (and dots), at most 6; the server checks the same; no configurable value.
const validInitials = (s: string) => /^[\p{L}][\p{L}. -]{0,5}$/u.test(s.trim());

async function readContract(url: string): Promise<{ bytes: Uint8Array; layout: Layout | null; sizes: Array<{ w: number; h: number }> }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("The contract could not be opened.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const sizes = pdf.getPages().map((p) => { const s = p.getSize(); return { w: s.width, h: s.height }; });
  const keywords = pdf.getKeywords() ?? "";
  const at = keywords.indexOf("skyline-sign=");
  let layout: Layout | null = null;
  if (at >= 0) {
    try {
      const parsed = JSON.parse(keywords.slice(at + "skyline-sign=".length).trim()) as Layout;
      if (Array.isArray(parsed.initials) && (parsed.initials.length || parsed.sign)) layout = parsed;
    } catch { layout = null; }
  }
  return { bytes, layout, sizes };
}

const today = () => new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: rtoZone() });

// rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value.
export default function ContractSigner({ pdfUrl, name, onChange, testId = "contract-signer", height = "h-[80vh]" }: {
  pdfUrl: string; name: string; onChange: (state: ContractSignState) => void; testId?: string; height?: string;
}) {
  const [doc, setDoc] = useState<{ bytes: Uint8Array; layout: Layout | null; sizes: Array<{ w: number; h: number }> } | null>(null);
  const [error, setError] = useState("");
  const [adopted, setAdopted] = useState<{ name: string; initials: string; png: string } | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [adopting, setAdopting] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name, initials: initialsOf(name), png: null as string | null });
  const scroller = useRef<HTMLDivElement>(null);
  const latest = useRef(onChange); latest.current = onChange;

  useEffect(() => {
    let live = true;
    setDoc(null); setError(""); setDone(new Set());
    if (!pdfUrl) return;
    void readContract(pdfUrl).then((d) => { if (live) setDoc(d); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "The contract could not be opened."); });
    return () => { live = false; };
  }, [pdfUrl]);

  const keys = useMemo(() => [...(doc?.layout?.initials ?? []).map((_, i) => `i${i}`), ...(doc?.layout?.sign ? ["sign"] : [])], [doc]);
  const needed = keys.length > 0;
  const complete = !needed || Boolean(adopted && keys.every((k) => done.has(k)));
  useEffect(() => {
    latest.current({ needed, initials: adopted?.initials ?? "", complete, name: adopted?.name ?? "", signature: adopted?.png ?? null });
  }, [needed, complete, adopted]);

  const place = (key: string) => {
    if (!adopted) { setDraft((d) => ({ ...d, name: d.name || name, initials: d.initials || initialsOf(name) })); setAdopting(key); return; }
    setDone((d) => { const next = new Set(d); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  };
  const next = () => {
    const key = keys.find((k) => !done.has(k));
    if (!key) return;
    const el = scroller.current?.querySelector<HTMLElement>(`[data-sign-tag="${key}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.focus({ preventScroll: true });
  };
  const adopt = () => {
    if (!draft.png || draft.name.trim().length < 2 || !validInitials(draft.initials)) return;
    setAdopted({ name: draft.name.trim(), initials: draft.initials.trim().toUpperCase(), png: draft.png });
    if (adopting && adopting !== "change") setDone((d) => new Set(d).add(adopting));
    setAdopting(null);
  };

  if (error) return <p role="alert" className="rounded-md border border-primary-200 bg-primary-50 p-3 text-sm text-primary-900">{error}</p>;
  if (!doc) return <div className="flex h-40 items-center justify-center rounded-md border border-background-200 text-sm text-foreground-600">Opening your contract…</div>;
  const { layout, sizes } = doc;
  const left = keys.filter((k) => !done.has(k)).length;

  const overlay = (page: number, size: { width: number; height: number }) => {
    if (!layout) return null;
    const p = sizes[page - 1]; if (!p) return null;
    const s = size.width / p.w;
    const at = (b: Box) => ({ left: b.x * s, top: (p.h - b.y - b.h) * s, width: b.w * s, height: b.h * s });
    const tags = layout.initials.map((b, i) => ({ b, key: `i${i}` })).filter(({ b }) => b.page === page - 1);
    const sign = layout.sign && layout.sign.page === page - 1 ? layout.sign : null;
    return <>
      {tags.map(({ b, key }) => {
        const pos = at(b), on = done.has(key);
        return on && adopted
          ? <button key={key} type="button" data-sign-tag={key} onClick={() => place(key)} title="Click to remove your initials"
              className="absolute flex items-center justify-center font-bold text-[#12203b]" style={{ ...pos, fontSize: Math.max(9, pos.height * 0.7) }} data-testid={`${testId}-initialled-${key}`}>{adopted.initials}</button>
          : <button key={key} type="button" data-sign-tag={key} onClick={() => place(key)}
              className="absolute flex items-center justify-center gap-1 rounded-sm border border-amber-500 bg-amber-300 px-1.5 text-[11px] font-bold text-amber-950 shadow ring-amber-500 hover:bg-amber-400 focus:outline-none focus:ring-2"
              style={{ left: pos.left + pos.width - Math.max(pos.width, 64), top: pos.top + pos.height - Math.max(pos.height, 24), width: Math.max(pos.width, 64), height: Math.max(pos.height, 24) }}
              data-testid={`${testId}-initial-${key}`}><i className="ri-edit-2-line" aria-hidden="true" />Initial</button>;
      })}
      {sign ? (() => {
        const pos = at(sign), on = done.has("sign");
        if (on && adopted) {
          const line = (x: number, y: number, text: string) => <span className="absolute whitespace-nowrap text-[#12203b]" style={{ left: x * s, top: (p.h - y - 10) * s, fontSize: Math.max(8, 10 * s) }}>{text}</span>;
          return <>
            <button type="button" data-sign-tag="sign" onClick={() => place("sign")} title="Click to remove your signature" className="absolute" style={pos} data-testid={`${testId}-signed`}>
              <img src={`data:image/png;base64,${adopted.png}`} alt="Your signature" className="h-full w-full object-contain" />
            </button>
            {line(sign.nameX, sign.nameY, adopted.name)}
            {line(sign.dateX, sign.dateY, today())}
          </>;
        }
        return <button type="button" data-sign-tag="sign" onClick={() => place("sign")}
          className="absolute flex flex-col items-center justify-center rounded-sm border-2 border-amber-500 bg-amber-300/90 text-sm font-bold text-amber-950 shadow ring-amber-500 hover:bg-amber-400 focus:outline-none focus:ring-2"
          // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value.
          style={{ ...pos, minHeight: 44 }} data-testid={`${testId}-sign`}><i className="ri-quill-pen-line text-lg" aria-hidden="true" />Sign</button>;
      })() : null}
    </>;
  };

  return (
    <div data-testid={testId}>
      {needed ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-t-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <span data-testid={`${testId}-progress`}>{left ? <>Click each yellow tag to initial and sign. <strong>{left}</strong> left.</> : <><i className="ri-check-line" aria-hidden="true" /> Every page is initialled and the contract is signed.</>}</span>
          <span className="flex gap-2">
            {adopted ? <button type="button" className="rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-medium" onClick={() => { setDraft({ name: adopted.name, initials: adopted.initials, png: adopted.png }); setAdopting("change"); }}>Change signature</button> : null}
            {left ? <button type="button" className="rounded-md bg-amber-500 px-3 py-1 text-xs font-bold text-white hover:bg-amber-600" onClick={next} data-testid={`${testId}-next`}>Next <i className="ri-arrow-down-line" aria-hidden="true" /></button> : null}
          </span>
        </div>
      ) : null}
      <div ref={scroller} className={`${height} overflow-y-auto border border-background-200 bg-background-100 p-2 ${needed ? "rounded-b-md border-t-0" : "rounded-md"}`}>
        <PdfPages source={doc.bytes} overlay={overlay} />
      </div>
      {adopting ? (
        <Drawer title="Adopt your initials and signature" width="narrow" onClose={() => setAdopting(null)} testId={`${testId}-adopt`}
          actions={<button type="button" onClick={adopt} disabled={!draft.png || draft.name.trim().length < 2 || !validInitials(draft.initials)}
            // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value.
            className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-background-300 disabled:text-foreground-500" data-testid={`${testId}-adopt-button`}>Adopt and sign</button>}>
          <div className="space-y-4 p-1 text-sm">
            <p className="text-foreground-700">Check your name and initials and choose how your signature looks. They are placed on the contract where you click.</p>
            <label className="block"><span className="font-medium text-foreground-800">Full name</span>
              {/* // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value. */}
              <input value={draft.name} maxLength={200} autoComplete="name" onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value, initials: initialsOf(e.target.value) }))}
                className="mt-1 w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-base" data-testid={`${testId}-name`} /></label>
            <label className="block max-w-[10rem]"><span className="font-medium text-foreground-800">Initials</span>
              {/* // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value. */}
              <input value={draft.initials} maxLength={6} onChange={(e) => setDraft((d) => ({ ...d, initials: e.target.value.toUpperCase() }))} aria-invalid={!validInitials(draft.initials)}
                className="mt-1 w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-base font-bold tracking-wider" data-testid={`${testId}-initials`} /></label>
            {draft.initials && !validInitials(draft.initials) ? <p className="text-xs text-primary-800">Letters only, up to 6.</p> : null}
            <div><span className="mb-1 block font-medium text-foreground-800">Signature</span>
              <SignatureInput name={draft.name} initial={null} testId={`${testId}-signature`} onChange={(v) => setDraft((d) => ({ ...d, png: v?.png ?? null }))} /></div>
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}
