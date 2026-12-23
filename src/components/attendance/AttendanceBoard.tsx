// STAFF-ATTENDANCE (owner 2026-12-24): the main attendance screen. One row per person for the day, kept up to date by itself; filters and search;
// a person opens in a drawer (day, week, month). Admin and HR see everyone, a manager their team; the database decides.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; who sees whom is decided in the database.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { Button, SectionTabs, Select, TextInput } from "@/pages/admin/components/ui";
import { attBoard, attRequests, FLAG_TEXT, hm, STATUS_LABEL, STATUS_TONE, type AttRequest, type Board, type BoardRow, type BoardStatus } from "@/lib/attendance";
import { useDataChanged } from "@/lib/liveData";
import { fmtDate, fmtTime, isoToday, tzAbbrev } from "@/lib/hrTime";
import { idPhotoUrl } from "@/lib/digitalId";
import DayView from "./DayView";
import MonthView from "./MonthView";
import RequestCard from "./Requests";

function Face({ row }: { row: BoardRow }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (row.photo) void idPhotoUrl({ type: "storage", bucket: "id-photos", path: row.photo }).then((u) => { if (live) setUrl(u); }, () => undefined);
    return () => { live = false; };
  }, [row.photo]);
  const initials = row.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return url ? <img src={url} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" /> : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-background-200 text-xs font-semibold text-foreground-700" aria-hidden="true">{initials}</span>;
}
function Status({ row }: { row: BoardRow }) {
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[row.status]}`}>{row.status === "break" && row.breakName ? `On ${row.breakName}` : row.status === "leave" && row.leave ? row.leave : row.status === "holiday" && row.holiday ? row.holiday : STATUS_LABEL[row.status]}</span>;
}
function Agent({ row }: { row: BoardRow }) {
  if (!row.hasApp) return <span className="text-foreground-500">No app</span>;
  return <span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${row.recording ? "bg-red-600" : row.online ? "bg-green-600" : "bg-background-300"}`} aria-hidden="true" />{row.recording ? "Recording" : row.online ? "Online" : "Offline"}</span>;
}

