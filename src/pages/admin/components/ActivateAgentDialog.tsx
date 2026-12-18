import ContactLinkFields from "@/components/shared/ContactLinkFields";
import { textInviteNote } from "@/lib/textInvite";
import { useEffect, useState } from "react";
import { Button, Field, Modal, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { activateAgent, getBusiness, listBusinesses, type ActivationResult, type BusinessRow, type BusinessStatus } from "@/pages/admin/lib/businessData";
import type { AgentToActivate } from "@/pages/admin/lib/agentActivation";
import { invokePortalUsers } from "@/pages/agency/lib/portalData";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { setConsultantBranch, useAgencyBranches } from "@/pages/agency/lib/agencyBranches";
import { portalPasswordResetUrl } from "@/pages/agency/lib/portalAuthContext";
import { PhoneInput } from "@/components/feature/applicationInputs";
import EmailField from "@/components/identity/EmailField";
import { emailTakenFrom, isEmailTakenError } from "@/lib/identity/email";
import { normalizePhone, phoneProblem } from "../../../../supabase/functions/_shared/validation/phone";

type Picked = { id: string; name: string; status: BusinessStatus | null } | null;

const EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

/**
 * Add an agent to a business, or activate one, in one step: choose the business (activated too when it is inactive), confirm
 * name, email, phone and role, and optionally send the sign-in invitation. A new business is added from Businesses (ABN).
 * Agents have no onboarding of their own (2026-11-19): the business's onboarding covers them, so an agent only ever gets the sign-in
 * invitation. While the business is still onboarding the agent is added with the invitation held; it goes out when an administrator
 * activates the business. SLIT's direct business (@slit.edu.au staff) adds and invites as before.
 */
export default function ActivateAgentDialog({ agent, open, onClose, onDone }: {
  agent: AgentToActivate | null; open: boolean; onClose: () => void; onDone: (result: ActivationResult) => void;
}) {
  const { push } = useToast();
  const adding = !agent?.agentId;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"agent" | "agency_admin">("agent");
  const [picked, setPicked] = useState<Picked>(null);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<BusinessRow[] | null>(null);
  const [invite, setInvite] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [emailError, setEmailError] = useState<unknown>(null);
  const [emailBlocking, setEmailBlocking] = useState(false);
  // Set when the agent was saved but the invitation's email was refused: a retry updates that agent instead of adding another,
  // and the list is refreshed when the dialog closes.
  const [saved, setSaved] = useState<ActivationResult | null>(null);
  // Whether the chosen business is still onboarding (null while checking): the agent is added, their invitation held until activation.
  const [held, setHeld] = useState<boolean | null>(null);
  // AGENCY-BRANCHES (owner 2026-12-18): the consultant's branch (the agency's Head Office unless another is chosen)
  const { branches } = useAgencyBranches(picked?.id ?? "00000000-0000-0000-0000-000000000000");
  const activeBranches = (branches ?? []).filter((b) => b.isActive);
  const [branchId, setBranchId] = useState("");
  const chosenBranch = activeBranches.some((b) => b.id === branchId) ? branchId : activeBranches.find((b) => b.isHeadOffice)?.id ?? activeBranches[0]?.id ?? "";
  const agentId = saved?.agentId ?? agent?.agentId ?? null;
  const close = () => {
    if (busy) return;
    if (saved) onDone(saved);
    onClose();
  };

  useEffect(() => {
    setEmailError(null);
    setSaved(null);
    if (!open) return;
    setName(agent?.name ?? "");
    setEmail(agent?.email ?? "");
    setPhone(agent?.phone ?? "");
    setRole(agent?.role === "agency_admin" ? "agency_admin" : "agent");
    setPicked(agent?.business ?? null);
    setSearch("");
    setInvite(true);
    setError("");
  }, [open, agent]);

  useEffect(() => {
    if (!open || !picked) { setHeld(null); return; }
    let active = true;
    setHeld(null);
    getBusiness(picked.id).then((d) => { if (active) setHeld(Boolean(d && d.status === "Onboarding" && !d.isDirect && !d.operational)); }).catch(() => { if (active) setHeld(false); });
    return () => { active = false; };
  }, [open, picked]);
  const holding = Boolean(picked) && held === true;

  useEffect(() => {
    if (!open || picked) return;
    let active = true;
    const timer = window.setTimeout(() => {
      listBusinesses({ search, limit: 6, offset: 0 })
        .then((r) => { if (active) setResults(r.rows); })
        .catch(() => { if (active) setResults([]); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, picked, search]);

  const cleanEmail = email.trim().toLowerCase();
  const emailValid = !cleanEmail || EMAIL.test(cleanEmail);
  const willInvite = invite && !agent?.hasLogin && Boolean(cleanEmail) && emailValid;

  const submit = async () => {
    if (emailBlocking) return;
    setError("");
    setEmailError(null);
    if (!name.trim()) { setError("Enter the consultant's name."); return; }
    if (!emailValid) { setError("Enter a valid email address, or leave it empty."); return; }
    if (!picked) { setError("Choose the agency this consultant works for."); return; }
    // The phone is optional; when a number is typed it must be valid for its country (10 digits from 0 in Australia).
    const cleanPhone = phone.trim();
    const hasNumber = Boolean(cleanPhone);
    if (hasNumber) {
      const problem = phoneProblem(cleanPhone);
      if (problem) { setError(problem); return; }
    }
    const storedPhone = hasNumber ? normalizePhone(cleanPhone) ?? cleanPhone : "";
    if (held === null) { setError("Checking the agency; try again in a moment."); return; }
    if (holding && !cleanEmail) { setError("Enter the consultant's email address: their sign-in invitation goes there when the agency is activated."); return; }
    setBusy(true);
    try {
      // The MARN is no longer asked for; an agent's existing one is kept.
      const result = await activateAgent({ agentId, businessId: picked.id, name: name.trim(), email: cleanEmail, phone: storedPhone, marn: agent?.marn ?? "", role });
      let message = `${result.name} ${adding ? "added to" : "activated with"} ${result.businessName}.`;
      if (chosenBranch && result.agentId) {
        try { await setConsultantBranch(result.agentId, chosenBranch); } catch (e) { message += ` ${e instanceof Error ? e.message : "The branch was not set."}`; }
      }
      if (result.businessActivated) message += " The agency was activated too.";
      if (result.held) {
        // Nothing is sent now: Activate on the business page sends this agent's sign-in invitation with the point of contact's.
        message += ` ${result.businessName} is still onboarding, so their sign-in invitation is held and goes out when an administrator activates the agency.`;
      } else if (willInvite && !result.hasLogin) {
        try {
          const sent = await invokePortalUsers({ action: "invite", email: result.email, name: result.name, role: result.role, agencyId: result.agencyId, ...(chosenBranch ? { branchId: chosenBranch } : {}), redirectTo: portalPasswordResetUrl() });
          message += sent.warning ? ` ${String(sent.warning)}` : sent.emailSent ? ` A sign-in invitation was emailed to ${result.email}.${textInviteNote(sent.text)}` : " They can sign in with their existing account.";
        } catch (e) {
          // A pending invitation for this email (portal_invitation_create's own sentence, kept in the 409 details) is harmless.
          const reason = `${e instanceof Error ? e.message : ""} ${emailTakenFrom(e)?.details ?? ""}`.trim();
          // The agent is saved, but the invitation's email is refused (another agent / portal login has it): shown under the
          // field and the dialog stays open, so a different email can be tried for the same agent.
          if (!/already been invited/i.test(reason) && isEmailTakenError(e)) {
            setSaved(result);
            setEmailError(e);
            return;
          }
          message += /already been invited/i.test(reason) ? " An invitation is already waiting for this email; resend it from the agency's Consultants tab."
            : ` The invitation was not sent${reason ? `: ${reason}` : "."} You can invite them from the agency's Consultants tab.`;
        }
      } else if (!result.hasLogin) {
        message += " No invitation was sent.";
      }
      push(message);
      onDone(result);
      onClose();
    } catch (e) {
      if (isEmailTakenError(e)) { setEmailError(e); return; }
      setError(e instanceof Error ? e.message : "We could not activate this consultant.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={close} width="max-w-xl"
      title={adding ? "Add consultant" : `Activate ${agent?.name || "consultant"}`}
      footer={<>
        <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
        <Button disabled={busy || emailBlocking || (Boolean(picked) && held === null)} onClick={() => void submit()} data-testid="add-agent-submit">{busy ? (adding ? "Adding…" : "Activating…") : holding ? "Add consultant (invitation held)" : adding ? "Add consultant" : "Activate consultant"}</Button>
      </>}>
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-label font-medium text-foreground-800">Agency <span className="text-primary-600">*</span></p>
          {picked ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-background-300 px-3 py-2.5">
              <span className="text-sm"><b className="text-foreground-900">{picked.name}</b>{picked.status && picked.status !== "Active" ? <span className="ml-2 text-xs text-foreground-500">Inactive</span> : null}</span>
              {!agent?.business || adding ? <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>Change</Button> : null}
            </div>
          ) : (
            <div className="space-y-2">
              <TextInput autoFocus type="search" placeholder="Search business name, ABN, consultant or MARN" value={search} onChange={(e) => setSearch(e.target.value)} />
              {results === null ? <p className="text-xs text-foreground-500">Searching…</p> : (
                <ul className="max-h-56 divide-y divide-background-200 overflow-y-auto rounded-md border border-background-200">
                  {results.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => setPicked({ id: r.id, name: r.name, status: r.status })}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-background-100">
                        <span><b className="text-foreground-900">{r.name}</b>{r.abn ? <span className="ml-2 text-xs text-foreground-500">ABN {r.abn}</span> : null}</span>
                        <span className={`text-xs ${r.status === "Active" ? "text-emerald-700" : "text-foreground-500"}`}>{r.status}</span>
                      </button>
                    </li>
                  ))}
                  {results.length === 0 ? <li className="px-3 py-2 text-sm text-foreground-600">No agency matches. Add it from Agencies with its ABN.</li> : null}
                </ul>
              )}
            </div>
          )}
          {picked && picked.status && picked.status !== "Active" && !holding && held !== null ? (
            <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">{picked.name} is inactive. It will be activated too.</p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name" required><TextInput value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Email" required={holding} hint={agent?.hasLogin ? "They already have a login." : "Where the sign-in invitation goes."}>
            <EmailField value={email} onChange={setEmail} aria-invalid={!emailValid} kind="agent" context="admin"
              recordId={agentId} savedEmail={saved ? null : agent?.email ?? null} serverError={emailError}
              onStatusChange={(_status, blocking) => setEmailBlocking(blocking)} />
          </Field>
          <div className="sm:col-span-2">
            {/* CONTACT-LINKS: the same mobile block as the student, business and employee forms. */}
            <ContactLinkFields key={open ? agent?.agentId ?? "new" : "closed"} id="agent" mobile={phone} onMobile={setPhone} locked={busy}
              note="Their sign-in invitation goes by email and, with a mobile, also by text message (either link opens their account; from the text they confirm the email with a 6-digit code)." />
          </div>
        </div>

        <fieldset>
          <legend className="mb-1.5 text-label font-medium text-foreground-800">Role</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="agent-role" checked={role === "agent"} onChange={() => setRole("agent")} /> Consultant</label>
            <label className="flex items-center gap-2"><input type="radio" name="agent-role" checked={role === "agency_admin"} onChange={() => setRole("agency_admin")} /> Global Admin <span className="text-xs text-foreground-500">(manages the agency's consultants)</span></label>
          </div>
        </fieldset>

        {picked && activeBranches.length > 1 ? (
          <Field label="Branch">
            <SearchableSelect id="agent-branch" value={chosenBranch} onChange={(e) => setBranchId(e.target.value)} disabled={busy} data-testid="agent-branch"
              className="w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm">
              {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.isHeadOffice ? " (Head Office)" : ""}</option>)}
            </SearchableSelect>
          </Field>
        ) : null}

        {holding ? (
          <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950" data-testid="agent-held-note">
            {picked?.name} is still onboarding. The consultant is added now and gets no email: their sign-in invitation goes out when an administrator
            activates the agency. Consultants are covered by the agency&apos;s onboarding; they never receive the application form, referee checks or agreement.
          </p>
        ) : !agent?.hasLogin ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={invite} disabled={!cleanEmail} onChange={(e) => setInvite(e.target.checked)} />
            <span>Send a sign-in invitation{cleanEmail ? ` to ${cleanEmail}` : ""}
              {!cleanEmail ? <span className="block text-xs text-foreground-500">Add an email to send an invitation. Without one, the consultant is approved but cannot sign in yet.</span> : null}
            </span>
          </label>
        ) : null}

        {error ? <p role="alert" className="text-sm font-medium text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}
