import { useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { deleteAxcelerateLines, deleteStudentLines, type DeleteAxcelerate, type DeleteStudent } from "@/pages/admin/lib/deleteImpact";

type Counts = Record<string, number>;
const clean = (t: string) => t.replace(/^public\./, "").replace(/^"|"$/g, "").replace(/_/g, " ");

/** Testing only (owner, 2026-11-29): an administrator deletes a student or a course with everything linked to it. Dry run first, then type DELETE. */
export default function DeleteForTesting({ kind, id, label, onDeleted }: { kind: "student" | "course"; id: string; label: string; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [impact, setImpact] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const call = (dry: boolean) => kind === "student"
    ? supabase.rpc("admin_delete_student", { p_student: id, p_confirm: dry ? null : "DELETE", p_dry: dry })
    : supabase.rpc("admin_delete_course", { p_course: id, p_confirm: dry ? null : "DELETE", p_dry: dry });
  const start = async () => {
    setOpen(true); setCounts(null); setImpact([]); setTyped(""); setError("");
    const { data, error: e } = await call(true);
    if (e) { setError(e.message); return; }
    const dry = data as { counts: Counts; students?: DeleteStudent[]; axcelerate?: DeleteAxcelerate[] };
    setCounts(dry.counts);
    // DELETE-CLEANUP (owner 2026-12-05): the affected students and the aXcelerate records a re-import would bring back
    setImpact([...deleteStudentLines(dry.students), ...deleteAxcelerateLines(dry.axcelerate)]);
  };
  const remove = async () => {
    setBusy(true); setError("");
    const { error: e } = await call(false);
    setBusy(false);
    if (e) { setError(e.message); return; }
    setOpen(false); onDeleted();
  };
  const rows = counts ? Object.entries(counts).filter(([t]) => !/^(public\.)?(enrollment_students|cms_courses)$/.test(t)).sort((a, b) => b[1] - a[1]) : [];
  return (
    <>
      <button onClick={() => void start()} className="rounded-md border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Delete {kind} (testing)</button>
      {open ? <div role="dialog" aria-modal="true" aria-label={`Delete ${kind}`} className="popup-drawer fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-background-50 p-5 shadow-xl">
          <h2 className="font-heading text-lg font-bold text-foreground-950">Delete {label}?</h2>
          <p className="mt-1 text-sm text-red-700">This permanently deletes the {kind} and everything linked to it. It cannot be undone. Testing only.</p>
          {counts ? <ul className="mt-3 max-h-56 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-foreground-700">
            {rows.length ? rows.map(([t, n]) => <li key={t}>{n} {clean(t)}</li>) : <li>Nothing else is linked.</li>}
          </ul> : !error ? <p className="mt-3 text-sm text-foreground-500">Checking what is linked…</p> : null}
          {impact.length ? <ul className="mt-3 max-h-56 space-y-0.5 overflow-y-auto text-sm text-foreground-700" data-testid="delete-impact">
            {impact.map((line, i) => <li key={i} className={line.endsWith(":") ? "font-semibold text-foreground-900" : "pl-3"}>{line}</li>)}
          </ul> : null}
          <label className="mt-4 block text-sm font-medium text-foreground-700">Type DELETE to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm" autoComplete="off" />
          </label>
          {error ? <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => setOpen(false)} className="rounded-md px-3 py-2 text-sm font-semibold text-foreground-700">Cancel</button>
            <button disabled={busy || typed !== "DELETE" || !counts} onClick={() => void remove()} className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Deleting…" : "Delete permanently"}</button>
          </div>
        </div>
      </div> : null}
    </>
  );
}
