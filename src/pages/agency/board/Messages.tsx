// STUDENT-BOARD (owner 2026-12-23): Messages and one chat. A chat is private, about one ad, and never shows a phone number or email.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { board, dayTime, messageOf, newKey, useBoardData, useDraft, type Chat } from "@/lib/board";
import { Big, CategoryIcon, ReportDrawer, SafetyBox, States } from "./parts";

export function MessagesList({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, error, loading, again } = useBoardData<Chat[]>("board_chats", {});
  return <div className="space-y-3">
    <h1 className="font-heading text-xl font-bold text-[#23282D]">Messages</h1>
    <States loading={loading} error={error} empty={!data?.length} onAgain={again} emptyText="No messages yet. Open an ad and tap Message.">
      <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="board-chats">
        {data?.map((c) => <li key={c.id}><button type="button" onClick={() => onOpen(c.id)} className="flex min-h-[64px] w-full items-center gap-3 p-3 text-left hover:bg-background-50" data-testid="board-chat-row">
          <CategoryIcon id={c.category} />
          <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2"><span className={`truncate ${c.unread ? "font-bold" : "font-semibold"}`}>{c.with}</span>
            <span className="shrink-0 text-xs text-foreground-500">{dayTime(c.lastAt)}</span></span>
            <span className="block truncate text-sm text-foreground-600">{c.adTitle}</span>
            <span className={`block truncate text-sm ${c.unread ? "font-semibold text-[#23282D]" : "text-foreground-500"}`}>{c.blocked ? "Blocked" : c.last ?? "No messages yet"}</span></span>
          {c.unread ? <span className="h-3 w-3 shrink-0 rounded-full bg-[#F58220]" aria-label="New" /> : null}
        </button></li>)}
      </ul>
    </States>
  </div>;
}

const QUICK = ["Is it still available?", "Can I see it first?", "Where can we meet?", "Thank you!"];

export function ChatDrawer({ id, onClose, staffView = false }: { id: string; onClose: () => void; staffView?: boolean }) {
  const { data: chat, error, loading, again } = useBoardData<Chat>("board_chat", { p_id: id });
  const [draft, setDraft, clear] = useDraft(`chat:${id}`, { text: "", key: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [unsafe, setUnsafe] = useState(false);
  const [reporting, setReporting] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat?.messages?.length]);
  const send = async (text: string) => {
    const body = text.trim(); if (!body) return;
    const key = draft.key || newKey();
    setDraft({ text, key }); setBusy(true); setErr("");
    try {
      const r = await board<{ unsafe?: boolean }>("board_chat_send", { p_id: id, p_body: body, p_key: key }, true);
      clear(); setDraft({ text: "", key: "" }); if (r.unsafe) setUnsafe(true); again();
    } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  const block = async (on: boolean) => { setErr(""); try { await board("board_chat_block", { p_id: id, p_on: on }, true); again(); } catch (e) { setErr(messageOf(e)); } };
  return <Drawer title={chat ? `${chat.with} · ${chat.adTitle}` : "Chat"} width="narrow" testId="board-chat" onClose={onClose}>
    <div className="flex min-h-[60vh] flex-col py-3">
      <States loading={loading} error={error} empty={!chat?.id} emptyText="This chat is not here any more." onAgain={again}>
        {chat ? <>
          {staffView ? <p className="mb-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">You are reading this chat because a student reported it{chat.side === "staff" ? brandText(" or it is a SLIT job chat") : ""}. Your opening is recorded.</p>
            : <p className="mb-3 rounded-2xl bg-background-50 p-3 text-xs text-foreground-600">{brandText("Private chat about one ad. Never share your bank details or pay before you meet. SLIT staff only read a chat if it is reported.")}</p>}
          <ul className="flex-1 space-y-2" data-testid="board-messages">
            {chat.messages?.length ? chat.messages.map((m) => <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-[15px] ${m.mine ? "bg-[#F58220] text-white" : m.from === "staff" ? "bg-[#23282D] text-white" : "bg-background-100 text-[#23282D]"}`}>
                {staffView || m.from === "staff" ? <span className="block text-[11px] font-semibold opacity-80">{m.from === "staff" ? brandText("SLIT") : m.from === "owner" ? chat.ownerName ?? "Ad writer" : chat.studentName ?? "Student"}</span> : null}
                <span className="whitespace-pre-wrap break-words">{m.body}</span>
                <span className="mt-0.5 block text-right text-[10px] opacity-70">{dayTime(m.at)}</span></div></li>)
              : <li className="py-6 text-center text-sm text-foreground-500">Say hello. Ask a question about the ad.</li>}
          </ul>
          <div ref={end} />
          {unsafe ? <div className="mt-3"><SafetyBox /></div> : null}
          {err ? <p role="alert" className="mt-2 text-sm text-red-700">{err}</p> : null}
          {staffView ? null : chat.blocked ? <div className="mt-3 rounded-2xl bg-background-100 p-3 text-center text-sm" data-testid="board-chat-blocked">
            {chat.blockedByMe ? <>You blocked this chat. <button type="button" className="min-h-[44px] font-semibold text-[#9A4A06]" onClick={() => void block(false)}>Unblock</button></> : "This chat is closed."}</div>
          : <div className="sticky bottom-0 mt-3 space-y-2 bg-white pt-2">
            <div className="flex gap-2 overflow-x-auto pb-1">{QUICK.map((q) => <button key={q} type="button" disabled={busy} onClick={() => void send(q)}
              className="min-h-[40px] shrink-0 rounded-full border border-background-300 px-3 text-sm">{q}</button>)}</div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(draft.text); }}>
              <label className="flex-1"><span className="sr-only">Message</span>
                <textarea rows={1} value={draft.text} maxLength={1000} onChange={(e) => setDraft((p) => ({ ...p, text: e.target.value }))} placeholder="Write a message"
                  className="min-h-[48px] w-full resize-none rounded-xl border border-background-300 px-3 py-3 text-[16px]" data-testid="board-chat-input" /></label>
              <Big type="submit" disabled={busy || !draft.text.trim()} testId="board-chat-send"><i className="ri-send-plane-2-line" aria-hidden /><span className="sr-only">Send</span></Big>
            </form>
            <div className="flex justify-between">
              {chat.reported ? <span className="min-h-[44px] py-3 text-sm text-foreground-500">Reported</span>
                : <button type="button" onClick={() => setReporting(true)} className="min-h-[44px] text-sm font-semibold text-foreground-700" data-testid="board-chat-report"><i className="ri-flag-line" aria-hidden /> Report chat</button>}
              <button type="button" onClick={() => void block(true)} className="min-h-[44px] text-sm font-semibold text-red-700" data-testid="board-chat-block"><i className="ri-forbid-line" aria-hidden /> Block</button>
            </div>
          </div>}
        </> : null}
      </States>
    </div>
    {reporting ? <ReportDrawer kind="chat" id={id} onClose={() => { setReporting(false); again(); }} /> : null}
  </Drawer>;
}
