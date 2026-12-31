// INDUCTIONS-PAGE (owner 2026-12-18): LMS › Inductions. Every induction session. A row opens the session in a drawer over
// this screen (?open=<session>). Running sessions, the QR flow and creating sessions stay in Students › Induction (in person only).
// INDUCTION-MOVE (owner 2026-12-21): the list is grouped Today / Upcoming / Past with search, a date range and "attended / expected" per row;
// the drawer has the status, date and time on one line, who created it, a ⋯ menu (Edit session: only before it starts and while no student
// has completed it; Delete session: only while it has no students), tiles Expected / Attended / Did not join, and each student with Change
// date (moves the student, never the session), View induction PDF and Open student. All times are Melbourne time, 12-hour.
// INDUCTION-SESSIONS-PAGE (owner 2026-12-21): the sessions are read a page at a time (induction_sessions_page): Today and Upcoming in full,
// Past 25 at a time with Load more; search and the date range run in the database, so any session can be found.
// INDUCTION-STUDENTS-TAB (owner 2026-12-21): two tabs, Sessions (this list, unchanged) and Students (everyone Awaiting induction, with
// Remind), each with its count; the tab is kept in the address (?tab=students).
// rule-policy: technical inductions-page 2026-12-21 owner (INDUCTION-MOVE): layout and wording only; every rule is checked by the database.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { auDate, inductionSessionLive, inductionSessionsPage, type SessionsPageRow } from "@/lib/induction";
import { creatorLabel, dateTimeOf, hhmmOf, isoDay, sessionName, time12 } from "@/lib/inductionSession";
import { deleteInductionSession, type MemberState, type SessionCounts } from "@/lib/inductionMove";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import InductionDatesSection from "@/components/shared/induction/InductionDatesSection";
import ChangeInductionDate from "@/components/shared/induction/ChangeInductionDate";
import InductionSetupChecklist from "@/components/shared/induction/InductionSetupChecklist";
import { useToast } from "@/pages/admin/components/toastContext";
import InductionStudentsTab from "./InductionStudentsTab";
import { institutionToday } from "@/lib/timeZone";

