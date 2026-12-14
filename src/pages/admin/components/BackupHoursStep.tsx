// BACKUP-CLASSES (owner 2026-12-14: "lets ask here for backup hrs when needed"; "when we are taking hrs for room and trainer we ask for
// backup class hrs so no issue and we settle down those hrs"; "u can create new screen and ask"): the Add to batch step "Backup hours".
// A unit the weekly class times leave short (a public holiday or break on a class day) gets backup classes here: a day inside its dates
// (holidays and breaks left out), a 4 h block, its trainer and room. They are saved with the batch as one-off classes of that unit.
// rule-policy: technical backup-classes 2026-12-14 owner (BACKUP-CLASSES): 4 h blocks as the week grid; the database checks each class; no configurable value.
import type { BackupClass, ResOpt, ShortUnit } from "@/pages/admin/lib/placement";

const BLOCKS = [{ label: "Morning", start: "09:00", end: "13:00" }, { label: "Afternoon", start: "13:00", end: "17:00" }, { label: "Evening", start: "17:00", end: "21:00" }];
import { BACKUP_BLOCK_H as BLOCK_H } from "@/pages/admin/lib/placement";
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const daysIn = (u: ShortUnit, today: string) => {
  const out: string[] = [];
  for (let t = Date.parse(`${u.from}T00:00:00Z`); t <= Date.parse(`${u.to}T00:00:00Z`); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d >= today && !u.offDays.includes(d)) out.push(d);
  }
  return out;
};

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const mondayOf = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`); return iso(t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000); };
const addDays = (d: string, n: number) => iso(Date.parse(`${d}T00:00:00Z`) + n * 86400000);
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export default function BackupHoursStep({ short, value, onChange, staff, today, checking, error, weekdays, dayHours }: { short: ShortUnit[]; value: BackupClass[];
  weekdays: Record<"regular" | "prerequisite", number[]>;
  /** PREREQ-BACKUP-WEEKS: class hours of one class day (the week's hours / its days), to show the hours a week lost. */
  dayHours?: Record<"regular" | "prerequisite", number>;
  onChange: (v: BackupClass[]) => void; staff: Record<"regular" | "prerequisite", { trainers: ResOpt[]; rooms: ResOpt[]; trainer: string; room: string }>;
  today: string; checking: boolean; error: string }) {
  const sel = "block w-full min-w-0 rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm";
  const units = short.filter((u, i) => short.findIndex((x) => x.code === u.code && x.type === u.type) === i);
  const wkH = (u: ShortUnit) => dayHours?.[u.type === "prerequisite" ? "prerequisite" : "regular"] || BLOCK_H;
  const rowsOf = (code: string) => value.map((b, i) => ({ b, i })).filter((x) => x.b.code === code);
  const setRow = (i: number, patch: Partial<BackupClass>) => onChange(value.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  const add = (u: ShortUnit, date?: string) => {
    const s = staff[u.type === "prerequisite" ? "prerequisite" : "regular"];
    onChange([...value, { code: u.code, date: date ?? daysIn(u, today)[0] ?? "", start: BLOCKS[0].start, end: BLOCKS[0].end, trainerId: s.trainer, roomId: s.room }]);
  };
  return <section className="space-y-3" data-testid="placement-backup">
    <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
      Some units lose class days to public holidays or breaks. Add backup classes so each unit still gets its hours; Next stays grey until every unit is covered.</p>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p> : null}
    {units.map((u) => {
      const rows = rowsOf(u.code), got = rows.length * BLOCK_H, ok = got >= u.hours, s = staff[u.type === "prerequisite" ? "prerequisite" : "regular"];
      const days = daysIn(u, today);
      // where the hours go: class days of the week that fall on a holiday / break inside the unit's dates
      const wd = weekdays[u.type === "prerequisite" ? "prerequisite" : "regular"];
      const lost = u.offDays.filter((d) => d >= u.from && d <= u.to && wd.includes(((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1));
      const rowEl = ({ b, i }: { b: BackupClass; i: number }) => <div key={i} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1.5" data-testid="placement-backup-row">
          <select className={sel} value={b.date} aria-label="Day" onChange={(e) => setRow(i, { date: e.target.value })}>
            {!b.date ? <option value="">Pick a day</option> : null}{days.map((d) => <option key={d} value={d}>{day(d)}</option>)}</select>
          <select className={sel} value={b.start} aria-label="Block" onChange={(e) => { const k = BLOCKS.find((x) => x.start === e.target.value) ?? BLOCKS[0]; setRow(i, { start: k.start, end: k.end }); }}>
            {BLOCKS.map((k) => <option key={k.start} value={k.start}>{k.label} {k.start}–{k.end}</option>)}</select>
          <select className={sel} value={b.trainerId} aria-label="Trainer" onChange={(e) => setRow(i, { trainerId: e.target.value })}>
            {!b.trainerId ? <option value="">Trainer</option> : null}{s.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <select className={sel} value={b.roomId} aria-label="Room" onChange={(e) => setRow(i, { roomId: e.target.value })}>
            {!b.roomId ? <option value="">Room</option> : null}{s.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <button type="button" onClick={() => onChange(value.filter((_x, k) => k !== i))} className="rounded p-1 text-foreground-500 hover:bg-background-100" aria-label="Remove this backup class">
            <i className="ri-close-line" aria-hidden="true" /></button>
        </div>;
      // the weeks that changed: a class day lost, or a backup class in it
      const weeks = [...new Set([...lost, ...rows.map((x) => x.b.date).filter(Boolean)].map(mondayOf))].sort();
      return <div key={`${u.type}${u.code}`} className={`space-y-2 rounded-xl border p-3 ${ok ? "border-emerald-300 bg-emerald-50/40" : "border-amber-300 bg-white"}`} data-testid="placement-backup-unit">
        <p className="flex flex-wrap items-center gap-1.5 text-sm"><span className={`rounded px-1.5 text-[11px] font-semibold ${u.type === "prerequisite" ? "bg-sky-100 text-sky-900" : "bg-primary-100 text-primary-900"}`}>{u.type === "prerequisite" ? "PreReq" : "Regular"}</span>
          <b className="text-foreground-950">{u.code}</b><span className="text-foreground-700">· {u.hours} h short · {day(u.from)} – {day(u.to)}</span>
          <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-bold ${ok ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{got} of {u.hours} h</span></p>
        <p className="text-xs text-foreground-700" data-testid="placement-backup-lost">{lost.length ? <>Classes lost to public holidays / breaks: <b>{lost.map(day).join(", ")}</b></> : "The weekly class times give it fewer hours than it needs inside its dates."}</p>
        {/* PREREQ-BACKUP-WEEKS (owner 2026-12-14: "show all weeks where change happened so admin can change here"): each Monday-Sunday week
            that loses a class day or holds a backup class, with its backups; a backup can be added, moved or removed in its week. */}
        {/* // rule-policy: technical prereq-backup-weeks 2026-12-14 owner (PREREQ-BACKUP-WEEKS): changed weeks listed with their backups; the database checks each class; no configurable value. */}
        <div className="space-y-2" data-testid="placement-backup-weeks">
          {weeks.map((w) => {
            const wLost = lost.filter((d) => d >= w && d <= addDays(w, 6)), wRows = rows.filter((x) => x.b.date >= w && x.b.date <= addDays(w, 6));
            const wDays = days.filter((d) => d >= w && d <= addDays(w, 6));
            return <div key={w} className="rounded-lg border border-background-200 bg-white p-2" data-testid="placement-backup-week">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"><b className="text-foreground-900">Week {shortDay(w)} – {shortDay(addDays(w, 6))}</b>
                {wLost.length ? <span className="rounded-full bg-amber-100 px-2 font-semibold text-amber-900">Lost {wLost.map(shortDay).join(", ")} ({wLost.length * wkH(u)} h)</span> : null}
                {wRows.length ? <span className="rounded-full bg-emerald-100 px-2 font-semibold text-emerald-800">Backup {wRows.length * BLOCK_H} h</span> : null}
                <button type="button" disabled={!wDays.length} onClick={() => add(u, wDays[0])} className="ml-auto font-semibold text-primary-700 hover:underline disabled:opacity-50" data-testid="placement-backup-week-add">
                  <i className="ri-add-line mr-0.5" aria-hidden="true" />{wDays.length ? "Add a backup this week" : "No free day this week"}</button></p>
              {wRows.length ? <div className="mt-2 space-y-1.5">{wRows.map(rowEl)}</div> : null}
            </div>; })}
          {rows.filter((x) => !x.b.date).map(rowEl)}
        </div>
        <button type="button" disabled={!days.length} onClick={() => add(u)} className="text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50" data-testid="placement-backup-add">
          <i className="ri-add-line mr-0.5" aria-hidden="true" />{days.length ? "Add a backup class" : "No class day left inside its dates"}</button>
      </div>; })}
    {checking ? <p className="text-xs text-foreground-500">Checking the hours…</p> : null}
  </section>;
}

