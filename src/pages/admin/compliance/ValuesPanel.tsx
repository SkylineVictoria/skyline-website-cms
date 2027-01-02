/**
 * COMPLIANCE-VALUES / COMPLIANCE-VALUES-TABLE (owner 2026-12-31): Compliance › Rules › "Values you can change". A table: what each value
 * sets, the regulator's default, the college's value, what the law allows, the policies that depend on it, and Edit / Delete. A policy
 * opens its record in Compliance › Policies. Edit and Delete open in a drawer (?open=value:<key> / value-delete:<key>). Admin only.
 */
// rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps; the database checks who may change a value and the legal limit (fixed rules COMPLIANCE-VALUES); no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { isDefault, limitText, valueProblem, valueText, type ComplianceValue, type ValuePolicy, type ValuesList } from "@/lib/complianceValues";
import { complianceValuesList, linkValuePolicy, removeComplianceValue, resetComplianceValue, restoreComplianceValue, setComplianceValue } from "@/lib/complianceValuesApi";

const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
const danger = `${btn} border border-red-300 bg-white text-red-800 hover:bg-red-50 disabled:border-background-200 disabled:text-foreground-400`;
// rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
const small = "min-h-[36px] rounded-lg px-3 text-sm font-semibold disabled:cursor-not-allowed";

function Chip({ v }: { v: ComplianceValue }) {
  return v.needs_verification
    ? <span className="inline-block whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">To verify</span>
    : <span className="inline-block whitespace-nowrap rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">Verified</span>;
}

