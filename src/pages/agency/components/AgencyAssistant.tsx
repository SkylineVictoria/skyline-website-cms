import { brandText } from "@/lib/brandText";
import type { ReactNode } from "react";
import AssistantShell, { type Bot } from "@/components/assistant/AssistantShell";
import { startTicketFlow } from "@/components/assistant/ticketFlow";
import { startNewApplicationFlow } from "@/components/assistant/newApplicationFlow";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { ASSISTANT_SUGGESTIONS, parseAssistantIntent, type AssistantIntent } from "@/pages/agency/lib/agentAssistant";
import { getDashboardStats, queryApplications, searchStudents, type ApplicationListRow, type StudentPick } from "@/pages/agency/lib/portalApplications";
import { formatDate } from "@/pages/agency/lib/portalData";
import { statusLabel, useStatusCatalog } from "@/pages/agency/lib/statusCatalog";
import { isDraftStatus } from "@/lib/applicationStatuses";

// AGENCY-ASSISTANT (owner 2026-12-11: "add chatbot in agency so agents can do their task with bot"): a chat drawer in the Agency
// Portal. The agent types (or taps) what they need; the assistant answers from the portal's own reads with the agent's access and
// opens the record in its drawer (STAY-ON-SCREEN). No AI provider: nothing typed here leaves Skyline. ASSISTANT-EVERYWHERE
// (owner 2026-12-11: "I don't want no body to fill forms"): runs on the shared chat drawer; a support ticket is a chat, not a form.
// rule-policy: technical agency-assistant 2026-12-11 owner (AGENCY-ASSISTANT): the assistant's tasks and wording; no configurable value.

const RECORD = /^\/agency\/(applications|tickets)\/[^/]+/;

export default function AgencyAssistant({ role }: { role: "agency_admin" | "agent" }) {
  const catalog = useStatusCatalog();
  const { profile } = usePortalAuth();
  const scope = role === "agency_admin" ? "your agency" : "you";
  const list = (bot: Bot, rows: ApplicationListRow[]) => (
    <ul className="mt-2 space-y-1.5">{rows.map((r) => (
      <li key={r.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-app">
        <span className="flex flex-wrap items-baseline justify-between gap-x-2">{bot.link(`/agency/applications/${r.id}`, r.studentName || r.reference || "Application")}
          <span className="text-[11px] text-foreground-500">{r.reference}</span></span>
        <span className="block text-xs text-foreground-600">{statusLabel(catalog.application, r.status)}{isDraftStatus(r.status) ? ` · ${Math.round(r.completion)}% filled` : ""}
          {r.courses[0] ? ` · ${r.courses[0].code}` : ""} · updated {formatDate(r.updatedAt)}</span>
      </li>))}</ul>
  );

  const answer = async (intent: AssistantIntent, bot: Bot): Promise<void> => {
    const link = bot.link; const go = bot.go; const push = (_: "bot", b: ReactNode) => bot.say(b);
    const appList = (rows: ApplicationListRow[]) => list(bot, rows);
    switch (intent.kind) {
      case "help":
        push("bot", <div><p>Here is what I can do. Tap one, or type it in your own words:</p>
          <ul className="mt-1 list-disc pl-5 text-sm"><li>what needs your action, and your drafts</li><li>the status of an application (type a name, email or reference)</li>
            <li>find a student and start their application</li><li>your summary of applications</li><li>raise a support ticket here</li>
            <li>open Documents, Bookings, Commissions or the Workspace</li></ul></div>);
        return;
      case "ticket":
        startTicketFlow(bot, "agent", (id) => `/agency/tickets/${id}`);
        return;
      case "newApplication":
        push("bot", <div><p>Which one?</p><div className="mt-2 flex flex-wrap gap-2">
          {bot.chip("Add student and application", () => startNewApplicationFlow(bot, profile?.id ?? null, (id) => `/agency/applications/${id}`), "assistant-new-with-student")}
          {bot.chip("Application for a student on record", () => go("/agency/applications/new"), "assistant-new-only")}</div></div>);
        return;
      case "go":
        push("bot", <p>Opening {intent.label}.</p>);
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
          {act.total ? <><p><b>{act.total}</b> application{act.total === 1 ? " needs" : "s need"} {brandText("your action (Skyline asked for something):")}</p>{appList(act.rows)}</> : <p>{brandText("No application is waiting on Skyline’s request.")}</p>}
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
        if (intent.query.length < 2) { bot.ask({ prompt: <p>Type the student&rsquo;s name, email or student number.</p>, placeholder: "e.g. Jane Smith", onAnswer: (v) => answer({ kind: "student", query: v.trim() }, bot) }); return; }
        const rows: StudentPick[] = await searchStudents(intent.query, 6);
        if (!rows.length) { push("bot", <p>I found no student matching &ldquo;{intent.query}&rdquo;. {link("/agency/applications/new?add=1", "Add a new student and application")}</p>); return; }
        push("bot", <div><p>Students matching &ldquo;{intent.query}&rdquo;:</p><ul className="mt-2 space-y-1.5">{rows.map((s) => (
          <li key={s.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-student">
            <span className="block font-semibold text-foreground-900">{s.name}</span>
            <span className="block text-xs text-foreground-600">{[s.email, s.studentNumber, `${s.applications} application${s.applications === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</span>
            <span className="mt-1 flex flex-wrap gap-2 text-xs">
              {s.applications ? bot.chip("Show applications", () => answer({ kind: "application", query: s.email || s.name }, bot)) : null}
              {s.canStart ? bot.chip("Start an application", () => go("/agency/applications/new"))
                : <span className="text-foreground-500">Looked after by {s.agentName || "another consultant"}</span>}
            </span></li>))}</ul></div>);
        return;
      }
      case "application": {
        if (intent.query.length < 2) { bot.ask({ prompt: <p>Type the student&rsquo;s name, email or the application reference.</p>, placeholder: "e.g. Jane Smith", onAnswer: (v) => answer({ kind: "application", query: v.trim() }, bot) }); return; }
        const r = await queryApplications({ search: intent.query, limit: 6 });
        if (!r.total) { push("bot", <p>I found no application for &ldquo;{intent.query}&rdquo;. Try a name, email or reference, or type <b>help</b>.</p>); return; }
        push("bot", <div><p>{r.total === 1 ? "Here it is:" : `${r.total} applications match “${intent.query}”:`}</p>{appList(r.rows)}</div>);
        return;
      }
    }
  };

  // rule-policy: technical agency-assistant 2026-12-11 owner (AGENCY-ASSISTANT): the assistant's suggestions; no configurable value.
  return <AssistantShell isRecord={(to) => RECORD.test(to)} placeholder="Ask me, e.g. status of Jane Smith"
    suggestions={ASSISTANT_SUGGESTIONS.map((s) => ({ label: s.label, run: (bot: Bot) => answer(parseAssistantIntent(s.text), bot) }))}
    greeting={<p>Hi, I&rsquo;m Logi! I can help with your applications, students, documents and support. What would you like to do?</p>}
    onText={(text, bot) => answer(parseAssistantIntent(text), bot)} />;
}
