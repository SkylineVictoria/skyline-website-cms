// compliance-auditor core (COMPLIANCE-MODULE section 7): the auditor's read-only link, without any network or storage, so it can be tested.
// The link and the device session are hashed here (SHA-256) before they reach the database; the code check, the log and what is shared are
// decided in the database (compliance_auditor_public, service role only). A file answer is a 60-second signed link; a student file is
// opened in the browser (no download) unless the link allows downloads.
export type Deps = {
  rateOk: (bucket: string) => Promise<boolean>;
  call: (action: string, tokenHash: string, sessionHash: string | null, p: Record<string, unknown>) => Promise<Record<string, unknown>>;
  sign: (bucket: string, path: string, downloadName: string | null) => Promise<string | null>;
  newSession: () => string;
};
export type Answer = { status: number; body: Record<string, unknown> };

export async function sha256Hex(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
}

// rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): only these actions; a link is 32 URL-safe characters; a session is 64 hex characters; no configurable value.
const ACTIONS = new Set(["open", "code", "verify", "view", "file"]);
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const SESSION = /^[0-9a-f]{64}$/;

export async function handle(body: Record<string, unknown>, address: string, deps: Deps): Promise<Answer> {
  const action = String(body.action ?? "");
  const token = String(body.token ?? "");
  if (!ACTIONS.has(action) || !TOKEN.test(token)) return { status: 200, body: { state: "ended" } };
  // rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): 300 requests per address in 10 minutes, 10 code emails per address an hour; no configurable value.
  const ip = (await sha256Hex(address)).slice(0, 32);
  if (!(await deps.rateOk(action === "code" ? `audcode:${ip}` : `audit:${ip}`))) return { status: 429, body: { error: "Too many requests. Wait a few minutes and try again." } };
  const tokenHash = await sha256Hex(token);
  const session = typeof body.session === "string" && SESSION.test(body.session) ? body.session : null;
  if (action === "verify") {
    const fresh = deps.newSession();
    const answer = await deps.call("verify", tokenHash, await sha256Hex(fresh), { code: String(body.code ?? "").replace(/\D/g, "").slice(0, 6) });
    return { status: 200, body: answer.state === "ok" ? { ...answer, session: fresh } : answer };
  }
  const sessionHash = session ? await sha256Hex(session) : null;
  const p: Record<string, unknown> = {};
  for (const k of ["part", "id", "kind", "source"]) if (typeof body[k] === "string") p[k] = String(body[k]).slice(0, 80);
  const answer = await deps.call(action, tokenHash, sessionHash, p);
  if (action === "file" && typeof answer.bucket === "string" && typeof answer.path === "string") {
    const url = await deps.sign(answer.bucket, answer.path, answer.download === true ? String(answer.name ?? "file") : null);
    if (!url) return { status: 404, body: { error: "This file could not be opened." } };
    return { status: 200, body: { url, download: answer.download === true, name: answer.name } };
  }
  return { status: 200, body: answer };
}
