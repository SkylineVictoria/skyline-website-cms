// STUDENT-BOARD (owner 2026-12-23): staff tabs of the Student board that write: SLIT jobs, Discussions and Announcements.
// An Admin's job or announcement goes live when posted; other staff's wait for an Admin.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText, rtoZone } from "@/lib/brandText";
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Badge, Button, Card, EmptyState, Field, SectionTabs, Select, TextArea, TextInput, Toggle } from "@/pages/admin/components/ui";
import { board, categoryOf, day, dayTime, JOB_NOTICE, messageOf, newKey, NEWS_KINDS, newsKind, priceWords, topicOf, useBoardData, type Ad, type News, type Topic } from "@/lib/board";
import { ChatDrawer } from "@/pages/agency/board/Messages";
import { TopicDrawer } from "@/pages/agency/board/Talk";
import { CategoryIcon, Photo } from "@/pages/agency/board/parts";
import { Decide, Loadable } from "./shared";
import StaffAdDrawer from "./StaffAdDrawer";
import { adForm, type AdForm, type JobForm, type NewsForm } from "./forms";

// ---------------------------------------------------------------------------------------------------------------------------------
// SLIT posts: the jobs and ads SLIT put on the board, with the students who are interested
// ---------------------------------------------------------------------------------------------------------------------------------
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
const POST_STATUS: Record<string, string> = { live: "On the board", waiting: "Waiting for an Admin", sent_back: "Sent back", removed: "Removed", gone: "Closed" };
const NEWS_STATE: Record<string, string> = { showing: "Showing now", later: "Starts later", ended: "Ended", waiting: "Waiting for an Admin", sent_back: "Sent back", removed: "Taken down" };

/** An empty section says what belongs there and offers the one thing to do next. */
export function Nothing({ icon, title, text, action, onClick }: { icon: string; title: string; text?: string; action?: string; onClick?: () => void }) {
  return <Card className="pb-8"><div className="[&>div]:pb-5"><EmptyState icon={icon} title={title} description={text} /></div>
    {action ? <div className="text-center"><Button icon="ri-add-line" onClick={onClick} data-testid="board-empty-action">{action}</Button></div> : null}</Card>;
}


