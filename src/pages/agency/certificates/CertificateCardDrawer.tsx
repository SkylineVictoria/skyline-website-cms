import { brandText } from "@/lib/brandText";
import PictureCardDrawer from "@/components/ui/PictureCardDrawer";
import { certificateCard, type CardDocument } from "@/lib/certificateCard";
import { cardMessage } from "@/lib/certificateShareCore";

/** CERT-CARD: the certificate as a picture card. The student can also make a private card for the full PDF (onPrivate). */
export default function CertificateCardDrawer({ certificate: c, onClose, onPrivate }: { certificate: CardDocument; onClose: () => void; onPrivate?: () => void }) {
  return <PictureCardDrawer testId="certificate-card-drawer" onClose={onClose} make={(inst) => certificateCard(c, inst)} message={cardMessage(c, !onPrivate)}
    alt={`Card: ${c.studentName}, ${c.courseCode} ${c.courseName}`}>
    <p>The card shows {onPrivate ? "your" : "the student's"} {brandText("name, the course and the document number. Anyone who gets it can scan the code to check it with Skyline.")}</p>
    {onPrivate ? <details><summary className="cursor-pointer font-semibold text-foreground-800">Need to send the full PDF?</summary>
      <p className="mt-1">Open View on the certificate and press Download, or{" "}
        <button type="button" data-testid="card-private-link" className="font-semibold text-primary-700 hover:underline" onClick={onPrivate}>make a private card with a PIN</button>.</p></details> : null}
  </PictureCardDrawer>;
}
