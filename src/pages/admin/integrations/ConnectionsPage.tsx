import { brandText } from "@/lib/brandText";
import { useEffect, useRef, useState } from 'react';
import LoadingState from '@/components/ui/LoadingState';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { integrationRequest, isEnvironmentManaged, type Snapshot } from './api';
import { Button, ConfirmDialog } from '@/pages/admin/components/ui';
import { useToast } from '@/pages/admin/components/toastContext';
import { STAFF_XERO_PATH } from '@/pages/admin/lib/staffRoutes';
import { paymentsAction } from '@/lib/signingApi';
import { otherRto, rto } from '@/lib/rto';
import { Empty, Frame } from './shared';
import { ApplicationHeader, Applications, type Application } from './Applications';
import ServerManagedPanel from './ServerManagedPanel';
import { MicrosoftConnect, OwnServiceForm, StripeConnect } from './OwnConnections';
import { finishMicrosoft, OWN_SERVICE, SHARED_SERVICE, type PendingSignIn } from './ownServices';
import LogsPage from './LogsPage';
import SettingsPage from './SettingsPage';
import SyncHistoryPage from './SyncHistoryPage';
import WebhooksPage from './WebhooksPage';
import { useDraftRegistry } from '@/pages/admin/lib/draftContext';
import { useIntegrations, date, inputClass } from './state';
import PendingCredentialsForm from './PendingCredentialsForm';
import CommConnectionForm, { VAULT_FORM_CONNECTORS } from './CommConnectionForm';
import AxcelerateConnection from './AxcelerateConnection';
import Microsoft365Panel from '@/pages/admin/components/Microsoft365Panel';
import { m365Label, useMicrosoft365 } from '@/pages/admin/lib/microsoft365';
import SearchableSelect from "@/components/ui/SearchableSelect";

/** Microsoft 365 (2026-11-20) is its own entry, first, with the one status Email Management shows (app-only Microsoft Graph checks). */
const M365 = 'microsoft365';
/** Connectors set up with CommConnectionForm (details in Vault): the Communication Hub's, Google Maps and the OMARA search APIs. */
const isVaultFormConnector = (id: string | null | undefined) => !!id && (VAULT_FORM_CONNECTORS as readonly string[]).includes(id);
/** What each entry is for, where the name alone is not enough. */
const PURPOSE: Record<string, string> = {
  microsoft365: brandText('Email Management and student emails (Skyline\u2019s Entra app).'),
  microsoft_teams: 'Posts Communication Hub messages to Teams channels (channel links). Separate from Microsoft 365 email.',
  google_maps: 'Fills an agency\u2019s office address, website and phone on Add agency (Places API (New)).',
  brave_search: 'Finds an agency\u2019s registered migration agents on the public OMARA register (Add agency).',
  tavily: 'Finds an agency\u2019s registered migration agents on the public OMARA register (alternative to Brave Search).',
  axcelerate: 'aXcelerate (Accelerate CRM): read and import contacts, courses, enrolments and reports with its API.',
};

type OAuthSetup = {
  callbackUrl: string;
  configured: boolean;
  authorized: boolean;
  environment: 'demo' | 'production';
  /** Whose app keys are in use (INTEGRATION-OWN-KEYS). The keys themselves never come back; own keys show the end of the client ID. */
  keySource: 'own' | 'skyline' | 'none';
  clientIdHint: string | null;
};

const appSettings: Record<string, { label: string; link: string; instruction: string }> = {
  docusign: {
    label: 'Integration Key',
    link: 'https://developers.docusign.com/platform/configure-app/',
    instruction: 'In DocuSign Apps and Keys, create or open your app. Add this redirect URL, then copy the Integration Key and client secret.',
  },
  microsoft365: {
    label: 'Application (client) ID',
    link: 'https://learn.microsoft.com/en-us/graph/auth-register-app-v2',
    instruction: 'In Microsoft Entra App registrations, create or open an app for accounts in any organizational directory. Add this redirect URL under Web. Copy the Application (client) ID and the client secret Value.',
  },
  xero: {
    label: 'Client ID',
    link: 'https://developer.xero.com/app/manage',
    instruction: 'In Xero My Apps, create or open your web app. Add this redirect URL, then copy the client ID and client secret.',
  },
  calendly: {
    label: 'Client ID',
    link: 'https://developer.calendly.com/',
    instruction: 'In your Calendly developer account, create or open your app. Add this redirect URL, then copy the client ID and client secret.',
  },
};

