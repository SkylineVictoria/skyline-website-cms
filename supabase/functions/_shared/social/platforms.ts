// SOCIAL: the platforms Skyline can post to, and the accounts of each sign-in. X charges for every post, so it works only when the owner has
// said yes to the cost (EF_SOCIAL_X_ON = yes).
import { google, googleAccounts } from './google.ts';
import { facebook, instagram, metaAccounts, type Found } from './meta.ts';
import { linkedin, linkedinAccounts, threads, threadsAccounts, tiktok, tiktokAccounts, x, xAccounts, youtube, youtubeAccounts } from './others.ts';
import type { Platform } from './work.ts';
type Env = (name: string) => string | undefined;
export const xOn = (env: Env) => env('EF_SOCIAL_X_ON') === 'yes';
export const platformsFor = (env: Env): Record<string, Platform> => ({ facebook, instagram, threads, linkedin, tiktok, youtube, google, ...(xOn(env) ? { x } : {}) });
export async function findAccounts(provider: string, token: string, request: typeof fetch): Promise<Found[]> {
  switch (provider) {
    case 'social_meta': return await metaAccounts(token, request);
    case 'social_threads': return await threadsAccounts(token, request);
    case 'social_linkedin': return await linkedinAccounts(token, request);
    case 'social_tiktok': return await tiktokAccounts(token, request);
    case 'social_x': return await xAccounts(token, request);
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    case 'social_google': { // one sign-in, two places: either may still be waiting for Google's approval
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      const r = await Promise.allSettled([youtubeAccounts(token, request), googleAccounts(token, request)]), found = r.flatMap((v) => (v.status === 'fulfilled' ? v.value : []));
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      const bad = r.find((v): v is PromiseRejectedResult => v.status === 'rejected'); if (!found.length && bad) throw bad.reason; return found; }
    default: return [];
  }
}
