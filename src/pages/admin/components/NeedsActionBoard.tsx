import LoadingState from "@/components/ui/LoadingState";
import { Link } from "react-router-dom";
import { ruleNumber } from "@/lib/businessRules";
import { QUALIFICATION_WORKSPACE_ROUTE } from "@/lib/qualification";
import { routeOn } from "@/lib/modules";
import { otherRto } from "@/lib/rto";
import { needsTotal, useNeedsAction, useSeesNeeds } from "@/lib/needsAction";
import { useAuth } from "@/pages/admin/lib/authContext";

const AREAS: { key: string; label: string; icon: string; to: string; tone: string; empty: string }[] = [
  // PLAN-CEO-CHANGES (owner 2026-12-18): payment plan changes waiting for the CEO (shown to the CEO only)
  // APPROVAL-DEEP-LINK (owner 2026-12-21): each item opens the approval itself; "See all" opens Finance › Approvals
  { key: "planChangesCeo", label: "Payment plan changes awaiting your approval", icon: "ri-shield-check-line", to: "/admin/finance/payments?view=approvals", tone: "text-amber-700 bg-amber-50", empty: "No plan change waits for you." },
  // SCOPE-END (owner 2026-12-18): courses whose RTO scope ends within 6 months (or has ended)
  { key: "scopeEnding", label: "Courses near their scope end", icon: "ri-calendar-close-line", to: "/admin/lms/courses", tone: "text-red-700 bg-red-50", empty: "No course is near its scope end." },
  // HOURS-CHOICES (owner 2026-12-18): units whose hours are not 20, 40, 60, 80, 100 or 120
  { key: "hoursToFix", label: "Unit hours to fix", icon: "ri-time-line", to: "/admin/lms/courses", tone: "text-amber-700 bg-amber-50", empty: "Every unit's hours are 20 to 120." },
  { key: "references", label: "Agency applications to review", icon: "ri-shield-check-line", to: "/admin/agencies?status=Onboarding", tone: "text-amber-700 bg-amber-50", empty: "No agency application is ready for review." },
  { key: "applications", label: "Applications to review", icon: "ri-file-list-3-line", to: "/admin/applications", tone: "text-primary-700 bg-primary-50", empty: "No applications waiting." },
  { key: "documents", label: "Documents to check", icon: "ri-file-search-line", to: "/admin/applications", tone: "text-primary-700 bg-primary-50", empty: "No documents waiting." },
  { key: "unsignedOffers", get label() { return `Offers not signed (${ruleNumber("admissions.offer_unanswered_days", 3)}+ days)`; }, icon: "ri-quill-pen-line", to: "/admin/applications", tone: "text-amber-700 bg-amber-50", empty: "No offers waiting on students." },
  { key: "unpaidDeposits", label: "Deposits not paid", icon: "ri-bank-card-line", to: "/admin/finance/payments", tone: "text-amber-700 bg-amber-50", empty: "Every signed offer is paid." },
  { key: "lowAttendance", get label() { return `Attendance below ${ruleNumber("lms.attendance_alert_threshold", 80)}%`; }, icon: "ri-error-warning-line", to: "/admin/lms/attendance", tone: "text-red-700 bg-red-50", get empty() { return `No one below ${ruleNumber("lms.attendance_alert_threshold", 80)}%.`; } },
  { key: "marking", label: "Assessments to mark", icon: "ri-edit-box-line", to: "/admin/lms/assessments", tone: "text-indigo-700 bg-indigo-50", empty: "Nothing waiting for marking." },
  { key: "tickets", label: "Open support tickets", icon: "ri-customer-service-2-line", to: "/admin/tickets", tone: "text-sky-700 bg-sky-50", empty: "No open tickets." },
  // QUALIFICATION: PRISMS reports, refund checks and students to place by hand (qualification_tasks_open).
  { key: "qualificationTasks", label: "Qualification tasks", icon: "ri-graduation-cap-line", to: QUALIFICATION_WORKSPACE_ROUTE, tone: "text-amber-700 bg-amber-50", empty: "No Qualification task is open." },
  // APPLICATION-FINISH: applications and Qualifications out of step (qualification_consistency, read-only).
  { key: "outOfStep", label: "Applications out of step", icon: "ri-link-unlink", to: QUALIFICATION_WORKSPACE_ROUTE, tone: "text-red-700 bg-red-50", empty: "Every application is in step with its Qualification." },
  { key: "certificatesReady", label: "Ready for a certificate", icon: "ri-award-line", to: "/admin/lms/completion", tone: "text-green-700 bg-green-50", empty: "No one ready yet." },
  { key: "batchesWithoutClasses", label: "Intakes with no class dates", icon: "ri-calendar-close-line", to: "/admin/lms/intakes", tone: "text-red-700 bg-red-50", empty: "Every intake with students has classes." },
  { key: "classesToday", label: "Classes today", icon: "ri-calendar-2-line", to: "/admin/lms/timetable", tone: "text-foreground-700 bg-background-100", empty: "No classes today." },
  // 2026-11-20: the daily check (cron_http_health_check) of the scheduled jobs that call Edge Functions: 3+ calls without a 2xx answer in 24 h.
  { key: "scheduledJobs", label: "Scheduled jobs or Edge Functions failing", icon: "ri-alarm-warning-line", to: "/admin", tone: "text-red-700 bg-red-50", empty: "Every scheduled job and Edge Function answered normally." },
];
const ago = (iso?: string | null) => {
  if (!iso) return "";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
};

