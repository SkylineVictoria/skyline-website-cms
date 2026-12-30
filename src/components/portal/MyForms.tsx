// UNIVERSAL-FORMS (owner 2026-12-28) and FORM-REQUESTS (2026-12-29): the forms an Admin published from Document Studio to this person's workspace
// (student, staff or agent), and what they have sent. One panel for the three workspaces: it reads the questions of the published version from
// the server, shows them with the shared question inputs and checks, keeps a draft, and sends the answers. A new form needs no change here.
// rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { PolicyList } from "@/pages/agency/components/FormPolicies";
import { declarationText } from "@/lib/formDeclaration";
import { sanitizeRichHtml } from "../../../supabase/functions/_shared/rich-html";
import { answerProblem, conditionHolds, type AddedField } from "../../../supabase/functions/_shared/document-form";

interface MyForm { item: string; /** the exact version this person opened: the answer is sent for it, and refused if the form changed meanwhile */ version: string; title: string; description: string | null; number: string; questions: AddedField[]; sent_at: string | null;
  /** the answer can be changed while the form is open */ allow_changes: boolean; /** staff do not see who answered */ anonymous: boolean; /** an Admin sent a reminder */ reminded: boolean;
  /** it can be sent again */ repeatable: boolean; closes_at: string | null; /** the request sending it makes, in plain words */ sends: string | null;
  draft: { answers: Record<string, string>; files: Record<string, string>; saved_at: string; earlier_version: boolean } | null;
  /** the form's own wording, shown above the questions */ intro: string | null;
  /** the policies of this version, to read before sending */ policies: Array<{ name: string; number: string; html: string }> | null;
  answers: Record<string, string> | null; files: Record<string, string> | null }
interface MyRequest { reference: string | null; item: string; title: string; submitted_at: string; sends: string | null; state: { status: string; label: string; outcome: string | null } }
const DOC = "__doc";
// rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" }) : "");
// rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): how long after the last keystroke a draft is saved; display only.
const DRAFT_MS = 1500;
const withFiles = (answers: Record<string, string> | null | undefined, files: Record<string, string> | null | undefined) => ({ ...(answers ?? {}), ...Object.fromEntries(Object.entries(files ?? {}).map(([k, path]) => [`${k}${DOC}`, path])) });

