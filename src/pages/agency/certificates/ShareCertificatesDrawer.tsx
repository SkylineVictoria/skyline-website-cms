import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { createShare, dayChoices, emailNote, kindName, randomPin, shareDay, type CertificateShare, type MyCertificate } from "@/lib/certificateShare";
import { unitsOnIt } from "@/lib/certificateShareCore";

const field = "mt-1 w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm";

/** CERT-SHARE: choose the documents, how long, a PIN and who gets it; then the link (and PIN, shown only now). */
export default function ShareCertificatesDrawer({ certificates, first, maxDays, onClose, onMade }: {
  certificates: MyCertificate[]; first: string | null; maxDays: number; onClose: () => void; onMade: () => void;
}) {
  const choices = dayChoices(maxDays);
  const [ids, setIds] = useState<string[]>(first ? [first] : certificates.length === 1 ? [certificates[0].id] : []);
  const [days, setDays] = useState(choices.includes(30) ? 30 : choices[0]);
  const [pin, setPin] = useState<string | null>(randomPin);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<CertificateShare | null>(null);
  const [copied, setCopied] = useState("");

  const make = async () => {
    setBusy(true); setError("");
    try { setMade(await createShare({ ids, days, pin, email, name })); onMade(); }
    catch (e) { setError(e instanceof Error ? e.message : "The link could not be made."); } finally { setBusy(false); }
  };
  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(`${what} copied`); } catch { setCopied(`Select the ${what.toLowerCase()} above and copy it`); }
  };
  const note = made ? emailNote(made) : "";
  return <Drawer title={made ? "Your link is ready" : "Private link to the PDF"} onClose={onClose} width="narrow" testId="certificate-share-drawer">
    {made ? <div className="space-y-4 pt-4 text-sm">
      <div><p className="font-semibold text-foreground-950">Link</p>
        <p data-testid="share-link" className="mt-1 break-all rounded-md border border-background-200 bg-background-100 p-2">{made.link}</p>
        <button type="button" onClick={() => void copy("Link", made.link ?? "")} className="mt-2 rounded-md bg-primary-600 px-3 py-2 text-sm font-semibold text-white">Copy link</button></div>
      {pin ? <div><p className="font-semibold text-foreground-950">PIN</p>
        <p className="mt-1 font-mono text-2xl tracking-[0.3em]" data-testid="share-pin">{pin}</p>
        <button type="button" onClick={() => void copy("PIN", pin)} className="mt-1 rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold">Copy PIN</button>
        <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">Write the PIN down now: it is not shown again. Give it to the person yourself, not in the same message as the link.</p></div> : null}
      <p className="text-foreground-600">The link works until {shareDay(made.expiresAt)}. You can stop it any time under Private links.</p>
      {note ? <p role="status">{note}</p> : null}
      {copied ? <p role="status" className="font-semibold text-green-800">{copied}</p> : null}
    </div> : <form className="space-y-5 pt-4 text-sm" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <fieldset><legend className="font-semibold text-foreground-950">Documents</legend>
        <div className="mt-1 space-y-2">{certificates.map((c) => <label key={c.id} className="flex items-start gap-2 rounded-md border border-background-200 p-2">
          <input type="checkbox" className="mt-0.5" checked={ids.includes(c.id)} onChange={(e) => setIds((l) => (e.target.checked ? [...l, c.id] : l.filter((x) => x !== c.id)))} />
          <span>{kindName(c.kind)}: {c.courseCode} {c.courseName}{c.kind === "statement" ? ` (${unitsOnIt(c)})` : ""}</span></label>)}</div></fieldset>
      <label className="block font-semibold text-foreground-950">The link works for
        <select className={field + " font-normal"} value={days} onChange={(e) => setDays(Number(e.target.value))}>{choices.map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
      <div><label className="flex items-center gap-2 font-semibold text-foreground-950">
        <input type="checkbox" checked={pin !== null} onChange={(e) => setPin(e.target.checked ? randomPin() : null)} />Protect it with a PIN (recommended)</label>
        <p className="mt-1 text-foreground-600">{pin === null ? "Anyone who gets the link can open your documents." : "We make the PIN and show it with the link. The person needs both."}</p></div>
      <fieldset><legend className="font-semibold text-foreground-950">Email the link (optional)</legend>
        <label className="mt-1 block">Their name<input className={field} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="mt-2 block">Their email<input type="email" className={field} maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <p className="mt-1 text-foreground-600">Leave the email empty to copy the link and send it yourself.</p></fieldset>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700">{error}</p> : null}
      <button type="submit" data-testid="share-create" disabled={busy || !ids.length} className="w-full rounded-md bg-primary-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Making the link…" : email.trim() ? "Make the link and email it" : "Make the link"}</button>
      {!ids.length ? <p className="text-foreground-600">Tick at least one document.</p> : null}
    </form>}
  </Drawer>;
}