type ListSession = Omit<SessionsPageRow, keyof SessionCounts> & Partial<SessionCounts>;
const PAGE = 25;
interface ListState { current: ListSession[]; past: ListSession[]; more: boolean; total: number; today: string }
type Status = "scheduled" | "running" | "finished";
const statusOf = (s: { planned?: boolean; open: boolean }): Status => (s.planned ? "scheduled" : s.open ? "running" : "finished");
const STATUS: Record<Status, { label: string; cls: string; icon: string }> = {
  scheduled: { label: "Scheduled", cls: "bg-secondary-100 text-secondary-900", icon: "ri-calendar-schedule-line" },
  running: { label: "Running", cls: "bg-primary-100 text-primary-800", icon: "ri-record-circle-line" },
  finished: { label: "Finished", cls: "bg-background-200 text-foreground-700", icon: "ri-checkbox-circle-line" },
};
const STATE: Record<MemberState, { label: string; cls: string }> = {
  attended: { label: "Attended", cls: "bg-primary-100 text-primary-800" },
  scanned: { label: "Joined, not signed yet", cls: "bg-secondary-100 text-secondary-900" },
  signed: { label: "Signed, waiting for confirmation", cls: "bg-accent-100 text-accent-900" },
  not_present: { label: "Marked not present", cls: "bg-red-50 text-red-700" },
  did_not_join: { label: "Expected, did not join", cls: "bg-background-200 text-foreground-700" },
  expected: { label: "Expected", cls: "bg-secondary-50 text-secondary-800" },
};
const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
const BTN = "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const PILL = "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold";
const initials = (name: string | null) => (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

function StatusPill({ s }: { s: { planned?: boolean; open: boolean; backdated?: boolean } }) {
  const st = STATUS[statusOf(s)];
  return <span className="inline-flex flex-wrap items-center gap-1">
    <span className={`${PILL} ${st.cls}`} data-testid="induction-status-pill"><i className={st.icon} aria-hidden="true" />{st.label}</span>
    {s.backdated ? <span className={`${PILL} bg-accent-50 text-accent-900`} title="Made for a past date when a student's induction date was corrected">Backdated</span> : null}
  </span>;
}

export default function InductionsPage() {
  const [list, setList] = useState<ListState | null>(null);
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [needle, setNeedle] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [more, setMore] = useState(false);
  const [extra, setExtra] = useState<ListSession | null>(null);
  const openId = params.get("open");
  const tab = params.get("tab") === "students" ? "students" : "sessions";
  const [studentCount, setStudentCount] = useState<number | null>(null);
  const setTab = (next: "sessions" | "students") => setParams((p) => { const n = new URLSearchParams(p); if (next === "students") n.set("tab", "students"); else n.delete("tab"); n.delete("open"); return n; });
  useEffect(() => { const h = window.setTimeout(() => setNeedle(q.trim()), 300); return () => window.clearTimeout(h); }, [q]);
  const filters = useMemo(() => ({ q: needle, from, to }), [needle, from, to]);
  const shownPast = useRef(PAGE);
  const ask = useRef(0);
  // a new search starts from the first page; a data change reads again the rows already shown (no jump back to page one)
  const load = useCallback(async (keep: boolean) => {
    const n = ++ask.current;
    try {
      const [c, p] = await Promise.all([inductionSessionsPage({ scope: "current", ...filters, limit: 200 }),
        inductionSessionsPage({ scope: "past", ...filters, limit: keep ? Math.min(Math.max(shownPast.current, PAGE), 200) : PAGE })]);
      if (n !== ask.current) return;
      if (!keep) shownPast.current = PAGE;
      setList({ current: c.sessions, past: p.sessions, more: p.more, total: p.total ?? p.sessions.length, today: c.today }); setError("");
    } catch (e) { if (n === ask.current) setError(errorText(e)); }
  }, [filters]);
  useEffect(() => { void load(false); }, [load]);
  useDataChanged(useCallback(() => load(true), [load]));
  const loadMore = async () => {
    const last = list?.past[list.past.length - 1];
    if (!last) return;
    setMore(true);
    const n = ask.current;
    try {
      const p = await inductionSessionsPage({ scope: "past", ...filters, after: { startsAt: last.startsAt, id: last.id }, limit: PAGE });
      if (n !== ask.current) return;
      setList((l) => l ? { ...l, past: [...l.past, ...p.sessions.filter((s) => !l.past.some((x) => x.id === s.id))], more: p.more, total: p.total ?? l.total } : l);
      shownPast.current += p.sessions.length;
    } catch (e) { setError(errorText(e)); } finally { setMore(false); }
  };
  const open = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; });
  const listed = useMemo(() => [...(list?.current ?? []), ...(list?.past ?? [])], [list]);
  const inList = listed.find((s) => s.id === openId) ?? null;
  // a session opened by its address that is not on the pages read yet (an older one) is read on its own
  useEffect(() => {
    if (!openId || inList) { setExtra(null); return; }
    let live = true;
    inductionSessionLive(openId).then((d) => { if (live) setExtra(d.session as unknown as ListSession); }, (e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [openId, inList]);
  const current = inList ?? (extra?.id === openId ? extra : null);
  const today = list?.today ?? "";
  const groups: { key: string; title: string; rows: ListSession[]; count: number }[] = [
    { key: "today", title: "Today", rows: (list?.current ?? []).filter((s) => s.day === today), count: 0 },
    { key: "upcoming", title: "Upcoming", rows: (list?.current ?? []).filter((s) => s.day > today), count: 0 },
    { key: "past", title: "Past", rows: list?.past ?? [], count: list?.total ?? 0 },
  ].map((g) => ({ ...g, count: g.key === "past" ? g.count : g.rows.length }));
  const filtered = Boolean(q.trim() || from || to);
  const nothing = !!list && !listed.length;

  return <div className="space-y-5" data-testid="inductions-page">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="font-heading text-xl font-semibold text-foreground-950">Inductions</h1>
        <p className="text-sm text-foreground-600">{brandText("Induction sessions held on campus and the students waiting for one. Times are Melbourne time.")}</p></div>
      <Link to="/admin/inductions" className={`${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} data-testid="inductions-run">
        <i className="ri-qr-code-line" aria-hidden="true" />Run or create a session</Link>
    </div>
    <div className="flex gap-1 border-b border-background-200" role="tablist" aria-label="Inductions">
      {([["sessions", "Sessions", list ? list.current.length + list.total : null], ["students", "Students", studentCount]] as const).map(([id, label, n]) =>
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-testid={`inductions-tab-${id}`}
          className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold ${tab === id ? "border-primary-600 text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>
          {label}<span className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${tab === id ? "bg-primary-100 text-primary-800" : "bg-background-200 text-foreground-700"}`}>{n ?? "–"}</span></button>)}
    </div>
    {tab === "students" ? <InductionStudentsTab onCount={setStudentCount} /> : <>
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-background-200 bg-white p-3">
      <div className="relative min-w-[14rem] flex-1">
        <i className="ri-search-line pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sessions" aria-label="Search sessions"
          className="w-full rounded-lg border border-background-300 bg-white py-1.5 pl-8 pr-2 text-sm" data-testid="inductions-search" />
      </div>
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="inductions-from">From</label>
        <DatePicker id="inductions-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-background-300 px-2 py-1.5 text-sm" data-testid="inductions-from" /></div>
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="inductions-to">To</label>
        <DatePicker id="inductions-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-background-300 px-2 py-1.5 text-sm" data-testid="inductions-to" /></div>
      {filtered ? <button type="button" className="pb-1.5 text-sm font-semibold text-primary-700 hover:underline" onClick={() => { setQ(""); setFrom(""); setTo(""); }}>Clear</button> : null}
    </div>
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    {!list && !error ? <div className="space-y-2" aria-busy="true" data-testid="inductions-loading">{[0, 1, 2, 3].map((n) => <div key={n} className="h-16 animate-pulse rounded-xl bg-background-100" />)}</div> : null}
    {nothing ? <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-background-300 bg-white px-4 py-12 text-center" data-testid="inductions-empty">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-2xl text-primary-600"><i className="ri-group-line" aria-hidden="true" /></span>
      <p className="font-semibold text-foreground-900">{filtered ? "No sessions match" : "No induction sessions yet"}</p>
      <p className="max-w-sm text-sm text-foreground-600">{filtered ? "Try another search or date range." : "Create a session from Run or create a session, then tick the students Awaiting induction."}</p>
    </div> : null}
    {list ? groups.filter((g) => g.rows.length).map((g) => <section key={g.key} data-testid={`inductions-group-${g.key}`}>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">{g.title} <span className="text-foreground-400">· {g.count}</span></h2>
      <ul className="divide-y divide-background-100 overflow-hidden rounded-xl border border-background-200 bg-white" data-testid="inductions-table">
        {g.rows.map((s) => <li key={s.id}>
          <button type="button" onClick={() => open(s.id)} data-testid="inductions-row" data-session={s.id} data-status={statusOf(s)}
            className={`grid w-full grid-cols-1 items-center gap-x-4 gap-y-1 px-4 py-3 text-left text-sm transition-colors hover:bg-background-50 focus:bg-background-50 focus:outline-none sm:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_auto_auto] ${s.id === openId ? "bg-primary-50/60" : ""}`}>
            <span className="min-w-0"><span className="block truncate font-semibold text-foreground-900">{sessionName(s)}</span>
              <span className="block truncate text-xs text-foreground-500">Created by {creatorLabel(s.startedBy)}</span></span>
            <span className="whitespace-nowrap text-foreground-700 tabular-nums">{auDate(s.day)} · {time12(s.startsAt)} – {time12(s.endsAt)}</span>
            <StatusPill s={s} />
            <span className="whitespace-nowrap text-foreground-700 tabular-nums sm:text-right" data-testid="inductions-row-count">
              <b className="text-foreground-900">{s.attended ?? 0}</b> / {s.expectedCount ?? 0} attended</span>
          </button>
        </li>)}
      </ul>
      {g.key === "past" && list.more ? <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-sm text-foreground-600">
        <span data-testid="inductions-past-shown">Showing {g.rows.length} of {g.count}</span>
        <button type="button" onClick={() => void loadMore()} disabled={more} className={`${BTN} border-background-300 bg-white text-foreground-800 hover:bg-background-50`} data-testid="inductions-load-more">
          <i className={more ? "ri-loader-4-line animate-spin" : "ri-arrow-down-line"} aria-hidden="true" />{more ? "Loading…" : "Load more"}</button>
      </div> : null}
    </section>) : null}
    </>}
    {current ? <Drawer title={sessionName(current)} onClose={() => open(null)} testId="induction-session-drawer">
      <SessionDetail key={current.id} session={current} onChanged={() => void load(true)} onDeleted={() => { open(null); void load(true); }} />
    </Drawer> : null}
  </div>;
}

