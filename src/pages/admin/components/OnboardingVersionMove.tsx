import { useCallback, useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { useDataChanged } from "@/lib/liveData";
import { moveOnboardingVersion, warmPresend } from "@/lib/signingApi";
import { staffQuestions } from "@/lib/agentQuestions";
import { supabase } from "@/pages/admin/lib/supabase";
import { addedProblems, conditionValues } from "../../../../supabase/functions/_shared/agent-form";
import type { AddedField } from "../../../../supabase/functions/_shared/document-form";

interface Move { behind: boolean; canMove: boolean; own: string; current: string; contact: { name: string; email: string }; values: Record<string, string> }
/**
 * DYNAMIC-DOCUMENTS: an application sent and not signed yet, on earlier versions of the documents: an Admin sends it again on the current
 * ones. Everything already filled in goes with it; the old link stops. rules-register: DYNAMIC-DOCUMENTS (fixedRules.ts)
 */
export default function OnboardingVersionMove({ onboardingId, onMoved }: { onboardingId: string; onMoved: (message: string) => void }) {
  const [move, setMove] = useState<Move | null>(null);
  const [asked, setAsked] = useState<AddedField[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => { const { data } = await supabase.rpc("agency_onboarding_move_get", { p_onboarding: onboardingId }); setMove((data as Move | null) ?? null); }, [onboardingId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!move?.behind || !move.canMove) return null;
  const open = async () => { setError(""); void warmPresend().catch(() => undefined); try { const q = await staffQuestions(["agent_application_form", "agent_agreement"]); setAnswers(Object.fromEntries(q.map((f) => [f.key, move.values[f.key] ?? ""]))); setAsked(q); } catch (e) { setError(e instanceof Error ? e.message : "Please try again."); } };
  const wrong = addedProblems(asked ?? [], { ...move.values, ...answers });
  const send = async () => {
    setBusy(true); setError("");
    try { const r = await moveOnboardingVersion(onboardingId, answers); setAsked(null); onMoved(r.sent ? `Sent to ${move.contact.email} on the current version (${r.reference}). The earlier link no longer works.` : r.warning ?? "Moved, but not emailed."); }
    catch (e) { setError(e instanceof Error ? e.message : "The application could not be moved."); } finally { setBusy(false); }
  };
  return <div className="mt-4 rounded-lg border border-background-200 p-3 text-sm" data-testid="onboarding-version">
    <p>Sent on {move.own}. In use now: {move.current}.</p>
    <Button size="sm" variant="outline" className="mt-2" onClick={() => void open()} data-testid="onboarding-move">Move to the current version</Button>
    {error && !asked ? <p role="alert" className="mt-2 text-red-700">{error}</p> : null}
    {asked ? <Modal open title="Move to the current version" width="max-w-xl" busy={busy} closable={!busy} onClose={() => setAsked(null)}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setAsked(null)}>Cancel</Button>
        <Button disabled={busy || Object.keys(wrong).length > 0} onClick={() => void send()} data-testid="onboarding-move-confirm">{busy ? "Sending…" : "Move and send"}</Button></div>}>
      <div className="space-y-3 text-sm" data-testid="onboarding-move-dialog">
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700">{error}</p> : null}
        <p>{move.contact.name} ({move.contact.email}) gets a new link on {move.current}. Everything already filled in is kept, so only the missing answers are asked. The earlier link stops working.</p>
        <AddedFields fields={asked} answers={conditionValues({ ...move.values, ...answers })} errors={wrong} idPrefix="move-" onChange={(k, v) => setAnswers((x) => ({ ...x, [k]: v }))} />
      </div></Modal> : null}
  </div>;
}
