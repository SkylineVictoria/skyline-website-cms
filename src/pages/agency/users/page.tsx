import ResponsiveTable from "@/components/ui/ResponsiveTable";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Navigate, useSearchParams } from 'react-router-dom';
import { supabase } from "@/pages/admin/lib/supabase";
import { portalPasswordResetUrl } from "@/pages/agency/lib/portalAuthContext";
import { invokePortalUsers, listAgencies, listInvitations, listPortalUsers, ROLE_LABELS, type InvitationRow, type PortalUserRow } from "@/pages/agency/lib/portalData";
import type { PortalAgency } from "@/pages/agency/lib/portalAuthContext";
import { PageHeading, PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { usePortalAuth } from "../lib/portalAuthContext";
import InstitutionAgents from "../components/InstitutionAgents";
import BusinessAgentInvites from "../components/BusinessAgentInvites";
import AgencyBranches from "../components/AgencyBranches";
import { useAgencyBranches } from "../lib/agencyBranches";
import { canManagePortalUsers } from "../lib/applicationAccess";
import { useToast } from "../components/Dialog";
import { ConfirmUserDialog, UserDialog } from "../components/UserDialog";
import { deactivationBlock, roleChangeBlock, type UserFormValues } from "../lib/userValidation";

// AGENCY-CONSULTANTS (owner 2026-12-18): the agency admin is shown as Global Admin, everyone else working for the agency as Consultant.
const ROLES = [
  { value: "agent", label: "Consultant" },
  { value: "agency_admin", label: "Global Admin" },
  // ACM-004 (client 2026-12-10): financial-only (commission batches, invoices, payments); not a consultant, sees no students
  { value: "agency_accountant", label: "Agency accountant (commissions only)" },
];

export default function AdminUsersPage() {
  const { selectedScope, role, adminBranch } = usePortalAuth();
  if (role === 'slit_admin') return <Navigate to="/admin/agencies" replace />;
  // BRANCH-ADMIN (owner 2026-12-21): a Branch Admin manages their own branch here (its consultants and details)
  // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
  if (role === "agent" && adminBranch && !selectedScope?.tenantId) return <BranchAdminPage />;
  // UI reflection only: portal-admin-users and RLS enforce who may manage whom.
  if (!canManagePortalUsers(role)) {
    return <PortalError message="User management is available to organization and agency administrators only." />;
  }
  return selectedScope?.tenantId ? <InstitutionAgents /> : <LegacyUsersPage />;
}

/** BRANCH-ADMIN (owner 2026-12-21): My branch, for a Branch Admin: add consultants to the branch, invite / switch them off, edit the branch. */
// rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): the Branch Admin's own-branch page; the database keeps every action to the branch; no configurable value.
function BranchAdminPage() {
  const { adminBranch, agency } = usePortalAuth();
  const { toast, show } = useToast();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
  const addInitial = useMemo<UserFormValues>(() => ({ name: "", email: "", role: "agent", agencyId: "", branchId: adminBranch?.id ?? "" }), [adminBranch?.id]);
  if (!adminBranch) return null;
  const submitAdd = async (values: UserFormValues) => {
    // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
    const data = await invokePortalUsers({ action: "invite", email: values.email, name: values.name, role: "agent", branchId: adminBranch.id, redirectTo: portalPasswordResetUrl() });
    setNotice(data.warning ? String(data.warning) : "");
    if (!data.warning) show(`Invitation sent to ${values.email}.`);
    setAdding(false);
  };
  return (
    <div className="space-y-6" data-testid="branch-admin-page">
      {/* // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value. */}
      <PageHeading eyebrow="My branch" title={adminBranch.name}
        description={`You are Branch Admin of ${adminBranch.name}${agency?.name ? ` at ${agency.name}` : ""}: you see the branch's applications, add its consultants and keep its details up to date.`}
        action={<button type="button" onClick={() => setAdding(true)} data-testid="branch-admin-add"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 hover:bg-primary-600">
          <i className="ri-user-add-line" aria-hidden="true" /> Add consultant</button>} />
      {/* // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value. */}
      {notice ? <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice}</p> : null}
      <BusinessAgentInvites onSent={show} />
      {/* // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value. */}
      <AgencyBranches agencyId={agency?.id ?? null} canManage={false} ownBranchId={adminBranch.id} />
      <UserDialog open={adding} mode="add" initial={addInitial} roles={[{ value: "agent", label: "Consultant" }]}
        branches={[{ id: adminBranch.id, name: adminBranch.name }]} existingEmails={[]} nameEditable
        onClose={() => setAdding(false)} onSubmit={submitAdd} />
      {toast}
    </div>
  );
}

