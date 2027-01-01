// =====================================================================
// portal-admin-users — Skyline Agency Portal account provisioning
//
// Invitations, resends, revokes, role/status changes and agency creation for
// the Agency Portal go through this function. Authorization is decided by the
// database (migration 86 portal_* functions) from the verified JWT subject:
// organization (SLIT) admins may act on any agency, agency admins only on the
// agency of their own membership, agents never. The agency is never trusted
// from the request for an agency admin. Auth identities are created or mailed
// only through the official Supabase Auth Admin API; no password is stored.
// Invitation mail is the Auth mailer (it carries the one-time setup link), not
// the notification-delivery outbox, so migration 84 activation rules do not apply.
// =====================================================================
import { forTenant, ownAddress } from "../_shared/tenant.ts";
import "../_shared/rto-auth-mail.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { lookupAgencyAbn, validateAbn, normalizeAbn, type AgencyAbnDetails } from "../_shared/validation/abn.ts";
import { cleanEmail, cleanName } from "../_shared/user-input.ts";
import { backendConfiguration } from "../_shared/config.ts";
import { emailConflictBody } from "../_shared/identity-email.ts";
import { activationSite, sendAccountEmail, sendActivationEmail } from "../_shared/activation-mail.ts";
import { loadEmailBranding } from "../_shared/email-html.ts";
import { loadInstitutionTimeZone } from "../_shared/time-zone.ts";
import { contactCodeEmail, newCode, sendText } from "../_shared/contact-links.ts";
import { heldBackMessage, sendAllowed } from "../_shared/testing-mode.ts";
import { rtoEnvAll, rtoShort } from "../_shared/per-rto.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// Bounded, short-lived per-instance cache; no scheduled/background work.
const abnCache = new Map<string, { expires: number; business: AgencyAbnDetails }>();
const abnCallerRequests = new Map<string, number>();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Database errors raised by the portal_* functions carry user-facing messages and a class code.
// An email refused by the identity rule (hint email_taken / login_role_conflict) is a 409 the email field shows.
function rpcFailure(error: { code?: string; message?: string; hint?: string; details?: string }) {
  const conflict = emailConflictBody(error);
  if (conflict) return json(conflict, 409);
  const message = error.message || "The request could not be completed.";
  switch (error.code) {
    case "42501": return json({ error: message }, 403);
    case "23505":
    case "23514": return json({ error: message }, 409);
    case "22023":
    case "23503": return json({ error: message }, 400);
    case "P0002": return json({ error: message }, 404);
    default: return json({ error: "The request could not be completed." }, 500);
  }
}

async function findAuthUserByEmail(admin: any, email: string) {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return { user: null, error: error.message };
    const match = data.users.find(
      (u: { email?: string | null }) => (u.email ?? "").toLowerCase() === email.toLowerCase(),
    );
    if (match) return { user: match, error: null };
    if (data.users.length < 200) break;
  }
  return { user: null, error: null };
}

/**
 * Mail the one-time setup link for an invitation. Existing confirmed identities are never sent a credential
 * reset: they get the "Activate access" email instead (INV-LINK). `inviteLink` is only produced for the
 * fallback path and is only returned to organization administrators.
 */
