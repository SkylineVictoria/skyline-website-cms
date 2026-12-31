import { useCallback, useEffect, useState } from 'react';
import LoadingState from '@/components/ui/LoadingState';
import SearchableSelect from '@/components/ui/SearchableSelect';
import { useDataChanged } from '@/lib/liveData';
import { Button, ConfirmDialog } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import { integrationRequest } from './api';
import { leaveFor, OWN_SERVICE } from './ownServices';
import { date, inputClass } from './state';

/**
 * MULTI-TENANT phase 5: an organisation's own outside services. SLIT's are kept on the server, so SLIT never sees these forms. A value typed here goes
 * straight to the vault and never comes back; only whether it is saved is shown. A service that is not filled in stays off and never uses another organisation's.
 */
type Setting = { name: string; service: string; label: string; secret: boolean; saved: boolean; updatedAt: string | null };
type Perform = (operation: () => Promise<void>) => Promise<void>;
type Common = { busy: boolean; perform: Perform; onNotice: (text: string) => void };

const CHOICES: Record<string, { value: string; label: string }[]> = {
  EF_USI_ENVIRONMENT: [{ value: 'test', label: 'Test' }, { value: 'production', label: 'Live' }],
  EF_DOCUMENT_EXTRACTION_PROVIDER: [{ value: 'openai', label: 'OpenAI' }, { value: 'azure', label: 'Azure' }],
};

export function OwnServiceForm({ provider, busy, perform, onNotice, onDraftChange, skipApp }: Common & { provider: string; onDraftChange: (dirty: boolean) => void; skipApp?: boolean }) {
  const own = OWN_SERVICE[provider];
  const [rows, setRows] = useState<Setting[] | null>(null);
  const [problem, setProblem] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<Setting | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rto_service_settings');
    if (error) { setProblem(error.message); return; }
    setProblem('');
    setRows((data as { settings: Setting[] }).settings);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!own) return null;
  if (problem) return <p role="alert" className="text-sm">{problem} <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button></p>;
  if (!rows) return <LoadingState variant="panel" label="Loading your settings" />;
  const shown = rows.filter(row => row.service === own.service && (!own.names || own.names.test(row.name)) && !(skipApp && /365_(TENANT_ID|CLIENT_ID|CLIENT_SECRET)$/.test(row.name)));
  const typed = shown.filter(row => values[row.name]?.trim());
  const save = async (row: Setting, value: string) => {
    const { error } = await supabase.rpc('rto_service_setting_save', { p_name: row.name, p_value: value });
    if (error) throw new Error(`${row.label}: ${error.message}`);
  };
  return (
    <form className="space-y-4" data-testid={`own-service-${provider}`} onSubmit={event => {
      event.preventDefault();
      void perform(async () => {
        try {
          for (const row of typed) {
            await save(row, values[row.name].trim());
            setValues(current => ({ ...current, [row.name]: '' }));
          }
          onDraftChange(false);
          onNotice('Saved for your organisation.');
        } finally { await load(); }
      });
    }}>
      <p className="text-sm text-foreground-600">{own.about}</p>
      {shown.map(row => (
        <div key={row.name} className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <label htmlFor={row.name} className="font-medium">{row.label}</label>
            <span className="flex items-center gap-2 text-xs text-foreground-600">
              {row.saved ? `Saved ${date(row.updatedAt)}` : 'Not saved'}
              {row.saved && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(row)}>Remove</Button>}
            </span>
          </div>
          {CHOICES[row.name] ? (
            <SearchableSelect id={row.name} className={inputClass} value={values[row.name] ?? ''} onChange={event => { const { value } = event.target; setValues(current => ({ ...current, [row.name]: value })); onDraftChange(true); }}>
              <option value="">{row.saved ? 'Keep the saved choice' : 'Choose'}</option>
              {CHOICES[row.name].map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
            </SearchableSelect>
          ) : (
            <input id={row.name} className={inputClass} type={row.secret ? 'password' : 'text'} autoComplete={row.secret ? 'new-password' : 'off'} maxLength={20000}
              placeholder={row.saved ? 'Saved. Type to replace it' : ''} value={values[row.name] ?? ''}
              onChange={event => { const { value } = event.target; setValues(current => ({ ...current, [row.name]: value })); onDraftChange(true); }} />
          )}
        </div>
      ))}
      <Button type="submit" disabled={busy || !typed.length}>Save</Button>
      <ConfirmDialog open={!!removing} title={`Remove ${removing?.label ?? ''}?`} confirmLabel="Remove" message="The saved value is deleted. What needs it stops until a new one is saved."
        onCancel={() => setRemoving(null)} onConfirm={() => {
          const row = removing;
          setRemoving(null);
          if (row) void perform(async () => { await save(row, ''); await load(); onNotice(`${row.label} removed.`); });
        }} />
    </form>
  );
}

