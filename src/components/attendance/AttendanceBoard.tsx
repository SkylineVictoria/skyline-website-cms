// STAFF-ATTENDANCE / ATTENDANCE-TABLE (owner 2026-12-24): the attendance screen of HRMS and, for a manager's own team, of the Staff Portal. A day is a table
// (one row per person; a card each on a phone or narrow screen); a week or month shows one coloured cell per day. A person or cell opens the day in a drawer.
// It keeps itself up to date. Admin sees everyone, a manager their team; the database decides. No pay figures.
// rule-policy: technical attendance-table 2026-12-24 owner (ATTENDANCE-TABLE): screen layout; who sees whom is decided in the database.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import DatePicker from "@/components/ui/DatePicker";
import Drawer from "@/components/hr/HrDrawer";
import LoadingState from "@/components/ui/LoadingState";
import { Pop, SummaryRow, Toolbar } from "@/components/hr/HrUi";
import { Button, EmptyState, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { attBoard, attGrid, attRequests, hm, STATUS_LABEL, type AttRequest, type Board, type BoardRow, type DayRow, type Grid } from "@/lib/attendance";
import { CARDS, groupRows, LEGEND, matchesStatus, netOf, rangeOf, sortRows, stepDate, type SortKey, type Span } from "@/lib/attendanceTable";
import { useDataChanged } from "@/lib/liveData";
import { addDays, fmtDate, fmtTime, isoToday, tzAbbrev } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { AgentState, Breaks, DayCell, DoneCell, Notes, Places, StatusChip, Who } from "./AttendanceParts";
import { DivisionDrawer, NoStaffDrawer, PersonDrawer } from "./BoardDrawers";
import RequestCard from "./Requests";

/** Wide enough for the whole table without scrolling sideways. */
function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => { const m = window.matchMedia("(min-width: 1024px)"), change = () => setWide(m.matches); m.addEventListener("change", change); return () => m.removeEventListener("change", change); }, []);
  return wide;
}
/** The height of the page's own fixed header, so the table's header stops right under it. */
function useHeaderHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("[data-app-header]") ?? document.querySelector<HTMLElement>("header.sticky");
    if (!header) return;
    const measure = () => setHeight(Math.round(header.offsetHeight + (parseFloat(getComputedStyle(header).top) || 0)));
    measure();
    const watch = new ResizeObserver(measure); watch.observe(header);
    return () => watch.disconnect();
  }, []);
  return height;
}
const place = (r: DayRow) => [r.department, r.division].filter(Boolean).join(" · ");
// HR-PORTAL-TIDY (owner 2026-12-25): seven columns; the others are in the person's drawer and come back with Columns (kept in this browser).
type Extra = "breaks" | "location" | "active" | "idle" | "app" | "done";
const COLUMNS: { id: string; label: string; sort?: SortKey; title?: string; extra?: Extra }[] = [
  { id: "name", label: "Person", sort: "name" }, { id: "status", label: "Status", sort: "status" }, { id: "in", label: "In", sort: "in", title: "Punch in" }, { id: "breaks", label: "Breaks", title: "Minutes used / allowed", extra: "breaks" }, { id: "out", label: "Out", sort: "out", title: "Punch out" }, { id: "location", label: "Location", title: "Where the punch in and out were", extra: "location" }, { id: "net", label: "Net work", sort: "net", title: "Without breaks" },
  { id: "active", label: "Active", sort: "active", extra: "active" }, { id: "idle", label: "Idle", sort: "idle", extra: "idle" }, { id: "activity", label: "Activity", sort: "activity", title: "Active time / net work" }, { id: "app", label: "Computer", title: "The desktop app", extra: "app" }, { id: "shots", label: "Screenshots", sort: "shots", title: "Screenshots taken" }, { id: "done", label: "Done / Not done", sort: "done", extra: "done" },
];
const KEPT = "attendance-columns";
function useExtras(): [Set<Extra>, (id: Extra) => void] {
  const [extras, setExtras] = useState<Set<Extra>>(() => { try { return new Set((JSON.parse(localStorage.getItem(KEPT) ?? "[]") as Extra[]).filter((x) => COLUMNS.some((c) => c.extra === x))); } catch { return new Set(); } });
  return [extras, (id) => setExtras((old) => { const n = new Set(old); if (n.has(id)) n.delete(id); else n.add(id); try { localStorage.setItem(KEPT, JSON.stringify([...n])); } catch { /* private window: not kept */ } return n; })];
}
const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div className="min-w-0"><dt className="text-2xs text-foreground-600">{name}</dt><dd className="text-xs font-medium text-foreground-900">{children}</dd></div>;