/** 32 random bytes, base64url: the one-time "Activate access" token. Only its SHA-256 is stored. */
function newLinkToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function deliverInvite(admin: any, anon: any, email: string, name: string, redirectTo?: string, activation?: { link: string; agencyName?: string | null; role?: string; expiresAt?: string }) {
  const existing = await findAuthUserByEmail(admin, email);
  if (existing.error) return { error: existing.error };
  if (existing.user) {
    if (existing.user.email_confirmed_at) {
      if (!activation) return { error: "The activation link could not be prepared." };
      await loadInstitutionTimeZone(admin); // the "works until" date in the institution time zone (general.time_zone)
      const sent = await sendActivationEmail(rtoEnvAll(), { to: email, name, ...activation });
      return "error" in sent ? { error: sent.error } : { emailSent: true, existingIdentity: true, inviteLink: null as string | null };
    }
    // COMMS-TESTING-MODE: an address outside the allow-list gets no Auth email (nothing changed)
    // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): nothing leaves for an address outside the testing-mode allow-list; no configurable value.
    if (!(await sendAllowed("email", email, "auth_reset"))) return { error: heldBackMessage(email) };
    const { error } = await anon.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo } : undefined);
    return error ? { error: error.message } : { emailSent: true, existingIdentity: false, inviteLink: null as string | null };
  }
  // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): nothing leaves for an address outside the testing-mode allow-list; no configurable value.
  if (!(await sendAllowed("email", email, "auth_invite"))) return { error: heldBackMessage(email) }; // COMMS-TESTING-MODE
  const { error: inviteErr } = await admin.auth.admin.inviteUserByEmail(email, { data: { name }, redirectTo });
  if (!inviteErr) return { emailSent: true, existingIdentity: false, inviteLink: null as string | null };
  const { error: createErr } = await admin.auth.admin.createUser({ email, email_confirm: true, app_metadata: { password_pending: true }, user_metadata: { name } });
  if (createErr) return { error: createErr.message || inviteErr.message };
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "recovery", email, options: redirectTo ? { redirectTo } : undefined });
  if (linkErr) return { error: linkErr.message };
  return { emailSent: false, existingIdentity: false, inviteLink: (link?.properties?.action_link as string | undefined) ?? null };
}

