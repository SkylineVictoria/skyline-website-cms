// STUDENT-BOARD (owner 2026-12-23): the Student board for current SLIT students. One screen: the bottom menu (Board, Messages, Post, Talk,
// My ads) changes the list; an ad, chat, discussion or form opens in a drawer over it (the open item is in the address).
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import BringAFriendPage from "@/pages/agency/friends/page";
import { useFriendState } from "@/lib/friends";
import Drawer from "@/components/ui/Drawer";
import { CATEGORIES, useBoardData, useBoardState, type Ad, type BoardState } from "@/lib/board";
import { Big, States } from "./parts";
import { AdCard } from "./AdCard";
import AdDrawer from "./AdDrawer";
import PostDrawer from "./PostDrawer";
import { ChatDrawer, MessagesList } from "./Messages";
import MyAds from "./MyAds";
import { AlertsList, NewsList } from "./NewsAlerts";
import { AskDrawer, TalkList, TopicDrawer } from "./Talk";

// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): names of the tabs; no configurable value.
type Tab = "board" | "messages" | "talk" | "mine" | "news" | "alerts" | "saved" | "friends";

const WHY: Record<string, string> = {
  off: "The Student board is not open yet.",
  under18: "The Student board is for students 18 and over.",
  left: brandText("The Student board is for current SLIT students."),
  stopped: "You cannot use the Student board now. Ask Student Support.",
  none: "You do not have access to the Student board.",
};

export default function StudentBoardPage() {
  const state = useBoardState();
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): the tab and card show only while it is on for this student; no configurable value.
  const friendState = useFriendState(), friends = Boolean(friendState?.on && friendState.role === "student");
  const [params, setParams] = useSearchParams();
  const asked = (params.get("tab") as Tab) || "board", tab: Tab = asked === "friends" && !friends ? "board" : asked;
  const open = params.get("open") ?? "";
  const go = (next: Partial<{ tab: Tab; open: string | null }>) => setParams((p) => {
    const n = new URLSearchParams(p);
    if (next.tab) { n.set("tab", next.tab); n.delete("open"); }
    if (next.open === null) n.delete("open"); else if (next.open) n.set("open", next.open);
    return n;
  });

  if (!state || !friendState) return <div className="mx-auto max-w-2xl p-4"><States loading error={null} empty emptyText="" onAgain={() => undefined}>{null}</States></div>;
  if (!state.on || state.role !== "student") return <div className="mx-auto max-w-2xl p-4" data-testid="board-closed">
    <div className="rounded-2xl border border-background-200 bg-white p-6 text-center"><i className="ri-lock-line text-3xl text-foreground-400" aria-hidden />
      <p className="mt-2 font-heading text-lg font-bold text-[#23282D]">Student board</p><p className="mt-1 text-[15px] text-foreground-600">{WHY[state.reason ?? "none"] ?? WHY.none}</p></div></div>;

  const [kind, id] = open.split(":");
  return <div className="mx-auto max-w-3xl pb-28 lg:pb-8" data-testid="board-page">
    <TopNav tab={tab} state={state} friends={friends} go={go} />
    <div className="px-1 pt-3 sm:px-0">
      {tab === "board" || tab === "saved" ? <Home saved={tab === "saved"} state={state} friends={friends} go={go} /> : null}
      {tab === "friends" ? <BringAFriendPage /> : null}
      {tab === "messages" ? <MessagesList onOpen={(cid) => go({ open: `chat:${cid}` })} /> : null}
      {tab === "talk" ? <TalkList onOpen={(tid) => go({ open: `topic:${tid}` })} onAsk={() => go({ open: "ask" })} /> : null}
      {tab === "mine" ? <MyAds onOpen={(aid) => go({ open: `ad:${aid}` })} onEdit={(aid) => go({ open: `post:${aid}` })} onPost={() => go({ open: "post" })} /> : null}
      {tab === "news" ? <NewsList /> : null}
      {tab === "alerts" ? <AlertsList go={go} /> : null}
    </div>
    <BottomNav tab={tab} state={state} go={go} />
    {kind === "ad" && id ? <AdDrawer id={id} onClose={() => go({ open: null })} onChat={(cid) => go({ tab: "messages", open: `chat:${cid}` })} /> : null}
    {kind === "post" ? <PostDrawer id={id || null} onClose={() => go({ open: null })} onDone={() => go({ tab: "mine" })} /> : null}
    {kind === "chat" && id ? <ChatDrawer id={id} onClose={() => go({ open: null })} /> : null}
    {kind === "topic" && id ? <TopicDrawer id={id} onClose={() => go({ open: null })} onEdit={(tid) => go({ open: `ask:${tid}` })} /> : null}
    {kind === "ask" ? <AskDrawer id={id || null} onClose={() => go({ open: null })} onDone={() => go({ tab: "talk" })} /> : null}
  </div>;
}

