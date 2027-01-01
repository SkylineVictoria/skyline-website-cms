import { rtoZone } from "@/lib/brandText";
import { useDataChanged, useKept } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, EmptyState, Field, TextArea, TextInput } from "@/pages/admin/components/ui";
import { discardHeld, holdOverview, parseList, releaseHeld, saveHoldEvents, type HoldOverview } from "@/lib/testingMode";

const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: rtoZone() });

/**
 * ASM-NOTIFY-HOLD (owner 2026-12-01): assessment notifications (email and in-app) wait here, independent of testing mode. Release creates
 * the in-app notification and queues the email then (testing mode still applies); Discard sends nothing. Each decision needs a reason and
 * records who and when. The held list of event types is edited here too (* = any characters, e.g. assessment_*).
 */
export default function HeldForReview() {
  const [data, setData] = useState<HoldOverview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [events, setEvents] = useState("");
  const [reason, setReason] = useState("");
  const [eventsReason, setEventsReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const fillEvents = useKept(setEvents);
  const load = useCallback(async (live = false) => {
    setError("");
    try { const o = await holdOverview(); setData(o); fillEvents(o.holdEvents.join("\n"), live); setPicked((p) => p.filter((id) => o.held.some((h) => h.id === id))); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [fillEvents]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays
  const run = async (what: "release" | "discard" | "events") => {
    setBusy(true); setError(""); setNotice("");
    try {
      if (what === "events") { await saveHoldEvents(parseList(events), eventsReason); setEventsReason(""); setNotice("Held list saved."); }
      else if (what === "release") { const o = await releaseHeld(picked, reason); setNotice(`${o.released} released: sent now.`); setReason(""); setPicked([]); }
      else { const o = await discardHeld(picked, reason); setNotice(`${o.discarded} discarded: nothing sent.`); setReason(""); setPicked([]); }
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  if (!data) return error ? <p role="alert" className="text-sm text-red-800">{error}</p> : null;
  const all = data.held.length > 0 && picked.length === data.held.length;
  return (
    <Card>
      <div data-testid="held-for-review" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-heading text-lg font-bold text-foreground-950">Held for review</h2>
          <p className="text-sm text-foreground-600">{data.counts.held ?? 0} waiting · {data.counts.released ?? 0} released · {data.counts.discarded ?? 0} discarded</p>
        </div>
        <p className="text-sm text-foreground-700">Assessment notifications of the types below wait here, email and in-app, whether testing mode is on or off. Release sends them now; Discard sends nothing.</p>
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p> : null}
        {/* // rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value. */}
        {notice ? <p role="status" className="rounded-md border border-background-200 bg-background-100 px-3 py-2 text-sm text-foreground-800">{notice}</p> : null}
        {data.held.length === 0 ? <EmptyState icon="ri-inbox-unarchive-line" title="Nothing waiting" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="held-list">
              <thead><tr className="text-left text-foreground-600">
                <th className="py-1.5 pr-2"><input type="checkbox" aria-label="Select all" checked={all} onChange={(e) => setPicked(e.target.checked ? data.held.map((h) => h.id) : [])} /></th>
                <th className="pr-3">When</th><th className="pr-3">Type</th><th className="pr-3">To</th><th className="pr-3">Assessment</th><th>Message</th></tr></thead>
              <tbody>{data.held.map((h) => (
                <tr key={h.id} className="border-t border-background-200 align-top">
                  <td className="py-1.5 pr-2"><input type="checkbox" aria-label={`Select ${h.title}`} checked={picked.includes(h.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, h.id] : picked.filter((x) => x !== h.id))} /></td>
                  <td className="pr-3 whitespace-nowrap">{when(h.createdAt)}</td><td className="pr-3">{h.event}</td>
                  <td className="pr-3">{h.email ?? "(in-app only)"} <span className="text-foreground-500">· {h.role}</span></td>
                  <td className="pr-3">{h.assessment ?? ""}</td><td><span className="font-medium">{h.title}</span>{h.body ? <span className="block text-xs text-foreground-600">{h.body}</span> : null}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-[1fr_auto_auto] md:items-end">
          <Field label="Reason (recorded with your name)"><TextInput value={reason} onChange={(e) => setReason(e.target.value)} data-testid="held-reason" /></Field>
          <Button icon="ri-send-plane-line" disabled={busy || picked.length === 0 || reason.trim().length < 3} onClick={() => void run("release")} data-testid="held-release">Release {picked.length || ""}</Button>
          <Button variant="outline" icon="ri-delete-bin-line" disabled={busy || picked.length === 0 || reason.trim().length < 3} onClick={() => void run("discard")} data-testid="held-discard">Discard {picked.length || ""}</Button>
        </div>
        <div className="grid gap-3 border-t border-background-200 pt-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <Field label="Held types" hint="One per line; * matches anything (assessment_* holds every assessment notification). Empty = nothing held.">
            <TextArea rows={3} value={events} onChange={(e) => setEvents(e.target.value)} data-testid="held-events" />
          </Field>
          <Field label="Reason for the change"><TextInput value={eventsReason} onChange={(e) => setEventsReason(e.target.value)} /></Field>
          <Button variant="outline" icon="ri-save-line" disabled={busy || eventsReason.trim().length < 3} onClick={() => void run("events")} data-testid="held-events-save">Save held types</Button>
        </div>
        {data.decided.length ? (
          <div>
            <h3 className="text-sm font-semibold text-foreground-900">Recent decisions</h3>
            <ul className="mt-1 space-y-1 text-xs text-foreground-700">{data.decided.map((d) => (
              // rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
              <li key={d.id}>{when(d.at)} · {d.status} by {d.by ?? "?"} · {d.event} to {d.email ?? "(in-app)"} · {d.reason}</li>))}</ul>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