function PersonDrawer({ profileId, name, date, today, onDate, onClose }: { profileId: string; name: string; date: string; today: string; onDate: (d: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState("day");
  return <Drawer title={name} onClose={onClose} testId="attendance-person">
    <div className="pt-4"><SectionTabs active={tab} onChange={setTab} tabs={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} /></div>
    {tab === "day" ? <><div className="mb-4 w-48"><TextInput type="date" aria-label="Day" value={date} max={today} required onChange={(e) => e.target.value && onDate(e.target.value)} /></div><DayView profileId={profileId} date={date} live={date === today} /></>
      : <MonthView key={tab} profileId={profileId} today={date} span={tab as "week" | "month"} onDay={(d) => { onDate(d); setTab("day"); }} />}
  </Drawer>;
}

export default function AttendanceBoard() {
  const [params, setParams] = useSearchParams();
  const [date, setDate] = useState(""); // "" is today, in each person's own time zone
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [division, setDivision] = useState("");
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState("");
  const [requests, setRequests] = useState<AttRequest[] | null>(null);
  const wanted = useRef(date);
  useEffect(() => { wanted.current = date; }, [date]);
  const load = useCallback(async () => {
    try { const b = await attBoard(date || null); if (wanted.current === date) { setBoard(b); setError(""); } } catch (e) { setError(e instanceof Error ? e.message : "The attendance could not be loaded."); }
  }, [date]);
  useEffect(() => {
    void load();
    if (date) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [load, date]);
  useDataChanged(load);
  const showRequests = params.get("requests") === "1";
  const loadRequests = useCallback(async () => { try { setRequests(await attRequests("pending")); } catch (e) { setError(e instanceof Error ? e.message : "The requests could not be loaded."); } }, []);
  useEffect(() => { if (showRequests) void loadRequests(); }, [showRequests, loadRequests]);
  useDataChanged(() => { if (showRequests) void loadRequests(); });
  const put = (changes: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; });

  const rows = useMemo(() => board?.rows ?? [], [board]);
  const pick = (id: "divisionId" | "departmentId", label: "division" | "department") => [...new Map(rows.filter((r) => r[id] && (id === "divisionId" || !division || r.divisionId === division)).map((r) => [r[id] as string, r[label] ?? ""])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const statusOf = (r: BoardRow, s: string) => r.status === s || (s === "late" && !!r.lateBy) || (s === "waiting" && r.waiting > 0);
  const scoped = rows.filter((r) => (!division || r.divisionId === division) && (!department || r.departmentId === department) && r.name.toLowerCase().includes(search.trim().toLowerCase()));
  const shown = scoped.filter((r) => !status || statusOf(r, status));
  const tiles: BoardStatus[] = ["in", "break", "idle", "out", "late", "leave", "missing"];
  const open = params.get("open"), person = rows.find((r) => r.profileId === open), zone = new Set(rows.map((r) => r.timeZone)).size > 1;
  const today = person ? isoToday(person.timeZone) : isoToday();

  if (error && !board) return <p role="alert" className="rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">{error}</p>;
  if (!board) return <LoadingState variant="table" />;
  return <div data-testid="attendance-board">
    {!board.on ? <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Attendance is switched off, so staff cannot punch yet.{board.isAdmin ? " Switch it on in Settings › Attendance." : ""}</p> : null}
    <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">{tiles.map((s) => <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(status === s ? "" : s)} data-testid={`tile-${s}`}
      className={`cursor-pointer rounded-md border px-3 py-2 text-left ${status === s ? "border-primary-500 bg-primary-50" : "border-background-200 bg-background-50 hover:border-primary-300"}`}>
      <span className="block text-xl font-bold text-foreground-950">{scoped.filter((r) => statusOf(r, s)).length}</span><span className="text-xs text-foreground-600">{STATUS_LABEL[s]}</span></button>)}</div>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="w-full sm:w-56"><TextInput type="search" aria-label="Search" placeholder="Search a person" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="att-search" /></div>
      <div className="w-44"><Select aria-label="Division" value={division} onChange={(e) => { setDivision(e.target.value); setDepartment(""); }}><option value="">All divisions</option>{pick("divisionId", "division").map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></div>
      <div className="w-44"><Select aria-label="Department" value={department} onChange={(e) => setDepartment(e.target.value)}><option value="">All departments</option>{pick("departmentId", "department").map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></div>
      <div className="w-44"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="waiting">Request waiting</option></Select></div>
      <div className="w-44"><TextInput type="date" aria-label="Date" value={date} max={isoToday()} onChange={(e) => setDate(e.target.value)} /></div>
      <span className="text-sm text-foreground-600">{date ? fmtDate(date) : "Today"}</span>
      {board.waiting ? <Button size="sm" variant="outline" icon="ri-inbox-line" onClick={() => put({ requests: "1" })} data-testid="open-requests">{board.waiting} request{board.waiting === 1 ? "" : "s"} waiting</Button> : null}
    </div>
    {error ? <p role="alert" className="mb-3 text-sm text-primary-800">{error}</p> : null}
    <div className="overflow-x-auto rounded-card border border-background-200 bg-background-50"><table className="w-full min-w-[960px] text-left text-sm">
      <thead className="bg-background-100 text-xs text-foreground-600"><tr>{["Person", "Division", "Status", "In", "Out", "Breaks", "Net work", "Activity", "Desktop app"].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
      <tbody>{shown.map((r) => <tr key={r.profileId} className="cursor-pointer border-t border-background-200 hover:bg-primary-50/40" onClick={() => put({ open: r.profileId, day: r.date })} data-testid="att-row" data-status={r.status}>
        <td className="px-3 py-2"><button type="button" className="flex cursor-pointer items-center gap-2.5 text-left font-semibold text-foreground-950"><Face row={r} />{r.name}</button></td>
        <td className="px-3 py-2">{r.division}{r.department ? <span className="block text-xs text-foreground-600">{r.department}</span> : null}</td>
        <td className="px-3 py-2"><Status row={r} />{r.lateBy ? <span className="mt-0.5 block text-xs text-red-800">Late by {hm(r.lateBy)}</span> : null}{r.flags.filter((f) => f !== "late" && f !== "missing_out").map((f) => <span key={f} className="mt-0.5 block text-xs text-amber-800">{FLAG_TEXT[f] ?? f}</span>)}{r.missingDate && r.status !== "missing" ? <span className="mt-0.5 block text-xs text-amber-800">No punch out on {fmtDate(r.missingDate)}</span> : null}</td>
        <td className="whitespace-nowrap px-3 py-2">{fmtTime(r.firstIn, r.timeZone)}{r.firstIn && zone ? <span className="block text-xs text-foreground-500">{tzAbbrev(r.firstIn, r.timeZone)}</span> : null}</td><td className="whitespace-nowrap px-3 py-2">{fmtTime(r.lastOut, r.timeZone)}</td>
        <td className="px-3 py-2">{r.breaks.length ? r.breaks.map((b, i) => <span key={b.name + i} className="block whitespace-nowrap text-xs">{b.name} {hm(b.minutes)}{b.overBy ? <span className="text-red-800"> (over by {b.overBy} min)</span> : null}</span>) : "–"}</td>
        <td className="whitespace-nowrap px-3 py-2 font-medium">{hm(r.netMinutes)}</td><td className="px-3 py-2">{r.activityPercent == null ? "–" : `${r.activityPercent}%`}</td><td className="whitespace-nowrap px-3 py-2"><Agent row={r} /></td>
      </tr>)}</tbody></table>
      {shown.length ? null : <p className="px-4 py-8 text-center text-sm text-foreground-600">{rows.length ? "Nobody matches these filters." : "Nobody to show yet."}</p>}</div>
    {open ? <PersonDrawer key={open} profileId={open} name={person?.name ?? "Attendance"} today={today} date={params.get("day") || date || today} onDate={(d) => put({ day: d })} onClose={() => put({ open: null, day: null })} /> : null}
    {showRequests ? <Drawer title="Requests waiting" width="narrow" testId="attendance-requests" onClose={() => put({ requests: null })}><div className="space-y-3 pt-4">
      {!requests ? <LoadingState variant="list" /> : requests.length ? requests.map((q) => <RequestCard key={q.id} q={q} showName canDecide={!q.mine} mine={q.mine} onDone={() => { void loadRequests(); void load(); }} />) : <p className="text-sm text-foreground-600">Nothing is waiting.</p>}</div></Drawer> : null}
  </div>;
}