type Go = (next: Partial<{ tab: Tab; open: string | null }>) => void;

function Badge({ n }: { n?: number }) {
  return n ? <span className="absolute -right-1 -top-1 min-w-[20px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white">{n > 99 ? "99+" : n}</span> : null;
}

const NAV: { id: Tab | "post"; label: string; icon: string }[] = [
  { id: "board", label: "Board", icon: "ri-layout-grid-line" },
  { id: "messages", label: "Messages", icon: "ri-chat-3-line" },
  { id: "post", label: "Post", icon: "ri-add-line" },
  { id: "talk", label: "Talk", icon: "ri-discuss-line" },
  { id: "mine", label: "My ads", icon: "ri-price-tag-3-line" },
];

/** The phone's bottom menu. */
function BottomNav({ tab, state, go }: { tab: Tab; state: BoardState; go: Go }) {
  return <nav aria-label="Student board" className="fixed inset-x-0 bottom-0 z-30 border-t border-background-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" data-testid="board-bottom-nav">
    <div className="mx-auto grid max-w-3xl grid-cols-5">
      {NAV.map((n) => n.id === "post"
        ? <button key={n.id} type="button" onClick={() => go({ open: "post" })} className="flex min-h-[60px] flex-col items-center justify-center" data-testid="board-nav-post">
          <span className="flex h-11 w-11 items-center justify-center rounded-full text-white shadow" style={{ backgroundColor: "#F58220" }}><i className="ri-add-line text-2xl" aria-hidden /></span>
          <span className="sr-only">Post</span></button>
        : <button key={n.id} type="button" onClick={() => go({ tab: n.id as Tab })} aria-current={tab === n.id ? "page" : undefined} data-testid={`board-nav-${n.id}`}
          className={`relative flex min-h-[60px] flex-col items-center justify-center text-[12px] ${tab === n.id ? "font-semibold text-[#F58220]" : "text-[#23282D]"}`}>
          <span className="relative"><i className={`${n.icon} text-[22px]`} aria-hidden />{n.id === "messages" ? <Badge n={state.unread?.messages} /> : null}</span>{n.label}</button>)}
    </div>
  </nav>;
}

/** The same menu on a computer, at the top. */
function TopNav({ tab, state, friends, go }: { tab: Tab; state: BoardState; friends: boolean; go: Go }) {
  return <div className="hidden items-center justify-between gap-3 border-b border-background-200 pb-2 lg:flex">
    <div className="flex gap-1">
      {[...NAV.filter((n) => n.id !== "post"), ...(friends ? [{ id: "friends" as Tab, label: "Bring a friend", icon: "ri-user-add-line" }] : [])].map((n) => <button key={n.id} type="button" onClick={() => go({ tab: n.id as Tab })} data-testid={`board-top-${n.id}`}
        className={`relative inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-[15px] ${tab === n.id ? "bg-[#FDECDC] font-semibold text-[#9A4A06]" : "text-[#23282D] hover:bg-background-100"}`}>
        <i className={n.icon} aria-hidden />{n.label}{n.id === "messages" && state.unread?.messages ? <span className="rounded-full bg-red-600 px-1.5 text-xs font-bold text-white">{state.unread.messages}</span> : null}</button>)}
    </div>
    <Big onClick={() => go({ open: "post" })} testId="board-post-top"><i className="ri-add-line" aria-hidden />Post an ad</Big>
  </div>;
}

