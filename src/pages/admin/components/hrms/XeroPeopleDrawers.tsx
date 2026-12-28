// XERO-EMPLOYEE-EXCHANGE (owner 2026-12-28): the three drawers of Staff > Xero export: take what is missing from Xero, add people to Xero, and update one person in Xero.
// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): screens only; who may do what and what is sent is decided on the server (fixedRules.ts).
import { useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import { ALERT, Badge, HEAD, LINK, NOTICE } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import { showName } from "@/lib/personName";
import { xeroCall, xeroFill, xeroMap, type XeroAddResult, type XeroFillPick, type XeroFillResult, type XeroPerson } from "@/lib/hrmsApi";
import { TfnInput } from "./TaxFields";
import { tfnProblem } from "../../../../../supabase/functions/_shared/validation/tfn";
import { PAY_WARNING, detailText, neededText, sentLines } from "./xeroText";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const TICK = "mt-0.5 h-4 w-4 shrink-0 accent-primary-500";

/** Asked before anything is sent to Xero's demo company. */
export function DemoTick({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return <label className={`flex items-start gap-2 ${NOTICE}`} data-testid="xero-demo"><input type="checkbox" className={TICK} checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid="xero-demo-tick" />
    <span><b>Demo Company: do not send real staff details.</b> I am sending test details only.</span></label>;
}

/** Xero to Skyline: blanks are ticked, a value that differs is taken only when the admin picks Xero's. */
export function XeroFillDrawer({ people, only, onClose, onDone }: { people: XeroPerson[]; /** Just these details. */ only?: string[]; onClose: () => void; onDone: (text: string) => void }) {
  const lines = people.map((p) => ({ person: p, items: p.compare.filter((c) => c.fill && c.there && c.state !== "same" && (!only || only.includes(c.field))) })).filter((l) => l.items.length);
  const [take, setTake] = useState<Record<string, boolean>>(() => Object.fromEntries(lines.flatMap((l) => l.items.filter((c) => c.state === "missing_here").map((c) => [`${l.person.profileId}.${c.field}`, true]))));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [left, setLeft] = useState<XeroFillResult["results"]>([]);
  const rows: XeroFillPick[] = lines.map((l) => ({ profileId: l.person.profileId, fields: l.items.filter((c) => take[`${l.person.profileId}.${c.field}`]).map((c) => (c.state === "different" ? { field: c.field, replace: true, here: c.here, there: c.there } : { field: c.field, there: c.there })) })).filter((r) => r.fields.length);
  const count = rows.reduce((n, r) => n + r.fields.length, 0);
  const all = (on: boolean) => setTake(Object.fromEntries(lines.flatMap((l) => l.items.map((c) => [`${l.person.profileId}.${c.field}`, on && c.state === "missing_here"]))));
  const save = async () => {
    setBusy(true); setError("");
    try {
      const { results } = await xeroFill(rows);
      const filled = results.reduce((n, r) => n + r.filled.length, 0), rest = results.filter((r) => r.left.length), text = `${filled} detail${filled === 1 ? "" : "s"} taken from Xero.`;
      if (rest.length) { setLeft(rest); setTake({}); } else onDone(text);
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return <HrDrawer title="Fill missing details" subtitle="From Xero to Skyline" onClose={onClose} busy={busy} testId="xero-fill"
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Close</Button><Button disabled={busy || !count} onClick={() => void save()} data-testid="xero-fill-save">{busy ? "Saving…" : count ? `Take ${count} detail${count === 1 ? "" : "s"}` : "Tick what to take"}</Button></>}>
    <div className="space-y-5">
      <p className="text-sm text-foreground-700">Blanks are ticked. Where both sides have a value, Skyline keeps its own unless you choose Xero's. Bank and tax details are compared, never taken from Xero. Super is never read.</p>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {left.length ? <div role="alert" className={ALERT} data-testid="xero-fill-left"><p className="font-semibold">Not taken:</p><ul className="mt-1 space-y-1">{left.flatMap((r) => r.left.map((x) => <li key={`${r.profileId}.${x.label}`}>{showName(r.name)}, {x.label.toLowerCase()}: {x.reason}</li>))}</ul></div> : null}
      {lines.length > 1 ? <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => all(true)}>Tick every blank</Button><Button size="sm" variant="outline" onClick={() => all(false)}>Untick all</Button></div> : null}
      {lines.map(({ person, items }) => <section key={person.profileId} data-testid={`xero-fill-${person.profileId}`}>
        <h3 className={HEAD}>{showName(person.name)} <span className="font-normal text-foreground-600">{person.email}</span></h3>
        <ul className="mt-2 divide-y divide-background-200 border-y border-background-200">{items.map((c) => { const key = `${person.profileId}.${c.field}`, on = !!take[key];
          return <li key={c.field} className="py-2.5 text-sm" data-testid={`xero-fill-${c.field}`}>
            {c.state === "missing_here"
              ? <label className="flex items-start gap-2"><input type="checkbox" className={TICK} checked={on} onChange={(e) => setTake({ ...take, [key]: e.target.checked })} /><span className="min-w-0 break-words"><span className="font-medium">{c.label}</span>: {detailText(c.field, c.there)}</span></label>
              : <fieldset><legend className="font-medium">{c.label}</legend><div className="mt-1 grid gap-1 sm:grid-cols-2">
                <label className="flex items-start gap-2"><input type="radio" name={key} className={TICK} checked={!on} onChange={() => setTake({ ...take, [key]: false })} /><span className="min-w-0 break-words"><span className="block text-xs text-foreground-600">Keep Skyline</span>{detailText(c.field, c.here)}</span></label>
                <label className="flex items-start gap-2"><input type="radio" name={key} className={TICK} checked={on} onChange={() => setTake({ ...take, [key]: true })} /><span className="min-w-0 break-words"><span className="block text-xs text-foreground-600">Use Xero</span>{detailText(c.field, c.there)}</span></label></div></fieldset>}
          </li>; })}</ul></section>)}
      {!lines.length ? <p className="text-sm text-foreground-600" data-testid="xero-fill-none">Nothing is missing.</p> : null}
    </div></HrDrawer>;
}

const DONE = ["added", "matched"];
/** Skyline to Xero: exactly what is sent; somebody with missing details is skipped. */
export function XeroAddDrawer({ people, demo, calendarName, blocked, onClose, onComplete }: { people: XeroPerson[]; demo: boolean; calendarName: string | null; /** Why nothing can be sent now. */ blocked: string; onClose: () => void; /** Opens the drawer that asks for what is missing. */ onComplete: (profileId: string) => void }) {
  const [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [results, setResults] = useState<Record<string, XeroAddResult>>({});
  const ready = people.filter((p) => p.status === "add" && !p.adding && !DONE.includes(results[p.profileId]?.outcome ?? ""));
  // rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
  const noItem = people.some((p) => p.status === "add" && p.details && !p.details.ordinaryRateId);
  const why = blocked || (!calendarName ? "Choose the payroll calendar first." : noItem ? "Choose the pay item for ordinary hours first." : demo && !ok ? "Tick the Demo Company box first." : "");
  const send = async () => {
    setBusy(true); setError("");
    try { const r = await xeroCall<{ results: XeroAddResult[] }>({ action: "add", profileIds: ready.slice(0, 20).map((p) => p.profileId), confirmDemo: ok }); setResults((old) => ({ ...old, ...Object.fromEntries(r.results.map((x) => [x.profileId, x])) })); }
    catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const use = async (profileId: string, id: string) => {
    setBusy(true); setError("");
    try { await xeroMap(profileId, id); setResults((old) => ({ ...old, [profileId]: { ...old[profileId], profileId, name: "", outcome: "matched", reason: "Matched to the employee who is already in Xero." } })); }
    catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return <HrDrawer title="Add to Xero" subtitle="This is exactly what is sent" onClose={onClose} busy={busy} testId="xero-add"
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>{ready.length ? <Button disabled={busy || !!why} title={why} onClick={() => void send()} data-testid="xero-add-send">{busy ? "Adding…" : `Add ${Math.min(ready.length, 20)} to Xero`}</Button> : null}</>}>
    <div className="space-y-5">
      <p className={NOTICE}>Payroll completes super in Xero and checks the income type. A tax file number is typed one person at a time: press Complete details. Skyline does not keep it.</p>
      {ready.length > 20 ? <p className="text-sm text-foreground-700">Twenty people are added at a time. Press the button again for the rest.</p> : null}
      {ready.length && demo ? <DemoTick checked={ok} onChange={setOk} /> : null}
      {ready.length && why ? <p className="text-sm text-foreground-700" data-testid="xero-add-why">{why}</p> : null}
      {error ? <p role="alert" className={ALERT} data-testid="xero-add-error">{error}</p> : null}
      {people.map((p) => { const r = results[p.profileId], done = r && DONE.includes(r.outcome);
        return <section key={p.profileId} className="border-t border-background-200 pt-3" data-testid={`xero-add-${p.profileId}`}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className={HEAD}>{showName(p.name)}</h3>
            {r ? <Badge tone={done ? "success" : "primary"}>{done ? (r.outcome === "added" ? "Added" : "Matched") : "Not added"}</Badge> : p.adding ? <Badge tone="warn">Being added</Badge> : p.missing.length ? <Badge tone="primary">Skipped</Badge> : null}</div>
          {r ? <p className="mt-1 text-sm text-foreground-800" data-testid="xero-add-result">{r.reason}</p> : p.adding ? <p className="mt-1 text-sm text-foreground-800">Read from Xero in two minutes to see the result.</p> : null}
          {(r?.candidates ?? []).map((c) => <p key={c.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span>{c.name}{c.email ? ` · ${c.email}` : ""}</span><Button size="sm" variant="outline" disabled={busy} onClick={() => void use(p.profileId, c.id)}>Use this match</Button></p>)}
          {p.missing.length && !done ? <p className="mt-1 text-sm text-foreground-800">Still needed: {neededText(p.missing)}. <button type="button" className={LINK} disabled={busy} onClick={() => onComplete(p.profileId)}>Complete details</button></p> : null}
          {!done && p.details ? <dl className="mt-2 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">{[...sentLines(p.details), ["Payroll calendar", calendarName ?? ""]].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-foreground-600">{label}</dt><dd className="break-words">{value || "—"}</dd></div>)}</dl> : null}
        </section>; })}
    </div></HrDrawer>;
}

/** A matched person whose details here differ: the admin ticks what Xero should get. */
// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
export function XeroUpdateDrawer({ person, only, demo, blocked, onClose, onDone, onFill }: { person: XeroPerson; /** Ticked at the start (the others can be ticked too). */ only?: string[]; demo: boolean; blocked: string; onClose: () => void; onDone: (text: string) => void; onFill?: () => void }) {
  // XERO-BANK-TAX: a tax file number that Xero did not take is typed again; Skyline has no copy
  const tfnRow = person.compare.find((c) => c.field === "tfn"), askTfn = !!tfnRow && !tfnRow.send && (tfnRow.state === "different" || !!person.pending?.fields.includes("tfn")), [tfn, setTfn] = useState(""), tfnBad = tfn ? tfnProblem(tfn) : "";
  const items = person.compare.filter((c) => c.here && (c.state === "different" || c.state === "missing_there") && !(askTfn && c.field === "tfn"));
  const [pick, setPick] = useState<string[]>(() => items.filter((c) => c.send && (!only || only.includes(c.field))).map((c) => c.field)), [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const going = items.filter((c) => c.send && pick.includes(c.field));
  const why = blocked || (!going.length && !tfn ? (askTfn && !items.length ? "Type the tax file number." : "Tick what to update.") : tfnBad ? "Check the tax file number." : demo && !ok ? "Tick the Demo Company box first." : "");
  const send = async () => {
    setBusy(true); setError("");
    try { await xeroCall({ action: "update", profileId: person.profileId, fields: [...going.map((c) => c.field), ...(tfn ? ["tfn"] : [])], seen: Object.fromEntries(going.map((c) => [c.field, c.there])), confirmDemo: ok, ...(tfn ? { taxFileNumber: tfn } : {}) }); onDone(`${showName(person.name)} is updated in Xero.`); }
    catch (e) { setError(messageOf(e)); } finally { setTfn(""); setBusy(false); }
  };
  return <HrDrawer title="Update in Xero" subtitle={showName(person.name)} onClose={onClose} busy={busy} testId="xero-update"
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy || !!why} title={why} onClick={() => void send()} data-testid="xero-update-send">{busy ? "Updating…" : person.pending ? "Retry" : "Update in Xero"}</Button></>}>
    <div className="space-y-4">
      <p className="text-sm text-foreground-700">Tick what Xero should take from Skyline. Nothing else changes in Xero.</p>
      {demo ? <DemoTick checked={ok} onChange={setOk} /> : null}
      {error ? <p role="alert" className={ALERT} data-testid="xero-update-error"><b>Not updated in Xero yet.</b> {error}</p>
        : person.pending && !person.pending.sending ? <p className={ALERT} data-testid="xero-update-pending"><b>Not updated in Xero yet.</b> {person.pending.reason}</p> : null}
      {going.some((c) => c.field === "pay") ? <p className={NOTICE} data-testid="xero-pay-warning">{PAY_WARNING}</p> : null}
      {askTfn ? <TfnInput value={tfn} onChange={setTfn} disabled={busy} problem={tfnBad} label="Tax file number (type it again)" /> : null}
      <ul className="divide-y divide-background-200 border-y border-background-200">{items.map((c) => <li key={c.field} className="py-2.5 text-sm" data-testid={`xero-update-${c.field}`}><label className={`flex items-start gap-2 ${c.send ? "" : "text-foreground-600"}`}>
        <input type="checkbox" className={TICK} disabled={busy || !c.send} checked={c.send && pick.includes(c.field)} onChange={(e) => setPick(e.target.checked ? [...pick, c.field] : pick.filter((f) => f !== c.field))} />
        <span className="min-w-0 flex-1"><span className="font-medium">{c.label}</span><span className="mt-1 grid gap-1 sm:grid-cols-2"><span className="break-words"><span className="block text-xs text-foreground-600">Skyline</span>{detailText(c.field, c.here)}</span>
          <span className="break-words"><span className="block text-xs text-foreground-600">Xero now</span>{detailText(c.field, c.there) || "Blank"}</span></span>{c.note ? <span className="mt-1 block text-xs" data-testid={`xero-update-note-${c.field}`}>{c.note}.</span> : null}</span></label></li>)}</ul>
      {onFill && person.compare.some((c) => c.fill && c.there && c.state !== "same") ? <button type="button" className={`${LINK} text-sm`} onClick={onFill} data-testid="xero-update-fill">Take Xero's values into Skyline instead</button> : null}
    </div></HrDrawer>;
}
