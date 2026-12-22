import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { makeBadge } from "@/lib/certificateBadge";
import { linkedInUrl } from "@/lib/certificateShareCore";
import { saveFile, verifyCodeOf, verifyUrlFor } from "@/lib/certificateIssue";
import { kindName, type MyCertificate } from "@/lib/certificateShare";

/** CERT-BADGE: the student's digital badge of one document: see it, download it, add the certificate to LinkedIn. */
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
    <div className="space-y-4 pt-4 text-sm">
      {error ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-red-700"><p>{error}</p><button type="button" className="mt-2 font-semibold underline" onClick={() => void make()}>Try again</button></div>
        // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
        : !badge ? <p role="status" className="py-16 text-center text-foreground-600">Making your badge…</p> : <>
          <img src={badge.url} alt={`Digital badge: ${kindName(c.kind)}, ${c.courseCode} ${c.courseName}`} className="mx-auto h-64 w-64" data-testid="badge-picture" />
          <button type="button" data-testid="badge-download" className="w-full rounded-md bg-primary-600 px-4 py-2.5 font-semibold text-white hover:bg-primary-700" onClick={() => saveFile(badge.file, `${c.certificateNo.replace(/[^A-Za-z0-9-]/g, "")}-badge.png`)}>Download badge</button>
          {badge.linkedIn ? <a href={badge.linkedIn} target="_blank" rel="noopener noreferrer" data-testid="badge-linkedin" className="block w-full rounded-md border border-background-300 px-4 py-2.5 text-center font-semibold text-foreground-800 hover:bg-background-100">Add to LinkedIn</a> : null}
          <div className="space-y-2 text-foreground-600">
            <p>The picture holds a signed record of your {kindName(c.kind)}. Upload it to a badge wallet, or give it to an employer, who can check it on Skyline's Check a certificate page.</p>
            <p>It shows your name, the course and the document number. It does not hold your contact details, date of birth or results.</p>
            <p>A screenshot, or a copy saved by a photo or chat app, can lose the signed record. Send the file you downloaded.</p>
          </div></>}
    </div>
  </Drawer>;
}