interface HomeData { ads: Ad[]; news: { id: string; kind: string; heading: string; message: string } | null; categoriesOff: string[]; saved: string[] }
interface Filters { q: string; category: string; kind: string; min: string; max: string; suburb: string; sort: string }
const NO_FILTERS: Filters = { q: "", category: "", kind: "", min: "", max: "", suburb: "", sort: "newest" };

function Home({ saved, state, friends, go }: { saved: boolean; state: BoardState; friends: boolean; go: Go }) {
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [q, setQ] = useState("");
  const [filtering, setFiltering] = useState(false);
  const params = useMemo(() => ({ p: { q: f.q, category: f.category, kind: f.kind, suburb: f.suburb, sort: f.sort,
    ...(f.min ? { min: Math.round(Number(f.min) * 100) } : {}), ...(f.max ? { max: Math.round(Number(f.max) * 100) } : {}), saved } }), [f, saved]);
  const { data, error, loading, again } = useBoardData<HomeData>("board_home", params);
  const filtersOn = Boolean(f.kind || f.min || f.max || f.suburb || f.sort !== "newest");
  return <div className="space-y-4">
    <div className="grid grid-cols-3 gap-2">
      {([["saved", "Saved", "ri-bookmark-line", 0], ["news", "News", "ri-megaphone-line", state.unread?.news], ["alerts", "Alerts", "ri-notification-3-line", state.unread?.alerts]] as const).map(([t, label, icon, n]) =>
        <button key={t} type="button" onClick={() => go({ tab: saved && t === "saved" ? "board" : t })} data-testid={`board-home-${t}`}
          className={`relative flex min-h-[52px] items-center justify-center gap-2 rounded-xl border text-[15px] font-semibold ${saved && t === "saved" ? "border-[#F58220] bg-[#FDECDC] text-[#9A4A06]" : "border-background-200 bg-white text-[#23282D]"}`}>
          <i className={`${icon} text-lg`} aria-hidden />{label}<Badge n={n || undefined} /></button>)}
    </div>
    {saved ? <h1 className="font-heading text-xl font-bold text-[#23282D]">Saved ads</h1>
      : <h1 className="font-heading text-2xl font-bold text-[#23282D]">What do you need today?</h1>}
    {friends && !saved ? <button type="button" onClick={() => go({ tab: "friends" })} className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl bg-[#23282D] px-4 py-3 text-left text-white" data-testid="board-friends">
      <i className="ri-user-add-line text-2xl text-[#F58220]" aria-hidden /><span className="min-w-0 flex-1"><span className="block font-heading text-base font-bold">Bring a friend</span><span className="block text-sm">Save on your next bill</span></span>
      <i className="ri-arrow-right-s-line text-2xl" aria-hidden /></button> : null}
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setF((p) => ({ ...p, q })); }}>
      <label className="relative flex-1"><span className="sr-only">Search</span><i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden />
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setF((p) => ({ ...p, q: "" })); }} placeholder="Search the board"
          className="h-12 w-full rounded-xl border border-background-300 bg-white pl-10 pr-3 text-[15px]" data-testid="board-search" /></label>
      <button type="button" onClick={() => setFiltering(true)} data-testid="board-filter-open"
        className={`inline-flex min-h-[48px] items-center gap-1 rounded-xl border px-3 text-[15px] font-semibold ${filtersOn ? "border-[#F58220] bg-[#FDECDC] text-[#9A4A06]" : "border-background-300 bg-white"}`}>
        <i className="ri-equalizer-line" aria-hidden />Filter</button>
    </form>
    {!saved && data?.news ? <button type="button" onClick={() => go({ tab: "news" })} className="w-full rounded-2xl border border-[#F58220]/40 bg-[#FFF4EA] p-4 text-left" data-testid="board-top-news">
      <span className="text-xs font-semibold uppercase tracking-wide text-[#9A4A06]">{brandText("From SLIT")}</span>
      <span className="mt-1 block font-heading text-base font-bold text-[#23282D]">{data.news.heading}</span>
      <span className="mt-1 line-clamp-2 block text-sm text-foreground-700">{data.news.message}</span></button> : null}
    {!saved ? <div className="grid grid-cols-4 gap-2" data-testid="board-categories">
      {CATEGORIES.filter((c) => !data?.categoriesOff.includes(c.id)).map((c) => <button key={c.id} type="button" onClick={() => setF((p) => ({ ...p, category: p.category === c.id ? "" : c.id }))}
        aria-pressed={f.category === c.id} data-testid={`board-cat-${c.id}`}
        className={`flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-center text-[12px] font-semibold leading-tight ${f.category === c.id ? "border-[#F58220] ring-2 ring-[#F58220]/30" : "border-transparent"}`}
        style={{ backgroundColor: c.soft, color: c.ink }}><i className={`${c.icon} text-2xl`} aria-hidden />{c.label}</button>)}
    </div> : null}
    <States loading={loading} error={error} empty={!data?.ads.length} onAgain={again}
      emptyText={saved ? "No saved ads yet. Tap Save on an ad to keep it here." : f.q || f.category || filtersOn ? "Nothing matches. Try other words or clear the filter." : "No ads yet. Be the first: tap Post."}>
      <ul className="space-y-2" data-testid="board-ads">
        {data?.ads.map((a) => <li key={a.id}><AdCard ad={a} onOpen={() => go({ open: `ad:${a.id}` })} /></li>)}
      </ul>
    </States>
    {filtering ? <FilterDrawer value={f} onClose={() => setFiltering(false)} onApply={(v) => { setF(v); setFiltering(false); }} /> : null}
  </div>;
}

