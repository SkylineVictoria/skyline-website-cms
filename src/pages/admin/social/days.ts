// SOCIAL: days and times, always Melbourne.
/** Melbourne's day today, whatever clock the computer has. */
export const melbourneDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
export const dayName = (day: string, long = false) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: long ? "long" : "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00Z`));
export const clock = (time: string | null) => { if (!time) return ""; const [h, m] = time.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

/** Month view uses calendar dates, not local machine time. */
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const moveMonth = (day: string, n: number) => { const d = new Date(`${monthStart(day)}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
// rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value.
export const monthEnd = (day: string) => addDays(moveMonth(day, 1), -1);
