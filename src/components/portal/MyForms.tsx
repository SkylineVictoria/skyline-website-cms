// UNIVERSAL-FORMS (owner 2026-12-28): the forms an Admin published from Document Studio to this person's workspace (student, staff or agent).
// One panel for the three workspaces: it reads the questions of the published version from the server, shows them with the shared question
// inputs and checks, and sends the answers once. A new form needs no change here.
// rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { answerProblem, conditionHolds, type AddedField } from "../../../supabase/functions/_shared/document-form";

interface MyForm { item: string; title: string; description: string | null; number: string; questions: AddedField[]; sent_at: string | null }

export function MyFormsGate() {
  const [forms, setForms] = useState<MyForm[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [open, setOpen] = useState<MyForm | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  // a failed read shows nothing: the workspace works as before
  const load = useCallback(() => supabase.rpc("my_forms").then(({ data, error: e }) => { if (!e && Array.isArray(data)) setForms(data as MyForm[]); }), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const waiting = forms.filter((f) => !f.sent_at);
  if (!forms.length) return null;
  const start = (f: MyForm) => { setOpen(f); setAnswers({}); setErrors({}); setError(""); };
  const asked = open ? open.questions.filter((q) => conditionHolds(q.showIf, answers)) : [];
  const send = async () => {
    if (!open) return;
    const found = Object.fromEntries(asked.map((q) => [q.key, answerProblem(q, answers[q.key])]).filter(([, why]) => why));
    setErrors(found);
    if (Object.keys(found).length) { setError("Check the answers marked below."); return; }
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("my_form_submit", { p_item: open.item, p_answers: Object.fromEntries(asked.map((q) => [q.key, answers[q.key] ?? ""])) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setSent(`“${open.title}” was sent. Thank you.`); setOpen(null); void load();
  };
  return <>
    {waiting.length || sent ? <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-950" data-testid="my-forms-bar">
      <i className="ri-survey-line" aria-hidden="true" />
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      <span className="flex-1" role="status">{sent || (waiting.length === 1 ? `You have a form to fill in: ${waiting[0].title}.` : `You have ${waiting.length} forms to fill in.`)}</span>
      {waiting.length ? <Button size="sm" onClick={() => { setSent(""); if (waiting.length === 1) start(waiting[0]); else setListOpen(true); }} data-testid="my-forms-open">{waiting.length === 1 ? "Fill it in" : "Open the forms"}</Button>
        : <button type="button" className="text-xs font-semibold text-sky-900 underline" onClick={() => setSent("")}>Close</button>}
    </div> : null}
    {listOpen && !open ? <Drawer title="Forms to fill in" onClose={() => setListOpen(false)} width="narrow" testId="my-forms-list">
      <ul className="space-y-2 text-sm">{forms.map((f) => <li key={f.item} className="flex items-center gap-3 rounded-md border border-background-200 p-3">
        <span className="flex-1"><span className="block font-medium text-foreground-900">{f.title}</span>{f.sent_at ? <span className="text-xs text-foreground-600">Sent</span> : <span className="text-xs text-amber-800">To fill in</span>}</span>
        {/* Show only what can be done: a form already sent is greyed out. */}
        <Button size="sm" variant="outline" disabled={Boolean(f.sent_at)} title={f.sent_at ? "You have already sent this form" : undefined} onClick={() => start(f)}>Fill it in</Button></li>)}</ul>
    </Drawer> : null}
    {open ? <Drawer title={open.title} onClose={() => setOpen(null)} testId="my-form"
      actions={<Button size="sm" disabled={busy} onClick={() => void send()} data-testid="my-form-send">{busy ? "Sending…" : "Send"}</Button>}>
      <div className="space-y-4 text-sm">
        <p className="text-foreground-600">Questions marked * must be answered. You send this form once.</p>
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700" data-testid="my-form-error">{error}</p> : null}
        <AddedFields idPrefix="my-form-" fields={open.questions} answers={answers} errors={errors} onChange={(name, value) => { setAnswers((a) => ({ ...a, [name]: value })); setErrors((x) => ({ ...x, [name]: "" })); setError(""); }} />
      </div>
    </Drawer> : null}
  </>;
}
