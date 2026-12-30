import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { Button, Modal } from "@/pages/admin/components/ui";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { uploadApplicationDocument, type ApplicationDetail } from "@/pages/agency/lib/portalApplications";
import { portalSections } from "@/pages/agency/lib/portalSections";
import { describeChange, pinnedForm, readForm } from "../../../../supabase/functions/_shared/document-form";

interface FormInfo { own: string; current: string; behind: boolean; unsigned: boolean; canMove: boolean; next: unknown;
  /** STUDIO-FORMS (Admins): the live version, the Document Studio version it came from with its policies and letterhead, and the moves made. */
  runtime?: { template?: string; version?: number; label?: string } | null; moves?: Array<{ at: string; by: string; from: string | null; to: string | null }>;
  studio?: { item: string; name: string; version: string; number: string; published_at: string; published_by: string | null; applied_at: string | null; parts: Array<{ role: string; name: string; kind: string; number: string }> } | null }
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" }) : "not recorded")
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
  // what the applicant must newly answer after a move, and what of their answers is no longer asked but kept
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const next = info?.behind ? readForm(info.next) : null;
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const newlyRequired = next ? [...next.added.filter((f) => f.required && !form?.added.some((o) => o.key === f.key && o.required)).map((f) => f.label), ...Object.entries(next.changed).filter(([n, c]) => c.required && !form?.changed[n]?.required).map(([n]) => LABELS.get(n) ?? n)] : [];
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const kept = next ? [...(form?.added ?? []).filter((f) => !next.added.some((n) => n.key === f.key) && answers[f.key]).map((f) => f.label), ...next.removed.filter((n) => !form?.removed.includes(n) && answers[n]).map((n) => LABELS.get(n) ?? n)] : [];
  if (!mine.length && !(info?.behind && info.canMove) && !info?.runtime) return null;
  return (
    <section className="mb-4 space-y-3" data-testid="application-form-panel">
      {info?.behind && info.canMove ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-background-200 bg-background-50 px-4 py-3 text-sm">
        <p>This application uses form version <b>{info.own}</b>. The version in use is <b>{info.current}</b>.</p>
        <Button size="sm" variant="outline" onClick={() => { setError(""); setAsking(true); }} data-testid="form-move">Move to {info.current}</Button></div> : null}
      {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value. */}
      {info?.runtime ? <details className="rounded-card border border-background-200 bg-background-50 px-4 py-2 text-sm" data-testid="form-audit"><summary className="cursor-pointer font-medium">Form version {info.own}{info.studio ? ` · ${info.studio.name} ${info.studio.number}` : ""}</summary>
        <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1">
          {info.studio ? <>
            <dt className="text-foreground-600">Document Studio</dt><dd>{info.studio.name}, version <span className="font-mono">{info.studio.number}</span></dd>
            <dt className="text-foreground-600">Published</dt><dd>{when(info.studio.published_at)}{info.studio.published_by ? ` by ${info.studio.published_by}` : ""}</dd>
            <dt className="text-foreground-600">Put in use</dt><dd>{when(info.studio.applied_at)}</dd>
            {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
            <dt className="text-foreground-600">Made with</dt><dd>{info.studio.parts.length ? <ul>{[...new Set(info.studio.parts.map((p) => `${p.name} ${p.number}`))].map((p) => <li key={p}>{p}</li>)}</ul> : "No linked policy or letterhead"}</dd>
          </> : <><dt className="text-foreground-600">Document Studio</dt><dd>This version was not published from Document Studio, so no Studio version is recorded.</dd></>}
          {info.moves?.length ? <><dt className="text-foreground-600">Moved</dt><dd><ul>{info.moves.map((m) => <li key={m.at}>{m.from || "?"} to {m.to || "?"}, {when(m.at)}{m.by ? ` by ${m.by}` : ""}</li>)}</ul></dd></> : null}
        </dl></details> : null}
      {mine.length ? <div className="rounded-card border border-background-200 bg-background-50 p-4">
        <h3 className="font-heading text-sm font-semibold text-foreground-950">{brandText("For SLIT to fill in")}</h3>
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
          <p>From form version <b>{info?.own}</b> to <b>{info?.current}</b>.</p>
          {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
          {newlyRequired.length ? <p data-testid="form-move-required">Must now be answered before signing: {newlyRequired.join(", ")}.</p> : null}
          {kept.length ? <p data-testid="form-move-kept">No longer asked, but the answers stay on file: {kept.join(", ")}.</p> : null}
          <p className="text-foreground-600">Every answer already given is kept. Only the missing ones are asked.</p>
          {error ? <p role="alert" className="text-red-800">{error}</p> : null}
        </div>
      </Modal>
    </section>
  );
}