type DialogState = { kind: "add" } | { kind: "edit"; user: PortalUserRow } | { kind: "status"; user: PortalUserRow } | null;

function LegacyUsersPage() {
  const { role, profile, agency: ownAgency, authUser } = usePortalAuth();
  const isSlit = role === "slit_admin";
  const authUserId = authUser?.id;
  const { toast, show } = useToast();
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [users, setUsers] = useState<PortalUserRow[]>([]);
  const [agencies, setAgencies] = useState<PortalAgency[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // AGENCY-BRANCHES: the agency's branches for Add User (a consultant or Global Admin joins one)
  const { branches } = useAgencyBranches(isSlit ? null : ownAgency?.id ?? null);
  // "Add user" in the workspace links here with ?add=1 to open the invite dialog straight away.
  useEffect(() => {
    if (searchParams.get("add") !== "1") return;
    setDialog({ kind: "add" });
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const [u, a, inv] = await Promise.all([listPortalUsers(), listAgencies(), listInvitations()]);
      setUsers(u);
      setInvitations(inv);
      setAgencies(a);
    } catch {
      setError("We could not load portal users.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useDataChanged(() => load(true));

  const activeAdmins = (agencyId: string | null) =>
    users.filter((u) => u.role === "agency_admin" && u.status === "Active" && u.agencyId === agencyId).length;

  const existingEmails = useMemo(() => [...users.map((u) => u.email), ...invitations.map((i) => i.email)], [users, invitations]);

  const showDelivery = (data: Record<string, unknown>, email: string) => {
    setInviteLink("");
    if (data.warning) {
      setNotice(String(data.warning));
    } else if (data.inviteLink) {
      setInviteLink(String(data.inviteLink));
      setNotice("Invitation saved. Share the secure setup link below with the user.");
    } else {
      setNotice("");
      show(data.existingIdentity ? `Invitation sent to ${email}. They already have a login, so they must click Activate access in the email before they can use the portal.` : `Invitation sent to ${email}.`);
    }
  };

  const handleInvitation = async (invitation: InvitationRow, action: "resend" | "revoke") => {
    setBusyId(invitation.id);
    setError("");
    setNotice("");
    setInviteLink("");
    try {
      const data = await invokePortalUsers({ action, invitationId: invitation.id, redirectTo: portalPasswordResetUrl() });
      if (action === "resend") showDelivery(data, invitation.email);
      else show(`Invitation for ${invitation.email} revoked.`);
      await load();
    } catch {
      setError("We could not update that invitation. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  // ---- dialog data (memoised so typing never resets the form) ----
  const editTarget = dialog?.kind === "edit" ? dialog.user : null;
  const addInitial = useMemo<UserFormValues>(() => ({ name: "", email: "", role: "agent", agencyId: agencies[0]?.id ?? "" }), [agencies]);
  const editInitial = useMemo<UserFormValues>(
    () => ({ name: editTarget?.fullName ?? "", email: editTarget?.email ?? "", role: editTarget?.role ?? "agent", agencyId: editTarget?.agencyId ?? "" }),
    [editTarget],
  );

  const submitAdd = async (values: UserFormValues) => {
    // An agency admin never sends an agency: the server uses the agency of their own membership.
    const data = await invokePortalUsers({
      action: "invite",
      email: values.email,
      name: values.name,
      role: values.role,
      ...(isSlit ? { agencyId: values.agencyId } : {}),
      ...(values.branchId ? { branchId: values.branchId } : {}),
      redirectTo: portalPasswordResetUrl(),
    });
    showDelivery(data, values.email);
    setDialog(null);
    await load();
  };

  const submitEdit = async (values: UserFormValues) => {
    if (!editTarget) return;
    // Only an organization administrator may rename another user (existing RLS on portal_profiles); the role goes through the function.
    if (isSlit && values.name !== editTarget.fullName) {
      const { error: nameError } = await supabase.from("portal_profiles").update({ full_name: values.name }).eq("id", editTarget.profileId);
      if (nameError) throw new Error("name update failed");
    }
    if (values.role !== editTarget.role || (isSlit && values.agencyId !== (editTarget.agencyId ?? ""))) {
      await invokePortalUsers({
        action: "update",
        profileId: editTarget.profileId,
        role: values.role,
        ...(isSlit ? { agencyId: values.agencyId } : {}),
        status: editTarget.status,
      });
    }
    show(`${values.name || editTarget.email} updated.`);
    setDialog(null);
    await load();
  };

  const statusTarget = dialog?.kind === "status" ? dialog.user : null;
  const nextStatus = statusTarget?.status === "Active" ? "Inactive" : "Active";
  const statusBlock = statusTarget
    ? deactivationBlock({
        isSelf: statusTarget.profileId === profile?.id,
        targetRole: statusTarget.role,
        targetActive: statusTarget.status === "Active",
        activeAdmins: activeAdmins(statusTarget.agencyId),
      })
    : null;

  const confirmStatus = async () => {
    if (!statusTarget) return;
    await invokePortalUsers({ action: "update", profileId: statusTarget.profileId, status: nextStatus });
    show(`${statusTarget.fullName || statusTarget.email} ${nextStatus === "Inactive" ? "deactivated" : "reactivated"}.`);
    setDialog(null);
    await load();
  };

  const editRoleBlock = (newRole: string) =>
    editTarget
      ? roleChangeBlock({ currentRole: editTarget.role, newRole, targetActive: editTarget.status === "Active", activeAdmins: activeAdmins(editTarget.agencyId) })
      : null;

  return (
    <div>
      <PageHeading
        eyebrow="Users"
        title={isSlit ? "Portal users" : "Your agency team"}
        description={isSlit ? "Invite agency administrators and consultants into any agency, resend or revoke pending invitations, and change roles or access. No passwords are stored in the portal." : `Invite and manage consultants for ${ownAgency?.name ?? "your agency"}. You can only manage users in your own agency.`}
        action={
          <button
            type="button"
            onClick={() => { setNotice(""); setInviteLink(""); setDialog({ kind: "add" }); }}
            className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md bg-primary-500 px-5 py-2.5 text-sm font-semibold text-background-50 transition-colors hover:bg-primary-600"
          >
            <i className="ri-user-add-line" aria-hidden="true" />
            Add user
          </button>
        }
      />

      {notice ? (
        <div className="mt-4 rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2.5 text-sm text-secondary-900" role="status">
          <p className="flex items-center gap-2"><i className="ri-checkbox-circle-line" aria-hidden="true" />{notice}</p>
          {inviteLink ? <p className="mt-2 break-all rounded border border-secondary-200 bg-background-50 px-2 py-1.5 font-mono text-xs text-foreground-700">{inviteLink}</p> : null}
        </div>
      ) : null}

      {/* PORTAL-AGENT-INVITES (2026-11-24): the business admin agent invites their own agents from the business's agent list. */}
      {!isSlit ? <BusinessAgentInvites onSent={(m) => { show(m); void load(); }} /> : null}
      {!isSlit ? <AgencyBranches agencyId={ownAgency?.id ?? null} canManage={role === "agency_admin"} /> : null}

      {invitations.length > 0 ? (
        <div className="mt-6 overflow-hidden rounded-card border border-background-200 bg-background-50">
          <h2 className="border-b border-background-200 px-4 py-3 font-heading text-base font-semibold text-foreground-950">Pending invitations</h2>
          <div className="">
            <ResponsiveTable>
              <tbody>
                {invitations.map((inv) => {
                  const mine = isSlit || inv.invitedBy === authUserId;
                  return (
                    <tr key={inv.id} className="border-b border-background-100 last:border-none">
                      <td className="px-4 py-3 text-foreground-950">{inv.email}</td>
                      {isSlit ? <td className="px-4 py-3 text-foreground-600">{inv.agencyName}</td> : null}
                      <td className="px-4 py-3 text-foreground-600">{ROLE_LABELS[inv.role]}</td>
                      <td className="px-4 py-3 text-xs font-semibold text-foreground-600">{inv.status === "expired" ? "Expired" : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}</td>
                      <td className="px-4 py-3">
                        {mine ? (
                          <div className="flex items-center justify-end gap-2">
                            {(["resend", "revoke"] as const).map((action) => (
                              <button
                                key={action}
                                type="button"
                                disabled={busyId === inv.id}
                                onClick={() => void handleInvitation(inv, action)}
                                className="cursor-pointer whitespace-nowrap rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-xs font-semibold capitalize text-foreground-800 transition-colors hover:border-primary-300 hover:text-primary-700 disabled:opacity-60"
                              >
                                {action}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="text-right text-xs text-foreground-500">Invited by {inv.invitedByName || "another administrator"}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </ResponsiveTable>
          </div>
        </div>
      ) : null}

      {/* PORTAL-DECLUTTER (owner 2026-12-21): an agency's people are listed once (Your consultants above); their sign-in accounts and roles fold away here. */}
      <details className="group mt-6" open={isSlit || undefined}>
        {/* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */}
        <summary className={`${isSlit ? "hidden" : "flex"} cursor-pointer list-none items-center gap-2 text-sm font-semibold text-foreground-800 hover:text-primary-700`}><i className="ri-arrow-right-s-line transition-transform group-open:rotate-90" aria-hidden="true" />Roles and sign-in accounts</summary>
        <div className={isSlit ? "" : "mt-3"}>
        {loading ? (
          <PortalLoading label="Loading portal users…" />
        ) : error ? (
          <PortalError message={error} onRetry={() => void load()} />
        ) : users.length === 0 ? (
          <PortalEmpty icon="ri-group-line" title="No portal users yet" message="Choose Add user to invite your first user." />
        ) : (
          <div className="overflow-hidden rounded-card border border-background-200 bg-background-50">
            <div className="">
              <ResponsiveTable>
                <thead>
                  <tr className="border-b border-background-200 bg-background-100 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500">
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Email</th>
                    {isSlit ? <th className="px-4 py-3">Agency</th> : null}
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.profileId} className="border-b border-background-100 last:border-none">
                      <td className="px-4 py-3 font-medium text-foreground-950">{user.fullName || "—"}</td>
                      <td className="px-4 py-3 text-foreground-600">{user.email}</td>
                      {isSlit ? <td className="px-4 py-3 text-foreground-600">{user.agencyName || "—"}</td> : null}
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-secondary-100 px-2.5 py-1 text-xs font-semibold text-secondary-900">
                          {user.role ? ROLE_LABELS[user.role] : "No role"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${user.status === "Active" ? "bg-accent-100 text-accent-900" : "bg-background-200 text-foreground-600"}`}>
                          {user.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {!isSlit && user.role === "agency_admin" && user.profileId !== profile?.id ? (
                          <p className="text-right text-xs text-foreground-500">Managed by SLIT</p>
                        ) : (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={!user.role}
                              onClick={() => setDialog({ kind: "edit", user })}
                              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-xs font-semibold text-foreground-800 transition-colors hover:border-primary-300 hover:text-primary-700 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <i className="ri-edit-line" aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setDialog({ kind: "status", user })}
                              className="cursor-pointer whitespace-nowrap rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-xs font-semibold text-foreground-800 transition-colors hover:border-primary-300 hover:text-primary-700"
                            >
                              {user.status === "Active" ? "Deactivate" : "Reactivate"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
            </div>
          </div>
        )}
        </div>
      </details>

      <UserDialog
        open={dialog?.kind === "add"}
        mode="add"
        initial={addInitial}
        roles={ROLES}
        agencies={isSlit ? agencies.map((a) => ({ id: a.id, name: a.name })) : undefined}
        branches={isSlit ? undefined : (branches ?? []).filter((b) => b.isActive).map((b) => ({ id: b.id, name: b.name }))}
        existingEmails={existingEmails}
        nameEditable
        onClose={() => setDialog(null)}
        onSubmit={submitAdd}
      />
      <UserDialog
        open={dialog?.kind === "edit"}
        mode="edit"
        initial={editInitial}
        roles={ROLES}
        agencies={isSlit ? agencies.map((a) => ({ id: a.id, name: a.name })) : undefined}
        existingEmails={[]}
        nameEditable={isSlit}
        roleBlock={editRoleBlock}
        onClose={() => setDialog(null)}
        onSubmit={submitEdit}
      />
      <ConfirmUserDialog
        open={dialog?.kind === "status"}
        name={statusTarget?.fullName || statusTarget?.email || ""}
        action={nextStatus === "Inactive" ? "deactivate" : "reactivate"}
        blockedReason={statusBlock}
        onClose={() => setDialog(null)}
        onConfirm={confirmStatus}
      />
      {toast}
    </div>
  );
}

