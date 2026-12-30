import { brandText } from "@/lib/brandText";
import { useRef, useState } from "react";
import { checkFile, type VerifyResult } from "@/lib/certificateShare";
import { checkBadge, signingCertificateUrl } from "@/lib/certificateBadge";
import VerifyResultCard from "./VerifyResultCard";

/** CERT-CHECK-FILE (owner 2026-12-22: "How do we stop tempering"): is this PDF, unchanged, one SLIT issued? The file stays on this device. */
export default function CheckPdf() {
  const [state, setState] = useState<{ name: string; busy?: boolean; error?: string; badge?: boolean; result?: VerifyResult | null } | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const turn = useRef(0);
  const check = async (file: File | undefined) => {
    if (!file) return;
    const mine = ++turn.current;
    const badge = file.type === "image/png" || /\.png$/i.test(file.name);
    const show = (s: { error?: string; result?: VerifyResult | null; busy?: boolean }) => { if (mine === turn.current) setState({ name: file.name, badge, ...s }); };
    // rule-policy: technical cert-check-file 2026-12-22 owner (CERT-CHECK-FILE): official copies are PDFs of at most 20 MB; no configurable value.
    if (file.size > 20_000_000) { show({ result: null }); return; }
    show({ busy: true });
    try { show({ result: await (badge ? checkBadge(file) : checkFile(file)) }); } catch { show({ error: "The file could not be checked now. Please try again." }); }
  };
  return <div className="space-y-3">
    <div data-testid="check-pdf-drop" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void check(e.dataTransfer.files[0]); }}
      className={`rounded-xl border-2 border-dashed p-6 text-center ${over ? "border-emerald-500 bg-emerald-50" : "border-gray-300 bg-white"}`}>
      <p className="text-sm font-semibold text-gray-900">Check a PDF or a digital badge</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-gray-600">{brandText("See if it is an original from Skyline and unchanged. The file stays on your device.")}</p>
      <button type="button" onClick={() => input.current?.click()} className="mt-3 rounded-md bg-gray-900 px-4 py-2 text-sm font-semibold text-white">Choose file</button>
      <input ref={input} type="file" accept="application/pdf,.pdf,image/png,.png" className="sr-only" tabIndex={-1} aria-label="PDF or badge to check" data-testid="check-pdf-input" onChange={(e) => { void check(e.target.files?.[0]); e.target.value = ""; }} />
      <p className="mt-3 text-xs text-gray-600">Using Adobe Acrobat? Add <a className="font-semibold underline" href={signingCertificateUrl}>{brandText("Skyline's signing certificate")}</a> to see our signature as trusted.</p>
    </div>
    <div aria-live="polite">
      {state?.busy ? <p className="text-sm text-gray-500">Checking {state.name}…</p> : null}
      {state?.error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{state.error}</p> : null}
      {state?.result ? <VerifyResultCard result={state.result} heading={state.badge ? brandText("Genuine: this digital badge was made by Skyline and was not changed") : brandText("Genuine: this PDF is an original from Skyline and was not changed")}
        note={state.result.latestCopy === false ? brandText(`${state.name}. Skyline has since stored a newer copy of this document.`) : state.name} /> : null}
      {state && state.result === null ? <div role="alert" data-testid="check-pdf-unknown" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p className="font-bold">✗ {state.name} {brandText("is not an original Skyline")} {state.badge ? "digital badge" : "PDF"}</p>
        <p className="mt-1">It may have been changed, or it is a scan or a re-saved copy. Check the verification code printed on the document instead.</p></div> : null}
    </div>
  </div>;
}
