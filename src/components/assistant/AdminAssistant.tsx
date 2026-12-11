import { supabase } from "@/pages/admin/lib/supabase";
import AssistantShell, { type Bot } from "@/components/assistant/AssistantShell";
import { dayLabel, parseAdminIntent, type AdminIntent } from "@/lib/assistant/words";
import { listTickets, CATEGORY_LABEL, STATUS_LABEL } from "@/lib/supportTickets";
import { queryApplications, type ApplicationListRow } from "@/pages/agency/lib/portalApplications";
import { formatDate } from "@/pages/agency/lib/portalData";
import { statusLabel, useStatusCatalog } from "@/pages/agency/lib/statusCatalog";
import type { AbsenceRequest, RescheduleRequest } from "@/pages/admin/lms/ScheduleApprovalsPage";

// ASSISTANT-EVERYWHERE (owner 2026-12-11: "Put chatbot on ... admin page also I don't want them to go over app related tasks which they
// need to click everywhere chatbot should be enough"): the CMS assistant for Admins. It finds a student or an application (opened in the
// record drawer), shows what waits (leave requests, class moves, tickets, submitted applications) and decides leave and class moves in the
// chat (student_absence_decide / class_reschedule_decide; a rejection asks for the reason, as the approvals page does). Same reads and
// server checks as the pages.
// rule-policy: technical assistant-everywhere 2026-12-11 owner (ASSISTANT-EVERYWHERE): the CMS assistant's tasks and wording; no configurable value.

type StudentHit = { id: string; full_name: string | null; student_number: string | null; email: string | null };
const RECORD = /^\/admin\/(students|applications|tickets)\/[^/]+$/;
const rpc = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
};
const pendingLeave = async () => (await rpc<AbsenceRequest[] | null>("student_absence_requests_list") ?? []).filter((r) => r.status === "pending");
const pendingMoves = async () => ((await rpc<{ requests?: RescheduleRequest[] } | null>("class_reschedule_requests_list"))?.requests ?? []).filter((r) => r.status === "pending");
const card = "rounded-md border border-background-200 bg-white px-2.5 py-1.5";
const range = (from: string, to: string) => `${dayLabel(from)}${to !== from ? ` – ${dayLabel(to)}` : ""}`;

