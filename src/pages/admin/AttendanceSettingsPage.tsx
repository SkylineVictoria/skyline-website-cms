import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Card, EmptyState, Field, Select, TextArea, TextInput, Toggle } from "./components/ui";
import { Modal } from "@/components/hr/HrDrawer";
import PersonLine from "@/components/hr/PersonLine";
import { ALERT, Badge, FILE, PageHeader, SectionTabs } from "@/components/hr/HrUi";
import { HrRows } from "@/components/hr/HrTable";
import LoadingState from "@/components/ui/LoadingState";
import OfficeQr from "@/components/attendance/OfficeQr";
import NoticeText from "@/components/attendance/NoticeText";
import { attConfig, mb, saveConfig, storagePerMonth, uploadRelease, whereAmI, type AttConfig, type AttRules, type AttSettings, type BreakRule } from "@/lib/attendance";
import { listLocations, type HrLocation } from "@/lib/hrmsApi";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { fmtDate, fmtDateTime, weekdayNames, WEEKDAY_SHORT } from "@/lib/hrTime";
import { institutionToday } from "@/lib/timeZone";
import { showTime12 } from "@/lib/attendanceTable";
import { showName } from "@/lib/personName";
import PaySchedulesPanel from "./PaySchedulesPage";

/**
 * STAFF-ATTENDANCE (owner 2026-12-24): Settings › HR settings (HR-PORTAL-TIDY 2026-12-25: with the pay schedules). The four switches, divisions with their location, hours and breaks, departments, each
 * person's place and own hours, the desktop app and the change log. A change of rules starts on a chosen date; past days are never changed.
 */
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): this screen edits the settings; the values live in the database.
type Save = (action: string, p: Record<string, unknown>, done?: () => void) => Promise<void>;
type Scope = { scope: "division" | "department" | "person"; id: string; name: string; rules: AttRules; today: string };
const ZONES = ["Australia/Melbourne", "Australia/Sydney", "Australia/Canberra", "Australia/Hobart", "Australia/Brisbane", "Australia/Adelaide", "Australia/Darwin", "Australia/Perth"];
const STATES = ["VIC", "NSW", "ACT", "QLD", "SA", "TAS", "WA", "NT"];
const INTERVALS: [number, string][] = [[300, "5 minutes"], [180, "3 minutes"], [60, "1 minute"], [30, "30 seconds"]];
const AVERAGE = 110_000; // rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): the picture size used for the estimate until real ones exist
const LOG: Record<string, string> = { settings: "Settings changed", division: "Division saved", department: "Department saved", rules: "Hours, breaks or location changed", person: "Person's place changed", device_cancelled: "Computer cancelled", device_allowed: "Computer allowed again", device_linked: "Computer linked", release_added: "App version added", release_current: "Current app version changed", app_downloaded: "App downloaded", office_qr: "Office QR code made", notice: "Notice changed", notice_accepted: "Notice accepted" };
const summary = (r: AttRules) => [r.start && r.finish ? `${showTime12(r.start)} to ${showTime12(r.finish)}` : "", r.workDays ? weekdayNames(r.workDays) : "", r.lateMinutes != null ? `late after ${r.lateMinutes} min` : "", r.breaks ? r.breaks.filter((b) => b.on !== false).map((b) => `${b.name} ${b.minutes} min${b.times > 1 ? ` × ${b.times}` : ""}`).join(", ") || "no breaks" : ""].filter(Boolean).join(" · ");
const num = (v: string) => (v === "" ? undefined : Number(v));

function BreaksEditor({ value, onChange }: { value: BreakRule[]; onChange: (b: BreakRule[]) => void }) {
  const patch = (i: number, c: Partial<BreakRule>) => onChange(value.map((b, n) => (n === i ? { ...b, ...c } : b)));
  return <div className="space-y-3">{value.map((b, i) => <div key={b.key ?? `new${i}`} className="grid grid-cols-2 items-end gap-2 rounded-md border border-background-200 p-3 sm:grid-cols-[1fr_110px_90px_90px_auto]" data-testid="break-row">
    <Field label="Name"><TextInput value={b.name} maxLength={40} onChange={(e) => patch(i, { name: e.target.value })} /></Field>
    <Field label="Usual start"><TextInput type="time" value={b.start} required onChange={(e) => patch(i, { start: e.target.value })} /></Field>
    <Field label="Minutes"><TextInput type="number" min={1} max={240} value={b.minutes} onChange={(e) => patch(i, { minutes: Number(e.target.value) })} /></Field>
    <Field label="Times a day"><TextInput type="number" min={1} max={10} value={b.times} onChange={(e) => patch(i, { times: Number(e.target.value) })} /></Field>
    <div className="flex items-center gap-2 pb-2"><Toggle checked={b.on !== false} onChange={(on) => patch(i, { on })} label="On" /><button type="button" className="cursor-pointer text-sm underline" onClick={() => onChange(value.filter((_, n) => n !== i))}>Remove</button></div>
  </div>)}
    <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => onChange([...value, { name: "", start: "15:00", minutes: 15, times: 1, on: true }])} data-testid="add-break">Add a break</Button></div>;
}

