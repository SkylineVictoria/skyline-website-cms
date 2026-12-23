import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import DigitalIdScreen from "@/components/digitalId/DigitalIdScreen";
import { useDataChanged } from "@/lib/liveData";
import { idPhotoUrl, qrSvg, useInstitution } from "@/lib/digitalId";
import { cardPicture, cardShareText } from "@/lib/cardShare";
import { bookingAddress, buildBusinessCardPdf, cardAddress, cardAdminSave, cardMine, cardSave, cardSignature, type CardShow, type MyCard } from "@/lib/businessCard";
import { bookingMe, saveBookingHost, saveTrainerAvailability, trainerAvailability, type AvailabilityRow, type BookingMe, type TimeOffRow } from "@/lib/bookingApi";
import { HoursCard } from "@/pages/bookings/AvailabilityCards";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { formatPhone, phoneProblem } from "../../../supabase/functions/_shared/validation/phone";

/** BUSINESS-CARD (owner 2026-12-23): "My cards" for staff and trainers: the photo ID and the business card (share, print, email signature,
 *  choose what shows). Used by the staff portal page and the CMS name menu drawer. */
export default function MyCards() {
  const [tab, setTab] = useState<"id" | "card">(() => (new URLSearchParams(window.location.search).get("tab") === "card" ? "card" : "id"));
  return (
    <div className="mx-auto flex w-full max-w-[420px] flex-col gap-4">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-background-200 p-1" role="tablist" aria-label="My cards">
        {([["id", "Staff ID"], ["card", "Business card"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`my-cards-${k}`}
            className={`min-h-[44px] rounded-lg text-[15px] font-semibold ${tab === k ? "bg-white text-foreground-900 shadow-sm" : "text-foreground-700"}`}>{label}</button>
        ))}
      </div>
      {tab === "id" ? <DigitalIdScreen kind="staff" /> : <BusinessCardPanel />}
    </div>
  );
}

const ROWS: { key: keyof CardShow; label: string }[] = [
  { key: "photo", label: "Photo" }, { key: "office", label: "Office phone" }, { key: "email", label: "Work email" },
  { key: "whatsapp", label: "WhatsApp" }, { key: "booking", label: "Book a meeting" }, { key: "mobile", label: "Personal mobile" },
];

