// STAFF-USERS (owner 2026-12-24): one person on Users & Permissions: their staff record, their login, and their Admin or Editor access. Each change is its
// own step; giving or removing access needs a reason and is logged.
// rule-policy: technical staff-users 2026-12-24 owner (STAFF-USERS): drawer layout; the database decides every change.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import EmailField from "@/components/identity/EmailField";
import DeactivateStaff from "@/components/staff/DeactivateStaff";
import LeavingLine from "@/components/staff/LeavingLine";
import PersonFace from "@/components/staff/PersonFace";
import FinanceRoleToggles from "@/components/finance/staff/FinanceRoleToggles";
import StudentSupportToggle from "@/components/finance/staff/StudentSupportToggle";
import RtoManagerToggle from "@/pages/admin/components/rto/RtoManagerToggle";
import { HrLink } from "@/pages/admin/components/Recruitment";
import { JobTypeField } from "@/pages/admin/components/hrms/JobType";
import { Badge, Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { isEmailTakenError, normalizeEmail } from "@/lib/identity/email";
import { accessHistory, accessLabels, accessOf, addStaffRecord, joinStaffRecord, lastSignIn, LOGIN_LABEL, notDuplicate, roleLabel, setAccess, type AccessChange, type Duplicate, type Person, type SystemAccess } from "@/lib/people";
import { staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { supabase } from "@/pages/admin/lib/supabase";

const NOTE = "text-xs text-foreground-600";
function Part({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return <section className="space-y-3 border-t border-background-200 pt-4" data-testid={testId}><h3 className="text-sm font-semibold text-foreground-950">{title}</h3>{children}</section>;
}
const WHY: Record<string, string> = { name: "the same name", mobile: "the same mobile", email: "the same email on two logins" };

export default function PersonPanel({ person: p, people, duplicates, busy: sending, onClose, onChanged, onOpen, onSendLink, onReset, onRemove }: {
  person: Person; people: Person[]; duplicates: Duplicate[]; busy: boolean; onClose: () => void; onChanged: (message: string) => void; onOpen: (key: string) => void;
  onSendLink: (p: Person) => void; onReset: (p: Person) => void; onRemove: (p: Person) => void;
}) {
  const access = accessOf(p), words = p.name.trim().split(/\s+/);
  const [next, setNext] = useState<SystemAccess | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [log, setLog] = useState<AccessChange[] | null>(null);
  const [leaving, setLeaving] = useState(false), [adding, setAdding] = useState(false), [jobType, setJobType] = useState("");
  const [first, setFirst] = useState(words[0] ?? "");
  const [last, setLast] = useState(words.slice(1).join(" "));
  const [name, setName] = useState(p.name);
  const [email, setEmail] = useState(p.email);
  const [emailError, setEmailError] = useState<unknown>(null);
  const [emailBlocking, setEmailBlocking] = useState(false);
  useEffect(() => { let live = true; accessHistory(p.key).then((l) => { if (live) setLog(l); }, () => { if (live) setLog([]); }); return () => { live = false; }; }, [p.key, p.cmsRole, p.cmsStatus]);
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError("");
    try { await work(); setNext(""); setReason(""); setAdding(false); onChanged(done); } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(false); }
  };
  const saveDetails = async () => {
    setBusy(true); setError(""); setEmailError(null);
    const { error: failed } = await supabase.from("cms_users").update({ name: name.trim(), email: normalizeEmail(email) }).eq("id", p.cmsId ?? "");
    setBusy(false);
    if (failed) { if (isEmailTakenError(failed)) setEmailError(failed); else setError("The details could not be saved."); return; }
    onChanged("Details saved.");
  };
  const blocked = p.me ? "This is your own access. Another Admin changes it." : p.staffStatus === "inactive" && !access ? "Make them an active staff member first." : p.login === "none" ? "They have no login yet. Send the sign-in link first." : "";
  const pairs = duplicates.filter((d) => d.a === p.key || d.b === p.key).map((d) => ({ d, other: people.find((x) => x.key === (d.a === p.key ? d.b : d.a)) }));

  return <Drawer title={p.name} width="narrow" onClose={onClose} testId="person-panel"><div className="space-y-5 pt-4 text-sm text-foreground-800">
    <div className="flex items-center gap-3"><PersonFace name={p.name} photo={p.photo} size="h-12 w-12" />
      <div className="min-w-0"><p className="truncate font-semibold text-foreground-950">{p.name}{p.me ? " (you)" : ""}</p><p className="truncate text-foreground-600">{p.email}</p>
        <p className="mt-1 flex flex-wrap gap-1">{accessLabels(p).map((l) => <Badge key={l} tone={l === "Staff only" || l === "No access" ? "muted" : "primary"}>{l}</Badge>)}{p.active ? null : <Badge>Inactive</Badge>}</p></div></div>
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
    {pairs.map(({ d, other }) => <div key={d.a + d.b} className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950" data-testid="possible-duplicate">
      <p className="font-semibold">Possible duplicate</p>
      <p>{other?.name ?? "Another person"} ({[other?.staffNumber, other?.email].filter(Boolean).join(", ")}) has {d.why.map((w) => WHY[w] ?? w).join(" and ")}. If it is the same person, make the record they do not use inactive. Nothing is joined by itself.</p>
      <div className="mt-2 flex flex-wrap gap-2">{other ? <Button size="sm" variant="outline" onClick={() => onOpen(other.key)}>Open the other one</Button> : null}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => notDuplicate(d.a, d.b), "Marked as different people.")} data-testid="not-duplicate">They are different people</Button></div></div>)}

    <Part title="Staff" testId="person-staff">{p.staffId ? <>
      <p>{roleLabel(p)}{p.staffNumber ? ` · ${p.staffNumber}` : ""} · {p.staffStatus === "active" ? "Active" : "Inactive"}</p>
      {p.staffStatus === "active" && p.leaving ? <LeavingLine id={p.staffId} name={p.name} isTrainer={p.staffRole === "trainer"} leaving={p.leaving} onDone={onChanged} onError={setError} /> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><HrLink to={staffEmployeePath(p.staffId)}>Open the staff record</HrLink>
        {p.staffStatus === "active" && !p.leaving && !p.me ? <Button size="sm" variant="outline" icon="ri-user-unfollow-line" disabled={busy} onClick={() => setLeaving(true)} data-testid="person-inactive">Make inactive</Button> : null}</div>
      {leaving ? <DeactivateStaff id={p.staffId} name={p.name} isTrainer={p.staffRole === "trainer"} onClose={() => setLeaving(false)} onDone={(m) => { setLeaving(false); onChanged(m); }} /> : null}
      {p.matchedBy === "email" && !p.staffLinked ? <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950"><p>Their staff record has the same email as their login but is not joined to it, so they cannot use the Staff Portal or punch in yet.</p>
        <Button size="sm" className="mt-2" disabled={busy} onClick={() => void act(() => joinStaffRecord(p.staffId as string), "The staff record is joined to their login.")} data-testid="join-staff">Join it to their login</Button></div> : null}
    </> : p.staffStage ? <p>Their staff record is being set up under HR, Employees.</p> : <>
      <p data-testid="not-staff">Not a staff member. A staff record is needed for attendance, leave and the Staff Portal.</p>
      {access ? adding ? <div className="space-y-3 rounded-md border border-background-200 p-3">
        <Field label="First name" required><TextInput value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
        <Field label="Last name" required><TextInput value={last} onChange={(e) => setLast(e.target.value)} /></Field>
        <JobTypeField value={jobType} onChange={setJobType} disabled={busy} testId="add-staff-job-type" />
        <p className={NOTE}>It uses {p.email} and the login they already have. No email is sent.</p>
        <div className="flex gap-2"><Button size="sm" disabled={busy || !first.trim() || !last.trim() || !jobType} onClick={() => void act(() => addStaffRecord(p.cmsId as string, first.trim(), last.trim(), jobType), "Staff record added.")} data-testid="add-staff-save">Add staff record</Button><Button size="sm" variant="outline" onClick={() => setAdding(false)}>Cancel</Button></div>
      </div> : <Button size="sm" variant="outline" icon="ri-user-add-line" onClick={() => setAdding(true)} data-testid="add-staff">Add staff record</Button> : null}
    </>}</Part>

    <Part title="Login" testId="person-login"><p>{LOGIN_LABEL[p.login]} · Last sign-in: {lastSignIn(p.lastSignInAt)} · Two-step sign-in: {p.mfa ? "set up" : "not set up"}</p>
      <div className="flex flex-wrap gap-2">{p.active && p.login !== "active" && p.staffId ? <Button size="sm" icon="ri-login-circle-line" disabled={sending || p.staffStatus !== "active"} onClick={() => onSendLink(p)} data-testid="person-send-link">{p.login === "none" ? "Send sign-in link" : "Send the sign-in link again"}</Button> : null}
        {p.active && p.login === "active" ? <Button size="sm" variant="outline" icon="ri-lock-password-line" disabled={sending} onClick={() => onReset(p)} data-testid="person-reset">Send password reset link</Button> : null}</div>
      {p.login === "active" ? <p className={NOTE}>The link goes to their own email. Nobody else can see or set their password.</p> : null}</Part>

    <Part title="Admin and Editor access" testId="person-access">
      <p className={NOTE}>Being staff never gives access to the admin site. Give or remove it here, with a reason.</p>
      <Field label="Access"><Select value={next || (access ?? "none")} disabled={busy || !!blocked} onChange={(e) => setNext(e.target.value as SystemAccess)} data-testid="access-pick">
        <option value="none">{p.staffStatus === "active" ? "Staff only" : "No access"}</option><option value="Editor">Editor</option><option value="Admin">Admin</option></Select></Field>
      {blocked ? <p className={NOTE} data-testid="access-blocked">{blocked}</p> : next && next !== (access ?? "none") ? <>
        <ReasonBox rows={2} value={reason} onChange={setReason} hint="Kept in the log" testId="access-reason" />
        <NeedsButton missing={[reasonMissing(reason)]} disabled={busy} onClick={() => void act(() => setAccess(p.key, next, reason.trim()), next === "none" ? "Access removed." : `${next} access given.`)} data-testid="access-save">{next === "none" ? `Remove ${access} access` : `Give ${next} access`}</NeedsButton></> : null}
      {log?.length ? <ul className="space-y-1.5" data-testid="access-log">{log.map((l, i) => <li key={l.at + i} className="rounded border border-background-200 px-2.5 py-1.5 text-xs">{new Date(l.at).toLocaleDateString("en-AU", { timeZone: rtoZone() })}: {l.before ?? "No access"} → {l.after ?? "No access"}{l.by ? ` by ${l.by}` : ""}{l.reason ? `. ${l.reason}` : ""}</li>)}</ul> : null}
    </Part>
    {access && p.cmsId ? <div className="space-y-3"><RtoManagerToggle userId={p.cmsId} /><FinanceRoleToggles userId={p.cmsId} /><StudentSupportToggle userId={p.cmsId} /></div> : null}

    {p.cmsId && !p.staffId ? <Part title="Details" testId="person-details">
      <Field label="Full name" required><TextInput value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Email" required><EmailField value={email} onChange={setEmail} kind="staff" context="admin" recordId={p.cmsId} savedEmail={p.email} serverError={emailError} onStatusChange={(_s, b) => setEmailBlocking(b)} /></Field>
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || emailBlocking || !name.trim() || !email.trim() || (name === p.name && email === p.email)} onClick={() => void saveDetails()}>Save details</Button>
        {p.me ? null : <Button size="sm" variant="danger" icon="ri-delete-bin-line" disabled={busy} onClick={() => onRemove(p)} data-testid="remove-user">Remove user</Button>}</div></Part> : null}
  </div></Drawer>;
}
