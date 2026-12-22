import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import Drawer from "@/components/ui/Drawer";
import PdfPages from "@/components/signing/PdfPages";
import { PageHeading, PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { documentPdfBlob, downloadDocument } from "@/lib/certificateIssue";
import { emailNote, kindName, myCertificates, shareDay, stopShare, type CertificateShare, type MyCertificate, type MyCertificates } from "@/lib/certificateShare";
import ShareStatePill from "@/components/certificates/ShareStatePill";
import ShareCertificatesDrawer from "./ShareCertificatesDrawer";
import BadgeDrawer from "./BadgeDrawer";

const small = "rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";

/** Student portal › My certificates (CERT-SHARE, owner 2026-12-22): the student's certificates, and the links they share them with. */
export default function MyCertificatesPage() {
  const [data, setData] = useState<MyCertificates | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<{ c: MyCertificate; url: string } | null>(null);
  const [badge, setBadge] = useState<MyCertificate | null>(null);
  const [sharing, setSharing] = useState<{ first: string | null } | null>(null);
  const load = useCallback(async () => {
    try { setData(await myCertificates()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Your certificates could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const run = async (key: string, work: () => Promise<string | void>) => {
    setBusy(key); setNote("");
    try { setNote((await work()) || ""); } catch (e) { setNote(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(""); }
  };
  const copy = (s: CertificateShare) => run(s.id, async () => {
    try { await navigator.clipboard.writeText(s.link ?? ""); return "Link copied."; } catch { return `Copy this link: ${s.link}`; }
  });
  const stop = (s: CertificateShare) => {
    if (!window.confirm("Stop sharing? The link stops working at once and cannot be turned on again.")) return;
    void run(s.id, async () => { await stopShare(s.id); await load(); return "Sharing stopped."; });
  };
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): a valid certificate with its official copy can be shared, as the database checks; no configurable value.
  const shareable = (data?.certificates ?? []).filter((c) => !c.revokedAt && c.hasOfficialCopy);
  return <div className="space-y-6" data-testid="my-certificates">
    <PageHeading eyebrow="Certificates" title="My certificates" description="Your official certificates and statements. Download them, share them safely with an employer, or get a digital badge for LinkedIn."
      action={shareable.length ? <button type="button" data-testid="share-open" className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700" onClick={() => setSharing({ first: null })}><i className="ri-share-forward-line mr-1" aria-hidden="true" />Share</button> : undefined} />
    {error ? <PortalError message={error} onRetry={() => void load()} /> : data === null ? <PortalLoading label="Loading your certificates…" /> : <>
      {note ? <p role="status" className="break-all rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm">{note}</p> : null}
      {data.certificates.length ? <ul className="space-y-3">{data.certificates.map((c) => <li key={c.id} data-testid="my-certificate" className="flex flex-wrap items-center gap-3 rounded-card border border-background-200 bg-background-50 p-4">
        <i className="ri-award-line text-2xl text-primary-600" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56 text-sm">
          <p className="font-semibold text-foreground-950">{c.courseCode} {c.courseName}</p>
          <p className="text-foreground-600">{kindName(c.kind)} · No. {c.certificateNo} · {shareDay(c.issuedAt)}</p>
          {c.revokedAt ? <p className="font-semibold text-red-700">Revoked: this document is not valid</p> : !c.hasOfficialCopy ? <p className="text-amber-800">The college still has to store the official PDF. You can share it after that.</p> : null}
        </div>
        {!c.revokedAt ? <div className="flex flex-wrap gap-2">
          <button type="button" className={small} disabled={!!busy} onClick={() => void run(`v${c.id}`, async () => { setPreview({ c, url: URL.createObjectURL(await documentPdfBlob(c)) }); })}>{busy === `v${c.id}` ? "Opening…" : "View"}</button>
          <button type="button" className={small} disabled={!!busy} onClick={() => void run(`d${c.id}`, async () => { await downloadDocument(c); })}>{busy === `d${c.id}` ? "Downloading…" : "Download"}</button>
          <button type="button" className={small} disabled={!!busy || !c.hasOfficialCopy} onClick={() => setSharing({ first: c.id })}>Share</button>
          <button type="button" data-testid="badge-open" className={small} disabled={!!busy} onClick={() => setBadge(c)}>Digital badge</button>
        </div> : null}
      </li>)}</ul> : <PortalEmpty icon="ri-award-line" title="No certificates yet" message="Your certificate appears here when the college issues it." />}
      {data.certificates.length ? <section>
        <h2 className="mb-2 font-heading text-lg font-semibold text-foreground-950">Shared links</h2>
        {data.shares.length ? <ul className="space-y-3">{data.shares.map((s) => <li key={s.id} data-testid="my-share" className="flex flex-wrap items-start gap-3 rounded-card border border-background-200 bg-background-50 p-4 text-sm">
          <div className="min-w-0 flex-1 basis-56">
            <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground-950">{s.recipientName || s.recipientEmail || "Link you copied"}<ShareStatePill state={s.state} /></p>
            <p className="text-foreground-700">{s.documents.map((d) => `${kindName(d.kind)} ${d.courseCode}`).join(", ")}</p>
            <p className="text-foreground-600">{s.state === "stopped" ? `${s.stopNote} on ${shareDay(s.stoppedAt ?? s.createdAt)}` : `${s.state === "expired" ? "Ended" : "Works until"} ${shareDay(s.expiresAt)}`} · {s.hasPin ? "PIN" : "No PIN"} · {s.openCount ? `opened ${s.openCount} time${s.openCount === 1 ? "" : "s"}, last on ${shareDay(s.lastOpenedAt ?? s.createdAt)}` : "not opened yet"}</p>
            {s.state === "active" && emailNote(s) ? <p className="text-foreground-600">{emailNote(s)}</p> : null}
          </div>
          {s.state === "active" ? <div className="flex flex-wrap gap-2">
            <button type="button" className={small} disabled={!!busy} onClick={() => void copy(s)}>Copy link</button>
            <button type="button" data-testid="share-stop" className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={!!busy} onClick={() => stop(s)}>Stop sharing</button>
          </div> : null}
        </li>)}</ul> : <p className="text-sm text-foreground-600">You have not shared a certificate yet.</p>}
      </section> : null}
    </>}
    {preview ? <Drawer title={`${kindName(preview.c.kind)} · ${preview.c.courseCode}`} onClose={() => setPreview(null)} width="full" testId="my-certificate-drawer"
      actions={<button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white" onClick={() => void run("d", async () => { await downloadDocument(preview.c); })}>Download PDF</button>}>
      <div className="mt-4 space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={preview.url} maxWidth={900} /></div></Drawer> : null}
    {sharing && data ? <ShareCertificatesDrawer certificates={shareable} first={sharing.first} maxDays={data.maxDays} onClose={() => setSharing(null)} onMade={() => void load()} /> : null}
    {badge ? <BadgeDrawer certificate={badge} onClose={() => setBadge(null)} /> : null}
  </div>;
}
