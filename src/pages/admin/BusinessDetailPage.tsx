import { brandText, rtoZone } from "@/lib/brandText";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import LoadingState from "@/components/ui/LoadingState";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ACTIVE_STAGES, STAGE_LABEL, type OnboardingStage } from "@/pages/admin/lib/agentOnboarding";
import { Button, Card, ConfirmDialog, PageHeader } from "@/pages/admin/components/ui";
import { AgencyStatusBadge, ApplicationStatusPills, OnboardingStatusPill } from "@/pages/admin/components/AgencyStatus";
import { ListMessage } from "@/pages/admin/components/ListControls";
import StudentsTable from "@/pages/admin/components/StudentsTable";
import ActivateAgentDialog from "@/pages/admin/components/ActivateAgentDialog";
import BusinessOnboarding from "@/pages/admin/components/BusinessOnboarding";
import AgentStatusBadge from "@/pages/admin/components/AgentStatusBadge";
import { toActivate, type AgentToActivate } from "@/pages/admin/lib/agentActivation";
import RuleGate from "@/components/compliance/RuleGate";
import { ruleLets, useRuleCheck } from "@/lib/complianceRules";
import { useToast } from "@/pages/admin/components/toastContext";
import { ApplicationsTab, DetailsTab } from "@/pages/admin/AgencyDetailPage";
import { portalLoginState, type PortalLoginState } from "@/pages/admin/lib/businessData";
import AddStudentDialog from "@/pages/admin/components/AddStudentDialog";
import { agentOnboardingWords, agentSignInStatus, awaitingPassword, changeBusinessStatus, deactivateAgent, getBusiness, resendInvitation, listBusinessAgents, type BusinessDetail, type BusinessStatus, type DirectoryAgent } from "@/pages/admin/lib/businessData";
import { formatDate, getAgency, type AgencySummary } from "@/pages/agency/lib/portalData";
import { activateBusinessOnboarding } from "@/lib/signingApi";
import { useAuth } from "@/pages/admin/lib/authContext";
import DeleteBusinessDialog from "@/pages/admin/components/DeleteBusinessDialog";
import { businessDeleteCheck, isSlitAdmin } from "@/pages/admin/lib/businessData";
import OmaraAgentsPanel from "@/pages/admin/components/OmaraAgentsPanel";
import { listOnboarding } from "@/pages/admin/lib/agentOnboarding";
import { BusinessOfficesCard } from "@/pages/admin/components/OfficeLocations";
import BusinessCommissions from "@/pages/admin/components/commissions/BusinessCommissions";
import AgencyBranches from "@/pages/agency/components/AgencyBranches";
import { consultantBranchAdmins, consultantBranches, setBranchAdmin, useAgencyBranches } from "@/pages/agency/lib/agencyBranches";

type Tab = "details" | "documents" | "agents" | "students" | "applications" | "commissions";
const TAB_IDS: Tab[] = ["details", "documents", "agents", "students", "applications", "commissions"];