export default function AttendanceBoard() {
  const [params, setParams] = useSearchParams();
  const put = (changes: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; });
  const span: Span = params.get("view") === "week" ? "week" : params.get("view") === "month" ? "month" : "day";
  const now = isoToday(), asked = params.get("date"), date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < now ? asked : ""; // "" is today, in each person's own time zone
  const [from, to] = rangeOf(span, date || now), latest = to >= now;
  const wide = useWide(), top = useHeaderHeight();
  const [data, setData] = useState<{ key: string; board?: Board; grid?: Grid } | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [division, setDivision] = useState("");
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "name", down: false });
  const [extras, flipExtra] = useExtras();
  const [opened, setOpened] = useState<Set<string>>(new Set()); // the lines of people off that are open
  const [panel, setPanel] = useState<"staff" | "division" | null>(null);
  const [requests, setRequests] = useState<AttRequest[] | null>(null);
  const key = span === "day" ? `day ${date}` : `${from} ${to}`, wanted = useRef(key);
  useEffect(() => { wanted.current = key; }, [key]);
  const load = useCallback(async () => {
    try {
      const next = span === "day" ? { key, board: await attBoard(date || null) } : { key, grid: await attGrid(from, to) };
      if (wanted.current === key) { setData(next); setError(""); }
    } catch (e) { if (wanted.current === key) setError(e instanceof Error ? e.message : "The attendance could not be loaded."); }
  }, [span, key, date, from, to]);
  useEffect(() => {
    void load();
    if (!latest) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, span === "day" ? 15_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [load, latest, span]);
  useDataChanged(load);
  const showRequests = params.get("requests") === "1";
  const loadRequests = useCallback(async () => { try { setRequests(await attRequests("pending")); } catch (e) { setError(e instanceof Error ? e.message : "The requests could not be loaded."); } }, []);
  useEffect(() => { if (showRequests) void loadRequests(); }, [showRequests, loadRequests]);
  useDataChanged(() => { if (showRequests) void loadRequests(); });

  const ready = data?.key === key ? data : null, screen = data?.board ?? data?.grid; // the buttons stay while another day loads
  // every view as people with their days, so filters and cards work the same way
  const people = useMemo(() => (ready?.board ? ready.board.rows.map((r) => ({ ...r, days: [r] as DayRow[] })) : ready?.grid ? ready.grid.people.map((p) => ({ ...p, days: p.days })) : []), [ready]);
  const last = (p: { days: DayRow[] }) => p.days[p.days.length - 1];
  const options = (id: "divisionId" | "departmentId", label: "division" | "department") => [...new Map(people.map(last).filter((r) => r?.[id] && (id === "divisionId" || !division || r.divisionId === division)).map((r) => [r[id] as string, r[label] ?? ""])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const scoped = people.filter((p) => (!division || last(p)?.divisionId === division) && (!department || last(p)?.departmentId === department) && p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const shown = scoped.filter((p) => !status || p.days.some((d) => matchesStatus(d, p.waiting, status)));
  const agentOn = !!screen?.agentOn, rows = span === "day" ? sortRows(shown as unknown as BoardRow[], sort.key, sort.down, agentOn) : [];
  const zones = new Set(people.map((p) => last(p)?.timeZone)).size > 1;
  const open = params.get("open"), person = people.find((p) => p.profileId === open), personToday = person ? isoToday(last(person).timeZone) : now;
  const at = (iso: string | null, zone: string) => <>{fmtTime(iso, zone) || "–"}{iso && zones ? <span className="block text-2xs text-foreground-500">{tzAbbrev(iso, zone)}</span> : null}</>;
  const move = (by: number) => { const next = stepDate(span, date || now, by); put({ date: next >= now ? null : next }); };
  const title = span === "day" ? `${date ? "" : "Today, "}${fmtDate(date || now, { day: "numeric", month: "short", year: "numeric" })}` : span === "week" ? `${fmtDate(from, { day: "numeric", month: "short" })} to ${fmtDate(to, { day: "numeric", month: "short", year: "numeric" })}` : fmtDate(from, { month: "long", year: "numeric" });
  const has = (id: Extra) => extras.has(id), columns = COLUMNS.filter((c) => !c.extra || has(c.extra));
  const homeless = people.filter((p) => !p.divisionSet), noStaff = screen?.noStaff ?? [];
  // a search or a status shows every match; otherwise people who are off are under one line
  const { main, off } = search.trim() || status ? { main: rows, off: [] } : groupRows(rows);
  const openRow = (r: BoardRow) => put({ open: r.profileId, day: r.date });
  const line = "flex flex-wrap items-center gap-x-2 text-sm text-foreground-700", act = "cursor-pointer font-semibold text-primary-700 underline";

  const tableRow = (r: BoardRow) => <tr key={r.profileId} className="cursor-pointer align-top hover:bg-background-100 [&>td]:border-b [&>td]:border-background-200 [&>td]:px-2 [&>td]:py-2" onClick={() => openRow(r)} data-testid="att-row" data-status={r.status}>
    <td className="max-w-[14rem] !pl-3"><button type="button" aria-label={`Open ${showName(r.name)}`} className="block max-w-full cursor-pointer text-left"><Who person={r} place={place(r)} /></button></td>
    <td className="max-w-[12rem]"><StatusChip row={r} /><Notes row={r} waiting={r.waiting} /></td>
    <td className="whitespace-nowrap">{at(r.firstIn, r.timeZone)}</td>
    {has("breaks") ? <td><Breaks row={r} /></td> : null}<td className="whitespace-nowrap">{at(r.lastOut, r.timeZone)}</td>{has("location") ? <td className="max-w-[10rem]"><Places row={r} /></td> : null}
    <td className="whitespace-nowrap font-semibold">{hm(netOf(r))}</td>
    {has("active") ? <td className="whitespace-nowrap">{hm(r.activeMinutes)}</td> : null}{has("idle") ? <td className="whitespace-nowrap">{hm(r.idleMinutes)}</td> : null}<td>{r.activityPercent == null ? "–" : `${r.activityPercent}%`}</td>{has("app") ? <td><AgentState row={r} /></td> : null}<td>{r.shots || "–"}</td>
    {has("done") ? <td className="max-w-[10rem]"><DoneCell row={r} agentOn={agentOn} /></td> : null}</tr>;
  const card = (r: BoardRow) => <li key={r.profileId} className="min-w-0 cursor-pointer rounded-card border border-background-200 bg-background-50 p-3" onClick={() => openRow(r)} data-testid="att-row" data-status={r.status}>
    <div className="flex items-start justify-between gap-2"><button type="button" aria-label={`Open ${showName(r.name)}`} className="min-w-0 cursor-pointer text-left"><Who person={r} place={place(r)} /></button><span className="max-w-[50%] shrink-0 text-right"><StatusChip row={r} /><Notes row={r} waiting={r.waiting} /></span></div>
    <dl className="mt-2.5 grid grid-cols-3 gap-x-2 gap-y-1.5"><Fact name="In">{at(r.firstIn, r.timeZone)}</Fact><Fact name="Out">{at(r.lastOut, r.timeZone)}</Fact><Fact name="Net work">{hm(netOf(r))}</Fact>
      <Fact name="Activity">{r.activityPercent == null ? "–" : `${r.activityPercent}%`}</Fact><Fact name="Screenshots">{r.shots || "–"}</Fact>
      {has("breaks") ? <Fact name="Breaks"><Breaks row={r} /></Fact> : null}{has("location") ? <Fact name="Location"><Places row={r} /></Fact> : null}{has("active") ? <Fact name="Active">{hm(r.activeMinutes)}</Fact> : null}{has("idle") ? <Fact name="Idle">{hm(r.idleMinutes)}</Fact> : null}{has("app") ? <Fact name="Computer"><AgentState row={r} /></Fact> : null}</dl>
    {has("done") ? <div className="mt-2"><DoneCell row={r} agentOn={agentOn} /></div> : null}</li>;
  const offLine = (g: { name: string; rows: BoardRow[] }) => { const isOpen = opened.has(g.name); return <button type="button" aria-expanded={isOpen} onClick={() => setOpened((o) => { const n = new Set(o); if (n.has(g.name)) n.delete(g.name); else n.add(g.name); return n; })} data-testid="att-off"
    className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-sm text-foreground-700 hover:text-foreground-950"><i className={isOpen ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" /><b className="font-semibold">{g.name}</b> - {g.rows.length} staff off<span className="ml-auto text-xs text-foreground-600">{isOpen ? "Hide" : "Show"}</span></button>; };

  return <div data-testid="attendance-board" className="text-foreground-900">
    {screen && !screen.on ? <p className="mb-3 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">Attendance is switched off, so staff cannot punch yet.{screen.isAdmin ? <> <Link className="font-semibold underline" to="/admin/settings/attendance">Open HR settings</Link></> : null}</p> : null}
    {noStaff.length || (screen?.isAdmin && homeless.length) ? <div className="mb-3 space-y-1">
      {noStaff.length ? <p className={line} data-testid="no-staff-record"><i className="ri-information-line text-primary-600" aria-hidden="true" />{noStaff.length} {noStaff.length === 1 ? "person has" : "people have"} no staff record - <button type="button" className={act} onClick={() => setPanel("staff")}>Review</button></p> : null}
      {screen?.isAdmin && homeless.length ? <p className={line} data-testid="need-division"><i className="ri-information-line text-primary-600" aria-hidden="true" />{homeless.length} staff {homeless.length === 1 ? "needs" : "need"} a division - <button type="button" className={act} onClick={() => setPanel("division")}>Choose</button></p> : null}</div> : null}
    <Toolbar testId="att-toolbar">
      <div role="tablist" aria-label="View" className="inline-flex rounded-md border border-background-300 p-0.5">{(["day", "week", "month"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={span === v} onClick={() => put({ view: v === "day" ? null : v })} data-testid={`view-${v}`}
        className={`cursor-pointer rounded px-3 py-1 text-sm ${span === v ? "bg-foreground-800 font-semibold text-background-50" : "text-foreground-700 hover:bg-background-200"}`}>{v === "day" ? "Day" : v === "week" ? "Week" : "Month"}</button>)}</div>
      <div className="flex items-center gap-1"><Button size="sm" variant="outline" aria-label="Previous" icon="ri-arrow-left-s-line" onClick={() => move(-1)} />
        <div className="w-48 sm:w-60" data-testid="att-range"><DatePicker aria-label="Date" value={date || now} max={now} required display={title} className="h-9 w-full rounded-md border border-background-300 bg-background-50 px-3 text-sm font-semibold text-foreground-950" onChange={(e) => put({ date: e.target.value && e.target.value < now ? e.target.value : null })} /></div>
        <Button size="sm" variant="outline" aria-label="Next" icon="ri-arrow-right-s-line" disabled={latest} onClick={() => move(1)} />
        {date ? <Button size="sm" variant="ghost" onClick={() => put({ date: null })}>Today</Button> : null}</div>
      <div className="min-w-[9rem] flex-1 sm:max-w-[16rem]"><TextInput type="search" aria-label="Search" placeholder="Search a person" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="att-search" /></div>
      <Pop label="Filters" icon="ri-filter-3-line" testId="att-filters" count={[division, department, status].filter(Boolean).length} align="right">
        <Field label="Division"><Select value={division} onChange={(e) => { setDivision(e.target.value); setDepartment(""); }}><option value="">All divisions</option>{options("divisionId", "division").map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></Field>
        <Field label="Department"><Select value={department} onChange={(e) => setDepartment(e.target.value)}><option value="">All departments</option>{options("departmentId", "department").map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></Field>
        {/*
        -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
        */}
        <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{CARDS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}{(["starting", "not_started", "in", "idle", "out", "not_in", "holiday", "off"] as const).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}<option value="waiting">Request waiting</option></Select></Field>
        {division || department || status ? <Button size="sm" variant="ghost" onClick={() => { setDivision(""); setDepartment(""); setStatus(""); }}>Clear filters</Button> : null}
      </Pop>
      {span === "day" ? <Pop label="Columns" icon="ri-layout-column-line" testId="att-columns" align="right"><fieldset className="space-y-1.5"><legend className="mb-1 text-xs text-foreground-600">Also show</legend>{COLUMNS.flatMap((c) => (c.extra ? [<label key={c.id} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={has(c.extra)} onChange={() => flipExtra(c.extra as Extra)} />{c.label}</label>] : []))}</fieldset></Pop> : null}
      {screen?.waiting ? <Button size="sm" variant="outline" icon="ri-inbox-line" className="sm:ml-auto" onClick={() => put({ requests: "1" })} data-testid="open-requests"><b className="text-primary-700">{screen.waiting}</b> request{screen.waiting === 1 ? "" : "s"} waiting</Button> : null}
    </Toolbar>
    <SummaryRow active={status} onPick={setStatus} unit={span === "day" ? "" : "days"} items={CARDS.map((c) => ({ key: c.key, label: c.label, alert: c.key === "late" || c.key === "missing" || c.key === "no_out", count: ready ? scoped.reduce((n, p) => n + p.days.filter(c.has).length, 0) : null }))} />
    {error ? <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-primary-300 bg-primary-50 px-3 py-2 text-sm text-primary-900"><span>{error}</span><Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button></div> : null}

    {!ready ? error ? null : <LoadingState variant="table" label="Loading attendance" /> : !shown.length ? <div className="rounded-card border border-background-200 bg-background-50"><EmptyState icon="ri-user-follow-line" title={people.length ? "Nobody matches" : "Nobody to show yet"} description={people.length ? "Change the filters or the search." : "Active staff show here."} /></div>
      : span === "day" ? wide ? <table className="w-full border-separate border-spacing-0 rounded-card border border-background-200 bg-background-50 text-left text-sm" data-testid="att-table">
        <thead><tr>{columns.map((c) => { const on = c.sort && sort.key === c.sort; return <th key={c.id} scope="col" title={c.title} aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined} style={{ top }} className="sticky z-10 border-b border-background-300 bg-background-100 px-2 py-2 text-xs font-semibold text-foreground-700 first:rounded-tl-card first:pl-3 last:rounded-tr-card">
          {c.sort ? <button type="button" className="inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground-950" onClick={() => setSort((s) => ({ key: c.sort as SortKey, down: s.key === c.sort ? !s.down : false }))}>{c.label}<i className={on ? (sort.down ? "ri-arrow-down-s-fill" : "ri-arrow-up-s-fill") : "ri-expand-up-down-line opacity-40"} aria-hidden="true" /></button> : c.label}</th>; })}</tr></thead>
        <tbody>{main.map(tableRow)}{off.flatMap((g) => [<tr key={g.name}><td colSpan={columns.length} className="border-b border-background-200 p-0">{offLine(g)}</td></tr>, ...(opened.has(g.name) ? g.rows.map(tableRow) : [])])}</tbody></table>
        : <ul className="grid gap-2 md:grid-cols-2" data-content>{main.map(card)}{off.flatMap((g) => [<li key={g.name} className="rounded-card border border-background-200 bg-background-50 md:col-span-2">{offLine(g)}</li>, ...(opened.has(g.name) ? g.rows.map(card) : [])])}</ul>
      : <>
        {wide ? <table className="w-full table-fixed border-separate border-spacing-0 rounded-card border border-background-200 bg-background-50 text-left text-xs" data-testid="att-grid">
          <thead><tr><th scope="col" style={{ top }} className="sticky z-10 w-44 rounded-tl-card border-b border-background-300 bg-background-100 py-2 pl-3 text-2xs font-semibold text-foreground-700">Person</th>
            {Array.from({ length: shown[0].days.length }, (_, i) => addDays(from, i)).map((d) => <th key={d} scope="col" style={{ top }} className={`sticky z-10 border-b border-background-300 bg-background-100 py-1 text-center text-2xs font-semibold ${d === now ? "text-primary-800" : "text-foreground-700"}`}><span className="block font-normal">{fmtDate(d, { weekday: "short" }).slice(0, span === "week" ? 3 : 1)}</span>{Number(d.slice(8))}</th>)}
            {span === "week" ? <th scope="col" style={{ top }} className="sticky z-10 w-24 rounded-tr-card border-b border-background-300 bg-background-100 px-2 py-2 text-2xs font-semibold text-foreground-700">Net work</th> : null}</tr></thead>
          <tbody>{shown.map((p) => <tr key={p.profileId} data-testid="grid-row" className="[&>td]:border-b [&>td]:border-background-200 [&>td]:py-1 [&:last-child>td]:border-0"><td className="pl-3 pr-1"><Who person={p} place={place(last(p))} /></td>
            {p.days.map((d) => <td key={d.date} className="px-px"><DayCell row={d} name={p.name} agentOn={agentOn} big={span === "week"} onOpen={() => put({ open: p.profileId, day: d.date })} /></td>)}
            {span === "week" ? <td className="px-2 font-semibold">{hm(p.days.reduce((n, d) => n + (netOf(d) ?? 0), 0))}</td> : null}</tr>)}</tbody></table>
          : <ul className="grid gap-2 md:grid-cols-2" data-content>{shown.map((p) => <li key={p.profileId} className="min-w-0 rounded-card border border-background-200 bg-background-50 p-3" data-testid="grid-row"><Who person={p} place={place(last(p))} />
            <div className="mt-2 grid grid-cols-7 gap-1">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} aria-hidden="true" className="text-center text-2xs text-foreground-500">{d}</span>)}
              {p.days.map((d, i) => <div key={d.date} style={i ? undefined : { gridColumnStart: ((new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1 }}><DayCell row={d} name={p.name} agentOn={agentOn} big onOpen={() => put({ open: p.profileId, day: d.date })} /></div>)}</div></li>)}</ul>}
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-foreground-700" aria-label="What the colours mean">{LEGEND.map((l) => <li key={l.name} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`flex h-4 w-5 items-center justify-center rounded text-2xs ${l.tone}`}><i className={l.icon} /></span>{l.name}</li>)}</ul></>}

    {open ? <PersonDrawer key={open} profileId={open} name={person ? showName(person.name) : "Attendance"} days={person?.days ?? []} waiting={person?.waiting ?? 0} agentOn={agentOn} today={personToday} isAdmin={!!screen?.isAdmin} date={params.get("day") || date || personToday} onDate={(d) => put({ day: d })} onClose={() => put({ open: null, day: null })} /> : null}
    {panel === "staff" ? <NoStaffDrawer people={noStaff} onClose={() => setPanel(null)} /> : null}
    {panel === "division" ? <DivisionDrawer people={homeless} onClose={() => setPanel(null)} /> : null}
    {showRequests ? <Drawer title="Requests waiting" width="narrow" testId="attendance-requests" onClose={() => put({ requests: null })}><div className="space-y-3 pt-4">
      {!requests ? <LoadingState variant="list" /> : requests.length ? requests.map((q) => <RequestCard key={q.id} q={q} showName canDecide={!q.mine} mine={q.mine} onDone={() => { void loadRequests(); void load(); }} />) : <p className="text-sm text-foreground-600">Nothing is waiting.</p>}</div></Drawer> : null}
  </div>;
}
