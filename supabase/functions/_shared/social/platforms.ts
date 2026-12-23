// SOCIAL: the platforms Skyline can post to. One that is not here yet answers "Waiting for approval from this platform."
import { facebook, instagram, metaAccounts, type Found } from './meta.ts';
import type { Platform } from './work.ts';
export const platforms: Record<string, Platform> = { facebook, instagram };
export async function findAccounts(provider: string, token: string, request: typeof fetch): Promise<Found[]> {
  if (provider === 'social_meta') return await metaAccounts(token, request);
  return [];
}
