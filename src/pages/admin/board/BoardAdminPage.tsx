// STUDENT-BOARD (owner 2026-12-23): the Student board for SLIT staff. Admins approve, check reports, manage ads, students and settings;
// other staff write SLIT jobs, announcements and discussion replies, which wait for an Admin. One screen with tabs; items open in drawers.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AdminLoading, Badge, Button, Card, EmptyState, PageHeader, SectionTabs, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { board, categoryOf, day, dayTime, messageOf, priceWords, reasonLabel, useBoardData, useBoardState, type Ad, type News, type Topic } from "@/lib/board";
import { ChatDrawer } from "@/pages/agency/board/Messages";
import { TopicDrawer } from "@/pages/agency/board/Talk";
import { CategoryIcon, Photo } from "@/pages/agency/board/parts";
import { JobsTab, NewsTab, Nothing, TopicsTab } from "./BoardWriteTabs";
import AdPreview, { AdBlock } from "./AdPreview";
import BoardOverview from "./BoardOverview";
import BoardPost from "./BoardPost";
import type { PostKind } from "./forms";
import { Decide, EmployerBox, Loadable, Words } from "./shared";
import BoardSettingsTab from "./BoardSettingsTab";

import { BOARD_TABS, boardTabsFor, type BoardTab as Tab } from "./tabs";

