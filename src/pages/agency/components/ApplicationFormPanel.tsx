import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { Button, Modal } from "@/pages/admin/components/ui";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { uploadApplicationDocument, type ApplicationDetail } from "@/pages/agency/lib/portalApplications";
import { portalSections } from "@/pages/agency/lib/portalSections";
import { describeChange, pinnedForm, readForm } from "../../../../supabase/functions/_shared/document-form";

interface FormInfo { own: string; current: string; behind: boolean; unsigned: boolean; canMove: boolean; next: unknown }
const LABELS = new Map(portalSections.flatMap((s) => s.fields.map((f) => [f.name, f.label] as const)));

/**
 * DYNAMIC-DOCUMENTS (owner 2026-12-24), on the application page for SLIT staff: the questions SLIT answers itself, and the form version the
 * application was started with. An Admin can move an application nobody has signed to the version in use; a signed one never changes.
 */
export default function ApplicationFormPanel({ application, onChanged }: { application: ApplicationDetail; onChanged: () => void }) {
  const form = pinnedForm(application.data);
  const mine = (form?.added ?? []).filter((f) => f.by === "staff");
  const saved = ((application.data as { staffAnswers?: Record<string, unknown> } | null)?.staffAnswers ?? {}) as Record<string, unknown>;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [info, setInfo] = useState<FormInfo | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dataVersion = useDataVersion();
  const load = useCallback(async () => {
    const { data } = await supabase.rpc("application_form_info", { p_application: application.id });
    setInfo((data as FormInfo | null) ?? null);
  }, [application.id]);
  useEffect(() => { void load(); }, [load, dataVersion]);
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(""); try { await work(); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "That could not be saved."); } finally { setBusy(false); } };
  const answers = { ...((application.data as { values?: Record<string, unknown> } | null)?.values ?? {}), ...saved, ...draft } as Record<string, unknown>;
  const change = info && info.behind ? describeChange(form, readForm(info.next), (n) => LABELS.get(n) ?? n) : null;
  const lines = change ? [...change.added.map((l) => `Adds ${l}`), ...change.removed.map((l) => `No longer asks ${l}`), ...change.changed, ...change.wording] : [];
  if (!mine.length && !(info?.behind && info.canMove)) return null;
  return (
    <section className="mb-4 space-y-3" data-testid="application-form-panel">
      {info?.behind && info.canMove ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-background-200 bg-background-50 px-4 py-3 text-sm">
        <p>This application uses form version <b>{info.own}</b>. The version in use is <b>{info.current}</b>.</p>
        <Button size="sm" variant="outline" onClick={() => { setError(""); setAsking(true); }} data-testid="form-move">Move to {info.current}</Button></div> : null}
      {mine.length ? <div className="rounded-card border border-background-200 bg-background-50 p-4">
        <h3 className="font-heading text-sm font-semibold text-foreground-950">For SLIT to fill in</h3>
        <AddedFields fields={mine} answers={answers} errors={{}} idPrefix="slit-" onChange={(name, value) => setDraft((d) => ({ ...d, [name]: value }))}
          note={(f) => (f.required ? "Needed before the application is approved or offered." : "")}
          onUpload={(f, file) => uploadApplicationDocument({ applicationId: application.id, category: "Other", file, metadata: { formField: f.key, formLabel: f.label } })} />
        <div className="mt-4 flex items-center gap-3">
          <Button size="sm" disabled={busy || !Object.keys(draft).length} data-testid="staff-answers-save" onClick={() => void run(async () => {
            const { error: e } = await supabase.rpc("application_staff_answers_save", { p_application: application.id, p_answers: draft });
            if (e) throw new Error(e.message);
            setDraft({});
          })}>{busy ? "Saving…" : "Save"}</Button>
          {!Object.keys(draft).length && Object.keys(saved).length ? <span className="text-xs text-foreground-600">Saved</span> : null}
        </div></div> : null}
      {error && !asking ? <p role="alert" className="text-sm text-red-800">{error}</p> : null}
      <Modal open={asking} title={`Move to form version ${info?.current ?? ""}?`} busy={busy} onClose={() => setAsking(false)}
        footer={<><Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button><Button disabled={busy} data-testid="form-move-confirm" onClick={() => void run(async () => {
          const { error: e } = await supabase.rpc("application_form_move", { p_application: application.id });
          if (e) throw new Error(e.message);
          setAsking(false);
        })}>{busy ? "Moving…" : "Move"}</Button></>}>
        <div className="space-y-2 text-sm">
          {lines.length ? <ul className="ml-4 list-disc">{lines.map((l) => <li key={l}>{l}</li>)}</ul> : <p>Only the wording or look changes.</p>}
          <p className="text-foreground-600">Every answer already given is kept. Only the missing ones are asked.</p>
          {error ? <p role="alert" className="text-red-800">{error}</p> : null}
        </div>
      </Modal>
    </section>
  );
}
