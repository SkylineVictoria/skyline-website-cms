import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { resourcesConfirmedText, type ResourcesConfirmed } from "@/pages/admin/lib/courseTrainers";
import { useCallback, useEffect, useMemo, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";

interface Setting { key: string; label: string; area: string; value_type: "integer" | "number" | "boolean" | "text"; value: unknown; unit: string | null; help: string | null; needs_verification: boolean; verified_at: string | null; updated_at: string }
interface AuditRow { id: number; at: string; action: string; entity: string; entity_id: string | null; reason: string | null; after?: ResourcesConfirmed | null }
const input = "rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const when = (s: string) => new Date(s).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: rtoZone() });

/** Setup › Compliance settings (LMS-RESTRUCTURE phase 1): every compliance timeframe, threshold and retention period in one place. Seeded with the
 * owner's defaults marked "verify" until an Admin confirms them. Changes go through compliance_setting_set (Admin only) and the audit log. */
export default function SetupCompliancePage() {
  const [rows, setRows] = useState<Setting[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const [s, a] = await Promise.all([
      supabase.from("compliance_settings").select("key, label, area, value_type, value, unit, help, needs_verification, verified_at, updated_at").order("area").order("key"),
      supabase.from("lms_audit_log").select("id, at, action, entity, entity_id, reason, after").order("at", { ascending: false }).limit(15),
    ]);
    if (s.error) { setError(/compliance_settings/.test(s.error.message) ? "Compliance settings need a database update that is not applied yet." : s.error.message); return; }
    setRows((s.data ?? []) as Setting[]); setAudit((a.data ?? []) as AuditRow[]); setLoaded(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const areas = useMemo(() => [...new Set(rows.map((r) => r.area))], [rows]);
  const shown = (r: Setting) => drafts[r.key] ?? (typeof r.value === "string" ? r.value : String(r.value));

  const save = async (r: Setting, verified: boolean | null) => {
    const raw = shown(r).trim();
    const value = r.value_type === "boolean" ? raw === "true" : r.value_type === "text" ? raw : Number(raw);
    if ((r.value_type === "integer" || r.value_type === "number") && (raw === "" || Number.isNaN(value))) { setError(`${r.label}: enter a number.`); return; }
    setBusy(r.key); setError(""); setNotice("");
    const { error: e } = await supabase.rpc("compliance_setting_set", { p_key: r.key, p_value: value, p_verified: verified });
    setBusy("");
    if (e) { setError(e.message); return; }
    setDrafts((d) => { const n = { ...d }; delete n[r.key]; return n; });
    setNotice(verified ? `${r.label}: saved and marked as verified.` : `${r.label}: saved.`); await load();
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-5 pb-12">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Setup</p>
        <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Compliance settings</h1>
        <p className="mt-1 max-w-3xl text-sm text-foreground-600">Every timeframe, threshold and retention period the system uses for RTO and CRICOS compliance. Values marked "Verify" are starting values: check each one against your obligations, then mark it verified. Only Admins can change them.</p>
      </header>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {areas.map((area) => <section key={area} className="rounded-xl border border-background-200 bg-background-50">
        <h2 className="border-b border-background-200 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">{area}</h2>
        <ul>{rows.filter((r) => r.area === area).map((r) => <li key={r.key} className="flex flex-wrap items-center gap-3 border-b border-background-100 px-4 py-3 last:border-b-0">
          <div className="min-w-[240px] flex-1">
            <div className="font-semibold text-foreground-900">{r.label} {r.needs_verification ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Verify</span>
              : <span className="ml-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Verified</span>}</div>
            {r.help ? <p className="text-xs text-foreground-500">{r.help}</p> : null}
          </div>
          <div className="flex items-center gap-2">
            {r.value_type === "boolean" ? <SearchableSelect aria-label={r.label} className={input} value={shown(r)} onChange={(e) => setDrafts({ ...drafts, [r.key]: e.target.value })}><option value="true">Yes</option><option value="false">No</option></SearchableSelect>
              : <input aria-label={r.label} className={`${input} ${r.value_type === "text" ? "w-40" : "w-24"}`} inputMode={r.value_type === "text" ? "text" : "decimal"} value={shown(r)} onChange={(e) => setDrafts({ ...drafts, [r.key]: e.target.value })} />}
            {r.unit ? <span className="text-xs text-foreground-500">{r.unit}</span> : null}
          </div>
          <div className="flex gap-2">
            <button disabled={busy === r.key || drafts[r.key] === undefined} onClick={() => void save(r, null)} className="rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-40">Save</button>
            {r.needs_verification ? <button disabled={busy === r.key} onClick={() => void save(r, true)} className="rounded-md bg-primary-500 px-3 py-1.5 text-xs font-semibold text-background-50 disabled:opacity-50">Mark verified</button> : null}
          </div>
        </li>)}</ul>
      </section>)}
      {!loaded && !error ? <LoadingState variant="table" rows={6} columns={4} label="Loading compliance settings" /> : null}
      <section className="rounded-xl border border-background-200 bg-background-50">
        <h2 className="border-b border-background-200 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Recent changes (audit log, cannot be edited)</h2>
        <ul className="text-sm">{audit.map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-background-100 px-4 py-2 last:border-b-0">
          <span>{a.action === "batch_resources_confirmed" && a.after ? resourcesConfirmedText(a.after) : a.action.replace(/_/g, " ")} · {a.entity.replace(/_/g, " ")} {a.entity_id ? <span className="text-foreground-500">{a.entity_id}</span> : null}{a.reason ? <span className="text-foreground-500"> · {a.reason}</span> : null}</span>
          <span className="text-xs text-foreground-500">{when(a.at)}</span></li>)}
          {!audit.length ? <li className="px-4 py-3 text-foreground-500">No changes recorded yet.</li> : null}</ul>
      </section>
    </div>
  );
}
