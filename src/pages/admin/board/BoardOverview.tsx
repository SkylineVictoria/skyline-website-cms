// BOARD-STAFF-POSTS (owner 2026-12-24: "it looks very dull and empty"): the first screen of the Student board for staff. What waits for them,
// then the board as students see it; an empty board shows what to post first.
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): what the overview shows; no configurable value.
import { brandText } from "@/lib/brandText";
import { useState, type ReactNode } from "react";
import { Card } from "@/pages/admin/components/ui";
import { day, newsKind, topicOf, useBoardData, type Ad, type News, type Topic } from "@/lib/board";
import AdPreview from "./AdPreview";
import { TopicDrawer } from "@/pages/agency/board/Talk";
import { AdCard } from "@/pages/agency/board/AdCard";
import { PostTiles } from "./BoardPost";
import type { PostKind } from "./forms";
import { Loadable } from "./shared";
import type { BoardTab } from "./tabs";

interface Overview { ads: Ad[]; liveAds: number; news: News[]; liveNews: number; topics: Topic[]; openTopics: number; waitingForSlit: number }

export default function BoardOverview({ admin, toApprove, onPost, go }: { admin: boolean; toApprove: number; onPost: (k: PostKind) => void; go: (t: BoardTab) => void }) {
  const q = useBoardData<Overview>("board_overview", {});
  const [ad, setAd] = useState<string | null>(null);
  const [topic, setTopic] = useState<string | null>(null);
  return <Loadable q={q} empty={() => false}>{(d) => {
    const bare = !d.liveAds && !d.liveNews && !d.openTopics;
    return <div className="space-y-6" data-testid="board-overview">
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      {(admin && toApprove) || d.waitingForSlit ? <div className="flex flex-wrap gap-3">
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        {admin && toApprove ? <Todo icon="ri-checkbox-multiple-line" onClick={() => go("approve")} testId="board-todo-approve">{toApprove === 1 ? "1 item waits" : `${toApprove} items wait`} for your approval</Todo> : null}
        {d.waitingForSlit ? <Todo icon="ri-chat-3-line" onClick={() => go("jobs")} testId="board-todo-answer">{d.waitingForSlit === 1 ? "1 student waits" : `${d.waitingForSlit} students wait`} {brandText("for an answer from SLIT")}</Todo> : null}
      </div> : null}
      {bare ? <Card className="p-6" ><div data-testid="board-overview-empty">
        <p className="font-heading text-lg font-bold text-foreground-950">Nothing is on the board yet</p>
        <p className="mb-4 mt-1 text-sm text-foreground-600">Post something first, so students see a board worth using.</p>
        <PostTiles onPick={onPost} className="sm:grid-cols-2 xl:grid-cols-3" /></div></Card>
      // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      : <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Part title="Ads and jobs" n={d.liveAds} onAll={() => go(admin ? "ads" : "jobs")}>
          {d.ads.length ? <ul className="space-y-2">{d.ads.map((a) => <li key={a.id}><AdCard ad={a} onOpen={() => setAd(a.id)} /></li>)}</ul> : <Line>No ads on the board now.</Line>}</Part>
        <div className="space-y-6">
          <Part title="Announcements" n={d.liveNews} onAll={() => go("news")}>
            {d.news.length ? <ul className="space-y-2">{d.news.map((n) => { const k = newsKind(n.kind); return <li key={n.id} className="rounded-2xl border border-background-200 bg-white p-3">
              <p className="flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2 py-0.5 font-semibold ${k.chip}`}>{k.label}</span><span className="text-foreground-600">Read by {n.reads ?? 0} · until {day(n.endsOn)}</span></p>
              <p className="mt-1 font-semibold">{n.heading}</p><p className="line-clamp-2 text-sm text-foreground-700">{n.message}</p></li>; })}</ul> : <Line>No announcement is showing.</Line>}</Part>
          <Part title="Discussions" n={d.openTopics} onAll={() => go("topics")}>
            {d.topics.length ? <ul className="space-y-2">{d.topics.map((t) => <li key={t.id}><button type="button" onClick={() => setTopic(t.id)} className="flex w-full items-center gap-3 rounded-2xl border border-background-200 bg-white p-3 text-left hover:border-primary-400">
              <i className={`${topicOf(t.topic).icon} text-xl text-primary-600`} aria-hidden /><span className="min-w-0"><span className="block font-semibold">{t.question}</span>
                <span className="block text-xs text-foreground-600">{t.who} · {t.replies === 1 ? "1 reply" : `${t.replies} replies`}</span></span></button></li>)}</ul> : <Line>No open discussions.</Line>}</Part>
        </div></div>}
      {ad ? <AdPreview id={ad} onClose={() => setAd(null)} /> : null}
      {topic ? <TopicDrawer id={topic} staff={{ admin }} onClose={() => { setTopic(null); q.again(); }} /> : null}
    </div>; }}</Loadable>;
}

function Todo({ icon, onClick, testId, children }: { icon: string; onClick: () => void; testId: string; children: ReactNode }) {
  return <button type="button" onClick={onClick} data-testid={testId} className="inline-flex items-center gap-2 rounded-card border border-primary-200 bg-primary-50 px-4 py-3 text-sm font-semibold text-primary-900 hover:border-primary-400">
    <i className={`${icon} text-lg`} aria-hidden /><span>{children}</span><i className="ri-arrow-right-line" aria-hidden /></button>;
}
function Part({ title, n, onAll, children }: { title: string; n: number; onAll: () => void; children: ReactNode }) {
  return <section><div className="mb-2 flex items-baseline justify-between"><h2 className="font-heading text-base font-semibold text-foreground-950">{title} <span className="font-normal text-foreground-500">{n}</span></h2>
    {n ? <button type="button" onClick={onAll} className="text-sm font-medium text-primary-700 hover:underline">See all</button> : null}</div>{children}</section>;
}
const Line = ({ children }: { children: ReactNode }) => <p className="rounded-2xl border border-dashed border-background-300 p-4 text-sm text-foreground-600">{children}</p>;
