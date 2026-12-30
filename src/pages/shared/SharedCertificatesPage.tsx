/**
 * CERT-SHARE (owner 2026-12-22): the page an employer opens from a student's link (/shared#t=<token>, no account). The token stays after the
 * "#" so it is never sent in a page request; the PIN is asked for when the student set one. Documents are read through certificate-share.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import { kindName, openShare, shareDay, sharedFile, type SharedDocument, type ShareStatus } from "@/lib/certificateShare";

export default function SharedCertificatesPage() {
  const token = new URLSearchParams(useLocation().hash.replace(/^#/, "")).get("t") ?? "";
  const [status, setStatus] = useState<ShareStatus | "loading" | "error">("loading");
  const [documents, setDocuments] = useState<SharedDocument[]>([]);
  const [expiresAt, setExpiresAt] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<number | null>(null);
  const opened = useRef<string | null>(null);

  const open = useCallback(async (withPin: string) => {
    setBusy(true);
    try {
      const r = await openShare(token, withPin);
      setStatus(r.status); setDocuments(r.documents ?? []); setExpiresAt(r.expiresAt ?? "");
    } catch { setStatus("error"); } finally { setBusy(false); }
  }, [token]);
  useEffect(() => {
    // once per link: opening is counted for the student
    if (opened.current === token) return;
    opened.current = token; setPin("");
    if (token) void open(""); else setStatus("gone");
  }, [token, open]);
  useEffect(() => {
    const robots = document.createElement("meta"); robots.name = "robots"; robots.content = "noindex"; document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  const needsPin = status === "pin" || status === "bad_pin";
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the messages of a shared link; no configurable value.
  const message: Partial<Record<typeof status, string>> = {
    gone: "This link does not work any more. It may have expired or been stopped. Ask the person who sent it for a new link.",
    locked: "Too many wrong PINs. Wait 15 minutes, then try again.",
    busy: "Too many tries from your connection. Wait a few minutes, then try again.",
    error: "This could not be opened now. Please try again.",
  };
  return <main className="min-h-screen bg-gray-50 px-4 py-8">
    <div className="mx-auto max-w-3xl space-y-5">
      <header><p className="text-sm font-semibold text-gray-600">{brandText("Skyline Institute of Technology")}</p>
        <h1 className="text-2xl font-bold text-gray-900">Shared documents</h1></header>
      {status === "loading" ? <p role="status" className="text-sm text-gray-600">Opening…</p> : null}
      {needsPin ? <form data-testid="shared-pin" className="space-y-3 rounded-xl border border-gray-200 bg-white p-5" onSubmit={(e) => { e.preventDefault(); void open(pin); }}>
        <label htmlFor="share-pin" className="block text-sm font-semibold text-gray-900">Enter the 6-number PIN</label>
        <p className="text-sm text-gray-600">The person who shared these documents gives you the PIN.</p>
        <div className="flex gap-2">
          <input id="share-pin" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className="w-40 rounded-md border border-gray-300 px-3 py-2 text-center font-mono text-lg tracking-[0.3em]" />
          <button type="submit" disabled={busy || pin.length !== 6} className="min-w-[6.5rem] rounded-md bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Opening…" : "Open"}</button>
        </div>
        {status === "bad_pin" ? <p role="alert" className="text-sm text-red-700">That PIN is not right. Check it and try again.</p> : null}
      </form> : null}
      {message[status] ? <div role="alert" data-testid="shared-message" className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-800">
        <p>{message[status]}</p>
        {status !== "gone" ? <button type="button" disabled={busy} onClick={() => (pin ? setStatus("pin") : void open(""))} className="mt-3 rounded-md border border-gray-900 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-50">Try again</button> : null}
      </div> : null}
      {status === "ok" ? <>
        <p className="text-sm text-gray-600">{brandText("Straight from Skyline's records. The link works until")} {shareDay(expiresAt)}.</p>
        <ul className="space-y-3">{documents.map((d, i) => <li key={d.certificateNo} data-testid="shared-document" className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 basis-56 text-sm">
              <p className="font-semibold text-gray-900">{kindName(d.kind)}: {d.courseCode} {d.courseName}</p>
              <p className="text-gray-600">Issued to {d.holder} on {shareDay(d.issuedAt)} · No. {d.certificateNo}</p>
              {d.revoked ? <p className="font-semibold text-red-700">✗ Revoked: this document is no longer valid</p> : <p className="font-semibold text-emerald-700">✓ Valid</p>}
              {/* // rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): a test document says so on a shared link; no configurable value. */}
              {d.isTest ? <p className="font-bold text-red-800" data-testid="shared-test">TEST: not a real certificate</p> : null}
            </div>
            {d.available ? <button type="button" onClick={() => setShown(i)} className="rounded-md bg-gray-900 px-4 py-2 text-sm font-semibold text-white">View</button> : null}
          </div>
        </li>)}</ul>
        {shown !== null && documents[shown] ? <PdfDrawer title={`${kindName(documents[shown].kind)} · ${documents[shown].certificateNo}`} fileName={`${documents[shown].certificateNo.replace(/[^A-Za-z0-9-]/g, "")}-${documents[shown].kind}.pdf`}
          load={() => sharedFile(token, pin, shown)} onClose={() => setShown(null)} testId="shared-document-drawer" /> : null}
      </> : null}
    </div>
  </main>;
}
