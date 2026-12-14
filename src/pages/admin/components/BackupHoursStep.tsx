// BACKUP-CLASSES (owner 2026-12-14: "lets ask here for backup hrs when needed"; "u can create new screen and ask"): the Add to batch step
// "Backup hours". A unit the weekly class times leave short (a public holiday or break on a class day) gets backup classes here.
// PREREQ-BACKUP-RULE (owner 2026-12-14: "in backup give me same view as other prereq and regular weekly"; "if one day is missing 2 day or
// 3 days"; "Ask same for regular batch also"; "Allow backup with two option adding day or extra hrs"; then "Make logic proper plz without
// trainer who will be assigned extending hrs show who will be extended. remove one week at time plz"): for the PreReq and the Regular batch,
// every holiday week is made up one way, kept on the batch for its later weeks / runs: add a day (the slots, in order) or extra hours right
// after the class on the class days left that week. Every backup shows the trainer and room who take it: extra hours go to the trainer and
// room of the class they extend; an added day to the batch's own.
// rule-policy: technical prereq-backup-rule 2026-12-14 owner (PREREQ-BACKUP-RULE): 4 h blocks as the week grid; the database checks each class; no configurable value.
import { addDays, EXTRA_HOURS, overlaps, rulePreview, type BackupHow, type BackupRule, type ClassRow, type ShortUnit, backupSide as sideOf } from "@/pages/admin/lib/placement";

type Side = "regular" | "prerequisite";
const BLOCKS = [{ label: "Morning", start: "09:00", end: "13:00" }, { label: "Afternoon", start: "13:00", end: "17:00" }, { label: "Evening", start: "17:00", end: "21:00" }];
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const wdOf = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

