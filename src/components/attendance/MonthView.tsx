// STAFF-ATTENDANCE (owner 2026-12-24): a person's month (or one week of it), day by day, with leave and public holidays. No pay figures.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { attMonth, FLAG_TEXT, hm, placeWords, type MonthDetail, type PlaceNote } from "@/lib/attendance";
import { useDataChanged } from "@/lib/liveData";
import { addDays, fmtDate, fmtTime } from "@/lib/hrTime";

const monday = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return addDays(iso, -((d + 6) % 7)); };
/** Where the first punch in and the last punch out were. */
const whereOf = (places: PlaceNote[]) => { const first = places.find((p) => p.kind === "in"), last = [...places].reverse().find((p) => p.kind === "out"), text = (p?: PlaceNote) => (p && p.place !== "not_checked" ? `${placeWords(p).text}${placeWords(p).waiting ? " (waiting)" : ""}` : ""); return [...new Set([text(first), text(last)].filter(Boolean))].join(" / "); };
export default function MonthView({ profileId, today, span, onDay }: { profileId: string | null; today: string; span: "week" | "month"; onDay: (date: string) => void }) {
  const [anchor, setAnchor] = useState(span === "week" ? monday(today) : `${today.slice(0, 7)}-01`);
  const [days, setDays] = useState<MonthDetail["days"] | null>(null);
  const [zone, setZone] = useState<string | undefined>();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const last = addDays(anchor, 6), first = await attMonth(profileId, anchor);
      const second = span === "week" && last.slice(0, 7) !== anchor.slice(0, 7) ? await attMonth(profileId, last) : null;
      const all = [...first.days, ...(second?.days ?? [])];
      setDays(span === "week" ? all.filter((d) => d.date >= anchor && d.date <= last) : all); setZone(first.timeZone); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "The month could not be loaded."); }
  }, [profileId, anchor, span]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const move = (by: number) => { setDays(null); setAnchor((a) => { if (span === "week") return addDays(a, by * 7); const [y, m] = a.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10); }); };
  const sum = (pick: (d: NonNullable<MonthDetail["days"][number]["day"]>) => number | null) => (days ?? []).reduce((t, d) => t + (d.day ? pick(d.day) ?? 0 : 0), 0);
  const plain = profileId === null; // the person's own view has no activity
  const worked = (days ?? []).filter((d) => d.day?.firstIn).length;
  return <div data-testid={`${span}-view`}>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" aria-label="Earlier" icon="ri-arrow-left-s-line" onClick={() => move(-1)} />
      <span className="min-w-[150px] text-center text-sm font-semibold text-foreground-950">{span === "week" ? `Week of ${fmtDate(anchor)}` : fmtDate(anchor, { month: "long", year: "numeric" })}</span>
      <Button size="sm" variant="outline" aria-label="Later" icon="ri-arrow-right-s-line" disabled={(span === "week" ? addDays(anchor, 7) : anchor) > today} onClick={() => move(1)} />
      {days ? <span className="text-sm text-foreground-600">{worked} day{worked === 1 ? "" : "s"} · {hm(sum((d) => d.netMinutes))} {plain ? "worked" : "net work"} · {hm(sum((d) => d.breakMinutes))} breaks</span> : null}
    </div>
    {error ? <p role="alert" className="text-sm text-primary-800">{error}</p> : null}
    {!days ? <LoadingState variant="table" /> : <div className="overflow-x-auto rounded-md border border-background-200 bg-white"><table className="w-full min-w-[640px] text-left text-sm">
      <thead className="bg-background-100 text-xs text-foreground-600"><tr>{["Day", "In", "Out", "Breaks", plain ? "Worked" : "Net work", "Location", ...(plain ? [] : ["Active / idle", "Activity"]), ""].map((h, i) => <th key={h || i} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
      <tbody>{days.map((d) => <tr key={d.date} className="border-t border-background-200">
        <td className="px-3 py-2">{d.day || d.date <= today ? <button type="button" className="cursor-pointer font-medium text-primary-800 underline" onClick={() => onDay(d.date)}>{fmtDate(d.date, { weekday: "short", day: "numeric", month: "short" })}</button> : fmtDate(d.date, { weekday: "short", day: "numeric", month: "short" })}</td>
        <td className="px-3 py-2">{fmtTime(d.day?.firstIn, zone)}</td><td className="px-3 py-2">{fmtTime(d.day?.lastOut, zone)}</td><td className="px-3 py-2">{d.day ? hm(d.day.breakMinutes) : ""}</td><td className="px-3 py-2 font-medium">{d.day ? hm(d.day.netMinutes) : ""}</td>
        <td className="px-3 py-2">{d.day ? whereOf(d.day.places) : ""}</td>
        {plain ? null : <><td className="px-3 py-2">{d.day?.activeMinutes != null ? `${hm(d.day.activeMinutes)} / ${hm(d.day.idleMinutes)}` : ""}</td><td className="px-3 py-2">{d.day?.activityPercent != null ? `${d.day.activityPercent}%` : ""}</td></>}
        <td className="px-3 py-2"><span className="flex flex-wrap gap-1">{d.holiday ? <Badge>{d.holiday}</Badge> : null}{d.leave ? <Badge>{d.leave}</Badge> : null}{d.day?.flags.map((f) => <Badge key={f} tone="warn">{FLAG_TEXT[f] ?? f}</Badge>)}</span></td>
      </tr>)}</tbody></table></div>}
  </div>;
}
