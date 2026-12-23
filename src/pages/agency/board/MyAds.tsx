// STUDENT-BOARD (owner 2026-12-23): My ads: each ad's status in plain words and dates, and what the student can do with it now.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { useState } from "react";
import { adStatusWords, board, day, messageOf, priceWords, useBoardData, type Ad } from "@/lib/board";
import { Big, CategoryIcon, Photo, States, TapTwice } from "./parts";

export default function MyAds({ onOpen, onEdit, onPost }: { onOpen: (id: string) => void; onEdit: (id: string) => void; onPost: () => void }) {
  const { data, error, loading, again } = useBoardData<Ad[]>("board_my_ads", {});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState<{ id: string; text: string } | null>(null);
  const act = async (a: Ad, action: string) => {
    setBusy(a.id + action); setErr(null);
    try { await board("board_ad_action", { p_id: a.id, p_action: action }, true); again(); } catch (e) { setErr({ id: a.id, text: messageOf(e) }); } finally { setBusy(""); }
  };
  return <div className="space-y-3">
    <div className="flex items-center justify-between"><h1 className="font-heading text-xl font-bold text-[#23282D]">My ads</h1>
      <Big kind="soft" onClick={onPost}><i className="ri-add-line" aria-hidden />Post</Big></div>
    <States loading={loading} error={error} empty={!data?.length} onAgain={again} emptyText="You have no ads yet. Tap Post to share something.">
      <ul className="space-y-3" data-testid="board-my-ads">
        {data?.map((a) => {
          const s = adStatusWords(a);
          const open = ["live", "waiting", "sent_back"].includes(a.status ?? "") && !a.ended;
          return <li key={a.id} className="rounded-2xl border border-background-200 bg-white p-3" data-testid="board-my-ad">
            <button type="button" className="flex w-full gap-3 text-left" onClick={() => a.status === "live" && !a.ended && !a.hidden ? onOpen(a.id) : onEdit(a.id)} disabled={a.status === "removed"}>
              {a.photo ? <Photo path={a.photo} alt="" className="h-16 w-16 shrink-0 rounded-xl" /> : <CategoryIcon id={a.category} size="h-16 w-16" />}
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{a.title}</span>
                <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${s.chip}`} data-testid="board-my-ad-status">{s.label}</span>
                <span className="mt-1 block text-xs text-foreground-600">{priceWords(a)}{priceWords(a) ? " · " : ""}{a.ended || a.status === "gone" ? `Ended ${day(a.endsOn)}` : `Ends ${day(a.endsOn)}`}{a.chats ? ` · ${a.chats} chat${a.chats > 1 ? "s" : ""}` : ""}</span></span>
            </button>
            {a.status === "sent_back" && a.sendBackNote ? <p className="mt-2 rounded-xl bg-orange-50 p-2 text-sm text-orange-900"><b>Please fix:</b> {a.sendBackNote}</p> : null}
            {a.status === "removed" && a.removedReason ? <p className="mt-2 rounded-xl bg-red-50 p-2 text-sm text-red-800"><b>Why:</b> {a.removedReason}</p> : null}
            {err?.id === a.id ? <p role="alert" className="mt-2 text-sm text-red-700">{err.text}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {a.status === "sent_back" && !a.ended ? <Big onClick={() => onEdit(a.id)} testId="board-fix">Fix it</Big> : null}
              {open && a.status !== "sent_back" ? <Big kind="line" onClick={() => onEdit(a.id)} testId="board-edit">Edit</Big> : null}
              {open ? <Big kind="line" disabled={!!busy} onClick={() => void act(a, "keep_longer")} testId="board-keep">Keep longer</Big> : null}
              {open ? <Big kind="soft" disabled={!!busy} onClick={() => void act(a, "gone")} testId="board-gone">It's gone</Big> : null}
              {(a.status === "gone" || ((a.status === "live" || a.status === "waiting") && a.ended)) ? <Big kind="line" disabled={!!busy} onClick={() => void act(a, "repost")} testId="board-repost">Post it again</Big> : null}
              <TapTwice label="Delete" onConfirm={() => void act(a, "delete")} testId="board-delete" />
            </div>
          </li>;
        })}
      </ul>
    </States>
  </div>;
}
