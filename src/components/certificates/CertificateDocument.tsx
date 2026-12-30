import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import CertificateCardDrawer from "@/pages/agency/certificates/CertificateCardDrawer";
import PdfPages from "@/components/signing/PdfPages";
import { AddedFieldInput } from "@/components/shared/wizard/AddedFieldInput";
import { answerProblem, readForm, type AddedField } from "../../../supabase/functions/_shared/document-form";
import { useDataChanged } from "@/lib/liveData";
import { documentPdfBlob, fileNameOf, saveFile, storeOfficialCopy } from "@/lib/certificateIssue";
import { listCertificateTemplates, type CertificateTemplate } from "@/lib/certificateTemplates";
import { createLetter, emailLine, letterBlob, letterPreview, revokeDocument, sendAgain, staffDocument, type StaffDocument } from "@/lib/certificateStaff";
import { DesignPicker } from "@/pages/admin/components/IssueCertificateDrawer";

/**
 * CERT-ONE-SCREEN (owner 2026-12-23: "unwanted drop down and extra screens are there need to fix it"): ONE document drawer for an issued
 * Certificate / Statement of Attainment: the official PDF, Download, Share card, and a More menu (New official copy, Send again,
 * Completion letter, Revoke) for Admins and RTO Managers. Reasons are asked for here, never in a browser popup. The same content shows on the
 * student record's Certificate tab after issue.
 */
const btn = "rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
const primary = "rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50";
const longDay = (d: string) => new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Melbourne" }); // MELBOURNE-DATES

export type MenuEntry = { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; hint?: string; testId?: string } | null | false;
/** A "More" button with a short list of actions; greyed-out entries say what unlocks them. */
export function TextMenu({ label = "More", items, testId }: { label?: string; items: MenuEntry[]; testId?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const shown = items.filter(Boolean) as Exclude<MenuEntry, null | false>[];
  if (!shown.length) return null;
  return <div ref={ref} className="relative">
    <button type="button" data-testid={testId} aria-haspopup="menu" aria-expanded={open} className={btn} onClick={() => setOpen((o) => !o)}>{label} <i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
    {open ? <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-64 rounded-md border border-background-200 bg-background-50 py-1 text-sm shadow-lg">
      {shown.map((it) => <button key={it.label} type="button" role="menuitem" data-testid={it.testId} disabled={it.disabled} onClick={() => { setOpen(false); it.onClick(); }}
        // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
        className={`block w-full px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${it.danger ? "text-red-700 hover:bg-red-50" : "text-foreground-800 hover:bg-background-100"}`}>
        {it.label}{it.hint ? <span className="block text-xs text-foreground-500">{it.hint}</span> : null}</button>)}
    </div> : null}
  </div>;
}

function ReasonDrawer({ title, label, intro, onClose, onSubmit, danger, children, testId }: {
  title: string; label: string; intro: string; onClose: () => void; onSubmit: (reason: string) => Promise<void>; danger?: boolean; children?: ReactNode; testId: string;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => { setBusy(true); setError(""); try { await onSubmit(reason.trim()); } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); setBusy(false); } };
  return <Drawer title={title} onClose={onClose} width="narrow" layer="z-50" testId={testId}
    actions={<button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void go()} className={danger ? "rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50" : primary}>{busy ? "Working…" : label}</button>}>
    <div className="space-y-3 py-4 text-sm">
      <p className="text-foreground-700">{intro}</p>
      {children}
      {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): a reason of at least 3 characters, as the database checks; no configurable value. */}
      <label className="block text-xs font-semibold text-foreground-600">Reason<textarea data-testid={`${testId}-reason`} value={reason} maxLength={300} rows={3} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm" /></label>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
    </div>
  </Drawer>;
}

function NewCopyDrawer({ doc, onClose, onDone }: { doc: StaffDocument; onClose: () => void; onDone: (m: string) => void }) {
  const [templates, setTemplates] = useState<CertificateTemplate[] | null>(null);
  const [selected, setSelected] = useState("");
  // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
  useEffect(() => { void listCertificateTemplates().then((l) => { setTemplates(l); setSelected((l.find((t) => t.is_default) ?? l[0])?.id ?? ""); }, () => setTemplates([])); }, []);
  return <ReasonDrawer testId="new-copy" title="New official copy" label="Store new copy" onClose={onClose}
    intro="A new signed PDF is stored beside the earlier ones, which are kept. Say why (for example: new signatory)."
    onSubmit={async (reason) => { await storeOfficialCopy(doc, reason, selected || undefined); onDone("A new official copy was stored; the earlier copies are kept."); }}>
    <div><p className="text-xs font-semibold text-foreground-600">Design</p>{templates ? <DesignPicker templates={templates} selected={selected} onSelect={setSelected} /> : <p className="text-foreground-500">Loading…</p>}</div>
  </ReasonDrawer>;
}

