/** SOCIAL part 9: what the Results screen and its PDF say. Pure: no server, no browser. */
export interface Best { id: string; title: string; at: string; places: string[]; leads: number; clicks: number; likes: number | null; comments: number | null; shares: number | null; views: number | null }
export interface Results {
  from: string; to: string; posts: number; leads: number; called: number; enrolled: number; clicks: number;
  platforms: { platform: string; posts: number; clicks: number; leads: number; enrolled: number }[]; best: Best[]; times: { weekday: number; hour: number; n: number }[];
  replies: number; replyMinutes: number | null; reviews: number; stars: number | null;
}
export const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], BLOCKS = [0, 3, 6, 9, 12, 15, 18, 21];
const hour = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? "am" : "pm"}`;
export const block = (h: number) => `${hour(h)} to ${hour(h + 3)}`;
export const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;
export function inWords(minutes: number | null): string {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (minutes === null) return "None yet";
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const h = minutes / 60; return h < 24 ? some(Math.round(h), "hour") : some(Math.round(h / 24), "day");
}
export const tiles = (r: Results): [string, string, string][] => [
  ["posts", "Posts", String(r.posts)], ["leads", "Leads", String(r.leads)], ["called", "Called", String(r.called)], ["enrolled", "Enrolled", String(r.enrolled)],
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  ["reply", "Usual reply time", inWords(r.replyMinutes)], ["stars", "Google stars", r.stars === null ? "None yet" : `${r.stars} (${some(r.reviews, "review")})`]];
/** Only numbers we have. A number the platform has not given is left out, never shown as 0. */
export function numbersOf(b: Best): string {
  const likes = [b.views === null ? "" : some(b.views, "view"), b.likes === null ? "" : some(b.likes, "like"), b.comments === null ? "" : some(b.comments, "comment"), b.shares === null ? "" : some(b.shares, "share")].filter(Boolean);
  return [some(b.leads, "lead"), some(b.clicks, "link tap"), ...likes].join(" · ");
}
export function busiest(r: Results): string {
  const top = [...r.times].sort((a, b) => b.n - a.n || a.weekday - b.weekday || a.hour - b.hour)[0];
  return top ? `Busiest: ${WEEK[top.weekday - 1]}, ${block(top.hour)}.` : "";
}
export const nothing = (r: Results) => !r.posts && !r.leads && !r.clicks && !r.times.length && !r.replies && !r.reviews;
