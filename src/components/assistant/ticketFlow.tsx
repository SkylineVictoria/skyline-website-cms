import { CATEGORY_LABEL, createTicket, defaultTicketPriority, ticketCategories, ticketStudents, type TicketCategory } from "@/lib/supportTickets";
import { FEE_TOPICS, feeRequest, myPayments, type FeeTopic } from "@/lib/portalPayments";
import { subjectFrom } from "@/lib/assistant/words";
import type { Bot } from "@/components/assistant/AssistantShell";

// ASSISTANT-EVERYWHERE (owner 2026-12-11: "I don't want no body to fill forms bot should handle with few clicks"): a support ticket as a
// chat. Agents: category, student (optional), what it is about, send. Students: category, what it is about, send; a Fees & payments
// question asks what it is about and which course and goes through portal_fee_request (a refund also opens a refund request), as the
// form does. The server checks everything; its messages are shown as they are. Files are added on the ticket afterwards.
// rule-policy: technical assistant-everywhere 2026-12-11 owner (ASSISTANT-EVERYWHERE): the ticket chat steps; no configurable value.

const toCents = (text: string) => { const n = Number(text.replace(/[$,\s]/g, "")); return text.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };

const raisedBy = (bot: Bot, ticketPath: (id: string) => string) => (id: string, ref: string) => {
  bot.done();
  bot.say(<p data-testid="assistant-ticket-raised">Ticket <b>{ref}</b> sent. The college answers in Support tickets. {bot.link(ticketPath(id), "Open it", "assistant-ticket-open")} (you can add files there).</p>);
};
const confirmBy = (bot: Bot) => (summary: string, send: () => Promise<void>) => bot.ask({
  prompt: <p>Ready to send: <b>{summary}</b></p>, input: "none",
  chips: [{ label: "Send", value: "send", testid: "assistant-ticket-send" }],
  onAnswer: send,
});

/** A student's Fees & payments request (a refund, an extension, ...): topic, course, amount for a refund, what they need, send. */
export async function startFeeFlow(bot: Bot, ticketPath: (id: string) => string) {
  const raised = raisedBy(bot, ticketPath); const confirm = confirmBy(bot);
  const plans = (await myPayments()).plans;
  const courses = plans.map((p) => ({ id: p.enrolmentId, label: [p.courseCode, p.courseTitle].filter(Boolean).join(" ") || "Course" }))
    .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i);
  bot.ask({
    prompt: <p>What is your fees question about?</p>, input: "none",
    chips: FEE_TOPICS.map((t) => ({ label: t.label, value: t.value, testid: `assistant-fee-${t.value}` })),
    onAnswer: (topicValue) => {
      const topic = topicValue as FeeTopic;
      const label = FEE_TOPICS.find((t) => t.value === topic)?.label ?? "Fees";
      const details = (enrolmentId: string | null, amountCents: number | null) => bot.ask({
        prompt: <p>Tell me what you need, in a sentence or two.</p>, placeholder: "e.g. Can I pay the next instalment two weeks later?",
        onAnswer: async (body) => {
          if (body.trim().length < 3) { bot.say(<p>Please write a few words.</p>); details(enrolmentId, amountCents); return; }
          confirm(`${label}${amountCents ? ` ($${(amountCents / 100).toFixed(2)})` : ""}: ${subjectFrom(body)}`, async () => {
            const r = await feeRequest({ topic, subject: `${label}: ${subjectFrom(body)}`.slice(0, 120), body: body.trim(), attachments: [], enrolmentId, amountCents });
            raised(r.id, r.ref);
          });
        },
      });
      const amount = (enrolmentId: string | null) => topic !== "refund" ? details(enrolmentId, null) : bot.ask({
        prompt: <p>How much would you like back? Type the amount in dollars, or skip.</p>, placeholder: "e.g. 250.00", skippable: true,
        onAnswer: (v) => {
          if (v.trim() && toCents(v) === null) { bot.say(<p>Type the amount in dollars, e.g. 250.00.</p>); amount(enrolmentId); return; }
          details(enrolmentId, toCents(v));
        },
      });
      if (courses.length > 1) bot.ask({ prompt: <p>Which course is it about?</p>, input: "none", chips: courses.map((c) => ({ label: c.label, value: c.id })), onAnswer: (id) => amount(id) });
      else amount(courses[0]?.id ?? null);
    },
  });
}

export function startTicketFlow(bot: Bot, who: "student" | "agent", ticketPath: (id: string) => string) {
  const raised = raisedBy(bot, ticketPath); const confirm = confirmBy(bot);
  const describe = (category: TicketCategory, studentId: string | null) => bot.ask({
    prompt: <p>What is it about? Write it in a sentence or two.</p>, placeholder: "e.g. My offer letter has the wrong start date",
    onAnswer: async (body) => {
      if (body.trim().length < 3) { bot.say(<p>Please write a few words.</p>); describe(category, studentId); return; }
      confirm(`${CATEGORY_LABEL[category]}: ${subjectFrom(body)}`, async () => {
        const r = await createTicket({ category, subject: subjectFrom(body), body: body.trim(), priority: defaultTicketPriority(), attachments: [], studentId });
        raised(r.id, r.ref);
      });
    },
  });
  const pickStudent = async (category: TicketCategory) => {
    const all = await ticketStudents().catch(() => [] as { id: string; name: string }[]);
    if (!all.length) { describe(category, null); return; }
    const ask = (rows: { id: string; name: string }[], lead: string) => bot.ask({
      prompt: <p>{lead}</p>, skippable: true, placeholder: "Type a student's name",
      chips: rows.slice(0, 6).map((s) => ({ label: s.name, value: `id:${s.id}` })),
      onAnswer: (v) => {
        if (!v) { describe(category, null); return; }
        if (v.startsWith("id:")) { describe(category, v.slice(3)); return; }
        const hits = all.filter((s) => s.name.toLowerCase().includes(v.toLowerCase()));
        ask(hits, hits.length ? `Students matching “${v}”: tap one, or skip.` : `No student matches “${v}”. Type another name, or skip.`);
      },
    });
    ask(all, "Is it about one of your students? Tap one, type a name, or skip.");
  };
  bot.ask({
    prompt: <p>Sure, I&rsquo;ll send it to the college. What is it about?</p>, input: "none",
    chips: ticketCategories().map((c) => ({ label: CATEGORY_LABEL[c], value: c, testid: `assistant-cat-${c}` })),
    onAnswer: async (v) => {
      const category = v as TicketCategory;
      if (who === "student" && category === "fees_payments") { await startFeeFlow(bot, ticketPath); return; }
      if (who === "agent") { await pickStudent(category); return; }
      describe(category, null);
    },
  });
}
