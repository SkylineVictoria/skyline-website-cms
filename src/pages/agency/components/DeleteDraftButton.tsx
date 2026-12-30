import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { deleteDraftApplication } from "@/pages/agency/lib/portalApplications";
import { supabase } from "@/pages/admin/lib/supabase";

/** APPLICATION-DELETE-TEST-ALL (owner 2026-12-18): the linked records a SLIT Admin's delete also removes, in plain words. */
const LINKED_WORDS: Array<[RegExp, string]> = [
  [/^enrollment_registrations$/, "CoE registration"], [/^enrollment_coe_documents$/, "CoE copy"], [/^payments$/, "payments"],
  [/^student_invoices$/, "invoices"], [/^intake_enrolments$/, "enrolment (Qualification)"], [/^student_payment_plans$/, "payment plan"],
  [/^application_inductions$/, "induction"], [/^enrollment_offer_letters$/, "offer letter"], [/^initial_fee_/, "initial fees"],
  [/^hr\.sign_requests$/, "signing records"], [/^(asm_|lms_unit|unit_enrol)/, "units and assessments"],
];
function linkedSummary(linked: Record<string, number>): { words: string[]; rows: number } {
  const words = new Set<string>();
  for (const table of Object.keys(linked)) for (const [re, w] of LINKED_WORDS) if (re.test(table)) words.add(w);
  return { words: [...words], rows: Object.values(linked).reduce((a, b) => a + b, 0) };
}

/**
 * Delete an application (owner 2026-11-27): any status except Active, by whoever can open it (portal-application-delete; the
 * database refuses an application other records keep, such as an offer letter, payment or enrolment, before any file is removed).
 */
export default function DeleteDraftButton({ applicationId, onDeleted, submitted = false }: { applicationId: string; onDeleted: (message: string) => void; submitted?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [linked, setLinked] = useState<{ words: string[]; rows: number } | null>(null);
  const [typed, setTyped] = useState("");
  // a SLIT Admin is told what else goes with the application (others get null and the database's own refusal)
  useEffect(() => {
    if (!open || !submitted) return;
    let live = true; setLinked(null); setTyped("");
    void supabase.rpc("application_delete_linked_preview", { p_application: applicationId }).then(({ data }) => {
      const d = data as { blocked: boolean | null; linked?: Record<string, number> } | null;
      if (live && d?.blocked) setLinked(linkedSummary(d.linked ?? {}));
    });
    return () => { live = false; };
  }, [open, submitted, applicationId]);
  const needsTyping = Boolean(linked);
  const remove = async () => {
    setBusy(true); setError("");
    try { await deleteDraftApplication(applicationId); setOpen(false); onDeleted("Application deleted."); }
    catch (e) { setError(e instanceof Error ? e.message : "The application could not be deleted."); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="draft-delete"
        className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">
        <i className="ri-delete-bin-line text-sm" aria-hidden="true" />
        Delete application
      </button>
      <Modal closable={!busy} open={open} title="Delete this application?" onClose={() => { if (!busy) setOpen(false); }}
        footer={<>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Keep it</Button>
          <Button type="button" variant="danger" disabled={busy || (needsTyping && typed.trim() !== "DELETE")} onClick={() => void remove()} data-testid="draft-delete-confirm">{busy ? "Deleting…" : needsTyping ? "Delete everything" : "Delete application"}</Button>
        </>}>
        <p className="text-sm text-foreground-700">{submitted
          ? brandText("This application, its documents, history and signatures are deleted for everyone (student, consultant and SLIT). This cannot be undone. The student's details stay on their record.")
          : "This draft and its documents are deleted. This cannot be undone. The student's details stay on their record for a new application."}</p>
        {linked ? <div className="mt-3 space-y-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900" data-testid="draft-delete-linked">
          <p><strong>Test applications only.</strong> Records are linked to this application{linked.words.length ? `: ${linked.words.join(", ")}` : ""} ({linked.rows} in all).
            Deleting it deletes them too, for good: payments, invoices and history included. The student's record stays. Uploaded files of these records stay in storage.
            For a real student, withdraw the application instead.</p>
          <label className="block text-xs font-semibold">Type DELETE to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 block w-40 rounded border border-red-300 px-2 py-1 text-sm" data-testid="draft-delete-type" /></label>
        </div> : null}
        {error ? <p role="alert" className="mt-3 text-sm text-red-800">{error}</p> : null}
      </Modal>
    </>
  );
}