export default function AdminAssistant() {
  const catalog = useStatusCatalog();

  const appList = (bot: Bot, rows: ApplicationListRow[]) => <ul className="mt-2 space-y-1.5">{rows.map((r) => (
    <li key={r.id} className={card} data-testid="assistant-app">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">{bot.link(`/admin/applications/${r.id}`, r.studentName || r.reference || "Application")}
        <span className="text-[11px] text-foreground-500">{r.reference}</span></span>
      <span className="block text-xs text-foreground-600">{statusLabel(catalog.application, r.status)}{r.courses[0] ? ` · ${r.courses[0].code}` : ""}{r.agencyName ? ` · ${r.agencyName}` : ""} · updated {formatDate(r.updatedAt)}</span>
    </li>))}</ul>;

  // A rejection needs the reason (the person it goes back to sees it).
  const reject = (bot: Bot, what: string, send: (note: string) => Promise<void>) => {
    const ask = () => bot.ask({
      prompt: <p>Why is {what} rejected? They will see your reason.</p>, placeholder: "The reason",
      onAnswer: async (note) => { if (!note.trim()) { ask(); return; } await send(note.trim()); },
    });
    ask();
  };

  const leave = async (bot: Bot) => {
    const rows = await pendingLeave();
    if (!rows.length) { bot.say(<p>No leave request is waiting.</p>); return; }
    bot.say(<div><p><b>{rows.length}</b> leave request{rows.length === 1 ? " is" : "s are"} waiting:</p><ul className="mt-2 space-y-1.5">{rows.slice(0, 8).map((r) => {
      const who = r.student || "Student";
      const decide = async (approve: boolean, note: string | null) => {
        await rpc("student_absence_decide", { p_id: r.id, p_approve: approve, p_note: note });
        bot.say(<p data-testid="assistant-decided">{approve ? `Approved: ${who} shows as Excused on ${range(r.from, r.to)}.` : `Rejected: ${who} sees why.`}</p>);
      };
      return <li key={r.id} className={card} data-testid="assistant-leave-row">
        <span className="block font-semibold text-foreground-900">{bot.link(`/admin/students/${r.studentId}`, who)} · {range(r.from, r.to)}</span>
        <span className="block text-xs text-foreground-600">{r.reason}{r.note ? ` · “${r.note}”` : ""} · {r.classes} class{r.classes === 1 ? "" : "es"}</span>
        <span className="mt-1 flex flex-wrap gap-1.5">{bot.chip(`Approve ${who}`, () => decide(true, null), "assistant-leave-approve")}
          {bot.chip(`Reject ${who}`, () => reject(bot, `${who}'s leave`, (note) => decide(false, note)), "assistant-leave-reject")}</span>
      </li>;
    })}</ul></div>);
  };

  const moves = async (bot: Bot) => {
    const rows = await pendingMoves();
    if (!rows.length) { bot.say(<p>No class move is waiting.</p>); return; }
    bot.say(<div><p><b>{rows.length}</b> class move{rows.length === 1 ? " is" : "s are"} waiting:</p><ul className="mt-2 space-y-1.5">{rows.slice(0, 8).map((r) => {
      const what = r.class ? `${r.class.unitCode ?? r.class.batch ?? "Class"} on ${dayLabel(r.class.date)}` : "the class";
      const decide = async (approve: boolean, note: string | null) => {
        await rpc("class_reschedule_decide", { p_request: r.id, p_approve: approve, p_note: note });
        bot.say(<p data-testid="assistant-decided">{approve ? `Approved: ${what} moved and the students were told.` : `Rejected: ${what} stays where it is; the trainer sees why.`}</p>);
      };
      return <li key={r.id} className={card} data-testid="assistant-move-row">
        <span className="block font-semibold text-foreground-900">{what}{r.class ? ` · ${r.class.start.slice(0, 5)}` : ""}</span>
        <span className="block text-xs text-foreground-600">{r.requestedBy ? `${r.requestedBy}: ` : ""}{r.proposal}{r.reason ? ` · ${r.reason}` : ""}</span>
        <span className="mt-1 flex flex-wrap gap-1.5">{bot.chip("Approve the move", () => decide(true, null), "assistant-move-approve")}
          {bot.chip("Reject the move", () => reject(bot, "this class move", (note) => decide(false, note)), "assistant-move-reject")}</span>
      </li>;
    })}</ul></div>);
  };

  const tickets = async (bot: Bot) => {
    const [open, unassigned] = await Promise.all([listTickets({ status: "open", limit: 6 }), listTickets({ scope: "unassigned", limit: 1 })]);
    if (!open.total) { bot.say(<p>No ticket is open. {bot.link("/admin/tickets", "All tickets")}</p>); return; }
    bot.say(<div><p><b>{open.total}</b> open ticket{open.total === 1 ? "" : "s"}{unassigned.total ? `, ${unassigned.total} with nobody on it` : ""}:</p>
      <ul className="mt-2 space-y-1.5">{open.rows.map((t) => <li key={t.id} className={card} data-testid="assistant-ticket-row">
        {bot.link(`/admin/tickets/${t.id}`, `${t.ref} · ${t.subject}`)}
        <span className="block text-xs text-foreground-600">{t.requesterName}{t.studentName && t.studentName !== t.requesterName ? ` for ${t.studentName}` : ""} · {CATEGORY_LABEL[t.category]} · {STATUS_LABEL[t.status]}{t.assignedName ? ` · ${t.assignedName}` : " · nobody on it"}</span>
      </li>)}</ul>{open.total > 6 ? <p className="mt-2">{bot.link("/admin/tickets", "See them all")}</p> : null}</div>);
  };

  const toReview = async (bot: Bot) => {
    const r = await queryApplications({ status: "submitted", limit: 6 });
    bot.say(r.total ? <div><p><b>{r.total}</b> submitted application{r.total === 1 ? " waits" : "s wait"} for review:</p>{appList(bot, r.rows)}
      {r.total > 6 ? <p className="mt-2">{bot.link("/admin/applications", "See them all")}</p> : null}</div> : <p>No submitted application is waiting.</p>);
  };

  const today = async (bot: Bot) => {
    const [l, m, t, a] = await Promise.all([pendingLeave().catch(() => []), pendingMoves().catch(() => []), listTickets({ status: "open", limit: 1 }).catch(() => ({ total: 0 })),
      queryApplications({ status: "submitted", limit: 1 }).catch(() => ({ total: 0 }))]);
    const line = (n: number, one: string, many: string, run: () => Promise<void>, testid: string) =>
      <li>{n ? <>{bot.chip(`${n} ${n === 1 ? one : many}`, run, testid)}</> : <span className="text-foreground-600">No {many}</span>}</li>;
    bot.say(<div data-testid="assistant-today"><p>Waiting for you:</p><ul className="mt-1 space-y-1">
      {line(l.length, "leave request", "leave requests", () => leave(bot), "assistant-today-leave")}
      {line(m.length, "class move", "class moves", () => moves(bot), "assistant-today-moves")}
      {line(t.total, "open ticket", "open tickets", () => tickets(bot), "assistant-today-tickets")}
      {line(a.total, "submitted application", "submitted applications", () => toReview(bot), "assistant-today-apps")}
    </ul></div>);
  };

  const student = async (bot: Bot, query: string) => {
    if (query.length < 2) {
      bot.ask({ prompt: <p>Type the student&rsquo;s name, email or student number.</p>, placeholder: "e.g. Jane Smith", onAnswer: (v) => student(bot, v.trim()) });
      return;
    }
    // The student records an Admin reads on Students (name, student number or email).
    const term = query.replace(/[%,()*\\]/g, " ").trim();
    const { data, error } = await supabase.from("enrollment_students").select("id, full_name, student_number, email").is("archived_at", null)
      .or(`full_name.ilike.%${term}%,student_number.ilike.${term}%,email.ilike.${term}%`).order("full_name").limit(6);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as StudentHit[];
    if (!rows.length) {
      const apps = await queryApplications({ search: query, limit: 6 });
      bot.say(apps.total ? <div><p>No student record matches &ldquo;{query}&rdquo;, but these applications do:</p>{appList(bot, apps.rows)}</div>
        : <p>Nothing matches &ldquo;{query}&rdquo;. Try a name, email, student number or application reference.</p>);
      return;
    }
    bot.say(<div><p>Students matching &ldquo;{query}&rdquo;:</p><ul className="mt-2 space-y-1.5">{rows.map((s) => (
      <li key={s.id} className={card} data-testid="assistant-student">
        {bot.link(`/admin/students/${s.id}`, s.full_name || "Student", "assistant-student-open")}
        <span className="block text-xs text-foreground-600">{[s.student_number, s.email].filter(Boolean).join(" · ") || "No student number yet"}</span>
      </li>))}</ul></div>);
  };

  const application = async (bot: Bot, query: string) => {
    if (query.length < 2) {
      bot.ask({ prompt: <p>Type the student&rsquo;s name, email or the application reference.</p>, placeholder: "e.g. APP-1234", onAnswer: (v) => application(bot, v.trim()) });
      return;
    }
    const r = await queryApplications({ search: query, limit: 6 });
    bot.say(r.total ? <div><p>{r.total === 1 ? "Here it is:" : `${r.total} applications match “${query}”:`}</p>{appList(bot, r.rows)}</div>
      : <p>No application matches &ldquo;{query}&rdquo;.</p>);
  };

  const answer = async (intent: AdminIntent, bot: Bot) => {
    switch (intent.kind) {
      case "help": bot.say(<p>Tap one below, or type it, e.g. &ldquo;Jane Smith&rdquo;, &ldquo;application APP-1234&rdquo;, &ldquo;leave requests&rdquo;, &ldquo;open tickets&rdquo;.</p>); return;
      case "today": await today(bot); return;
      case "leave": await leave(bot); return;
      case "reschedule": await moves(bot); return;
      case "tickets": await tickets(bot); return;
      case "toReview": await toReview(bot); return;
      case "student": await student(bot, intent.query); return;
      case "application": await application(bot, intent.query); return;
      case "go": bot.say(<p>Opening {intent.label}.</p>); bot.go(intent.to); return;
    }
  };

  const suggestions = [
    { label: "What's waiting for me?", run: today, testid: "assistant-a-today" },
    { label: "Find a student", run: (b: Bot) => student(b, ""), testid: "assistant-a-student" },
    { label: "Find an application", run: (b: Bot) => application(b, ""), testid: "assistant-a-app" },
    { label: "Leave requests", run: leave, testid: "assistant-a-leave" },
    { label: "Class moves", run: moves, testid: "assistant-a-moves" },
    { label: "Open tickets", run: tickets, testid: "assistant-a-tickets" },
    { label: "Applications to review", run: toReview, testid: "assistant-a-review" },
  ];

  return <AssistantShell raised isRecord={(to) => RECORD.test(to)} suggestions={suggestions} placeholder="Ask me, e.g. Jane Smith or leave requests"
    greeting={<p>Hi, I&rsquo;m Logi! I can find students and applications, and handle leave requests, class moves and tickets from here. What do you need?</p>}
    onText={(text, bot) => answer(parseAdminIntent(text), bot)} />;
}
