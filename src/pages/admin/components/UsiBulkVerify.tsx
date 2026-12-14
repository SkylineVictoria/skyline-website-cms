import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Link } from "react-router-dom";
import { UsiCallError, usiBulkCandidates, usiBulkVerify, usiStaffCanUse, type UsiBulkCandidate, type UsiBulkResult } from "@/lib/usi";

const RESULT: Record<string, string> = { valid: "Verified", mismatch: "Details do not match", not_found: "USI not found", deactivated: "USI deactivated", stale: "Waiting for the automatic check" };

/** Bulk verify (USI-ADMIN-ONLY, owner 2026-12-01): an Admin or RTO Manager, outside Switch view, checks up to 25 submitted applications
 *  whose USI is not verified yet. The server (usi-service bulk_verify, usi_access) refuses everyone else; this button only shows for them. */
export default function UsiBulkVerify() {
  // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<UsiBulkCandidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Record<string, UsiBulkResult>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => { void usiStaffCanUse().then(setAllowed); }, []);

  const load = async () => {
    setNote(""); setRows(null);
    try { const r = await usiBulkCandidates(25); setRows(r); setPicked(new Set(r.map((x) => x.application_id))); }
    catch (e) { setNote(e instanceof Error ? e.message : "The list could not be loaded."); setRows([]); }
  };

  const run = async () => {
    setBusy(true); setNote("");
    try {
      const r = await usiBulkVerify([...picked]);
      setResults(Object.fromEntries(r.results.map((x) => [x.applicationId, x])));
      // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
      if (r.stopped) setNote("Stopped early (a limit was reached). Try the rest later.");
    } catch (e) { setNote(e instanceof UsiCallError || e instanceof Error ? e.message : "The check could not be run."); }
    finally { setBusy(false); }
  };

  if (!allowed) return null;
  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setResults({}); void load(); }} data-testid="usi-bulk-open"
        className="inline-flex items-center gap-2 whitespace-nowrap rounded-md border border-background-300 px-4 py-2.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">
        <i className="ri-shield-check-line" aria-hidden="true" />Bulk verify USIs
      </button>
      {open ? (
        <div className="popup-drawer fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Bulk verify USIs">
          <div className="mt-10 w-full max-w-3xl rounded-lg bg-background-50 p-4 shadow-xl" data-testid="usi-bulk">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-foreground-900">Bulk verify USIs</h2>
              <button type="button" className="ml-auto rounded p-1 text-foreground-600 hover:bg-background-100" onClick={() => setOpen(false)} aria-label="Close"><i className="ri-close-line" aria-hidden="true" /></button>
            </div>
            <p className="mt-1 text-xs text-foreground-600">Submitted applications whose USI is not verified yet (up to 25). Each one is checked with the USI Registry using the name and date of birth on the application.</p>
            {rows === null ? <LoadingState variant="list" label="Loading applications" className="mt-3" /> : rows.length === 0 ? <p className="mt-3 text-sm" data-testid="usi-bulk-empty">Nothing to check: every submitted application with a USI is verified.</p> : (
              <div className="mt-3 max-h-[60vh] overflow-y-auto">
                <table className="w-full text-left text-sm">
                  <thead><tr className="text-xs text-foreground-600"><th className="w-8 py-1" /><th>Application</th><th>Student</th><th>USI</th><th>Result</th></tr></thead>
                  <tbody>
                    {rows.map((r) => {
                      const res = results[r.application_id];
                      const text = res ? (res.outcome ? RESULT[res.outcome] ?? res.outcome : res.error ?? "Not checked") : r.usi_result ? `${RESULT[r.usi_result] ?? r.usi_result} (before)` : "Not checked yet";
                      return (
                        <tr key={r.application_id} className="border-t border-background-200">
                          <td className="py-1"><input type="checkbox" aria-label={`Check ${r.reference || r.student_name}`} checked={picked.has(r.application_id)} disabled={busy}
                            onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.application_id); else n.delete(r.application_id); return n; })} /></td>
                          <td><Link to={`/admin/applications/${r.application_id}`} className="text-primary-700 hover:underline">{r.reference || "Application"}</Link>{r.is_test ? <span className="ml-1 rounded bg-amber-50 px-1 text-2xs font-semibold text-amber-800">TEST</span> : null}</td>
                          <td>{r.student_name}</td>
                          <td className="font-mono text-xs">{r.usi}</td>
                          <td className={`text-xs ${res?.outcome === "valid" ? "text-emerald-700" : res ? "text-red-700" : "text-foreground-600"}`} data-testid="usi-bulk-result">{text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {/* // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own. */}
            {note ? <p role="status" className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{note}</p> : null}
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="rounded-md border border-background-300 px-4 py-2 text-sm" onClick={() => setOpen(false)}>Close</button>
              <button type="button" className="inline-flex items-center gap-2 rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 hover:bg-primary-600 disabled:opacity-50"
                disabled={busy || !picked.size || !rows?.length} onClick={() => void run()} data-testid="usi-bulk-run">
                <i className={busy ? "ri-loader-4-line animate-spin" : "ri-shield-check-line"} aria-hidden="true" />{busy ? "Checking…" : `Verify ${picked.size}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