export function JobsTab({ admin, onPost }: { admin: boolean; onPost: () => void }) {
  const q = useBoardData<Ad[]>("board_jobs_admin", {});
  const [form, setForm] = useState<JobForm | null>(null);
  const [ad, setAd] = useState<AdForm | null>(null);
  const [chat, setChat] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); q.again(); } catch (e) { setErr(messageOf(e)); } };
  return <div className="space-y-3">
    {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    <Loadable q={q} empty={(d) => !d.length} none={<Nothing icon="ri-briefcase-4-line" title={brandText("SLIT has not posted a job or ad yet")} text="Student jobs, spare books, events and found items show here, with the students who are interested." action="Post to the board" onClick={onPost} />}>{(jobs) => <div className="space-y-3">{jobs.map((j) => <Card key={j.id} className="space-y-3 p-4">
      <div className="flex gap-3">{j.photo ? <Photo path={j.photo} alt="" className="h-16 w-16 shrink-0 rounded-xl" /> : <CategoryIcon id={j.category} size="h-16 w-16" />}<div className="min-w-0 space-y-1">
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{j.title}</p><Badge>{j.kind === "job" ? "Job" : categoryOf(j.category).label}</Badge><Badge tone={j.status === "live" && !j.ended ? "success" : "muted"}>{j.ended ? "Ended" : POST_STATUS[j.status ?? ""] ?? j.status}</Badge>
        <span className="text-xs text-foreground-500">until {day(j.endsOn)} · by {j.staffName ?? brandText("SLIT")}</span></div>
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      <p className="text-sm text-foreground-700">{(j.kind === "job" ? [j.extra.daysHours, j.extra.pay, j.extra.place] : [j.kind === "need" ? "Looking for" : "Offering", priceWords(j), j.suburb]).filter(Boolean).join(" · ")}</p></div></div>
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      {j.status === "sent_back" && j.sendBackNote ? <p className="rounded-md bg-orange-50 p-2 text-xs text-orange-900">Sent back: {j.sendBackNote}</p> : null}
      {j.status === "waiting" && admin ? <Decide kind="ad" id={j.id} sendBack={false} onDone={q.again} /> : null}
      <div><p className="text-sm font-medium">Interested students ({j.interestedList?.length ?? 0})</p>
        {j.interestedList?.length ? <ul className="mt-1 divide-y divide-background-100 rounded-md border border-background-200">{j.interestedList.map((s) => <li key={s.studentId} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
          <span>{s.name} <span className="text-xs text-foreground-500">· {dayTime(s.at)}</span>{s.replied ? <span className="ml-2 rounded-full bg-primary-100 px-2 py-0.5 text-xs font-semibold text-primary-800">Answered you</span> : null}</span>
          {s.chatId ? <Button size="sm" variant="outline" onClick={() => setChat(s.chatId)}>Open chat</Button>
            : j.canEdit ? <Button size="sm" onClick={() => void run(async () => { const r = await board<{ chatId: string }>("board_job_invite", { p_ad: j.id, p_student: s.studentId }, true); if (r?.chatId) setChat(r.chatId); })} data-testid="board-job-invite">Invite to talk</Button> : null}
        </li>)}</ul> : <p className="text-xs text-foreground-500">Nobody yet.</p>}</div>
      {j.canEdit && !j.ended && j.status !== "gone" && j.status !== "removed" ? <div className="flex gap-2">
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Button size="sm" variant="outline" data-testid="board-post-edit" onClick={() => j.kind !== "job" ? setAd(adForm(j)) : setForm({ id: j.id, title: j.title, details: j.details, daysHours: String(j.extra.daysHours ?? ""), pay: String(j.extra.pay ?? ""), place: String(j.extra.place ?? ""), days: j.showDays ?? 30, key: newKey() })}>Edit</Button>
        <Button size="sm" variant="outline" className="!text-red-700" onClick={() => void run(() => board("board_job_close", { p_ad: j.id }, true))} data-testid="board-job-close">Close it</Button></div> : null}
    </Card>)}</div>}</Loadable>
    {form ? <JobDrawer value={form} admin={admin} onClose={() => setForm(null)} onSaved={() => { setForm(null); q.again(); }} /> : null}
    {ad ? <StaffAdDrawer value={ad} admin={admin} onClose={() => setAd(null)} onSaved={() => { setAd(null); q.again(); }} /> : null}
    {chat ? <ChatDrawer id={chat} staffView onClose={() => { setChat(null); q.again(); }} /> : null}
  </div>;
}