export default function BoardAdminPage() {
  const state = useBoardState();
  const [params, setParams] = useSearchParams();
  const [posting, setPosting] = useState<PostKind | "menu" | null>(null);
  const { push: toast } = useToast();
  const admin = state?.role === "admin";
  // BOARD-MENU (owner 2026-12-24: "have sub menu fix ui"): the sections are sub-links in the main menu; while the board is off an Admin lands on Settings.
  const tabs = boardTabsFor(admin, Boolean(state?.on));
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = tabs.find((t) => t.id === asked)?.id ?? tabs[0]?.id ?? "settings";
  const label = BOARD_TABS.find((t) => t.id === tab)?.label ?? "";
  if (!state) return <AdminLoading />;
  if (!state.role || (!state.on && !admin)) return <Card className="p-6"><EmptyState icon="ri-lock-line" title="Student board" description="The Student board is switched off." /></Card>;
  return <div data-testid="board-admin">
    <PageHeader title={tab === "overview" ? "Student board" : `Student board · ${label}`} description={state.on && tab === "overview" ? "What current SLIT students see now." : undefined}
      actions={state.on && tab !== "settings" ? <Button icon="ri-add-line" onClick={() => setPosting("menu")} data-testid="board-post-open">Post to the board</Button> : undefined} />
    {!state.on ? <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950" data-testid="board-admin-off">
      <p className="font-semibold">The Student board is off: students see nothing.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>Fill in the safety contacts below (safety person, their phone and the after-hours line) and save.</li>
        <li>Press <b>Turn on</b>. Current students aged 18 and over then see it in their portal; nothing goes live without an Admin.</li>
      </ol>
    </div> : null}
    {/* // rule-policy: technical board-menu 2026-12-24 owner (BOARD-MENU): board sub-links in the menu; no configurable value. */}
    {tab === "overview" ? <BoardOverview admin={admin} toApprove={state.unread?.toApprove ?? 0} onPost={setPosting} go={(t) => setParams({ tab: t })} />
      : tab === "approve" ? <ApproveTab />
      : tab === "ads" ? <AdsTab />
      : tab === "jobs" ? <JobsTab admin={admin} onPost={() => setPosting("menu")} />
      : tab === "topics" ? <TopicsTab admin={admin} onPost={() => setPosting("topic")} />
      : tab === "news" ? <NewsTab admin={admin} onPost={() => setPosting("news")} />
      : tab === "students" ? <StudentsTab />
      : <BoardSettingsTab />}
    {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
    {posting ? <BoardPost what={posting} admin={admin} onPick={setPosting} onClose={() => setPosting(null)} onDone={() => { setPosting(null); toast(admin ? "Posted to the board." : "Sent. An Admin approves it first."); }} /> : null}
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------------------------
function Reports({ list }: { list?: { reason: string; note: string; at: string }[] }) {
  if (!list?.length) return null;
  return <ul className="space-y-1 rounded-md bg-background-50 p-2 text-xs">{list.map((r, i) => <li key={i}><b>{reasonLabel(r.reason)}</b>{r.note ? `: ${r.note}` : ""} <span className="text-foreground-500">· {dayTime(r.at)}</span></li>)}</ul>;
}

interface Queue { ads: Ad[]; reportedAds: Ad[]; reportedChats: { id: string; adTitle: string; reportedAt: string; unsafe: boolean; reportList: { reason: string; note: string; at: string }[] }[];
  news: News[]; topics: Topic[]; replies: { id: string; topicId: string; question: string; body: string; status: string; at: string; who: string; warningHits: string[]; unsafe: boolean; reportList: { reason: string; note: string; at: string }[] }[] }

function ApproveTab() {
  const q = useBoardData<Queue>("board_queue", {});
  const [picked, setSub] = useState("");
  const [chat, setChat] = useState<string | null>(null);
  const [topic, setTopic] = useState<string | null>(null);
  const d = q.data;
  const subs = [
    { id: "ads", name: "New ads", n: d?.ads.length ?? 0 }, { id: "reportedAds", name: "Reported ads", n: d?.reportedAds.length ?? 0 },
    { id: "chats", name: "Reported chats", n: d?.reportedChats.length ?? 0 }, { id: "news", name: "Announcements", n: d?.news.length ?? 0 },
    { id: "topics", name: "Discussions", n: (d?.topics.length ?? 0) + (d?.replies.length ?? 0) },
  ].filter((x) => x.n > 0).map((x) => ({ id: x.id, label: `${x.name} (${x.n})` }));
  // only the groups with something in them show; a group that is finished gives way to the next one
  const sub = subs.find((x) => x.id === picked)?.id ?? subs[0]?.id ?? "";
  return <div>
    {subs.length > 1 ? <SectionTabs tabs={subs} active={sub} onChange={setSub} /> : null}
    <Loadable q={q} empty={() => !subs.length} none={<Nothing icon="ri-check-double-line" title="All done" text="Nothing is waiting for an Admin. New ads, questions and reports from students show here." />}>{(data) => <div className="space-y-3">
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      {sub === "ads" ? (data.ads.length ? data.ads.map((a) => <Card key={a.id} className={`space-y-3 p-4 ${a.unsafe ? "border-red-300" : ""}`}><AdBlock a={a} />{a.employerInfo ? <EmployerBox info={a.employerInfo} onDone={q.again} /> : null}<Decide kind="ad" id={a.id} sendBack={!a.employerInfo} approveWhy={a.employerInfo && a.employerInfo.abnOk !== true ? "confirm the employer's ABN first." : undefined} onDone={q.again} /></Card>) : null) : null}
      {sub === "reportedAds" ? (data.reportedAds.length ? data.reportedAds.map((a) => <Card key={a.id} className="space-y-3 p-4"><AdBlock a={a} />
        {a.hidden ? <p className="text-xs font-semibold text-amber-800">Hidden: two students reported it.</p> : null}<Reports list={a.reportList} />
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Decide kind="ad" id={a.id} approve={false} sendBack={false} keep="Keep it (close the reports)" onDone={q.again} /></Card>) : null) : null}
      {sub === "chats" ? (data.reportedChats.length ? data.reportedChats.map((c) => <Card key={c.id} className={`space-y-3 p-4 ${c.unsafe ? "border-red-300" : ""}`}>
        <p className="font-semibold">Chat about: {c.adTitle}</p><p className="text-xs text-foreground-500">Reported {dayTime(c.reportedAt)}</p>
        {c.unsafe ? <Words unsafe /> : null}<Reports list={c.reportList} />
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setChat(c.id)} data-testid="board-open-chat">Open the chat (recorded)</Button>
          <ChatChecked id={c.id} onDone={q.again} /></div></Card>) : null) : null}
      {sub === "news" ? (data.news.length ? data.news.map((n) => <Card key={n.id} className="space-y-3 p-4"><p className="text-xs text-foreground-500">{n.kind} · by {n.by} · from {dayTime(n.startsAt)} to {day(n.endsOn)} · {n.audience === "course" ? n.courseName : n.audience === "new" ? "New students" : "All students"}</p>
        <p className="font-semibold">{n.heading}</p><p className="whitespace-pre-wrap text-sm">{n.message}</p><Decide kind="news" id={n.id} onDone={q.again} /></Card>) : null) : null}
      {sub === "topics" ? (data.topics.length || data.replies.length ? <>
        {data.topics.map((t) => <Card key={t.id} className={`space-y-3 p-4 ${t.unsafe ? "border-red-300" : ""}`}><p className="text-xs text-foreground-500">Discussion · {t.who} · {t.status === "waiting" ? "new" : "reported"}</p>
          <p className="font-semibold">{t.question}</p>{t.details ? <p className="whitespace-pre-wrap text-sm">{t.details}</p> : null}<Words hits={t.warningHits} unsafe={t.unsafe} /><Reports list={t.reportList} />
          <Decide kind="topic" id={t.id} approve={t.status === "waiting"} sendBack={t.status === "waiting"} keep={t.status !== "waiting" ? "Keep it (close the reports)" : undefined} onDone={q.again} />
          <Button variant="ghost" size="sm" onClick={() => setTopic(t.id)}>Open the discussion</Button></Card>)}
        {data.replies.map((r) => <Card key={r.id} className={`space-y-3 p-4 ${r.unsafe ? "border-red-300" : ""}`}><p className="text-xs text-foreground-500">Reply by {r.who} on “{r.question}” · {r.status === "waiting" ? "waiting" : "reported"}</p>
          <p className="whitespace-pre-wrap text-sm">{r.body}</p><Words hits={r.warningHits} unsafe={r.unsafe} /><Reports list={r.reportList} />
          <Decide kind="reply" id={r.id} sendBack={false} approve={r.status === "waiting"} keep={r.status !== "waiting" ? "Keep it (close the reports)" : undefined} onDone={q.again} /></Card>)}
      </> : null) : null}
    </div>}</Loadable>
    {chat ? <ChatDrawer id={chat} staffView onClose={() => setChat(null)} /> : null}
    {topic ? <TopicDrawer id={topic} staff={{ admin: true }} onClose={() => setTopic(null)} /> : null}
  </div>;
}

function ChatChecked({ id, onDone }: { id: string; onDone: () => void }) {
  const [err, setErr] = useState("");
  return <><Button onClick={() => void board("board_decide", { p: { kind: "chat", id, action: "checked" } }, true).then(onDone).catch((e) => setErr(messageOf(e)))} data-testid="board-chat-checked">Mark as checked</Button>
    {err ? <p role="alert" className="w-full text-sm text-red-700">{err}</p> : null}</>;
}

function AdsTab() {
  const [state, setState] = useState("live");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Ad | null>(null);
  const data = useBoardData<Ad[]>("board_ads_admin", { p: { state, q: search } });
  const act = async (id: string, action: string) => { await board("board_ad_admin_action", { p_id: id, p_action: action }, true); data.again(); };
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, details or student" /><Button type="submit" variant="outline">Search</Button></form>
      <SectionTabs tabs={[{ id: "live", label: "Live" }, { id: "waiting", label: "Waiting" }, { id: "hidden", label: "Hidden" }, { id: "ended", label: "Ended" }, { id: "all", label: "All" }]} active={state} onChange={setState} />
    </div>
    {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
    <Loadable q={data} empty={(d) => !d.length} none={<Nothing icon="ri-price-tag-3-line" title={search ? "No ad matches" : state === "live" ? "No ads on the board now" : "None here"} text={search ? undefined : state === "live" ? "Ads from students show here once an Admin approves them." : undefined} />}>{(ads) => <div className="overflow-x-auto rounded-md border border-background-200 bg-white"><table className="w-full text-sm">
      <thead className="bg-background-50 text-left text-xs text-foreground-500"><tr><th className="p-2">Ad</th><th className="p-2">By</th><th className="p-2">Status</th><th className="p-2">Ends</th><th className="p-2" /></tr></thead>
      <tbody>{ads.map((a) => <tr key={a.id} className="border-t border-background-100">
        <td className="p-2"><div className="flex items-center gap-3">{a.photo ? <Photo path={a.photo} alt="" className="h-11 w-11 shrink-0 rounded-xl" /> : <CategoryIcon id={a.category} />}<div><button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => setOpen(a)}>{a.title}</button><div className="text-xs text-foreground-500">{categoryOf(a.category).label}{a.pinned ? " · Pinned" : ""}</div></div></div></td>
        <td className="p-2">{a.studentName ?? (a.staffName ? `SLIT · ${a.staffName}` : "SLIT")}</td>
        <td className="p-2"><Badge tone={a.status === "live" && !a.hidden ? "success" : "muted"}>{a.hidden ? "hidden" : a.status}</Badge>{a.reports ? <span className="ml-1 text-xs text-red-700">{a.reports} report(s)</span> : null}</td>
        <td className="p-2">{day(a.endsOn)}</td>
        <td className="p-2 text-right"><div className="flex justify-end gap-1">
          {a.status === "live" ? <Button size="sm" variant="ghost" onClick={() => void act(a.id, a.pinned ? "unpin" : "pin")}>{a.pinned ? "Unpin" : "Pin"}</Button> : null}
          {a.status === "live" ? <Button size="sm" variant="ghost" onClick={() => void act(a.id, a.hidden ? "show" : "hide")}>{a.hidden ? "Show" : "Hide"}</Button> : null}
          <Button size="sm" variant="ghost" onClick={() => setOpen(a)}>Open</Button></div></td></tr>)}</tbody></table></div>}</Loadable>
    {open ? <AdPreview id={open.id} onClose={() => { setOpen(null); data.again(); }} /> : null}
  </div>;
}

interface StudentRow { id: string; name: string; number: string | null; state: string; note: string; warnings: number; standing: string; liveAds: number; reports: number }
function StudentsTab() {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const data = useBoardData<StudentRow[]>("board_students_admin", { p_q: search });
  const [act, setAct] = useState<{ s: StudentRow; action: string } | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const go = async () => { setErr(""); try { await board("board_student_action", { p_student: act!.s.id, p_action: act!.action, p_note: note }, true); setAct(null); setNote(""); data.again(); } catch (e) { setErr(messageOf(e)); } };
  return <div className="space-y-3">
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a student by name or number" data-testid="board-students-search" /><Button type="submit" variant="outline">Search</Button></form>
    <p className="text-xs text-foreground-500">Students who used the board show here. Stopping a student stops the board only, never their Skyline login.</p>
    <Loadable q={data} empty={(d) => !d.length} none={<Nothing icon="ri-user-line" title={search ? "No student matches" : "No student has used the board yet"} text={search ? undefined : "A student shows here after their first ad, message or question."} />}>{(rows) => <div className="overflow-x-auto rounded-md border border-background-200 bg-white"><table className="w-full text-sm">
      <thead className="bg-background-50 text-left text-xs text-foreground-500"><tr><th className="p-2">Student</th><th className="p-2">Board</th><th className="p-2">Live ads</th><th className="p-2">Reports</th><th className="p-2" /></tr></thead>
      <tbody>{rows.map((s) => <tr key={s.id} className="border-t border-background-100">
        <td className="p-2 font-medium">{s.name}<div className="text-xs text-foreground-500">{s.number}</div></td>
        <td className="p-2"><Badge tone={s.state === "stopped" ? "accent" : s.state === "warned" ? "warn" : "success"}>{s.state === "ok" ? "Allowed" : s.state === "warned" ? `Warned (${s.warnings})` : "Stopped"}</Badge>
          {s.standing === "left" ? <span className="ml-1 text-xs text-foreground-500">left SLIT</span> : s.standing === "under18" ? <span className="ml-1 text-xs text-foreground-500">under 18</span> : null}</td>
        <td className="p-2">{s.liveAds}</td><td className="p-2">{s.reports}</td>
        <td className="p-2 text-right"><div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setAct({ s, action: "warn" })}>Warn</Button>
          {s.state === "stopped" ? <Button size="sm" variant="ghost" onClick={() => setAct({ s, action: "allow" })}>Allow again</Button> : <Button size="sm" variant="ghost" className="!text-red-700" onClick={() => setAct({ s, action: "stop" })}>Stop</Button>}
        </div></td></tr>)}</tbody></table></div>}</Loadable>
    {act ? <Drawer title={`${act.action === "warn" ? "Warn" : act.action === "stop" ? "Stop" : "Allow again"}: ${act.s.name}`} width="narrow" onClose={() => setAct(null)} testId="board-student-action"
      actions={<Button onClick={() => void go()} disabled={act.action !== "allow" && !note.trim()} data-testid="board-student-go">{act.action === "warn" ? "Send warning" : act.action === "stop" ? "Stop board use" : "Allow again"}</Button>}>
      <div className="space-y-3 py-4 text-sm">
        <p>{act.action === "warn" ? "The student gets an alert on the board with your words." : act.action === "stop" ? "The student can no longer open the board. Their Skyline login keeps working. Their live ads leave the board." : "The student can use the board again."}</p>
        <TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={act.action === "allow" ? "Note (optional)" : "Why? (the student sees this for a warning)"} data-testid="board-student-note" />
        {err ? <p role="alert" className="text-red-700">{err}</p> : null}</div></Drawer> : null}
  </div>;
}