const australianEducationApps: Record<string, { name: string; purpose: string; nextStep: string }> = {
  usi: {
    name: 'USI',
    purpose: 'Verify a student’s Unique Student Identifier.',
    nextStep: brandText('Confirm SLIT’s access to the USI web services.'),
  },
  vevo: {
    name: 'VEVO',
    purpose: 'Check a student’s visa details and conditions.',
    nextStep: brandText('Confirm what automated access Home Affairs can provide to SLIT.'),
  },
  prisms: {
    name: 'PRISMS',
    purpose: 'Manage Confirmations of Enrolment (CoEs).',
    nextStep: brandText('Confirm whether SLIT can use an approved API for its CoE workflows.'),
  },
  datazoo: {
    name: 'DataZoo',
    purpose: 'Verify student identity through a commercial provider.',
    nextStep: brandText('Confirm the DataZoo products and API environment covered by SLIT’s account.'),
  },
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The connection could not be updated.';
}

const DRAFT = 'integration-form';

const activityViews = [
  { id: 'logs', label: 'Logs' },
  { id: 'sync-history', label: 'Sync History' },
  { id: 'webhooks', label: 'Webhooks' },
] as const;
type ActivityView = typeof activityViews[number]['id'];

export default function ConnectionsPage() {
  const { pathname } = useLocation();
  const legacyActivity = activityViews.find(item => pathname.endsWith('/' + item.id))?.id;
  return <Workspace key={pathname} initialActivity={legacyActivity} openSettings={pathname.endsWith('/settings')}
    openCredentials={pathname.endsWith('/credentials')} />;
}