function HoursEditor({ r, set }: { r: AttRules; set: (c: Partial<AttRules>) => void }) {
  const days = r.workDays ?? [];
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3"><Field label="Start"><TextInput type="time" value={r.start ?? ""} required onChange={(e) => set({ start: e.target.value })} /></Field><Field label="Finish"><TextInput type="time" value={r.finish ?? ""} required onChange={(e) => set({ finish: e.target.value })} /></Field>
      <Field label="Minutes before late"><TextInput type="number" min={0} max={240} value={r.lateMinutes ?? ""} onChange={(e) => set({ lateMinutes: num(e.target.value) })} /></Field></div>
    <div className="flex flex-wrap gap-3">{[1, 2, 3, 4, 5, 6, 7].map((d) => <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={days.includes(d)} onChange={(e) => set({ workDays: e.target.checked ? [...days, d].sort() : days.filter((x) => x !== d) })} />{WEEKDAY_SHORT[d]}</label>)}</div>
  </div>;
}

/** Hours and breaks of a department or a person: each part follows the division until it is changed here. */
function OwnRules({ at, base, busy, save, onClose }: { at: Scope; base: AttRules; busy: boolean; save: Save; onClose: () => void }) {
  const [r, setR] = useState<AttRules>(at.rules);
  const [from, setFrom] = useState(at.today);
  const hours = r.start !== undefined, breaks = r.breaks !== undefined;
  const set = (c: Partial<AttRules>) => setR((o) => ({ ...o, ...c }));
  const send = () => void save("rules", { scope: at.scope, id: at.id, startsOn: from, rules: r }, onClose);
  return <Modal open width="max-w-2xl" title={`Hours and breaks: ${showName(at.name)}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={send} data-testid="save-rules">Save</Button></>}>
    <div className="space-y-5">
      <Field label="Applies from" hint="Past days are never changed."><TextInput type="date" min={at.today} value={from} required onChange={(e) => setFrom(e.target.value)} /></Field>
      <div><Toggle checked={hours} label="Own hours" onChange={(on) => setR((o) => { const { start: _s, finish: _f, workDays: _w, lateMinutes: _l, ...rest } = o; return on ? { ...rest, start: base.start, finish: base.finish, workDays: base.workDays, lateMinutes: base.lateMinutes } : rest; })} />
        <div className="mt-3">{hours ? <HoursEditor r={r} set={set} /> : <p className="text-sm text-foreground-600">Same as the division: {summary({ ...base, breaks: undefined })}</p>}</div></div>
      <div><Toggle checked={breaks} label="Own breaks" onChange={(on) => setR((o) => { const { breaks: _b, ...rest } = o; return on ? { ...rest, breaks: base.breaks ?? [] } : rest; })} />
        <div className="mt-3">{breaks ? <BreaksEditor value={r.breaks ?? []} onChange={(b) => set({ breaks: b })} /> : <p className="text-sm text-foreground-600">Same as the division: {summary({ breaks: base.breaks })}</p>}</div></div>
    </div>
  </Modal>;
}

function DivisionDrawer({ division, config, busy, save, onClose }: { division: AttConfig["divisions"][number] | null; config: AttConfig; busy: boolean; save: Save; onClose: () => void }) {
  const model = config.divisions[0];
  const today = division?.today ?? model?.today ?? institutionToday();
  const [name, setName] = useState(division?.name ?? "");
  const [address, setAddress] = useState(division?.address ?? "");
  const [state, setState] = useState(division?.state ?? "NSW");
  // HR-JOB-FORM-TIDY (owner 2026-12-30): a department of this division fills in this work location on a Job form
  const [place, setPlace] = useState(division?.locationId ?? ""), [places, setPlaces] = useState<HrLocation[]>([]);
  useEffect(() => { let live = true; listLocations().then((l) => { if (live) setPlaces(l); }, () => undefined); return () => { live = false; }; }, []);
  const [active, setActive] = useState(division?.active ?? true);
  const [from, setFrom] = useState(today);
  // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged.
  const [r, setR] = useState<AttRules>(division?.rules ?? { start: "09:00", finish: "17:00", lateMinutes: 10, workDays: [1, 2, 3, 4, 5], ...model?.rules, lat: undefined, lng: undefined, radius: 150, outside: "block", timeZone: "Australia/Sydney", breaks: (model?.rules.breaks ?? []).map((b) => ({ ...b })) });
  const [note, setNote] = useState("");
  const set = (c: Partial<AttRules>) => setR((o) => ({ ...o, ...c }));
  const changed = !division || JSON.stringify(r) !== JSON.stringify(division.rules) || from !== today;
  const here = async () => { setNote("Finding this device…"); const p = await whereAmI(); if (!p) { setNote("This device gave no location."); return; } set({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) }); setNote(`Set to where this device is now (accurate to ${Math.round(p.accuracy)} m). Check it on the map.`); };
  const point = r.lat != null && r.lng != null;
  return <Modal open width="max-w-2xl" title={division ? division.name : "Add a division"} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button disabled={busy || !name.trim() || !point} onClick={() => void save("division", { ...(division ? { id: division.id } : {}), name, address, state, active, locationId: place || null, ...(changed ? { startsOn: from, rules: r } : {}) }, onClose)} data-testid="save-division">Save</Button></>}>
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Name" required><TextInput value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="division-name" /></Field>
        <Field label="State" hint="For its public holidays"><Select value={state} onChange={(e) => setState(e.target.value)}>{STATES.map((s) => <option key={s}>{s}</option>)}</Select></Field></div>
      <Field label="Address"><TextInput value={address} maxLength={200} onChange={(e) => setAddress(e.target.value)} /></Field>
      <Field label="Work location" hint="Filled in on a Job form when a department of this division is chosen."><Select value={place} onChange={(e) => setPlace(e.target.value)} data-testid="division-location"><option value="">Not linked</option>{places.filter((l) => l.isActive || l.id === place).map((l) => <option key={l.id} value={l.id}>{l.name}{l.isActive ? "" : " (inactive)"}</option>)}</Select></Field>
      <Toggle checked={active} onChange={setActive} label="Active" />
      <hr className="border-background-200" />
      <Field label="Everything below applies from" hint="Past days are never changed."><TextInput type="date" min={today} value={from} required onChange={(e) => setFrom(e.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-3"><Field label="Latitude" required><TextInput type="number" step="any" value={r.lat ?? ""} onChange={(e) => set({ lat: num(e.target.value) })} data-testid="division-lat" /></Field><Field label="Longitude" required><TextInput type="number" step="any" value={r.lng ?? ""} onChange={(e) => set({ lng: num(e.target.value) })} data-testid="division-lng" /></Field>
        <Field label="Radius (metres)"><TextInput type="number" min={20} max={5000} value={r.radius ?? ""} onChange={(e) => set({ radius: num(e.target.value) })} data-testid="division-radius" /></Field></div>
      <div className="flex flex-wrap items-center gap-3 text-sm"><Button size="sm" variant="outline" icon="ri-map-pin-line" onClick={() => void here()}>Use this device's location</Button>
        {point ? <a className="underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=18/${r.lat}/${r.lng}`}>See the point on a map</a> : null}<span className="text-foreground-600">{note}</span></div>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Outside the radius"><Select value={r.outside ?? "block"} onChange={(e) => set({ outside: e.target.value as "block" | "flag" })}><option value="block">Block the punch</option><option value="flag">Allow and flag it</option></Select></Field>
        <Field label="Time zone"><Select value={r.timeZone ?? ""} onChange={(e) => set({ timeZone: e.target.value })}>{ZONES.map((z) => <option key={z} value={z}>{z.replace("Australia/", "")}</option>)}</Select></Field></div>
      <HoursEditor r={r} set={set} />
      <div><h3 className="mb-2 text-sm font-semibold text-foreground-950">Breaks</h3><BreaksEditor value={r.breaks ?? []} onChange={(b) => set({ breaks: b })} /></div>
    </div>
  </Modal>;
}

