// BUSINESS-CARD-ADMIN-EDIT (owner 2026-12-23): the weekly booking hours shown on a business card. Pure (tested offline).
export type CardHour = { weekday: number; start: string; end: string };
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
/** Weekly booking hours in a line or two: days with the same hours run together ("Mon–Fri 9 am–5 pm · Sat 10 am–1 pm"). */
export function hoursText(rows: CardHour[] | undefined): string[] {
  const byDay = new Map<number, string>();
  for (const r of rows ?? []) byDay.set(r.weekday, [byDay.get(r.weekday), `${clock(r.start)}–${clock(r.end)}`].filter(Boolean).join(", "));
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => byDay.has(d));
  const out: string[] = [];
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && byDay.get(order[j + 1]) === byDay.get(order[i]) && (order[j + 1] - order[j] === 1 || (order[j] === 6 && order[j + 1] === 0))) j++;
    out.push(`${DAY[order[i]]}${j > i ? `–${DAY[order[j]]}` : ""} ${byDay.get(order[i])}`);
    i = j + 1;
  }
  return out;
}
