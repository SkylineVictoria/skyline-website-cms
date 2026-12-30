import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { makeBadge } from "@/lib/certificateBadge";
import { linkedInUrl } from "@/lib/certificateShareCore";
import { saveFile, verifyCodeOf, verifyUrlFor } from "@/lib/certificateIssue";
import { kindName, type MyCertificate } from "@/lib/certificateShare";

/** CERT-BADGE: the student's digital badge of one document: see it, download it, add the certificate to LinkedIn. The places of the picture
 * and the buttons are there from the start, so nothing moves when the badge is ready (CERT-CALM). */
export default function BadgeDrawer({ certificate: c, onClose }: { certificate: MyCertificate; onClose: () => void }) {
  const [badge, setBadge] = useState<{ file: Blob; url: string; linkedIn: string | null } | null>(null);
  const [error, setError] = useState("");
  const make = useCallback(async () => {
    setError("");
    try {
      const [file, code] = await Promise.all([makeBadge(c.id), verifyCodeOf(c.id)]);
      setBadge({ file, url: URL.createObjectURL(file), linkedIn: code ? linkedInUrl(c, verifyUrlFor(code)) : null });
    } catch (e) { setError(e instanceof Error ? e.message : "Your badge could not be made now. Please try again."); }
  }, [c]);
  useEffect(() => { void make(); }, [make]);
  useEffect(() => () => { if (badge) URL.revokeObjectURL(badge.url); }, [badge]);
  return <Drawer title="Digital badge" onClose={onClose} width="narrow" testId="badge-drawer">
    <div className="space-y-3 pt-6 text-sm">
      <div className="mx-auto flex h-64 w-64 items-center justify-center text-center">
        {badge ? <img src={badge.url} alt={`Digital badge: ${kindName(c.kind)}, ${c.courseCode} ${c.courseName}`} className="h-64 w-64" data-testid="badge-picture" />
          : error ? <div role="alert" className="text-red-700"><p>{error}</p><button type="button" className="mt-2 font-semibold underline" onClick={() => void make()}>Try again</button></div>
          // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
          : <p role="status" className="text-foreground-600">Making your badge…</p>}
      </div>
      <button type="button" data-testid="badge-download" disabled={!badge} className="w-full rounded-md bg-primary-600 px-4 py-2.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50" onClick={() => badge && saveFile(badge.file, `${c.certificateNo.replace(/[^A-Za-z0-9-]/g, "")}-badge.png`)}>Download badge</button>
      <a href={badge?.linkedIn ?? undefined} aria-disabled={!badge?.linkedIn} target="_blank" rel="noopener noreferrer" data-testid="badge-linkedin" className={`block w-full rounded-md border border-background-300 px-4 py-2.5 text-center font-semibold text-foreground-800 ${badge?.linkedIn ? "hover:bg-background-100" : "opacity-50"}`}>Add to LinkedIn</a>
      <p className="pt-1 text-foreground-600">Send the file you download. A screenshot loses the signed record.</p>
      <details className="text-foreground-600"><summary className="cursor-pointer font-semibold text-foreground-800">What is in it?</summary>
        <p className="mt-1">{brandText("Your name, the course and the document number, signed by Skyline. Not your contact details, date of birth or results. An employer can check it on Skyline's Check a certificate page.")}</p></details>
    </div>
  </Drawer>;
}
