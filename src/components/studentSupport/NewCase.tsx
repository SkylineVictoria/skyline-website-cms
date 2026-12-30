// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): one drawer for a new case, for confirming a student's request and for adding any other communication: the student's open
// cases come first, so the message joins one of them unless staff say that it is a separate need.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): screen layout; the database refuses a second open case that was not asked for.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import { ALERT, LINK } from "@/components/hr/HrUi";
import { NeedsButton } from "@/components/ui/ReasonBox";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { CATEGORY_LABEL, type TicketCategory } from "@/lib/supportTickets";
import { RAISED, areasText, caseOptions, createCase, dayText, fieldsMissing, linkCase, melbourneToday, notSupport, problem, timeText, type CaseFields, type CaseOptions, type LinkSource, type WaitingRequest } from "@/lib/studentSupport";
import { CaseFieldsForm, Messages, Section, StatusChip } from "./CaseParts";

export interface FromMessage { source: LinkSource; id: string; subject: string; body?: string | null; at?: string; how: string }
const EMPTY: CaseFields = { areas: [], need: "", raisedOn: "", enrolmentId: "", paymentPlanId: "", wellbeingId: "", complianceCaseId: "", assignedTo: "", priority: "normal", followUpOn: "" };

/** Finds a student by name, number or email. */
function FindStudent({ onPick }: { onPick: (id: string) => void }) {
  const [q, setQ] = useState(""), [found, setFound] = useState<{ id: string; name: string; number: string | null }[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return undefined; }
    const h = window.setTimeout(() => { void supabase.rpc("compliance_student_pick", { p_q: q.trim() }).then(({ data }) => setFound((data ?? []) as { id: string; name: string; number: string | null }[])); }, 200);
    return () => window.clearTimeout(h);
  }, [q]);
  return <div className="space-y-2"><Field label="Student" required><TextInput autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or student number" data-testid="case-student" /></Field>
    {found ? found.length ? <ul className="fade-in divide-y divide-background-200">{found.map((s) => <li key={s.id}><button type="button" onClick={() => onPick(s.id)} className="flex w-full cursor-pointer items-baseline justify-between gap-3 px-2 py-2 text-left text-sm transition-colors hover:bg-background-100" data-testid="case-student-pick"><b className="font-semibold">{s.name}</b><span className="text-xs text-foreground-600">{s.number ?? "No student number"}</span></button></li>)}</ul>
      : <p className="text-sm text-foreground-600">No student found.</p> : null}</div>;
}