export function JobDrawer({ value, admin, onClose, onSaved }: { value: JobForm; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try { await board("board_job_save", { p: { id: f.id, title: f.title, details: f.details, daysHours: f.daysHours, pay: f.pay, place: f.place, days: f.days, clientKey: f.key } }, true); onSaved(); }
    catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  return <Drawer title={f.id ? brandText("Edit SLIT job") : brandText("New SLIT job")} width="narrow" onClose={onClose} testId="board-job-drawer"
    actions={<Button disabled={busy} onClick={() => void save()} data-testid="board-job-save">{busy ? "Saving…" : admin ? "Post" : "Send for approval"}</Button>}>
    <div className="space-y-3 py-4">
      <Field label="Job name" required><TextInput value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="board-job-title" /></Field>
      <Field label="Days and hours" required><TextInput value={f.daysHours} maxLength={200} onChange={(e) => setF({ ...f, daysHours: e.target.value })} data-testid="board-job-hours" /></Field>
      <Field label="Pay" required><TextInput value={f.pay} maxLength={100} onChange={(e) => setF({ ...f, pay: e.target.value })} data-testid="board-job-pay" /></Field>
      <Field label="Place" required><TextInput value={f.place} maxLength={120} onChange={(e) => setF({ ...f, place: e.target.value })} data-testid="board-job-place" /></Field>
      <Field label="What they will do" required><TextArea rows={4} value={f.details} maxLength={2000} onChange={(e) => setF({ ...f, details: e.target.value })} data-testid="board-job-details" /></Field>
      <Field label="Show it for (days, 1 to 30)"><TextInput type="number" min={1} max={30} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} /></Field>
      <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">Every job shows: “{JOB_NOTICE}”</p>
      {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    </div></Drawer>;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Discussions
// ---------------------------------------------------------------------------------------------------------------------------------
export function TopicsTab({ admin, onPost }: { admin: boolean; onPost: () => void }) {
  const [state, setState] = useState("open");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const data = useBoardData<Topic[]>("board_topics_admin", { p: { state, q: search } });
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const act = async (id: string, action: string) => { setErr(""); try { await board("board_topic_admin_action", { p_id: id, p_action: action }, true); data.again(); } catch (e) { setErr(messageOf(e)); } };
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search discussions" /><Button type="submit" variant="outline">Search</Button></form></div>
    <SectionTabs tabs={[{ id: "open", label: "Open" }, { id: "waiting", label: "Waiting" }, { id: "closed", label: "Closed" }, { id: "guide", label: "Guides" }, { id: "removed", label: "Removed" }]} active={state} onChange={setState} />
    {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    <Loadable q={data} empty={(d) => !d.length} none={state === "open" && !search ? <Nothing icon="ri-discuss-line" title="No open discussions" text="Ask students something, such as the best way to get to campus." action="Start a discussion" onClick={onPost} /> : <Nothing icon="ri-discuss-line" title={search ? "No discussion matches" : "None here"} />}>{(rows) => <div className="space-y-2">{rows.map((t) => <Card key={t.id} className="p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs"><Badge>{topicOf(t.topic).label}</Badge>{t.pinned ? <Badge tone="primary">Pinned</Badge> : null}{t.guide ? <Badge tone="success">Guide</Badge> : null}
        {t.reports ? <span className="text-red-700">{t.reports} report(s)</span> : null}<span className="text-foreground-500">{t.who} · {t.replies} replies · {dayTime(t.lastAt)}</span></div>
      <button type="button" className="mt-1 text-left font-semibold text-primary-700 hover:underline" onClick={() => setOpen(t.id)}>{t.question}</button>
      {admin && t.status !== "removed" && t.status !== "deleted" && t.status !== "waiting" ? <div className="mt-2 flex flex-wrap gap-1">
        <Button size="sm" variant="ghost" onClick={() => void act(t.id, t.pinned ? "unpin" : "pin")}>{t.pinned ? "Unpin" : "Pin"}</Button>
        {t.open ? <Button size="sm" variant="ghost" onClick={() => void act(t.id, "close")}>Close</Button> : <Button size="sm" variant="ghost" onClick={() => void act(t.id, "open")}>Open again</Button>}
        <Button size="sm" variant="ghost" onClick={() => void act(t.id, t.guide ? "unguide" : "guide")}>{t.guide ? "Not a guide" : "Keep as a guide"}</Button>
        <Button size="sm" variant="ghost" className="!text-red-700" onClick={() => void board("board_decide", { p: { kind: "topic", id: t.id, action: "remove", note: brandText("Removed by SLIT") } }, true).then(data.again).catch((e) => setErr(messageOf(e)))}>Remove</Button>
      </div> : null}
      {admin && t.status === "waiting" ? <div className="mt-2"><Decide kind="topic" id={t.id} onDone={data.again} /></div> : null}
    </Card>)}</div>}</Loadable>
    {open ? <TopicDrawer id={open} staff={{ admin }} onClose={() => { setOpen(null); data.again(); }} /> : null}
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------------------------------------------------------------

export function NewsTab({ admin, onPost }: { admin: boolean; onPost: () => void }) {
  const q = useBoardData<News[]>("board_news_admin", {});
  const [form, setForm] = useState<NewsForm | null>(null);
  const [err, setErr] = useState("");
  return <div className="space-y-3">
    {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    <Loadable q={q} empty={(d) => !d.length} none={<Nothing icon="ri-megaphone-line" title="No announcements yet" text="News and events for all students, one course or new students." action="Write an announcement" onClick={onPost} />}>{(rows) => <div className="space-y-2">{rows.map((n) => { const k = newsKind(n.kind); return <Card key={n.id} className="space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2 py-0.5 font-semibold ${k.chip}`}>{k.label}</span><Badge tone={n.state === "showing" ? "success" : "muted"}>{NEWS_STATE[n.state ?? ""] ?? n.state}</Badge>
        {n.pinned ? <Badge tone="primary">Top</Badge> : null}<span className="text-foreground-500">{dayTime(n.startsAt)} to {day(n.endsOn)} · {n.audience === "course" ? n.courseName : n.audience === "new" ? "New students" : "All students"} · by {n.by}</span></div>
      <p className="font-semibold">{n.heading}</p><p className="whitespace-pre-wrap text-sm">{n.message}</p>
      <p className="text-xs text-foreground-600">Read by {n.reads ?? 0}{n.kind === "event" ? ` · coming: ${typeof n.coming === "number" ? n.coming : 0}` : ""}</p>
      {n.status === "sent_back" && n.sendBackNote ? <p className="rounded-md bg-orange-50 p-2 text-xs text-orange-900">Sent back: {n.sendBackNote}</p> : null}
      {n.status === "waiting" && admin && !n.mine ? <Decide kind="news" id={n.id} onDone={q.again} /> : null}
      {n.status !== "removed" ? <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => { const local = new Date(n.startsAt); const mel = new Intl.DateTimeFormat("sv-SE", { timeZone: rtoZone(), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(local).replace(" ", "T");
          setForm({ id: n.id, kind: n.kind, heading: n.heading, message: n.message, audience: n.audience ?? "all", courseId: n.courseId ?? "", when: "later", startsAt: mel, days: 14, pinned: n.pinned, phoneAlert: Boolean(n.phoneAlert), slitOffer: n.kind === "offer", key: newKey() }); }}>Edit</Button>
        <Button size="sm" variant="outline" className="!text-red-700" onClick={() => void board("board_news_take_down", { p_id: n.id }, true).then(q.again).catch((e) => setErr(messageOf(e)))} data-testid="board-news-take-down">Take down</Button></div> : null}
    </Card>; })}</div>}</Loadable>
    {form ? <NewsDrawer value={form} admin={admin} onClose={() => setForm(null)} onSaved={() => { setForm(null); q.again(); }} /> : null}
  </div>;
}

export function NewsDrawer({ value, admin, onClose, onSaved }: { value: NewsForm; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(value);
  const courses = useBoardData<{ id: string; name: string }[]>("board_courses", {});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try {
      await board("board_news_save", { p: { id: f.id, kind: f.kind, heading: f.heading, message: f.message, audience: f.audience, courseId: f.audience === "course" ? f.courseId : null,
        startsAt: f.when === "later" ? f.startsAt : "", days: f.days, pinned: f.pinned, phoneAlert: f.phoneAlert, slitOffer: f.slitOffer, clientKey: f.key } }, true);
      onSaved();
    } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  const k = newsKind(f.kind);
  return <Drawer title={`${f.id ? "Edit" : "New"} ${value.kind === "event" ? "event" : "announcement"}`} onClose={onClose} testId="board-news-drawer"
    actions={<Button disabled={busy} onClick={() => void save()} data-testid="board-news-save">{busy ? "Saving…" : admin ? "Publish" : "Send for approval"}</Button>}>
    <div className="grid gap-6 py-4 lg:grid-cols-2">
      <div className="space-y-3">
        <Field label="Type"><div className="flex flex-wrap gap-2">{NEWS_KINDS.map((x) => <button key={x.id} type="button" onClick={() => setF({ ...f, kind: x.id })}
          className={`rounded-full border px-3 py-1.5 text-sm ${f.kind === x.id ? "border-primary-500 bg-primary-50 font-semibold" : "border-background-300"}`}>{x.label}</button>)}</div></Field>
        {f.kind === "offer" ? <label className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-sm"><input type="checkbox" checked={f.slitOffer} onChange={(e) => setF({ ...f, slitOffer: e.target.checked })} />{brandText("This offer is from SLIT itself (never an outside business).")}</label> : null}
        <Field label="Heading" required><TextInput value={f.heading} maxLength={100} onChange={(e) => setF({ ...f, heading: e.target.value })} data-testid="board-news-heading" /></Field>
        <Field label="Message" required><TextArea rows={5} value={f.message} maxLength={3000} onChange={(e) => setF({ ...f, message: e.target.value })} data-testid="board-news-message" /></Field>
        <Field label="Who sees it"><Select value={f.audience} onChange={(e) => setF({ ...f, audience: (e.target as HTMLSelectElement).value })}>
          <option value="all">All current students</option><option value="course">Students of one course</option><option value="new">New students</option></Select></Field>
        {f.audience === "course" ? <Field label="Course"><Select value={f.courseId} onChange={(e) => setF({ ...f, courseId: (e.target as HTMLSelectElement).value })}>
          <option value="">Choose a course</option>{courses.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field> : null}
        <Field label="When"><div className="flex gap-2">{(["now", "later"] as const).map((w) => <button key={w} type="button" onClick={() => setF({ ...f, when: w })}
          className={`rounded-full border px-3 py-1.5 text-sm ${f.when === w ? "border-primary-500 bg-primary-50 font-semibold" : "border-background-300"}`}>{w === "now" ? "Now" : "At a chosen time"}</button>)}</div></Field>
        {f.when === "later" ? <Field label={brandText("Start (Melbourne time)")}><TextInput type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} data-testid="board-news-start" /></Field> : null}
        <Field label="Show it for (days, 1 to 90)"><TextInput type="number" min={1} max={90} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} /></Field>
        <Toggle checked={f.pinned} onChange={(v: boolean) => setF({ ...f, pinned: v })} label="Keep at the top" />
        <Toggle checked={f.phoneAlert} onChange={(v: boolean) => setF({ ...f, phoneAlert: v })} label="Phone alert" />
        {f.phoneAlert ? <p className="text-xs text-foreground-600" data-testid="board-news-phone-note">{brandText("Phone alerts are not available in Skyline yet. Students see it inside Skyline only (on the board and in News).")}</p> : null}
        {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
      </div>
      <div><p className="mb-2 text-sm font-medium">Live preview (phone)</p>
        <div className="mx-auto max-w-[360px] rounded-[28px] border-8 border-[#23282D] bg-white p-4" data-testid="board-news-preview">
          <div className="flex items-center gap-2 text-xs"><span className={`rounded-full px-2 py-0.5 font-semibold ${k.chip}`}>{k.label}</span>{f.pinned ? <span className="rounded-full bg-[#23282D] px-2 py-0.5 font-semibold text-white">Top</span> : null}</div>
          <p className="mt-2 font-heading text-lg font-bold text-[#23282D]">{f.heading || "Heading"}</p>
          <p className="mt-1 whitespace-pre-wrap text-[15px]">{f.message || "Your message shows here."}</p>
          <div className="mt-3"><span className="inline-flex min-h-[44px] items-center rounded-xl bg-[#FDECDC] px-4 font-semibold text-[#9A4A06]">{f.kind === "event" ? "I am coming" : "I have read it"}</span></div>
        </div></div>
    </div></Drawer>;
}
