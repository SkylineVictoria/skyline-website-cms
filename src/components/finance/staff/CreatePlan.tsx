// PAYMENT-CHARTS (owner 2026-12-09, chart 03 and clarification 2): a Qualification without a plan. The Letter of Offer recorded the library
// plan it printed; that plan is preselected. Attach payment plan copies an active library plan of the qualification into a draft (Admin), from
// the course start date; at induction the plan is otherwise made from the Letter of Offer's plan automatically.
// PLAN-SIDE (owner 2026-12-10): only plans for the student's side (CoE / VoE) or Both are listed; with more than one, staff choose here.
import { useState } from "react";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { draftPlan, type StaffQualification } from "@/lib/studentPayments";
import { day, errorText, money, type Can } from "./format";

const SIDE: Record<string, string> = { coe: "CoE", voe: "VoE", both: "CoE and VoE" };

export default function CreatePlan({ q, can, onDone }: { q: StaffQualification; can: Can; onDone: (message: string) => void }) {
  const looPlan = q.loo?.planTemplateId ?? null;
  const looListed = Boolean(looPlan && q.templates.some((t) => t.id === looPlan));
  const [templateId, setTemplateId] = useState(looListed ? looPlan! : q.templates.length === 1 ? q.templates[0].id : "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const eligible = ["tentative", "active"].includes(q.status);
  const create = async () => {
    setBusy(true); setError("");
    try { await draftPlan(q.enrolmentId, templateId); onDone("Payment plan attached as a draft: check it, then activate it."); }
    catch (e) { setError(errorText(e, "The payment plan could not be attached.")); setBusy(false); }
  };
  return <div className="space-y-2 rounded-lg border border-dashed border-background-300 p-3" data-testid="payments-create-plan">
    <p className="text-sm text-foreground-700">No payment plan yet.{q.inductedOn ? ` Inducted ${day(q.inductedOn)}.` : " At induction the plan is made from the Letter of Offer's plan; an Admin can make it first here."}</p>
    {looPlan && !looListed ? <p className="text-xs text-amber-900">The Letter of Offer printed a library plan that is no longer active; it is still used automatically at induction. Choose an active plan to make the draft now.</p> : null}
    {q.templates.length > 1 && !looListed ? <p className="text-xs text-foreground-700" data-testid="payments-choose-plan">{q.templates.length} active plans match {q.side ? `this ${SIDE[q.side]} student` : "this qualification"}: choose one.</p> : null}
    {!q.templates.length ? <p className="text-sm text-amber-900">The qualification has no active plan{q.side ? ` for ${SIDE[q.side]} students` : ""} in Finance › Plan library.</p>
      : can.editDraft && eligible ? <div className="flex flex-wrap items-end gap-2">
        <Field label="Library plan"><Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-[18rem]" data-testid="payments-template">
          <option value="">Choose an active plan</option>
          {q.templates.map((t) => <option key={t.id} value={t.id}>{t.name} v{t.version} · {SIDE[t.studyLoad ?? "both"]} · {money(t.totalCents)}{t.instalments ? ` · ${t.instalments} instalments` : ""}{t.id === looPlan ? " (Letter of Offer)" : ""}</option>)}
        </Select></Field>
        <Button icon="ri-calendar-check-line" onClick={() => void create()} disabled={!templateId || busy} data-testid="payments-create">{busy ? "Attaching…" : "Attach payment plan"}</Button>
      </div>
      : <p className="text-xs text-foreground-500">{eligible ? "Only an Admin attaches a student's payment plan." : "A plan is made for a Tentative or In Progress Qualification."}</p>}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
  </div>;
}