function Workspace({ initialActivity, openSettings, openCredentials }: {
  initialActivity?: ActivityView;
  openSettings: boolean;
  openCredentials: boolean;
}) {
  const state = useIntegrations();
  const { load } = state;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [provider, setProvider] = useState(params.get('provider') ?? '');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'All' | 'Connected' | 'Needs attention'>('All');
  const [tab, setTab] = useState(openCredentials ? 'credentials' : 'configuration');
  const [panel, setPanel] = useState<'provider' | 'activity' | 'settings'>(openSettings ? 'settings' : initialActivity ? 'activity' : 'provider');
  const [settingsOpened, setSettingsOpened] = useState(openSettings);
  const [activityView, setActivityView] = useState<ActivityView>(initialActivity ?? 'logs');
  const [showDetails, setShowDetails] = useState(openSettings || !!initialActivity || params.has('connection') || params.has('provider'));
  const draft = useDraftRegistry();
  const dirty = useRef(false);
  function setDirty(value: boolean) {
    dirty.current = value;
    draft?.setDirty(DRAFT, value, 'Unsaved integration changes will be discarded. Leave this page?');
  }
  useEffect(() => () => {
    draft?.clear(DRAFT);
    draft?.clear('integration-settings');
  }, [draft]);
  const [selected, setSelected] = useState(params.get('connection') ?? '');
  const [formRevision, setFormRevision] = useState(0);
  const [secret, setSecret] = useState('');
  const [kind, setKind] = useState('api_key');
  const [clientId, setClientId] = useState('');
  const [environment, setEnvironment] = useState<'demo' | 'production'>('production');
  const [setup, setSetup] = useState<OAuthSetup>();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keysError, setKeysError] = useState('');
  const [removingKeys, setRemovingKeys] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const handled = useRef(false);
  const { push } = useToast();
  /** A success shows on the page and as a toast; the page's own snapshot is re-read by `perform` right after. */
  const announce = (text: string) => { setNotice(text); push(text); };

  const connection = state.data?.connections.find(item => item.id === selected)
    ?? state.data?.connections.find(item => item.connector_id === provider);
  const connectionId = connection?.id ?? selected;
  const providerId = connection?.connector_id ?? provider;
  const definition = state.data?.definitions.find(item => item.id === providerId);
  const serverManaged = isEnvironmentManaged(definition);
  const app = definition && appSettings[definition.id];
  // rule-policy: technical integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): Calendly signs in with app keys too (its server side accepts nothing else); no configurable value.
  const isOAuth = definition?.auth_type === 'oauth2' || definition?.id === 'calendly';
  const isAdmin = state.data?.isAdmin === true;
  const m365 = useMicrosoft365(state.data?.connections.some(item => item.connector_id === M365) === true);
  const nameOf = (connectorId: string | undefined) => state.data?.definitions.find(provider => provider.id === connectorId)?.name ?? connectorId ?? 'The';
  /** The single status per entry: Microsoft 365 shows the same check as Email Management. */
  const statusOf = (item: { connector_id: string; status: string }) => item.connector_id === M365 && (m365.status || m365.loading) ? m365Label(m365.status, m365.loading) : item.status.replaceAll('_', ' ');
  const applications = new Map<string, Application>();
  for (const item of state.data?.definitions ?? []) {
    applications.set(item.id, { id: item.id, name: item.name, description: PURPOSE[item.id] ?? item.description, definition: item, connections: [] });
  }
  for (const item of state.data?.connections ?? []) {
    const application = applications.get(item.connector_id);
    if (application) application.connections.push(item);
    else applications.set(item.connector_id, { id: item.connector_id, name: item.connector_id, description: '', connections: [item] });
  }
  const selectedApp = applications.get(providerId);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): Social accounts are kept in Social › Accounts, not in this list; no configurable value.
  const listed = Array.from(applications.values()).filter(item => !item.id.startsWith('social_')).sort((a, b) => Number(b.id === M365) - Number(a.id === M365));

  useEffect(() => {
    if (!connectionId || !isOAuth || !isAdmin || definition?.id === M365) return;
    let current = true;
    void integrationRequest<OAuthSetup>('oauth_setup', { connectionId }).then(result => {
      if (!current) return;
      setSetup(result);
      setEditing(!result.configured);
      setEnvironment(result.configured ? result.environment : 'production');
    }).catch(problem => { if (current) setError(errorMessage(problem)); });
    return () => { current = false; };
  }, [connectionId, isOAuth, isAdmin, definition?.id]);

  useEffect(() => {
    const code = params.get('code');
    const returnedState = params.get('state');
    const providerError = params.get('error');
    if (handled.current || (!code && !providerError && !params.get('admin_consent'))) return;
    handled.current = true;
    const saved = sessionStorage.getItem('integration_oauth');
    sessionStorage.removeItem('integration_oauth');
    window.history.replaceState(window.history.state, '', window.location.pathname);
    let pending: PendingSignIn | null;
    try { pending = JSON.parse(saved ?? 'null'); } catch { pending = null; }
    if (providerError) {
      // Back on the same application, where the Sign in button is.
      if (pending?.connectionId && pending.state === returnedState) {
        setSelected(pending.connectionId);
        setShowDetails(true);
      }
      setError('The sign-in was declined or cancelled at the provider.');
      return;
    }
    if (!pending?.connectionId || pending.state !== returnedState) {
      setError('This sign-in session expired. Select the application and try again.');
      return;
    }
    const connectionId = pending.connectionId;
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): a Social account goes back to Social after its sign-in; no configurable value.
    const { verifier, returnTo } = pending;
    setSelected(connectionId);
    setShowDetails(true);
    setBusy(true);
    void (async () => {
      try {
        if (pending.microsoft) {
          const done = await finishMicrosoft(pending, params);
          if (done) setNotice(done);
          return;
        }
        await integrationRequest('oauth_complete', { connectionId, state: returnedState, code, verifier });
        if (returnTo === '/admin/social?tab=accounts&found=1') { navigate(returnTo, { replace: true }); return; }
        await integrationRequest('test', { connectionId });
        // rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): a sign-in started on Payroll goes back there; no configurable value.
        if (returnTo === STAFF_XERO_PATH) { navigate(returnTo, { replace: true }); return; }
        const latest = await integrationRequest<Snapshot>('snapshot');
        const connectorId = latest.connections.find(item => item.id === connectionId)?.connector_id;
        setNotice(`${latest.definitions.find(provider => provider.id === connectorId)?.name ?? 'The'} connection verified.`);
      } catch (problem) {
        setError(errorMessage(problem));
      } finally {
        if (!pending.microsoft) await integrationRequest<OAuthSetup>('oauth_setup', { connectionId }).then(setSetup).catch(() => undefined);
        await load();
        setBusy(false);
      }
    })();
  }, [params, load, navigate]);

  function selectConnection(id: string) {
    setDirty(false);
    setSelected(id);
    setFormRevision(revision => revision + 1);
    setSetup(undefined);
    setEditing(false);
    setClientId('');
    setSecret('');
    setKeysError('');
    setRemovingKeys(false);
    setKind('api_key');
    setError('');
    setNotice('');
  }

  async function authorize() {
    const result = await integrationRequest<{ url: string; state: string; verifier?: string }>('oauth_start', { connectionId });
    sessionStorage.setItem('integration_oauth', JSON.stringify({ state: result.state, connectionId, verifier: result.verifier }));
    window.location.assign(result.url);
  }

  async function readSetup() {
    const latest = await integrationRequest<OAuthSetup>('oauth_setup', { connectionId });
    setSetup(latest);
    setEditing(!latest.configured);
    setEnvironment(latest.configured ? latest.environment : 'production');
  }

  /** Save, then go to the provider. A refused save stays on the form with its reason; once the keys are saved the Sign in button takes over. */
  async function saveKeys() {
    const clientSecret = secret;
    setSecret('');
    setKeysError('');
    setError('');
    setNotice('');
    setBusy(true);
    try {
      try {
        await integrationRequest('oauth_app_save', { connectionId, clientId, clientSecret, environment });
      } catch (problem) {
        setKeysError(`${errorMessage(problem)} Enter the client secret again.`);
        return;
      }
      setClientId('');
      setDirty(false);
      try {
        await readSetup();
        await authorize();
      } catch (problem) {
        setEditing(false);
        setError(errorMessage(problem));
      }
    } finally {
      await load();
      setBusy(false);
    }
  }

  // Every action, successful or not, is followed by a fresh snapshot so the status line and the list card show the connection as the backend now sees it.
  async function perform(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await operation(); } catch (problem) { const message = errorMessage(problem); setError(message); push(message, 'error'); }
    finally { await load(); setBusy(false); }
  }

  async function createConnection(connectorId: string) {
    await integrationRequest('add', { connectorId });
    const latest = await integrationRequest<Snapshot>('snapshot');
    const created = latest.connections.find(item => item.connector_id === connectorId);
    if (!created) throw new Error('The connection could not be loaded. Try again.');
    return created.id;
  }

  async function addConnection(connectorId: string) {
    await perform(async () => {
      const id = await createConnection(connectorId);
      selectConnection(id);
      setTab('credentials');
    });
  }

  function ensureConnection() {
    return connection ? Promise.resolve(connection.id) : createConnection(providerId);
  }

  const disabled = connection?.status === 'disabled';
  // Apps whose connector is not built yet: their details can be stored, but there is nothing to test or disconnect.
  const pendingApp = definition?.availability === 'requires_approval' && Object.hasOwn(australianEducationApps, definition.id);
  // Communication Hub accounts (ClickSend, WhatsApp Business, Microsoft Teams channels) and Google Maps: saved here in Vault, used server side.
  // aXcelerate (2026-11-28) is set up the same way, with its own form (tokens, Check connection, API calls).
  const commApp = isVaultFormConnector(definition?.id) || definition?.id === 'axcelerate';
  const wrongDomain = setup && new URL(setup.callbackUrl).origin !== window.location.origin;
  // rule-policy: security integration-credential-access Reuses existing administrator and provider form availability.
  const hasCredentials = isAdmin && !serverManaged && !!connection && !disabled && !!definition && definition.id !== M365 &&
    (pendingApp || commApp || (isOAuth ? !!app : definition.availability !== 'requires_approval'));
  // rule-policy: security integration-stripe-webhook Reuses the existing administrator and connected-state checks.
  const paymentWebhook = isAdmin && definition?.id === 'stripe' && connection?.status === 'connected';
  const data = state.data;

  function confirmDiscard() {
    return !dirty.current || window.confirm('Discard unsaved integration changes?');
  }
  function openPanel(next: typeof panel) {
    if (next === 'settings') setSettingsOpened(true);
    setPanel(next);
    setShowDetails(true);
    requestAnimationFrame(() => {
      const back = document.getElementById('integration-mobile-back');
      if (back?.getClientRects().length) back.focus();
    });
  }

  function choose(application: Application) {
    if (busy || state.busy) return;
    if (application.id !== providerId) {
      if (!confirmDiscard()) return;
      setProvider(application.id);
      selectConnection(application.connections[0]?.id ?? '');
      setTab(isAdmin ? 'credentials' : 'configuration');
    }
    openPanel('provider');
  }

  const tabs = [
    { id: 'configuration', label: 'Configuration', visible: true },
    { id: 'credentials', label: 'Credentials', visible: hasCredentials },
    { id: 'webhooks', label: 'Webhooks', visible: connection && (definition?.id === 'stripe' || connection.webhook_configured ||
      data?.registrations.some(item => item.connection_id === connection.id) || data?.events.some(item => item.connection_id === connection.id)) },
    { id: 'sync-history', label: 'Sync History', visible: connection && data?.jobs.some(item => item.connection_id === connection.id) },
    { id: 'logs', label: 'Logs', visible: connection && data?.logs.some(item => item.connector_id === connection.connector_id) },
  ].filter(item => item.visible);
  const activeTab = tabs.some(item => item.id === tab) ? tab : 'configuration';

  const education = definition && Object.hasOwn(australianEducationApps, definition.id) ? australianEducationApps[definition.id] : undefined;
  // rule-policy: security integration-add-access Reuses the existing administrator and provider availability checks.
  const addable = isAdmin && !serverManaged && definition && !selectedApp?.connections.length &&
    (definition.availability !== 'requires_approval' || education);
  // rule-policy: security integration-direct-setup Shares existing provider availability and credential authorization.
  const inlineSetup = !!addable && definition.id !== M365 && (commApp || pendingApp || !isOAuth);

  const configurationActions = isAdmin && connection && (
    <>
      {/* // rule-policy: security integration-test-access Reuses the existing restrictions on retrying a connection. */}
      {!pendingApp && !commApp && definition?.id !== M365 && connection.credential_configured && (!isOAuth || setup?.authorized) && !disabled && connection.status !== 'connected' && (
        <Button variant="outline" disabled={busy} onClick={() => void perform(async () => {
          await integrationRequest('test', { connectionId });
          announce(`${nameOf(definition?.id)} connection verified.`);
        })}>Retry connection check</Button>
      )}
      {!pendingApp && !commApp && definition?.id !== M365 && (connection.credential_configured || connection.webhook_configured) && (
        <Button variant="outline" disabled={busy} onClick={() => void perform(async () => {
          await integrationRequest('revoke', { connectionId });
          if (isOAuth) await readSetup();
          announce(setup?.keySource === 'own' ? 'Disconnected. Your app keys are kept, so you can sign in again.' : 'Connection disconnected.');
        })}>Disconnect</Button>
      )}
      {!disabled && <details>
        <summary className="cursor-pointer text-sm">Connection controls</summary>
        <Button variant="outline" className="mt-2" disabled={busy} onClick={() => void perform(async () => {
          await integrationRequest('disable', { connectionId });
          announce('Connection disabled.');
        })}>Disable connection</Button>
      </details>}
    </>
  );

  // MULTI-TENANT phase 5: an organisation other than the first enters its own accounts here; the first one's are kept on the server.
  const ownForm = otherRto() && isAdmin && Object.hasOwn(OWN_SERVICE, providerId) ? (
    <OwnServiceForm key={providerId} provider={providerId} busy={busy} perform={perform} onNotice={announce} onDraftChange={setDirty} />
  ) : null;
  const credentialsPanel = !serverManaged && (connection || inlineSetup) && isAdmin && !disabled && (definition?.id === M365 ? (
    otherRto() ? <div className="space-y-5">
      <MicrosoftConnect connectionId={connection?.id} ensureConnection={ensureConnection} busy={busy} perform={perform} onNotice={announce} />
      {ownForm}
      <Microsoft365Panel />
    </div> : <Microsoft365Panel />
  ) : isOAuth && app ? (
    setup ? (wrongDomain ? (
      <a className="underline" href={`${setup.callbackUrl}?connection=${encodeURIComponent(connectionId)}`}>Open CRM on the sign-in domain</a>
    ) : editing ? (
      <form className="space-y-4" onChangeCapture={() => setDirty(true)} onSubmit={event => {
        event.preventDefault();
        void saveKeys();
      }}>
        <p>{app.instruction} <a className="underline" href={app.link} target="_blank" rel="noreferrer">Open provider setup</a></p>
        <label className="block">Redirect URL<input className={inputClass} value={setup.callbackUrl} readOnly /></label>
        {/* // rule-policy: security integration-oauth-input Existing input bounds and masking stay in force. */}
        <label className="block">{app.label}<input className={inputClass} value={clientId} onChange={event => setClientId(event.target.value)} required maxLength={300} /></label>
        <label className="block">Client secret<input className={inputClass} type="password" autoComplete="new-password" value={secret} onChange={event => setSecret(event.target.value)} required maxLength={3000} /></label>
        {definition.id === 'docusign' && <label className="block">DocuSign environment
          <SearchableSelect className={inputClass} value={environment} onChange={event => setEnvironment(event.target.value === 'demo' ? 'demo' : 'production')}>
            <option value="production">Live</option>
            <option value="demo">Demo</option>
          </SearchableSelect>
        </label>}
        {setup.authorized && <p className="text-sm text-foreground-600">Saving new keys ends the current sign-in. You sign in again straight after.</p>}
        {keysError && <p className="rounded-md border border-primary-200 p-3" role="alert">{keysError}</p>}
        <Button type="submit" disabled={busy || !clientId.trim() || !secret.trim()}>Save &amp; sign in</Button>
        {setup.configured && <Button type="button" variant="outline" disabled={busy} onClick={() => {
          setClientId('');
          setSecret('');
          setKeysError('');
          setEnvironment(setup.environment);
          setEditing(false);
          setDirty(false);
        }}>Cancel</Button>}
      </form>
    ) : (
      <div className="space-y-3" data-testid="integration-app-keys">
        <div className="rounded-md border border-background-200 bg-background-100 p-3 text-sm">
          <p className="font-semibold">{setup.keySource === 'own' ? 'Using your organisation\u2019s keys' : brandText('Using Skyline\u2019s keys')}</p>
          {setup.clientIdHint && <p className="text-foreground-600">{app.label}: {setup.clientIdHint}{definition.id === 'docusign' ? ` (${setup.environment === 'production' ? 'Live' : 'Demo'})` : ''}</p>}
          {/* // rule-policy: technical integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): says what is left to do; no configurable value. */}
          {!setup.authorized && <p className="mt-1" role="status">{setup.keySource === 'own' ? 'Keys saved. Sign in to finish.' : 'Sign in to finish.'}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void perform(authorize)}>
            {setup.authorized ? 'Reconnect' : 'Sign in'}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setEditing(true)}>{setup.keySource === 'own' ? 'Update keys' : 'Use your own keys'}</Button>
          {setup.keySource === 'own' && <Button variant="outline" disabled={busy} onClick={() => setRemovingKeys(true)}>Remove app keys</Button>}
        </div>
        <ConfirmDialog open={removingKeys} title={`Remove the ${definition.name} app keys?`} confirmLabel="Remove app keys"
          message={`The saved keys and the sign-in are deleted, and ${definition.name} stops working here until someone signs in again.`}
          onCancel={() => setRemovingKeys(false)} onConfirm={() => {
            setRemovingKeys(false);
            void perform(async () => {
              await integrationRequest('oauth_app_remove', { connectionId });
              await readSetup();
              announce('App keys removed.');
            });
          }} />
      </div>
    )) : error ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void perform(readSetup)}>Retry setup</Button> : (
      // rule-policy: technical integration-oauth-loading Shows progress while reading existing setup metadata.
      <LoadingState variant="panel" label="Loading provider setup" />
    )
  ) : definition?.id === 'axcelerate' ? (
    <AxcelerateConnection connectionId={connection?.id} ensureConnection={ensureConnection} busy={busy} perform={perform} onNotice={announce} onDraftChange={setDirty} />
  ) : commApp && definition ? (
    <CommConnectionForm connectionId={connection?.id} ensureConnection={ensureConnection} connectorId={definition.id} busy={busy} perform={perform} onNotice={announce} onDraftChange={setDirty} />
  ) : pendingApp && ownForm ? ownForm : pendingApp && definition ? (
    <PendingCredentialsForm connectionId={connection?.id} ensureConnection={ensureConnection} name={definition.name} saved={!!connection?.credential_configured}
      busy={busy} perform={perform} onNotice={setNotice} onDraftChange={setDirty} />
  // rule-policy: security integration-provider-availability Preserves the existing unsupported-provider handling.
  ) : definition?.availability === 'requires_approval' || isOAuth ? (
    <p>This application needs provider approval and a supported connector before you can connect it.</p>
  ) : definition && (
    <form className="space-y-4" onChangeCapture={() => setDirty(true)} onSubmit={event => {
      event.preventDefault();
      const value = secret;
      void perform(async () => {
        const id = await ensureConnection();
        await integrationRequest('credential', { connectionId: id, kind, secret: value });
        setSecret('');
        setDirty(false);
        if (kind === 'api_key' || connection?.credential_configured) {
          announce(`${definition.name} ${kind === 'api_key' ? 'API key' : 'webhook secret'} saved. Checking the connection…`);
          await integrationRequest('test', { connectionId: id });
          await load();
          announce(`${definition.name} is connected.`);
        } else {
          announce('Webhook signing secret saved.');
        }
      });
    }}>
      {definition.id === 'stripe' && <label className="block">Credential type
        <SearchableSelect className={inputClass} value={kind} onChange={event => { setKind(event.target.value); setSecret(''); }}>
          <option value="api_key">API key</option>
          <option value="webhook_secret">Webhook signing secret</option>
        </SearchableSelect>
      </label>}
      {/* // rule-policy: security integration-api-key-input Existing input bounds and masking stay in force. */}
      <label className="block">{kind === 'webhook_secret' ? 'Webhook signing secret' : definition.id === 'stripe' ? 'Stripe secret or restricted API key' : 'API key'}
        <input className={inputClass} type="password" autoComplete="new-password" value={secret} onChange={event => setSecret(event.target.value)} required maxLength={8000} />
      </label>
      <Button type="submit" disabled={busy || !secret.trim()}>{!connection ? 'Save connection' : kind === 'api_key' ? 'Save & Connect' : 'Save'}</Button>
    </form>
  ));

  const stripeControls = paymentWebhook && (
    <section className="space-y-2 rounded border border-background-300 p-3 text-sm" data-testid="stripe-payment-webhook">
      <p className="font-semibold">Payments on document signing</p>
      {/* // rule-policy: technical integration-payment-webhook-status Formats the current webhook state. */}
      <p>Payment webhook: {connection.webhook_configured ? brandText('ready (Stripe tells Skyline when a payment is received, fails or is refunded).') : 'not set up. Stripe payments are only confirmed when a signer returns to the signing page or an administrator refreshes the request.'}</p>
      <Button variant="outline" disabled={busy} data-testid="stripe-webhook-sync" onClick={() => void perform(async () => {
        await paymentsAction<{ ok: boolean; created?: boolean; updated?: boolean }>({ action: 'webhook_sync', tenantId: rto().id });
        announce('Payment webhook ready.');
      })}>{connection.webhook_configured ? 'Update payment webhook' : 'Set up payment webhook'}</Button>
    </section>
  );

  return (
    <Frame state={state} showDetails={showDetails} actions={
      <>
        <Button variant="outline" icon="ri-history-line" aria-pressed={panel === 'activity'}
          onClick={() => openPanel(panel === 'activity' ? 'provider' : 'activity')}>Activity</Button>
        {/* // rule-policy: security integration-settings-access Uses the existing administrator privilege. */}
        {isAdmin && <Link to="/admin/integrations/testing-mode"><Button variant="outline" icon="ri-shield-check-line">Testing mode</Button></Link>}
        {isAdmin && <Button variant="outline" icon="ri-settings-3-line" aria-pressed={panel === 'settings'}
          onClick={() => openPanel(panel === 'settings' ? 'provider' : 'settings')}>Settings</Button>}
      </>
    } applications={
      <Applications applications={listed} selected={providerId} query={query} setQuery={setQuery}
        filter={filter} setFilter={setFilter} choose={choose} statusOf={statusOf} isAdmin={isAdmin} busy={busy || state.busy} serverSecrets={state.data?.serverSecrets} />
    }>
      <Button id="integration-mobile-back" className="integration-mobile-back mb-3" size="sm" variant="ghost" icon="ri-arrow-left-line"
        onClick={() => {
          setShowDetails(false);
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[aria-label="Search applications"]')?.focus());
        }}>Back to applications</Button>
      <div className="space-y-4">
        {error && <p className="rounded-md border border-primary-200 p-3" role="alert">{error}</p>}
        {/* // rule-policy: technical integration-action-feedback Announces the existing action result. */}
        {notice && <p className="rounded-md bg-primary-50 p-3 text-primary-800" role="status">{notice}</p>}
        {panel === 'activity' && <div className="space-y-3">
          <h2 className="font-heading text-xl font-bold text-foreground-950">Integration activity</h2>
          <nav aria-label="Activity views" className="flex flex-wrap gap-1 border-b border-background-200 pb-2">
            {activityViews.map(item => <Button key={item.id} size="sm" variant={activityView === item.id ? 'secondary' : 'ghost'}
              aria-pressed={activityView === item.id} onClick={() => setActivityView(item.id)}>{item.label}</Button>)}
          </nav>
          {activityView === 'webhooks' && <WebhooksPage state={state} />}
          {activityView === 'sync-history' && <SyncHistoryPage state={state} />}
          {activityView === 'logs' && <LogsPage state={state} />}
        </div>}
        {isAdmin && settingsOpened && <div hidden={panel !== 'settings'} className="space-y-3"
          onChangeCapture={() => draft?.setDirty('integration-settings', true, 'Unsaved integration settings will be discarded. Leave this page?')}>
          <h2 className="font-heading text-xl font-bold text-foreground-950">Integration settings</h2>
          <SettingsPage state={state} />
        </div>}
        <div hidden={panel !== 'provider'} className="space-y-4">
          {selectedApp ? <>
            <div className="border-b border-background-200 pb-4">
              <ApplicationHeader application={selectedApp} connection={connection} statusOf={statusOf} isAdmin={isAdmin} serverSecrets={state.data?.serverSecrets} />
            </div>
            {selectedApp.connections.length > 1 && <label className="block text-sm">Connection
              <SearchableSelect className={inputClass} value={connectionId} disabled={busy} onChange={event => {
                if (confirmDiscard()) selectConnection(event.target.value);
              }}>
                {selectedApp.connections.map(item => <option key={item.id} value={item.id}>{statusOf(item)} · {item.id}</option>)}
              </SearchableSelect>
            </label>}
            {tabs.length > 1 && <nav aria-label="Application details" className="flex flex-wrap gap-1 border-b border-background-200 pb-2">
              {tabs.map(item => <Button key={item.id} size="sm" variant={activeTab === item.id ? 'secondary' : 'ghost'}
                aria-pressed={activeTab === item.id} onClick={() => setTab(item.id)}>{item.label}</Button>)}
            </nav>}
            <div hidden={activeTab !== 'configuration'} className="space-y-4">
              {serverManaged && otherRto() ? (
                ownForm ?? <p className="text-sm text-foreground-600">{SHARED_SERVICE[providerId] ?? 'Only an Admin can change these settings.'}</p>
              ) : serverManaged ? (
                <ServerManagedPanel providerId={providerId} isAdmin={isAdmin} secrets={state.data?.serverSecrets?.[providerId]} />
              ) : connection ? (
                <>
                  <dl className="grid grid-cols-2 gap-2 rounded-md border border-background-200 bg-background-100 p-3 text-sm">
                    <div><dt className="text-xs text-foreground-600">Last successful check</dt><dd>{date(connection.last_success_at)}</dd></div>
                    <div><dt className="text-xs text-foreground-600">Credentials</dt><dd>{connection.credential_configured ? 'Configured' : setup?.keySource === 'own' ? 'Keys saved, not signed in' : 'Not configured'}</dd></div>
                  </dl>
                  {isAdmin && disabled && <Button disabled={busy} onClick={() => void perform(async () => {
                    await integrationRequest('enable', { connectionId });
                    announce('Connection enabled.');
                  })}>Enable connection</Button>}
                  {!isAdmin && connection.can_operate && !isVaultFormConnector(connection.connector_id) && <Button variant="outline" disabled={busy || disabled}
                    onClick={() => void perform(async () => {
                      await integrationRequest('test', { connectionId: connection.id });
                      if (connection.connector_id === M365) await m365.refresh();
                      announce(`${nameOf(connection.connector_id)} connection verified.`);
                    })}>Check connection</Button>}
                  {configurationActions}
                </>
              ) : !inlineSetup && (
                <div className="space-y-3">
                  {/* // rule-policy: technical integration-approval-copy Displays existing provider availability and guidance. */}
                  {education && definition?.availability === 'requires_approval' && <>
                    <p>{education.purpose}</p>
                    {/* // rule-policy: technical integration-approval-guidance Renders the existing provider access guidance. */}
                    <p className="text-foreground-600">{education.nextStep} Until approved access and a supported connector are available, use the provider’s own website.</p>
                  </>}
                  {/* // rule-policy: technical integration-add-label Labels the existing add action based on provider availability. */}
                  {addable ? <Button disabled={busy} onClick={() => void addConnection(definition.id)}>
                    {definition.availability === 'requires_approval' ? 'Store access details' : 'Add connection'}
                  </Button> : <Empty>No connection is available for this application.</Empty>}
                </div>
              )}
            </div>
            <div key={`${providerId}:${formRevision}`} hidden={activeTab !== (hasCredentials ? 'credentials' : 'configuration')} className="max-w-2xl space-y-3">
              {inlineSetup && <h3 className="font-heading text-lg font-bold text-foreground-950">Connect {selectedApp.name}</h3>}
              {otherRto() && isAdmin && !disabled && definition?.id === 'stripe' && <StripeConnect connectionId={connection?.id} ensureConnection={ensureConnection} busy={busy} perform={perform} />}
              {credentialsPanel}
              {!pendingApp && definition?.id === 'clicksend' && ownForm && <section className="space-y-2 border-t border-background-200 pt-3"><h3 className="font-semibold">Automatic text messages</h3>{ownForm}</section>}
            </div>
            {activeTab === 'webhooks' && <WebhooksPage state={state} connection={connection} paymentControls={stripeControls} />}
            {activeTab === 'sync-history' && <SyncHistoryPage state={state} connection={connection} />}
            {activeTab === 'logs' && <LogsPage state={state} connectorId={providerId} />}
          </> : <Empty>Select an application to view its details or add a connection.</Empty>}
        </div>
      </div>
    </Frame>
  );
}