/** Agencies > Businesses > {name}: the business, its agents, their students and the students' applications. The tab lives in the URL. */
export default function BusinessDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  // Delete business (2026-11-20): offered when the database says this administrator may delete it (any status since 2026-11-24).
  const { user } = useAuth();
  const isAdmin = isSlitAdmin(user?.role);
  const [deletable, setDeletable] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") as Tab | null;
  const { push } = useToast();
  const [business, setBusiness] = useState<BusinessDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [addingStudent, setAddingStudent] = useState(false);
  const [addedCount, setAddedCount] = useState(0);
  const presetId = business?.id ?? "", presetName = business?.name ?? "", presetStatus = business?.status;
  const presetBusiness = useMemo(() => presetStatus ? { id: presetId, name: presetName, status: presetStatus } : undefined, [presetId, presetName, presetStatus]);

  // Reloads can overlap (opening the page, closing Prepare application, Send): only the latest one's answer is shown, so an older,
  // slower answer never puts the header back to an earlier status ("Not sent yet" after Send, 2026-11-20).
  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latestLoad.current;
    setLoading(true);
    setError("");
    try {
      const found = await getBusiness(id);
      if (mine !== latestLoad.current) return;
      setBusiness(found);
      if (!found) setError("This agency could not be found.");
    } catch (e) {
      if (mine !== latestLoad.current) return;
      setBusiness(null);
      setError(e instanceof Error ? e.message : "We could not load this agency.");
    } finally {
      if (mine === latestLoad.current) setLoading(false);
    }
  }, [id]);
  useEffect(() => { setBusiness(null); void load(); }, [load]);
  useEffect(() => {
    let cancelled = false;
    if (!isAdmin || !business || business.status !== "Onboarding") { setDeletable(false); return; }
    businessDeleteCheck(business.id).then((r) => { if (!cancelled) setDeletable(r.deletable); }, () => { if (!cancelled) setDeletable(false); });
    return () => { cancelled = true; };
  }, [isAdmin, business]);

  // COMPLIANCE-RULES (owner 2026-12-23): Make an agent active needs a signed agreement, its end date and a checked ABN (Warn: "Go on anyway").
  const agentRule = useRuleCheck("agent_active", business && business.status !== "Active" ? business.id : null, "make_active");
  const [ruleGoOn, setRuleGoOn] = useState(false);
  const change = async (next: BusinessStatus) => {
    if (!business) return;
    setBusy(true);
    try {
      if (next === "Active" && business.status === "Onboarding") {
        const r = await activateBusinessOnboarding(business.id);
        const parts = [`${business.name} is active.`];
        if (r.emailed.length) parts.push(`Set-password email sent to ${r.emailed.join(", ")}.`);
        if (r.heldReleased) parts.push(`${r.heldReleased} held consultant invitation${r.heldReleased === 1 ? "" : "s"} released.`);
        if (r.failed.length) parts.push(`Not emailed (use Resend invite on the Consultants tab): ${r.failed.join(", ")}.`);
        if (r.skipped.length) parts.push(`Skipped: ${r.skipped.map((x) => `${x.email} (${x.reason})`).join(", ")}.`);
        push(parts.join(" "));
        await load();
        return;
      }
      push(await changeBusinessStatus(business, next));
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not change this agency’s status.", "error");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  if (loading && !business) return <LoadingState variant="page" label="Loading agency" className="p-6" />;
  if (!business) {
    return (
      <div>
        <PageHeader title="Agency not found" />
        <p role="alert" className="text-sm text-red-700">{error || "This agency could not be found."}</p>
        <Link to="/admin/agencies" className="mt-3 inline-block text-sm font-semibold text-primary-700 underline">Back to Agencies</Link>
      </div>
    );
  }

  const tab: Tab = requested && TAB_IDS.includes(requested) ? requested : "details";
  const agency = business.agency;
  const c = business.counts;
  const people = c.admins + c.agents;
  // The gate (migration 20261117220000): agents, invites and the workspace need an operational business (Active with a signed, unexpired agreement, or SLIT's own).
  const operational = business.operational ?? business.status === "Active";
  const stage = (business.onboarding?.stage ?? null) as OnboardingStage | null;
  const onboardingRunning = !!stage && ACTIVE_STAGES.includes(stage);
  // 2026-11-18: approved businesses are Active before the agent agreement is signed (effective status Onboarding): the panel stays until then.
  const onboardingOpen = business.status !== "Active" || business.effectiveStatus === "Onboarding";
  const onboardingWords = operational ? "No active Global Admin yet."
    : business.onboarding?.readyToActivate ? "Agreement signed: ready to activate."
    : onboardingRunning ? `Onboarding: ${STAGE_LABEL[stage!] ?? stage}.`
    : stage ? `Onboarding ${(STAGE_LABEL[stage] ?? stage).toLowerCase()}; start it again.` : "Onboarding not started.";
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: "details", label: "Details" },
    { id: "documents", label: "Documents" },
    { id: "agents", label: "Consultants", count: people + c.inactiveAgents },
    { id: "students", label: "Students", count: c.students },
    { id: "applications", label: "Applications", count: c.applications },
    // AVETMISS-UI (2026-11-25): agent commissions, admins only (agent_commissions RLS is cms_is_admin).
    ...(isAdmin ? [{ id: "commissions" as Tab, label: "Commissions" }] : []),
  ];

  return (
    <div>
      <Link to="/admin/agencies" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-foreground-600 hover:text-foreground-900">
        <i className="ri-arrow-left-line" aria-hidden="true" /> Agencies
      </Link>
      <PageHeader
        title={business.name}
        description={[agency.registrationNumber ? `ABN ${agency.registrationNumber}` : agency.code, agency.address, `since ${formatDate(agency.createdAt)}`].filter(Boolean).join(", ")}
        actions={
          <>
            {business.onboarding?.readyToActivate ? <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200" data-testid="ready-to-activate">Ready to activate</span>
              : business.onboarding?.label && onboardingOpen ? <OnboardingStatusPill label={business.onboarding.label} />
              : <AgencyStatusBadge status={business.effectiveStatus ?? business.status} />}
            {business.status === "Active" && business.operational === false && business.gateReason ? <span className="text-xs font-medium text-amber-700" data-testid="business-gate-reason">{business.gateReason}</span> : null}
            <MessagePersonButton kind="agency" refId={agency.id} name={business.name} />
            {deletable ? <Button variant="outline" icon="ri-delete-bin-line" onClick={() => setDeleting(true)} data-testid="delete-business">Delete agency</Button> : null}
            {business.status === "Active"
              ? <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>Deactivate agency</Button>
              : <Button disabled={busy || !business.onboarding?.agreementReady || !ruleLets(agentRule.check, ruleGoOn)}
                title={!business.onboarding?.agreementReady ? "Needs the signed agent agreement" : !ruleLets(agentRule.check, ruleGoOn) ? "See the compliance rule below" : undefined}
                onClick={() => void change("Active")} data-testid="activate-business">{busy ? "Activating…" : business.status === "Onboarding" ? "Activate" : "Activate & invite"}</Button>}
          </>
        }
      />

      {business.status !== "Active" ? <div className="mb-4"><RuleGate check={agentRule.check} recheck={agentRule.recheck} goOn={ruleGoOn} setGoOn={setRuleGoOn} testId="agent-rule" /></div> : null}
      {onboardingOpen ? (
        <BusinessOnboarding business={business} onChanged={load} />
      ) : null}

      <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-background-200 bg-background-200 lg:grid-cols-3">
        {/* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */}
        <Summary label="Consultants" value={people} note={`${c.admins} Global Admin${c.admins === 1 ? "" : "s"}, ${c.agents} consultant${c.agents === 1 ? "" : "s"}${c.inactiveAgents ? `, ${c.inactiveAgents} inactive` : ""}`}
          warnText={c.admins === 0 ? onboardingWords : undefined}
          onClick={() => setParams({ tab: "agents" })} />
        <Summary label="Students" value={c.students} onClick={() => setParams({ tab: "students" })} />
        <div className="bg-background-50 px-4 py-3">
          <dt className="text-xs text-foreground-500">Applications</dt>
          <dd className="mt-1">
            <button type="button" onClick={() => setParams({ tab: "applications" })} className="font-heading text-xl font-bold tabular-nums text-foreground-950 hover:text-primary-700">{c.applications}</button>
            {/* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */}
            <div className="mt-1.5"><ApplicationStatusPills counts={business.statusCounts} limit={4} hrefFor={(s) => `/admin/agencies/${business.id}?tab=applications&status=${s}`} /></div>
          </dd>
        </div>
      </dl>

      <nav className="mb-5 flex flex-wrap gap-1 border-b border-background-200" aria-label="Agency sections">
        {tabs.map((item) => (
          <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => setParams(item.id === "details" ? {} : { tab: item.id })}
            className={`-mb-px cursor-pointer border-b-2 px-4 py-2.5 text-sm font-medium ${tab === item.id ? "border-primary-500 text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>
            {item.label}
            {item.count !== undefined ? <span className="ml-1.5 rounded-full bg-background-200 px-1.5 py-0.5 text-2xs tabular-nums text-foreground-700">{item.count}</span> : null}
          </button>
        ))}
      </nav>

      {tab === "details" ? <DetailsSection agencyId={agency.id} onSaved={load} /> : null}
      {tab === "details" && business.status === "Active" ? <div className="mt-6"><BusinessOnboarding business={business} onChanged={load} /></div> : null}
      {tab === "documents" ? <BusinessOnboarding business={business} onChanged={load} part="documents" /> : null}
      {tab === "details" ? <BusinessOfficesCard agencyId={business.id} businessName={business.name} /> : null}
      {tab === "details" ? <OmaraAgentsPanel mode="linked" agencyId={business.id} /> : null}
      {tab === "agents" ? <AgentsSection business={{ id: business.id, name: business.name, status: business.status, operational, gateReason: business.gateReason ?? null, holding: !operational && business.status === "Onboarding" && stage !== "declined" }} onChanged={load} /> : null}
      {/* Owner 2026-11-24: add a student (with their first application) for this business from its own page. */}
      {tab === "students" || tab === "applications" ? <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-card border border-background-200 bg-white px-4 py-3">
        <p className="text-sm text-foreground-600">{tab === "students" ? "Add a student for one of this agency’s consultants; you are then asked whether to add an application too." : "A new application starts in Applications: pick the student, the agency and the consultant, then the application opens."}</p>
        <Button size="sm" icon={tab === "students" ? "ri-user-add-line" : "ri-file-add-line"} disabled={business.status !== "Active"} title={business.status !== "Active" ? "The agency must be Active" : undefined}
          onClick={() => { if (tab === "students") setAddingStudent(true); else navigate("/admin/applications/new"); }} data-testid="business-add-student">{tab === "students" ? "Add student" : "New application"}</Button>
      </div> : null}
      <AddStudentDialog open={addingStudent} onClose={() => setAddingStudent(false)} onAdded={() => { setAddedCount((n) => n + 1); void load(); }}
        presetBusiness={addingStudent ? presetBusiness : undefined} />
      {tab === "students" ? <StudentsTable key={`students:${addedCount}`} businessId={business.id} emptyText="Students appear here when this agency’s consultants add them." /> : null}
      {tab === "commissions" && isAdmin ? <BusinessCommissions agencyId={business.id} /> : null}
      {tab === "applications" ? <ApplicationsTab key={`${agency.id}:${params.get("status") ?? ""}:${addedCount}`} agencyId={agency.id} initialStatus={params.get("status") ?? ""} /> : null}

      <ConfirmDialog
        open={confirm}
        title={`Deactivate ${business.name}?`}
        message={`Its ${people} agent${people === 1 ? "" : "s"} will not be able to sign in. Students, applications and history are kept, and you can activate it again at any time.`}
        confirmLabel={busy ? "Deactivating…" : "Deactivate agency"}
        onConfirm={() => { if (!busy) void change("Inactive"); }}
        onCancel={() => { if (!busy) setConfirm(false); }}
      />
      {deleting && business ? <DeleteBusinessDialog business={{ id: business.id, name: business.name, abn: String(agency?.registrationNumber ?? "") }}
        onClose={() => setDeleting(false)} onDeleted={(message) => { setDeleting(false); push(message); navigate("/admin/agencies"); }} /> : null}
    </div>
  );
}

function Summary({ label, value, note, warnText, action, onClick }: { label: string; value: number; note?: string; warnText?: string; action?: ReactNode; onClick: () => void }) {
  return (
    <div className="bg-background-50 px-4 py-3">
      <dt className="text-xs text-foreground-500">{label}</dt>
      <dd className="mt-1">
        <button type="button" onClick={onClick} className="font-heading text-xl font-bold tabular-nums text-foreground-950 hover:text-primary-700">{value}</button>
        {note ? <p className={`mt-0.5 text-xs ${warnText ? "font-medium text-amber-700" : "text-foreground-600"}`} data-testid={warnText ? "summary-onboarding-stage" : undefined}>{warnText ? `${warnText} ${note}` : note}</p> : null}
        {action ? <div className="mt-1.5">{action}</div> : null}
      </dd>
    </div>
  );
}

function DetailsSection({ agencyId, onSaved }: { agencyId: string; onSaved: () => Promise<void> }) {
  const [agency, setAgency] = useState<AgencySummary | null>(null);
  // A failed load is shown with Try again (owner 2026-11-24: "Loading details is not loading"), never an endless "Loading".
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed("");
    void getAgency(agencyId).then((found) => {
      if (!active) return;
      setAgency(found);
      if (!found) setFailed("The business details could not be found.");
    }).catch((e: unknown) => { if (active) { setAgency(null); setFailed(e instanceof Error ? e.message : "The agency details could not be loaded."); } });
    return () => { active = false; };
  }, [agencyId, attempt]);
  if (agency) return <DetailsTab key={agency.id} agency={agency} onSaved={onSaved} />;
  return failed ? <p role="alert" className="text-sm text-red-700" data-testid="details-error">{failed}{" "}
    <button type="button" className="font-semibold underline" onClick={() => setAttempt((n) => n + 1)}>Try again</button></p>
    : <LoadingState variant="panel" rows={6} label="Loading details" />;
}

/** The business's agents: add, activate, deactivate, and resend a sign-in invitation still waiting. */
function AgentsSection({ business, onChanged }: { business: { id: string; name: string; status: BusinessStatus; operational: boolean; gateReason: string | null; holding: boolean }; onChanged: () => Promise<void> }) {
  const { push } = useToast();
  const [rows, setRows] = useState<DirectoryAgent[] | null>(null);
  const [logins, setLogins] = useState<Record<string, PortalLoginState>>({});
  const loginOf = (r: DirectoryAgent): PortalLoginState | undefined => logins[r.email.toLowerCase()];
  /** Active once a password exists, also one created while signing the application (not yet linked until the first sign-in). */
  const signIn = (r: DirectoryAgent) => { const st = agentSignInStatus(r); return st === "Invited" && loginOf(r)?.passwordSet ? "Active" : st; };
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [activating, setActivating] = useState<AgentToActivate | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirm, setConfirm] = useState<DirectoryAgent | null>(null);
  const [busyId, setBusyId] = useState("");
  // AGENCY-BRANCHES (owner 2026-12-18): each consultant's branch, and the agency's branches with their consultant counts
  const { branches } = useAgencyBranches(business.id);
  const [branchOf, setBranchOf] = useState<Record<string, string>>({});
  const [branchAdmins, setBranchAdmins] = useState<Set<string>>(new Set());
  // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
  const [adminsVersion, setAdminsVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void consultantBranches((rows ?? []).map((r) => r.agentId)).then((m) => { if (live) setBranchOf(m); }).catch(() => undefined);
    void consultantBranchAdmins((rows ?? []).map((r) => r.agentId)).then((m) => { if (live) setBranchAdmins(m); }).catch(() => undefined);
    return () => { live = false; };
  }, [rows, adminsVersion]);
  // BRANCH-ADMIN (owner 2026-12-21): SLIT (or the agency's Global Admin) makes an active consultant Branch Admin of their branch
  // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): who appoints a Branch Admin; no configurable value.
  const toggleBranchAdmin = async (agentId: string, on: boolean) => {
    setBusyId(agentId);
    // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
    try { await setBranchAdmin(agentId, on); setAdminsVersion((v) => v + 1); push(on ? "Branch Admin appointed." : "Branch Admin removed.", "success"); }
    catch (e) { push(e instanceof Error ? e.message : "The Branch Admin could not be changed.", "error"); } finally { setBusyId(""); }
  };
  const branchCounts = useMemo(() => Object.values(branchOf).reduce<Record<string, number>>((m, b) => { if (b) m[b] = (m[b] ?? 0) + 1; return m; }, {}), [branchOf]);
  // Referee checks still out on the business's onboarding (shown under an Active agent as "Reference check pending").
  const [refsPending, setRefsPending] = useState(0);
  useEffect(() => {
    let live = true;
    void listOnboarding(business.id).then((rows) => {
      const latest = rows.find((r) => r.kind !== "agent") ?? rows[0];
      if (live) setRefsPending(latest ? latest.referees.filter((r) => r.status !== "received" && r.status !== "cancelled").length : 0);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [business.id]);
  useEffect(() => {
    let active = true;
    setError("");
    listBusinessAgents(business.id).then((r) => {
      if (!active) return;
      setRows(r);
      // A login made with the password chosen at signing is linked to the agent only at the first sign-in: ask Auth directly (2026-11-24).
      void portalLoginState(r.map((x) => x.email.toLowerCase())).then((m) => { if (active) setLogins(m); }).catch(() => undefined);
    }).catch((e) => { if (active) setError(e instanceof Error ? e.message : "We could not load consultants."); });
    return () => { active = false; };
  }, [business.id, reload]);
  const refresh = () => { setReload((n) => n + 1); void onChanged(); };
  const openDialog = (agent: AgentToActivate | null) => { setActivating(agent); setDialogOpen(true); };
  const deactivate = async (row: DirectoryAgent) => {
    setBusyId(row.agentId);
    try {
      await deactivateAgent(row.agentId);
      push(`${row.name} deactivated.`);
      refresh();
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not deactivate this consultant.", "error");
    } finally {
      setBusyId("");
      setConfirm(null);
    }
  };
  const resend = async (row: DirectoryAgent) => {
    setBusyId(row.agentId);
    try {
      push(await resendInvitation(row));
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not resend that invitation.", "error");
    } finally {
      setBusyId("");
    }
  };
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-background-200 px-4 py-3">
        <p className="text-sm text-foreground-600">Consultants of {business.name}. Each consultant has their own students. Consultants are covered by the agency&apos;s onboarding: adding one sends only their sign-in invitation{business.holding ? ", held until an administrator activates the agency" : ""}.</p>
        {business.operational || business.holding ? <Button size="sm" icon="ri-user-add-line" onClick={() => openDialog({ name: "", email: "", business })} data-testid="add-agent">Add consultant</Button>
          : <span className="flex items-center gap-2"><Button size="sm" icon="ri-user-add-line" disabled title={business.gateReason ?? "Available once the agency is active with a signed agent agreement."} data-testid="add-agent">Add consultant</Button>
            <span className="text-xs font-medium text-amber-700" data-testid="add-agent-reason">{business.gateReason ?? "Consultants can be added once the agency is active with a signed, unexpired agent agreement."}</span></span>}
      </div>
      {error ? <ListMessage icon="ri-error-warning-line" title="Consultants did not load" text={error} action={<Button size="sm" variant="outline" onClick={() => setReload((n) => n + 1)}>Try again</Button>} />
        : rows === null ? <LoadingState variant="table" columns={5} label="Loading consultants" className="p-4" />
        : rows.length === 0 ? <ListMessage icon="ri-team-line" title="No consultants yet" text={business.operational || business.holding ? "Add this agency's first consultant." : "Complete the onboarding first."} action={business.operational || business.holding ? <Button size="sm" onClick={() => openDialog({ name: "", email: "", business })}>Add consultant</Button> : undefined} /> : (
          <ResponsiveTable>
            <thead>
              <tr>
                <th className="w-[30%]">Consultant</th>
                <th className="w-[12%]">MARN</th>
                <th className="w-[9%]">Students</th>
                <th className="w-[20%]">Applications</th>
                <th className="w-[11%]">Status</th>
                <th className="w-[18%]"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.agentId}>
                  <td>
                    <Link to={`/admin/consultants/${r.agentId}`} className="font-semibold text-foreground-900 hover:text-primary-700">{r.name}</Link><PersonMessageIcon phone={r.phone} name={r.name} email={r.email} />
                    {/* // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value. */}
                    <p className="mt-0.5 text-xs text-foreground-500">{[r.role === "agency_admin" ? "Global Admin" : branchAdmins.has(r.agentId) ? "Branch Admin" : "Consultant", r.email].filter(Boolean).join(", ")}</p>
                    {branchOf[r.agentId] ? <p className="text-xs text-foreground-600" data-testid={`agent-branch-${r.agentId}`}><i className="ri-building-line mr-1" aria-hidden="true" />{branches?.find((b) => b.id === branchOf[r.agentId])?.name ?? ""}</p> : null}
                    {r.registered === false ? <p className="text-xs font-medium text-amber-700">No longer registered with OMARA</p> : null}
                    {r.externalOnDirect ? <p className="text-xs font-medium text-amber-700" data-testid="external-on-direct">{brandText("External account on SLIT-DIRECT (not @slit.edu.au); kept as is, for a decision")}</p> : null}
                  </td>
                  <td className="tabular-nums">{r.marn || <span className="text-xs text-foreground-500">None</span>}</td>
                  <td><Link to={`/admin/consultants/${r.agentId}`} className="font-bold text-foreground-900 hover:text-primary-700">{r.students}</Link></td>
                  <td>{Object.keys(r.statusCounts).length ? <ApplicationStatusPills counts={r.statusCounts} limit={3} /> : <span className="text-xs text-foreground-500">None</span>}</td>
                  {/* Owner 2026-11-24: once the business is Active its admin agent shows Active; what is still open is a sub-status under it. */}
                  {/* Owner 2026-11-24: Active only once the agent has created their password; Invited until then; Not invited when none was sent. */}
                  <td><AgentStatusBadge status={signIn(r)} />
                    {signIn(r) === "Invited" ? <p className="mt-1 text-2xs font-medium text-amber-700">Waiting for them to create a password</p> : null}
                    {!r.profileId && loginOf(r)?.passwordSet ? <p className="mt-1 text-2xs font-medium text-emerald-700" data-testid="agent-password-set">{loginOf(r)?.setAtSigning ? "Password created at signing" : "Password set"}{loginOf(r)?.lastSignInAt ? `, last signed in ${new Date(loginOf(r)!.lastSignInAt!).toLocaleDateString("en-AU", { timeZone: rtoZone() })}` : ", not signed in yet"}</p> : null}
                    {(r.status === "Active" || r.status === "Invited") && r.role === "agency_admin" && refsPending > 0 ? <p className="mt-1 text-2xs font-medium text-sky-800" data-testid="agent-refs-pending">Reference check pending ({refsPending})</p> : null}
                    {r.status === "Onboarding" ? <p className={`mt-1 text-2xs font-medium ${r.onboarding?.ready ? "text-emerald-700" : "text-sky-800"}`} data-testid="agent-onboarding-words">{agentOnboardingWords(r.onboarding)}</p> : null}
                    {r.status === "Declined" ? <p className="mt-1 text-2xs font-medium text-red-700">Rejected; no sign-in</p> : null}</td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {awaitingPassword(r) && r.email && !loginOf(r)?.passwordSet ? <Button size="sm" variant={r.invitationId ? "outline" : "primary"} icon="ri-mail-send-line" disabled={busyId === r.agentId} onClick={() => void resend(r)} data-testid={`send-invite-${r.agentId}`}>{busyId === r.agentId ? "Sending…" : r.invitationId ? "Resend invite" : "Send invite"}</Button> : null}
                      {r.status === "Onboarding" ? <span className="text-xs text-foreground-500">Sent at Activate</span>
                        : r.status === "Inactive" || r.status === "Declined"
                        ? !business.operational ? null : <Button size="sm" onClick={() => openDialog(toActivate(r))}>Activate</Button>
                        : <Button size="sm" variant="ghost" disabled={busyId === r.agentId} onClick={() => setConfirm(r)}>Deactivate</Button>}
                      {/* // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value. */}
                      {r.role !== "agency_admin" && r.status === "Active" ? <Button size="sm" variant="ghost" disabled={busyId === r.agentId} data-testid={`branch-admin-toggle-${r.agentId}`}
                        onClick={() => void toggleBranchAdmin(r.agentId, !branchAdmins.has(r.agentId))}>{branchAdmins.has(r.agentId) ? "Remove Branch Admin" : "Make Branch Admin"}</Button> : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        )}
      <div className="px-4 pb-4"><AgencyBranches agencyId={business.id} canManage counts={branchCounts} /></div>
      <ActivateAgentDialog agent={activating} open={dialogOpen} onClose={() => setDialogOpen(false)} onDone={refresh} />
      <ConfirmDialog open={Boolean(confirm)} title={`Deactivate ${confirm?.name ?? "this consultant"}?`}
        message="They will not be able to sign in, and an invitation still waiting is withdrawn. Their students and applications stay with the agency."
        confirmLabel={busyId ? "Deactivating…" : "Deactivate consultant"} onConfirm={() => { if (confirm && !busyId) void deactivate(confirm); }} onCancel={() => { if (!busyId) setConfirm(null); }} />
    </Card>
  );
}
