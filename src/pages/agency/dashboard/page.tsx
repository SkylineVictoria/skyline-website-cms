import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Link, Navigate } from "react-router-dom";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { listAgencies, ROLE_LABELS } from "@/pages/agency/lib/portalData";
import { currentStatuses, statusInfo, useApplicationStatuses } from "@/lib/applicationStatuses";
import {
  getDashboardStats,
  listAssignableAgents,
  summarizeApplications,
  type AgentOption,
  type ApplicationListRow,
  type DashboardStats,
} from "@/pages/agency/lib/portalApplications";
import ApplicationsTable from "@/pages/agency/components/ApplicationsTable";
import { PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import MySigningDocuments from "@/components/signing/MySigningDocuments";
import AgencyAgreementCard from "@/pages/agency/components/AgencyAgreementCard";

interface CardDef {
  key: keyof Pick<DashboardStats, "total" | "drafts" | "submitted" | "offerAccepted" | "actionRequired" | "enrolled">;
  label: string;
  icon: string;
  tone: string;
  /** A status card: its label is the catalogue's label of this status. */
  status?: string;
}

const CARDS: CardDef[] = [
  { key: "total", label: "Total applications", icon: "ri-file-list-3-line", tone: "bg-primary-100 text-primary-700" },
  { key: "drafts", label: "Drafts", icon: "ri-file-edit-line", tone: "bg-background-200 text-foreground-700" },
  { key: "submitted", label: "", status: "submitted", icon: "ri-send-plane-line", tone: "bg-secondary-100 text-secondary-900" },
  { key: "offerAccepted", label: "", status: "offer_accepted", icon: "ri-checkbox-circle-line", tone: "bg-accent-100 text-accent-900" },
  { key: "actionRequired", label: "", status: "action_required", icon: "ri-alert-line", tone: "bg-primary-100 text-primary-800" },
  // AWAITING-INDUCTION (owner 2026-12-07): the card counts Awaiting induction (and older Enrolled) applications.
  // rule-policy: technical awaiting-induction 2026-12-07 owner (AWAITING-INDUCTION): Awaiting induction sits with CoE / VoE issued and Enrolled; status keys only, no configurable value.
  { key: "enrolled", label: "", status: "awaiting_induction", icon: "ri-graduation-cap-line", tone: "bg-accent-500 text-background-50" },
];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");
}