function BusinessCardPanel() {
  const inst = useInstitution();
  const [c, setC] = useState<MyCard | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const load = useCallback(async () => {
    // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
    try { setC(await cardMine()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Your card could not be opened."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const url = c ? cardAddress(c.slug) : "";
  const qr = useMemo(() => (url ? qrSvg(url) : ""), [url]);
  const flash = (t: string) => { setNote(t); window.setTimeout(() => setNote(""), 4000); };
  const share = async () => {
    if (!c) return;
    try {
      // CARD-SHARE: the card picture with "Book a meeting" and the links; without picture sharing (most computers) the picture is saved
      // and WhatsApp opens with the message ready to send with it.
      const text = cardShareText(c, url);
      const file = new File([await cardPicture(c, qr, inst?.logo ?? null)], `${c.name.replace(/[^A-Za-z0-9 ]/g, "").trim() || "Business"} card.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text, title: `${c.name}, ${c.institution.name}` }); return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      await navigator.clipboard.writeText(text).catch(() => undefined);
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
      flash("Your card picture is saved and WhatsApp is open with the message. Attach the picture, choose who to send it to, and send.");
    } catch (e) { if ((e as { name?: string })?.name !== "AbortError") flash("The card could not be shared. Please try again."); }
  };
  const signature = async () => {
    if (!c) return;
    const s = cardSignature(c, url);
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([s.html], { type: "text/html" }), "text/plain": new Blob([s.text], { type: "text/plain" }) })]);
    } catch { await navigator.clipboard.writeText(s.text).catch(() => undefined); }
    flash("Email signature copied. Paste it into your email signature settings.");
  };
  if (c === undefined && !error) return <LoadingState variant="panel" label="Opening your business card" />;
  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (!c) return <p className="rounded-xl bg-white p-5 text-sm text-foreground-700" data-testid="card-none">There is no staff profile for this account, so there is no business card.</p>;
  return (
    <>
      <div className="flex flex-col items-center gap-3 rounded-[20px] bg-white px-5 py-6 text-center shadow-[0_8px_24px_rgba(35,40,45,.12)]" data-testid="card-preview">
        {inst?.logo ? <img src={inst.logo} alt={c.institution.name} className="h-[50px] w-[200px] object-contain" /> : <p className="font-semibold">{c.institution.name}</p>}
        {c.on
          ? <div className="h-[230px] w-[230px] [&>svg]:h-full [&>svg]:w-full" role="img" aria-label={`QR code for ${c.name}'s business card`} data-testid="card-qr" dangerouslySetInnerHTML={{ __html: qr }} />
          : <div className="flex h-[200px] w-full items-center justify-center rounded-xl bg-background-100 px-4 text-sm text-foreground-700" data-testid="card-off">{c.why}</div>}
        <h2 className="m-0 font-heading text-2xl font-bold leading-tight text-foreground-900">{c.name}</h2>
        <span className="text-base text-foreground-700">{c.title}</span>
      </div>
      {/* // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): sharing works only while the card is on; no configurable value. */}
      <button type="button" disabled={!c.on} onClick={() => void share()} data-testid="card-share"
        className="min-h-[52px] rounded-xl bg-primary-700 text-base font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Share my card</button>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" disabled={!c.on} onClick={() => setPrinting(true)} data-testid="card-print"
          // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
          className="min-h-[48px] rounded-xl border border-background-400 bg-white text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-50">Print PDF</button>
        <button type="button" disabled={!c.on} onClick={() => void signature()} data-testid="card-signature"
          // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
          className="min-h-[48px] rounded-xl border border-background-400 bg-white text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-50">Email signature</button>
      </div>
      {c.on ? <a href={url} target="_blank" rel="noreferrer" className="text-center text-sm font-semibold text-primary-800" data-testid="card-open-public">See what clients see</a> : null}
      <button type="button" onClick={() => setEditing(true)} data-testid="card-edit" className="min-h-[44px] text-[15px] font-semibold text-primary-800">Choose what to show</button>
      {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
      {note ? <p role="status" className="rounded-lg bg-secondary-50 px-3 py-2 text-center text-sm text-secondary-900">{note}</p> : null}
      {editing ? <EditCard c={c} onClose={() => setEditing(false)} onSaved={(n) => { setC(n); setEditing(false); flash("Saved. Your QR and link stay the same."); }} /> : null}
      {printing ? <PdfDrawer title="Printed business card" fileName="business-card.pdf" testId="card-pdf-drawer" onClose={() => setPrinting(false)}
        load={() => buildBusinessCardPdf(c, inst)} /> : null}
    </>
  );
}

/** The card editor (BUSINESS-CARD-ADMIN-EDIT): name, title, email and booking link on the card, what shows, phones, and the weekly booking
 *  hours. With admin it edits that person's card (hours through the trainer availability); without, the person's own (their booking page). */
export function EditCard({ c, onClose, onSaved, admin }: { c: MyCard; onClose: () => void; onSaved: (c: MyCard) => void; admin?: { profile: string } }) {
  const [name, setName] = useState(c.values.cardName ?? "");
  const [title, setTitle] = useState(c.values.cardTitle ?? "");
  const [email, setEmail] = useState(c.values.cardEmail ?? "");
  // The booking link starts as the Skyline booking page; left as that (or blank) it is not stored, so it follows the page.
  const defaultBooking = c.values.booking ? bookingAddress(c.values.booking) : "";
  const [bookingUrl, setBookingUrl] = useState(c.values.bookingUrl ?? defaultBooking);
  // Weekly booking hours: loaded from Bookings, saved with the card when changed.
  const [hours, setHours] = useState<AvailabilityRow[] | null>(null);
  // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
  const [hoursChanged, setHoursChanged] = useState(false);
  const [timeOff, setTimeOff] = useState<TimeOffRow[]>([]);
  const [host, setHost] = useState<BookingMe["host"] | undefined>(undefined);
  useEffect(() => {
    if (admin) void trainerAvailability(admin.profile).then((a) => { setHours(a.availability); setTimeOff(a.timeOff); setHost(null); }).catch(() => setHours([]));
    else void bookingMe().then((m) => { setHours(m.availability); setHost(m.host); }).catch(() => setHours([]));
  }, [admin]);
  // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
  const canHours = admin ? true : !!host;
  const bookingSetup = window.location.pathname.startsWith("/staff") ? "/staff/bookings" : "/admin/bookings";
  const [show, setShow] = useState<CardShow>(c.show);
  const [office, setOffice] = useState(c.values.officeOwn ?? "");
  const [wa, setWa] = useState(c.values.whatsapp ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => { void idPhotoUrl(c.photoSource).then(setPhoto); }, [c.photoSource]);
  const value = (k: keyof CardShow) => k === "photo" ? (c.values.photo ? "From your staff ID" : "No photo yet: add it on the Staff ID tab")
    : k === "office" ? (office || c.institution.phone ? formatPhone(office || c.institution.phone) : "Not set") : k === "email" ? (c.values.email ?? "Not in your staff profile")
      : k === "whatsapp" ? (wa || "Add a work WhatsApp number below") : k === "booking" ? (c.values.booking ? "Opens your booking page" : "No booking page is switched on")
        : (c.values.mobile ? "Hidden unless you turn it on" : "Not in your staff profile");
  // PHONE checks: the office phone any valid number, WhatsApp a mobile (libphonenumber, the same check as every phone field).
  const officeProblem = office.trim() ? phoneProblem(office, "any") : "";
  const waProblem = wa.trim() ? phoneProblem(wa, "mobile") : "";
  const save = async () => {
    setBusy(true); setError("");
    // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
    try {
      if (hoursChanged && hours) {
        if (admin) await saveTrainerAvailability(admin.profile, hours, timeOff);
        else if (host) await saveBookingHost({ handle: host.handle, displayName: host.displayName, headline: host.headline, timezone: host.timezone, enabled: host.enabled, listed: host.listed, availability: hours });
      }
      const input = { show, officePhone: office, whatsapp: wa, name, title, email, bookingUrl: bookingUrl.trim() === defaultBooking ? "" : bookingUrl.trim() };
      onSaved(admin ? await cardAdminSave(admin.profile, input) : await cardSave(input));
    } catch (e) { setError(e instanceof Error ? e.message : "Your card could not be saved."); } finally { setBusy(false); }
  };
  return (
    <Drawer title="Choose what to show" onClose={onClose} width="narrow" testId="card-edit-drawer"
      actions={<button type="button" disabled={busy || !!officeProblem || !!waProblem} onClick={() => void save()} data-testid="card-save" className="min-h-[48px] w-full rounded-xl bg-primary-700 px-4 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>}>
      <div className="space-y-4 py-3">
        {<div className="space-y-3 rounded-xl border border-background-200 bg-white p-3" data-testid="card-admin-fields">
          <p className="text-sm text-foreground-700">Shown on the card only; leave blank to use {admin ? "the" : "your"} staff record.</p>
          <label className="block text-sm font-medium text-foreground-800">Name on the card
            {/* // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value. */}
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={c.values.staffName ?? c.name} data-testid="card-name"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-background-300 px-3" /></label>
          <label className="block text-sm font-medium text-foreground-800">Job title on the card
            {/* // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value. */}
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder={c.trainer ? "Trainer" : "Staff"} data-testid="card-title"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-background-300 px-3" /></label>
          <label className="block text-sm font-medium text-foreground-800">Email on the card
            {/* // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value. */}
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" maxLength={160} placeholder={c.values.staffEmail ?? "name@slit.edu.au"} data-testid="card-email"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-background-300 px-3" /></label>
        </div>}
        <div className="flex items-center gap-3">
          {photo ? <img src={photo} alt="" className="h-16 w-12 rounded-lg object-cover" /> : null}
          <div><p className="font-semibold">{c.name}</p><p className="text-sm text-foreground-600">{c.title}</p></div>
        </div>
        <ul className="divide-y divide-background-200 rounded-xl border border-background-200 bg-white">
          {ROWS.map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="flex flex-col"><span className="text-[15px] font-semibold">{r.label}</span><span className="text-sm text-foreground-600">{value(r.key)}</span></span>
              <button type="button" role="switch" aria-checked={show[r.key]} aria-label={r.label} data-testid={`card-show-${r.key}`}
                onClick={() => setShow((s) => ({ ...s, [r.key]: !s[r.key] }))}
                className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 ${show[r.key] ? "justify-end bg-primary-700" : "justify-start bg-foreground-400"}`}>
                <span className="h-6 w-6 rounded-full bg-white" /></button>
            </li>
          ))}
        </ul>
        <label className="block text-sm font-medium text-foreground-800">Office phone (blank = SLIT's main number)
          <PhoneInput id="card-office" name="card_office" kind="any" value={office} onChange={setOffice} placeholder={formatPhone(c.institution.phone)} testId="card-office" /></label>
        <label className="block text-sm font-medium text-foreground-800">Work WhatsApp number
          <PhoneInput id="card-whatsapp" name="card_whatsapp" kind="mobile" value={wa} onChange={setWa} placeholder="0412 345 678" testId="card-whatsapp" /></label>
        {officeProblem || waProblem ? <p role="alert" className="text-sm text-red-700" data-testid="card-phone-problem">{officeProblem ? `Office phone: ${officeProblem}` : `WhatsApp: ${waProblem}`}</p> : null}
        <div className="space-y-3 rounded-xl border border-background-200 bg-white p-3" data-testid="card-booking-edit">
          <h3 className="text-[15px] font-semibold">Book a meeting</h3>
          <label className="block text-sm font-medium text-foreground-800">Booking link{c.values.booking ? " (starts as the Skyline booking page)" : ""}
            {/* // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value. */}
            <input value={bookingUrl} onChange={(e) => setBookingUrl(e.target.value)} inputMode="url" maxLength={300} placeholder="https://" data-testid="card-booking-url"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-background-300 px-3" /></label>
          {/* // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value. */}
          {hours === null ? <p className="text-sm text-foreground-600">Loading booking hours…</p>
            // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
            : canHours ? <HoursCard rows={hours} onChange={(r) => { setHours(r); setHoursChanged(true); }} title="Booking hours" intro="Shown on the card and used by the booking page (Melbourne time)." emptyLabel="No hours yet: add a day." />
              // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
              : <p className="text-sm text-foreground-600">Set up your booking page first to add booking hours. <a href={bookingSetup} className="font-semibold text-primary-800">Open Bookings</a></p>}
        </div>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        <p className="text-sm text-foreground-600">Printed cards keep working. The QR always opens your latest details.</p>
      </div>
    </Drawer>
  );
}
