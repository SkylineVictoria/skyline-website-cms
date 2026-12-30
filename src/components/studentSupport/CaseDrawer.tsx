// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): one case: the need, the support provided, the notes, the communications, the files and the history, with one next action.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): screen layout; the database checks the person, the status and the reasons again.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import { ALERT, Badge, Choice, LINK, Saved } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { Button, Field, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { reasonMissing, reasonReady } from "@/lib/reason";
import { uploadTicketFiles, type TicketAttachment } from "@/lib/supportTickets";
import { PRIORITY_WORD, RAISED, SOURCE_WORD, areasText, caseDetail, caseOptions, changeCase, changeLines, closeCase, dayText, exportCases, fieldsMissing, problem, reopenCase, replyInCase, saveEntry, saveFile, timeText, unlinkCase, type CaseDetail, type CaseEntry, type CaseFields, type CaseLink, type CaseOptions } from "@/lib/studentSupport";
import { CaseFieldsForm, Facts, FilePick, Files, Messages, Section, StatusChip, Tick } from "./CaseParts";

type EntryStep = { kind: "support" | "note"; entry?: CaseEntry };
type WordsStep = { kind: "close" } | { kind: "reopen" } | { kind: "reply"; link: CaseLink } | { kind: "unlink"; link: CaseLink };
type Step = EntryStep | WordsStep | { kind: "change" };
const isEntry = (s: Step): s is EntryStep => s.kind === "support" || s.kind === "note";

/** Support provided, an internal note, or a correction of one of them. */
function EntryForm({ c, step, onClose, onDone }: { c: CaseDetail; step: EntryStep; onClose: () => void; onDone: (text: string) => void }) {
  const old = step.entry, note = step.kind === "note";
  const [on, setOn] = useState(old?.on ?? c.today), [body, setBody] = useState(old?.body ?? ""), [shared, setShared] = useState(old?.shared ?? false), [email, setEmail] = useState(false), [reason, setReason] = useState("");
  const [keep, setKeep] = useState<TicketAttachment[]>(old?.attachments ?? []), [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const key = useRef(crypto.randomUUID()), uploaded = useRef<TicketAttachment[] | null>(null);
  const save = async () => {
    setBusy(true); setError("");
    try {
      uploaded.current ??= await uploadTicketFiles(files); // kept when the save has to be tried again
      await saveEntry({ caseId: c.id, key: key.current, kind: step.kind, on, body, shared, email: shared && email, attachments: [...keep, ...uploaded.current], replaces: old?.id, reason });
      onDone(old ? "Correction saved. The earlier version stays in the history." : note ? "Note saved." : shared ? "Support saved and shared with the student." : "Support saved.");
    } catch (e) { setError(problem(e)); } finally { setBusy(false); }
  };
  return <HrDrawer title={old ? (note ? "Correct a note" : "Correct support provided") : note ? "Internal note" : "Support provided"} subtitle={`${c.caseNo} · ${c.student}`} width="form" busy={busy} onClose={onClose} testId="support-entry"
    footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><NeedsButton missing={[body.trim().length >= 3 ? "" : note ? "the note" : "what was done", old ? reasonMissing(reason) : ""]} disabled={busy} onClick={() => void save()} data-testid="support-entry-save">{busy ? "Saving…" : "Save"}</NeedsButton></>}>
    <div className="space-y-4">{error ? <p role="alert" className={ALERT}>{error}</p> : null}
      <Field label="Date"><TextInput type="date" max={c.today} value={on} onChange={(e) => setOn(e.target.value)} data-testid="support-entry-date" /></Field>
      <Field label={note ? "Note" : "What was done"} required><TextArea rows={5} autoFocus maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} data-testid="support-entry-body" /></Field>
      {keep.length ? <ul className="space-y-1 text-sm">{keep.map((a) => <li key={a.path} className="flex items-center justify-between gap-2"><span className="truncate"><i className="ri-attachment-2 mr-1" aria-hidden="true" />{a.name}</span><button type="button" className={`text-xs ${LINK}`} onClick={() => setKeep(keep.filter((x) => x !== a))}>Take off</button></li>)}</ul> : null}
      <FilePick files={files} onChange={(f) => { uploaded.current = null; setFiles(f); }} />
      {note ? <p className="text-xs text-foreground-600">Only staff of the register see a note. It is never shown to the student.</p> : <div className="space-y-2">
        <Tick checked={shared} onChange={setShared} label="Share this with the student" hint="They see these words and files in their portal, with a notice." testId="support-entry-shared" />
        {shared ? <div className="fade-in pl-6"><Tick checked={email} onChange={setEmail} label="Also send one email" hint={c.studentEmail ? `To ${c.studentEmail}. It says there is an update; it does not repeat the words.` : "This student has no email address."} disabled={!c.studentEmail} testId="support-entry-email" /></div> : null}</div>}
      {old ? <ReasonBox value={reason} onChange={setReason} label="Reason for the correction" testId="support-entry-reason" /> : null}</div>
  </HrDrawer>;
}

