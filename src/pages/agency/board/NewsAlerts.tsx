// STUDENT-BOARD (owner 2026-12-23): News from SLIT ("I have read it", or "I am coming" for an event) and the student's alerts.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useState } from "react";
import { board, day, dayTime, messageOf, newsKind, useBoardData, type Alert, type News } from "@/lib/board";
import { Big, States } from "./parts";

export function NewsList() {
  const { data, error, loading, again } = useBoardData<News[]>("board_news", {});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const mark = async (id: string, what: string) => { setBusy(id + what); setErr(""); try { await board("board_news_mark", { p_id: id, p_what: what }, true); again(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(""); } };
  return <div className="space-y-3">
    <h1 className="font-heading text-xl font-bold text-[#23282D]">{brandText("News from SLIT")}</h1>
    {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    <States loading={loading} error={error} empty={!data?.length} onAgain={again} emptyText="No news right now.">
      <ul className="space-y-3" data-testid="board-news">
        {data?.map((n) => { const k = newsKind(n.kind); return <li key={n.id} className={`rounded-2xl border bg-white p-4 ${n.read ? "border-background-200" : "border-[#F58220]/50"}`}>
          <div className="flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2 py-0.5 font-semibold ${k.chip}`}>{k.label}</span>
            {n.pinned ? <span className="rounded-full bg-[#23282D] px-2 py-0.5 font-semibold text-white">Top</span> : null}
            <span className="text-foreground-500">{dayTime(n.startsAt)} · until {day(n.endsOn)}</span>
            {!n.read ? <span className="font-semibold text-[#9A4A06]">New</span> : null}</div>
          <h2 className="mt-2 font-heading text-lg font-bold text-[#23282D]">{n.heading}</h2>
          <p className="mt-1 whitespace-pre-wrap break-words text-[15px]">{n.message}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {n.kind === "event" ? <>
              <Big kind={n.coming === true ? "main" : "line"} disabled={!!busy} onClick={() => void mark(n.id, "coming")} testId="board-news-coming">{n.coming === true ? <><i className="ri-check-line" aria-hidden />I am coming</> : "I am coming"}</Big>
              <Big kind={n.coming === false ? "soft" : "line"} disabled={!!busy} onClick={() => void mark(n.id, "not_coming")}>Not coming</Big></>
              : n.read ? <span className="inline-flex min-h-[44px] items-center gap-1 text-sm text-emerald-700"><i className="ri-check-double-line" aria-hidden />Read</span>
              : <Big kind="soft" disabled={!!busy} onClick={() => void mark(n.id, "read")} testId="board-news-read">I have read it</Big>}
          </div>
        </li>; })}
      </ul>
    </States>
  </div>;
}

const ALERT_ICON: Record<string, string> = { approved: "ri-checkbox-circle-line", sent_back: "ri-arrow-go-back-line", removed: "ri-close-circle-line", message: "ri-chat-3-line",
  ending: "ri-timer-line", ended: "ri-time-line", replies: "ri-discuss-line", job_invite: "ri-briefcase-4-line", warned: "ri-error-warning-line" };

type Go = (next: { tab?: "board" | "messages" | "talk" | "mine" | "news" | "alerts" | "saved"; open?: string | null }) => void;

export function AlertsList({ go }: { go: Go }) {
  const { data, error, loading, again } = useBoardData<Alert[]>("board_alerts", {});
  const openAlert = async (a: Alert) => {
    if (!a.read) { try { await board("board_alerts_read", { p_id: a.id }, true); } catch { /* opening still works */ } }
    if (a.chatId) go({ tab: "messages", open: `chat:${a.chatId}` });
    else if (a.topicId) go({ tab: "talk", open: `topic:${a.topicId}` });
    else if (a.adId && (a.kind === "approved")) go({ tab: "board", open: `ad:${a.adId}` });
    else if (a.adId) go({ tab: "mine", open: a.kind === "sent_back" ? `post:${a.adId}` : null });
    else again();
  };
  const unread = data?.some((a) => !a.read);
  return <div className="space-y-3">
    <div className="flex items-center justify-between"><h1 className="font-heading text-xl font-bold text-[#23282D]">Alerts</h1>
      {unread ? <button type="button" className="min-h-[44px] text-sm font-semibold text-[#9A4A06]" onClick={() => void board("board_alerts_read", {}, true).then(again)} data-testid="board-alerts-all">Mark all as read</button> : null}</div>
    <p className="rounded-2xl bg-background-50 p-3 text-xs text-foreground-600" data-testid="board-no-phone-alerts">{brandText("Alerts show here in Skyline only. Phone alerts are not available yet.")}</p>
    <States loading={loading} error={error} empty={!data?.length} onAgain={again} emptyText="No alerts.">
      <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="board-alerts">
        {data?.map((a) => <li key={a.id}><button type="button" onClick={() => void openAlert(a)} className="flex min-h-[60px] w-full items-center gap-3 p-3 text-left hover:bg-background-50">
          <i className={`${ALERT_ICON[a.kind] ?? "ri-notification-3-line"} text-2xl ${a.kind === "removed" || a.kind === "warned" ? "text-red-600" : "text-[#F58220]"}`} aria-hidden />
          <span className="min-w-0 flex-1"><span className={`block ${a.read ? "" : "font-bold"}`}>{a.title}{a.count > 1 ? ` (${a.count})` : ""}</span>
            <span className="block text-xs text-foreground-500">{dayTime(a.at)}</span></span>
          {!a.read ? <span className="h-3 w-3 shrink-0 rounded-full bg-[#F58220]" aria-label="New" /> : null}</button></li>)}
      </ul>
    </States>
  </div>;
}