export default function BackupHoursStep({ short, rule, onRule, classRows, staff, nameOf, today, checking, error }: {
  short: ShortUnit[]; rule: Record<Side, BackupRule>; onRule: (side: Side, r: BackupRule) => void;
  /** the weekly class times of each side, with each class day's trainer and room when known */
  classRows: Record<Side, ClassRow[]>;
  /** the batch's own trainer / room per side (an added day) */
  staff: Record<Side, { trainer: string; room: string }>;
  nameOf: (kind: "trainer" | "room", id: string | null | undefined) => string;
  today: string; checking: boolean; error: string }) {
  const sides = (["prerequisite", "regular"] as Side[]).filter((s) => short.some((u) => sideOf(u) === s));
  const cell = "flex h-9 w-full items-center justify-center rounded-md border text-[10px] font-semibold";

  // who takes a backup: extra hours = the trainer and room of the class it extends (that day's last class); an added day = the batch's own
  const whoOf = (side: Side, date: string, extra: boolean) => {
    const day = classRows[side].filter((r) => r.weekday === wdOf(date)).sort((a, b) => b.end.localeCompare(a.end))[0];
    const t = (extra && day?.trainerId) || staff[side].trainer, rm = (extra && day?.roomId) || staff[side].room;
    return `${nameOf("trainer", t)} · ${nameOf("room", rm)}`;
  };

  // the slots grid (no dates): tap blocks in the order they should be used; class blocks are not offered
  const ruleGrid = (side: Side, rows: ClassRow[]) => {
    const r = rule[side];
    const at = (wd: number, b: { start: string }) => r.slots.findIndex((s) => s.weekday === wd && s.start === b.start);
    const toggle = (wd: number, b: { start: string; end: string }) => {
      const i = at(wd, b);
      onRule(side, { ...r, slots: i >= 0 ? r.slots.filter((_s, k) => k !== i) : [...r.slots, { weekday: wd, start: b.start, end: b.end }] });
    };
    return <div className="grid grid-cols-[4.5rem_repeat(7,minmax(0,1fr))] gap-1" data-testid="placement-backup-rule-grid">
      <span />{WD.map((d) => <span key={d} className="text-center text-[10px] font-semibold text-foreground-600">{d}</span>)}
      {BLOCKS.map((b) => <div key={b.start} className="contents">
        <span className="self-center text-[10px] font-semibold text-foreground-600">{b.label}<br /><span className="font-normal">{b.start}–{b.end}</span></span>
        {WD.map((_d, i) => {
          const wd = i + 1, k = at(wd, b), isClass = overlaps(rows, wd, b);
          return <button key={wd} type="button" disabled={isClass} onClick={() => toggle(wd, b)} data-testid="placement-backup-slot"
            title={isClass ? "A class of the batch" : k >= 0 ? `Backup slot ${k + 1} (tap to remove)` : "Use this block for backups"}
            className={`${cell} ${k >= 0 ? "border-emerald-500 bg-emerald-500 text-white" : isClass ? "border-background-200 bg-background-100 text-foreground-400" : "border-background-300 bg-white text-foreground-400 hover:border-primary-400"}`}>
            {k >= 0 ? k + 1 : isClass ? <i className="ri-book-open-line text-sm" aria-hidden="true" /> : "+"}<span className="sr-only">{isClass ? "Class" : ""}</span></button>;
        })}
      </div>)}
    </div>;
  };

  return <section className="space-y-3" data-testid="placement-backup">
    <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
      Some units lose class days to public holidays or breaks. Choose how every holiday week makes up its lost hours: add a day, or extra hours after class. Each backup below shows the trainer and room who take it. Next stays grey until every week is covered.
      <span className="mt-1 block text-[11px]"><i className="ri-book-open-line" aria-hidden="true" /> a class of the batch · numbers = the order the blocks are used</span></p>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p> : null}
    {sides.map((side) => {
      const units = short.filter((u) => sideOf(u) === side), rows = classRows[side];
      const r = rule[side], how: BackupHow = r.how ?? "day";
      const preview = rulePreview(units, rows, r, today);
      const pill = (on: boolean) => `flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold ${on ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700"}`;
      return <div key={side} className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid="placement-backup-side">
        <p className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className={`rounded px-1.5 text-[11px] font-semibold ${side === "prerequisite" ? "bg-sky-100 text-sky-900" : "bg-primary-100 text-primary-900"}`}>{side === "prerequisite" ? "PreReq" : "Regular"}</span>
          {units.map((u) => <span key={u.code} className="text-foreground-800"><b>{u.code}</b> {u.hours} h short</span>)}
        </p>
        <p className="text-xs text-foreground-700">Used for every holiday week of {side === "prerequisite" ? "this run and the PreReq batch's later runs" : "this Regular batch, as long as it runs"}.</p>
        <fieldset className="flex flex-wrap gap-2 text-xs" data-testid="placement-backup-how">
          <legend className="sr-only">Make up the lost hours by</legend>
          {([["day", "Add a day"], ["hours", "Extra hours on the class days"]] as [BackupHow, string][]).map(([h, label]) =>
            <label key={h} className={pill(how === h)}>
              <input type="radio" name={`backup-how-${side}`} checked={how === h} onChange={() => onRule(side, { ...r, how: h, extra: r.extra ?? 1 })} className="accent-primary-600" />{label}</label>)}
        </fieldset>
        {how === "hours" ? <label className="flex flex-wrap items-center gap-2 text-xs text-foreground-700">
          Up to
          <select value={r.extra ?? 1} onChange={(e) => onRule(side, { ...r, how: "hours", extra: Number(e.target.value) })} data-testid="placement-backup-extra"
            className="rounded-md border border-background-300 px-2 py-1 text-xs font-semibold">
            {EXTRA_HOURS.map((h) => <option key={h} value={h}>{h} h</option>)}</select>
          more, straight after the class, on each class day left in a week that loses class days (only the hours that week lost). The trainer and room of that class take the extra hours.
        </label> : <>
          <p className="text-xs text-foreground-700">Tap the blocks to use, in order (1 first). Each week that loses class days takes as many as it lost (1, 2 or 3 days); a block on a holiday is skipped and the next one used. The batch&rsquo;s own trainer and room take them.</p>
          {ruleGrid(side, rows)}</>}
        <ul className="space-y-1 text-xs" data-testid="placement-backup-weeks">
          {preview.map((wk) => <li key={wk.w} className={`rounded-lg border px-2 py-1.5 ${wk.left > 0 ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50/60"}`} data-testid="placement-backup-week">
            <b>Week {shortDay(wk.w)} – {shortDay(addDays(wk.w, 6))}</b> · lost {wk.lost.map(shortDay).join(", ")} ({wk.hours} h)
            {wk.picks.map((p) => <span key={`${p.date}${p.start}`} className="mt-0.5 block text-foreground-800" data-testid="placement-backup-pick">
              <i className="ri-check-line text-emerald-700" aria-hidden="true" /> {shortDay(p.date)} {p.start}–{p.end} · <b>{whoOf(side, p.date, how === "hours")}</b></span>)}
            {wk.left > 0 ? <span className="mt-0.5 block font-semibold text-amber-900">{wk.left} h still to place: {how === "hours" ? "pick more hours, or Add a day" : "add more blocks"}</span> : null}</li>)}
        </ul>
      </div>;
    })}
    {checking ? <p className="text-xs text-foreground-500">Checking the hours…</p> : null}
  </section>;
}
