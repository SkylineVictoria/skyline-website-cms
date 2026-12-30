// STUDENT-BOARD (owner 2026-12-23): Talk: discussions by topic, one discussion with its replies, and Ask something.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { board, dayTime, mentionsVisa, messageOf, newKey, topicOf, TOPICS, useBoardData, useDraft, VISA_NOTICE, type Topic, type TopicId } from "@/lib/board";
import { Big, ReportDrawer, SafetyBox, States, TapTwice } from "./parts";

export function TalkList({ onOpen, onAsk }: { onOpen: (id: string) => void; onAsk: () => void }) {
  const [topic, setTopic] = useState<"" | TopicId>("");
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const { data, error, loading, again } = useBoardData<Topic[]>("board_topics", { p: { topic, mine, q: search } });
  const chip = (on: boolean) => `min-h-[40px] shrink-0 rounded-full border px-3 text-sm font-semibold ${on ? "border-[#F58220] bg-[#FDECDC] text-[#9A4A06]" : "border-background-300 bg-white"}`;
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2"><h1 className="font-heading text-xl font-bold text-[#23282D]">Talk</h1>
      <Big onClick={onAsk} testId="board-ask"><i className="ri-question-line" aria-hidden />Ask something</Big></div>
    <form onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><label className="relative block"><span className="sr-only">Search discussions</span>
      <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden />
      <input type="search" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setSearch(""); }} placeholder="Search discussions" className="h-12 w-full rounded-xl border border-background-300 bg-white pl-10 pr-3 text-[15px]" data-testid="board-talk-search" /></label></form>
    <div className="flex gap-2 overflow-x-auto pb-1">
      <button type="button" className={chip(!topic && !mine)} onClick={() => { setTopic(""); setMine(false); }}>All</button>
      <button type="button" className={chip(mine)} onClick={() => setMine((m) => !m)} data-testid="board-my-topics">My topics</button>
      {TOPICS.map((t) => <button key={t.id} type="button" className={chip(topic === t.id)} onClick={() => setTopic(topic === t.id ? "" : t.id)}><i className={t.icon} aria-hidden /> {t.label}</button>)}
    </div>
    <States loading={loading} error={error} empty={!data?.length} onAgain={again} emptyText={search || topic || mine ? "No discussions match." : "No discussions yet. Ask the first question."}>
      <ul className="space-y-2" data-testid="board-topics">
        {data?.map((t) => <li key={t.id}><button type="button" onClick={() => onOpen(t.id)} className="w-full rounded-2xl border border-background-200 bg-white p-3 text-left hover:border-[#F58220]/50" data-testid="board-topic-row">
          <span className="flex flex-wrap items-center gap-2 text-xs"><span className="rounded-full bg-background-100 px-2 py-0.5 font-semibold">{topicOf(t.topic).label}</span>
            {t.pinned ? <span className="rounded-full bg-[#23282D] px-2 py-0.5 font-semibold text-white">Pinned</span> : null}
            {t.guide ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">Guide</span> : null}
            {t.answered ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700"><i className="ri-check-line" aria-hidden /> Answered</span> : null}
            {t.status === "waiting" ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">{brandText("Waiting for a SLIT Admin")}</span> : null}
            {t.status === "sent_back" ? <span className="rounded-full bg-orange-100 px-2 py-0.5 font-semibold text-orange-800">Sent back</span> : null}
            {t.status === "removed" ? <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-800">Removed</span> : null}
            {!t.open && t.status === "live" ? <span className="rounded-full bg-background-200 px-2 py-0.5 font-semibold">Closed</span> : null}</span>
          <span className="mt-1 block font-semibold text-[#23282D]">{t.question}</span>
          <span className="mt-1 block text-xs text-foreground-500">{t.who} · {t.replies} repl{t.replies === 1 ? "y" : "ies"} · {dayTime(t.lastAt)}</span>
        </button></li>)}
      </ul>
    </States>
  </div>;
}

export function TopicDrawer({ id, onClose, onEdit, staff }: { id: string; onClose: () => void; onEdit?: (id: string) => void; staff?: { admin: boolean } }) {
  const { data: t, error, loading, again } = useBoardData<Topic>("board_topic", { p_id: id });
  const [draft, setDraft, clear] = useDraft(`reply:${id}`, { body: "", key: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState<{ waiting: boolean; unsafe: boolean } | null>(null);
  const [report, setReport] = useState<{ kind: "topic" | "reply"; id: string } | null>(null);
  const run = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); again(); } catch (e) { setErr(messageOf(e)); } };
  const send = async () => {
    const key = draft.key || newKey(); setDraft((p) => ({ ...p, key })); setBusy(true); setErr("");
    try {
      const r = await board<{ status: string; unsafe?: boolean }>("board_reply_save", { p: { topicId: id, body: draft.body, clientKey: key } }, true);
      clear(); setDraft({ body: "", key: "" }); setNote({ waiting: r.status === "waiting", unsafe: Boolean(r.unsafe) }); again();
    } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  const visa = t ? mentionsVisa(`${t.question} ${t.details} ${t.replyList?.map((r) => r.body).join(" ") ?? ""}`) : false;
  return <Drawer title={t ? topicOf(t.topic).label : "Discussion"} width="narrow" testId="board-topic" onClose={onClose}>
    <div className="py-3">
      <States loading={loading} error={error} empty={!t} emptyText="This discussion is not on the board any more." onAgain={again}>
        {t ? <div className="space-y-4">
          <div>
            <h2 className="font-heading text-xl font-bold text-[#23282D]">{t.question}</h2>
            <p className="mt-1 text-xs text-foreground-500" data-testid="board-topic-who">{t.who} · {dayTime(t.createdAt)}</p>
            {t.details ? <p className="mt-2 whitespace-pre-wrap break-words text-[15px]">{t.details}</p> : null}
            {t.status === "waiting" ? <p className="mt-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">{brandText("Waiting for a SLIT Admin. Only you can see it now.")}</p> : null}
            {t.status === "sent_back" ? <div className="mt-2 rounded-xl bg-orange-50 p-2 text-sm text-orange-900"><b>Please fix:</b> {t.sendBackNote}
              {onEdit ? <div className="mt-2"><Big onClick={() => onEdit(t.id)}>Fix it</Big></div> : null}</div> : null}
            {t.status === "removed" ? <p className="mt-2 rounded-xl bg-red-50 p-2 text-sm text-red-800">{brandText("Removed by SLIT")}{t.removedReason ? `: ${t.removedReason}` : ""}.</p> : null}
            {!staff ? <div className="mt-2 flex gap-2">
              {!t.mine ? <button type="button" className="min-h-[44px] text-sm font-semibold text-foreground-700" onClick={() => setReport({ kind: "topic", id: t.id })} data-testid="board-topic-report"><i className="ri-flag-line" aria-hidden /> Report</button> : null}
              {t.mine ? <TapTwice label="Delete my question" onConfirm={() => void run(async () => { await board("board_delete_mine", { p_kind: "topic", p_id: t.id }, true); onClose(); })} testId="board-topic-delete" /> : null}
            </div> : null}
          </div>
          {visa ? <p className="rounded-2xl bg-sky-50 p-3 text-sm text-sky-900" data-testid="board-visa-notice"><i className="ri-information-line" aria-hidden /> {VISA_NOTICE}</p> : null}
          <ul className="space-y-2" data-testid="board-replies">
            {t.replyList?.length ? t.replyList.map((r) => <li key={r.id} className={`rounded-2xl border p-3 ${r.correct ? "border-emerald-300 bg-emerald-50" : r.slit ? "border-[#23282D]/20 bg-background-50" : "border-background-200 bg-white"}`} data-testid="board-reply">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`font-semibold ${r.slit ? "text-[#23282D]" : ""}`}>{r.slit ? <><i className="ri-shield-star-line" aria-hidden /> {brandText("SLIT")}</> : r.who}</span>
                <span className="text-foreground-500">{dayTime(r.at)}</span>
                {r.correct ? <span className="rounded-full bg-emerald-600 px-2 py-0.5 font-semibold text-white"><i className="ri-check-line" aria-hidden /> Correct answer</span> : null}
                {r.status === "waiting" ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">{brandText("Waiting for a SLIT Admin")}</span> : null}
                {r.status === "removed" ? <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-800">Removed</span> : null}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-[15px]">{r.body}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {!staff && !r.mine && !r.slit && r.status !== "waiting" ? <button type="button" onClick={() => void run(() => board("board_vote", { p_reply: r.id }, true))} aria-pressed={r.voted} data-testid="board-helpful"
                  className={`inline-flex min-h-[40px] items-center gap-1 rounded-full border px-3 text-sm font-semibold ${r.voted ? "border-[#F58220] bg-[#FDECDC] text-[#9A4A06]" : "border-background-300"}`}>
                  <i className={r.voted ? "ri-thumb-up-fill" : "ri-thumb-up-line"} aria-hidden />Helpful{r.helpful ? ` · ${r.helpful}` : ""}</button>
                  : r.helpful ? <span className="text-sm text-foreground-600"><i className="ri-thumb-up-line" aria-hidden /> {r.helpful} found it helpful</span> : null}
                {staff && staff.admin && !r.correct && r.status !== "removed" ? <button type="button" className="min-h-[40px] text-sm font-semibold text-emerald-700" onClick={() => void run(() => board("board_topic_admin_action", { p_id: t.id, p_action: "correct", p_reply: r.id }, true))}>Mark correct answer</button> : null}
                {staff && staff.admin && r.status !== "removed" ? <button type="button" className="min-h-[40px] text-sm font-semibold text-red-700" onClick={() => void run(() => board("board_decide", { p: { kind: "reply", id: r.id, action: "remove", note: brandText("Removed by SLIT") } }, true))}>Remove reply</button> : null}
                {!staff && !r.mine && !r.slit ? <button type="button" className="min-h-[40px] text-sm text-foreground-600" onClick={() => setReport({ kind: "reply", id: r.id })}><i className="ri-flag-line" aria-hidden /> Report</button> : null}
                {!staff && r.mine ? <TapTwice label="Delete" onConfirm={() => void run(() => board("board_delete_mine", { p_kind: "reply", p_id: r.id }, true))} /> : null}
              </div>
            </li>) : <li className="rounded-2xl border border-dashed border-background-300 p-4 text-center text-sm text-foreground-500">No replies yet.</li>}
          </ul>
          {note?.unsafe ? <SafetyBox /> : null}
          {note ? <p className="rounded-xl bg-background-50 p-2 text-sm" data-testid="board-reply-note">{note.waiting ? brandText("Thank you. A SLIT Admin checks your reply before others see it.") : "Your reply is on the board."}</p> : null}
          {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
          {t.open && t.status === "live" ? <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label className="block text-sm font-semibold">{staff ? brandText("Reply as SLIT") : "Your reply"}
              <textarea value={draft.body} maxLength={2000} rows={3} onChange={(e) => setDraft((p) => ({ ...p, body: e.target.value }))} className="mt-1 w-full rounded-xl border border-background-300 p-3 text-[16px]" data-testid="board-reply-input" /></label>
            <Big type="submit" disabled={busy || draft.body.trim().length < 2} testId="board-reply-send">{busy ? "Sending…" : "Reply"}</Big>
          </form> : t.status === "live" ? <p className="rounded-xl bg-background-50 p-3 text-sm">This discussion is closed.</p> : null}
        </div> : null}
      </States>
    </div>
    {report ? <ReportDrawer kind={report.kind} id={report.id} onClose={() => { setReport(null); again(); }} /> : null}
  </Drawer>;
}

export function AskDrawer({ id, onClose, onDone, staff }: { id: string | null; onClose: () => void; onDone: () => void; staff?: boolean }) {
  const existing = useBoardData<Topic>("board_topic", id ? { p_id: id } : null);
  const [f, setF, clear] = useDraft(`ask:${id ?? "new"}`, { topic: "" as "" | TopicId, question: "", details: "", hideName: false, key: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ status: string; unsafe: boolean } | null>(null);
  const [filled, setFilled] = useState(false);
  if (existing.data && !filled && !f.question) { setFilled(true); setF({ topic: existing.data.topic, question: existing.data.question, details: existing.data.details, hideName: Boolean(existing.data.hideName), key: "" }); }
  const send = async () => {
    const key = f.key || newKey(); setF((p) => ({ ...p, key })); setBusy(true); setErr("");
    try {
      const r = await board<{ status: string; unsafe?: boolean }>("board_topic_save", { p: { id: id ?? undefined, topic: f.topic, question: f.question, details: f.details, hideName: f.hideName, clientKey: key } }, true);
      clear(); setDone({ status: r.status, unsafe: Boolean(r.unsafe) });
    } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  const field = "mt-1 w-full rounded-xl border border-background-300 bg-white px-3 text-[16px]";
  return <Drawer title={id ? "Fix your question" : staff ? "Start a discussion" : "Ask something"} width="narrow" testId="board-ask-drawer" onClose={onClose}>
    <div className="py-3">{done ? <div className="space-y-4 py-4 text-center" data-testid="board-ask-done">
      {done.unsafe ? <SafetyBox /> : null}
      <p className="font-heading text-xl font-bold">Sent</p>
      <p className="text-[16px]">{done.status === "live" ? "Your discussion is on the board." : brandText("A SLIT Admin must approve it first.")}</p>
      <Big onClick={onDone}>{staff ? "Done" : "Back to Talk"}</Big></div>
      : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <fieldset><legend className="text-sm font-semibold">Topic</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">{TOPICS.map((t) => <button key={t.id} type="button" onClick={() => setF((p) => ({ ...p, topic: t.id }))} aria-pressed={f.topic === t.id} data-testid={`board-ask-topic-${t.id}`}
            className={`flex min-h-[48px] items-center gap-2 rounded-xl border-2 px-3 text-left text-[15px] ${f.topic === t.id ? "border-[#F58220] bg-[#FDECDC] font-semibold" : "border-background-200 bg-white"}`}><i className={t.icon} aria-hidden />{t.label}</button>)}</div></fieldset>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <label className="block text-sm font-semibold">{staff ? "Question or topic" : "Your question"}<input value={f.question} maxLength={150} onChange={(e) => setF((p) => ({ ...p, question: e.target.value }))} className={`${field} h-12`} data-testid="board-ask-question" /></label>
        <label className="block text-sm font-semibold">Details (optional)<textarea value={f.details} maxLength={2000} rows={5} onChange={(e) => setF((p) => ({ ...p, details: e.target.value }))} className={`${field} py-3`} /></label>
        {mentionsVisa(`${f.question} ${f.details}`) ? <p className="rounded-2xl bg-sky-50 p-3 text-sm text-sky-900">{VISA_NOTICE}</p> : null}
        {!staff ? <label className="flex min-h-[48px] items-start gap-3 rounded-xl border border-background-200 p-3 text-[15px]">
          <input type="checkbox" checked={f.hideName} onChange={(e) => setF((p) => ({ ...p, hideName: e.target.checked }))} className="mt-0.5 h-5 w-5 accent-[#F58220]" data-testid="board-ask-hide" />
          <span>{brandText("Hide my name from students. SLIT staff can still see it.")}</span></label> : null}
        {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
        <Big type="submit" disabled={busy || !f.topic || f.question.trim().length < 5} testId="board-ask-send">{busy ? "Sending…" : "Send"}</Big>
        {!staff ? <p className="text-sm text-foreground-600">{brandText("A SLIT Admin checks every new discussion first.")}</p> : null}
      </form>}</div>
  </Drawer>;
}