function DepartmentDrawer({ item, config, busy, save, onClose }: { item: AttConfig["departments"][number] | null; config: AttConfig; busy: boolean; save: Save; onClose: () => void }) {
  const [division, setDivision] = useState(item?.divisionId ?? config.divisions[0]?.id ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [manager, setManager] = useState(item?.managerId ?? "");
  const [active, setActive] = useState(item?.active ?? true);
  return <Modal open title={item ? item.name : "Add a department"} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !name.trim()} onClick={() => void save("department", { ...(item ? { id: item.id } : {}), divisionId: division, name, managerId: manager || null, active }, onClose)} data-testid="save-department">Save</Button></>}>
    <div className="space-y-4"><Field label="Division"><Select value={division} disabled={!!item} onChange={(e) => setDivision(e.target.value)}>{config.divisions.filter((d) => d.active || d.id === division).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      <Field label="Name" required><TextInput value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="department-name" /></Field>
      <Field label="Manager" hint="Sees this department's attendance and decides its requests."><Select value={manager} onChange={(e) => setManager(e.target.value)}><option value="">No manager</option>{config.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
      <Toggle checked={active} onChange={setActive} label="Active" /></div>
  </Modal>;
}

function PersonDrawer({ person, config, busy, save, onClose }: { person: AttConfig["people"][number]; config: AttConfig; busy: boolean; save: Save; onClose: () => void }) {
  const today = config.divisions.find((d) => d.id === person.divisionId)?.today ?? "";
  const [division, setDivision] = useState(person.divisionId);
  const [department, setDepartment] = useState(person.departmentId ?? "");
  const [allowed, setAllowed] = useState(person.allowed);
  const [anywhere, setAnywhere] = useState(person.anywhere);
  const [from, setFrom] = useState(today);
  return <Modal open title={showName(person.name)} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save("person", { id: person.id, divisionId: division, departmentId: department || null, allowed, anywhere, startsOn: from }, onClose)} data-testid="save-person">Save</Button></>}>
    <div className="space-y-4"><Field label="Applies from" hint="Past days are never changed."><TextInput type="date" min={today} value={from} required onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label="Main division"><Select value={division} onChange={(e) => { setDivision(e.target.value); setDepartment(""); }}>{config.divisions.filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      <Field label="Department"><Select value={department} onChange={(e) => setDepartment(e.target.value)}><option value="">No department</option>{config.departments.filter((d) => d.divisionId === division && d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      {config.divisions.length > 1 ? <div><p className="mb-1.5 text-label font-medium text-foreground-800">May also punch in at</p>{config.divisions.filter((d) => d.active && d.id !== division).map((d) => <label key={d.id} className="mr-4 inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={allowed.includes(d.id)} onChange={(e) => setAllowed((o) => (e.target.checked ? [...o, d.id] : o.filter((x) => x !== d.id)))} />{d.name}</label>)}</div> : null}
      <Toggle checked={anywhere} onChange={setAnywhere} label="Works from anywhere (no location check)" /></div>
  </Modal>;
}

function Rows({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  if (empty) return <div className="fade-in rounded-card border border-background-200 bg-background-50"><EmptyState title={empty} /></div>;
  return <HrRows><thead><tr>{head.map((h, i) => <th key={h || i}>{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>{children}</tbody></HrRows>;
}
const TABS = [{ id: "general", label: "Attendance" }, { id: "divisions", label: "Divisions" }, { id: "departments", label: "Departments" }, { id: "people", label: "People" }, { id: "app", label: "Desktop app" }, { id: "pay", label: "Pay schedule" }, { id: "log", label: "Changes" }];

export default function AttendanceSettingsPage() {
  const [config, setConfig] = useState<AttConfig | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // the open tab is in the address, so other screens can open it; ?person=<id> opens that person's place
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((x) => x.id === params.get("tab")) ? (params.get("tab") as string) : "general", asked = params.get("person");
  const setTab = (id: string) => setParams({ tab: id }, { replace: true });
  const [form, setForm] = useState<AttSettings | null>(null);
  const [drawer, setDrawer] = useState<{ kind: "division" | "department" | "person"; id: string | null } | null>(null);
  const [own, setOwn] = useState<{ at: Scope; base: AttRules } | null>(null);
  const [qr, setQr] = useState<{ id: string; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const [upload, setUpload] = useState<{ file: File | null; version: string; notes: string; signature: string } | null>(null);
  const take = (c: AttConfig) => { setConfig(c); setForm(c.settings); };
  const load = useCallback(async () => { try { take(await attConfig()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The settings could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (asked && config?.people.some((p) => p.id === asked)) { setDrawer({ kind: "person", id: asked }); setParams({ tab: "people" }, { replace: true }); } }, [asked, config, setParams]);
  useDataChanged(() => { if (!drawer && !own && !upload && JSON.stringify(form) === JSON.stringify(config?.settings)) void load(); });
  const save: Save = async (action, p, done) => {
    setBusy(true); setError("");
    try { take(await saveConfig(action, p)); done?.(); announceDataChanged(); } catch (e) { setError(e instanceof Error ? e.message : "The settings could not be saved."); } finally { setBusy(false); }
  };
  const send = async () => {
    if (!upload?.file) return;
    setBusy(true); setError("");
    try { await uploadRelease(upload.file, upload.version.trim(), upload.notes, upload.signature.trim()); setUpload(null); await load(); announceDataChanged(); } catch (e) { setError(e instanceof Error ? e.message : "The file could not be uploaded."); } finally { setBusy(false); }
  };
  const head = <><PageHeader title="HR settings" /><SectionTabs active={tab} onChange={setTab} tabs={TABS} /></>;
  if (tab === "pay") return <div data-testid="attendance-settings">{head}<PaySchedulesPanel /></div>;
  if (!config || !form) return <div>{head}{error ? <p role="alert" className="text-sm text-foreground-950">{error}</p> : <LoadingState variant="steps" rows={5} columns={3} label="Loading the settings" />}</div>;
  const s = config.settings, divisionName = (id: string) => config.divisions.find((d) => d.id === id)?.name ?? "", divisionRules = (id: string) => config.divisions.find((d) => d.id === id)?.rules ?? {};
  const alert = error ? <p role="alert" className={`mb-4 ${ALERT}`} data-testid="settings-error">{error}</p> : null;
  const current = config.releases.find((r) => r.current);
  const average = config.storage.average ?? AVERAGE, dirty = JSON.stringify(form) !== JSON.stringify(s);
  const flip = (key: "attendance_on" | "agent_on" | "shots_on" | "download_on", label: string, hint: string, needs = "") => <div className="flex items-start justify-between gap-4 border-b border-background-200 py-3 last:border-0"><div><p className="text-sm font-semibold text-foreground-950">{label}</p><p className="text-sm text-foreground-600">{hint}</p>{needs && !s[key] ? <p className="text-sm font-semibold text-foreground-950" data-testid={`needs-${key}`}>Switch on {needs} first.</p> : null}</div>
    <span data-testid={`switch-${key}`}><Toggle checked={s[key]} disabled={busy || (!!needs && !s[key])} onChange={(v) => void save("settings", { [key]: v })} /></span></div>;
  const next = (n: { startsOn: string } | null) => (n ? <span className="mt-1 block text-xs text-foreground-950">New rules from {fmtDate(n.startsOn)}</span> : null);
  const people = config.people.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));

  return <div data-testid="attendance-settings">
    {head}
    {!drawer && !own && !upload ? alert : null}
    {tab === "general" ? <div className="grid gap-5 lg:grid-cols-2">
      <section>{flip("attendance_on", "Attendance", "Staff can punch in and out, and see My attendance.")}{flip("agent_on", "Desktop agent", "The desktop app records active and idle time while punched in.", s.attendance_on ? "" : "Attendance")}
        {flip("shots_on", "Screenshots", "The desktop app takes screenshots while punched in, never on a break.", s.agent_on ? "" : s.attendance_on ? "Desktop agent" : "Attendance, then Desktop agent")}{flip("download_on", "Download link", "Staff on a computer see “Get the desktop app” in their menu.")}</section>
      <section><div className="grid gap-4 sm:grid-cols-2">
        <Field label="Screenshot every"><Select value={form.shot_seconds} onChange={(e) => setForm({ ...form, shot_seconds: Number(e.target.value) })}>{INTERVALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Idle after (minutes)"><TextInput type="number" min={1} max={60} value={form.idle_minutes} onChange={(e) => setForm({ ...form, idle_minutes: Number(e.target.value) })} /></Field>
        {/*
        -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in HR settings.
        */}
        <Field label="Time to start the computer (minutes)" hint="After a punch in, 0 to 30. Later than that shows as Computer not started. It never changes hours or pay."><TextInput type="number" min={0} max={30} value={form.start_minutes} onChange={(e) => setForm({ ...form, start_minutes: Number(e.target.value) })} data-testid="start-minutes" /></Field>
        <Field label="Keep screenshots (days)"><TextInput type="number" min={1} max={365} value={form.shot_days} onChange={(e) => setForm({ ...form, shot_days: Number(e.target.value) })} /></Field>
        <Field label="Keep idle data (days)"><TextInput type="number" min={1} max={730} value={form.idle_days} onChange={(e) => setForm({ ...form, idle_days: Number(e.target.value) })} /></Field></div>
        {/*
        -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in HR settings.
        */}
        <p className="mt-3 text-sm text-foreground-600">Changing the screenshots, the idle time or the days makes a new notice. Give staff the new paper to sign first.</p>
        {/*
        -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in HR settings.
        */}
        <div className="mt-3 flex gap-2"><Button disabled={busy || !dirty} onClick={() => void save("settings", { shot_seconds: form.shot_seconds, idle_minutes: form.idle_minutes, start_minutes: form.start_minutes, shot_days: form.shot_days, idle_days: form.idle_days })} data-testid="save-settings">Save</Button>{dirty ? <Button variant="outline" onClick={() => setForm(s)}>Undo</Button> : null}</div>
        <h3 className="mt-6 text-sm font-semibold text-foreground-950">Storage for one person, one screen, a month</h3>
        <ul className="mt-1 text-sm text-foreground-700">{INTERVALS.map(([v, l]) => { const x = storagePerMonth(v, average); return <li key={v} className={v === form.shot_seconds ? "font-semibold" : ""}>Every {l}: about {x.files.toLocaleString("en-AU")} pictures, {mb(x.bytes)}</li>; })}</ul>
        <p className="mt-1 text-xs text-foreground-500">{config.storage.average ? `From your own pictures (${mb(config.storage.average)} each on average).` : "An estimate until there are real pictures."} Now stored: {config.storage.files.toLocaleString("en-AU")} pictures, {mb(config.storage.bytes)}.</p></section>
    </div> : null}
    {tab === "divisions" ? <><div className="mb-3 flex justify-end"><Button icon="ri-add-line" onClick={() => setDrawer({ kind: "division", id: null })} data-testid="add-division">Add a division</Button></div>
      <Rows head={["Division", "Location", "Hours and breaks", ""]}>{config.divisions.map((d) => <tr key={d.id}><td><p className="font-semibold text-foreground-950">{d.name} {d.active ? null : <Badge>Not active</Badge>}</p><p className="text-foreground-600">{d.address}</p></td>
        <td>{d.rules.radius} m · {d.rules.outside === "flag" ? "allow and flag" : "block outside"}<span className="block text-xs text-foreground-600">{d.rules.timeZone?.replace("Australia/", "")} time</span></td><td>{summary(d.rules)}{next(d.next)}{d.holidays ? null : <span className="mt-1 block text-xs text-foreground-950">No public holidays loaded for {d.state}</span>}</td>
        <td><span className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setDrawer({ kind: "division", id: d.id })}>Edit</Button><Button size="sm" variant="outline" icon="ri-qr-code-line" disabled={!d.active} onClick={() => setQr({ id: d.id, name: d.name })} data-testid="open-office-qr">Office QR</Button></span></td></tr>)}</Rows></> : null}
    {qr ? <OfficeQr division={qr} on={s.attendance_on} onClose={() => { setQr(null); void load(); }} /> : null}
    {tab === "departments" ? <><div className="mb-3 flex justify-end"><Button icon="ri-add-line" onClick={() => setDrawer({ kind: "department", id: null })} data-testid="add-department">Add a department</Button></div>
      <Rows head={["Department", "Division", "Manager", "Own hours and breaks", ""]} empty={config.departments.length ? undefined : "No departments yet."}>{config.departments.map((d) => <tr key={d.id}><td data-label="" className="font-semibold text-foreground-950">{d.name} {d.active ? null : <Badge>Not active</Badge>}</td><td>{divisionName(d.divisionId)}</td><td>{d.manager ?? "–"}</td><td>{summary(d.rules) || "Same as the division"}{next(d.next)}</td>
        <td><span className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setDrawer({ kind: "department", id: d.id })}>Edit</Button><Button size="sm" variant="outline" onClick={() => setOwn({ at: { scope: "department", id: d.id, name: d.name, rules: d.rules, today: config.divisions.find((x) => x.id === d.divisionId)?.today ?? "" }, base: divisionRules(d.divisionId) })}>Hours</Button></span></td></tr>)}</Rows></> : null}
    {tab === "people" ? <><div className="mb-3 w-full sm:w-64"><TextInput type="search" aria-label="Search" placeholder="Search a person" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {/*
      -- rule-policy: technical one-consent 2026-12-25 owner (ONE-CONSENT): consent is recorded at onboarding, so there is no column for it.
      */}
      <Rows head={["Person", "Division", "Manager", "Own hours and breaks", ""]} empty={people.length ? undefined : "Nobody found."}>{people.map((p) => <tr key={p.id}><td data-label="" className="font-semibold text-foreground-950">{showName(p.name)}<PersonLine profileId={p.id} /></td>
        <td>{divisionName(p.divisionId)}{p.departmentId ? ` · ${config.departments.find((d) => d.id === p.departmentId)?.name ?? ""}` : ""}{p.allowed.length ? <span className="block text-xs text-foreground-600">Also {p.allowed.map(divisionName).join(", ")}</span> : null}{p.anywhere ? <span className="block text-xs text-foreground-600">Works from anywhere</span> : null}{p.nextPlace ? <span className="block text-xs text-foreground-950">{divisionName(p.nextPlace.divisionId)} from {fmtDate(p.nextPlace.startsOn)}</span> : null}</td>
        <td>{p.manager ?? "–"}</td><td>{summary(p.rules) || "Same as the division"}{next(p.next)}</td>
        <td><span className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setDrawer({ kind: "person", id: p.id })}>Edit</Button><Button size="sm" variant="outline" onClick={() => setOwn({ at: { scope: "person", id: p.id, name: p.name, rules: p.rules, today: config.divisions.find((x) => x.id === p.divisionId)?.today ?? "" }, base: { ...divisionRules(p.divisionId), ...config.departments.find((d) => d.id === p.departmentId)?.rules } })}>Hours</Button></span></td></tr>)}</Rows></> : null}
    {tab === "app" ? <div className="space-y-5">
      {current ? <Card className={`p-4 ${s.download_on ? "" : "border-background-300 bg-background-100"}`}><div className="flex items-center justify-between gap-4" data-testid="download-note"><div className="text-sm"><p className="font-semibold text-foreground-950">{s.download_on ? `Staff on a computer can download ${current.version} from their menu.` : `Uploaded ${current.version}. Staff cannot see it until you switch on Download link.`}</p>
        <p className="text-foreground-700">Download link needs no other switch.{s.attendance_on && s.agent_on ? "" : ` The app records nothing until ${s.attendance_on ? "Desktop agent is" : "Attendance and Desktop agent are"} on.`}</p></div>
        <span className="flex shrink-0 items-center gap-2 text-sm font-semibold text-foreground-900" data-testid="download-switch">Download link<Toggle checked={s.download_on} disabled={busy} onChange={(v) => void save("settings", { download_on: v })} /></span></div></Card> : null}
      <Card className="p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-heading text-base font-semibold text-foreground-950">Versions</h2><Button variant="outline" icon="ri-upload-2-line" onClick={() => setUpload({ file: null, version: "", notes: "", signature: "" })} data-testid="upload-version">Upload a version</Button></div>
        {config.releases.length ? <ul className="mt-3 divide-y divide-background-200 text-sm">{config.releases.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2"><span><b>{r.version}</b> · {mb(r.bytes)} · {fmtDateTime(r.at)} {r.current ? <Badge tone="success">Current</Badge> : null} {r.signed ? <Badge>Installs by itself</Badge> : <Badge>Download only</Badge>}<span className="block break-all text-xs text-foreground-500">SHA-256 {r.sha256}</span></span>
          {r.current ? null : <Button size="sm" variant="outline" disabled={busy} onClick={() => void save("release_current", { id: r.id })}>Make current</Button>}</li>)}</ul> : <p className="mt-2 text-sm text-foreground-600">No version yet. Upload the Windows installer first.</p>}</Card>
      <div><h2 className="mb-2 font-heading text-base font-semibold text-foreground-950">Computers</h2><Rows head={["Person", "Computer", "Version", "Last seen", ""]} empty={config.devices.length ? undefined : "No computers linked yet."}>{config.devices.map((d) => <tr key={d.id}><td data-label="">{showName(d.person)}</td><td>{d.name}<span className="block text-xs text-foreground-600">{d.os}</span></td><td>{d.version}{!d.cancelledAt && (d.autoStart === "off" || d.autoStart === "blocked") ? <span className="block text-xs text-foreground-950">Auto-start is off{d.autoStart === "blocked" ? ": blocked by Windows" : ""}</span> : null}</td>
        <td>{d.online ? "Online" : d.lastSeenAt ? fmtDateTime(d.lastSeenAt) : "Never"}</td><td>{d.cancelledAt ? <span className="text-foreground-600">Cancelled{d.why ? `: ${d.why}` : ""}{d.byAdmin ? <button type="button" className="ml-2 cursor-pointer underline" disabled={busy} onClick={() => void save("device_allow", { id: d.id })}>Allow again</button> : null}</span> : <Button size="sm" variant="outline" disabled={busy} onClick={() => void save("device_cancel", { id: d.id })} data-testid="cancel-device">Cancel this computer</Button>}</td></tr>)}</Rows></div>
      {config.notice ? <Card className="p-5"><h2 className="mb-1 font-heading text-base font-semibold text-foreground-950">The full notice (keep the paper copy the same)</h2><p className="mb-3 text-sm text-foreground-600">Version {config.notice.version} · {fmtDateTime(config.notice.date)}</p><NoticeText lines={config.notice.lines} /></Card> : null}
    </div> : null}
    {tab === "log" ? <Rows head={["When", "What", "Who", "By"]} empty={config.log.length ? undefined : "No changes yet."}>{config.log.map((l, i) => <tr key={l.at + i}><td data-label="">{fmtDateTime(l.at)}</td><td>{LOG[l.action] ?? l.action}<LogDetail detail={l.detail} /></td><td>{l.person ?? ""}</td><td>{l.by}</td></tr>)}</Rows> : null}

    {drawer?.kind === "division" ? <DivisionDrawer division={config.divisions.find((d) => d.id === drawer.id) ?? null} config={config} busy={busy} save={save} onClose={() => { setDrawer(null); setError(""); }} /> : null}
    {drawer?.kind === "department" ? <DepartmentDrawer item={config.departments.find((d) => d.id === drawer.id) ?? null} config={config} busy={busy} save={save} onClose={() => { setDrawer(null); setError(""); }} /> : null}
    {drawer?.kind === "person" ? <PersonDrawer person={config.people.find((d) => d.id === drawer.id)!} config={config} busy={busy} save={save} onClose={() => { setDrawer(null); setError(""); }} /> : null}
    {own ? <OwnRules at={own.at} base={own.base} busy={busy} save={save} onClose={() => { setOwn(null); setError(""); }} /> : null}
    {upload ? <Modal open title="Upload a version" busy={busy ? "Uploading" : undefined} onClose={() => { setUpload(null); setError(""); }} footer={<><Button variant="outline" onClick={() => setUpload(null)}>Cancel</Button><Button disabled={busy || !upload.file || !/^\d+\.\d+\.\d+$/.test(upload.version.trim())} onClick={() => void send()} data-testid="upload-send">Upload</Button></>}>
      <div className="space-y-4">{alert}<Field label="Windows installer (.exe)" required><input className={FILE} type="file" accept=".exe" onChange={(e) => { const f = e.target.files?.[0] ?? null; setUpload({ ...upload, file: f, version: upload.version || (f?.name.match(/\d+\.\d+\.\d+/)?.[0] ?? "") }); }} data-testid="upload-file" /></Field>
        <Field label="Version" required hint="Like 1.0.0"><TextInput value={upload.version} onChange={(e) => setUpload({ ...upload, version: e.target.value })} /></Field><Field label="What is new"><TextInput value={upload.notes} maxLength={1000} onChange={(e) => setUpload({ ...upload, notes: e.target.value })} /></Field>
        <Field label="Update signature" hint="The text of the .sig file made with the installer. Without it staff can download this version, but it never installs by itself."><TextArea rows={3} value={upload.signature} onChange={(e) => setUpload({ ...upload, signature: e.target.value })} /></Field></div></Modal> : null}
    {error && (drawer || own) ? <div role="alert" className="fixed bottom-20 right-4 z-[90] max-w-md rounded-md border border-primary-300 bg-background-50 px-4 py-3 text-sm text-foreground-950 shadow-lg" data-testid="settings-error">{error}</div> : null}
  </div>;
}

/** What changed, old to new, in plain words where the values are simple. */
function LogDetail({ detail }: { detail: Record<string, unknown> }) {
  const plain = (v: unknown): string => (v === null || v === undefined || v === "" ? "nothing" : v === true ? "on" : v === false ? "off" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const changed = detail.changed as Record<string, { from: unknown; to: unknown }> | undefined;
  const from = (detail.from ?? {}) as Record<string, unknown>, to = (detail.to ?? {}) as Record<string, unknown>;
  const lines = changed ? Object.entries(changed).map(([k, v]) => `${k.replace(/_/g, " ")}: ${plain(v.from)} to ${plain(v.to)}`)
    : Object.keys(to).filter((k) => !/_?id$|created|updated/i.test(k) && JSON.stringify(from[k]) !== JSON.stringify(to[k])).map((k) => `${k.replace(/_/g, " ")}: ${k === "breaks" ? summary({ breaks: (from[k] as BreakRule[]) ?? [] }) + " to " + summary({ breaks: (to[k] as BreakRule[]) ?? [] }) : `${plain(from[k])} to ${plain(to[k])}`}`);
  const head = [detail.name, detail.version, detail.device].filter((x) => typeof x === "string").join(" "), day = typeof detail.startsOn === "string" ? `from ${fmtDate(detail.startsOn)}` : "";
  return <span className="block text-xs text-foreground-600">{[head, day, ...lines].filter(Boolean).join(" · ")}</span>;
}
