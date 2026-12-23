import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import { PageHeading, PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { documentPdfBlob, fileNameOf } from "@/lib/certificateIssue";
import { letterBlob } from "@/lib/certificateStaff";
import { emailNote, kindName, myCertificates, shareDay, stopShare, type CertificateShare, type MyCertificate, type MyCertificates } from "@/lib/certificateShare";
import { unitsOnIt } from "@/lib/certificateShareCore";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import ShareStatePill from "@/components/certificates/ShareStatePill";
import ShareCertificatesDrawer from "./ShareCertificatesDrawer";
import BadgeDrawer from "./BadgeDrawer";
import PictureCardDrawer from "@/components/ui/PictureCardDrawer";
import { PRIVATE_CARD_MESSAGE, privateCard } from "@/lib/certificateCard";
import CertificateCardDrawer from "./CertificateCardDrawer";

const small = "rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
const card = "flex flex-wrap items-center gap-3 rounded-card border border-background-200 bg-background-50 p-4 text-sm";

/** Student portal › My certificates (CERT-SHARE, owner 2026-12-22): the student's certificates, and the links they share them with.
 * CERT-CALM: two buttons a row (Download and the badge are in the opened document), messages float, ended links are folded away. */
export default function MyCertificatesPage() {
  const [data, setData] = useState<MyCertificates | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<MyCertificate | null>(null);
  const [badge, setBadge] = useState<MyCertificate | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  // CERT-CARD (owner 2026-12-23): Share opens the picture card; the private link is a second choice inside it.
  const [carding, setCarding] = useState<MyCertificate | null>(null);
  const [letter, setLetter] = useState<string | null>(null);
  const [again, setAgain] = useState<CertificateShare | null>(null);
  const { message, show, dismiss } = useToast();
  const load = useCallback(async () => {
    try { setData(await myCertificates()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Your certificates could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const stop = async (s: CertificateShare) => {
    if (!window.confirm("Stop sharing? The card stops working at once and cannot be turned on again.")) return;
    setBusy(true);
    try { await stopShare(s.id); await load(); show("Sharing stopped"); } catch (e) { show(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(false); }
  };
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): a valid certificate with its official copy can be shared, as the database checks; no configurable value.
  const shareable = (data?.certificates ?? []).filter((c) => !c.revokedAt && c.hasOfficialCopy);
  // rule-policy: technical cert-calm 2026-12-22 owner (CERT-CALM): links that still work are listed, ended ones folded away; no configurable value.
  const active = (data?.shares ?? []).filter((s) => s.state === "active"), ended = (data?.shares ?? []).filter((s) => s.state !== "active");
  const link = (s: CertificateShare) => <li key={s.id} data-testid="my-share" className={card}>
    <div className="min-w-0 flex-1 basis-56">
      <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground-950">{s.recipientName || s.recipientEmail || "Private card"}{s.state !== "active" ? <ShareStatePill state={s.state} /> : null}</p>
      <p className="text-foreground-600">{s.documents.map((d) => d.courseCode).join(", ")} · {s.state === "stopped" ? `${s.stopNote} on ${shareDay(s.stoppedAt ?? s.createdAt)}` : `${s.state === "expired" ? "ended" : "until"} ${shareDay(s.expiresAt)}`} · {s.openCount ? `opened ${s.openCount} time${s.openCount === 1 ? "" : "s"}` : "not opened yet"}{s.hasPin ? "" : " · no PIN"}</p>
      {s.state === "active" && emailNote(s) ? <p className="text-foreground-600">{emailNote(s)}</p> : null}
    </div>
    {s.state === "active" ? <div className="flex gap-2">
      <button type="button" className={small} data-testid="share-again" disabled={!s.link} onClick={() => setAgain(s)}>Share card</button>
      <button type="button" data-testid="share-stop" className="rounded-md px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={busy} onClick={() => void stop(s)}>Stop</button>
    </div> : null}
  </li>;
  return <div className="space-y-6" data-testid="my-certificates">
    <PageHeading eyebrow="Certificates" title="My certificates" description="View, download and share your official certificates." />
    {data === null ? (error ? <PortalError message={error} onRetry={() => void load()} /> : <PortalLoading label="Loading your certificates…" />) : <>
      {data.certificates.length ? <ul className="space-y-3">{data.certificates.map((c) => <li key={c.id} data-testid="my-certificate" className={card}>
        <i className="ri-award-line text-2xl text-primary-600" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold text-foreground-950">{c.courseCode} {c.courseName}</p>
          <p className="text-foreground-600">{kindName(c.kind)}{c.kind === "statement" ? ` · ${unitsOnIt(c)}` : ""} · {shareDay(c.issuedAt)}</p>
          {c.revokedAt ? <p className="font-semibold text-red-700">Revoked: this document is not valid</p> : !c.hasOfficialCopy ? <p className="text-amber-800">You can share it once the college stores the official PDF.</p> : null}
          {c.isTest ? <p className="font-semibold text-red-800">TEST: not a real certificate</p> : null}
          {/* // rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): the completion letter shows under its valid certificate; no configurable value. */}
          {!c.revokedAt && c.letters?.length ? <button type="button" data-testid="my-letter" className="mt-1 text-sm font-semibold text-primary-700 hover:underline" onClick={() => setLetter(c.letters![0].id)}>Completion letter</button> : null}
        </div>
        {!c.revokedAt ? <div className="flex gap-2">
          <button type="button" data-testid="certificate-view" className={small} onClick={() => setPreview(c)}>View</button>
          <button type="button" data-testid="share-open" className={small} disabled={!c.hasOfficialCopy} onClick={() => setCarding(c)}>Share</button>
        </div> : null}
      </li>)}</ul> : <PortalEmpty icon="ri-award-line" title="No certificates yet" message="Your certificate appears here when the college issues it." />}
      {data.shares.length ? <section className="space-y-3">
        <h2 className="font-heading text-lg font-semibold text-foreground-950">Private cards</h2>
        {active.length ? <ul className="space-y-3">{active.map(link)}</ul> : null}
        {ended.length ? <details data-testid="ended-shares"><summary className="cursor-pointer text-sm font-semibold text-foreground-700">Ended cards ({ended.length})</summary><ul className="mt-3 space-y-3">{ended.map(link)}</ul></details> : null}
      </section> : null}
    </>}
    {preview ? <PdfDrawer title={`${kindName(preview.kind)} · ${preview.certificateNo}`} fileName={fileNameOf(preview)} load={() => documentPdfBlob(preview)} onClose={() => setPreview(null)} testId="my-certificate-drawer"
      more={<button type="button" data-testid="badge-open" className={`${small} py-2`} onClick={() => setBadge(preview)}>Digital badge</button>} /> : null}
    {letter ? <PdfDrawer title="Completion letter" fileName="Completion-letter.pdf" load={async () => (await letterBlob(letter)).blob} onClose={() => setLetter(null)} testId="my-letter-drawer" /> : null}
    {carding ? <CertificateCardDrawer certificate={carding} onClose={() => setCarding(null)} onPrivate={() => { setSharing(carding.id); setCarding(null); }} /> : null}
    {sharing && data ? <ShareCertificatesDrawer certificates={shareable} first={sharing} maxDays={data.maxDays} onClose={() => setSharing(null)} onMade={() => void load()} /> : null}
    {again ? <PictureCardDrawer testId="private-card-drawer" onClose={() => setAgain(null)} make={(inst) => privateCard(again, inst)} message={PRIVATE_CARD_MESSAGE} alt="Card that opens your documents" /> : null}
    {badge ? <BadgeDrawer certificate={badge} onClose={() => setBadge(null)} /> : null}
    <Toast message={message} onDismiss={dismiss} />
  </div>;
}
