import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import NewTicketForm from "@/components/support/NewTicketForm";
import { ASSISTANT_SUGGESTIONS, parseAssistantIntent, type AssistantIntent } from "@/pages/agency/lib/agentAssistant";
import { getDashboardStats, queryApplications, searchStudents, type ApplicationListRow, type StudentPick } from "@/pages/agency/lib/portalApplications";
import { formatDate } from "@/pages/agency/lib/portalData";
import { statusLabel, useStatusCatalog } from "@/pages/agency/lib/statusCatalog";

// AGENCY-ASSISTANT (owner 2026-12-11: "add chatbot in agency so agents can do their task with bot"): a chat drawer in the Agency
// Portal. The agent types (or taps) what they need; the assistant answers from the portal's own reads with the agent's access and
// opens the record in its drawer (STAY-ON-SCREEN). No AI provider: nothing typed here leaves Skyline.
// rule-policy: technical agency-assistant 2026-12-11 owner (AGENCY-ASSISTANT): the assistant's tasks and wording; no configurable value.

type Msg = { id: number; from: "agent" | "bot"; body: ReactNode };
const RECORD = /^\/agency\/(applications|tickets)\/[^/]+/;

export default function AgencyAssistant({ role }: { role: "agency_admin" | "agent" }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(false);
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();
  const catalog = useStatusCatalog();
  const scope = role === "agency_admin" ? "your business" : "you";

  const push = (from: Msg["from"], body: ReactNode) => setMessages((m) => [...m, { id: nextId.current++, from, body }]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages, ticket]);
  useEffect(() => {
    if (open && !messages.length) push("bot", <p>Hi! I can help with your applications, students, documents and support. What would you like to do?</p>);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // A record opens in its drawer over the screen; a page opens behind the assistant, which closes so the page shows.
  const go = (to: string) => { if (!RECORD.test(to)) setOpen(false); navigate(to); };
  const link = (to: string, label: string, testid?: string) => (
    <button type="button" onClick={() => go(to)} className="font-semibold text-primary-700 underline-offset-2 hover:underline" data-testid={testid}>{label}</button>
  );
  const appList = (rows: ApplicationListRow[]) => (
    <ul className="mt-2 space-y-1.5">{rows.map((r) => (
      <li key={r.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-app">
        <span className="flex flex-wrap items-baseline justify-between gap-x-2">{link(`/agency/applications/${r.id}`, r.studentName || r.reference || "Application")}
          <span className="text-[11px] text-foreground-500">{r.reference}</span></span>
        <span className="block text-xs text-foreground-600">{statusLabel(catalog.application, r.status)}{r.status === "draft" ? ` · ${Math.round(r.completion)}% filled` : ""}
          {r.courses[0] ? ` · ${r.courses[0].code}` : ""} · updated {formatDate(r.updatedAt)}</span>
      </li>))}</ul>
  );

  const answer = async (intent: AssistantIntent) => {
    switch (intent.kind) {
      case "help":
        push("bot", <div><p>Here is what I can do. Tap one, or type it in your own words:</p>
          <ul className="mt-1 list-disc pl-5 text-sm"><li>what needs your action, and your drafts</li><li>the status of an application (type a name, email or reference)</li>
            <li>find a student and start their application</li><li>your summary of applications</li><li>raise a support ticket here</li>
            <li>open Documents, Bookings, Commissions or the Workspace</li></ul></div>);
        return;
      case "ticket":
        push("bot", <p>Sure. Fill in the ticket below; Skyline replies in Support tickets.</p>);
        setTicket(true);
        return;
      case "newApplication":
        push("bot", <div><p>Which one?</p><div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={chip} onClick={() => go("/agency/applications/new?add=1")} data-testid="assistant-new-with-student">Add student and application</button>
          <button type="button" className={chip} onClick={() => go("/agency/applications/new")} data-testid="assistant-new-only">Application for a student on record</button></div></div>);
        return;
      case "go":
        push("bot", <p>Opening {intent.label}. {link(intent.to, `Go to ${intent.label}`)}</p>);
        go(intent.to);
        return;
      case "summary": {
        const s = await getDashboardStats();
        push("bot", <div><p>Applications for {scope}: <b>{s.total}</b> in all.</p>
          <ul className="mt-1 grid grid-cols-2 gap-1 text-sm">
            <li>Action required: <b>{s.actionRequired}</b></li><li>Drafts: <b>{s.drafts}</b></li><li>Submitted: <b>{s.submitted}</b></li>
            <li>Offer accepted: <b>{s.offerAccepted}</b></li><li>Enrolled: <b>{s.enrolled}</b></li></ul>
          {s.recent.length ? <><p className="mt-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Latest</p>{appList(s.recent.slice(0, 3))}</> : null}</div>);
        return;
      }
      case "todo": {
        const [act, drafts] = await Promise.all([queryApplications({ status: "action_required", limit: 5 }), queryApplications({ status: "draft", limit: 5 })]);
        if (!act.total && !drafts.total) { push("bot", <p>Nothing needs your action right now. 🎉</p>); return; }
        push("bot", <div>
          {act.total ? <><p><b>{act.total}</b> application{act.total === 1 ? " needs" : "s need"} your action (Skyline asked for something):</p>{appList(act.rows)}</> : <p>No application is waiting on Skyline&rsquo;s request.</p>}
          {drafts.total ? <><p className="mt-3"><b>{drafts.total}</b> draft{drafts.total === 1 ? " is" : "s are"} not submitted yet:</p>{appList(drafts.rows)}</> : null}
          {act.total > 5 || drafts.total > 5 ? <p className="mt-2">{link("/agency/applications", "See them all in Applications")}</p> : null}</div>);
        return;
      }
      case "drafts": {
        const d = await queryApplications({ status: "draft", limit: 8 });
        push("bot", d.total ? <div><p><b>{d.total}</b> draft{d.total === 1 ? "" : "s"} not submitted yet. Open one to finish it:</p>{appList(d.rows)}</div> : <p>You have no drafts.</p>);
        return;
      }
      case "student": {
        if (intent.query.length < 2) { push("bot", <p>Type the student&rsquo;s name, email or student number, e.g. &ldquo;student Jane Smith&rdquo;.</p>); return; }
        const rows: StudentPick[] = await searchStudents(intent.query, 6);
        if (!rows.length) { push("bot", <p>I found no student matching &ldquo;{intent.query}&rdquo;. {link("/agency/applications/new?add=1", "Add a new student and application")}</p>); return; }
        push("bot", <div><p>Students matching &ldquo;{intent.query}&rdquo;:</p><ul className="mt-2 space-y-1.5">{rows.map((s) => (
          <li key={s.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-student">
            <span className="block font-semibold text-foreground-900">{s.name}</span>
            <span className="block text-xs text-foreground-600">{[s.email, s.studentNumber, `${s.applications} application${s.applications === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</span>
            <span className="mt-1 flex flex-wrap gap-2 text-xs">
              {s.applications ? <button type="button" className={chip} onClick={() => void ask(s.email || s.name)}>Show applications</button> : null}
              {s.canStart ? <button type="button" className={chip} onClick={() => go("/agency/applications/new")}>Start an application</button>
                : <span className="text-foreground-500">Looked after by {s.agentName || "another agent"}</span>}
            </span></li>))}</ul></div>);
        return;
      }
      case "application": {
        if (intent.query.length < 2) { push("bot", <p>Type the student&rsquo;s name, email or the application reference, e.g. &ldquo;status of Jane Smith&rdquo;.</p>); return; }
        const r = await queryApplications({ search: intent.query, limit: 6 });
        if (!r.total) { push("bot", <p>I found no application for &ldquo;{intent.query}&rdquo;. Try a name, email or reference, or type <b>help</b>.</p>); return; }
        push("bot", <div><p>{r.total === 1 ? "Here it is:" : `${r.total} applications match “${intent.query}”:`}</p>{appList(r.rows)}</div>);
        return;
      }
    }
  };

  const ask = async (raw: string) => {
    const q = raw.trim();
    if (!q || busy) return;
    push("agent", <p>{q}</p>);
    setText(""); setBusy(true);
    try { await answer(parseAssistantIntent(q)); }
    catch (e) { push("bot", <p className="text-red-800">That did not work: {e instanceof Error ? e.message : String(e)}</p>); }
    finally { setBusy(false); }
  };

  return <>
    <button type="button" onClick={() => setOpen(true)} aria-label="Open the assistant" data-testid="assistant-open"
      className="fixed bottom-4 right-4 z-30 inline-flex min-h-[48px] items-center gap-2 rounded-full bg-primary-600 px-4 text-sm font-semibold text-white shadow-lg hover:bg-primary-700">
      <i className="ri-robot-2-line text-lg" aria-hidden="true" />Assistant
    </button>
    {open ? <Drawer title="Assistant" width="narrow" testId="assistant-drawer" onClose={() => setOpen(false)}>
      <div className="space-y-3 text-sm" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={m.from === "agent" ? "ml-8 rounded-xl rounded-br-sm bg-primary-600 px-3 py-2 text-white" : "mr-4 rounded-xl rounded-bl-sm bg-background-100 px-3 py-2 text-foreground-900"}
            data-testid={m.from === "agent" ? "assistant-you" : "assistant-bot"}>{m.body}</div>))}
        {ticket ? <div className="rounded-xl border border-background-200 p-3" data-testid="assistant-ticket">
          <NewTicketForm isStudent={false} onCancel={() => { setTicket(false); push("bot", <p>No ticket was raised.</p>); }}
            onCreated={(id, ref) => { setTicket(false); push("bot", <p>Ticket {ref} raised. {link(`/agency/tickets/${id}`, "Open it")}</p>); }} />
        </div> : null}
        {!busy && !ticket ? <div className="flex flex-wrap gap-1.5 pt-1" data-testid="assistant-suggestions">
          {ASSISTANT_SUGGESTIONS.map((s) => <button key={s.label} type="button" className={chip} onClick={() => void ask(s.text)}>{s.label}</button>)}</div> : null}
        <div ref={endRef} />
      </div>
      <div className="sticky bottom-0 -mx-4 mt-3 border-t border-background-200 bg-background-50 px-4 pt-3 sm:-mx-6 sm:px-6">
        <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask me, e.g. status of Jane Smith" maxLength={200} aria-label="Ask the assistant"
            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-background-300 px-3 text-sm" data-testid="assistant-input" />
          <button type="submit" disabled={busy || !text.trim()} className="min-h-[44px] rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white disabled:opacity-50" data-testid="assistant-send">
            {busy ? "…" : "Send"}</button></form>
      </div>
    </Drawer> : null}
  </>;
}

const chip = "rounded-full border border-primary-200 bg-white px-2.5 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-50";
