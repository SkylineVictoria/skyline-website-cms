// STAFF-USERS (owner 2026-12-24): Users & Permissions is one list of people: every staff member and every Admin or Editor, once each. The Employees page
// shows the same people and the same count (people_counts). Nobody is merged, given access or emailed by opening this page.
// rule-policy: technical staff-users 2026-12-24 owner (STAFF-USERS): columns, filters and drawers; the database decides every change.
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import EmailField from "@/components/identity/EmailField";
import PersonFace from "@/components/staff/PersonFace";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { accessLabels, filterPeople, lastSignIn, LOGIN_LABEL, peopleList, PEOPLE_FILTERS, roleLabel, type People, type PeopleFilter, type Person } from "@/lib/people";
import { isEmailTakenError, normalizeEmail } from "@/lib/identity/email";
import { useDataChanged } from "@/lib/liveData";
import { staffAdminActions } from "@/lib/staffApi";
import { TEXT_INVITE_LABEL } from "@/lib/textInvite";
import DraftResume from "@/pages/admin/components/DraftResume";
import DraftStatus from "@/pages/admin/components/DraftStatus";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Modal, PageHeader, Select, SidePopups, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { useToast } from "@/pages/admin/components/toastContext";
import { passwordResetUrl, useAuth } from "@/pages/admin/lib/authContext";
import { useAdminData } from "@/pages/admin/lib/storeContext";
import type { AdminUser, Role } from "@/pages/admin/lib/types";
import { useSlotDraft } from "@/pages/admin/lib/useSlotDraft";
import TwoStepSignInPanel from "@/pages/admin/security/TwoStepSignInPanel";
import { callAdminUsers } from "@/pages/admin/users/api";
import PersonPanel from "@/pages/admin/users/PersonPanel";

const PERMISSIONS: { area: string; admin: boolean; editor: boolean }[] = [
  { area: "Dashboard", admin: true, editor: true },
  { area: "Courses", admin: true, editor: true },
  { area: "Pages", admin: true, editor: true },
  { area: "Header & Navigation", admin: true, editor: true },
  { area: "Footer", admin: true, editor: true },
  { area: "Website settings", admin: true, editor: false },
  { area: "Media Library", admin: true, editor: true },
  { area: "Documents & Policies", admin: true, editor: true },
  { area: "Forms", admin: true, editor: true },
  { area: "Links", admin: true, editor: true },
  { area: "Users & Permissions", admin: true, editor: false },
  { area: "Activity Log", admin: true, editor: false },
];
const emptyUser = (): AdminUser => ({ id: "", name: "", email: "", role: "Editor", status: "Active", lastLogin: "—" });

export default function UsersPage() { return <SidePopups><UsersScreen /></SidePopups>; }

