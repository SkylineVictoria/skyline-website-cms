// BACKUP-CLASSES (owner 2026-12-14: "lets ask here for backup hrs when needed"; "u can create new screen and ask"): the Add to batch step
// "Backup hours". A unit the weekly class times leave short (a public holiday or break on a class day) gets backup classes here.
// PREREQ-BACKUP-RULE (owner 2026-12-14: "Remove room and trainer and in backup give me same view as other prereq and regular weekly and ask
// for apply this for all upcoming holiday weeks or one at time"; "if one day is missing 2 day or 3 days"): the same day x block grid as the
// weekly class picker, no room / trainer (the batch's own are used). PreReq: "Every holiday week" = backup slots kept on the PreReq batch and
// used, in order, for every week of its runs that loses class days (this run and later ones); "One week at a time" = a grid per holiday week.
// (owner, then: "Ask same for regular batch also": the same choice for the Regular batch; "Allow backup with two option adding day or extra
// hrs": every holiday week is made up either by adding a day (the slots) or by extra hours after the class on the class days left that week.)
// rule-policy: technical prereq-backup-rule 2026-12-14 owner (PREREQ-BACKUP-RULE): 4 h blocks as the week grid; the database checks each class; no configurable value.
import { addDays, BACKUP_BLOCK_H as BLOCK_H, backupSide as sideOf, EXTRA_HOURS, lostWeeks, mondayOf, overlaps, rulePreview, type BackupClass, type BackupHow, type BackupMode, type BackupRule, type ClassRow, type ShortUnit } from "@/pages/admin/lib/placement";

