import { brandText } from "@/lib/brandText";
import { otherRto } from "@/lib/rto";
import { ownColour } from "@/lib/ownColour";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useInstitution } from "@/lib/digitalId";
import { formatPhone } from "../../supabase/functions/_shared/validation/phone";
import { bookingAddress, cardPublic, cardVcf, hoursText, telHref, waHref, type PublicCard } from "@/lib/businessCard";

/**
 * BUSINESS-CARD (owner 2026-12-23): the page a business card's QR or link opens (no sign-in). It shows only what the person turned on
 * (the server never sends the rest): Save contact (.vcf), Call, Email, WhatsApp, and Book a meeting when their booking page is on.
 * A card that is off or unknown shows "This card is no longer active" with SLIT's main contact only. Not indexed.
 */
export default function BusinessCardPage() {
  const { slug = "" } = useParams();
  const inst = useInstitution();
  const [card, setCard] = useState<PublicCard | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots"; meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    const title = document.title;
    return () => { meta.remove(); document.title = title; };
  }, []);
  useEffect(() => {
    let live = true;
    cardPublic(slug).then((c) => { if (!live) return; setCard(c); document.title = c.active ? `${c.name}, business card` : "Business card"; })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "This card could not be opened now."); });
    return () => { live = false; };
  }, [slug]);

  const onWhite = { color: ownColour().onWhite };
  const shell = (body: React.ReactNode) => (
    <main className="min-h-screen bg-[#F1F2F4] text-[#23282D]">
      <div className="h-2" style={{ backgroundColor: ownColour().bg }} />
      <div className="mx-auto flex w-full max-w-[480px] flex-col gap-5 px-5 py-6">{body}</div>
    </main>
  );
  const logo = inst?.logo ? <img src={inst.logo} alt={inst.name || brandText("SLIT")} className="h-[46px] w-[180px] object-contain object-left" /> : null;
  if (error) return shell(<p role="alert" className="text-[17px]">{error}</p>);
  if (!card) return shell(<p className="text-[17px] text-[#55595E]">Opening the card…</p>);
  const i = card.institution;
  if (!card.active) {
    return shell(<>
      {logo}
      {/* // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value. */}
      <h1 className="m-0 font-heading text-2xl font-bold" data-testid="card-inactive">{"busy" in card && card.busy ? "Too many opens from this device. Wait a few minutes and try again." : "This card is no longer active"}</h1>
      {i ? <div className="flex flex-col gap-3 rounded-2xl bg-white p-5 text-[15px]">
        <p className="m-0 font-semibold">Contact {i.name}</p>
        {i.phone ? <a href={telHref(i.phone)} className="font-semibold" style={onWhite}>{i.phone}</a> : null}
        {i.email ? <a href={`mailto:${i.email}`} className="font-semibold" style={onWhite}>{i.email}</a> : null}
        {i.address ? <span className="text-[#55595E]">{i.address}</span> : null}
      </div> : null}
    </>);
  }
  const saveContact = () => {
    const blob = new Blob([cardVcf(card, window.location.href)], { type: "text/vcard;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${card.name.replace(/[^A-Za-z0-9 -]/g, "").trim() || "contact"}.vcf`;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const action = "flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl bg-white text-sm font-semibold";
  return shell(<>
    <div className="flex items-start justify-between gap-4">
      {card.photo ? <img src={card.photo} alt={`Photo of ${card.name}`} className="h-[120px] w-[90px] rounded-xl object-cover" data-testid="card-photo" /> : <span />}
      {logo}
    </div>
    <div className="flex flex-col gap-1">
      <h1 className="m-0 font-heading text-[28px] font-bold leading-tight" data-testid="card-name">{card.name}</h1>
      <span className="text-[17px] text-[#3A3D41]">{card.title}</span>
    </div>
    <button type="button" onClick={saveContact} data-testid="card-save-contact" className="min-h-[52px] rounded-xl text-base font-semibold" style={{ backgroundColor: otherRto() ? ownColour().bg : "#B84A0C", color: otherRto() ? ownColour().ink : "#FFFFFF" }}>Save contact</button>
    <div className="grid grid-cols-3 gap-3">
      {card.office || card.mobile ? <a href={telHref(card.office ?? card.mobile ?? "")} className={action} style={onWhite} data-testid="card-call"><i className="ri-phone-line text-2xl" aria-hidden="true" />Call</a> : null}
      {card.email ? <a href={`mailto:${card.email}`} className={action} style={onWhite} data-testid="card-email"><i className="ri-mail-line text-2xl" aria-hidden="true" />Email</a> : null}
      {card.whatsapp ? <a href={waHref(card.whatsapp)} target="_blank" rel="noreferrer" className={action} style={onWhite} data-testid="card-whatsapp"><i className="ri-whatsapp-line text-2xl" aria-hidden="true" />WhatsApp</a> : null}
    </div>
    <dl className="m-0 flex flex-col divide-y divide-[#DFE2E5] rounded-2xl bg-white px-5 text-[15px]" data-testid="card-details">
      {card.office ? <Row k="Office" v={formatPhone(card.office)} /> : null}
      {card.mobile ? <Row k="Mobile" v={formatPhone(card.mobile)} /> : null}
      {card.email ? <Row k="Email" v={card.email} /> : null}
      {i.address ? <Row k="Campus" v={i.address} /> : null}
    </dl>
    {card.bookingUrl || card.booking ? <div className="flex flex-col gap-1" data-testid="card-booking">
      <a href={card.bookingUrl || bookingAddress(card.booking!)} target={card.bookingUrl ? "_blank" : undefined} rel={card.bookingUrl ? "noreferrer" : undefined}
        className="flex min-h-[52px] items-center justify-center rounded-xl border border-[#9BA1A7] bg-white font-semibold text-[#23282D]" data-testid="card-book">Book a meeting</a>
      {/* // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value. */}
      {hoursText(card.bookingHours).length ? <p className="m-0 text-center text-sm text-[#55595E]" data-testid="card-hours">Available {hoursText(card.bookingHours).join(" · ")} {brandText("(Melbourne time)")}</p> : null}
    </div> : null}
    <p className="m-0 text-center text-xs text-[#55595E]">{[i.name, i.rto ? `RTO ${i.rto}` : "", i.cricos ? `CRICOS ${i.cricos}` : ""].filter(Boolean).join(" · ")}</p>
  </>);
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-4 py-3"><dt className="text-[#55595E]">{k}</dt><dd className="m-0 min-w-0 break-words text-right [overflow-wrap:anywhere]">{v}</dd></div>;
}