interface Change { at: string; by: string; reason: string; oldStartsAt: string; oldEndsAt: string; newStartsAt: string; newEndsAt: string }
interface Member { applicationId: string; reference: string | null; name: string | null; studentId: string | null; studentNumber: string | null; state: MemberState; signed: boolean; note: string | null; inductedOn: string | null; documentId: string | null }
interface LiveData { session: ListSession & SessionCounts; canEdit: boolean; members: Member[] }

function SessionDetail({ session, onChanged, onDeleted }: { session: ListSession; onChanged: () => void; onDeleted: () => void }) {
  const { push } = useToast();
  const [live, setLive] = useState<LiveData | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [dates, setDates] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [l, log] = await Promise.all([inductionSessionLive(session.id) as unknown as Promise<LiveData>,
        supabase.rpc("induction_session_changes", { p_session: session.id }).then((r) => { if (r.error) throw r.error; return (r.data ?? []) as Change[]; })]);
      setLive(l); setChanges(log); setError("");
    } catch (e) { setError(errorText(e)); }
  }, [session.id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const s = live?.session ?? session;
  const members = live?.members ?? [];
  const started = !s.planned;
  const anyAttended = members.some((m) => m.state === "attended");
  const canEditSession = !!live?.canEdit && !started && !anyAttended;
  const canDelete = !!live?.canEdit && members.length === 0 && !s.open;
  const remove = async () => {
    setMenu(false); setBusy(true);
    try { await deleteInductionSession(session.id); push("Session deleted.", "success"); onDeleted(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const tiles = [{ label: "Expected", value: s.expectedCount ?? members.length, icon: "ri-team-line" },
    { label: "Attended", value: s.attended ?? 0, icon: "ri-checkbox-circle-line" }, { label: "Did not join", value: s.didNotJoin ?? 0, icon: "ri-user-unfollow-line" }];

  return <div className="space-y-5" data-testid="induction-session">
    <section className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <StatusPill s={s} />
        <p className="text-base font-semibold text-foreground-900 tabular-nums" data-testid="induction-session-when">{auDate(s.day)} · {time12(s.startsAt)} – {time12(s.endsAt)}</p>
        <p className="text-sm text-foreground-500">Created by {creatorLabel(s.startedBy)}{s.endedAt && s.endedBy && !s.backdated ? ` · ended by ${creatorLabel(s.endedBy)}` : ""}</p>
      </div>
      {live?.canEdit ? <div className="relative">
        <button type="button" className="relative z-20 flex h-9 w-9 items-center justify-center rounded-lg border border-background-300 bg-white text-lg text-foreground-700 hover:bg-background-50"
          aria-label="Session actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)} data-testid="induction-session-menu"><i className="ri-more-fill" aria-hidden="true" /></button>
        {menu ? <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
          <div className="absolute right-0 z-20 mt-1 w-64 rounded-lg border border-background-200 bg-white p-1 shadow-lg" role="menu">
            <button type="button" role="menuitem" disabled={!canEditSession} onClick={() => { setMenu(false); setEditing(true); }} data-testid="induction-session-edit"
              className="flex w-full flex-col items-start rounded-md px-3 py-2 text-left text-sm hover:bg-background-50 disabled:cursor-not-allowed disabled:opacity-50">
              <span className="font-semibold"><i className="ri-calendar-event-line" aria-hidden="true" /> Edit session</span>
              {!canEditSession ? <span className="text-xs text-foreground-500">{started ? "Only before the session starts." : "A student has completed it."} Use Change date on a student.</span> : null}
            </button>
            <button type="button" role="menuitem" disabled={!canDelete || busy} onClick={() => void remove()} data-testid="induction-session-delete"
              className="flex w-full flex-col items-start rounded-md px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50">
              <span className="font-semibold"><i className="ri-delete-bin-line" aria-hidden="true" /> Delete session</span>
              {!canDelete ? <span className="text-xs text-foreground-500">Only while it has no students.</span> : null}
            </button>
          </div>
        </> : null}
      </div> : null}
    </section>
    {editing ? <SessionTimeEdit session={s} onDone={() => { setEditing(false); onChanged(); void load(); }} /> : null}
    <section className="grid grid-cols-3 gap-2 sm:gap-3" data-testid="induction-session-tiles">
      {tiles.map((t) => <div key={t.label} className="rounded-xl border border-background-200 bg-white p-3" data-testid={`induction-tile-${t.label.toLowerCase().replace(/\s+/g, "-")}`}>
        <p className="flex items-center gap-1.5 text-xs font-medium text-foreground-500"><i className={t.icon} aria-hidden="true" />{t.label}</p>
        <p className="mt-1 text-2xl font-semibold text-foreground-950 tabular-nums">{live ? t.value : <span className="inline-block h-7 w-8 animate-pulse rounded bg-background-100" />}</p>
      </div>)}
    </section>
    <section>
      <h2 className="mb-2 font-heading text-base font-semibold">Students</h2>
      {error ? <p role="alert" className="mb-2 rounded-md bg-red-50 px-2 py-1 text-sm text-red-700">{error}</p> : null}
      {!live ? <div className="space-y-2" aria-busy="true">{[0, 1].map((n) => <div key={n} className="h-14 animate-pulse rounded-xl bg-background-100" />)}</div>
        : !members.length ? <div className="rounded-xl border border-dashed border-background-300 px-4 py-8 text-center text-sm text-foreground-600" data-testid="induction-session-empty">
          <p className="font-semibold text-foreground-800">No students</p><p>This session is kept for its history{canDelete ? "; it can be deleted from the ⋯ menu" : ""}.</p></div>
        : <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white" data-testid="induction-session-students">
          {members.map((m) => <li key={m.applicationId} className="px-3 py-3 sm:px-4" data-testid="induction-session-student" data-status={m.state}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-100 text-sm font-semibold text-primary-800" aria-hidden="true">{initials(m.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground-900">{m.name ?? "Student"}</span>
                <span className="block text-xs text-foreground-500">{[m.studentNumber, m.reference].filter(Boolean).join(" · ")}{m.inductedOn ? ` · inducted ${auDate(m.inductedOn)}` : ""}</span>
              </span>
              <span className={`${PILL} ${STATE[m.state].cls}`} data-testid="induction-student-state">{STATE[m.state].label}</span>
              <span className="flex w-full flex-wrap gap-x-3 gap-y-1 text-xs font-semibold sm:w-auto">
                {live.canEdit ? <button type="button" className="text-primary-700 hover:underline" aria-expanded={moving === m.applicationId}
                  onClick={() => { setMoving(moving === m.applicationId ? null : m.applicationId); setDates(null); }} data-testid="induction-student-change-date">
                  <i className="ri-calendar-2-line" aria-hidden="true" /> Change date</button> : null}
                {m.documentId ? <Link to={`/admin/inductions/document/${m.documentId}`} className="text-primary-700 hover:underline" data-testid="induction-session-form">
                  <i className="ri-file-pdf-2-line" aria-hidden="true" /> View induction PDF</Link> : null}
                {m.signed ? <button type="button" className="text-primary-700 hover:underline" aria-expanded={dates === m.applicationId}
                  onClick={() => { setDates(dates === m.applicationId ? null : m.applicationId); setMoving(null); }} data-testid="induction-session-dates">
                  <i className="ri-calendar-check-line" aria-hidden="true" /> Form dates</button> : null}
                {m.studentId ? <Link to={`/admin/students/${m.studentId}`} className="text-primary-700 hover:underline" data-testid="induction-student-open">
                  <i className="ri-user-line" aria-hidden="true" /> Open student</Link> : null}
              </span>
            </div>
            {m.note && m.state === "not_present" ? <p className="mt-1 pl-12 text-xs text-foreground-600">{m.note}</p> : null}
            {/* INDUCTION-SETUP-COMPLETE: a signed student's payment plan / training plan still to do */}
            {m.state === "attended" || m.signed ? <div className="mt-2 sm:pl-12"><InductionSetupChecklist applicationId={m.applicationId} /></div> : null}
            {moving === m.applicationId ? <div className="mt-3"><ChangeInductionDate applicationId={m.applicationId} fromSessionId={session.id}
              onCancel={() => setMoving(null)} onDone={() => { setMoving(null); onChanged(); void load(); }} /></div> : null}
            {dates === m.applicationId ? <div className="mt-3"><InductionDatesSection applicationId={m.applicationId} defaultOpen /></div> : null}
          </li>)}
        </ul>}
    </section>
    {changes.length ? <section>
      <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Session changes</h2>
      <ul className="space-y-1 text-xs text-foreground-600" data-testid="induction-session-changes">
        {changes.map((c) => <li key={c.at}>{auDate(isoDay(new Date(c.at)))} · {c.by}: {auDate(isoDay(new Date(c.oldStartsAt)))} {time12(c.oldStartsAt)} – {time12(c.oldEndsAt)} → {auDate(isoDay(new Date(c.newStartsAt)))} {time12(c.newStartsAt)} – {time12(c.newEndsAt)} · {c.reason}</li>)}
      </ul>
    </section> : null}
  </div>;
}

/** Edit session (⋯ menu): an Admin moves a session that has not started and that no student has completed, with a reason. */
function SessionTimeEdit({ session, onDone }: { session: ListSession; onDone: () => void }) {
  const { push } = useToast();
  const [day, setDay] = useState(session.day);
  const [start, setStart] = useState(hhmmOf(session.startsAt));
  const [end, setEnd] = useState(hhmmOf(session.endsAt));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const startAt = dateTimeOf(day, start), endAt = dateTimeOf(day, end);
  const missing = [!startAt || !endAt ? "date and times" : "", endAt && startAt && endAt <= startAt ? "an end after the start" : "", reason.trim() ? "" : "reason"].filter(Boolean);
  const INPUT = "w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
  const save = async () => {
    if (!startAt || !endAt) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("induction_session_update", { p_session: session.id, p_starts_at: startAt.toISOString(), p_ends_at: endAt.toISOString(), p_reason: reason.trim() });
    setBusy(false);
    if (e) { setError(e.message); return; }
    push("Session updated.", "success"); onDone();
  };
  return <div className="space-y-3 rounded-xl border border-primary-200 bg-primary-50/40 p-3" data-testid="induction-session-edit-form">
    <p className="text-sm font-semibold text-foreground-900">Edit session</p>
    <div className="grid gap-3 sm:grid-cols-3">
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-edit-day">Date</label>
        {/* // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged. */}
        <DatePicker id="session-edit-day" type="date" required value={day} min={institutionToday()} onChange={(e) => setDay(e.target.value)} className={INPUT} data-testid="session-edit-day" /></div>
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-edit-start">Start time</label>
        <DatePicker id="session-edit-start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} className={INPUT} /></div>
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-edit-end">End time</label>
        <DatePicker id="session-edit-end" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} className={INPUT} /></div>
    </div>
    <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-edit-reason">Reason for the change</label>
      <input id="session-edit-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className={INPUT} data-testid="session-edit-reason" /></div>
    <p className="text-xs text-foreground-500">Every student in it moves with the session. To correct one student's date, use Change date on that student.</p>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || missing.length > 0} onClick={() => void save()}
        data-testid="session-edit-save">{busy ? "Saving…" : "Save"}</button>
      <button type="button" className={`${BTN} border-background-300 bg-white text-foreground-800 hover:bg-background-100`} onClick={onDone}>Cancel</button>
      {missing.length ? <span className="text-xs text-foreground-500" data-testid="session-edit-missing">Fill in: {missing.join(", ")}</span> : null}
    </div>
  </div>;
}