/** COMPLETION-LETTER: preview first, missing values named and typed for this letter only, then Create letter (signed on the server). */
function LetterDrawer({ doc, onClose, onDone }: { doc: StaffDocument; onClose: () => void; onDone: (m: string) => void }) {
  const [fill, setFill] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<{ key: string; label: string }[]>([]);
  // DYNAMIC-DOCUMENTS: the letter's own questions keep their type (date, choice…)
  const [questions, setQuestions] = useState<AddedField[]>([]);
  const [previous, setPrevious] = useState(0);
  const [url, setUrl] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const urlRef = useRef("");
  useEffect(() => {
    let live = true; setError("");
    letterPreview(doc.id, fill).then(({ bytes, missing: m, previous: p, form }) => {
      if (!live) return;
      setMissing(m); setPrevious(p); setQuestions(readForm(form)?.added ?? []);
      if (bytes) { const next = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" })); if (urlRef.current) URL.revokeObjectURL(urlRef.current); urlRef.current = next; setUrl(next); }
    }, (e) => { if (live) setError(e instanceof Error ? e.message : "The preview could not be made."); });
    return () => { live = false; };
  }, [doc.id, fill]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  // rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): another letter needs a reason; earlier letters are kept; no configurable value.
  const blocked = missing.length ? "Add the missing details first." : previous && reason.trim().length < 3 ? "Say why another letter is made." : !url ? "Making the preview…" : "";
  const create = async () => {
    setBusy(true); setError("");
    try { await createLetter(doc.id, fill, reason.trim() || undefined); onDone("Completion letter made. The student sees it under the certificate in My certificates."); }
    catch (e) { setError(e instanceof Error ? e.message : "The letter could not be made."); setBusy(false); }
  };
  return <Drawer title={`Completion letter · ${doc.studentName}`} onClose={onClose} width="wide" layer="z-50" testId="completion-letter-drawer"
    actions={<button type="button" data-testid="create-letter" disabled={busy || !!blocked} onClick={() => void create()} className={primary}>{busy ? "Making…" : "Create letter"}</button>}>
    <div className="space-y-3 py-4 text-sm">
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      {missing.length ? <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3" data-testid="letter-missing">
        <p className="font-semibold text-amber-900">Missing: {missing.map((m) => m.label).join(", ")}. Type them for this letter only.</p>
        {missing.map((m) => { const q = questions.find((x) => x.key === m.key); return q ? <AddedFieldInput key={m.key} field={q} idPrefix="completion-" value={typed[m.key] ?? ""} error={typed[m.key] ? answerProblem(q, typed[m.key], true) : ""} onChange={(v) => setTyped((t) => ({ ...t, [m.key]: v }))} /> : <label key={m.key} className="block text-xs font-semibold text-amber-900">{m.label}
          {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
          <input value={typed[m.key] ?? ""} maxLength={120} onChange={(e) => setTyped((t) => ({ ...t, [m.key]: e.target.value }))} className="mt-1 w-full rounded-md border border-amber-300 bg-white px-2 py-1.5 text-sm" /></label>; })}
        <button type="button" className={btn} onClick={() => setFill((f) => ({ ...f, ...Object.fromEntries(Object.entries(typed).filter(([, v]) => v.trim())) }))}>Use these</button>
      </div> : null}
      {previous ? <label className="block text-xs font-semibold text-foreground-600">Why another letter? ({previous} made before; they are kept)
        {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
        <input data-testid="letter-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm" /></label> : null}
      <p className="text-xs text-foreground-500">{blocked || brandText("This is how the letter will look. It is signed by Skyline when you press Create letter.")}</p>
      {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
      {url ? <div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={url} maxWidth={820} /></div> : missing.length ? null : <LoadingState variant="panel" label="Making the preview" />}
    </div>
  </Drawer>;
}

function LetterPdf({ id, onClose }: { id: string; onClose: () => void }) {
  const [file, setFile] = useState<{ url: string; blob: Blob; name: string; revoked: boolean } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { let live = true; letterBlob(id).then((l) => { if (live) setFile({ url: URL.createObjectURL(l.blob), blob: l.blob, name: l.fileName, revoked: l.certificateRevoked }); }, (e) => live && setError(e.message)); return () => { live = false; }; }, [id]);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  return <Drawer title="Completion letter" onClose={onClose} width="wide" layer="z-50" testId="letter-pdf"
    actions={file ? <button type="button" className={primary} onClick={() => saveFile(file.blob, file.name)}>Download</button> : undefined}>
    <div className="space-y-3 py-4">
      {/* // rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): after a revoke staff still open the letter, marked; no configurable value. */}
      {file?.revoked ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">Certificate revoked</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : file ? <div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={file.url} maxWidth={820} /></div> : <LoadingState variant="panel" label="Opening the letter" />}
    </div>
  </Drawer>;
}

/** The content of the document drawer (also the student record's Certificate tab after issue). */
export function CertificateDocumentPanel({ id }: { id: string }) {
  const [doc, setDoc] = useState<StaffDocument | null>(null);
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<"" | "card" | "copy" | "revoke" | "letter">("");
  const [letter, setLetter] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    try { setDoc(await staffDocument(id)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "This certificate could not be opened."); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const copies = doc?.copies ?? 0, revoked = !!doc?.revokedAt;
  useEffect(() => {
    if (!doc || revoked) return;
    let live = true;
    documentPdfBlob(doc).then((blob) => { if (live) setFile((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob) }; }); }, (e) => live && setError(e instanceof Error ? e.message : "The PDF could not be opened."));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloaded when a copy is added or the document is revoked
  }, [doc?.id, copies, revoked]);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 15_000); return () => window.clearInterval(t); }, []);
  if (!doc) return error ? <p role="alert" className="py-4 text-sm text-red-700">{error}</p> : <LoadingState variant="panel" label="Opening the document" />;

  const again = async () => { setNote(""); try { await sendAgain(doc.id); setNote("The email was sent again."); await load(); } catch (e) { setNote(e instanceof Error ? e.message : "The email could not be sent."); } };
  const done = async (m: string) => { setOpen(""); setNote(m); await load(); };
  // rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): Send again waits 2 minutes after the last email; no configurable value.
  const waitAgain = doc.email?.state !== "no_email" && doc.email && new Date(doc.email.canSendAgainAt).getTime() > now;
  const isCert = doc.kind === "certificate";
  return <div className="space-y-3" data-testid="certificate-document">
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {revoked ? <span className="font-semibold text-red-700" data-testid="document-revoked">Revoked {longDay(doc.revokedAt as string)}{doc.revokeReason ? `: ${doc.revokeReason}` : ""}</span>
        : copies ? <span className="font-semibold text-emerald-700">Valid</span> : <span className="font-semibold text-amber-800">Official PDF missing</span>}
      {doc.isTest ? <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800">TEST: not a real certificate</span> : null}
      <span className="text-foreground-500">No. {doc.certificateNo} · issued {longDay(doc.issuedAt)}</span>
    </div>
    {!revoked ? <p className="text-sm text-foreground-600" data-testid="document-email">{emailLine(doc.email)}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={primary} disabled={!file || revoked} onClick={() => file && saveFile(file.blob, fileNameOf(doc))}>Download</button>
      <button type="button" className={btn} disabled={revoked} data-testid="document-card" onClick={() => setOpen("card")}>Share card</button>
      {doc.letters.map((l, i) => <button key={l.id} type="button" className={btn} data-testid="open-letter" onClick={() => setLetter(l.id)}>Completion letter{doc.letters.length > 1 ? ` ${doc.letters.length - i}` : ""}</button>)}
      {doc.canManage ? <TextMenu testId="document-more" items={[
        { label: "New official copy", testId: "menu-new-copy", disabled: revoked, hint: revoked ? "Revoked documents get no new copy." : undefined, onClick: () => setOpen("copy") },
        { label: "Send the email again", testId: "menu-send-again", disabled: revoked || !copies || doc.email?.state === "no_email" || !!waitAgain,
          // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
          hint: revoked ? undefined : !copies ? "Store the official PDF first." : doc.email?.state === "no_email" ? "The student has no email address." : waitAgain ? "Just sent: wait 2 minutes." : undefined, onClick: () => void again() },
        // rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): only for a valid Certificate (a statement is not enough); no configurable value.
        { label: "Completion letter", testId: "menu-letter", disabled: revoked || !isCert, hint: !isCert ? "Only for the Certificate." : revoked ? "Certificate revoked." : undefined, onClick: () => setOpen("letter") },
        { label: "Revoke", testId: "menu-revoke", danger: true, disabled: revoked, onClick: () => setOpen("revoke") },
      ]} /> : null}
    </div>
    {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
    {note ? <p role="status" className="rounded-md border border-background-200 bg-background-100 px-3 py-2 text-sm text-foreground-800">{note}</p> : null}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    {revoked ? null : <div className="min-h-[50vh] space-y-3 rounded-lg border border-background-200 bg-background-100 p-2">
      {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
      {file ? <PdfPages source={file.url} maxWidth={900} /> : <LoadingState variant="panel" label="Opening the document" />}</div>}
    {open === "card" ? <CertificateCardDrawer certificate={doc} onClose={() => setOpen("")} /> : null}
    {open === "copy" ? <NewCopyDrawer doc={doc} onClose={() => setOpen("")} onDone={(m) => void done(m)} /> : null}
    {open === "letter" ? <LetterDrawer doc={doc} onClose={() => setOpen("")} onDone={(m) => void done(m)} /> : null}
    {open === "revoke" ? <ReasonDrawer testId="revoke" danger title={`Revoke ${doc.certificateNo}`} label="Revoke" onClose={() => setOpen("")}
      intro={`A revoke is final: the document shows as revoked on /verify and its shared links stop showing it.${isCert ? " The Qualification goes back to Active." : ""} To correct a document, revoke it and issue a new one.`}
      onSubmit={async (reason) => { await revokeDocument(doc.id, reason); await done(`${doc.certificateNo} revoked.`); }} /> : null}
    {letter ? <LetterPdf id={letter} onClose={() => setLetter("")} /> : null}
  </div>;
}

export default function CertificateDocumentDrawer({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  return <Drawer title={title} onClose={onClose} width="full" testId="certificate-document-drawer"><div className="py-4"><CertificateDocumentPanel id={id} /></div></Drawer>;
}