function ChangeForm({ c, onClose, onDone }: { c: CaseDetail; onClose: () => void; onDone: (text: string) => void }) {
  const first: CaseFields = { areas: c.areas, need: c.need, raisedOn: c.raisedOn, enrolmentId: c.enrolmentId ?? "", paymentPlanId: c.paymentPlanId ?? "", wellbeingId: c.wellbeingId ?? "", complianceCaseId: c.complianceCaseId ?? "", assignedTo: c.assignedTo ?? "", priority: c.priority, followUpOn: c.followUpOn ?? "" };
  const [v, setV] = useState(first), [reason, setReason] = useState(""), [options, setOptions] = useState<CaseOptions | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { void caseOptions(c.studentId).then(setOptions).catch((e: unknown) => setError(problem(e))); }, [c.studentId]);
  const corrects = v.need.trim() !== c.need || v.areas.join() !== c.areas.join() || v.raisedOn !== c.raisedOn || v.enrolmentId !== (c.enrolmentId ?? "");
  const save = async () => { setBusy(true); setError(""); try { await changeCase(c.id, { ...v, paymentPlanId: v.areas.includes("financial") ? v.paymentPlanId : "" }, corrects ? reason : ""); onDone("Case saved."); } catch (e) { setError(problem(e)); } finally { setBusy(false); } };
  return <HrDrawer title="Change the case" subtitle={`${c.caseNo} · ${c.student}`} busy={busy} onClose={onClose} testId="support-change"
    footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><NeedsButton missing={[...fieldsMissing(v), corrects ? reasonMissing(reason) : ""]} disabled={busy || !options} onClick={() => void save()} data-testid="support-change-save">{busy ? "Saving…" : "Save"}</NeedsButton></>}>
    {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
    {options ? <div className="fade-in space-y-4"><CaseFieldsForm value={v} onChange={setV} options={options} today={c.today} />{corrects ? <div className="fade-in"><ReasonBox value={reason} onChange={setReason} label="Reason for the correction" hint="the earlier words stay in the history" testId="support-change-reason" /></div> : null}</div> : error ? null : <LoadingState variant="list" rows={5} label="Loading the case" />}
  </HrDrawer>;
}