const TEXT_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * CONTACT-VERIFY portal (owner, 2026-11-26: "allow both"): a portal invitation (agent, agency admin, student) also goes by text with
 * its own link (/agency/text-invite#t=), which proves the mobile. The person confirms their email with a 6-digit code, then gets a
 * fresh /agency/accept-invite link, the same as the emailed one (migration 20261126190517). Link holders only: the token is the credential.
 */
// deno-lint-ignore no-explicit-any
async function textInvite(admin: any, parsed: Record<string, unknown>) {
  const action = String(parsed.action);
  const token = String(parsed.token ?? "");
  const invalid = () => json({ error: "This link is invalid or has expired. Use the invitation we emailed you, or ask for a new one." }, 403);
  if (!TEXT_TOKEN.test(token)) return invalid();
  const hash = await sha256Hex(token);
  const { data: opened } = await admin.rpc("link_opened", { p_hash: hash });
  if (opened?.scope !== "portal" || !opened?.subject || opened.via !== "sms") return invalid();
  const { data: person } = await admin.rpc("link_person", { p_scope: "portal", p_subject: opened.subject });
  if (!person?.email) return invalid();
  const env = rtoEnvAll();
  if (action === "text_open") return json({ ok: true, name: person.name ?? "", emailTo: opened.emailTo ?? null, emailPending: opened.emailPending === true });
  if (action === "text_code_send") {
    if (!opened.emailPending) return json({ ok: true, confirmed: true });
    const code = newCode();
    const { data: issued, error } = await admin.rpc("link_code_issue", { p_scope: "portal", p_subject: opened.subject, p_code: code });
    if (error) return json({ error: error.message }, 429);
    const message = contactCodeEmail({ name: person.name, code, purpose: "create your password" });
    const sent = await sendAccountEmail(env, { to: String(issued?.to ?? person.email), subject: message.subject, heading: "Confirm your email",
      paragraphs: [`Hello ${String(person.name ?? "").trim() || "there"},`, "You opened your invitation from our text message. Enter this code to confirm your email before you create your password.", code],
      note: "The code works for 10 minutes. If you did not ask for it, you can ignore this email." });
    return "ok" in sent ? json({ ok: true, emailTo: opened.emailTo }) : json({ error: "The code could not be emailed. Try again in a minute." }, 502);
  }
  if (opened.emailPending) {
    const { data: checked, error } = await admin.rpc("link_code_verify", { p_scope: "portal", p_subject: opened.subject, p_code: String(parsed.code ?? "").replace(/\D/g, "").slice(0, 6) });
    if (error) return json({ error: "The code could not be checked." }, 400);
    if (checked?.ok !== true) return json({ ok: false, reason: checked?.reason ?? "wrong", error: checked?.error ?? "That code is not right." });
  }
  const { data: used } = await admin.rpc("link_alias_use", { p_hash: hash });
  if (used !== true) return json({ error: "This link was already used. Use the invitation we emailed you, or ask for a new one." }, 410);
  const origin = activationSite(env);
  const fresh = newLinkToken();
  const { error: issueErr } = await admin.rpc("portal_invitation_link_issue", { p_invitation: opened.subject, p_token_hash: await sha256Hex(fresh) });
  if (issueErr || !origin) return json({ error: "The invitation link could not be made. Ask for the invitation to be sent again." }, 502);
  return json({ ok: true, link: `${origin}/agency/accept-invite#t=${fresh}` });
}

/** The invitation also by text, with its own link, when SLIT holds a mobile for the email (never blocks the email). */
// deno-lint-ignore no-explicit-any
async function textInvitation(admin: any, invitationId: string, origin: string, agencyName: string | null): Promise<string> {
  try {
    const { data: person } = await admin.rpc("link_person", { p_scope: "portal", p_subject: invitationId });
    if (!person?.email) return "skipped";
    if (!person.mobile) return "no_mobile";
    const textToken = newLinkToken();
    const { data: added } = await admin.rpc("link_alias_add", { p_scope: "portal", p_subject: invitationId, p_base_hash: null,
      p_alias_hash: await sha256Hex(textToken), p_email: person.email, p_mobile: person.mobile, p_expires: person.expiresAt ?? null });
    if (added !== true) return "not_ready";
    const hello = person.name ? `Hi ${person.name}, y` : "Y";
    const sent = await sendText(admin, { mobile: person.mobile, deliveryId: `portal-invite-${invitationId}-${Date.now()}`,
      body: `SLIT: ${hello}ou are invited to the ${rtoShort()} portal${agencyName ? ` for ${agencyName}` : ""}. We also emailed you; you will confirm your email with a code.
${origin}/agency/text-invite#t=${textToken}` });
    return sent.state === "sent" ? "sent" : sent.code || sent.state;
  } catch {
    return "failed";
  }
}

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const configuration = backendConfiguration(SUPABASE_URL, SERVICE_KEY, ANON_KEY);
  if (configuration) return json(configuration, 503);

  try {
    // CONTACT-VERIFY portal: the text invitation's own link (a link holder, not a signed-in admin).
    const peek = await req.clone().json().catch(() => ({})) as Record<string, unknown>;
    if (["text_open", "text_code_send", "text_code_verify"].includes(String(peek.action ?? ""))) {
      return await textInvite(createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }), peek);
    }
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) return json({ error: "Missing authorization token." }, 401);

    const anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: callerData, error: callerErr } = await anon.auth.getUser(token);
    if (callerErr || !callerData.user) return json({ error: "Not authenticated." }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await loadEmailBranding(admin); // the branded email layout of the account emails (logo, colour, footer; cached per isolate)

    const caller = callerData.user;

    // The caller's authority is read from the database for the verified JWT subject only.
    const { data: ctx, error: ctxErr } = await admin.rpc("portal_actor_context", { p_actor: caller.id });
    if (ctxErr) return json({ error: "Unable to verify your access." }, 503);
    const isSlit = ctx?.slit === true;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = (await req.json()) as Record<string, unknown>;
    } catch (_err) {
      parsed = {};
    }
    const action = String(parsed.action ?? "");
    // STUDENT-PORTAL-INVITE (2026-11-24): an agent may invite their own students to the portal (or send the invitation again);
    // the database decides which students are theirs (portal_invitation_create / portal_invitation_resend). Everything else stays admin-only.
    const agentStudentInvite = ctx?.role === "agent" && ((action === "invite" && parsed.role === "student") || action === "resend");
    // BRANCH-ADMIN (owner 2026-12-21): a Branch Admin invites consultants into their own branch and resends / withdraws those
    // invitations; the database keeps it to their branch (portal_invitation_create / _in_branch / _resend / _revoke).
    // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): a Branch Admin manages their branch's consultant invitations; no configurable value.
    const branchAdminInvite = ctx?.role === "agent" && typeof ctx?.branchAdminOf === "string" && ctx.branchAdminOf !== ""
      && ((action === "invite" && parsed.role === "agent") || action === "resend" || action === "revoke");
    // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
    if (!isSlit && ctx?.role !== "agency_admin" && !agentStudentInvite && !branchAdminInvite) return json({ error: "Organization or agency administrator access required." }, 403);
    const redirectTo = ownAddress(parsed.redirectTo);
    const optionalText = (key: string) => (parsed[key] === undefined || parsed[key] === null || parsed[key] === "" ? null : String(parsed[key]).trim());

    // Auth mail is sent after the database has recorded the invitation, so a mail failure leaves a pending,
    // resendable invitation rather than an orphan or a missing record.
    const respondDelivered = async (invitation: { invitationId: string; email: string; name: string; role?: string }, extra: Record<string, unknown> = {}) => {
      // A fresh one-time link for every send (INV-LINK). Its time is what proves a later email confirmation came from this invitation.
      const token = newLinkToken();
      const { data: issued, error: issueErr } = await admin.rpc("portal_invitation_link_issue", { p_invitation: invitation.invitationId, p_token_hash: await sha256Hex(token) });
      const origin = activationSite(rtoEnvAll(), redirectTo);
      if (issueErr || !origin) {
        return json({ ok: true, ...extra, invitationId: invitation.invitationId, emailSent: false, warning: "The invitation was saved but the email could not be sent. Use Resend to try again." });
      }
      const activation = { link: `${origin}/agency/accept-invite#t=${token}`, agencyName: issued?.agencyName ?? null, role: issued?.role ?? invitation.role, expiresAt: issued?.expiresAt };
      const delivery = await deliverInvite(admin, anon, invitation.email, invitation.name || invitation.email.split("@")[0], redirectTo, activation);
      if (delivery.error) {
        return json({ ok: true, ...extra, invitationId: invitation.invitationId, emailSent: false, warning: "The invitation was saved but the email could not be sent. Use Resend to try again." });
      }
      // CONTACT-VERIFY portal: also by text unless the sender asked for email only (text: false).
      const text = parsed.text === false ? "not_requested" : await textInvitation(admin, invitation.invitationId, origin, activation.agencyName);
      return json({
        ok: true, ...extra, text, invitationId: invitation.invitationId, emailSent: delivery.emailSent === true,
        existingIdentity: delivery.existingIdentity === true,
        inviteLink: isSlit ? delivery.inviteLink : null,
      });
    };

    switch (action) {
      case "lookup_agency_abn": {
        if (!isSlit) return json({ error: "Organization administrator access required." }, 403);
        const abn = normalizeAbn(String(parsed.abn ?? ""));
        const problem = validateAbn(abn);
        if (problem) return json({ error: problem }, 400);
        const cached = abnCache.get(abn);
        if (cached && cached.expires > Date.now()) return json({ business: cached.business });
        const lastRequest = abnCallerRequests.get(caller.id) ?? 0;
        if (Date.now() - lastRequest < 1500) return json({ error: "Please wait a moment before another ABN lookup." }, 429);
        if (abnCallerRequests.size > 256) abnCallerRequests.clear();
        abnCallerRequests.set(caller.id, Date.now());
        try {
          const business = await lookupAgencyAbn(abn);
          if (abnCache.size >= 256) abnCache.clear();
          abnCache.set(abn, { expires: Date.now() + 5 * 60 * 1000, business });
          return json({ business });
        }
        catch { return json({ error: "We could not retrieve this ABN from the government register. Check the ABN or try again shortly." }, 503); }
      }
      case "invite": {
        const emailCheck = cleanEmail(parsed.email);
        if (!emailCheck.ok) return json({ error: emailCheck.error }, 400);
        const nameCheck = cleanName(parsed.name);
        if (!nameCheck.ok) return json({ error: nameCheck.error }, 400);
        // For an agency admin the database ignores any agencyId other than their own membership's agency.
        // A student invitation (role student, studentId) takes the email and name from the student record.
        // AGENCY-BRANCHES (owner 2026-12-18): Add User names the branch the new user joins; the database checks it is an active branch
        // of the same agency and keeps nothing when it is not.
        const branchId = optionalText("branchId");
        const { data, error } = await admin.rpc(branchId ? "portal_invitation_create_in_branch" : "portal_invitation_create", {
          p_actor: caller.id,
          p_agency: optionalText("agencyId"),
          p_email: emailCheck.value,
          p_name: nameCheck.value,
          p_role: String(parsed.role ?? "agent"),
          p_student: optionalText("studentId"),
          ...(branchId ? { p_branch: branchId } : {}),
        });
        if (error) return rpcFailure(error);
        return respondDelivered(data);
      }

      case "create_agency": {
        const adminEmail = cleanEmail(parsed.adminEmail);
        if (!adminEmail.ok) return json({ error: adminEmail.error }, 400);
        const adminName = cleanName(parsed.adminName);
        if (!adminName.ok) return json({ error: adminName.error }, 400);
        const agency = (parsed.agency && typeof parsed.agency === "object" ? parsed.agency : {}) as Record<string, unknown>;
        const abnProblem = validateAbn(String(agency.registration_number ?? ""));
        if (abnProblem) return json({ error: abnProblem }, 400);
        agency.registration_number = normalizeAbn(String(agency.registration_number));
        const { data, error } = await admin.rpc("portal_agency_create_with_admin", {
          p_actor: caller.id,
          p_agency: agency,
          p_admin_email: adminEmail.value,
          p_admin_name: adminName.value,
        });
        if (error) return rpcFailure(error);
        return respondDelivered(data, { agencyId: data.agencyId, agencyName: data.agencyName });
      }

      case "resend": {
        const { data, error } = await admin.rpc("portal_invitation_resend", { p_actor: caller.id, p_invitation: String(parsed.invitationId ?? "") });
        if (error) return rpcFailure(error);
        return respondDelivered(data);
      }

      case "revoke": {
        const { data, error } = await admin.rpc("portal_invitation_revoke", { p_actor: caller.id, p_invitation: String(parsed.invitationId ?? "") });
        if (error) return rpcFailure(error);
        return json({ ok: true, ...data });
      }

      case "update":
      case "delete": {
        // "delete" keeps its historical meaning: revoke this module's access, never the shared Auth identity.
        const profileId = String(parsed.profileId ?? "").trim();
        if (!profileId) return json({ error: "Portal user not found." }, 404);
        const { data, error } = await admin.rpc("portal_member_update", {
          p_actor: caller.id,
          p_profile: profileId,
          p_role: action === "delete" ? null : optionalText("role"),
          p_status: action === "delete" ? "Inactive" : optionalText("status"),
          p_agency: action === "delete" ? null : optionalText("agencyId"),
        });
        if (error) return rpcFailure(error);
        return json({ ok: true, ...data, identityPreserved: true });
      }

      case "reset": {
        if (!isSlit) return json({ error: "Organization administrator access required." }, 403);
        const email = String(parsed.email ?? "").trim().toLowerCase();
        if (!email) return json({ error: "Email is required." }, 400);
        const { data: mapped } = await admin.from("portal_profiles").select("auth_user_id").ilike("email", email).eq("status", "Active").maybeSingle();
        if (!mapped?.auth_user_id) return json({ error: "Mapped active profile not found." }, 404);
        const { data: shared } = await admin.from("cms_users").select("id").eq("auth_user_id", mapped.auth_user_id).limit(1).maybeSingle();
        const { data: membership, error: membershipError } = await admin.from("tenant_memberships").select("tenant_id").eq("auth_user_id", mapped.auth_user_id).limit(1).maybeSingle();
        if (membershipError) return json({ error: "Unable to verify account scope." }, 503);
        if (shared || membership) return json({ error: "Shared accounts must use account self-service recovery." }, 403);
        const { data: targetAuth, error: targetError } = await admin.auth.admin.getUserById(mapped.auth_user_id);
        if (targetError || targetAuth?.user?.email?.toLowerCase() !== email) return json({ error: "Verified account mapping required." }, 403);
        const { data: link, error } = await admin.auth.admin.generateLink({
          type: "recovery",
          email,
          options: redirectTo ? { redirectTo } : undefined,
        });
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true, link: (link && link.properties && link.properties.action_link) || null });
      }

      // Students > Edit student changed the email (2026-11-21): a student with a portal login moves their sign-in email through the
      // Supabase change-email flow (never a silent change): the confirmation link goes to the new address, a notice to the old one;
      // the login keeps the old address until the link is opened (then portal_profiles.email follows by trigger). Another login with
      // the address is refused ("email already in use"); the student-role rule itself is the database's (identity_email_guard).
      case "student_email_change": {
        if (!isSlit) return json({ error: "Organization administrator access required." }, 403);
        const studentId = String(parsed.studentId ?? "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId)) return json({ error: "Choose a student." }, 400);
        const { data: student } = await admin.from("enrollment_students").select("id, full_name, email").eq("id", studentId).maybeSingle();
        if (!student) return json({ error: "Student not found." }, 404);
        const next = cleanEmail(student.email);
        if (!next.ok) return json({ error: next.error }, 400);
        const { data: membership } = await admin.from("agency_memberships").select("user_id").eq("student_id", studentId).eq("role", "student").limit(1).maybeSingle();
        const { data: profile } = membership?.user_id ? await admin.from("portal_profiles").select("auth_user_id, email").eq("id", membership.user_id).maybeSingle() : { data: null };
        if (!profile?.auth_user_id) return json({ ok: true, login: false });
        const { data: authUser, error: authErr } = await admin.auth.admin.getUserById(profile.auth_user_id);
        if (authErr || !authUser?.user?.email) return json({ error: "The student's sign-in could not be read." }, 503);
        const current = authUser.user.email.toLowerCase();
        if (current === next.value) return json({ ok: true, login: true, changed: false });
        const { data: taken } = await admin.from("portal_profiles").select("id").ilike("email", next.value).neq("auth_user_id", profile.auth_user_id).limit(1).maybeSingle();
        const inUse = { error: "This email is already in use. Please use a different email address.", code: "email_taken" };
        if (taken) return json(inUse, 409);
        const origin = activationSite(rtoEnvAll(), redirectTo);
        const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "email_change_new", email: current, newEmail: next.value,
          options: origin ? { redirectTo: `${origin}/agency/login` } : undefined });
        if (linkErr) return /already|registered|exists/i.test(linkErr.message ?? "") ? json(inUse, 409) : json({ error: "The sign-in email change could not be started." }, 400);
        const url = (link?.properties?.action_link as string | undefined) ?? "";
        const cleaned = cleanName(student.full_name ?? "");
        const name = cleaned.ok && cleaned.value ? cleaned.value : "there";
        const masked = next.value.replace(/^(.{2})[^@]*/, "$1***");
        const env = rtoEnvAll();
        const confirm = url ? await sendAccountEmail(env, { to: next.value, subject: `Confirm your new ${rtoShort()} sign-in email`, heading: "Confirm your new sign-in email",
          paragraphs: [`Hello ${name},`, "Skyline Institute of Technology changed the email on your student record to this address. Open the link below to use it to sign in to the student portal as well."],
          button: { label: "Confirm my new sign-in email", url }, note: "Until you confirm, you keep signing in with your previous email. If you did not expect this email, contact us." }) : { error: "no link" as const };
        const notice = await sendAccountEmail(env, { to: current, subject: `Your ${rtoShort()} sign-in email is being changed`, heading: "Your sign-in email is being changed",
          paragraphs: [`Hello ${name},`, `Skyline Institute of Technology changed the email on your student record to ${masked}. A confirmation link was sent there; once it is opened, you sign in to the student portal with that address instead of this one.`],
          note: "If you did not ask for this change, contact us straight away." });
        return json({ ok: true, login: true, changed: true, pending: true, confirmationSent: "ok" in confirm, noticeSent: "ok" in notice,
          ...("ok" in confirm ? {} : { warning: "The student record was saved, but the confirmation email for the new sign-in address could not be sent." }) });
      }

      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
}));