function FilterDrawer({ value, onClose, onApply }: { value: Filters; onClose: () => void; onApply: (v: Filters) => void }) {
  const [f, setF] = useState(value);
  const field = "mt-1 h-12 w-full rounded-xl border border-background-300 bg-white px-3 text-[15px]";
  return <Drawer title="Filter" width="narrow" testId="board-filter" onClose={onClose}>
    <div className="space-y-4 py-4">
      <fieldset><legend className="text-sm font-semibold">Show</legend>
        <div className="mt-1 grid grid-cols-3 gap-2">{[["", "All"], ["offer", "Offers"], ["need", "Looking for"]].map(([v, l]) =>
          <button key={v} type="button" onClick={() => setF({ ...f, kind: v })} aria-pressed={f.kind === v}
            className={`min-h-[48px] rounded-xl border text-[15px] ${f.kind === v ? "border-[#F58220] bg-[#FDECDC] font-semibold" : "border-background-300 bg-white"}`}>{l}</button>)}</div></fieldset>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold">Lowest price ($)<input inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value.replace(/[^0-9.]/g, "") })} className={field} /></label>
        <label className="text-sm font-semibold">Highest price ($)<input inputMode="decimal" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value.replace(/[^0-9.]/g, "") })} className={field} /></label>
      </div>
      <label className="block text-sm font-semibold">Suburb<input value={f.suburb} onChange={(e) => setF({ ...f, suburb: e.target.value })} className={field} placeholder="e.g. Footscray" /></label>
      <label className="block text-sm font-semibold">Order<select value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} className={field}>
        <option value="newest">Newest first</option><option value="price">Lowest price first</option></select></label>
      <div className="grid grid-cols-2 gap-2">
        <Big kind="line" onClick={() => onApply({ ...NO_FILTERS, q: value.q, category: value.category })}>Clear</Big>
        <Big onClick={() => onApply(f)} testId="board-filter-apply">Show ads</Big>
      </div>
    </div>
  </Drawer>;
}
