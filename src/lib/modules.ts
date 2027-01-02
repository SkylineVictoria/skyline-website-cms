import { moduleOn } from "../../supabase/functions/_shared/per-rto";

export { moduleOn };

/** MULTI-TENANT: the parts of Skyline that can be switched off for one organisation, and the addresses that belong to them. The database and the
 * Edge Functions refuse a switched-off part themselves (tenancy.modules); this only keeps its screens out of the way. */
const PARTS: [string, string, RegExp][] = [
  ["agencies", "Agencies", /^\/(admin\/(agencies|consultants|registrations|finance\/commissions)|agency\/(commissions|workspace|agency-profile|agencies|registrations)|agents|become-an-agent)(\/|$)/],
  ["finance", "Finance", /^\/(admin\/finance\/(payments|invoices|payment-plans)|agency\/fees)(\/|$)/],
  ["hr", "Staff leave, timesheets and pay", /^\/(admin\/(jobs|staff\/(candidates|leave|timesheets|payroll|trainer-hours|jobs))|careers|staff\/(leave|timesheet|team\/(leave|timesheets)))(\/|$)/],
  ["attendance", "Staff attendance and computers", /^\/(admin\/(staff\/attendance|settings\/attendance)|staff\/(attendance|team\/attendance)|punch)(\/|$)/],
  ["compliance", "Compliance", /^\/(admin\/compliance|audit|survey)(\/|$)/],
  ["communication", "Communication hub", /^\/(admin\/communication|agency\/messages)(\/|$)/],
  ["support", "Support tickets", /^\/(admin|agency)\/tickets(\/|$)/],
  ["social", "Social", /^\/(admin\/social|go|enquire|check-tip|stop)(\/|$)/],
  ["board", "Student board", /^\/((admin|agency)\/(board|friends)|friend)(\/|$)/],
  ["career", "Career builder", /^\/agency\/career(\/|$)/],
  ["digital_id", "Digital ID cards", /^\/(admin\/id-cards|(agency|staff)\/my-id|check-id)(\/|$)/],
  ["bookings", "Bookings", /^\/((admin|agency|staff)\/bookings|bookings|booking|book)(\/|$)/],
  ["assistant", "Website assistant", /^\/admin\/knowledge(\/|$)/],
  ["website", "Website", /^\/(admin\/(website|pages|navigation|footer|forms|contact|seo)|our-courses|courses|about-us|information|student-visa|oshc|forms-policies|contact|forms|news|events)(\/|$)/],
];
/** The name of the switched-off part an address belongs to, or null. */
export const closedPart = (path: string): string | null => PARTS.find(([key, , match]) => !moduleOn(key) && match.test(path))?.[1] ?? null;
export const routeOn = (path: string | null | undefined): boolean => !path || closedPart(path.split("?")[0]) === null;
