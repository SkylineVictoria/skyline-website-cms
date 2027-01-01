// OFFICE-QR (owner 2026-12-24): HR settings › Divisions › Office QR: see the code, print the poster, or make a new code.
// rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): screen only; Admins only, checked in the database.
import { melDay } from "@/lib/annualReports";
import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import { officeCode, officeName, type OfficeCode } from "@/lib/attendance";
import { qrSvg } from "@/lib/digitalId";
import { officePoster } from "@/lib/officeQr";
import { fmtDate } from "@/lib/hrTime";

export default function OfficeQr({ division, on, onClose }: { division: { id: string; name: string }; on: boolean; onClose: () => void }) {
  const [code, setCode] = useState<OfficeCode | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const get = useCallback(async (fresh: boolean) => {
    setBusy(true); setError("");
    try { setCode(await officeCode(division.id, fresh)); setAsking(false); } catch (e) { setError(e instanceof Error ? e.message : "The QR code could not be opened."); } finally { setBusy(false); }
  }, [division.id]);
  useEffect(() => { void get(false); }, [get]);
  if (printing && code) return <PdfDrawer title={`Office QR: ${division.name}`} fileName={`office-qr-${division.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`} testId="office-qr-pdf" load={() => officePoster(code)} onClose={() => setPrinting(false)} />;
  return <Modal open title={`Office QR: ${division.name}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button icon="ri-printer-line" disabled={!code || busy} onClick={() => setPrinting(true)} data-testid="office-qr-print">Print</Button></>}>
    {error ? <p role="alert" className="mb-3 text-sm text-foreground-950">{error}</p> : null}
    {!code ? (error ? null : <LoadingState variant="panel" />) : <div className="space-y-4 text-sm text-foreground-800">
      {/* -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): screen only; no configurable value. */}
      {on ? null : <p className="rounded-md border border-background-300 bg-background-100 px-3 py-2 text-foreground-950">Attendance is off, so a scan punches nobody in yet.</p>}
      <div className="mx-auto w-64" role="img" aria-label={`QR code of ${officeName(code.division)}`} data-testid="office-qr" data-link={code.link} dangerouslySetInnerHTML={{ __html: qrSvg(code.link) }} />
      <p>Print it and put it on the wall. Staff scan it with their phone camera and are punched in. The first time, they sign in.</p>
      <p>The phone must be at the office, so a photo of the code does not work from home. If a phone gives no location, the person is punched in and their manager checks it.</p>
      <p className="text-foreground-600">Made {fmtDate(melDay(code.madeAt))}</p>
      {asking ? <div className="rounded-md border border-background-300 bg-background-100 p-3"><p>The printed code stops working at once. You need to print and hang the new one.</p>
        <div className="mt-3 flex gap-2"><Button size="sm" disabled={busy} onClick={() => void get(true)} data-testid="office-qr-new-yes">Make a new code</Button><Button size="sm" variant="outline" onClick={() => setAsking(false)}>Keep this one</Button></div></div>
        : <Button size="sm" variant="outline" onClick={() => setAsking(true)} data-testid="office-qr-new">Make a new code</Button>}
    </div>}
  </Modal>;
}