type MicrosoftState = { ready: boolean; redirect: string; organisation: string | null; confirmed: boolean; at: string | null };
export function MicrosoftConnect({ connectionId, ensureConnection, busy, perform, onNotice }: Common & { connectionId?: string; ensureConnection: () => Promise<string> }) {
  const [state, setState] = useState<MicrosoftState | null>(null);
  const [removing, setRemoving] = useState(false);
  const load = useCallback(async () => {
    if (!connectionId) { setState(null); return; }
    try { setState(await integrationRequest<MicrosoftState>('microsoft_state', { connectionId })); } catch { setState(null); }
  }, [connectionId]);
  useEffect(() => { void load(); }, [load]);
  const connected = state?.confirmed === true;
  return (
    <section className="space-y-3 rounded-md border border-background-200 p-3" data-testid="microsoft-connect">
      <h3 className="font-semibold">Connect your Microsoft 365</h3>
      {connected ? <p className="text-sm">Connected to your Microsoft organisation {state.organisation}, {date(state.at)}.</p> : (
        <ol className="list-decimal space-y-1 ps-5 text-sm text-foreground-700">
          <li>Sign in with an administrator account of your Microsoft 365.</li>
          <li>Approve the app for your organisation.</li>
          <li>You come back here and the connection is checked.</li>
        </ol>
      )}
      {state && !state.ready && !connected && <p role="status" className="text-sm text-amber-900">Not available yet: the platform administrator has to register the app with Microsoft first. You can also use an app of your own below.</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || (!!state && !state.ready)} onClick={() => void perform(async () => {
          const id = await ensureConnection();
          const next = await integrationRequest<{ url: string; state: string; verifier: string }>('microsoft_start', { connectionId: id });
          leaveFor(next.url, { connectionId: id, state: next.state, verifier: next.verifier, microsoft: 'sign-in' });
        })}>{connected ? 'Connect again' : 'Connect Microsoft 365'}</Button>
        {connected && <Button variant="outline" disabled={busy} onClick={() => setRemoving(true)}>Disconnect</Button>}
      </div>
      <ConfirmDialog open={removing} title="Disconnect Microsoft 365?" confirmLabel="Disconnect" message="Mailboxes, groups and backups stop working here. Nothing is deleted in Microsoft 365."
        onCancel={() => setRemoving(false)} onConfirm={() => {
          setRemoving(false);
          void perform(async () => { await integrationRequest('microsoft_disconnect', { connectionId }); await load(); onNotice('Microsoft 365 disconnected.'); });
        }} />
    </section>
  );
}

/** Stripe Connect: students pay straight into the organisation's own Stripe account; Skyline takes no fee and never holds the money. */
export function StripeConnect({ connectionId, ensureConnection, busy, perform }: Pick<Common, 'busy' | 'perform'> & { connectionId?: string; ensureConnection: () => Promise<string> }) {
  const [setup, setSetup] = useState<{ configured: boolean; authorized: boolean } | null>(null);
  useEffect(() => {
    if (!connectionId) { setSetup(null); return; }
    let live = true;
    void integrationRequest<{ configured: boolean; authorized: boolean }>('oauth_setup', { connectionId }).then(result => { if (live) setSetup(result); }, () => undefined);
    return () => { live = false; };
  }, [connectionId, busy]);
  return (
    <section className="space-y-3 rounded-md border border-background-200 p-3" data-testid="stripe-connect">
      <h3 className="font-semibold">Connect your Stripe account</h3>
      <p className="text-sm text-foreground-700">{setup?.authorized ? 'Your Stripe account is connected. Students pay straight into it.' : 'Sign in to Stripe and students pay straight into your own account.'}</p>
      {setup && !setup.configured && <p role="status" className="text-sm text-amber-900">Not available yet: the platform administrator has to register the platform with Stripe first. You can save an API key of your own account below.</p>}
      <Button disabled={busy || (!!setup && !setup.configured)} onClick={() => void perform(async () => {
        const id = await ensureConnection();
        const next = await integrationRequest<{ url: string; state: string; verifier?: string }>('oauth_start', { connectionId: id });
        leaveFor(next.url, { connectionId: id, state: next.state, verifier: next.verifier });
      })}>{setup?.authorized ? 'Connect again' : 'Connect with Stripe'}</Button>
    </section>
  );
}