/** Dashboard: what needs action today (admin_today and the cards' own reads, shared with the Overview menu badge: NEEDS-ACTION-COUNT).
 *  Hidden for roles that cannot read it (website editors). */
export default function NeedsActionBoard() {
  const { user } = useAuth(), sees = useSeesNeeds(user);
  const data = useNeedsAction(Boolean(sees));
  if (data === null || sees === false) return null;
  const total = needsTotal(data);

  return (
    <section className="mb-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold text-foreground-950">Needs action today</h2>
        {data ? <p className="text-sm text-foreground-600">{total ? `${total} thing${total === 1 ? "" : "s"} waiting` : "All clear"}</p> : <LoadingState variant="inline" label="Loading" />}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {AREAS.filter((a) => a.key !== "planChangesCeo" || Boolean(data?.planChangesCeo))
          // MULTI-TENANT: nothing of a switched-off part; the timer of the whole system is looked after by the first organisation
          .filter((a) => routeOn(a.to) && (a.key !== "scheduledJobs" || !otherRto())).map((a) => {
          const area = data?.[a.key];
          const count = area?.count ?? 0;
          return (
            <div key={a.key} className="flex flex-col rounded-2xl border border-background-200 bg-background-50 p-4 shadow-sm">
              <div className="flex items-center gap-3">
                <span className={`flex h-9 w-9 items-center justify-center rounded-lg text-lg ${a.tone}`}><i className={a.icon} aria-hidden="true" /></span>
                <p className="min-w-0 flex-1 text-sm font-semibold text-foreground-900">{a.label}</p>
                <span className={`text-2xl font-bold tabular-nums ${count && a.key !== "classesToday" && a.key !== "certificatesReady" ? "text-foreground-950" : "text-foreground-500"}`}>{data ? count : "–"}</span>
              </div>
              {data ? (count ? (
                <ul className="mt-3 space-y-1.5">
                  {area!.items.map((it) => (
                    <li key={it.id} data-testid={`needs-item-${a.key}`}>
                      {/* APPROVAL-DEEP-LINK (owner 2026-12-21): the row, the name and Open all open the approval itself; View profile is the plain profile */}
                      <Link to={it.to} className="block rounded-md px-2 py-1 hover:bg-background-100" data-testid="needs-item-link">
                        <span className="block truncate text-sm font-medium text-foreground-900">{it.title}</span>
                        <span className="block truncate text-xs text-foreground-500">{it.detail}{it.at && a.key !== "classesToday" ? ` · ${ago(it.at)}` : ""}</span>
                      </Link>
                      {it.profileTo ? <span className="flex gap-3 px-2 pb-1 text-xs font-semibold">
                        <Link to={it.to} className="text-primary-700 hover:underline" data-testid="needs-item-open">Open</Link>
                        <Link to={it.profileTo} className="text-foreground-500 hover:text-foreground-800 hover:underline" data-testid="needs-item-profile">View profile</Link>
                      </span> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-sm text-foreground-500">{a.empty}</p>) : null}
              {data && count > (area?.items.length ?? 0) ? <Link to={a.to} className="mt-auto pt-2 text-sm font-semibold text-primary-700 hover:underline">See all {count}</Link>
                : data && count && a.key !== "planChangesCeo" ? <Link to={a.to} className="mt-auto pt-2 text-sm font-semibold text-primary-700 hover:underline">Open</Link> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