export default function NewCase({ request, from, studentId: given, onClose, onDone }: { request?: WaitingRequest; from?: FromMessage; studentId?: string; onClose: () => void; onDone: (caseId: string, text: string) => void }) {
  const [student, setStudent] = useState(request?.studentId ?? given ?? ""), [options, setOptions] = useState<CaseOptions | null>(null);
  const [mode, setMode] = useState<"open" | "new" | "other">("new"), [pick, setPick] = useState(""), [how, setHow] = useState(request ? "portal" : from?.how ?? "staff"), [type, setType] = useState<TicketCategory>("course_training");
  const [v, setV] = useState<CaseFields>({ ...EMPTY, raisedOn: melbourneToday() }), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const key = useRef(crypto.randomUUID());
  const load = useCallback(async (id: string) => {
    try {
      const o = await caseOptions(id);
      setOptions(o); setMode(o.openCases.length ? "open" : "new"); setPick(o.openCases.length === 1 ? o.openCases[0].id : "");
      const now = o.enrolments.filter((e) => e.current), plans = o.plans.filter((p) => p.status === "active");
      const raised = request?.at ?? from?.at;
      setV({ ...EMPTY, areas: request?.areas ?? [], need: (request?.messages[0]?.body ?? from?.body ?? "").slice(0, 4000), raisedOn: raised ? new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone() }).format(new Date(raised)) : melbourneToday(),
        enrolmentId: now.length === 1 ? now[0].id : "", paymentPlanId: plans.length === 1 ? plans[0].id : "" });
    } catch (e) { setError(problem(e, "The student could not be loaded.")); }
  }, [request, from]);
  useEffect(() => { if (student) void load(student); }, [student, load]);
  const message: { source: LinkSource; id: string } | null = request ? { source: "ticket", id: request.ticketId } : from ? { source: from.source, id: from.id } : null;
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (mode === "other" && request) { await notSupport(request.ticketId, type); onDone("", `${request.ref} is now ${CATEGORY_LABEL[type]}.`); return; }
      if (mode === "open" && message) { await linkCase(pick, message.source, message.id); onDone(pick, `Added to ${options?.openCases.find((c) => c.id === pick)?.caseNo ?? "the case"}.`); return; }
      const made = await createCase({ ...v, paymentPlanId: v.areas.includes("financial") ? v.paymentPlanId : "", key: key.current, studentId: student, raisedHow: how, separate: !!options?.openCases.length, ...(message ? { source: message.source, sourceId: message.id } : {}) });
      onDone(made.id, `${made.caseNo} created.`);
    } catch (e) { setError(problem(e)); } finally { setBusy(false); }
  };
  const open = options?.openCases ?? [];
  const missing = !student ? ["a student"] : mode === "open" ? [pick ? "" : "a case"] : mode === "new" ? fieldsMissing(v) : [];
  const label = mode === "other" ? "Change the type" : mode === "open" ? "Add to this case" : "Create case";
  return <HrDrawer title={request ? "Confirm Student Support" : from ? "Add to Student Support" : "Raise a support need"} subtitle={options ? `${options.student}${options.studentNumber ? ` · ${options.studentNumber}` : ""}${request ? ` · ${request.ref}` : ""}` : undefined} busy={busy} onClose={onClose} testId="support-new"
    footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>{mode === "open" && !message ? <Button disabled={!pick} onClick={() => onDone(pick, "")} data-testid="support-save">Open this case</Button> : <NeedsButton missing={options ? missing : ["a student"]} disabled={busy} onClick={() => void save()} data-testid="support-save">{busy ? "Saving…" : label}</NeedsButton>}</>}>
    {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
    {!student ? <FindStudent onPick={setStudent} /> : !options ? (error ? null : <LoadingState variant="list" rows={4} label="Loading the student" />) : <div className="fade-in">
      {request ? <Section title={request.subject}><p className="-mt-1 mb-2 text-xs text-foreground-600">{areasText(request.areas)} · sent {timeText(request.at)}</p><Messages items={request.messages} onError={setError} /></Section>
        : from ? <Section title={from.subject || "Message"}>{from.at ? <p className="-mt-1 mb-2 text-xs text-foreground-600">{timeText(from.at)}</p> : null}<p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground-900">{from.body || "No words were kept for this one."}</p></Section> : null}
      {open.length || request ? <Section title="Where does it go?" testId="support-where"><div className="space-y-1" role="radiogroup" aria-label="Where does it go?">
        {open.map((c) => <label key={c.id} className={`flex cursor-pointer items-start gap-3 rounded-md px-3 py-2 text-sm transition-colors ${mode === "open" && pick === c.id ? "bg-primary-100" : "hover:bg-background-100"}`}><input type="radio" name="where" className="mt-1 accent-primary-600" checked={mode === "open" && pick === c.id} onChange={() => { setMode("open"); setPick(c.id); }} data-testid="support-open-case" />
          <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><b className="font-semibold">{c.caseNo}</b><StatusChip status={c.status} /><span className="text-xs text-foreground-600">{areasText(c.areas)} · raised {dayText(c.raisedOn)}</span></span><span className="line-clamp-2 text-foreground-700">{c.need}</span></span></label>)}
        <label className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${mode === "new" ? "bg-primary-100" : "hover:bg-background-100"}`}><input type="radio" name="where" className="accent-primary-600" checked={mode === "new"} onChange={() => setMode("new")} data-testid="support-new-case" />{open.length ? "A separate need: create another case" : "Create a case"}</label>
        {request ? <label className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${mode === "other" ? "bg-primary-100" : "hover:bg-background-100"}`}><input type="radio" name="where" className="accent-primary-600" checked={mode === "other"} onChange={() => setMode("other")} data-testid="support-not" />This is not Student Support</label> : null}</div></Section> : null}
      {mode === "new" ? <Section title="The case"><div className="space-y-4">{request || from ? null : <Field label="How was it raised?"><Select value={how} onChange={(e) => setHow(e.target.value)} data-testid="case-how">{Object.entries(RAISED).filter(([k]) => k !== "portal").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>}
        <CaseFieldsForm value={v} onChange={setV} options={options} today={melbourneToday()} /></div></Section>
        : mode === "other" ? <Section title="The right type"><Field label="Type of communication" hint="The request goes to Support tickets under this type."><Select value={type} onChange={(e) => setType(e.target.value as TicketCategory)} data-testid="support-type">{(["enrolment_documents", "fees_payments", "course_training", "other"] as TicketCategory[]).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select></Field></Section> : null}
      {!request && !from && !given ? <button type="button" className={`mt-2 text-sm ${LINK}`} onClick={() => { setStudent(""); setOptions(null); setError(""); }}>Choose another student</button> : null}
    </div>}
  </HrDrawer>;
}
