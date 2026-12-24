// STUDENT-BOARD (owner 2026-12-23): the Student board for SLIT staff. Admins approve, check reports, manage ads, students and settings;
// other staff write SLIT jobs, announcements and discussion replies, which wait for an Admin. One screen with tabs; items open in drawers.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AdminError, AdminLoading, Badge, Button, Card, EmptyState, PageHeader, SectionTabs, TextArea, TextInput } from "@/pages/admin/components/ui";
import { board, categoryOf, day, dayTime, messageOf, priceWords, reasonLabel, useBoardData, useBoardState, type Ad, type News, type Topic } from "@/lib/board";
import { ChatDrawer } from "@/pages/agency/board/Messages";
import { TopicDrawer } from "@/pages/agency/board/Talk";
import { JobsTab, NewsTab, TopicsTab } from "./BoardWriteTabs";
import BoardSettingsTab from "./BoardSettingsTab";

type Tab = "approve" | "ads" | "jobs" | "topics" | "news" | "students" | "settings";
const ADMIN_TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "approve", label: "To approve", icon: "ri-checkbox-multiple-line" },
  { id: "ads", label: "All ads", icon: "ri-price-tag-3-line" },
  { id: "jobs", label: "SLIT jobs", icon: "ri-briefcase-4-line" },
  { id: "topics", label: "Discussions", icon: "ri-discuss-line" },
  { id: "news", label: "Announcements", icon: "ri-megaphone-line" },
  { id: "students", label: "Students", icon: "ri-user-line" },
  { id: "settings", label: "Settings", icon: "ri-settings-3-line" },
];

