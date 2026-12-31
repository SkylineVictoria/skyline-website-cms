import type { ReactNode } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import AssistantShell, { type Bot } from "@/components/assistant/AssistantShell";
import { startFeeFlow, startTicketFlow } from "@/components/assistant/ticketFlow";
import { dayChips, dayLabel, isoDay, parseDay, parseStudentIntent, type StudentIntent } from "@/lib/assistant/words";
import { asmStudent, fmtDate, OUTCOME_LABEL } from "@/lib/assessment/api";
import { money, myPayments, ddmmyyyy } from "@/lib/portalPayments";
import { attendanceRate, type AttendanceCounts } from "@/pages/admin/lms/attendanceRate";
import { queryApplications } from "@/pages/agency/lib/portalApplications";
import { statusLabel, useStatusCatalog } from "@/pages/agency/lib/statusCatalog";
import type { MyAssessment } from "@/pages/agency/assessments/page";
import type { AbsenceRequest } from "@/pages/admin/lms/ScheduleApprovalsPage";
import { isDraftStatus } from "@/lib/applicationStatuses";
import { institutionToday } from "@/lib/timeZone";

// ASSISTANT-EVERYWHERE (owner 2026-12-11: "Put chatbot on student ... page also I don't want them to go over app related tasks which they
// need to click everywhere chatbot should be enough / I don't want no body to fill forms bot should handle with few clicks"): the Student
// Portal assistant. It answers from the student's own reads (my_class_schedule, portal_my_payments, asm_student, student_my_attendance)
// and runs their requests as chats: leave (portal_absence_request: first day, last day, reason, note), a ticket or a fees request. The
// server checks every request as it does for the pages. An applicant (no Qualification yet) gets their application status and tickets.
// rule-policy: technical assistant-everywhere 2026-12-11 owner (ASSISTANT-EVERYWHERE): the student assistant's tasks and wording; no configurable value.

type Session = { id: string; date: string; start: string; end: string; type: string; status: string; courseCode: string; unitCode: string | null; unitName: string | null;
  room: string | null; campus: string | null; trainers: string };
type Att = { threshold: number; counts: AttendanceCounts };

const RECORD = /^\/agency\/(applications|tickets)\/[^/]+/;
const hm = (t: string) => t.slice(0, 5);
const rpc = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
};
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const classesBetween = async (from: string, to: string) =>
  ((await rpc<{ sessions?: Session[] } | null>("my_class_schedule", { p_from: from, p_to: to }))?.sessions ?? [])
    .filter((s) => s.status !== "cancelled").sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
const openAssessments = (rows: MyAssessment[], now: number) => rows.filter((a) => {
  const last = a.attempts[a.attempts.length - 1];
  if (!last) return now >= new Date(a.availableFrom).getTime();
  return last.state === "draft" || last.state === "returned";
});