/** Closing, reopening, answering the student, taking a communication off: a few words and one button. */
function WordsForm({ c, step, onClose, onDone }: { c: CaseDetail; step: WordsStep; onClose: () => void; onDone: (text: string) => void }) {
  const [text, setText] = useState(step.kind === "close" ? c.outcome ?? "" : ""), [shared, setShared] = useState(false), [email, setEmail] = useState(false), [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const uploaded = useRef<TicketAttachment[] | null>(null);
  const title = { close: "Close the case", reopen: "Reopen the case", reply: "Reply to the student", unlink: "Take a communication off" }[step.kind];
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (step.kind === "close") { await closeCase(c.id, text, shared, shared && email); onDone(`${c.caseNo} is closed.`); }
      else if (step.kind === "reopen") { await reopenCase(c.id, text); onDone(`${c.caseNo} is open again.`); }
      else if (step.kind === "unlink") { await unlinkCase(step.link.id, text); onDone("Taken off. It stays in the history."); }
      else { uploaded.current ??= await uploadTicketFiles(files); await replyInCase(c.id, step.link.sourceId, text, uploaded.current); onDone("Reply sent to the student."); }
    } catch (e) { setError(problem(e)); } finally { setBusy(false); }
  };
  const missing = step.kind === "close" ? [text.trim().length >= 3 ? "" : "the outcome"] : step.kind === "reply" ? [text.trim() ? "" : "a reply"] : [reasonReady(text) ? "" : reasonMissing(text)];
  return <HrDrawer title={title} subtitle={`${c.caseNo} · ${c.student}`} width="form" busy={busy} onClose={onClose} testId={`support-${step.kind}`}
    footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><NeedsButton missing={missing} disabled={busy} onClick={() => void save()} data-testid={`support-${step.kind}-save`}>{busy ? "Saving…" : step.kind === "reply" ? "Send reply" : step.kind === "close" ? "Close case" : step.kind === "reopen" ? "Reopen" : "Take off"}</NeedsButton></>}>
    <div className="space-y-4">{error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {step.kind === "reply" ? <><Field label="Reply" required><TextArea autoFocus rows={6} maxLength={10000} value={text} onChange={(e) => setText(e.target.value)} data-testid="support-words" /></Field><FilePick files={files} onChange={(f) => { uploaded.current = null; setFiles(f); }} /><p className="text-xs text-foreground-600">The student gets a notice in their portal and one email with this reply.</p></>
        : step.kind === "close" ? <><Field label="Outcome" required><TextArea autoFocus rows={5} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder="What came of it?" data-testid="support-words" /></Field>
          <Tick checked={shared} onChange={setShared} label="Share the outcome with the student" testId="support-close-shared" />{shared ? <div className="fade-in pl-6"><Tick checked={email} onChange={setEmail} disabled={!c.studentEmail} label="Also send one email" hint={c.studentEmail ? `To ${c.studentEmail}. It does not repeat the outcome.` : "This student has no email address."} testId="support-close-email" /></div> : null}</>
        : <ReasonBox autoFocus value={text} onChange={setText} testId="support-words" />}</div>
  </HrDrawer>;
}