function UsersScreen() {
  const { refreshUsers } = useAuth();
  const { logActivity, reload } = useAdminData();
  const { push } = useToast();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<People | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [sendTo, setSendTo] = useState<Person | null>(null);
  const [resetTo, setResetTo] = useState<Person | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const slot = useSlotDraft<AdminUser>("user", () => null, emptyUser);
  const draft = slot.draft, setDraft = slot.setDraft;
  const [inviteMobile, setInviteMobile] = useState("");
  const [inviteReason, setInviteReason] = useState("");
  const [emailError, setEmailError] = useState<unknown>(null);
  const [emailBlocking, setEmailBlocking] = useState(false);
  const load = useCallback(async () => {
    try { setData(await peopleList()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The list could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  // ?person=<key> opens someone here; ?user=<id of an Admin or Editor> comes from other screens (EMAIL-IN-USE-WHERE, attendance) in the record drawer.
  const asked = params.get("user"), people = data?.people ?? [];
  const open = people.find((p) => p.key === params.get("person")) ?? (asked ? people.find((p) => p.cmsId === asked) : undefined);
  const show = (key: string | null) => setParams((old) => { const n = new URLSearchParams(old); n.delete("user"); if (key) n.set("person", key); else n.delete("person"); return n; }, { replace: !key });
  const changed = (message: string) => { push(message); void load(); void refreshUsers(); };
  const shown = filterPeople(people, filter, search);
  const twins = new Set((data?.duplicates ?? []).flatMap((d) => [d.a, d.b]));

  const closeInvite = () => { slot.close(); setEmailError(null); setInviteMobile(""); setInviteReason(""); };
  const invite = async () => {
    if (!draft || emailBlocking) return;
    setBusy(true); setEmailError(null);
    const r = await callAdminUsers({ action: "invite", email: normalizeEmail(draft.email), name: draft.name.trim(), role: draft.role, reason: inviteReason.trim(), redirectTo: passwordResetUrl(), ...(inviteMobile.trim() ? { mobile: inviteMobile.trim() } : {}) });
    setBusy(false);
    if (!r.ok) { if (isEmailTakenError(r.body)) setEmailError(r.body); else push(r.error ?? "Could not create the invitation", "error"); return; }
    logActivity("Invited", draft.name, "Users"); reload();
    const text = typeof r.data?.text === "string" ? r.data.text : null;
    if (text) push(TEXT_INVITE_LABEL[text] ?? "The text message was not sent", text === "sent" ? "success" : "error");
    if (!r.data?.emailSent && typeof r.data?.inviteLink === "string") setLink(r.data.inviteLink);
    closeInvite(); changed(r.data?.emailSent ? "Invitation email sent" : "Invitation created");
  };
  const sendLink = async () => {
    if (!sendTo?.staffId) return;
    const p = sendTo; setSendTo(null); setBusy(true);
    try { const r = await staffAdminActions.inviteLogin(p.staffId as string); if (r.link) setLink(r.link); changed(r.link ? "Email sending is off: copy the link." : `Sign-in link sent to ${p.email}.`); }
    catch (e) { push(e instanceof Error ? e.message : "The sign-in link could not be sent.", "error"); } finally { setBusy(false); }
  };
  const reset = async () => {
    if (!resetTo) return;
    const p = resetTo; setResetTo(null);
    setBusy(true); const r = await callAdminUsers({ action: "reset", key: p.key, redirectTo: passwordResetUrl() }); setBusy(false);
    push(r.ok ? `Reset link sent to ${p.email}.` : r.error ?? "The reset link could not be sent.", r.ok ? undefined : "error");
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(true); const r = await callAdminUsers({ action: "delete", email: removing.email, reason: removeReason.trim() }); setBusy(false);
    if (!r.ok) { push(r.error ?? "Could not remove the user", "error"); return; }
    logActivity("Removed", removing.name, "Users"); setRemoving(null); setRemoveReason(""); show(null);
    // CMS-USER-REMOVE (owner 2026-12-08): the user is deleted; their sign-in too unless another role still uses it
    changed(r.data?.signInRemoved === true ? "User removed. Their sign-in was deleted too." : "User removed. Their sign-in stays because they also use it elsewhere.");
  };

  return <div>
    <PageHeader title="Users & Permissions" breadcrumb="Governance" description="Everyone who works here: staff, Admins and Editors, once each. Being staff opens the Staff Portal only; Admin and Editor access is given separately, with a reason."
      actions={<Button icon="ri-user-add-line" onClick={() => slot.openNew()}>Invite user</Button>} />
    <DraftResume items={slot.pending.filter((d) => d.id === "new").map((d) => ({ id: d.id, label: "New user invitation (not sent yet)" }))} onResume={(id) => slot.resume(id)} onDiscard={slot.dropPending} />
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <div role="tablist" aria-label="Filter people" className="inline-flex max-w-full overflow-x-auto rounded-md border border-background-300 p-0.5">{PEOPLE_FILTERS.map((f) => <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)} data-testid={`people-${f.id}`}
        className={`cursor-pointer whitespace-nowrap rounded px-3 py-1.5 text-sm ${filter === f.id ? "bg-primary-500 font-semibold text-background-50" : "text-foreground-700 hover:bg-background-100"}`}>{f.label}{data ? ` ${f.count(data.counts)}` : ""}</button>)}</div>
      <div className="w-full sm:w-72"><TextInput type="search" aria-label="Search people" placeholder="Search name, email or staff number" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {data ? <p className="text-sm text-foreground-600" data-testid="people-count">{data.counts.staff} staff and {data.counts.admins} with admin access, {data.counts.both} of them both: {data.counts.people} people</p> : null}
    </div>
    {error ? <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error} <button type="button" className="cursor-pointer font-semibold underline" onClick={() => void load()}>Try again</button></p> : null}
    {!data ? error ? null : <LoadingState variant="table" columns={7} label="Loading people" /> : <Card className="data-table-frame mb-5">
      {shown.length ? <table className="data-table w-full text-left text-sm" data-testid="people-table">
        <thead className="border-b border-background-200 text-xs uppercase text-foreground-500"><tr>{["Name", "Email", "Staff role", "System access", "Login", "Two-step", "Last sign-in"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{shown.map((p) => <tr key={p.key} className="border-b border-background-100 last:border-0 hover:bg-background-100/60" data-testid="person-row" data-key={p.key}>
          <td data-label="Name" className="px-4 py-3"><button type="button" onClick={() => show(p.key)} className="flex cursor-pointer items-center gap-2.5 text-left font-medium text-primary-700 hover:underline"><PersonFace name={p.name} photo={p.photo} /><span>{p.name}{p.me ? <span className="text-xs text-foreground-500"> (you)</span> : null}{twins.has(p.key) ? <span className="block text-xs font-semibold text-amber-800">Possible duplicate</span> : null}</span></button></td>
          <td data-label="Email" className="break-all px-4 py-3">{p.email}</td>
          <td data-label="Staff role" className="px-4 py-3">{roleLabel(p)}{p.staffStatus === "inactive" ? <span className="block text-xs text-foreground-500">Inactive</span> : null}{!p.staffId && p.active && !p.staffStage ? <button type="button" onClick={() => show(p.key)} className="block cursor-pointer text-xs font-semibold text-primary-700 underline">Add staff record</button> : null}</td>
          <td data-label="System access" className="px-4 py-3"><span className="flex flex-wrap gap-1">{accessLabels(p).map((l) => <Badge key={l} tone={l === "Admin" || l === "Editor" ? "primary" : l === "Staff only" || l === "No access" ? "muted" : "secondary"}>{l}</Badge>)}</span></td>
          <td data-label="Login" className="px-4 py-3">{LOGIN_LABEL[p.login]}{p.login === "none" && p.staffStatus === "active" ? <button type="button" disabled={busy} onClick={() => setSendTo(p)} data-testid="row-send-link" className="block cursor-pointer text-xs font-semibold text-primary-700 underline disabled:opacity-50">Send sign-in link</button> : null}</td>
          <td data-label="Two-step" className="px-4 py-3">{p.mfa ? "Set up" : "Not set up"}</td>
          <td data-label="Last sign-in" className="px-4 py-3 text-foreground-600">{lastSignIn(p.lastSignInAt)}</td></tr>)}</tbody></table>
        : <EmptyState icon="ri-team-line" title="Nobody here" description={search ? "Try another search." : "Nobody matches this filter."} />}</Card>}

    <div className="mb-5"><h2 className="mb-2 text-base font-semibold text-foreground-900">Two-step sign-in</h2><TwoStepSignInPanel /></div>
    <Card className="p-5"><h2 className="mb-1 font-heading text-base font-semibold text-foreground-950">What each access opens</h2><p className="mb-4 text-sm text-foreground-600">Staff only opens the Staff Portal and none of these.</p>
      <ResponsiveTable><thead><tr className="border-b border-background-200 text-xs uppercase tracking-wide text-foreground-500"><th className="px-3 py-2.5 font-medium">Area</th><th className="px-3 py-2.5 text-center font-medium">Admin</th><th className="px-3 py-2.5 text-center font-medium">Editor</th></tr></thead>
        <tbody className="divide-y divide-background-200">{PERMISSIONS.map((p) => <tr key={p.area}><td className="px-3 py-2.5 text-foreground-800">{p.area}</td>{[p.admin, p.editor].map((yes, i) => <td key={i} className="px-3 py-2.5 text-center"><i className={yes ? "ri-check-line text-primary-600" : "ri-subtract-line text-foreground-300"} aria-label={yes ? "Yes" : "No"} /></td>)}</tr>)}</tbody></ResponsiveTable></Card>

    {open && data ? <PersonPanel key={open.key} person={open} people={people} duplicates={data.duplicates} busy={busy} onClose={() => show(null)} onOpen={show} onChanged={changed} onSendLink={setSendTo} onReset={setResetTo} onRemove={(p) => { setRemoveReason(""); setRemoving(p); }} /> : null}
    <Modal open={!!draft} title="Invite user" onClose={closeInvite} footer={<><Button variant="outline" onClick={closeInvite}>Cancel</Button>
      <NeedsButton icon="ri-check-line" onClick={() => void invite()} missing={[draft?.name.trim() ? "" : "the name", draft?.email.trim() ? "" : "the email", reasonMissing(inviteReason)]} disabled={busy || emailBlocking}>{busy ? "Sending invite…" : "Send invite"}</NeedsButton></>}>
      {draft ? <div className="space-y-4"><DraftStatus draft={slot} />
        <p className="text-sm text-foreground-700">This gives access to the admin site. To add a staff member without it, use HR, Employees.</p>
        <Field label="Full name" required><TextInput value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
        <Field label="Email" required><EmailField value={draft.email} onChange={(email) => setDraft({ ...draft, email })} kind="staff" context="admin" recordId={null} savedEmail={null} serverError={emailError} onStatusChange={(_s, b) => setEmailBlocking(b)} /></Field>
        <Field label="Mobile (optional)" hint="The invitation also goes by text. Opened from the text, they confirm their email with a code."><PhoneInput id="invite-mobile" name="invite_mobile" kind="mobile" value={inviteMobile} onChange={setInviteMobile} testId="invite-mobile" /></Field>
        <Field label="Access"><Select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}><option value="Admin">Admin</option><option value="Editor">Editor</option></Select></Field>
        <ReasonBox rows={2} value={inviteReason} onChange={setInviteReason} hint="Kept in the log" testId="invite-reason" />
        <p className="rounded-md border border-background-200 bg-background-100 px-3 py-2.5 text-xs text-foreground-600">They get a secure link to choose their own password. No password is set or kept here.</p></div> : null}</Modal>
    <ConfirmDialog open={!!sendTo} title="Send sign-in link" message={`Send a sign-in link to ${sendTo?.email}? They choose their own password from it, then sign in to the Staff Portal.`} confirmLabel="Send sign-in link" onConfirm={() => void sendLink()} onCancel={() => setSendTo(null)} />
    <ConfirmDialog open={!!resetTo} title="Send password reset link" message={`Email a password reset link to ${resetTo?.email}? They choose the new password themselves. This is kept in the Activity log.`} confirmLabel="Send reset link" onConfirm={() => void reset()} onCancel={() => setResetTo(null)} />
    <Modal open={!!removing} title={`Remove ${removing?.name ?? "user"}`} onClose={() => setRemoving(null)} footer={<><Button variant="outline" onClick={() => setRemoving(null)}>Cancel</Button><NeedsButton variant="danger" missing={[reasonMissing(removeReason)]} disabled={busy} onClick={() => void remove()}>Remove user</NeedsButton></>}>
      <p className="mb-3 text-sm text-foreground-700">They are deleted from the users and lose access to the admin site. Their sign-in is deleted too, unless they also use it as staff or in the portal. To keep them but block access, choose No access instead.</p>
      <ReasonBox rows={2} value={removeReason} onChange={setRemoveReason} hint="Kept in the log" /></Modal>
    <Modal open={!!link} title="Secure one-time link" onClose={() => setLink(null)} footer={<><Button variant="outline" onClick={() => setLink(null)}>Close</Button>
      <Button icon="ri-file-copy-line" onClick={() => { navigator.clipboard.writeText(link ?? "").then(() => push("Link copied"), () => push("Copy failed: select the link and copy it", "error")); }}>Copy link</Button></>}>
      <p className="mb-3 text-sm text-foreground-700">Give this link to the person so they can choose their own password. It works once and only for a short time.</p>
      <code className="block break-all rounded-md border border-background-200 bg-background-100 px-3 py-2.5 text-xs text-foreground-700">{link}</code></Modal>
  </div>;
}
