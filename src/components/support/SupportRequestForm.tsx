// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): the student's side: a Student Support request (Academic, Financial Plan or both), and what came of their requests:
// a simple status, the updates and the outcome that staff chose to share.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): screen layout; public.student_support_request and my_support_cases decide what is taken and shown.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useDataChanged } from "@/lib/liveData";
import { openTicketFile, supportAttachmentCount, uploadTicketFiles, type TicketAttachment } from "@/lib/supportTickets";
import { AREAS, AREA_LABEL, areasText, askForSupport, dayText, myCases, type MyCase, type SupportArea } from "@/lib/studentSupport";

const field = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
export default function SupportRequestForm({ lead, onCreated, onCancel }: { lead: ReactNode; onCreated: (id: string, ref: string) => void; onCancel: () => void }) {
  const [areas, setAreas] = useState<SupportArea[]>([]), [subject, setSubject] = useState(""), [body, setBody] = useState(""), [files, setFiles] = useState<File[]>([]), [cap, setCap] = useState<number | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const uploaded = useRef<TicketAttachment[] | null>(null);
  useEffect(() => { void supportAttachmentCount().then(setCap).catch(() => setCap(null)); }, []);
  const submit = async () => {
    setError("");
    if (!areas.length) { setError("Choose Academic, Financial Plan or both."); return; }
    if (subject.trim().length < 3) { setError("Add a short subject."); return; }
    if (!body.trim()) { setError("Write what you need."); return; }
    setBusy(true);
    try { uploaded.current ??= await uploadTicketFiles(files); const r = await askForSupport(areas, subject.trim(), body.trim(), uploaded.current); onCreated(r.id, r.ref); }
    catch (e) { setError(e instanceof Error ? e.message : "The request could not be sent."); } finally { setBusy(false); }
  };
  return <form className="space-y-4 rounded-lg border border-background-200 bg-background-50 p-5" onSubmit={(e) => { e.preventDefault(); void submit(); }} data-testid="support-request-form">
    <h2 className="font-heading text-lg font-semibold text-foreground-900">New request</h2>
    <div className="grid gap-4 sm:grid-cols-2">{lead}</div>
    <fieldset><legend className="text-sm font-medium text-foreground-800">What do you need help with? You can choose both.</legend><div className="mt-1.5 flex flex-wrap gap-2">{AREAS.map((a) => <label key={a} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors duration-200 ${areas.includes(a) ? "border-primary-300 bg-primary-100 text-primary-900" : "border-background-300 hover:bg-background-100"}`}>
      <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={areas.includes(a)} onChange={() => setAreas(areas.includes(a) ? areas.filter((x) => x !== a) : AREAS.filter((x) => x === a || areas.includes(x)))} data-testid={`request-area-${a}`} />{AREA_LABEL[a]}</label>)}</div></fieldset>
    <label className="block text-sm font-medium text-foreground-800">Subject<input className={field} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Help to catch up" data-testid="request-subject" /></label>
    <label className="block text-sm font-medium text-foreground-800">What do you need?<textarea className={`${field} min-h-[140px]`} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} data-testid="request-body" /></label>
    <label className="block text-sm font-medium text-foreground-800">Files (optional{cap === null ? "" : `, up to ${cap}`})<input disabled={!cap} type="file" multiple className="mt-1 block w-full text-sm" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.doc,.docx,.xls,.xlsx" onChange={(e) => { uploaded.current = null; setFiles(Array.from(e.target.files ?? [])); }} data-testid="request-files" /></label>
    <p className="text-xs text-foreground-600">Only you and Student Support staff see this request. In an emergency call 000.</p>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" data-testid="request-send">{busy ? "Sending…" : "Send request"}</button>
      <button type="button" onClick={onCancel} className="rounded-md border border-background-300 px-4 py-2 text-sm font-semibold text-foreground-800">Cancel</button></div>
  </form>;
}

const WORD: Record<MyCase["status"], [string, string]> = { received: ["Received", "bg-background-200 text-foreground-800"], in_progress: ["In progress", "bg-amber-100 text-amber-800"], closed: ["Finished", "bg-green-100 text-green-800"] };
/** The student's own support cases; nothing when there are none. With `ticket`, only the case of that request. */
export function MySupport({ ticket }: { ticket?: string }) {
  const [rows, setRows] = useState<MyCase[]>([]), [error, setError] = useState("");
  const load = useCallback(() => { void myCases().then((r) => { setRows(r); setError(""); }).catch(() => undefined); }, []);
  useEffect(load, [load]);
  useDataChanged(load);
  const shown = ticket ? rows.filter((c) => c.tickets.includes(ticket)) : rows;
  if (!shown.length) return null;
  return <section className="rounded-lg border border-background-200 bg-background-50 p-4" data-testid="my-support"><h2 className="font-heading text-base font-semibold text-foreground-950">Student Support</h2>
    <ul className="divide-y divide-background-200">{shown.map((c) => <li key={c.id} className="py-3 text-sm last:pb-0" data-testid="my-support-case"><p className="flex flex-wrap items-center gap-2"><b className="font-semibold text-foreground-950">{areasText(c.areas)}</b><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${WORD[c.status][1]}`}>{WORD[c.status][0]}</span><span className="text-xs text-foreground-600">{c.caseNo} · {dayText(c.raisedOn)}</span></p>
      {c.outcome ? <p className="mt-2 whitespace-pre-wrap text-foreground-900"><b className="font-semibold">Outcome:</b> {c.outcome}</p> : null}
      {c.entries.map((e) => <div key={e.id} className="mt-2 border-l-2 border-background-300 pl-3"><p className="text-xs text-foreground-600">{dayText(e.on)}</p><p className="whitespace-pre-wrap text-foreground-900">{e.body}</p>{e.attachments.length ? <p className="mt-1 flex flex-wrap gap-2">{e.attachments.map((a) => <button key={a.path} type="button" onClick={() => { openTicketFile(a.path).catch(() => setError("The file could not be opened.")); }} className="inline-flex items-center gap-1 rounded-md border border-background-300 px-2 py-1 text-xs hover:bg-background-100"><i className="ri-attachment-2" aria-hidden="true" />{a.name}</button>)}</p> : null}</div>)}
      {!c.outcome && !c.entries.length ? <p className="mt-1 text-foreground-700">{c.status === "closed" ? "This request is finished." : "Student Support has your request."}</p> : null}</li>)}</ul>
    {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}</section>;
}