function ClassList({ rows }: { rows: Session[] }) {
  return <ul className="mt-2 space-y-1.5">{rows.map((s) => (
    <li key={s.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-class">
      <span className="block font-semibold text-foreground-900">{dayLabel(s.date)} · {hm(s.start)}–{hm(s.end)}</span>
      <span className="block text-xs text-foreground-600">{[s.unitCode ? `${s.unitCode} ${s.unitName ?? ""}`.trim() : s.courseCode, s.room, s.campus, s.trainers].filter(Boolean).join(" · ")}</span>
    </li>))}</ul>;
}

export default function StudentAssistant({ applicantOnly }: { applicantOnly: boolean }) {
  const catalog = useStatusCatalog();
  const ticketPath = (id: string) => `/agency/tickets/${id}`;

  const classes = async (bot: Bot, when: "today" | "tomorrow" | "week" | "next") => {
    const today = institutionToday();
    if (when === "next") {
      const now = new Date(); const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      const rows = (await classesBetween(today, isoDay(plusDays(60)))).filter((s) => s.date > today || hm(s.end) > clock);
      bot.say(rows.length ? <div><p>Your next class:</p><ClassList rows={rows.slice(0, 1)} /></div> : <p>You have no class in the next two months.</p>);
      return;
    }
    const [from, to, what] = when === "today" ? [today, today, "today"] : when === "tomorrow" ? [isoDay(plusDays(1)), isoDay(plusDays(1)), "tomorrow"] : [today, isoDay(plusDays(6)), "in the next 7 days"];
    const rows = await classesBetween(from, to);
    bot.say(rows.length ? <div><p>{rows.length} class{rows.length === 1 ? "" : "es"} {what}:</p><ClassList rows={rows.slice(0, 10)} />
      <p className="mt-2">{bot.link("/agency/schedule", "Open My schedule")}</p></div> : <p>You have no class {what}.</p>);
  };

  const fees = async (bot: Bot) => {
    const d = await myPayments();
    if (!d.plans.length && !d.requests.length) { bot.say(<p>You have no payment plan yet.</p>); return; }
    const rows: ReactNode[] = d.plans.map((p) => {
      const next = p.instalments.filter((i) => i.balanceCents > 0 && !["paid", "waived", "credited", "cancelled", "excluded"].includes(i.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      return <li key={p.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-plan">
        <span className="block font-semibold text-foreground-900">{[p.courseCode, p.courseTitle].filter(Boolean).join(" ") || "Course"}</span>
        <span className="block text-xs text-foreground-600">Balance {money(p.lines.balanceCents)}{p.lines.overdueCents > 0 ? <> · <b className="text-red-700">{money(p.lines.overdueCents)} overdue</b></> : null}
          {next ? ` · next ${money(next.balanceCents)} due ${ddmmyyyy(next.dueDate)}` : ""}</span></li>;
    });
    bot.say(<div><p>Your fees:</p><ul className="mt-2 space-y-1.5">{rows}</ul>
      {d.requests.map((r) => <p key={r.id} className="mt-2"><a href={r.payUrl} className="inline-flex min-h-[36px] items-center rounded-md bg-primary-600 px-3 text-xs font-semibold text-white hover:bg-primary-700" data-testid="assistant-pay">
        Pay {money(r.amountCents)} now{r.courseCode ? ` (${r.courseCode})` : ""}</a></p>)}
      <p className="mt-2">{bot.link("/agency/fees", "See every instalment and receipt")} · {bot.chip("Ask about my fees", () => startFeeFlow(bot, ticketPath), "assistant-fee-ask")}</p></div>);
  };

  const attendance = async (bot: Bot) => {
    const a = await rpc<Att | null>("student_my_attendance");
    if (!a || !a.counts?.classes) { bot.say(<p>No attendance is recorded for you yet.</p>); return; }
    const rate = attendanceRate(a.counts);
    bot.say(<div data-testid="assistant-attendance"><p>Your attendance: <b>{rate === null ? "—" : `${rate}%`}</b> of {a.counts.classes} class{a.counts.classes === 1 ? "" : "es"} (the college asks for {a.threshold}%).</p>
      <p className="text-xs text-foreground-600">Present {a.counts.present} · late {a.counts.late} · absent {a.counts.absent} · excused {a.counts.excused}</p>
      {rate !== null && rate < a.threshold ? <p className="mt-1 text-red-800">You are below {a.threshold}%. Talk to your trainer, or {bot.chip("apply for leave", () => leave(bot))} for days you can&rsquo;t come.</p> : null}
      <p className="mt-1">{bot.link("/agency/attendance", "Open My attendance")}</p></div>);
  };

  const assessments = async (bot: Bot, onlyOpen = false) => {
    const rows = await asmStudent<MyAssessment[]>("my_assessments");
    const now = Date.now();
    const open = openAssessments(rows, now);
    const results = rows.map((a) => ({ a, last: a.attempts[a.attempts.length - 1] })).filter((x) => x.last?.state === "final" && !x.last.finalising && x.last.outcome).slice(-3);
    bot.say(<div>
      {open.length ? <><p><b>{open.length}</b> assessment{open.length === 1 ? " is" : "s are"} open for you:</p><ul className="mt-2 space-y-1.5">{open.slice(0, 6).map((a) => {
        const last = a.attempts[a.attempts.length - 1];
        const late = now > new Date(last?.dueAt ?? a.dueAt).getTime();
        return <li key={a.assignmentId} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-assessment">
          {bot.link(`/agency/assessments?open=${encodeURIComponent(a.assignmentId)}`, `${!last ? "Start" : last.state === "returned" ? "Resubmit" : "Continue"}: ${a.title}`)}
          <span className={`block text-xs ${late ? "text-red-700" : "text-foreground-600"}`}>{a.unitCode ? `${a.unitCode} · ` : ""}{late ? "overdue since" : "due"} {fmtDate(last?.dueAt ?? a.dueAt)}</span></li>;
      })}</ul></> : <p>No assessment is open for you right now.</p>}
      {!onlyOpen && results.length ? <><p className="mt-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Latest results</p>
        <ul className="mt-1 text-xs">{results.map(({ a, last }) => <li key={a.assignmentId}>{a.title}: <b>{OUTCOME_LABEL[last!.outcome!] ?? last!.outcome}</b></li>)}</ul></> : null}
      {!onlyOpen ? <p className="mt-2">{bot.link("/agency/assessments", "Open My assessments")}</p> : null}</div>);
  };

  const due = async (bot: Bot) => {
    const today = institutionToday();
    const [asm, pay, cls] = await Promise.all([
      asmStudent<MyAssessment[]>("my_assessments").catch(() => [] as MyAssessment[]),
      myPayments().catch(() => null),
      classesBetween(today, isoDay(plusDays(14))).catch(() => [] as Session[]),
    ]);
    const open = openAssessments(asm, Date.now());
    const overdue = (pay?.plans ?? []).reduce((n, p) => n + (p.lines.overdueCents || 0), 0);
    bot.say(<div data-testid="assistant-due"><p>Here is what is coming up for you:</p><ul className="mt-1 list-disc space-y-1 pl-5">
      <li>{open.length ? <>{open.length} assessment{open.length === 1 ? "" : "s"} open · {bot.chip("Show them", () => assessments(bot, true))}</> : "No assessment open"}</li>
      <li>{overdue > 0 ? <><b className="text-red-700">{money(overdue)} overdue</b> · {bot.chip("Show my fees", () => fees(bot))}</> : pay?.requests.length ? <>A payment is waiting · {bot.chip("Show my fees", () => fees(bot))}</> : "Nothing overdue in your fees"}</li>
      <li>{cls[0] ? <>Next class {dayLabel(cls[0].date)} at {hm(cls[0].start)}{cls[0].room ? `, ${cls[0].room}` : ""}</> : "No class in the next two weeks"}</li>
    </ul></div>);
  };

  // Leave as a chat: first day, last day, reason, note (needed for Other), then send.
  const leave = async (bot: Bot) => {
    const info = await rpc<{ reasons: string[]; requests: AbsenceRequest[] }>("portal_absence_info");
    const today = new Date();
    const askFrom = () => bot.ask({
      prompt: <p>Which day can&rsquo;t you come? Tap one or type a day (e.g. Friday, 18/12).</p>, input: "text", placeholder: "First day, e.g. tomorrow",
      chips: dayChips(today, today).map((c, i) => ({ ...c, testid: `assistant-from-${i}` })),
      onAnswer: (v) => {
        const from = parseDay(v, today);
        if (!from || from < isoDay(today)) { bot.say(<p>I need a day from today on, e.g. tomorrow or 18/12.</p>); askFrom(); return; }
        askTo(from);
      },
    });
    const askTo = (from: string) => {
      const start = new Date(`${from}T00:00:00`);
      bot.ask({
        prompt: <p>Until which day? (the last day you&rsquo;re away)</p>, placeholder: "Last day, e.g. 20/12",
        chips: [{ label: `Just ${dayLabel(from)}`, value: from, testid: "assistant-to-same" }, ...dayChips(start, today, 6).filter((c) => c.value > from).slice(0, 4)],
        onAnswer: (v) => {
          const to = parseDay(v, start);
          if (!to || to < from) { bot.say(<p>The last day can&rsquo;t be before {dayLabel(from)}.</p>); askTo(from); return; }
          askReason(from, to);
        },
      });
    };
    const askReason = (from: string, to: string) => bot.ask({
      prompt: <p>What is the reason?</p>, input: "none",
      chips: info.reasons.map((r, i) => ({ label: r, value: r, testid: `assistant-reason-${i}` })),
      onAnswer: (reason) => askNote(from, to, reason),
    });
    // rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): "Other" needs words, as the server checks; no configurable value.
    const askNote = (from: string, to: string, reason: string) => bot.ask({
      prompt: <p>{reason === "Other" ? "Tell the college the reason in a few words." : "Anything to add for the college? Type it, or skip."}</p>,
      placeholder: reason === "Other" ? "The reason" : "Optional note", skippable: reason !== "Other",
      onAnswer: (note) => {
        if (reason === "Other" && !note.trim()) { askNote(from, to, reason); return; }
        bot.ask({
          prompt: <p>Send this leave request? <b>{dayLabel(from)}{to !== from ? ` – ${dayLabel(to)}` : ""}</b> · {reason}{note.trim() ? ` · “${note.trim()}”` : ""}</p>, input: "none",
          chips: [{ label: "Send request", value: "send", testid: "assistant-leave-send" }],
          onAnswer: async () => {
            const r = await rpc<AbsenceRequest>("portal_absence_request", { p_from: from, p_to: to, p_reason: reason, p_note: note.trim() || null });
            bot.say(<p data-testid="assistant-leave-sent">Leave asked for {dayLabel(r.from)}{r.to !== r.from ? ` – ${dayLabel(r.to)}` : ""} ({r.classes} class{r.classes === 1 ? "" : "es"}). The college approves or rejects it; ask me &ldquo;my leave requests&rdquo; to see the answer.</p>);
          },
        });
      },
    });
    askFrom();
  };

  const myLeave = async (bot: Bot) => {
    const info = await rpc<{ reasons: string[]; requests: AbsenceRequest[] }>("portal_absence_info");
    if (!info.requests.length) { bot.say(<p>You have no leave requests. {bot.chip("Apply for leave", () => leave(bot))}</p>); return; }
    const label: Record<string, string> = { pending: "Waiting for the college", approved: "Approved", rejected: "Rejected", cancelled: "Withdrawn" };
    bot.say(<div><p>Your leave requests:</p><ul className="mt-2 space-y-1.5">{info.requests.slice(0, 8).map((r) => (
      <li key={r.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-leave-row">
        <span className="block font-semibold text-foreground-900">{dayLabel(r.from)}{r.to !== r.from ? ` – ${dayLabel(r.to)}` : ""} · {r.reason}</span>
        <span className="block text-xs text-foreground-600">{label[r.status] ?? r.status}{r.decisionNote ? ` · “${r.decisionNote}”` : ""}</span>
        {r.status === "pending" ? <span className="mt-1 block">{bot.chip("Withdraw it", async () => {
          await rpc("portal_absence_cancel", { p_id: r.id });
          bot.say(<p>Your leave request for {dayLabel(r.from)} was withdrawn.</p>);
        }, "assistant-leave-withdraw")}</span> : null}
      </li>))}</ul></div>);
  };

  const myApplications = async (bot: Bot) => {
    const r = await queryApplications({ limit: 5 });
    bot.say(r.total ? <div><p>Your application{r.total === 1 ? "" : "s"}:</p><ul className="mt-2 space-y-1.5">{r.rows.map((a) => (
      <li key={a.id} className="rounded-md border border-background-200 bg-white px-2.5 py-1.5" data-testid="assistant-app">
        {bot.link(`/agency/applications/${a.id}`, a.courses[0] ? `${a.courses[0].code} ${a.courses[0].title ?? ""}`.trim() : a.reference || "Application")}
        <span className="block text-xs text-foreground-600">{statusLabel(catalog.application, a.status)}{isDraftStatus(a.status) ? ` · ${Math.round(a.completion)}% filled` : ""} · {a.reference}</span></li>))}</ul></div>
      : <p>You have no application yet.</p>);
  };

  const help = (bot: Bot) => bot.say(applicantOnly
    ? <p>I can show where your application is and send a question to the college. Tap one below.</p>
    : <div><p>Tap one below, or type it in your own words, e.g. &ldquo;classes tomorrow&rdquo;, &ldquo;I&rsquo;m sick on Friday&rdquo;, &ldquo;how much do I owe&rdquo;.</p></div>);

  const answer = async (intent: StudentIntent, bot: Bot) => {
    if (applicantOnly && intent.kind !== "ticket" && intent.kind !== "help") { await myApplications(bot); return; }
    switch (intent.kind) {
      case "help": help(bot); return;
      case "due": await due(bot); return;
      case "classes": await classes(bot, intent.when); return;
      case "fees": await fees(bot); return;
      case "attendance": await attendance(bot); return;
      case "assessments": await assessments(bot); return;
      case "leave": await leave(bot); return;
      case "myLeave": await myLeave(bot); return;
      case "ticket": startTicketFlow(bot, "student", ticketPath); return;
      case "feeRequest": await startFeeFlow(bot, ticketPath); return;
      case "go": bot.say(<p>Opening {intent.label}.</p>); bot.go(intent.to); return;
      case "unknown": bot.say(<p>I&rsquo;m not sure what you need. Tap one of these, or say it another way.</p>); return;
    }
  };

  const suggestions = applicantOnly
    ? [{ label: "My application", run: myApplications, testid: "assistant-s-app" }, { label: "Ask the college", run: (b: Bot) => startTicketFlow(b, "student", ticketPath), testid: "assistant-s-ticket" }]
    : [
      { label: "What's due?", run: due, testid: "assistant-s-due" },
      { label: "Classes this week", run: (b: Bot) => classes(b, "week"), testid: "assistant-s-classes" },
      { label: "Apply for leave", run: leave, testid: "assistant-s-leave" },
      { label: "My fees", run: fees, testid: "assistant-s-fees" },
      { label: "My assessments", run: (b: Bot) => assessments(b), testid: "assistant-s-asm" },
      { label: "My attendance", run: attendance, testid: "assistant-s-att" },
      { label: "My leave requests", run: myLeave, testid: "assistant-s-myleave" },
      { label: "Ask the college", run: (b: Bot) => startTicketFlow(b, "student", ticketPath), testid: "assistant-s-ticket" },
    ];

  return <AssistantShell isRecord={(to) => RECORD.test(to)} suggestions={suggestions}
    placeholder={applicantOnly ? "Ask me, e.g. where is my application" : "Ask me, e.g. classes tomorrow"}
    greeting={<p>Hi, I&rsquo;m Logi! I can do your college tasks here: classes, leave, fees, assessments, attendance and questions to the college. What do you need?</p>}
    onText={(text, bot) => answer(parseStudentIntent(text), bot)} />;
}
