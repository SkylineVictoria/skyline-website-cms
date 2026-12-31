import { integrationRequest } from './api';

/** Which of the organisation's services an application on the list stands for. */
export const OWN_SERVICE: Record<string, { service: string; names?: RegExp; about: string }> = {
  postmark: { service: 'email', about: 'Until this is filled in, no email is sent for your organisation. Your sender address must be confirmed at Postmark first.' },
  geoscape: { service: 'maps', names: /GEOSCAPE/, about: 'Until this is filled in, addresses are typed by hand.' },
  openai: { service: 'reading', names: /OPENAI|EXTRACTION/, about: 'Until this is filled in, documents are read by a person and the writing helpers are off.' },
  azure_document_intelligence: { service: 'reading', names: /AZURE|EXTRACTION/, about: 'Used only when the document reader is set to azure.' },
  usi: { service: 'usi', about: 'Until this is filled in, USIs are recorded and checked by hand. The credential must be issued to your own organisation.' },
  clicksend: { service: 'sms', about: 'Used for the automatic text messages of your student and signing emails.' },
  microsoft365: { service: 'microsoft365', about: 'Your own domains, licences and sender mailbox.' },
};
/** Services the platform provides to every organisation: official lookups and the robot check. */
export const SHARED_SERVICE: Record<string, string> = {
  training_gov_au: 'Official training.gov.au information is the same for everyone. There is nothing to set up.',
  cloudflare_turnstile: 'The robot check on public forms is part of the platform. There is nothing to set up.',
};

/** Going to the provider and back: what is needed to check the answer stays in this tab only. */
export type PendingSignIn = { connectionId?: string; state?: string; verifier?: string; returnTo?: string; microsoft?: 'sign-in' | 'approval' };
export const leaveFor = (url: string, pending: PendingSignIn) => { sessionStorage.setItem('integration_oauth', JSON.stringify(pending)); window.location.assign(url); };

/** Back from Microsoft: after the sign-in the approval page follows; after the approval the connection is checked. Returns the message once connected. */
export async function finishMicrosoft(pending: PendingSignIn, params: URLSearchParams): Promise<string | null> {
  const { connectionId, state, verifier } = pending;
  if (pending.microsoft === 'sign-in') {
    const next = await integrationRequest<{ url: string; state: string }>('microsoft_organisation', { connectionId, state, verifier, code: params.get('code') });
    leaveFor(next.url, { connectionId, state: next.state, microsoft: 'approval' });
    return null;
  }
  await integrationRequest('microsoft_approved', { connectionId, state, organisation: params.get('tenant') ?? '' });
  return 'Microsoft 365 is connected to your organisation.';
}
