import { useEffect, useState } from "react";

/**
 * SIGN-INSIDE-CONTRACT (owner 2026-12-22: "make sure he click on initials and sign inside contract"): a contract made with initials
 * boxes (its PDF keywords carry "skyline-sign=") asks for the person's initials and a click on every page; the initials are stamped in
 * each page's box and the signature in the panel at the end when they sign. A letter without boxes asks for nothing here.
 */
export interface InitialsState { needed: boolean; initials: string; complete: boolean }

const initialsOf = (name: string) => name.trim().split(/\s+/).filter(Boolean).map((w) => w[0]!.toUpperCase()).join("").slice(0, 4);

/** The number of pages with an initials box in the PDF at `url` (0 = none). */
async function initialsPages(url: string): Promise<number> {
  const res = await fetch(url);
  if (!res.ok) return 0;
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()), { ignoreEncryption: true, updateMetadata: false });
  const keywords = pdf.getKeywords() ?? "";
  const at = keywords.indexOf("skyline-sign=");
  if (at < 0) return 0;
  try { return (JSON.parse(keywords.slice(at + "skyline-sign=".length).trim()) as { initials?: unknown[] }).initials?.length ?? 0; } catch { return 0; }
}

// rule-policy: technical sign-inside-contract 2026-12-22 owner (SIGN-INSIDE-CONTRACT): display / design data; no configurable value.
export default function ContractInitials({ pdfUrl, name, onChange, testId = "contract-initials" }: { pdfUrl: string; name: string; onChange: (state: InitialsState) => void; testId?: string }) {
  const [pages, setPages] = useState(0);
  const [initials, setInitials] = useState(() => initialsOf(name));
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState<Set<number>>(new Set());
  useEffect(() => { if (!touched) setInitials(initialsOf(name)); }, [name, touched]);
  useEffect(() => {
    let live = true;
    if (!pdfUrl) { setPages(0); return; }
    void initialsPages(pdfUrl).then((n) => { if (live) { setPages(n); setDone(new Set()); } }, () => { if (live) setPages(0); });
    return () => { live = false; };
  }, [pdfUrl]);
  // rule-policy: technical sign-inside-contract 2026-12-22 owner (SIGN-INSIDE-CONTRACT): initials are letters (and dots), at most 6; the server checks the same; no configurable value.
  const valid = /^[\p{L}][\p{L}. -]{0,5}$/u.test(initials.trim());
  useEffect(() => {
    onChange({ needed: pages > 0, initials: initials.trim(), complete: pages === 0 || (valid && done.size === pages) });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- report when the state changes
  }, [pages, initials, valid, done]);
  if (!pages) return null;
  const toggle = (p: number) => setDone((d) => { const next = new Set(d); if (next.has(p)) next.delete(p); else next.add(p); return next; });
  return (
    <div className="mt-4 max-w-xl text-sm" data-testid={testId}>
      <label className="block max-w-[10rem]">
        <span className="font-medium text-foreground-800">Your initials</span>
        {/* // rule-policy: technical sign-inside-contract 2026-12-22 owner (SIGN-INSIDE-CONTRACT): display / design data; no configurable value. */}
        <input value={initials} maxLength={6} onChange={(e) => { setTouched(true); setInitials(e.target.value.toUpperCase()); setDone(new Set()); }} aria-invalid={!valid}
          className="mt-1 w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-base font-semibold tracking-wider text-foreground-950" data-testid={`${testId}-input`} />
      </label>
      {!valid && initials ? <p className="mt-1 text-xs text-primary-800">Letters only, up to 6.</p> : null}
      <p className="mt-3 font-medium text-foreground-800">Initial each page ({done.size} of {pages})</p>
      <p className="text-xs text-foreground-600">Read each page of the contract above, then click it to put your initials on it. Your signature goes in the signing box on the last page.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {Array.from({ length: pages }, (_, i) => i + 1).map((p) => {
          const on = done.has(p);
          return <button key={p} type="button" disabled={!valid} onClick={() => toggle(p)} aria-pressed={on} data-testid={`${testId}-page-${p}`}
            // rule-policy: technical sign-inside-contract 2026-12-22 owner (SIGN-INSIDE-CONTRACT): display / design data; no configurable value.
            className={`inline-flex min-w-[6.5rem] items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium transition disabled:opacity-50 ${on ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-background-300 bg-background-50 text-foreground-800 hover:border-primary-400"}`}>
            {on ? <><i className="ri-check-line" aria-hidden="true" />Page {p} · {initials.trim()}</> : <>Initial page {p}</>}
          </button>;
        })}
      </div>
    </div>
  );
}
