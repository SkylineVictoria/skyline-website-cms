// SOCIAL: takes the posts that are due and sends each to its platform. Everything before "go" is safe to repeat (nothing is out yet). After
// "go" one send is made; without a clear answer the place is marked "we could not tell" and is never sent again by itself.
export type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
export type Work = { target: string; lease: string; platform: string; attempts: number; container: string | null; kind: 'post' | 'short' | 'carousel'; slides?: { path: string; alt: string }[] | null; title: string; text: string; alt: string; firstComment: string; link: string | null;
  media: { path: string; kind: 'image' | 'video'; mime: string; seconds: number | null } | null; account: { id: string; externalId: string; connection: string; connector: string; version: string } | null };
export type Sent = { id: string; url?: string; note?: string };
export type Tools = { request: typeof fetch; token: string; fileUrl: (path?: string) => Promise<string>; file: () => Promise<Blob>; /** The last look; false = stop. */ go: (container?: string) => Promise<boolean>; wait: (ms: number) => Promise<void> };
export type Platform = (w: Work, t: Tools) => Promise<Sent>;

/** The platform said no (sure), or nothing is out yet and it may be tried later. */
export class Refused extends Error { reconnect: boolean; constructor(message: string, reconnect = false) { super(message); this.reconnect = reconnect; } }
export class Later extends Error { container?: string; seconds: number; constructor(message: string, seconds: number, container?: string) { super(message); this.seconds = seconds; this.container = container; } }
export class Stopped extends Error {}

/** One call. A clear refusal is Refused; a broken line or a server error is a plain Error (nobody knows). */
export async function call(request: typeof fetch, url: string, init: RequestInit, name: string, ms = 30000): Promise<{ body: Record<string, unknown>; headers: Headers }> {
  const r = await request(url, { ...init, signal: AbortSignal.timeout(ms) });
  const raw = await r.text(); let body: Record<string, unknown> = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { /* not JSON */ }
  if (r.ok) return { body, headers: r.headers };
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  if (r.status >= 500) throw Error(`${name} did not answer (${r.status}).`);
  const e = body.error as { message?: string; code?: number; error_user_msg?: string } | string | undefined;
  const words = typeof e === 'object' ? e?.error_user_msg ?? e?.message : typeof body.message === 'string' ? body.message : typeof body.detail === 'string' ? body.detail : typeof e === 'string' ? e : '';
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  if (r.status === 429) throw new Refused(`${name} says: too many posts for now. Try again later.`);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const lost = r.status === 401 || (typeof e === 'object' && e?.code === 190);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  throw new Refused(lost ? `${name} needs you to connect again.` : `${name} said no: ${String(words || r.status).slice(0, 240)}`, lost);
}

// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
export async function runWork(d: { rpc: Rpc; request: typeof fetch; platforms: Record<string, Platform>; tokenOf: (w: Work) => Promise<string>; fileUrl: (path: string) => Promise<string>; file: (path: string) => Promise<Blob>; wait?: (ms: number) => Promise<void> }, limit = 3): Promise<{ platform: string; result: string }[]> {
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const claimed = await d.rpc('social_work_claim', { p_limit: limit }); if (claimed.error) throw Error('queue_unavailable');
  return await Promise.all(((claimed.data as Work[]) ?? []).map(async (w) => {
    let gone = false;
    const done = (p_result: string, more: Record<string, unknown> = {}) => d.rpc('social_work_done', { p_target: w.target, p_lease: w.lease, p_result, ...more });
    try {
      if (!w.account) throw new Refused('This account is not connected.', false);
      // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
      const send = d.platforms[w.platform];
      // rule-policy: technical social 2027-01-02 owner (SOCIAL-CAROUSEL): supported transport only, no silent single-image fallback.
      if (w.kind === "carousel" && (!["facebook", "instagram"].includes(w.platform) || !w.slides || w.slides.length < 2 || w.slides.length > 10)) throw new Refused("Carousel pictures or platform are unsupported."); if (!send) throw new Refused('Waiting for approval from this platform.');
      const token = await d.tokenOf(w);
      const sent = await send(w, { request: d.request, token, wait: d.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
        fileUrl: (path) => {
          // rule-policy: security social 2027-01-02 owner (SOCIAL-CAROUSEL): signed path restricted to approved ordered slides.
          if (path && !w.slides?.some((slide) => slide.path === path)) throw new Refused('This carousel picture was not approved.');
          return d.fileUrl(path ?? w.media!.path);
        }, file: () => d.file(w.media!.path),
        go: async (container) => { const r = await d.rpc('social_work_go', { p_target: w.target, p_lease: w.lease, p_container: container ?? null }); if (r.error || r.data !== true) return false; gone = true; return true; } });
      if (!gone) throw Error('sent_without_go');
      await done('posted', { p_external: sent.id, p_url: sent.url ?? null, p_error: sent.note ?? null }); return { platform: w.platform, result: 'posted' };
    } catch (e) {
      if (e instanceof Stopped) return { platform: w.platform, result: 'stopped' };
      const message = e instanceof Error ? e.message : 'Unknown problem.';
      if (e instanceof Refused) { await done('failed', { p_error: message }); if (e.reconnect && w.account) await d.rpc('social_account_problem', { p_account: w.account.id, p_error: message }); return { platform: w.platform, result: 'failed' }; }
      if (gone) { await done('unknown', { p_error: 'We could not tell if this went out. Look at the page first.' }); return { platform: w.platform, result: 'unknown' }; }
      await done('later', { p_error: message, p_wait: e instanceof Later ? e.seconds : 60 * (w.attempts + 1), p_container: e instanceof Later ? e.container ?? null : null }); return { platform: w.platform, result: 'later' };
    }
  }));
}