export default function CaseDrawer({ id, readOnly = false, onClose }: { id: string; /** Switch view. */ readOnly?: boolean; onClose: () => void }) {
  const [c, setC] = useState<CaseDetail | null>(null), [error, setError] = useState(""), [step, setStep] = useState<Step | null>(null), [saved, setSaved] = useState(""), [tab, setTab] = useState("case"), [all, setAll] = useState(false), [making, setMaking] = useState(false);
  const load = useCallback(async () => { try { setC(await caseDetail(id)); setError(""); } catch (e) { setError(problem(e, "The case could not be loaded.")); } }, [id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const done = (text: string) => { setStep(null); setSaved(text); void load(); };
  const pdf = async () => {
    if (!c) return;
    setMaking(true); setError("");
    try { const [data, { casePdf }] = await Promise.all([exportCases("case_pdf", {}, c.id), import("@/lib/studentSupportPdf")]); saveFile(await casePdf(data), `${c.caseNo} ${c.student}.pdf`.replace(/[\\/:*?"<>|]+/g, " ")); void load(); }
    catch (e) { setError(problem(e, "The PDF could not be made.")); } finally { setMaking(false); }
  };
  const open = !!c && c.status !== "closed" && !readOnly, given = c?.entries.some((e) => e.kind === "support") ?? false;
  const entries = c?.entries.filter((e) => all || !e.replaced) ?? [], corrected = c?.entries.filter((e) => e.replaced).length ?? 0;
  return <><HrDrawer title={c?.caseNo ?? "Student Support case"} status={c ? <StatusChip status={c.status} /> : undefined} subtitle={c ? `${c.student}${c.studentNumber ? ` · ${c.studentNumber}` : ""} · ${areasText(c.areas)}` : undefined} onClose={onClose} testId="support-case"
    footer={c ? <><Button variant="ghost" icon="ri-file-pdf-2-line" disabled={making} onClick={() => void pdf()} data-testid="support-case-pdf">{making ? "Making…" : "Export PDF"}</Button><span className="flex-1" />
      {readOnly ? <span className="text-xs text-foreground-600">Switch view is read-only.</span> : c.status === "closed" ? <Button onClick={() => setStep({ kind: "reopen" })} data-testid="support-reopen-open">Reopen</Button>
        : given ? <><Button variant="outline" onClick={() => setStep({ kind: "support" })} data-testid="support-add">Add support</Button><Button onClick={() => setStep({ kind: "close" })} data-testid="support-close-open">Close case</Button></> : <Button onClick={() => setStep({ kind: "support" })} data-testid="support-add">Add support provided</Button>}</> : undefined}>
    {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
    {!c ? (error ? null : <LoadingState variant="list" rows={6} label="Loading the case" />) : <div className="fade-in">
      <div className="mb-4"><Choice tabs label="Case" items={[{ id: "case", label: "Case" }, { id: "messages", label: `Communications ${c.links.filter((l) => !l.removedAt).length || ""}` }, { id: "history", label: "History" }]} active={tab} onPick={setTab} testId="support-tab" /></div>
      {tab === "case" ? <div key="case" className="fade-in">
        <Section title="Support need" action={open ? <Button size="sm" variant="outline" icon="ri-edit-line" onClick={() => setStep({ kind: "change" })} data-testid="support-change-open">Change</Button> : null}><p className="mb-4 whitespace-pre-wrap break-words text-sm text-foreground-950" data-testid="support-need">{c.need}</p>
          <Facts rows={[["Course", [c.courseCode, c.course].filter(Boolean).join(" ")], ["Qualification", c.qualificationStatus], ["Raised", `${dayText(c.raisedOn)}, ${RAISED[c.raisedHow] ?? c.raisedHow}`], ["Assigned to", c.assignedName ?? "Nobody yet"], ["Priority", PRIORITY_WORD[c.priority]], ["Follow-up", dayText(c.followUpOn)],
            ["Payment plan", c.paymentPlan ? `${c.paymentPlan} (${(c.paymentPlanStatus ?? "").replace(/_/g, " ")})` : ""], ["Wellbeing", c.wellbeing ? `${dayText(c.wellbeing.on)}, ${c.wellbeing.kind.replace(/_/g, " ")}` : ""], ["Complaint", c.complaint ? `${c.complaint.kind === "appeal" ? "Appeal" : "Complaint"}, ${dayText(c.complaint.on)}` : ""]]} /></Section>
        {c.status === "closed" ? <Section title="Outcome" testId="support-outcome"><p className="whitespace-pre-wrap text-sm">{c.outcome}</p><p className="mt-1 text-xs text-foreground-600">Closed {dayText(c.closedOn)}{c.closedBy ? ` by ${c.closedBy}` : ""} · {c.outcomeShared ? "shared with the student" : "not shared with the student"}</p></Section> : null}
        <Section title="Support provided and notes" testId="support-entries" action={open ? <Button size="sm" variant="outline" icon="ri-sticky-note-add-line" onClick={() => setStep({ kind: "note" })} data-testid="support-note">Internal note</Button> : null}>
          {entries.length ? <ol className="divide-y divide-background-200">{entries.map((e) => <li key={e.id} className={`hr-row-in py-3 text-sm first:pt-0 ${e.replaced ? "text-foreground-500" : ""}`}><div className="flex flex-wrap items-center gap-2"><b className="font-semibold">{dayText(e.on)}</b>{e.kind === "note" ? <Badge icon="ri-lock-line">Internal note</Badge> : e.shared ? <Badge icon="ri-eye-line">Shared with student</Badge> : null}{e.replaced ? <Badge>Corrected later</Badge> : null}
            {open && !e.replaced ? <button type="button" className={`ml-auto text-xs ${LINK}`} onClick={() => setStep({ kind: e.kind, entry: e })} data-testid="support-correct">Correct</button> : null}</div>
            <p className="mt-1 whitespace-pre-wrap break-words">{e.body}</p><Files files={e.attachments} onError={setError} /><p className="mt-1 text-xs text-foreground-600">{e.by ?? "Staff"}, {timeText(e.at)}{e.reason ? ` · correction: ${e.reason}` : ""}</p></li>)}</ol>
            : <p className="text-sm text-foreground-600">Nothing recorded yet. Add what was done to help the student.</p>}
          {corrected ? <button type="button" className={`mt-2 text-xs ${LINK}`} onClick={() => setAll(!all)}>{all ? "Hide earlier versions" : `Show ${corrected} earlier version${corrected === 1 ? "" : "s"}`}</button> : null}</Section></div>
      : tab === "messages" ? <div key="messages" className="fade-in" data-testid="support-links">{c.links.length ? c.links.map((l) => <Section key={l.id} title={l.subject || SOURCE_WORD[l.source]} action={open && !l.removedAt ? <span className="flex gap-2">{l.source === "ticket" && l.ticketStatus !== "closed" ? <Button size="sm" variant="outline" icon="ri-reply-line" onClick={() => setStep({ kind: "reply", link: l })} data-testid="support-reply-open">Reply</Button> : null}
          <Button size="sm" variant="ghost" onClick={() => setStep({ kind: "unlink", link: l })} data-testid="support-unlink-open">Take off</Button></span> : null}>
          <p className="-mt-1 mb-2 text-xs text-foreground-600">{SOURCE_WORD[l.source]}{l.ref ? ` ${l.ref}` : ""} · {timeText(l.at)} · added by {l.linkedBy ?? "staff"}</p>
          {l.removedAt ? <p className="text-sm text-foreground-600">Taken off {timeText(l.removedAt)} by {l.removedBy}: {l.removedReason}</p> : l.messages ? <Messages items={l.messages} onError={setError} /> : <p className="whitespace-pre-wrap break-words text-sm">{l.body || "No words were kept for this one."}</p>}</Section>)
          : <p className="text-sm text-foreground-600">No communication is linked. Open a message in the student&apos;s Communications folder and choose Add to Student Support.</p>}</div>
      : <ol key="history" className="fade-in space-y-3 text-sm" data-testid="support-history">{[...c.history].reverse().map((h) => <li key={h.id} className="border-l-2 border-background-300 pl-3"><p><b className="font-semibold">{h.action}</b> <span className="text-xs text-foreground-600">{h.by ?? brandText("Skyline")}, {timeText(h.at)}</span></p>{changeLines(h).map((t) => <p key={t} className="whitespace-pre-wrap break-words text-foreground-700">{t}</p>)}{h.reason ? <p className="text-foreground-700">Reason: {h.reason}</p> : null}</li>)}</ol>}
    </div>}
  </HrDrawer>
    {c && step ? isEntry(step) ? <EntryForm c={c} step={step} onClose={() => setStep(null)} onDone={done} /> : step.kind === "change" ? <ChangeForm c={c} onClose={() => setStep(null)} onDone={done} /> : <WordsForm c={c} step={step} onClose={() => setStep(null)} onDone={done} /> : null}
    <Saved text={saved} onDone={() => setSaved("")} testId="support-saved" /></>;
}
