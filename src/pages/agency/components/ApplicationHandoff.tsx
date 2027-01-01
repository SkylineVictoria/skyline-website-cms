import { brandText, rtoZone } from "@/lib/brandText";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import {
  getDeclarations, getHandoffDiff, requestApplicationChange, sendGuardianRequest, takeBackApplication,
  HANDOFF_EVENT_LABEL, HANDOFF_STATE_LABEL, type Declaration, type DeclarationTick, type Handoff, type HandoffDiff,
} from "@/pages/agency/lib/handoff";
import { INVITE_SMS_LABEL, sendApplicationInvitation } from "@/pages/agency/lib/portalApplications";
import { pendingContact, reopenToEditAndResign, sendContactCode, signingPasswordNeeded, verifyContactCode } from "@/pages/agency/lib/handoff";
import { passwordProblem } from "@/lib/passwords";
import { STUDENT_STATUS_LABEL } from "@/lib/applicationStatuses";
import { studentSigningView } from "@/lib/studentSigning";
import { portalSections } from "@/pages/agency/lib/portalSections";
import { getApplication } from "@/pages/agency/lib/portalApplications";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { applyForm, pinnedForm, type FormDelta } from "../../../../supabase/functions/_shared/document-form";
import { PhoneInput } from "@/components/feature/applicationInputs";

const when = (value: string | null | undefined) => (value ? new Date(value).toLocaleString("en-AU", { timeZone: rtoZone() }) : "—");
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() });

/**
 * The declarations the student (or the parent / guardian) reads and ticks. The texts come from the server, and what is recorded is the
 * hash of the exact text shown (onChange gets { key: hash } of the ticked ones; complete when every one is ticked) and, per declaration,
 * when it was ticked and how (AGREE-ALL-TICKS: its own box or "I agree to all"). Nothing is ticked when the page opens.
 */
