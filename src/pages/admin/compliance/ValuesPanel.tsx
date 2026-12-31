/**
 * COMPLIANCE-VALUES (owner 2026-12-31): Compliance › Rules › "Values you can change". One row per value: what it sets, the regulator's
 * default, the college's value, what the law allows and where it comes from. A row opens in a drawer (?open=value:<key>) where an
 * Admin changes it, puts the default back, or marks it verified against the current law. Everyone else reads.
 */
// rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps; the database checks who may change a value and the law's limit (fixed rules COMPLIANCE-VALUES); no configurable value.
import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { isDefault, limitText, valueProblem, valueText, type ComplianceValue } from "@/lib/complianceValues";
import { complianceValues, resetComplianceValue, setComplianceValue } from "@/lib/complianceValuesApi";

// rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;

function Chip({ v }: { v: ComplianceValue }) {
  return v.needs_verification
    ? <span className="inline-block whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">To verify</span>
    : <span className="inline-block whitespace-nowrap rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">Verified</span>;
}

export default function ValuesPanel({ admin, readOnly, open, onOpen, onClose }: { admin: boolean; readOnly: boolean; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [rows, setRows] = useState<ComplianceValue[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setRows(await complianceValues()); setError(""); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const one = open?.startsWith("value:") ? rows?.find((r) => r.key === open.slice(6)) ?? null : null;
  const canChange = admin && !readOnly;
  const why = !admin ? "Only an Admin changes these values." : readOnly ? "Switch view is read-only." : "";

  return (
    <div data-testid="values-panel">
      <h3 className="mb-1 font-heading text-base font-semibold text-foreground-950">Values you can change</h3>
      {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
      <p className="mb-2 text-sm text-foreground-700">The times and limits the compliance checks use. Each starts at the regulator&apos;s default. An Admin can make a value stricter, never looser than the law. A value marked To verify has not yet been checked against the current law by someone at the college.</p>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="values-error">{error}</p> : null}
      {!rows && !error ? <p className="text-sm text-foreground-600">Loading the values…</p> : null}
      {rows ? <>
        <ul className="space-y-2 md:hidden" data-testid="values-cards">{rows.map((v) => (
          <li key={v.key}><button type="button" onClick={() => onOpen(`value:${v.key}`)} className="w-full rounded-xl border border-background-200 bg-white p-3 text-left">
            <span className="flex items-center justify-between gap-2"><b className="text-sm text-foreground-950">{v.label}</b><Chip v={v} /></span>
            {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
            <span className="mt-1 block text-sm text-foreground-900">{valueText(v, v.value)}{isDefault(v) ? "" : ` (default ${valueText(v, v.default_value)})`}</span>
            <span className="mt-1 block text-xs text-foreground-500">{v.source}</span>
          </button></li>))}</ul>
        <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block">
          <table className="min-w-full text-sm" data-testid="values-table">
            <thead className="bg-background-100 text-left text-xs font-semibold text-foreground-600"><tr>
              {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
              <th className="px-3 py-2">Area</th><th className="px-3 py-2">Value</th><th className="px-3 py-2">Regulator&apos;s default</th><th className="px-3 py-2">Your value</th><th className="px-3 py-2">What the law allows</th><th className="px-3 py-2">Source</th><th className="px-3 py-2">Checked</th><th className="px-3 py-2"><span className="sr-only">Open</span></th>
            </tr></thead>
            <tbody className="divide-y divide-background-100">{rows.map((v) => (
              <tr key={v.key} data-testid={`value-row-${v.key}`}>
                <td className="px-3 py-2 text-foreground-700">{v.area}</td>
                <td className="px-3 py-2 font-medium text-foreground-950">{v.label}<span className="block text-xs font-normal text-foreground-500">{v.unit}</span></td>
                {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
                <td className="px-3 py-2 whitespace-nowrap">{valueText(v, v.default_value)}</td>
                {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
                <td className="px-3 py-2 whitespace-nowrap font-semibold" data-testid={`value-now-${v.key}`}>{valueText(v, v.value)}{isDefault(v) ? null : <span className="block text-xs font-normal text-sky-800">Changed</span>}</td>
                {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
                <td className="px-3 py-2 text-foreground-700">{limitText(v) || "The college's own value"}</td>
                <td className="px-3 py-2 text-foreground-700">{v.source_url ? <a className="text-primary-700 underline" href={v.source_url} target="_blank" rel="noreferrer">{v.source}</a> : v.source}</td>
                <td className="px-3 py-2"><Chip v={v} /></td>
                <td className="px-3 py-2 text-right"><button type="button" className={secondary} onClick={() => onOpen(`value:${v.key}`)} data-testid={`value-open-${v.key}`}>Open</button></td>
              </tr>))}</tbody>
          </table>
        </div>
      </> : null}
      {one ? <ValueDrawer key={one.key} v={one} canChange={canChange} why={why} onClose={onClose} onSaved={load} /> : null}
    </div>
  );
}

function ValueDrawer({ v, canChange, why, onClose, onSaved }: { v: ComplianceValue; canChange: boolean; why: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [typed, setTyped] = useState(v.value_type === "boolean" ? "" : String(v.value ?? ""));
  const [flag, setFlag] = useState(Boolean(v.value));
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [done, setDone] = useState("");
  const problem = valueProblem(v, typed);
  const next: unknown = v.value_type === "boolean" ? flag : v.value_type === "text" ? typed.trim() : Number(typed);
  const same = JSON.stringify(next) === JSON.stringify(v.value);
  const run = async (what: string, f: () => Promise<void>, said: string) => {
    setBusy(what); setError(""); setDone("");
    try { await f(); await onSaved(); setDone(said); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };
  return (
    <Drawer title={v.label} onClose={onClose} testId="value-drawer">
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
          <dt className="text-foreground-600">Regulator&apos;s default</dt><dd className="font-semibold text-foreground-950" data-testid="value-default">{valueText(v, v.default_value)}</dd>
          <dt className="text-foreground-600">Your value</dt><dd className="font-semibold text-foreground-950" data-testid="value-current">{valueText(v, v.value)}</dd>
          {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
          <dt className="text-foreground-600">What the law allows</dt><dd>{limitText(v) || "The college's own value: the law sets no number."}</dd>
          <dt className="text-foreground-600">Source</dt><dd>{v.source_url ? <a className="text-primary-700 underline" href={v.source_url} target="_blank" rel="noreferrer">{v.source}</a> : v.source ?? "Not recorded"}</dd>
          <dt className="text-foreground-600">Checked</dt><dd>{v.needs_verification ? "To verify: nobody at the college has confirmed this against the current law yet." : `Verified${v.verified_at ? ` on ${new Date(v.verified_at).toLocaleDateString("en-AU")}` : ""}`}</dd>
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
          {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
          {done ? <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="value-done">{done}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={!canChange || Boolean(problem) || same || Boolean(busy)} title={!canChange ? why : problem || (same ? "Type a different value first." : "")}
              onClick={() => void run("save", () => setComplianceValue(v.key, next, null), "Saved. It applies to records saved from now on.")} data-testid="value-save">{busy === "save" ? "Saving…" : "Save"}</button>
            {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
            <button type="button" className={secondary} disabled={!canChange || isDefault(v) || Boolean(busy)} title={!canChange ? why : isDefault(v) ? "It is already the default." : ""}
              // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
              onClick={() => void run("reset", async () => { await resetComplianceValue(v.key); setTyped(String(v.default_value ?? "")); setFlag(Boolean(v.default_value)); }, "The default is back.")} data-testid="value-reset">{busy === "reset" ? "Putting it back…" : "Back to the default"}</button>
            <button type="button" className={secondary} disabled={!canChange || !v.needs_verification || Boolean(busy)} title={!canChange ? why : !v.needs_verification ? "Already verified." : "Tick this only after reading the current law."}
              onClick={() => void run("verify", () => setComplianceValue(v.key, v.value, true), "Marked as verified by you.")} data-testid="value-verify">{busy === "verify" ? "Saving…" : "I checked it against the law"}</button>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
