import { brandText, rtoZone } from "@/lib/brandText";
import { useDataChanged, useKept } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, Card, EmptyState, Field, PageHeader, TextArea, TextInput } from "@/pages/admin/components/ui";
import { parseList, saveTestingMode, suppressedMessages, testingModeOverview, type SuppressedMessage, type TestingModeOverview } from "@/lib/testingMode";
import HeldForReview from "./HeldForReview";

const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: rtoZone() });

/**
 * COMMS-TESTING-MODE (owner, 2026-12-01), /admin/integrations/testing-mode, Admins only (the database checks again).
 * While testing mode is on, email and texts go only to the allow-list; everything else is held back and listed here. Every change needs a
 * reason and is recorded; turning it off needs "TURN OFF" typed.
 */
export default function TestingModePage() {
  const [data, setData] = useState<TestingModeOverview | null>(null);
  const [held, setHeld] = useState<SuppressedMessage[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [domains, setDomains] = useState("");
  const [emails, setEmails] = useState("");
  const [phones, setPhones] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");

  const fillDomains = useKept(setDomains), fillEmails = useKept(setEmails), fillPhones = useKept(setPhones);
  const load = useCallback(async (live = false) => {
    setError("");
    try {
      const [o, s] = await Promise.all([testingModeOverview(), suppressedMessages(100)]);
      setData(o); setHeld(s);
      fillDomains(o.allow_domains.join("\n"), live); fillEmails(o.allow_emails.join("\n"), live); fillPhones(o.allow_phones.join("\n"), live);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [fillDomains, fillEmails, fillPhones]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays

  const save = async (change: { enabled?: boolean; lists?: boolean }) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const out = await saveTestingMode({
        reason,
        ...(change.enabled !== undefined ? { enabled: change.enabled, confirm } : {}),
        ...(change.lists ? { allowDomains: parseList(domains), allowEmails: parseList(emails), allowPhones: parseList(phones) } : {}),
      });
      setNotice(change.enabled === false ? "Testing mode is off: email and texts now reach everyone." : out.suppressedNow ? `Saved. ${out.suppressedNow} waiting message(s) outside the list were held back.` : "Saved.");
      setReason(""); setConfirm("");
      window.dispatchEvent(new Event("testing-mode-changed"));
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  return (
    <div className="space-y-5" data-testid="testing-mode-page">
      <PageHeader breadcrumb="Integrations" title="Testing mode"
        description="While testing mode is on, email and texts go only to the addresses below. Everything else is held back and listed here. In-app notifications still appear."
        actions={data ? <Badge tone={data.enabled ? "warn" : "muted"}>{data.enabled ? "Testing mode ON" : "Testing mode OFF"}</Badge> : null} />
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p> : null}
      {/* // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value. */}
      {notice ? <p role="status" className="rounded-md border border-background-200 bg-background-100 px-3 py-2 text-sm text-foreground-800">{notice}</p> : null}
      {data ? (
        <>
          <Card>
            <div className="grid gap-4 md:grid-cols-3">
              {/* // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value. */}
              <Field label="Allowed domains" hint={brandText("One per line, without @. The whole domain after @ must match: slit.edu.au does not cover student.slit.edu.au.")}>
                <TextArea rows={5} value={domains} onChange={(e) => setDomains(e.target.value)} data-testid="testing-domains" />
              </Field>
              {/* // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value. */}
              <Field label="Allowed email addresses" hint="Single addresses, e.g. your test students.">
                <TextArea rows={5} value={emails} onChange={(e) => setEmails(e.target.value)} data-testid="testing-emails" />
              </Field>
              {/* // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value. */}
              <Field label="Allowed mobile numbers" hint="Australian mobiles; texts and WhatsApp go only to these.">
                <TextArea rows={5} value={phones} onChange={(e) => setPhones(e.target.value)} data-testid="testing-phones" />
              </Field>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
              {/* // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value. */}
              <Field label="Reason for the change" required>
                <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. add the test student's address" data-testid="testing-reason" />
              </Field>
              <Button icon="ri-save-line" disabled={busy || !reason.trim()} onClick={() => save({ lists: true })} data-testid="testing-save">Save the lists</Button>
            </div>
          </Card>

          <Card>
            <h2 className="font-heading text-lg font-bold text-foreground-950">{data.enabled ? "Turn testing mode off" : "Turn testing mode on"}</h2>
            {data.enabled ? (
              <div className="mt-2 space-y-3">
                <p className="text-sm text-foreground-700">Email and texts will then reach every student, consultant and contact. Type <strong>TURN OFF</strong> and give a reason.</p>
                <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                  <Field label="Type TURN OFF"><TextInput value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="testing-confirm" /></Field>
                  <Button variant="danger" icon="ri-shut-down-line" disabled={busy || confirm !== "TURN OFF" || !reason.trim()} onClick={() => save({ enabled: false })} data-testid="testing-off">Turn off</Button>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <p className="text-sm text-foreground-700">Waiting messages outside the list are held back as soon as it is on. Give a reason above.</p>
                <Button icon="ri-shield-check-line" disabled={busy || !reason.trim()} onClick={() => save({ enabled: true })} data-testid="testing-on">Turn on</Button>
              </div>
            )}
          </Card>

          <HeldForReview />
          <Card>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-heading text-lg font-bold text-foreground-950">Held back</h2>
              {/* // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value. */}
              <p className="text-sm text-foreground-600">{data.suppressedTotal} in total, {data.suppressedLast7Days} in the last 7 days (latest 100 shown)</p>
            </div>
            {held.length === 0 ? <EmptyState icon="ri-mail-check-line" title="Nothing held back" /> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm" data-testid="testing-held">
                  <thead><tr className="text-left text-foreground-600"><th className="py-1.5 pr-3">When</th><th className="pr-3">Channel</th><th className="pr-3">To</th><th className="pr-3">What</th><th>Subject</th></tr></thead>
                  <tbody>{held.map((m) => (
                    <tr key={m.id} className="border-t border-background-200"><td className="py-1.5 pr-3 whitespace-nowrap">{when(m.created_at)}</td><td className="pr-3">{m.channel}</td>
                      <td className="pr-3">{m.address}</td><td className="pr-3">{m.source}</td><td>{m.subject}</td></tr>))}</tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-heading text-lg font-bold text-foreground-950">Changes</h2>
            <ul className="mt-2 space-y-1.5 text-sm">
              {data.audit.map((a) => (
                <li key={a.id} className="text-foreground-700"><span className="text-foreground-500">{when(a.changed_at)}</span> · {a.actor_name ?? "system"} · {a.after?.enabled ? "ON" : "OFF"}{a.reason ? ` · ${a.reason}` : ""}</li>
              ))}
            </ul>
          </Card>
        </>
      ) : !error ? <LoadingState variant="panel" label="Loading testing mode" /> : null}
    </div>
  );
}