export default function PortalDashboardPage() {
  const workflow = useApplicationStatuses();
  const { role, profile, agency } = usePortalAuth();
  const [serverStats, setServerStats] = useState<DashboardStats | null>(null);
  const [rows, setRows] = useState<ApplicationListRow[]>([]);
  const [agencies, setAgencies] = useState<Array<{ id: string; name: string }>>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const isSlit = role === "slit_admin";
  const isAgent = role === "agent";
  const isStudent = role === "student";

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const data = await getDashboardStats();
      setServerStats(data);
      setRows(data.recent);
      if (isSlit) {
        const agencyList = await listAgencies();
        setAgencies(agencyList.map((a) => ({ id: a.id, name: a.name })));
        setAgents(await listAssignableAgents());
      } else if (role === "agency_admin") {
        setAgents(await listAssignableAgents(agency?.id));
        setAgencies([]);
      } else {
        setAgents([]);
        setAgencies([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not load your dashboard.");
    } finally {
      setLoading(false);
    }
  }, [isSlit, role, agency?.id]);

  useEffect(() => {
    void load();
  }, [load]);
  useDataChanged(() => load(true));

  const stats = useMemo(() => serverStats ?? summarizeApplications(rows), [rows, serverStats]);
  const firstName = (profile?.fullName || "").trim().split(/\s+/)[0] || "there";

  const breakdown = isSlit ? stats.byAgency : stats.byAgent;

  if (isStudent) return <Navigate to="/agency/applications" replace />;
  return (
    <div>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-xl font-bold tracking-tight text-foreground-950 md:text-2xl">Welcome, {firstName}</h1>
          <p className="mt-1 max-w-2xl text-sm text-foreground-500">
            {isSlit
              ? "Totals across every registered agency, with agency-wise and agent-wise breakdowns."
              : isAgent
                ? "Your assigned applications, drafts and enrolment outcomes."
                : `Activity across ${agency?.name ?? "your agency"}, including counts by consultant.`}
          </p>
        </div>
        {!isSlit ? (
          <Link
            to="/agency/applications/new"
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-primary-500 px-5 py-2.5 text-sm font-semibold text-background-50 transition-colors hover:bg-primary-600"
          >
            <i className="ri-add-line" aria-hidden="true" />
            Add New Form
          </Link>
        ) : null}
      </header>
      {/* Agreements and other documents sent to this agent or student for signature (their own email only). */}
      <MySigningDocuments className="mt-6" />
      {/* The agency's agent agreement (sent as the onboarding documents): its term and the signed copies, for the agency's own members. */}
      {isAgent && agency?.id ? <AgencyAgreementCard agencyId={agency.id} className="mt-4" /> : null}


      {error ? (
        <div className="mt-6">
          <PortalError message={error} onRetry={() => void load()} />
        </div>
      ) : loading ? (
        <div className="mt-6">
          <PortalLoading label="Loading totals\u2026" />
        </div>
      ) : (
        <>
          {/* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */}
          {/* PORTAL-DECLUTTER (owner 2026-12-21): one compact strip of totals; the other statuses only when they have applications. */}
          <section className="mt-6 grid grid-cols-2 overflow-hidden rounded-card border border-background-200 bg-background-50 sm:grid-cols-3 xl:grid-cols-6">
            {CARDS.map((card) => (
              <div key={card.key} className="flex items-center gap-3 border-b border-r border-background-200 px-4 py-4 last:border-r-0">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base ${card.tone}`}>
                  <i className={card.icon} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="font-heading text-xl font-bold leading-tight text-foreground-950">{stats[card.key]}</p>
                  {/* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */}
                  <p className="truncate text-xs text-foreground-600">{card.status ? statusInfo(workflow, card.status).label : card.label}</p>
                </div>
              </div>
            ))}
          </section>

          {(() => {
            const shown = new Set(CARDS.map((card) => card.status).filter(Boolean) as string[]);
            // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value.
            const others = currentStatuses(workflow).filter((status) => !shown.has(status.value) && status.value !== "draft" && (stats.statuses?.[status.value] ?? 0) > 0);
            // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value.
            return others.length ? (
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground-600" aria-label="Other application statuses">
                {/* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */}
                {others.map((status) => <span key={status.value}><b className="font-semibold text-foreground-900">{stats.statuses?.[status.value] ?? 0}</b> {status.label}</span>)}
              </p>
            ) : null;
          })()}
          <div className="mt-6 grid grid-cols-1 gap-5 xl:grid-cols-[1fr_360px]">
            <section className="rounded-card border border-background-200 bg-background-50 p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-heading text-base font-semibold text-foreground-950">
                  {isSlit ? "Recent applications" : "Recent activity"}
                </h2>
                <Link
                  to={isSlit ? "/agency/all-applications" : "/agency/applications"}
                  className="text-xs font-semibold text-primary-600 hover:text-primary-700"
                >
                  View all
                </Link>
              </div>
              <div className="mt-4">
                <ApplicationsTable
                  rows={rows}
                  compact
                  showFilters={false}
                  showPagination={false}
                  pageSize={6}
                  agencies={isSlit ? agencies : undefined}
                  agents={agents.map((a) => ({ id: a.profileId, name: a.fullName }))}
                  emptyTitle="No applications yet"
                  emptyMessage={
                    isAgent
                      ? "Applications assigned to you will appear here. Start a new one with Add New Form."
                      : "Applications created by your agency will appear here."
                  }
                  emptyAction={
                    !isSlit ? (
                      <Link
                        to="/agency/applications/new"
                        className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-primary-500 px-4 py-2.5 text-sm font-semibold text-background-50 transition-colors hover:bg-primary-600"
                      >
                        <i className="ri-add-line" aria-hidden="true" />
                        Add New Form
                      </Link>
                    ) : undefined
                  }
                />
              </div>
            </section>

            <section className="rounded-card border border-background-200 bg-background-50 p-5">
              <h2 className="font-heading text-base font-semibold text-foreground-950">
                {isSlit ? "Agency-wise totals" : "By consultant"}
              </h2>
              <p className="mt-1 text-xs text-foreground-500">
                {isSlit
                  ? "Applications grouped by agency."
                  : "Application counts for each consultant in your agency."}
              </p>
              {breakdown.length === 0 ? (
                <p className="mt-4 rounded-md border border-dashed border-background-300 px-3 py-6 text-center text-xs text-foreground-500">
                  No data to show yet.
                </p>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {breakdown.map((bucket) => (
                    <li
                      key={bucket.id}
                      className="flex items-center gap-3 rounded-lg border border-background-200 bg-background-50 px-3 py-2.5"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-100 text-2xs font-semibold text-accent-900">
                        {initialsOf(bucket.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground-900">{bucket.name}</p>
                        <p className="text-xs text-foreground-500">
                          {[bucket.drafts ? `${bucket.drafts} draft${bucket.drafts === 1 ? "" : "s"}` : "", bucket.submitted ? `${bucket.submitted} submitted` : "",
                            // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value.
                            bucket.offerAccepted ? `${bucket.offerAccepted} offer accepted` : "", bucket.actionRequired ? `${bucket.actionRequired} need action` : ""].filter(Boolean).join(" \u00b7 ") || "No open applications"}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-primary-100 px-2.5 py-1 text-xs font-semibold text-primary-700">
                        {bucket.total}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {isSlit ? (
                <div className="mt-5 border-t border-background-200 pt-4">
                  <h3 className="font-heading text-sm font-semibold text-foreground-950">Agent-wise totals</h3>
                  {stats.byAgent.length === 0 ? (
                    <p className="mt-2 text-xs text-foreground-500">No consultant activity yet.</p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {stats.byAgent.slice(0, 6).map((bucket) => (
                        <li key={bucket.id} className="flex items-center justify-between gap-3 text-xs">
                          <span className="truncate text-foreground-700">{bucket.name}</span>
                          <span className="shrink-0 font-semibold text-foreground-900">{bucket.total}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </section>
          </div>
        </>
      )}
    </div>
  );
}