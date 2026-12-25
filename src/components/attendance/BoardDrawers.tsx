// HR-PORTAL-TIDY (owner 2026-12-25): the drawers of the attendance list: one person's day, week and month; people without a staff record; and the
// division for everyone who has none, chosen in one go.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; who sees whom is decided in the database.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/hr/HrDrawer";
import PersonLine from "@/components/hr/PersonLine";
import { ALERT, HEAD, LINK, SectionTabs } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { attBoard, attConfig, hm, saveConfig, type AttConfig, type BoardPerson, type BoardRow, type DayRow } from "@/lib/attendance";
import { dayChecks, minutes } from "@/lib/attendanceTable";
import { announceDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { AgentState, Breaks, CheckList, Notes, Places, StatusChip } from "./AttendanceParts";
import DayView from "./DayView";
import ExportRecords from "./ExportRecords";
import MonthView from "./MonthView";

const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div className="min-w-0"><dt className="text-xs text-foreground-600">{name}</dt><dd className="mt-0.5 text-sm text-foreground-900">{children}</dd></div>;

/** What the list leaves out: breaks, location, active and idle time, the computer and the checklist. */
function DayFacts({ row, waiting, agentOn }: { row: DayRow; waiting: number; agentOn: boolean }) {
  return <section className="mb-5 border-b border-background-200 pb-5" data-testid="day-facts">
    <div className="mb-3 flex flex-wrap items-baseline gap-x-3"><StatusChip row={row} /><Notes row={row} waiting={waiting} /></div>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Fact name="Breaks"><Breaks row={row} /></Fact><Fact name="Location"><Places row={row} /></Fact>
      <Fact name="Active / idle">{row.activeMinutes == null ? "–" : `${hm(row.activeMinutes)} / ${hm(row.idleMinutes)}`}</Fact><Fact name="Computer"><AgentState row={row} /></Fact></dl>
    {row.expectedMinutes != null && row.firstIn ? <p className="mt-3 text-xs text-foreground-600">Expected {minutes(row.expectedMinutes)} of work.</p> : null}
    {dayChecks(row, agentOn).length ? <div className="mt-4"><CheckList row={row} agentOn={agentOn} /></div> : null}
  </section>;
}

export function PersonDrawer({ profileId, name, date, today, isAdmin, agentOn, days, waiting, onDate, onClose }: { profileId: string; name: string; date: string; today: string; isAdmin: boolean; agentOn: boolean; days: DayRow[]; waiting: number; onDate: (d: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState("day");
  const [other, setOther] = useState<BoardRow | null>(null);
  const here = days.find((d) => d.date === date), row = here ?? (other?.date === date ? other : null);
  useEffect(() => { // a day that is not in the list behind the drawer
    if (here || date > today) return;
    let live = true;
    attBoard(date === today ? null : date).then((b) => { if (live) setOther(b.rows.find((r) => r.profileId === profileId) ?? null); }, () => undefined);
    return () => { live = false; };
  }, [here, date, today, profileId]);
  return <Drawer title={name} subtitle={<PersonLine profileId={profileId} />} onClose={onClose} testId="attendance-person">
    <div><SectionTabs active={tab} onChange={setTab} tabs={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} /></div>
    <div key={tab} className="fade-in">{tab === "day" ? <><div className="mb-4 w-full sm:w-48"><TextInput type="date" aria-label="Day" value={date} max={today} required onChange={(e) => e.target.value && onDate(e.target.value)} /></div>
      {row ? <DayFacts row={row} waiting={waiting} agentOn={agentOn} /> : null}<DayView profileId={profileId} date={date} live={date === today} brief={!!row} /></>
      : <MonthView key={tab} profileId={profileId} today={date} span={tab as "week" | "month"} onDay={(d) => { onDate(d); setTab("day"); }} />}</div>
    {isAdmin ? <div className="mt-6 border-t border-background-200 pt-4"><ExportRecords profileId={profileId} name={name} today={today} /></div> : null}
  </Drawer>;
}

/** HR-HOURS-DESK (owner 2026-12-25): everything the list needs somebody for, behind one button: who has no division yet, and who has no staff record. */
export function ToFixDrawer({ noStaff, homeless, onClose }: { noStaff: { key: string; name: string }[]; homeless: BoardPerson[]; onClose: () => void }) {
  const [people] = useState(homeless); // the list stays while it is worked through
  return people.length ? <DivisionDrawer people={people} onClose={onClose} title={`${people.length + noStaff.length} to fix`}>{noStaff.length ? <NoStaff people={noStaff} /> : null}</DivisionDrawer>
    : <Drawer title={`${noStaff.length} to fix`} width="form" testId="to-fix-drawer" onClose={onClose}><NoStaff people={noStaff} /></Drawer>;
}
function NoStaff({ people }: { people: { key: string; name: string }[] }) {
  return <section className="space-y-2 text-sm" data-testid="no-staff-record"><h3 className={HEAD}>{people.length} {people.length === 1 ? "person has" : "people have"} no staff record</h3>
    <p className="text-foreground-700">They can use the admin but are not staff, so they cannot punch and are not in the attendance list. Add a staff record only for a real employee.</p>
    <ul className="divide-y divide-background-200 border-y border-background-200">{people.map((p) => <li key={p.key} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 truncate font-medium text-foreground-950">{showName(p.name)}</span>
      <Link className={`shrink-0 ${LINK}`} to={`/admin/users?user=${encodeURIComponent(p.key.slice(2))}`}>Add staff record</Link></li>)}</ul></section>;
}

/** The same save as HR settings › People, once per person: from today, everything else about their place stays as it is. */
function DivisionDrawer({ people, title, children, onClose }: { people: BoardPerson[]; title: string; children?: ReactNode; onClose: () => void }) {
  const [config, setConfig] = useState<AttConfig | null>(null);
  const [division, setDivision] = useState("");
  const [left, setLeft] = useState(people); // who still needs one, kept while saving
  const [picked, setPicked] = useState(() => new Set(people.map((p) => p.profileId)));
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { let live = true; attConfig().then((c) => { if (live) setConfig(c); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "The divisions could not be loaded."); }); return () => { live = false; }; }, []);
  const chosen = left.filter((p) => picked.has(p.profileId)), all = left.length > 0 && chosen.length === left.length;
  const save = async () => {
    const d = config?.divisions.find((x) => x.id === division); if (!d || !config) return;
    setBusy(true); setError("");
    const failed: string[] = [], done = new Set<string>();
    for (const p of chosen) {
      const now = config.people.find((x) => x.id === p.profileId);
      try {
        await saveConfig("person", { id: p.profileId, divisionId: d.id, departmentId: now?.divisionId === d.id ? now.departmentId : null, allowed: (now?.allowed ?? []).filter((x) => x !== d.id), anywhere: now?.anywhere ?? false, startsOn: d.today });
        done.add(p.profileId);
      } catch (e) { failed.push(`${showName(p.name)}: ${e instanceof Error ? e.message : "not saved."}`); }
    }
    setBusy(false); announceDataChanged();
    if (!failed.length) { onClose(); return; }
    setLeft((l) => l.filter((p) => !done.has(p.profileId))); setError(`${done.size} saved. ${failed.join(" ")}`);
  };
  const flip = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return <Drawer title={title} width="form" testId="to-fix-drawer" busy={busy} onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !division || !chosen.length} onClick={() => void save()} data-testid="division-save">{busy ? "Saving…" : `Save for ${chosen.length} staff`}</Button></>}><div className="space-y-8">{!config && !error ? <LoadingState variant="list" /> : <section className="space-y-4 text-sm" data-testid="need-division"><h3 className={HEAD}>{left.length} staff {left.length === 1 ? "needs" : "need"} a division</h3>
    <p className="text-foreground-700">Until a division is chosen, the first division&rsquo;s hours are used. The choice applies from today; past days do not change.</p>
    <Field label="Division"><Select value={division} onChange={(e) => setDivision(e.target.value)} data-testid="division-choice"><option value="">Choose</option>{(config?.divisions ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
    <fieldset className="divide-y divide-background-200 border-y border-background-200"><legend className="sr-only">Staff</legend>
      <label className="flex cursor-pointer items-center gap-2 py-2 font-semibold"><input type="checkbox" className="accent-primary-500" checked={all} onChange={() => setPicked(all ? new Set() : new Set(left.map((p) => p.profileId)))} />Everyone ({left.length})</label>
      {left.map((p) => <label key={p.profileId} className="flex cursor-pointer items-center gap-2 py-1.5 hover:bg-background-100"><input type="checkbox" className="accent-primary-500" checked={picked.has(p.profileId)} onChange={() => flip(p.profileId)} /><span className="min-w-0">{showName(p.name)}<PersonLine profileId={p.profileId} /></span></label>)}</fieldset>
    {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    </section>}{children}</div></Drawer>;
}