export function DeclarationTicks({ who, onChange, declarations: given, initial, initialTicks }: {
  who: "student" | "guardian";
  onChange: (ticked: Record<string, string>, complete: boolean, ticks: Record<string, DeclarationTick>) => void;
  declarations?: Declaration[];
  /** SIGN-KEEP (owner, 2026-12-07): the ticks already made, kept when the student goes to a step and comes back to sign. */
  initial?: Record<string, string>;
  initialTicks?: Record<string, DeclarationTick>;
}) {
  const [declarations, setDeclarations] = useState<Declaration[]>(given ?? []);
  const [ticked, setTicked] = useState<Record<string, string>>(() => ({ ...(initial ?? {}) }));
  const [ticks, setTicks] = useState<Record<string, DeclarationTick>>(() => ({ ...(initialTicks ?? {}) }));
  const [error, setError] = useState("");
  const allRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (given) { setDeclarations(given); return; }
    getDeclarations().then(setDeclarations, () => setError("The declarations could not be loaded. Reload the page."));
  }, [given]);
  const tickedCount = declarations.filter((d) => ticked[d.key]).length;
  const allTicked = declarations.length > 0 && tickedCount === declarations.length;
  // AGREE-ALL-TICKS (owner 2026-12-14): the top box shows "some ticked" while only part of the declarations are ticked.
  // rule-policy: technical agree-all-ticks 2026-12-14 owner (AGREE-ALL-TICKS): the top box is ticked when every declaration is; no configurable value.
  useEffect(() => { if (allRef.current) allRef.current.indeterminate = tickedCount > 0 && !allTicked; }, [tickedCount, allTicked]);
  const publish = (next: Record<string, string>, nextTicks: Record<string, DeclarationTick>) => {
    setTicked(next); setTicks(nextTicks);
    onChange(next, declarations.length > 0 && declarations.every((x) => next[x.key]), nextTicks);
  };
  const toggle = (d: Declaration, on: boolean) => {
    const next = { ...ticked }; const nextTicks = { ...ticks };
    if (on) { next[d.key] = d.hash; nextTicks[d.key] = { at: new Date().toISOString(), via: "individual" }; }
    else { delete next[d.key]; delete nextTicks[d.key]; }
    publish(next, nextTicks);
  };
  // "I agree to all": ticks every declaration not ticked yet (recorded as agree_all; one already ticked keeps its own time), or unticks all.
  const toggleAll = (on: boolean) => {
    if (!on) { publish({}, {}); return; }
    const at = new Date().toISOString();
    const next = { ...ticked }; const nextTicks = { ...ticks };
    for (const d of declarations) if (!next[d.key]) { next[d.key] = d.hash; nextTicks[d.key] = { at, via: "agree_all" }; }
    publish(next, nextTicks);
  };
  if (error) return <p role="alert" className="text-sm text-red-800">{error}</p>;
  if (!declarations.length) return <LoadingState variant="list" rows={3} label="Loading the declarations" />;
  return (
    <div className="space-y-3" data-testid="declaration-ticks">
      <label className="flex items-start gap-3 rounded-lg border border-primary-200 bg-primary-50/70 p-4 text-sm text-foreground-950">
        <input ref={allRef} type="checkbox" checked={allTicked} onChange={(e) => toggleAll(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-primary-500" data-testid="declaration-agree-all" />
        <span>
          <span className="block font-semibold">{who === "student" ? "I have read and agree to all the declarations below." : "As the parent or guardian, I have read and agree to all the declarations below for the student."}</span>
          <span className="mt-0.5 block text-xs text-foreground-600">This ticks each one below; each is recorded separately. You can untick any of them. {tickedCount} of {declarations.length} ticked.</span>
        </span>
      </label>
      {declarations.map((d) => (
        <div key={d.key} className="rounded-lg border border-background-200 bg-background-50 p-4">
          <p className="font-heading text-sm font-semibold text-foreground-950">{d.title}</p>
          <div className="mt-2 max-h-48 space-y-2 overflow-y-auto whitespace-pre-line text-xs leading-relaxed text-foreground-700">{d.body}</div>
          <label className="mt-3 flex items-start gap-3 text-sm text-foreground-900">
            <input type="checkbox" checked={Boolean(ticked[d.key])} onChange={(e) => toggle(d, e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-primary-500" data-testid={`declaration-${d.key}`} />
            <span>{who === "student" ? "I have read and agree to this." : "As the parent or guardian, I have read and agree to this for the student."}</span>
          </label>
        </div>
      ))}
    </div>
  );
}

/** Why a text message did not go (the ClickSend outcome code recorded with the event), in plain words. */
const SMS_REASON: Record<string, string> = {
  invalid_recipient: "the mobile number is not valid for text messages",
  insufficient_credit: "the ClickSend account has no credit left",
  sender_rejected: "ClickSend refused the sender name (set an approved sender in Integrations › ClickSend)",
  country_not_enabled: "ClickSend is not enabled for that country",
  unauthorized: "ClickSend refused the username or API key (check Integrations › ClickSend)",
  rejected: "ClickSend refused the message",
  rate_limit: "ClickSend was busy (too many messages); send it again",
  provider: "ClickSend had an error; send it again",
  timeout: "ClickSend did not answer in time; send it again",
  network: "ClickSend could not be reached; send it again",
  schema: "ClickSend gave an answer we could not read",
  empty_body: "the message was empty",
  no_mobile: "the application has no mobile number",
  not_connected: "ClickSend is not connected (Integrations › Connections)",
};
const smsReason = (detail: Record<string, unknown> | undefined) => {
  const code = typeof detail?.code === "string" ? detail.code : "";
  const to = typeof detail?.endsWith === "string" ? ` (to the number ending ${detail.endsWith})` : "";
  // SMS-DELIVERY-REPORTS: ClickSend's own words for a text the phone did not receive.
  const reason = typeof detail?.reason === "string" ? `ClickSend: ${detail.reason}` : "";
  return code ? `${SMS_REASON[code] ?? code}${to}` : reason ? `${reason}${to}` : to ? to.slice(2, -1) : "";
};

function Timeline({ handoff }: { handoff: Handoff }) {
  if (!handoff.events.length) return null;
  return (
    <ol className="space-y-1.5 border-l border-background-200 pl-4 text-sm" data-testid="handoff-timeline">
      {handoff.events.map((e, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary-500" aria-hidden="true" />
          <span className="font-medium text-foreground-900">{HANDOFF_EVENT_LABEL[e.event] ?? e.event}</span>
          <span className="text-foreground-500"> · {when(e.at)}{e.actorName ? ` · ${e.actorName}` : ""}</span>
          {(e.event === "sms_failed" || e.event === "sms_skipped" || e.event === "sms_undelivered") && smsReason(e.detail) ? <p className="mt-0.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900" data-testid="handoff-sms-reason">Why: {smsReason(e.detail)}</p> : null}
          {e.event === "change_requested" && typeof e.detail?.note === "string" ? <p className="mt-0.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">“{e.detail.note}”</p> : null}
        </li>
      ))}
      {handoff.lastSavedAt && handoff.state === "with_student" ? <li className="text-foreground-500">Last saved by the student · {when(handoff.lastSavedAt)}</li> : null}
    </ol>
  );
}

const show = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : Array.isArray(value) ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value));

/** The form's own label for a saved answer ("Date of Birth", not date_of_birth). */
const FIELD_LABEL = new Map(portalSections.flatMap((section) => section.fields.map((field) => [field.name, field.label] as const)));
const labelOf = (name: string, form?: FormDelta | null) => form?.added.find((f) => f.key === name)?.label || form?.changed[name]?.label || FIELD_LABEL.get(name) || name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** The form version the application was started with (null = Skyline's own form). */
function useApplicationForm(applicationId: string): FormDelta | null {
  const [form, setForm] = useState<FormDelta | null>(null);
  useEffect(() => {
    if (!applicationId) return undefined;
    let live = true;
    void getApplication(applicationId, false).then((a) => { if (live) setForm(pinnedForm(a?.data)); }, () => undefined);
    return () => { live = false; };
  }, [applicationId]);
  return form;
}

/** A long answer (the ticked declarations) as a short line, the whole text one click away. */
function DiffValue({ value, strike = false }: { value: unknown; strike?: boolean }) {
  const [open, setOpen] = useState(false);
  const text = typeof value === "string" && value.startsWith("data:image/") ? "Signed" : Array.isArray(value) && value.length > 2 && !open ? `${value.length} items agreed` : show(value);
  const long = text.length > 140 && !open;
  return (
    <span className={strike ? "text-foreground-600 line-through" : "font-medium text-foreground-900"}>
      {long ? `${text.slice(0, 140)}…` : text}
      {(long || (Array.isArray(value) && value.length > 2)) ? (
        <button type="button" onClick={() => setOpen((v) => !v)} className="ml-1 cursor-pointer text-2xs font-semibold text-primary-700 no-underline hover:underline">{open ? "Show less" : "Show all"}</button>
      ) : null}
    </span>
  );
}

/** What the student changed: the application sent vs submitted (or the current draft while it is still with them). */
export function HandoffDiffView({ applicationId, viewer = "staff" }: { applicationId: string; viewer?: "staff" | "student" }) {
  const form = useApplicationForm(applicationId);
  const [diff, setDiff] = useState<HandoffDiff | null>(null);
  useEffect(() => { getHandoffDiff(applicationId).then(setDiff, () => setDiff(null)); }, [applicationId]);
  if (!diff?.source) return null;
  return (
    <div className="space-y-2" data-testid="handoff-diff">
      <p className="text-sm font-semibold text-foreground-900">
        {viewer === "student"
          ? (diff.source === "submitted" ? "What you changed before submitting" : "What you have changed so far")
          : (diff.source === "submitted" ? "What the student changed before submitting" : "What the student has changed so far")} ({diff.changes.length})
      </p>
      {diff.changes.length ? (
        <div className="overflow-x-auto rounded-lg border border-background-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-background-100 text-foreground-600"><tr><th className="px-3 py-2">Question</th><th className="px-3 py-2">{viewer === "student" ? "Your consultant entered" : "Sent to the student"}</th><th className="px-3 py-2">{viewer === "student" ? "Your answer" : "Student's answer"}</th></tr></thead>
            <tbody>{diff.changes.filter((c) => !c.field.endsWith("__doc")).map((c) => (
              <tr key={c.field} className="border-t border-background-200 align-top">
                <td className="px-3 py-2 font-medium text-foreground-800">{labelOf(c.field, form)}</td>
                <td className="px-3 py-2"><DiffValue value={c.before} strike /></td>
                <td className="px-3 py-2"><DiffValue value={c.after} /></td>
              </tr>))}</tbody>
          </table>
        </div>
      ) : <p className="text-sm text-foreground-600">The student changed nothing.</p>}
    </div>
  );
}

/**
 * Agent / staff view of an application sent to the student: "With student", the timeline, Take back (before submit) and Resend.
 * Resend revokes the old link and sends a new one (the daily limit of the invitation rules applies).
 */
export function AgentHandoffPanel({ applicationId, handoff, onChanged, viewer = "staff" }: { applicationId: string; handoff: Handoff; onChanged: () => void; viewer?: "staff" | "student" }) {
  const student = viewer === "student";
  const [busy, setBusy] = useState<"" | "take" | "resend">("");
  const [error, setError] = useState("");
  const [confirmTake, setConfirmTake] = useState(false);
  const [note, setNote] = useState("");
  const run = async (kind: "take" | "resend") => {
    setBusy(kind); setError("");
    try {
      if (kind === "take") await takeBackApplication(applicationId);
      else { const sms = await sendApplicationInvitation(applicationId); setNote(["Link sent again by email.", INVITE_SMS_LABEL[sms]].filter(Boolean).join(" ")); }
      setConfirmTake(false);
      onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); }
    finally { setBusy(""); }
  };
  if (!handoff.state) return null;
  const withStudent = handoff.state === "with_student" || handoff.state === "waiting_guardian";
  return (
    <section className="space-y-3 rounded-card border border-background-200 bg-background-50 p-5" data-testid="agent-handoff">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-heading text-lg font-semibold">Student review and signature</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${withStudent ? "bg-sky-100 text-sky-900" : handoff.state === "change_requested" ? "bg-amber-100 text-amber-900" : handoff.state === "submitted" ? "bg-emerald-100 text-emerald-900" : "bg-background-200 text-foreground-800"}`}
          data-testid="handoff-state">{student && handoff.state === "with_student" ? STUDENT_STATUS_LABEL.awaiting_student_signature : HANDOFF_STATE_LABEL[handoff.state]}</span>
      </div>
      {student ? (
        <p className="text-sm text-foreground-700">{handoff.state === "with_student" ? "Your consultant sent you this application. Check it on the Application form tab, change what is wrong, then sign it there. Something your consultant set is wrong? Request a change."
          : handoff.state === "waiting_guardian" ? "You have signed. It is submitted once your parent or guardian signs."
          : handoff.state === "submitted" ? brandText("You signed and submitted this application. SLIT admissions will review it.")
          : handoff.state === "change_requested" ? `You asked your consultant: “${handoff.changeNote}”. They will send it back to you.`
          : "Your consultant is making changes. You will get an email when it is ready for you again."}</p>
      ) : null}
      {!student && withStudent ? <p className="text-sm text-foreground-700">The student has the application. You can still edit the answers; only the student ticks the declarations and signs.
        {handoff.invite?.state === "expired" ? " Their link has expired: resend it." : ""}</p> : null}
      {!student && handoff.state === "waiting_guardian" ? <p className="text-sm text-foreground-700">The student is under 18 and has signed. It is submitted once {handoff.guardian ? `${handoff.guardian.name} (${handoff.guardian.relationship})` : "their parent or guardian"} signs.</p> : null}
      {!student && handoff.state === "change_requested" ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">The student asked for a change: “{handoff.changeNote}”. Make the change, then send it to the student again.</p> : null}
      <Timeline handoff={handoff} />
      {handoff.state === "submitted" || withStudent ? <HandoffDiffView applicationId={applicationId} viewer={viewer} /> : null}
      {error ? <p role="alert" className="text-sm text-red-800">{error}</p> : null}
      {note ? <p role="status" className="text-sm text-emerald-800">{note}</p> : null}
      {student && handoff.state === "with_student" ? <RequestChangeButton applicationId={applicationId} onDone={onChanged} /> : null}
      {student && handoff.state === "waiting_guardian" ? <GuardianRequestForm applicationId={applicationId} handoff={handoff} onSent={onChanged} /> : null}
      {!student && withStudent ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={Boolean(busy)} onClick={() => setConfirmTake(true)} data-testid="handoff-take-back">Take back</Button>
          {handoff.state === "with_student" ? <Button variant="ghost" disabled={Boolean(busy)} onClick={() => void run("resend")} data-testid="handoff-resend">{busy === "resend" ? "Sending…" : "Resend link"}</Button> : null}
        </div>
      ) : null}
      <Modal open={confirmTake} title="Take the application back?" onClose={() => setConfirmTake(false)}
        footer={<><Button variant="ghost" onClick={() => setConfirmTake(false)}>Cancel</Button><Button disabled={busy === "take"} onClick={() => void run("take")}>{busy === "take" ? "Taking back…" : "Take back"}</Button></>}>
        <p className="text-sm text-foreground-700">The student's link stops working and they see “Your consultant has taken this application back”. You can edit it again, then send it to them once more.
          {handoff.state === "waiting_guardian" ? " The student's signature and the parent / guardian's link are cancelled: both sign again." : ""}</p>
      </Modal>
    </section>
  );
}

/**
 * The bar above the application's tabs (owner 2026-11-27): where the application is with the student, and the agent's / staff's
 * actions in place: Resend link, Take back (the application comes back to the agent to change, then is sent again), Details.
 */
// rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
export function HandoffStrip({ applicationId, handoff, onChanged, onOpen, viewer = "staff", status }: {
  applicationId: string; handoff: Handoff; onChanged: () => void; onOpen: () => void; viewer?: "staff" | "student";
  /** The application status: with it the student reads why they can or cannot sign now (SIGN-BUTTON-AWAITING). */
  status?: string;
}) {
  const [busy, setBusy] = useState<"" | "take" | "resend">("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [confirmTake, setConfirmTake] = useState(false);
  if (!handoff.state) return null;
  const withStudent = handoff.state === "with_student" || handoff.state === "waiting_guardian";
  const staff = viewer === "staff";
  const run = async (kind: "take" | "resend") => {
    setBusy(kind); setError(""); setNote("");
    try {
      if (kind === "take") await takeBackApplication(applicationId);
      else { const sms = await sendApplicationInvitation(applicationId); setNote(["Link sent again by email.", INVITE_SMS_LABEL[sms]].filter(Boolean).join(" ")); }
      setConfirmTake(false);
      onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); }
    finally { setBusy(""); }
  };
  const tone = withStudent ? "bg-sky-100 text-sky-900" : handoff.state === "change_requested" ? "bg-amber-100 text-amber-900"
    : handoff.state === "submitted" ? "bg-emerald-100 text-emerald-900" : "bg-background-200 text-foreground-800";
  return (
    <div className="mt-4 rounded-card border border-background-200 bg-background-50 px-4 py-2.5" data-testid="handoff-strip">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <i className="ri-quill-pen-line text-base text-primary-600" aria-hidden="true" />
        <span className="font-medium text-foreground-900">Student review and signature</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`} data-testid="handoff-strip-state">{!staff && handoff.state === "with_student" ? STUDENT_STATUS_LABEL.awaiting_student_signature : HANDOFF_STATE_LABEL[handoff.state]}</span>
        {/* STUDENT-TO-SIGN-PILL (owner 2026-12-21): the agent / staff view says where it is; the only action is Take back (and Resend). */}
        {staff && handoff.state === "with_student" ? <span className="text-xs text-foreground-600" data-testid="handoff-strip-hint">Sent to the student to review and sign.</span> : null}
        {staff && handoff.invite?.state === "expired" ? <span className="text-xs text-amber-800">Link expired</span> : null}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {staff && handoff.state === "with_student" ? (
            <Button variant="outline" disabled={Boolean(busy)} onClick={() => void run("resend")} data-testid="strip-resend">
              <i className="ri-mail-send-line" aria-hidden="true" /> {busy === "resend" ? "Sending…" : "Resend link"}
            </Button>
          ) : null}
          {staff && withStudent ? (
            <Button variant="outline" disabled={Boolean(busy)} onClick={() => setConfirmTake(true)} data-testid="strip-take-back">
              <i className="ri-arrow-go-back-line" aria-hidden="true" /> Take back to edit
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onOpen} data-testid="strip-open">Details <i className="ri-arrow-right-line" aria-hidden="true" /></Button>
        </span>
      </div>
      {!staff && status ? (
        <p className="mt-1.5 text-sm text-foreground-700" data-testid="handoff-student-message">
          {studentSigningView({ status, handoffState: handoff.state, signedAt: handoff.signedAt ?? handoff.submittedAt, changeNote: handoff.changeNote, formatDate: shortDay }).message}
        </p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-red-800">{error}</p> : null}
      {note ? <p role="status" className="mt-2 text-sm text-emerald-800">{note}</p> : null}
      <Modal open={confirmTake} title="Take the application back?" onClose={() => setConfirmTake(false)}
        footer={<><Button variant="ghost" onClick={() => setConfirmTake(false)}>Cancel</Button><Button disabled={busy === "take"} onClick={() => void run("take")}>{busy === "take" ? "Taking back…" : "Take back"}</Button></>}>
        <p className="text-sm text-foreground-700">The status goes back to “With consultant”: the student's link stops working until you send it again.
          {handoff.state === "waiting_guardian" ? " The student's signature and the parent / guardian's link are cancelled: both sign again." : ""}</p>
      </Modal>
    </div>
  );
}

/** Request a change (student): a note to the agent; the application goes back to them and is view-only until they send it again. */
export function RequestChangeButton({ applicationId, onDone, label = "Request a change" }: { applicationId: string; onDone: () => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [question, setQuestion] = useState("");
  const form = useApplicationForm(open ? applicationId : "");
  // DYNAMIC-DOCUMENTS: every question of this application's own form version, the added ones too
  const questions = applyForm(portalSections, form).flatMap((s) => s.fields.filter((f) => !["static", "table", "terms"].includes(f.type) && f.added?.by !== "staff" && f.name !== "checklist").map((f) => f.label));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true); setError("");
    try { await requestApplicationChange(applicationId, `${question ? `${question}: ` : ""}${note.trim()}`); setOpen(false); onDone(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request could not be sent."); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary-700 hover:underline" data-testid="request-change">
        <i className="ri-chat-forward-line" aria-hidden="true" /> {label}
      </button>
      <Modal open={open} title="Request a change" onClose={() => setOpen(false)}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={busy || note.trim().length < 3} onClick={() => void send()}>{busy ? "Sending…" : "Send to my consultant"}</Button></>}>
        <label className="mb-1 block text-sm" htmlFor="request-change-question">Which question is it about? (optional)</label>
        <SearchableSelect id="request-change-question" value={question} onChange={(e) => setQuestion(e.target.value)} className="mb-3 w-full rounded-md border border-background-300 px-3 py-2 text-sm">
          <option value="">Something else</option>{[...new Set(questions)].map((q) => <option key={q} value={q}>{q}</option>)}</SearchableSelect>
        <label className="block text-sm" htmlFor="request-change-note">What should your consultant change? (for example the course, intake or fees)</label>
        <textarea id="request-change-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={4}
          className="mt-2 w-full rounded-md border border-background-300 px-3 py-2 text-sm" />
        <p className="mt-2 text-xs text-foreground-600">Your application goes back to your consultant and is view-only for you until they send it again. What you saved is kept.</p>
        {error ? <p role="alert" className="mt-2 text-sm text-red-800">{error}</p> : null}
      </Modal>
    </>
  );
}

/** The student under 18 names a parent / guardian, who gets an email link to verify and sign. */
export function GuardianRequestForm({ applicationId, handoff, onSent }: { applicationId: string; handoff: Handoff | null; onSent: () => void }) {
  const [form, setForm] = useState({ name: "", relationship: "", email: "", mobile: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [texted, setTexted] = useState(false);
  const guardian = handoff?.guardian;
  const set = (key: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });
  const send = async () => {
    setBusy(true); setError("");
    try { const r = await sendGuardianRequest(applicationId, form); setSent(true); setTexted(r.sms === "sent"); onSent(); }
    catch (e) { setError(e instanceof Error ? e.message : "The email could not be sent."); }
    finally { setBusy(false); }
  };
  const input = "mt-1 w-full rounded-md border border-background-300 px-3 py-2 text-sm";
  return (
    <section className="space-y-3 rounded-card border border-sky-200 bg-sky-50/60 p-5" data-testid="guardian-request">
      <h2 className="font-heading text-lg font-semibold">Waiting for your parent or guardian</h2>
      <p className="text-sm text-foreground-700">You are under 18, so a parent or guardian signs too. Your application is submitted once they have signed.</p>
      {guardian && guardian.state !== "failed" && guardian.state !== "revoked" ? (
        <p className="text-sm text-foreground-800">We emailed {guardian.name} ({guardian.relationship}) at {guardian.email}{guardian.sentAt ? ` on ${when(guardian.sentAt)}` : ""}.
          {guardian.state === "expired" ? " The link has expired: send it again below." : " You can send it again below, for example to another address."}</p>
      ) : null}
      {sent ? <p role="status" className="text-sm font-medium text-emerald-800">Sent{texted ? " by email and text message" : ""}. Ask them to check their {texted ? "email or phone" : "email"}.</p> : null}
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <label className="text-sm">Parent or guardian's full name<input required value={form.name} onChange={set("name")} className={input} maxLength={120} /></label>
        <label className="text-sm">Relationship to you<input required value={form.relationship} onChange={set("relationship")} placeholder="Mother, father, legal guardian…" className={input} maxLength={60} /></label>
        <label className="text-sm">Their email<input required type="email" value={form.email} onChange={set("email")} className={input} maxLength={254} /></label>
        {/* // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged. */}
        <label className="text-sm">Their mobile<PhoneInput id="handoff-guardian-mobile" name="handoff_guardian_mobile" kind="mobile" required value={form.mobile} onChange={(v) => setForm((f) => ({ ...f, mobile: v }))} /></label>
        <div className="sm:col-span-2"><Button type="submit" disabled={busy}>{busy ? "Sending…" : guardian ? "Send again" : "Send to my parent or guardian"}</Button></div>
      </form>
      {error ? <p role="alert" className="text-sm text-red-800">{error}</p> : null}
    </section>
  );
}

/** What a student sees when the application is not theirs to edit right now. Returns null when they may continue. */
export function StudentHandoffNotice({ applicationId, handoff, onChanged }: { applicationId: string; handoff: Handoff | null; onChanged: () => void }) {
  if (!handoff?.state || handoff.state === "with_student" || handoff.state === "submitted") return null;
  if (handoff.state === "waiting_guardian") return <GuardianRequestForm applicationId={applicationId} handoff={handoff} onSent={onChanged} />;
  return (
    <section className="space-y-2 rounded-card border border-amber-200 bg-amber-50/70 p-5" data-testid="student-handoff-notice">
      <h2 className="font-heading text-lg font-semibold">{handoff.state === "change_requested" ? "Waiting for your consultant" : "Your consultant has taken this application back"}</h2>
      <p className="text-sm text-foreground-700">
        {handoff.state === "change_requested"
          ? <>You asked: “{handoff.changeNote}”. Your consultant will make the change and send the application back to you. Until then it is view-only.</>
          : <>Your consultant is making changes. You will get an email when it is ready for you again. What you saved is kept, and anything you had not saved stays on this device as a draft.</>}
      </p>
    </section>
  );
}

/** The password a guest student creates when signing (needed: the account has no password or Google yet). */
export interface SignPassword { needed: boolean; password: string; valid: boolean }

/**
 * APPLICATION-INVITE-GUEST-START (owner, 2026-11-26): a student who opened the application from the link alone creates their
 * password at the signature, so they can sign in to their SLIT account later. Shows nothing once the student has made their own password (or uses Google, or has submitted before).
 */
export function SignPasswordFields({ applicationId, onChange }: { applicationId: string; onChange: (value: SignPassword) => void }) {
  const [needed, setNeeded] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  // CONTACT-VERIFY: a channel still to confirm (the email when the link came by text) needs its 6-digit code before signing.
  const [pending, setPending] = useState<{ kind: string; value: string } | null>(null);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const report = (pw: string, again: string, need: boolean, contactOk: boolean) =>
    onChange({ needed: need, password: pw, valid: (!need || !passwordProblem(pw, again)) && contactOk });
  useEffect(() => {
    let live = true;
    void Promise.all([signingPasswordNeeded(applicationId), pendingContact()]).then(([need, p]) => {
      if (!live) return;
      setNeeded(need); setPending(p);
      report("", "", need, !p);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- checked once
  }, []);
  if (!needed && !pending) return null;
  const update = (next: string, again: string) => {
    setPassword(next); setConfirm(again);
    report(next, again, Boolean(needed), !pending || confirmed);
  };
  const sendCode = async () => {
    setBusy(true); setCodeError("");
    try { await sendContactCode(); setCodeSent(true); } catch (e) { setCodeError(e instanceof Error ? e.message : "A code could not be sent."); } finally { setBusy(false); }
  };
  const checkCode = async () => {
    setBusy(true); setCodeError("");
    try {
      const r = await verifyContactCode(code.trim(), applicationId);
      if (!r.ok) throw new Error(r.error ?? "That code is not right.");
      setConfirmed(true); report(password, confirm, Boolean(needed), true);
    } catch (e) { setCodeError(e instanceof Error ? e.message : "The code could not be checked."); } finally { setBusy(false); }
  };
  const input = "mt-1 w-full rounded-md border border-background-300 px-3 py-2 text-sm";
  return (
    <div className="space-y-4 rounded-lg border border-primary-200 bg-primary-50/40 p-4" data-testid="sign-password">
      {pending ? (
        <div className="space-y-2" data-testid="sign-contact-code">
          <p className="text-sm font-semibold text-foreground-900">Confirm your {pending.kind === "email" ? "email" : "mobile"}</p>
          {confirmed ? <p role="status" className="text-sm text-emerald-800"><i className="ri-checkbox-circle-line" aria-hidden="true" /> Confirmed.</p> : (
            <>
              <p className="text-xs text-foreground-600">We send a 6-digit code to {pending.value}{brandText(". SLIT sends your offer and updates there.")}</p>
              <div className="flex flex-wrap items-end gap-3">
                <button type="button" disabled={busy} onClick={() => void sendCode()} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold hover:bg-background-100">{codeSent ? "Send another code" : pending.kind === "email" ? "Email me a code" : "Text me a code"}</button>
                {codeSent ? <>
                  <label className="text-sm">Code<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className={`${input} w-32 font-mono tracking-widest`} data-testid="sign-contact-code-input" /></label>
                  <button type="button" disabled={busy || code.length !== 6} onClick={() => void checkCode()} className="rounded-md bg-primary-500 px-3 py-2 text-sm font-semibold text-background-50 disabled:opacity-50">Confirm</button>
                </> : null}
              </div>
              {codeError ? <p role="alert" className="text-xs text-red-800">{codeError}</p> : null}
            </>
          )}
        </div>
      ) : null}
      {needed ? (
        <div className="space-y-2">
          {/* PASSWORD-WHY (owner 2026-12-11: "ask the student properly to create a password for future study and tracking the application"). */}
          <p className="text-sm font-semibold text-foreground-900">{brandText("Create your Skyline password")}</p>
          <p className="text-xs text-foreground-700">This password is yours to keep. Next time, sign in with your email and this password to track your application, and once you start, to study: your classes, assessments, results and documents, all in one place.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Password<input type={show ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => update(e.target.value, confirm)} className={input} data-testid="sign-password-new" /></label>
            <label className="text-sm">Confirm password<input type={show ? "text" : "password"} autoComplete="new-password" value={confirm} onChange={(e) => update(password, e.target.value)} className={input} data-testid="sign-password-confirm" /></label>
          </div>
          {password ? <p className="text-xs text-foreground-600">{passwordProblem(password, confirm || undefined) ?? "Looks good."}</p> : null}
          <label className="flex items-center gap-2 text-xs text-foreground-600"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="h-4 w-4" />Show password</label>
        </div>
      ) : null}
    </div>
  );
}

// rule-policy: technical agent-edit-resign 2026-12-19 owner (AGENT-EDIT-RESIGN): the agent may reopen a signed application until the offer letter; no configurable value.
/**
 * AGENT-EDIT-RESIGN (owner 2026-12-19: "once student sign if agent want to change same edit and resign"): on a Submitted application
 * (signed, no offer letter yet) the agent or SLIT reopens it: Action required, the form opens for editing, then "Send to student" and
 * the student signs again.
 */
export function EditAndResignButton({ applicationId, onDone }: { applicationId: string; onDone: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    setBusy(true); setError("");
    try {
      await reopenToEditAndResign(applicationId, note.trim());
      setOpen(false); setNote("");
      onDone("Reopened. Make your changes, then send it to the student to sign again.");
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} data-testid="edit-resign">
        <i className="ri-edit-2-line" aria-hidden="true" /> Edit and re-sign
      </Button>
      <Modal open={open} title="Edit and re-sign" onClose={() => setOpen(false)}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={busy} onClick={() => void run()} data-testid="edit-resign-confirm">{busy ? "Reopening…" : "Reopen to edit"}</Button></>}>
        <div className="space-y-3 text-sm text-foreground-700">
          <p>The student has signed this application. Reopening it lets you change it; the status becomes Action required until the student signs again.</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Make your changes on the Application form.</li>
            <li>Send it to the student: the status shows Student to sign.</li>
            <li>The student signs and it is Submitted again.</li>
          </ol>
          {/* // rule-policy: technical agent-edit-resign 2026-12-19 owner (AGENT-EDIT-RESIGN): an optional note kept in the history; no configurable value. */}
          <label className="block">
            <span className="mb-1 block font-medium text-foreground-900">What changes? (optional, kept in the history)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)}
              /* // rule-policy: technical agent-edit-resign 2026-12-19 owner (AGENT-EDIT-RESIGN): the note is kept to 500 characters as the database keeps it; no configurable value. */
              maxLength={500} rows={3}
              className="w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm" />
          </label>
          {error ? <p role="alert" className="text-red-800">{error}</p> : null}
        </div>
      </Modal>
    </>
  );
}
