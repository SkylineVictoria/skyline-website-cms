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

interface MyForm { item: string; /** the exact version this person opened: the answer is sent for it, and refused if the form changed meanwhile */ version: string; title: string; description: string | null; number: string; questions: AddedField[]; sent_at: string | null;
  /** the answer can be changed while the form is open */ allow_changes: boolean; /** staff do not see who answered */ anonymous: boolean; /** an Admin sent a reminder */ reminded: boolean;
  answers: Record<string, string> | null; files: Record<string, string> | null }
const DOC = "__doc";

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
  const changeable = forms.filter((f) => f.sent_at && f.allow_changes);
  // an answer being changed starts from what was sent; a file keeps its place beside its name
  const start = (f: MyForm) => { setOpen(f); setAnswers({ ...(f.answers ?? {}), ...Object.fromEntries(Object.entries(f.files ?? {}).map(([k, path]) => [`${k}${DOC}`, path])) }); setErrors({}); setError(""); };
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
  /* A file goes to this person's own folder of the form and question; the server lets nobody else read it but Admins, and checks it is there when the form is sent. */
  const upload = async (field: AddedField, file: File) => {
    if (!open) throw new Error("The form is closed.");
    const { data: who } = await supabase.auth.getUser();
    if (!who.user) throw new Error("Sign in again to upload.");
    const path = `${open.item}/${who.user.id}/${field.key}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80)}`;
    const { error: e } = await supabase.storage.from("form-uploads").upload(path, file, { contentType: file.type || undefined });
    if (e) throw new Error(/mime|type/i.test(e.message) ? "Only PDF, JPG and PNG files are taken." : /size|large/i.test(e.message) ? "The file is over 10 MB." : "The file could not be uploaded. Try again.");
    return { id: path, filename: file.name };
  };
  const asked = open ? open.questions.filter((q) => conditionHolds(q.showIf, answers)) : [];
  const send = async () => {
    if (!open) return;
    const found = Object.fromEntries(asked.map((q) => [q.key, answerProblem(q, answers[q.key])]).filter(([, why]) => why));
    setErrors(found);
    if (Object.keys(found).length) { setError("Check the answers marked below."); return; }
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("my_form_submit", { p_item: open.item, p_version: open.version, p_answers: Object.fromEntries(asked.map((q) => [q.key, answers[q.key] ?? ""])),
      p_files: Object.fromEntries(asked.filter((q) => q.type === "file" && answers[q.key] && answers[`${q.key}${DOC}`]).map((q) => [q.key, answers[`${q.key}${DOC}`]])) });
    setBusy(false);
    // the form was published again while it was open: the questions shown are no longer the form, so nothing is sent; the list is read again
    if (e) { setError(e.message); if (e.hint === "form_changed" || e.code === "40001") void load(); return; }
    setSent(open.sent_at ? `Your answer to “${open.title}” was changed.` : `“${open.title}” was sent. Thank you.`); setOpen(null); void load();
  };
  return <>
    {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
    {waiting.length || sent ? <div className={`mb-4 flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm ${waiting.some((f) => f.reminded) && !sent ? "border-amber-400 bg-amber-50 text-amber-950" : "border-sky-300 bg-sky-50 text-sky-950"}`} data-testid="my-forms-bar">
      <i className="ri-survey-line" aria-hidden="true" />
      {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      <span className="flex-1" role="status">{sent || `${waiting.some((f) => f.reminded) ? "Reminder: " : ""}${waiting.length === 1 ? `You have a form to fill in: ${waiting[0].title}.` : `You have ${waiting.length} forms to fill in.`}`}</span>
      {waiting.length ? <Button size="sm" onClick={() => { setSent(""); if (waiting.length === 1) start(waiting[0]); else setListOpen(true); }} data-testid="my-forms-open">{waiting.length === 1 ? "Fill it in" : "Open the forms"}</Button>
        : <button type="button" className="text-xs font-semibold text-sky-900 underline" onClick={() => setSent("")}>Close</button>}
    </div> : changeable.length ? <p className="mb-4 text-xs text-foreground-600" data-testid="my-forms-change">You answered “{changeable[0].title}”{changeable.length > 1 ? ` and ${changeable.length - 1} more` : ""}. You can change your answer while the form is open.
      <button type="button" className="ml-2 font-semibold text-primary-700 underline" onClick={() => { if (changeable.length === 1) start(changeable[0]); else setListOpen(true); }} data-testid="my-forms-change-open">Change my answer</button></p> : null}
    {listOpen && !open ? <Drawer title="Forms to fill in" onClose={() => setListOpen(false)} width="narrow" testId="my-forms-list">
      <ul className="space-y-2 text-sm">{forms.map((f) => <li key={f.item} className="flex items-center gap-3 rounded-md border border-background-200 p-3">
        {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
        <span className="flex-1"><span className="block font-medium text-foreground-900">{f.title}</span>{f.sent_at ? <span className="text-xs text-foreground-600">Sent{f.allow_changes ? ": you can change your answer" : ""}</span> : <span className="text-xs text-amber-800">To fill in</span>}</span>
        {/* Show only what can be done: a form already sent is greyed out. */}
        {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
        <Button size="sm" variant="outline" disabled={Boolean(f.sent_at) && !f.allow_changes} title={f.sent_at && !f.allow_changes ? "You have already sent this form" : undefined} onClick={() => start(f)}>{f.sent_at ? "Change my answer" : "Fill it in"}</Button></li>)}</ul>
    </Drawer> : null}
    {open ? <Drawer title={open.title} onClose={() => setOpen(null)} testId="my-form"
      actions={<Button size="sm" disabled={busy} onClick={() => void send()} data-testid="my-form-send">{busy ? "Sending…" : open.sent_at ? "Save my changed answer" : "Send"}</Button>}>
      <div className="space-y-4 text-sm">
        {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
        <p className="text-foreground-600">Questions marked * must be answered. {open.allow_changes ? "You can change your answer while the form is open." : "You send this form once."}</p>
        {open.anonymous ? <p className="rounded-md border border-background-200 bg-background-50 p-2 text-foreground-700" data-testid="my-form-anonymous">Your answer is anonymous: SLIT staff do not see who gave it. The system only records that you have answered, so each person answers once.</p> : null}
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700" data-testid="my-form-error">{error}</p> : null}
        <AddedFields idPrefix="my-form-" fields={open.questions} answers={answers} errors={errors} onUpload={upload} onChange={(name, value) => { setAnswers((a) => ({ ...a, [name]: value })); setErrors((x) => ({ ...x, [name]: "" })); setError(""); }} />
      </div>
    </Drawer> : null}
  </>;
}
