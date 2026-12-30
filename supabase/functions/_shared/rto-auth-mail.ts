/**
 * MULTI-TENANT: sign-in accounts are shared by every RTO, so what one RTO's server work may do to them is checked here, on the way out.
 *
 * - A link, a new password, a new sign-in email or a deletion is refused for a person who also signs in at another RTO (or runs the platform).
 *   Only the person can do that, after proving it is them (provenPerson in tenant.ts).
 * - Supabase's own invitation and reset emails carry the first RTO's name. Another RTO's go out as that RTO's own email, from its own sender.
 *   With no sender set up nothing is sent, and the caller hears that.
 */
import { sendAccountEmail } from "./activation-mail.ts";
import { rtoEnvAll, rtoSite } from "./per-rto.ts";

const answer = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = () => answer(403, { code: 403, error_code: "used_elsewhere", msg: "This person also signs in at another organisation, so only they can change their sign-in." });
export interface AuthCall { url: URL; method: string; body: Record<string, unknown>; headers: Headers; founding: boolean; proven: boolean; hosts: string[]; send: typeof fetch; elsewhere: (user: string | null, email: string | null) => Promise<boolean> }

/** The answer to give instead of making the call, or null to make it as it is. */
export async function authCall(c: AuthCall): Promise<Response | null> {
  const path = c.url.pathname.replace(/^\/auth\/v1/, ""), email = String(c.body.email ?? "").trim().toLowerCase() || null;
  const user = /^\/admin\/users\/([0-9a-f-]{36})$/i.exec(path)?.[1] ?? null;
  if (!c.proven && ((user && ["PUT", "DELETE"].includes(c.method)) || path === "/admin/generate_link") && await c.elsewhere(user, user ? null : email)) return refused();
  if (c.founding || !email || !["/invite", "/recover", "/otp"].includes(path)) return null;

  const base = `${c.url.origin}/auth/v1`, key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", site = rtoSite();
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const asked = c.url.searchParams.get("redirect_to");
  let back = site ? `${site}/reset-password` : null;
  try { if (asked && c.hosts.includes(new URL(asked).hostname)) back = asked; } catch { /* the RTO's own page */ }
  if (path === "/invite") {
    const made = await c.send(`${base}/admin/users`, { method: "POST", headers, body: JSON.stringify({ email, email_confirm: true, user_metadata: c.body.data ?? {} }) });
    if (!made.ok) return made;
    await made.body?.cancel();
  }
  const code = path === "/otp";
  const link = await c.send(`${base}/admin/generate_link`, { method: "POST", headers, body: JSON.stringify({ type: code ? "magiclink" : "recovery", email, ...(back && !code ? { redirect_to: back } : {}) }) });
  const made = await link.json().catch(() => ({})) as { action_link?: string; email_otp?: string; id?: string };
  // Someone who is not known here hears the same as someone who is.
  if (!link.ok || !made.action_link) return path === "/invite" ? answer(502, { code: 502, msg: "The invitation could not be made." }) : answer(200, {});
  const sent = await sendAccountEmail(rtoEnvAll(), code
    ? { to: email, subject: "Your one-time code", heading: "Your one-time code", paragraphs: ["Hello,", `Your code is ${made.email_otp}. It works for one hour.`], note: "If you did not ask for this code, you can ignore this email." }
    : path === "/invite"
    ? { to: email, subject: "Set up your account", heading: "Set up your account", paragraphs: ["Hello,", "An account was made for you. Choose your password to start."], button: { label: "Choose a password", url: made.action_link }, note: "If you did not expect this email, you can ignore it." }
    : { to: email, subject: "Choose a new password", heading: "Choose a new password", paragraphs: ["Hello,", "Use the button below to choose a new password."], button: { label: "Choose a new password", url: made.action_link }, note: "If you did not ask for this, you can ignore this email. Your password stays the same." });
  if ("error" in sent) { console.error("rto-auth-mail:", sent.error); return answer(503, { code: 503, msg: "Email is not set up for this organisation yet." }); }
  return answer(200, path === "/invite" ? { id: made.id, email, user_metadata: c.body.data ?? {} } : {});
}
