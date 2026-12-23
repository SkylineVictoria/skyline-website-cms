import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { certificateCard } from "@/lib/certificateCard";
import { cardMessage } from "@/lib/certificateShareCore";
import { saveFile } from "@/lib/certificateIssue";
import { useInstitution } from "@/lib/digitalId";
import type { MyCertificate } from "@/lib/certificateShare";

const second = "w-full rounded-md border border-background-300 bg-white px-4 py-2.5 font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
const first = "w-full rounded-md bg-primary-600 px-4 py-2.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50";

/** CERT-CARD: the certificate as a picture card, sent by the phone's own share screen, or copied / saved on a computer. No link is sent. The
 * card's place and the buttons are there from the start, so nothing moves when it is ready (CERT-CALM). */
export default function CertificateCardDrawer({ certificate: c, onClose, onLink }: { certificate: MyCertificate; onClose: () => void; onLink: () => void }) {
  const inst = useInstitution();
  const [card, setCard] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const make = useCallback(async () => {
    if (!inst) return;
    setError("");
    try { const file = await certificateCard(c, inst); setCard({ file, url: URL.createObjectURL(file) }); }
    catch (e) { setError(e instanceof Error ? e.message : "The card could not be made. Please try again."); }
  }, [c, inst]);
  useEffect(() => { void make(); }, [make]);
  useEffect(() => () => { if (card) URL.revokeObjectURL(card.url); }, [card]);
  // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): what this device can do with a picture; no configurable value.
  const canSend = typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "card.png", { type: "image/png" })] });
  const canCopy = typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;
  const send = async () => {
    if (!card) return;
    try { await navigator.share({ files: [card.file], text: cardMessage(c) }); }
    // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): closing the share screen is not an error; no configurable value.
    catch (e) { if ((e as { name?: string })?.name !== "AbortError") setNote("It could not be sent from here. Save the picture and send that."); }
  };
  const copy = async () => {
    if (!card) return;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": card.file })]); setNote("Card copied. Paste it into WhatsApp, an email or a post."); }
    catch { setNote("The card could not be copied here. Save the picture and send that."); }
  };
  return <Drawer title="Share as a card" onClose={onClose} width="narrow" testId="certificate-card-drawer">
    <div className="space-y-3 pt-6 text-sm">
      <div className="flex aspect-[16/9] w-full items-center justify-center overflow-hidden rounded-md border border-background-300 bg-white text-center">
        {card ? <img src={card.url} alt={`Card: ${c.studentName}, ${c.courseCode} ${c.courseName}`} className="h-full w-full" data-testid="card-picture" />
          : error ? <div role="alert" className="p-3 text-red-700"><p>{error}</p><button type="button" className="mt-2 font-semibold underline" onClick={() => void make()}>Try again</button></div>
          // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): display of the card and its buttons; no configurable value.
          : <p role="status" className="text-foreground-600">Making your card…</p>}
      </div>
      {canSend ? <button type="button" data-testid="card-send" className={first} disabled={!card} onClick={() => void send()}>Share card</button> : null}
      {canCopy ? <button type="button" data-testid="card-copy" className={canSend ? second : first} disabled={!card} onClick={() => void copy()}>Copy card</button> : null}
      <button type="button" data-testid="card-save" className={canSend || canCopy ? second : first} disabled={!card} onClick={() => { if (card) { saveFile(card.file, card.file.name); setNote("Picture saved. Attach it to your message or post."); } }}>Save picture</button>
      {/* // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): display of the card and its buttons; no configurable value. */}
      <p role="status" className="min-h-5 font-semibold text-green-800">{note}</p>
      <p className="text-foreground-600">The card shows your name, the course and the document number. Anyone who gets it can scan the code to check it with Skyline.</p>
      <details className="text-foreground-600"><summary className="cursor-pointer font-semibold text-foreground-800">Need to send the full PDF?</summary>
        <p className="mt-1">Open View on the certificate and press Download, or{" "}
          <button type="button" data-testid="card-private-link" className="font-semibold text-primary-700 hover:underline" onClick={onLink}>make a private link with a PIN</button>.</p></details>
    </div>
  </Drawer>;
}
