import { useCallback, useEffect, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import { saveFile } from "@/lib/certificateIssue";
import { useInstitution, type Institution } from "@/lib/digitalId";

const second = "w-full rounded-md border border-background-300 bg-white px-4 py-2.5 font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
const first = "w-full rounded-md bg-primary-600 px-4 py-2.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50";

/** The picture of a card with its buttons: sent by the phone's own share screen, or copied / saved on a computer. No link is sent. The card's
 * place and the buttons are there from the start, so nothing moves when it is ready (CERT-CALM). */
export function PictureCard({ make: build, alt, message }: { make: (inst: Institution) => Promise<File>; alt: string; message: string }) {
  const inst = useInstitution();
  const [make] = useState(() => build);
  const [card, setCard] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const draw = useCallback(async () => {
    if (!inst) return;
    setError("");
    try { const file = await make(inst); setCard({ file, url: URL.createObjectURL(file) }); }
    catch (e) { setError(e instanceof Error ? e.message : "The card could not be made. Please try again."); }
  }, [make, inst]);
  useEffect(() => { void draw(); }, [draw]);
  useEffect(() => () => { if (card) URL.revokeObjectURL(card.url); }, [card]);
  // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): what this device can do with a picture; no configurable value.
  const canSend = typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "card.png", { type: "image/png" })] });
  const canCopy = typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;
  const send = async () => {
    if (!card) return;
    try { await navigator.share({ files: [card.file], text: message }); }
    // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): closing the share screen is not an error; no configurable value.
    catch (e) { if ((e as { name?: string })?.name !== "AbortError") setNote("It could not be sent from here. Save the picture and send that."); }
  };
  const copy = async () => {
    if (!card) return;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": card.file })]); setNote("Card copied. Paste it into WhatsApp, an email or a post."); }
    catch { setNote("The card could not be copied here. Save the picture and send that."); }
  };
  return <div className="space-y-3 text-sm">
    <div className="flex aspect-[16/9] w-full items-center justify-center overflow-hidden rounded-md border border-background-300 bg-white text-center">
      {card ? <img src={card.url} alt={alt} className="h-full w-full" data-testid="card-picture" />
        : error ? <div role="alert" className="p-3 text-red-700"><p>{error}</p><button type="button" className="mt-2 font-semibold underline" onClick={() => void draw()}>Try again</button></div>
        // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): display of the card and its buttons; no configurable value.
        : <p role="status" className="text-foreground-600">Making your card…</p>}
    </div>
    {canSend ? <button type="button" data-testid="card-send" className={first} disabled={!card} onClick={() => void send()}>Share card</button> : null}
    {/* // rule-policy: technical share-cards 2026-12-23 owner (SHARE-CARDS): display of the buttons; no configurable value. */}
    {canCopy ? <button type="button" data-testid="card-copy" className={canSend ? second : first} disabled={!card} onClick={() => void copy()}>Copy card</button> : null}
    <button type="button" data-testid="card-save" className={canSend || canCopy ? second : first} disabled={!card} onClick={() => { if (card) { saveFile(card.file, card.file.name); setNote("Picture saved. Attach it to your message or post."); } }}>Save picture</button>
    {/* // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): display of the card and its buttons; no configurable value. */}
    <p role="status" className="min-h-5 font-semibold text-green-800">{note}</p>
  </div>;
}

/** SHARE-CARDS: the card in a drawer, with a line on what the person who gets it can do. */
// rule-policy: technical share-cards 2026-12-23 owner (SHARE-CARDS): the shared drawer; no configurable value.
export default function PictureCardDrawer({ title = "Share as a card", children, onClose, testId = "picture-card-drawer", ...card }: {
  title?: string; children?: ReactNode; onClose: () => void; testId?: string; make: (inst: Institution) => Promise<File>; alt: string; message: string;
}) {
  return <Drawer title={title} onClose={onClose} width="narrow" layer="z-[70]" testId={testId}>
    <div className="space-y-3 pb-4 pt-6 text-sm text-foreground-600"><PictureCard {...card} />{children}</div>
  </Drawer>;
}
