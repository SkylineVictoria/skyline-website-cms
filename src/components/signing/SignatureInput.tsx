/**
 * SIGN-DRAW-OR-TYPE (owner 2026-12-18: "every signature field must offer both Draw and Type, the same way the offer letter does"): the
 * offer letter's Type / Draw signature, as one control for every signature box of the app. Type shows the name in the signature script;
 * Draw is the signing page's pad. Either way onChange gets the same 600 x 200 PNG (base64 without the data: prefix) and the kind; a typed
 * one is the name in the signature script with "Typed signature" under it, so the PDF it is printed on records how it was signed.
 * The SLIT witness on the agency agreement stays draw-only (owner decision): it keeps the bare SignaturePad.
 */
import { useEffect, useRef, useState } from "react";
import SignaturePad from "@/components/signing/SignaturePad";
import { SIGNATURE_FONT_CLASS, typedSignaturePng } from "@/components/signing/signatureImage";

export type SignatureKind = "typed" | "drawn";
export interface SignatureInputValue { png: string; kind: SignatureKind; typedName?: string }

export default function SignatureInput({ onChange, name = "", initial, testId = "signature-input", defaultKind = "typed", nameLabel = "Type your full name" }: {
  onChange: (value: SignatureInputValue | null) => void;
  /** The signer's name, filled in for Type (they can change it). */
  name?: string;
  /** A drawn signature already made (PNG base64 or data: URL), shown again on Draw. */
  initial?: string | null;
  testId?: string;
  defaultKind?: SignatureKind;
  nameLabel?: string;
}) {
  const [kind, setKind] = useState<SignatureKind>(initial ? "drawn" : defaultKind);
  const [typed, setTyped] = useState(name);
  const [drawn, setDrawn] = useState<string | null>(initial ? initial.replace(/^data:image\/png;base64,/, "") : null);
  const latest = useRef(onChange); latest.current = onChange;
  const touchedName = useRef(false);
  useEffect(() => { if (!touchedName.current) setTyped(name); }, [name]);

  // what the parent gets: the typed name as a picture, or the drawing
  useEffect(() => {
    let live = true;
    if (kind === "drawn") { latest.current(drawn ? { png: drawn, kind: "drawn" } : null); return undefined; }
    const text = typed.trim();
    if (text.length < 2) { latest.current(null); return undefined; }
    const t = window.setTimeout(() => { void typedSignaturePng(text).then((png) => { if (live) latest.current({ png, kind: "typed", typedName: text }); }); }, 150);
    return () => { live = false; window.clearTimeout(t); };
  }, [kind, typed, drawn]);

  const tab = (id: SignatureKind, label: string) => <button key={id} type="button" role="tab" aria-selected={kind === id} data-testid={`${testId}-${id}`} onClick={() => setKind(id)}
    className={`cursor-pointer rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${kind === id ? "border-primary-500 bg-primary-500 text-background-50" : "border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`}>{label}</button>;
  return (
    <div data-testid={testId}>
      <div role="tablist" aria-label="How to sign" className="mb-2 flex flex-wrap gap-2">{tab("typed", "Type")}{tab("drawn", "Draw")}</div>
      {kind === "typed" ? <div className="space-y-2">
        <label className="block text-xs font-medium text-foreground-700">{nameLabel}
          <input type="text" value={typed} maxLength={120} autoComplete="name" data-testid={`${testId}-name`}
            onChange={(e) => { touchedName.current = true; setTyped(e.target.value); }}
            className="mt-1 block w-full max-w-xl rounded-md border border-background-300 bg-white px-3 py-2 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20" /></label>
        <p className={`flex min-h-16 w-full max-w-xl items-center rounded-md border border-background-300 bg-background-50 px-4 py-2 text-3xl leading-tight text-[#0d1a4d] ${SIGNATURE_FONT_CLASS}`} data-testid={`${testId}-typed`}>
          {typed.trim() || <span className="font-sans text-sm text-foreground-400">Your name appears here as your signature</span>}</p>
      </div> : <SignaturePad initial={drawn} onChange={setDrawn} />}
    </div>
  );
}