export function MyFormsGate() {
  const [forms, setForms] = useState<MyForm[]>([]);
  const [requests, setRequests] = useState<MyRequest[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [open, setOpen] = useState<MyForm | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [draftNote, setDraftNote] = useState("");
  const [read, setRead] = useState(false);
  // one key for each time a form is opened: a retry or a double click with it is answered once by the server
  const sendKey = useRef("");
  const draftTimer = useRef<number | undefined>(undefined);
  // a failed read shows nothing: the workspace works as before
  const load = useCallback(() => Promise.all([
    supabase.rpc("my_forms").then(({ data, error: e }) => { if (!e && Array.isArray(data)) setForms(data as MyForm[]); }),
    supabase.rpc("my_requests").then(({ data, error: e }) => { if (!e && Array.isArray(data)) setRequests(data as MyRequest[]); }),
  ]), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  useEffect(() => () => window.clearTimeout(draftTimer.current), []);
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): what a person can do with each form: fill it in, send it again, or change the answer, as the Admin published it (fixed rules UNIVERSAL-FORMS); the server decides.
  const waiting = forms.filter((f) => !f.sent_at);
  const again = forms.filter((f) => f.sent_at && f.repeatable);
  const changeable = forms.filter((f) => f.sent_at && f.allow_changes);
  if (!forms.length && !requests.length) return null;
  const canOpen = (f: MyForm) => !f.sent_at || f.repeatable || f.allow_changes;
  // an answer being changed starts from what was sent, a started form from its draft; a file keeps its place beside its name
  const start = (f: MyForm) => {
    const changing = Boolean(f.sent_at && f.allow_changes);
    setRead(false); setOpen(f); setAnswers(changing ? withFiles(f.answers, f.files) : withFiles(f.draft?.answers, f.draft?.files)); setErrors({}); setError("");
    setDraftNote(!changing && f.draft ? (f.draft.earlier_version ? "The form has changed since you started it. Your saved answers are filled in where the questions are still there: check them." : `Your draft from ${when(f.draft.saved_at)} is filled in.`) : "");
    sendKey.current = crypto.randomUUID();
  };
  const asked = open ? open.questions.filter((q) => conditionHolds(q.showIf, answers)) : [];
  const filesOf = (a: Record<string, string>) => Object.fromEntries(asked.filter((q) => q.type === "file" && a[q.key] && a[`${q.key}${DOC}`]).map((q) => [q.key, a[`${q.key}${DOC}`]]));
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a started form is kept as a draft; never for an anonymous form, whose answers are not tied to the person, nor while changing a sent answer (fixed rules UNIVERSAL-FORMS); the server decides.
  const saveDraft = (f: MyForm, a: Record<string, string>) => {
    if (f.anonymous || (f.sent_at && f.allow_changes)) return;
    window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => {
      void supabase.rpc("my_form_draft_save", { p_item: f.item, p_version: f.version, p_answers: Object.fromEntries(f.questions.map((q) => [q.key, a[q.key] ?? ""])), p_files: Object.fromEntries(f.questions.filter((q) => q.type === "file" && a[`${q.key}${DOC}`]).map((q) => [q.key, a[`${q.key}${DOC}`]])) })
        .then(({ error: e }) => { if (!e) setDraftNote("Saved as a draft: you can close this and come back."); });
    }, DRAFT_MS);
  };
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
  const send = async () => {
    if (!open || busy) return;
    const found = Object.fromEntries(asked.map((q) => [q.key, answerProblem(q, answers[q.key])]).filter(([, why]) => why));
    setErrors(found);
    if (Object.keys(found).length) { setError("Check the answers marked below."); return; }
    if (open.policies?.length && !read) { setError("Tick that you have read the policies of this form."); return; }
    window.clearTimeout(draftTimer.current);
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("my_form_submit", { p_item: open.item, p_version: open.version, p_key: sendKey.current, p_read: read, p_answers: Object.fromEntries(asked.map((q) => [q.key, answers[q.key] ?? ""])), p_files: filesOf(answers) });
    setBusy(false);
    // the form was published again while it was open: the questions shown are no longer the form, so nothing is sent; the list is read again
    if (e) { setError(e.message); if (e.hint === "form_changed" || e.code === "40001") void load(); return; }
    const reference = (data as { reference?: string | null } | null)?.reference;
    // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    setSent(`${open.sent_at && open.allow_changes ? `Your answer to “${open.title}” was changed.` : `“${open.title}” was sent. Thank you.`}${reference ? ` Your reference is ${reference}.` : ""}`); setOpen(null); void load();
  };
  const change = (name: string, value: string) => { if (!open) return; setAnswers((a) => { const next = { ...a, [name]: value }; saveDraft(open, next); return next; }); setErrors((x) => ({ ...x, [name]: "" })); setError(""); };
  const reminded = waiting.some((f) => f.reminded) && !sent;
  return <>
    {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
    {waiting.length || sent ? <div className={`mb-4 flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm ${reminded ? "border-amber-400 bg-amber-50 text-amber-950" : "border-sky-300 bg-sky-50 text-sky-950"}`} data-testid="my-forms-bar">
      <i className="ri-survey-line" aria-hidden="true" />
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      <span className="flex-1" role="status">{sent || `${reminded ? "Reminder: " : ""}${waiting.length === 1 ? `You have a form to fill in: ${waiting[0].title}.` : `You have ${waiting.length} forms to fill in.`}`}</span>
      {waiting.length ? <Button size="sm" onClick={() => { setSent(""); if (waiting.length === 1) start(waiting[0]); else setListOpen(true); }} data-testid="my-forms-open">{waiting.length === 1 ? (waiting[0].draft ? "Continue it" : "Fill it in") : "Open the forms"}</Button> : null}
      <button type="button" className="text-xs font-semibold underline" onClick={() => { setSent(""); setListOpen(true); }} data-testid="my-forms-all">Forms and requests</button>
    </div> : <p className="mb-4 text-xs text-foreground-600" data-testid="my-forms-change">
      {changeable.length ? <>You answered “{changeable[0].title}”{changeable.length > 1 ? ` and ${changeable.length - 1} more` : ""}. You can change your answer while the form is open.
        <button type="button" className="ml-2 font-semibold text-primary-700 underline" onClick={() => { if (changeable.length === 1) start(changeable[0]); else setListOpen(true); }} data-testid="my-forms-change-open">Change my answer</button> </> : null}
      <button type="button" className="font-semibold text-primary-700 underline" onClick={() => setListOpen(true)} data-testid="my-forms-all">Forms and requests{again.length ? ` (${again.length} you can send again)` : ""}</button></p>}
    {listOpen && !open ? <Drawer title="Forms and requests" onClose={() => setListOpen(false)} testId="my-forms-list">
      <div className="space-y-5 text-sm">
        <section><h3 className="mb-2 font-heading font-semibold">Forms</h3>
          {forms.length ? <ul className="space-y-2">{forms.map((f) => <li key={f.item} className="flex items-center gap-3 rounded-md border border-background-200 p-3" data-testid="my-forms-item">
            <span className="flex-1"><span className="block font-medium text-foreground-900">{f.title}</span>
              {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
              <span className="text-xs text-foreground-600">{f.sends ? `Sends a ${f.sends.toLowerCase()}. ` : ""}{f.sent_at ? (f.repeatable ? "Sent: you can send it again" : f.allow_changes ? "Sent: you can change your answer" : "Sent") : f.draft ? "Started: your draft is saved" : "To fill in"}{f.closes_at ? ` · open until ${when(f.closes_at)}` : ""}</span></span>
            {/* Show only what can be done: a form already sent is greyed out. */}
            <Button size="sm" variant="outline" disabled={!canOpen(f)} title={canOpen(f) ? undefined : "You have already sent this form"} onClick={() => start(f)}>{!f.sent_at ? (f.draft ? "Continue" : "Fill it in") : f.repeatable ? "Send another" : "Change my answer"}</Button></li>)}</ul>
            : <p className="text-foreground-600">No form is open for you now.</p>}</section>
        <section><h3 className="mb-2 font-heading font-semibold">What you have sent</h3>
          {requests.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="my-requests">
            <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Form</th><th className="px-3 py-2">Sent</th><th className="px-3 py-2">Where it stands</th></tr></thead>
            <tbody className="divide-y divide-background-200">{requests.map((r) => <tr key={`${r.reference}-${r.submitted_at}`} data-testid="my-request">
              <td className="px-3 py-1.5 font-mono">{r.reference ?? "—"}</td><td className="px-3 py-1.5">{r.title}{r.sends ? <span className="block text-xs text-foreground-500">{r.sends}</span> : null}</td>
              <td className="whitespace-nowrap px-3 py-1.5">{when(r.submitted_at)}</td>
              {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
              <td className="px-3 py-1.5"><span className="font-medium" data-testid="my-request-status">{r.state.label}</span>{r.state.outcome ? <span className="block text-xs text-foreground-600">{r.state.outcome}</span> : null}</td></tr>)}</tbody></table></div>
            : <p className="text-foreground-600">Nothing yet.</p>}</section>
      </div>
    </Drawer> : null}
    {open ? <Drawer title={open.title} onClose={() => setOpen(null)} testId="my-form"
      // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      actions={<Button size="sm" disabled={busy} onClick={() => void send()} data-testid="my-form-send">{busy ? "Sending…" : open.sent_at && open.allow_changes ? "Save my changed answer" : "Send"}</Button>}>
      <div className="space-y-4 text-sm">
        {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
        <p className="text-foreground-600">Questions marked * must be answered. {open.allow_changes ? "You can change your answer while the form is open." : open.repeatable ? "You can send this form again when you need to." : "You send this form once."}{open.sends ? ` Sending it makes a ${open.sends.toLowerCase()}.` : ""}</p>
        {open.anonymous ? <p className="rounded-md border border-background-200 bg-background-50 p-2 text-foreground-700" data-testid="my-form-anonymous">{brandText("Your answer is anonymous: SLIT staff do not see who gave it. The system only records that you have answered, so each person answers once.")}</p> : null}
        {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
        {draftNote ? <p role="status" className="text-xs text-foreground-600" data-testid="my-form-draft">{draftNote}</p> : null}
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700" data-testid="my-form-error">{error}</p> : null}
        {/* // rule-policy: technical form-wording-shown 2026-12-29 owner (FORM-WORDING-SHOWN): the workspace shows a form as Document Studio previews it: wording, questions, policies, then the declaration and signature (fixed rule FORM-WORDING-SHOWN); display only. */}
        {open.intro ? <div className="space-y-2 text-foreground-800 [&_h3]:mt-4 [&_h3]:font-semibold [&_h3]:text-foreground-900 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5" data-testid="my-form-intro" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(open.intro) }} /> : null}
        <AddedFields idPrefix="my-form-" fields={open.questions.filter((q) => q.type !== "signature")} answers={answers} errors={errors} onUpload={upload} onChange={change} />
        {/* // rule-policy: technical form-policies-read 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent, and the answer keeps which versions (fixed rules FORM-POLICIES-READ); display and steps the server enforces, no configurable value. */}
        {open.policies?.length ? <div className="space-y-2 border-t border-background-200 pt-4" data-testid="my-form-policies"><PolicyList policies={open.policies} />
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={read} onChange={(e) => { setRead(e.target.checked); setError(""); }} data-testid="my-form-read" />
            <span>I have read {open.policies.length === 1 ? `the ${open.policies[0].name}` : `these ${open.policies.length} policies`}. <span className="text-foreground-500">The version you read is kept with your answer.</span></span></label></div> : null}
        {/* // rule-policy: technical form-wording-shown 2026-12-29 owner (FORM-WORDING-SHOWN): the workspace shows a form as Document Studio previews it: wording, questions, policies, then the declaration and signature (fixed rule FORM-WORDING-SHOWN); display only. */}
        {asked.some((q) => q.type === "signature") ? <div className="space-y-2 border-t border-background-200 pt-4" data-testid="my-form-declaration"><h4 className="font-semibold text-foreground-900">Declaration and signature</h4>
          {asked.filter((q) => q.type === "signature").map((f) => <div key={f.key}>{f.help ? <ul className="mb-2 list-disc space-y-1 pl-5 text-foreground-800">{declarationText(f.help).split("\n").map((l) => <li key={l}>{l}</li>)}</ul> : null}
            <AddedFields idPrefix="my-form-" fields={[{ ...f, help: undefined }]} answers={answers} errors={errors} onUpload={upload} onChange={change} /></div>)}</div> : null}
      </div>
    </Drawer> : null}
  </>;
}
