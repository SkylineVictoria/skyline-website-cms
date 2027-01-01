/**
 * MULTI-TENANT: Supabase's own invitation and reset emails carry the first RTO's name. Another RTO's go out as that RTO's own email, from its own
 * sender (with no sender set up nothing is sent, and the caller hears that). Imported by the functions that invite people or send a reset or a
 * code; tenant.ts checks who may be touched and asks here for the email. Kept apart because the email layout needs a function's own import map.
 */
import { sendAccountEmail } from "./activation-mail.ts";
import { rtoEnvAll, rtoSite } from "./per-rto.ts";
import { type AuthMail, setAuthMailer } from "./tenant.ts";

const answer = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

setAuthMailer(async (c: AuthMail) => {
  const { path, email } = c;

  const base = `${c.url.origin}/auth/v1`, key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", site = rtoSite();
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const asked = c.url.searchParams.get("redirect_to");
  let back = site ? `${site}/reset-password` : null;
  try { if (asked && c.hosts.includes(new URL(asked).hostname)) back = asked; } catch { /* the RTO's own page */ }
  let mine = ""; // the login this invitation made
  if (path === "/invite") {
    const made = await c.send(`${base}/admin/users`, { method: "POST", headers, body: JSON.stringify({ email, email_confirm: true, app_metadata: { password_pending: true }, user_metadata: c.body.data ?? {} }) });
    if (!made.ok) return made;
    mine = ((await made.json().catch(() => ({}))) as { id?: string }).id ?? "";
  }
  // An invitation that cannot go out leaves no login behind: the caller then makes it itself and shows the link to hand over.
  // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): an invitation that failed leaves no half-made login; no configurable value.
  const undo = async () => { if (mine) await (await c.send(`${base}/admin/users/${mine}`, { method: "DELETE", headers })).body?.cancel(); };
  const code = path === "/otp";
  const link = await c.send(`${base}/admin/generate_link`, { method: "POST", headers, body: JSON.stringify({ type: code ? "magiclink" : "recovery", email, ...(back && !code ? { redirect_to: back } : {}) }) });
  const made = await link.json().catch(() => ({})) as { action_link?: string; email_otp?: string; id?: string };
  // Someone who is not known here hears the same as someone who is.
  if (!link.ok || !made.action_link) await undo();
  if (!link.ok || !made.action_link) return path === "/invite" ? answer(502, { code: 502, msg: "The invitation could not be made." }) : answer(200, {});
  const sent = await sendAccountEmail(rtoEnvAll(), code
    ? { to: email, subject: "Your one-time code", heading: "Your one-time code", paragraphs: ["Hello,", `Your code is ${made.email_otp}. It works for one hour.`], note: "If you did not ask for this code, you can ignore this email." }
    : path === "/invite"
    ? { to: email, subject: "Set up your account", heading: "Set up your account", paragraphs: ["Hello,", "An account was made for you. Choose your password to start."], button: { label: "Choose a password", url: made.action_link }, note: "If you did not expect this email, you can ignore it." }
    : { to: email, subject: "Choose a new password", heading: "Choose a new password", paragraphs: ["Hello,", "Use the button below to choose a new password."], button: { label: "Choose a new password", url: made.action_link }, note: "If you did not ask for this, you can ignore this email. Your password stays the same." });
  if ("error" in sent) { await undo(); console.error("rto-auth-mail:", sent.error); return answer(503, { code: 503, msg: "Email is not set up for this organisation yet." }); }
  return answer(200, path === "/invite" ? { id: made.id, email, user_metadata: c.body.data ?? {} } : {});
});