export default function BoardAdminPage() {
  const state = useBoardState();
  const [params, setParams] = useSearchParams();
  const admin = state?.role === "admin";
  const tabs = admin ? ADMIN_TABS : ADMIN_TABS.filter((t) => t.id === "jobs" || t.id === "topics" || t.id === "news");
  const asked = params.get("tab") as Tab | null;
  const tab = tabs.find((t) => t.id === asked)?.id ?? tabs[0]?.id ?? "approve";
  if (!state) return <AdminLoading />;
  if (!state.role || (!state.on && !admin)) return <Card className="p-6"><EmptyState icon="ri-lock-line" title="Student board" description="The Student board is switched off." /></Card>;
  return <div data-testid="board-admin">
    <PageHeader title="Student board" description={state.on ? "A private notice board for current SLIT students. Nothing goes live without an Admin." : "The board is switched off. Students see nothing. Fill in Settings, then turn it on."} />
    {!state.on ? <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="board-admin-off">The Student board is off. Only Settings works until it is turned on.</p> : null}
    <SectionTabs tabs={tabs.map((t) => t.id === "approve" && state.unread?.toApprove ? { ...t, label: `${t.label} (${state.unread.toApprove})` } : t)} active={tab}
      onChange={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", id); n.delete("open"); return n; })} />
    {!state.on && tab !== "settings" ? <Card className="p-6"><EmptyState icon="ri-toggle-line" title="Switched off" description="Turn the board on in Settings first." /></Card>
      : tab === "approve" ? <ApproveTab />
      : tab === "ads" ? <AdsTab />
      : tab === "jobs" ? <JobsTab admin={admin} />
      : tab === "topics" ? <TopicsTab admin={admin} />
      : tab === "news" ? <NewsTab admin={admin} />
      : tab === "students" ? <StudentsTab />
      : <BoardSettingsTab />}
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------------------------
export function Loadable<T>({ q, empty, children }: { q: { data: T | null; error: unknown; loading: boolean; again: () => void }; empty: (d: T) => boolean; children: (d: T) => ReactNode }) {
  if (q.error) return <AdminError message={messageOf(q.error)} onRetry={q.again} />;
  if (!q.data) return <AdminLoading variant="list" rows={3} />;
  if (empty(q.data)) return <Card className="p-6"><EmptyState icon="ri-inbox-line" title="Nothing here" description="There is nothing to show right now." /></Card>;
  return <>{children(q.data)}</>;
}

export function Words({ hits, unsafe }: { hits?: string[]; unsafe?: boolean }) {
  if (unsafe) return <p className="rounded-md bg-red-50 p-2 text-xs font-semibold text-red-800" data-testid="board-unsafe-flag"><i className="ri-alarm-warning-line" aria-hidden /> Safety words: a student may not be safe. Board Admins were alerted. This check cannot catch everything.</p>;
  if (hits?.length) return <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900" data-testid="board-warning-words"><i className="ri-error-warning-line" aria-hidden /> Warning words: {hits.join(", ")}</p>;
  return null;
}

const REMOVE_WHY = ["Scam or asks for money first", "Not allowed on the board", "Unsafe", "Rude or unkind", "Doing an assessment for someone", "Outside business or employer", "Personal details shown", "Duplicate"];
const FIX_FIELDS: { id: string; label: string }[] = [{ id: "title", label: "Title" }, { id: "details", label: "Details" }, { id: "price", label: "Price" }, { id: "suburb", label: "Suburb" }, { id: "category", label: "Category" }, { id: "photo", label: "Photo" }];

/** Approve, Send back (choose what to change) or Remove (choose why). The first Admin counts; a second sees "Already done". */
export function Decide({ kind, id, sendBack = true, approve = true, keep, checked, onDone }: { kind: string; id: string; sendBack?: boolean; approve?: boolean; keep?: string; checked?: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<"" | "send_back" | "remove">("");
  const [note, setNote] = useState("");
  const [fields, setFields] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async (action: string, n = note) => {
    setBusy(true); setErr("");
    try { await board("board_decide", { p: { kind, id, action, note: n, fields } }, true); setMode(""); setNote(""); onDone(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {approve ? <Button disabled={busy} onClick={() => void go("approve")} data-testid="board-approve">Approve</Button> : null}
      {keep ? <Button variant="outline" disabled={busy} onClick={() => void go("keep")} data-testid="board-keep-item">{keep}</Button> : null}
      {checked ? <Button variant="outline" disabled={busy} onClick={() => void go("checked")} data-testid="board-checked">Mark as checked</Button> : null}
      {sendBack ? <Button variant="outline" disabled={busy} onClick={() => setMode(mode === "send_back" ? "" : "send_back")} data-testid="board-send-back">Send back</Button> : null}
      <Button variant="outline" disabled={busy} className="!text-red-700" onClick={() => setMode(mode === "remove" ? "" : "remove")} data-testid="board-remove">Remove</Button>
    </div>
    {mode === "send_back" ? <div className="space-y-2 rounded-md border border-background-200 p-3">
      {kind === "ad" ? <div className="flex flex-wrap gap-2">{FIX_FIELDS.map((f) => <label key={f.id} className="inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={fields.includes(f.id)}
        onChange={(e) => setFields((p) => e.target.checked ? [...p, f.id] : p.filter((x) => x !== f.id))} />{f.label}</label>)}</div> : null}
      <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should they change?" data-testid="board-send-back-note" />
      <Button disabled={busy || !note.trim()} onClick={() => void go("send_back")} data-testid="board-send-back-go">Send back</Button></div> : null}
    {mode === "remove" ? <div className="space-y-2 rounded-md border border-red-200 p-3">
      <p className="text-sm font-medium">Why is it removed?</p>
      <div className="flex flex-wrap gap-2">{REMOVE_WHY.map((w) => <button key={w} type="button" onClick={() => void go("remove", w)} disabled={busy}
        className="rounded-full border border-red-200 px-3 py-1.5 text-sm text-red-800 hover:bg-red-50" data-testid="board-remove-why">{w}</button>)}</div></div> : null}
    {err ? <p role="alert" className="text-sm text-red-700" data-testid="board-decide-error">{err}</p> : null}
  </div>;
}

function Reports({ list }: { list?: { reason: string; note: string; at: string }[] }) {
  if (!list?.length) return null;
  return <ul className="space-y-1 rounded-md bg-background-50 p-2 text-xs">{list.map((r, i) => <li key={i}><b>{reasonLabel(r.reason)}</b>{r.note ? `: ${r.note}` : ""} <span className="text-foreground-500">· {dayTime(r.at)}</span></li>)}</ul>;
}

function AdBlock({ a }: { a: Ad }) {
  const c = categoryOf(a.category);
  return <div className="space-y-1">
    <div className="flex flex-wrap items-center gap-2 text-xs"><span className="rounded-full px-2 py-0.5 font-semibold" style={{ backgroundColor: c.soft, color: c.ink }}>{c.label}</span>
      <Badge>{a.kind === "job" ? "SLIT job" : a.kind === "need" ? "Looking for" : "Offering"}</Badge><span className="text-foreground-500">{a.studentName ?? a.staffName ?? ""} · ends {day(a.endsOn)}</span></div>
    <p className="font-semibold">{a.title} <span className="font-normal text-foreground-600">{priceWords(a)}{a.suburb ? ` · ${a.suburb}` : ""}</span></p>
    {a.details ? <p className="whitespace-pre-wrap break-words text-sm text-foreground-700">{a.details}</p> : null}
    <Words hits={a.warningHits} unsafe={a.unsafe} />
  </div>;
}

interface Queue { ads: Ad[]; reportedAds: Ad[]; reportedChats: { id: string; adTitle: string; reportedAt: string; unsafe: boolean; reportList: { reason: string; note: string; at: string }[] }[];
  news: News[]; topics: Topic[]; replies: { id: string; topicId: string; question: string; body: string; status: string; at: string; who: string; warningHits: string[]; unsafe: boolean; reportList: { reason: string; note: string; at: string }[] }[] }

function ApproveTab() {
  const q = useBoardData<Queue>("board_queue", {});
  const [sub, setSub] = useState("ads");
  const [chat, setChat] = useState<string | null>(null);
  const [topic, setTopic] = useState<string | null>(null);
  const d = q.data;
  const subs = [
    { id: "ads", label: `New ads (${d?.ads.length ?? 0})` }, { id: "reportedAds", label: `Reported ads (${d?.reportedAds.length ?? 0})` },
    { id: "chats", label: `Reported chats (${d?.reportedChats.length ?? 0})` }, { id: "news", label: `Announcements (${d?.news.length ?? 0})` },
    { id: "topics", label: `Discussions (${(d?.topics.length ?? 0) + (d?.replies.length ?? 0)})` },
  ];
  return <div>
    <SectionTabs tabs={subs} active={sub} onChange={setSub} />
    <Loadable q={q} empty={() => false}>{(data) => <div className="space-y-3">
      {sub === "ads" ? (data.ads.length ? data.ads.map((a) => <Card key={a.id} className={`space-y-3 p-4 ${a.unsafe ? "border-red-300" : ""}`}><AdBlock a={a} /><Decide kind="ad" id={a.id} onDone={q.again} /></Card>) : <Nothing />) : null}
      {sub === "reportedAds" ? (data.reportedAds.length ? data.reportedAds.map((a) => <Card key={a.id} className="space-y-3 p-4"><AdBlock a={a} />
        {a.hidden ? <p className="text-xs font-semibold text-amber-800">Hidden: two students reported it.</p> : null}<Reports list={a.reportList} />
        <Decide kind="ad" id={a.id} approve={false} sendBack={false} keep="Keep it (close the reports)" onDone={q.again} /></Card>) : <Nothing />) : null}
      {sub === "chats" ? (data.reportedChats.length ? data.reportedChats.map((c) => <Card key={c.id} className={`space-y-3 p-4 ${c.unsafe ? "border-red-300" : ""}`}>
        <p className="font-semibold">Chat about: {c.adTitle}</p><p className="text-xs text-foreground-500">Reported {dayTime(c.reportedAt)}</p>
        {c.unsafe ? <Words unsafe /> : null}<Reports list={c.reportList} />
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setChat(c.id)} data-testid="board-open-chat">Open the chat (recorded)</Button>
          <ChatChecked id={c.id} onDone={q.again} /></div></Card>) : <Nothing />) : null}
      {sub === "news" ? (data.news.length ? data.news.map((n) => <Card key={n.id} className="space-y-3 p-4"><p className="text-xs text-foreground-500">{n.kind} · by {n.by} · from {dayTime(n.startsAt)} to {day(n.endsOn)} · {n.audience === "course" ? n.courseName : n.audience === "new" ? "New students" : "All students"}</p>
        <p className="font-semibold">{n.heading}</p><p className="whitespace-pre-wrap text-sm">{n.message}</p><Decide kind="news" id={n.id} onDone={q.again} /></Card>) : <Nothing />) : null}
      {sub === "topics" ? (data.topics.length || data.replies.length ? <>
        {data.topics.map((t) => <Card key={t.id} className={`space-y-3 p-4 ${t.unsafe ? "border-red-300" : ""}`}><p className="text-xs text-foreground-500">Discussion · {t.who} · {t.status === "waiting" ? "new" : "reported"}</p>
          <p className="font-semibold">{t.question}</p>{t.details ? <p className="whitespace-pre-wrap text-sm">{t.details}</p> : null}<Words hits={t.warningHits} unsafe={t.unsafe} /><Reports list={t.reportList} />
          <Decide kind="topic" id={t.id} approve={t.status === "waiting"} sendBack={t.status === "waiting"} keep={t.status !== "waiting" ? "Keep it (close the reports)" : undefined} onDone={q.again} />
          <Button variant="ghost" size="sm" onClick={() => setTopic(t.id)}>Open the discussion</Button></Card>)}
        {data.replies.map((r) => <Card key={r.id} className={`space-y-3 p-4 ${r.unsafe ? "border-red-300" : ""}`}><p className="text-xs text-foreground-500">Reply by {r.who} on “{r.question}” · {r.status === "waiting" ? "waiting" : "reported"}</p>
          <p className="whitespace-pre-wrap text-sm">{r.body}</p><Words hits={r.warningHits} unsafe={r.unsafe} /><Reports list={r.reportList} />
          <Decide kind="reply" id={r.id} sendBack={false} approve={r.status === "waiting"} keep={r.status !== "waiting" ? "Keep it (close the reports)" : undefined} onDone={q.again} /></Card>)}
      </> : <Nothing />) : null}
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

const Nothing = () => <Card className="p-6"><EmptyState icon="ri-check-double-line" title="All done" description="Nothing is waiting here." /></Card>;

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
    <Loadable q={data} empty={(d) => !d.length}>{(ads) => <div className="overflow-x-auto rounded-md border border-background-200 bg-white"><table className="w-full text-sm">
      <thead className="bg-background-50 text-left text-xs text-foreground-500"><tr><th className="p-2">Ad</th><th className="p-2">By</th><th className="p-2">Status</th><th className="p-2">Ends</th><th className="p-2" /></tr></thead>
      <tbody>{ads.map((a) => <tr key={a.id} className="border-t border-background-100">
        <td className="p-2"><button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => setOpen(a)}>{a.pinned ? "📌 " : ""}{a.title}</button><div className="text-xs text-foreground-500">{categoryOf(a.category).label}</div></td>
        <td className="p-2">{a.studentName ?? a.staffName ?? ""}</td>
        <td className="p-2"><Badge tone={a.status === "live" && !a.hidden ? "success" : "muted"}>{a.hidden ? "hidden" : a.status}</Badge>{a.reports ? <span className="ml-1 text-xs text-red-700">{a.reports} report(s)</span> : null}</td>
        <td className="p-2">{day(a.endsOn)}</td>
        <td className="p-2 text-right"><div className="flex justify-end gap-1">
          {a.status === "live" ? <Button size="sm" variant="ghost" onClick={() => void act(a.id, a.pinned ? "unpin" : "pin")}>{a.pinned ? "Unpin" : "Pin"}</Button> : null}
          {a.status === "live" ? <Button size="sm" variant="ghost" onClick={() => void act(a.id, a.hidden ? "show" : "hide")}>{a.hidden ? "Show" : "Hide"}</Button> : null}
          <Button size="sm" variant="ghost" onClick={() => setOpen(a)}>Open</Button></div></td></tr>)}</tbody></table></div>}</Loadable>
    {open ? <AdAdminDrawer id={open.id} onClose={() => { setOpen(null); data.again(); }} /> : null}
  </div>;
}

function AdAdminDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useBoardData<Ad>("board_ad", { p_id: id });
  return <Drawer title={q.data?.title ?? "Ad"} onClose={onClose} width="narrow" testId="board-admin-ad">
    <div className="space-y-4 py-4"><Loadable q={q} empty={() => false}>{(a) => <>
      <AdBlock a={a} />
      <p className="text-sm">Status: <b>{a.hidden ? "hidden" : a.status}</b>{a.removedReason ? ` (${a.removedReason})` : ""}</p>
      {a.status !== "removed" && a.status !== "deleted" ? <Decide kind="ad" id={a.id} approve={a.status === "waiting"} sendBack={a.kind !== "job" && (a.status === "waiting" || a.status === "live")} onDone={q.again} /> : null}
      <div><h3 className="mb-1 text-sm font-semibold">History</h3>
        {a.history?.length ? <ul className="space-y-1 text-xs">{a.history.map((h, i) => <li key={i}>{dayTime(h.at)} · <b>{h.action.replace(/_/g, " ")}</b>{h.by ? ` by ${h.by}` : ""}{h.note ? `: ${h.note}` : ""}</li>)}</ul> : <p className="text-xs text-foreground-500">No history yet.</p>}</div>
    </>}</Loadable></div></Drawer>;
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
    <Loadable q={data} empty={(d) => !d.length}>{(rows) => <div className="overflow-x-auto rounded-md border border-background-200 bg-white"><table className="w-full text-sm">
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