export default function ValuesPanel({ readOnly, open, onOpen, onClose }: { readOnly: boolean; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [list, setList] = useState<ValuesList | null>(null);
  const [error, setError] = useState("");
  const [, setParams] = useSearchParams();
  const load = useCallback(async () => {
    try { setList(await complianceValuesList()); setError(""); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const rows = list?.values.filter((v) => !v.removed_at) ?? [];
  const removed = list?.values.filter((v) => v.removed_at) ?? [];
  const find = (prefix: string) => (open?.startsWith(prefix) ? list?.values.find((r) => r.key === open.slice(prefix.length)) ?? null : null);
  const editing = find("value:"), deleting = find("value-delete:");
  const canChange = Boolean(list?.admin) && !readOnly;
  const why = !list?.admin ? "Only an Admin changes these values." : readOnly ? "Switch view is read-only." : "";
  // the policy's own record, in Compliance › Policies (same screen, its drawer)
  // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
  const openPolicy = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "policies"); n.set("open", `policy:${id}`); return n; });
  const policies = (v: ComplianceValue) => v.policies.length
    // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
    ? <ul className="flex flex-wrap gap-1">{v.policies.map((p) => <li key={p.id}>{p.studio
      ? <Link to={`/admin/studio?open=${p.id}`} title="Open this policy in Document Studio" className="inline-block rounded-full border border-primary-200 bg-white px-2.5 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-50" data-testid={`value-studio-policy-${v.key}`}>{p.title}</Link>
      // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
      : <button type="button" onClick={() => openPolicy(p.id)} title="Open this policy" className="rounded-full border border-primary-200 bg-primary-50 px-2.5 py-1 text-left text-xs font-semibold text-primary-800 hover:bg-primary-100" data-testid={`value-policy-${v.key}`}>{p.title}{p.retired ? " (retired)" : ""}</button>}</li>)}</ul>
    : <span className="text-xs text-foreground-500">None linked</span>;

  return (
    <div data-testid="values-panel">
      <h3 className="mb-1 font-heading text-base font-semibold text-foreground-950">Values you can change</h3>
      {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
      <p className="mb-2 text-sm text-foreground-700">The times and limits the compliance checks use. Each starts at the regulator&apos;s default. An Admin can make a value stricter, never looser than the law. Press a policy to open it. A value marked To verify has not yet been checked against the current law by someone at the college.</p>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="values-error">{error}</p> : null}
      {!list && !error ? <p className="text-sm text-foreground-600">Loading the values…</p> : null}
      {list ? <>
        <ul className="space-y-2 md:hidden" data-testid="values-cards">{rows.map((v) => (
          <li key={v.key} className="rounded-xl border border-background-200 bg-white p-3">
            <span className="flex items-center justify-between gap-2"><b className="text-sm text-foreground-950">{v.label}</b><Chip v={v} /></span>
            <span className="mt-1 block text-sm text-foreground-900">{valueText(v, v.value)}{isDefault(v) ? "" : ` (default ${valueText(v, v.default_value)})`}</span>
            {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
            <span className="mt-1 block text-xs text-foreground-500">{limitText(v) || "The college's own value"}</span>
            <div className="mt-2">{policies(v)}</div>
            <div className="mt-2 flex gap-2">
              <button type="button" className={`${small} border border-background-300 bg-white`} onClick={() => onOpen(`value:${v.key}`)}>{canChange ? "Edit" : "Open"}</button>
              <button type="button" className={`${small} border border-red-300 bg-white text-red-800 disabled:border-background-200 disabled:text-foreground-400`} disabled={!canChange || Boolean(v.remove_block)} title={!canChange ? why : v.remove_block ?? ""} onClick={() => onOpen(`value-delete:${v.key}`)}>Delete</button>
            </div>
            {canChange && v.remove_block ? <span className="mt-1 block text-xs text-foreground-500">{v.remove_block}</span> : null}
          </li>))}</ul>
        <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block">
          <table className="min-w-full text-sm" data-testid="values-table">
            <thead className="bg-background-100 text-left text-xs font-semibold text-foreground-600"><tr>
              {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
              <th className="px-3 py-2">Area</th><th className="px-3 py-2">Value</th><th className="px-3 py-2">Regulator&apos;s default</th><th className="px-3 py-2">Your value</th><th className="px-3 py-2">What the law allows</th><th className="px-3 py-2">Policies that depend on it</th><th className="px-3 py-2">Checked</th><th className="px-3 py-2">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-background-100">{rows.map((v) => (
              <tr key={v.key} className="align-top" data-testid={`value-row-${v.key}`}>
                <td className="px-3 py-2 text-foreground-700">{v.area}</td>
                <td className="px-3 py-2 font-medium text-foreground-950">{v.label}<span className="block text-xs font-normal text-foreground-500">{v.unit}</span>
                  <span className="block text-xs font-normal text-foreground-500">{v.source_url ? <a className="text-primary-700 underline" href={v.source_url} target="_blank" rel="noreferrer">{v.source}</a> : v.source}</span>
                  {v.used_by ? <span className="mt-1 block text-xs font-normal text-foreground-600" data-testid={`value-used-${v.key}`}>Used by: {v.used_by}</span>
                    : <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" data-testid={`value-unused-${v.key}`}>Not used by any check yet</span>}</td>
                <td className="px-3 py-2 whitespace-nowrap">{valueText(v, v.default_value)}</td>
                <td className="px-3 py-2 whitespace-nowrap font-semibold" data-testid={`value-now-${v.key}`}>{valueText(v, v.value)}{isDefault(v) ? null : <span className="block text-xs font-normal text-sky-800">Changed</span>}</td>
                <td className="px-3 py-2 text-foreground-700">{limitText(v) || "The college's own value"}</td>
                <td className="px-3 py-2" data-testid={`value-policies-${v.key}`}>{policies(v)}</td>
                <td className="px-3 py-2"><Chip v={v} /></td>
                <td className="px-3 py-2"><div className="flex gap-2">
                  <button type="button" className={`${small} border border-background-300 bg-white text-foreground-900`} onClick={() => onOpen(`value:${v.key}`)} data-testid={`value-open-${v.key}`}>{canChange ? "Edit" : "Open"}</button>
                  <button type="button" className={`${small} border border-red-300 bg-white text-red-800 hover:bg-red-50 disabled:border-background-200 disabled:text-foreground-400`} disabled={!canChange || Boolean(v.remove_block)} title={!canChange ? why : v.remove_block ?? ""} onClick={() => onOpen(`value-delete:${v.key}`)} data-testid={`value-delete-${v.key}`}>Delete</button></div>
                  {canChange && v.remove_block ? <span className="mt-1 block max-w-[220px] text-xs text-foreground-500" data-testid={`value-delete-why-${v.key}`}>{v.remove_block}</span> : null}</td>
              </tr>))}</tbody>
          </table>
        </div>
        {removed.length ? <div className="mt-3 rounded-xl border border-background-200 bg-background-50 p-3" data-testid="values-removed">
          <h4 className="text-sm font-semibold text-foreground-900">Removed values ({removed.length})</h4>
          {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
          <p className="text-xs text-foreground-600">A removed value is kept. The check that used it works on the regulator&apos;s default until the value is put back.</p>
          <ul className="mt-2 space-y-1">{removed.map((v) => <li key={v.key} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{v.label} <span className="text-foreground-500">(was {valueText(v, v.value)})</span></span>
            <RestoreButton v={v} canChange={canChange} why={why} onDone={load} /></li>)}</ul>
        </div> : null}
      </> : null}
      {editing && !editing.removed_at ? <ValueDrawer key={editing.key} v={editing} all={list?.policies ?? []} canChange={canChange} why={why} onClose={onClose} onSaved={load} onPolicy={openPolicy} /> : null}
      {deleting && !deleting.removed_at ? <DeleteDrawer key={deleting.key} v={deleting} canChange={canChange} why={why} onClose={onClose} onDone={load} /> : null}
    </div>
  );
}

function RestoreButton({ v, canChange, why, onDone }: { v: ComplianceValue; canChange: boolean; why: string; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <span className="flex items-center gap-2">{error ? <span role="alert" className="text-xs text-red-700">{error}</span> : null}
    <button type="button" className={`${small} border border-background-300 bg-white`} disabled={!canChange || busy} title={canChange ? "" : why} data-testid={`value-restore-${v.key}`}
      onClick={() => { setBusy(true); setError(""); void restoreComplianceValue(v.key).then(onDone, (e: unknown) => setError((e as Error).message)).finally(() => setBusy(false)); }}>{busy ? "Putting it back…" : "Put back"}</button></span>;
}

function DeleteDrawer({ v, canChange, why, onClose, onDone }: { v: ComplianceValue; canChange: boolean; why: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const blocked = !canChange ? why : v.remove_block ?? "";
  return (
    <Drawer title={`Delete “${v.label}”`} onClose={onClose} width="narrow" testId="value-delete-drawer">
      <div className="space-y-3 text-sm">
        {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
        <p className="text-foreground-800">Your value is <b>{valueText(v, v.value)}</b>. After deleting it, the check that uses it works on the regulator&apos;s default ({valueText(v, v.default_value)}).</p>
        <p className="text-foreground-700">The value is kept under Removed values and can be put back at any time. No record of a student or a case changes.</p>
        {blocked ? <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-900" data-testid="value-delete-blocked">{blocked}</p> : null}
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-red-700" data-testid="value-delete-error">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={danger} disabled={Boolean(blocked) || busy} title={blocked} data-testid="value-delete-confirm"
            onClick={() => { setBusy(true); setError(""); void removeComplianceValue(v.key).then(async () => { await onDone(); onClose(); }, (e: unknown) => setError((e as Error).message)).finally(() => setBusy(false)); }}>{busy ? "Deleting…" : "Delete this value"}</button>
          <button type="button" className={secondary} onClick={onClose}>Keep it</button>
        </div>
      </div>
    </Drawer>
  );
}

function ValueDrawer({ v, all, canChange, why, onClose, onSaved, onPolicy }: { v: ComplianceValue; all: ValuePolicy[]; canChange: boolean; why: string; onClose: () => void; onSaved: () => Promise<void>; onPolicy: (id: string) => void }) {
  const [typed, setTyped] = useState(v.value_type === "boolean" ? "" : String(v.value ?? ""));
  const [flag, setFlag] = useState(Boolean(v.value));
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [done, setDone] = useState("");
  const problem = valueProblem(v, typed);
  const next: unknown = v.value_type === "boolean" ? flag : v.value_type === "text" ? typed.trim() : Number(typed);
  const same = JSON.stringify(next) === JSON.stringify(v.value);
  const free = all.filter((p) => !v.policies.some((x) => x.id === p.id));
  const run = async (what: string, f: () => Promise<void>, said: string) => {
    setBusy(what); setError(""); setDone("");
    try { await f(); await onSaved(); setDone(said); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };
  return (
    <Drawer title={v.label} onClose={onClose} testId="value-drawer">
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <dt className="text-foreground-600">Regulator&apos;s default</dt><dd className="font-semibold text-foreground-950" data-testid="value-default">{valueText(v, v.default_value)}</dd>
          <dt className="text-foreground-600">Your value</dt><dd className="font-semibold text-foreground-950" data-testid="value-current">{valueText(v, v.value)}</dd>
          <dt className="text-foreground-600">What the law allows</dt><dd>{limitText(v) || "The college's own value: the law sets no number."}</dd>
          <dt className="text-foreground-600">Source</dt><dd>{v.source_url ? <a className="text-primary-700 underline" href={v.source_url} target="_blank" rel="noreferrer">{v.source}</a> : v.source ?? "Not recorded"}</dd>
          <dt className="text-foreground-600">Checked</dt><dd>{v.needs_verification ? "To verify: nobody at the college has confirmed this against the current law yet." : `Verified${v.verified_at ? ` on ${new Date(v.verified_at).toLocaleDateString("en-AU")}` : ""}`}</dd>
          <dt className="text-foreground-600">Used by</dt><dd data-testid="value-used">{v.used_by ?? "Nothing yet: changing this value changes no check. It is kept for when the check is built."}</dd>
        </dl>
        {v.help ? <p className="rounded-md border border-background-200 bg-background-50 p-2 text-foreground-700">{v.help}</p> : null}
        <p className="text-xs text-foreground-500">A change applies to records saved from now on. Records already saved keep their dates.</p>
        <div className="space-y-2 border-t border-background-200 pt-3">
          <label className="block font-medium text-foreground-800" htmlFor="value-input">New value{v.unit ? ` (${v.unit})` : ""}</label>
          {v.value_type === "boolean"
            ? <label className="flex min-h-[44px] items-center gap-3"><input id="value-input" type="checkbox" checked={flag} disabled={!canChange} onChange={(e) => setFlag(e.target.checked)} data-testid="value-input" /><span>{flag ? "Yes" : "No"}</span></label>
            : <input id="value-input" className="min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm disabled:bg-background-100" inputMode={v.value_type === "text" ? "text" : "decimal"} value={typed} disabled={!canChange} onChange={(e) => setTyped(e.target.value)} data-testid="value-input" />}
          {canChange && problem ? <p role="alert" className="text-sm text-red-700" data-testid="value-problem">{problem}</p> : null}
          {!canChange ? <p className="text-sm text-foreground-600" data-testid="value-locked">{why}</p> : null}
          {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700" data-testid="value-error">{error}</p> : null}
          {done ? <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="value-done">{done}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={!canChange || Boolean(problem) || same || Boolean(busy)} title={!canChange ? why : problem || (same ? "Type a different value first." : "")}
              onClick={() => void run("save", () => setComplianceValue(v.key, next, null), "Saved. It applies to records saved from now on.")} data-testid="value-save">{busy === "save" ? "Saving…" : "Save"}</button>
            <button type="button" className={secondary} disabled={!canChange || isDefault(v) || Boolean(busy)} title={!canChange ? why : isDefault(v) ? "It is already the default." : ""}
              onClick={() => void run("reset", async () => { await resetComplianceValue(v.key); setTyped(String(v.default_value ?? "")); setFlag(Boolean(v.default_value)); }, "The default is back.")} data-testid="value-reset">{busy === "reset" ? "Putting it back…" : "Back to the default"}</button>
            <button type="button" className={secondary} disabled={!canChange || !v.needs_verification || Boolean(busy)} title={!canChange ? why : !v.needs_verification ? "Already verified." : "Tick this only after reading the current law."}
              onClick={() => void run("verify", () => setComplianceValue(v.key, v.value, true), "Marked as verified by you.")} data-testid="value-verify">{busy === "verify" ? "Saving…" : "I checked it against the law"}</button>
          </div>
        </div>
        <div className="space-y-2 border-t border-background-200 pt-3" data-testid="value-policies">
          <h4 className="font-semibold text-foreground-900">Policies that depend on this value</h4>
          {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
          <p className="text-xs text-foreground-600">When you change the value, read these policies again: their wording may state the old number. A value with a policy linked cannot be deleted.</p>
          {/* POLICY-RULE-VARIABLES: Document Studio policies that use this value as a variable (kept by the policy itself, so not unlinked here) */}
          {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
          {v.policies.some((p) => p.studio) ? <ul className="space-y-1" data-testid="value-studio-policies">{v.policies.filter((p) => p.studio).map((p) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-background-200 bg-white px-3 py-2">
            <Link to={`/admin/studio?open=${p.id}`} className="font-medium text-primary-700 underline">{p.title}</Link><span className="text-xs text-foreground-600">Uses this value in Document Studio. It always prints the current value.</span></li>)}</ul> : null}
          {v.policies.some((p) => !p.studio) ? <ul className="space-y-1">{v.policies.filter((p) => !p.studio).map((p) => <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-background-200 bg-white px-3 py-2">
            {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
            <button type="button" className="text-left font-medium text-primary-700 underline" onClick={() => onPolicy(p.id)} data-testid="value-policy-open">{p.title}{p.retired ? " (retired)" : ""}</button>
            {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
            <button type="button" className={`${small} border border-background-300 bg-white`} disabled={!canChange || Boolean(busy)} title={canChange ? "" : why} onClick={() => void run("unlink", () => linkValuePolicy(v.key, p.id, false), "The link is removed.")} data-testid="value-policy-remove">Remove link</button></li>)}</ul>
            // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
            : <p className="text-foreground-600" data-testid="value-policies-none">No policy is linked yet.</p>}
          <div className="flex flex-wrap items-end gap-2">
            {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
            <label className="min-w-0 flex-1 text-xs font-medium text-foreground-700">Link a policy from the register
              {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
              <select className="mt-1 min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm disabled:bg-background-100" value={pick} disabled={!canChange || !free.length} onChange={(e) => setPick(e.target.value)} data-testid="value-policy-pick">
                {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
                <option value="">{free.length ? "Choose a policy" : "Every policy is already linked"}</option>{free.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
            {/* // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value. */}
            <button type="button" className={secondary} disabled={!canChange || !pick || Boolean(busy)} title={!canChange ? why : pick ? "" : "Choose a policy first."}
              // rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
              onClick={() => void run("link", async () => { await linkValuePolicy(v.key, pick, true); setPick(""); }, "The policy is linked.")} data-testid="value-policy-link">Link</button>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
