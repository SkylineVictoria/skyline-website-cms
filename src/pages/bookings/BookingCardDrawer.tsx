import { brandText } from "@/lib/brandText";
import PictureCardDrawer from "@/components/ui/PictureCardDrawer";
import { drawShareCard } from "@/lib/shareCard";
import type { BookingMe, MeetingType } from "@/lib/bookingApi";

/** SHARE-CARDS: someone's booking page, or one meeting type of it, as a picture card; the QR code opens it. */
export default function BookingCardDrawer({ me, type, onClose }: { me: BookingMe; type?: MeetingType; onClose: () => void }) {
  const host = me.host!;
  // rule-policy: technical share-cards 2026-12-23 owner (SHARE-CARDS): the words on a booking card; no configurable value.
  const place = type?.locationKind === "phone" ? "Phone call" : type?.locationKind === "video" ? "Video call" : "In person";
  return <PictureCardDrawer testId="booking-card-drawer" onClose={onClose} alt={`Card: book a meeting with ${host.displayName}`}
    message={brandText(`Book a meeting with ${host.displayName}, Skyline Institute of Technology. Scan the code on the card to choose a time.`)}
    make={(inst) => drawShareCard({
      // rule-policy: technical share-cards 2026-12-23 owner (SHARE-CARDS): display of a card and its buttons; no configurable value.
      kind: "Book a meeting", title: host.displayName, lead: host.headline, main: type?.name, details: type ? [`${type.duration} minutes`, place] : [],
      url: `${me.origin}/book/${host.handle}${type ? `/${type.slug}` : ""}`, scan: "Scan to choose a time", fileName: `${host.displayName} booking`,
    }, inst)}>
    <p>The person scans the code and picks a time that suits them.</p>
  </PictureCardDrawer>;
}
