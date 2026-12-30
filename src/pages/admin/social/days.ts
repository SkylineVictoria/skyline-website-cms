// SOCIAL: days and times, always Melbourne.
/** Melbourne's day today, whatever clock the computer has. */
import { rtoZone } from "../../../lib/brandText";
export const melbourneDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
export const dayName = (day: string, long = false) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: long ? "long" : "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00Z`));
export const clock = (time: string | null) => { if (!time) return ""; const [h, m] = time.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