type Side = "regular" | "prerequisite";
const BLOCKS = [{ label: "Morning", start: "09:00", end: "13:00" }, { label: "Afternoon", start: "13:00", end: "17:00" }, { label: "Evening", start: "17:00", end: "21:00" }];
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export default function BackupHoursStep({ short, value, onChange, mode, onMode, rule, onRule, classRows, staff, today, checking, error }: {
  short: ShortUnit[]; value: BackupClass[]; onChange: (v: BackupClass[]) => void;
  mode: Record<Side, BackupMode>; onMode: (side: Side, m: BackupMode) => void; rule: Record<Side, BackupRule>; onRule: (side: Side, r: BackupRule) => void;
  /** the weekly class times of each side (class cells are not offered) */
  classRows: Record<Side, ClassRow[]>;
  /** the batch's trainer / room per side, used for one-off backups (none is asked) */
  staff: Record<Side, { trainer: string; room: string }>;
  today: string; checking: boolean; error: string }) {
  const sides = (["prerequisite", "regular"] as Side[]).filter((s) => short.some((u) => sideOf(u) === s));
  const cell = "flex h-9 w-full items-center justify-center rounded-md border text-[10px] font-semibold";

  // a dated grid of one week: tap a free block to add a backup for the first unit still short, tap again to remove it
  const weekGrid = (side: Side, units: ShortUnit[], w: string) => {
    const rows = classRows[side];
    const off = new Set(units.flatMap((u) => u.offDays));
    const toggle = (date: string, b: { start: string; end: string }) => {
      const i = value.findIndex((x) => x.date === date && x.start === b.start && units.some((u) => u.code === x.code));
      if (i >= 0) { onChange(value.filter((_x, k) => k !== i)); return; }
      const inRange = units.filter((u) => date >= u.from && date <= u.to);
      const u = inRange.find((x) => value.filter((y) => y.code === x.code).length * BLOCK_H < x.hours) ?? inRange[0];
      if (!u) return;
      onChange([...value, { code: u.code, date, start: b.start, end: b.end, trainerId: staff[side].trainer, roomId: staff[side].room }]);
    };
    return <div className="grid grid-cols-[4.5rem_repeat(7,minmax(0,1fr))] gap-1" data-testid="placement-backup-grid">
      <span />
      {WD.map((d, i) => { const date = addDays(w, i); return <span key={d} className={`text-center text-[10px] font-semibold ${off.has(date) ? "text-amber-700" : "text-foreground-600"}`}>{d}<br />{date.slice(8)}</span>; })}
      {BLOCKS.map((b) => <div key={b.start} className="contents">
        <span className="self-center text-[10px] font-semibold text-foreground-600">{b.label}<br /><span className="font-normal">{b.start}–{b.end}</span></span>
        {WD.map((_d, i) => {
          const date = addDays(w, i), wd = i + 1;
          const picked = value.find((x) => x.date === date && x.start === b.start && units.some((u) => u.code === x.code));
          const inRange = units.some((u) => date >= u.from && date <= u.to);
          const why = off.has(date) ? "Holiday" : overlaps(rows, wd, b) ? "Class" : date < today || !inRange ? "–" : "";
          return <button key={wd} type="button" disabled={!!why && !picked} onClick={() => toggle(date, b)} data-testid="placement-backup-cell"
            title={why === "Holiday" ? "Public holiday or break" : why === "Class" ? "A class of the batch" : picked ? `Backup: ${picked.code} (tap to remove)` : "Add a backup class here"}
            className={`${cell} ${picked ? "border-emerald-500 bg-emerald-500 text-white" : why === "Holiday" ? "border-amber-200 bg-amber-50 text-amber-700" : why === "Class" ? "border-background-200 bg-background-100 text-foreground-400" : why ? "border-background-100 bg-background-50 text-foreground-300" : "border-background-300 bg-white text-foreground-400 hover:border-primary-400"}`}>
            {picked ? <i className="ri-check-line text-sm" aria-hidden="true" /> : why === "Holiday" ? <i className="ri-calendar-close-line text-sm" aria-hidden="true" /> : why === "Class" ? <i className="ri-book-open-line text-sm" aria-hidden="true" /> : why ? "" : "+"}
            <span className="sr-only">{picked ? `Backup ${picked.code}` : why || "Free"}</span></button>;
        })}
      </div>)}
    </div>;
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
      Some units lose class days to public holidays or breaks. Pick backup blocks so each unit still gets its hours; the batch&rsquo;s own trainer and room are used. Next stays grey until every unit is covered.
      <span className="mt-1 block text-[11px]"><i className="ri-calendar-close-line" aria-hidden="true" /> holiday / break · <i className="ri-book-open-line" aria-hidden="true" /> a class of the batch · <i className="ri-check-line" aria-hidden="true" /> backup</span></p>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p> : null}
    {sides.map((side) => {
      const units = short.filter((u) => sideOf(u) === side), rows = classRows[side];
      const weeks = lostWeeks(units, rows);
      const allMode = mode[side] === "all", r = rule[side], how: BackupHow = r.how ?? "day";
      const preview = allMode ? rulePreview(units, rows, r, today) : [];
      const pill = (on: boolean) => `flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold ${on ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700"}`;
      return <div key={side} className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid="placement-backup-side">
        <p className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className={`rounded px-1.5 text-[11px] font-semibold ${side === "prerequisite" ? "bg-sky-100 text-sky-900" : "bg-primary-100 text-primary-900"}`}>{side === "prerequisite" ? "PreReq" : "Regular"}</span>
          {units.map((u) => { const got = allMode ? 0 : value.filter((b) => b.code === u.code).length * BLOCK_H;
            return <span key={u.code} className="text-foreground-800"><b>{u.code}</b> {u.hours} h short{allMode ? "" : ` · ${Math.min(got, u.hours)} of ${u.hours} h picked`}</span>; })}
        </p>
        <fieldset className="flex flex-wrap gap-2 text-xs" data-testid="placement-backup-mode">
          <legend className="sr-only">Apply the backup to</legend>
          {([["all", side === "prerequisite" ? "Every holiday week (this run and the batch's later runs)" : "Every holiday week (this batch, as long as it runs)"], ["one", "One week at a time"]] as [BackupMode, string][]).map(([m, label]) =>
            <label key={m} className={pill(mode[side] === m)}>
              <input type="radio" name={`backup-mode-${side}`} checked={mode[side] === m} onChange={() => onMode(side, m)} className="accent-primary-600" />{label}</label>)}
        </fieldset>
        {allMode ? <>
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
            more, straight after the class, on each class day left in a week that loses class days (only the hours that week lost). Kept on the {side === "prerequisite" ? "PreReq" : "Regular"} batch.
          </label> : <>
            <p className="text-xs text-foreground-700">Tap the blocks to use, in order (1 first). Each week that loses class days takes as many as it lost (1, 2 or 3 days); a block on a holiday is skipped and the next one used. Kept on the {side === "prerequisite" ? "PreReq batch for its later runs" : "Regular batch for its later weeks"}.</p>
            {ruleGrid(side, rows)}</>}
          <ul className="space-y-1 text-xs" data-testid="placement-backup-weeks">
            {preview.map((wk) => <li key={wk.w} className={`rounded-lg border px-2 py-1.5 ${wk.left > 0 ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50/60"}`} data-testid="placement-backup-week">
              <b>Week {shortDay(wk.w)} – {shortDay(addDays(wk.w, 6))}</b> · lost {wk.lost.map(shortDay).join(", ")} ({wk.hours} h)
              {wk.picks.length ? <> → {wk.picks.map((p) => `${shortDay(p.date)} ${p.start}–${p.end}`).join(", ")}</> : null}
              {wk.left > 0 ? <span className="font-semibold text-amber-900"> · {wk.left} h still to place: {how === "hours" ? "pick more hours or add a day" : "add more blocks"}</span> : null}</li>)}
          </ul>
        </> : <div className="space-y-2" data-testid="placement-backup-weeks">
          {weeks.map((wk) => <div key={wk.w} className="rounded-lg border border-background-200 p-2" data-testid="placement-backup-week">
            <p className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"><b className="text-foreground-900">Week {shortDay(wk.w)} – {shortDay(addDays(wk.w, 6))}</b>
              <span className="rounded-full bg-amber-100 px-2 font-semibold text-amber-900">Lost {wk.lost.map(shortDay).join(", ")} ({wk.hours} h)</span>
              {(() => { const n = value.filter((b) => b.date >= wk.w && b.date <= addDays(wk.w, 6) && units.some((u) => u.code === b.code)).length;
                return n ? <span className="rounded-full bg-emerald-100 px-2 font-semibold text-emerald-800">Backup {n * BLOCK_H} h</span> : null; })()}</p>
            {weekGrid(side, units, wk.w)}
          </div>)}
          {!weeks.length ? <p className="text-xs text-foreground-700">The weekly class times give it fewer hours than it needs inside its dates: pick blocks below.</p> : null}
          {!weeks.length ? units.slice(0, 1).map((u) => <div key={u.code}>{weekGrid(side, units, mondayOf(u.from > today ? u.from : today))}</div>) : null}
        </div>}
      </div>;
    })}
    {checking ? <p className="text-xs text-foreground-500">Checking the hours…</p> : null}
  </section>;
}
