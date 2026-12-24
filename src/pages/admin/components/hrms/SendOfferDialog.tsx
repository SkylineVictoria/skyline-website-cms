import { useEffect, useMemo, useState } from "react";
import { hrNumber } from "@/lib/hrRules";
import { Link } from "react-router-dom";
import { Button, Field, Modal, Select, TextInput } from "@/pages/admin/components/ui";
import { StaffAdminError, staffAdminActions, type StaffAdminResult } from "@/lib/staffApi";
import { offerLetterContext, type OfferLetterContext } from "@/lib/hrTemplatesApi";
import { signingAdmin } from "@/lib/signingApi";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { readForm } from "../../../../../supabase/functions/_shared/document-form";
import { letterAnswers } from "../../../../../supabase/functions/_shared/letter-questions";
import DocumentRichText from "@/pages/admin/components/RichTextEditor";
import { TEMPLATE_PROSE } from "@/pages/admin/lib/onboardingText";
import { STAFF_TEMPLATES_PATH } from "@/pages/admin/lib/staffRoutes";
import { placeholderLabels, renderMessage, sanitizeTemplateHtml, templatePlaceholders, templateText, templateValues } from "../../../../../supabase/functions/_shared/hr-template";

import { offerTemplateFor, usePdfUrl } from "@/pages/admin/components/hrms/offerLetterPick";
const ALERT = "rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
const NOTICE = "rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-900";
type Step = "choose" | "preview" | "edit" | "confirm";

/** The offer letter template for a job type: "... - Full time" / "... - Part time" by name, else none (the admin chooses). */

/**
 * "Send offer letter" (after the pay details). Flow: choose the letter template (or a PDF) and the email › preview the letter
 * exactly as the PDF will be sent (same letterhead, fonts and "Offer letter" header; made by the staff-admin function from the
 * same code that makes the real one) › optionally edit the text of THIS letter (the saved template is not changed; "Save as new
 * template" is offered) › confirm › send. A placeholder with no value blocks the send and names what is missing; a character the
 * PDF font cannot print is reported inline before anything is made. The sent copy is stored with the template's own render.
 * With `resend` the letter already out is kept and only the email (with a new sign-in link) goes again.
 */
export default function SendOfferDialog({ profileId, name, email, resend, onClose, onDone, autoSend }: {
  profileId: string; name: string; email: string; resend: boolean; onClose: () => void; onDone: (result: StaffAdminResult, message: string) => void;
  /** SAVE-AND-SEND (owner 2026-12-09: "you should be able to send the offer with Save and send"): sends at once when the letter is ready
   *  (template picked, nothing missing, nothing blocking); otherwise the drawer stays open and shows what is needed. */
  autoSend?: boolean;
}) {
  const [context, setContext] = useState<OfferLetterContext | null>(null);
  const [loadError, setLoadError] = useState("");
  const [source, setSource] = useState<"template" | "upload">("template");
  const [letterId, setLetterId] = useState("");
  const [emailId, setEmailId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<Step>("choose");
  const [edited, setEdited] = useState<string | null>(null); // the admin's HTML for this letter, null = the template's render
  const [draft, setDraft] = useState("");
  const [preview, setPreview] = useState<{ pdfBase64: string; pages: number; title: string; html: string; edited: boolean } | null>(null);
  const [saveAs, setSaveAs] = useState("");
  const [savedAs, setSavedAs] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // DYNAMIC-DOCUMENTS: the letter's own questions, answered before it is made (staff-admin checks the same).
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const pdfUrl = usePdfUrl(preview?.pdfBase64 ?? null);

  useEffect(() => {
    let live = true;
    offerLetterContext(profileId).then((next) => {
      if (!live) return;
      setContext(next);
      // STAFF-OFFER-FULL-PART-TIME: the letter matching the person's job type (Staff Offer Letter - Full time / - Part time) is picked
      // for them; any other offer letter template can still be chosen.
      setLetterId(offerTemplateFor(next.templates, String((next.values as Record<string, unknown>)?.employmentType ?? "")));
      setEmailId("");
    }, (e) => { if (live) setLoadError(e instanceof Error ? e.message : "The offer letter could not be prepared."); });
    return () => { live = false; };
  }, [profileId]);

  const letters = useMemo(() => context?.templates.filter((t) => t.type === "offer_letter") ?? [], [context]);
  const emails = useMemo(() => context?.templates.filter((t) => t.type === "offer_email") ?? [], [context]);
  const values = useMemo(() => templateValues(context?.values ?? {}), [context]);
  const letterTemplate = letters.find((t) => t.id === letterId) ?? null;
  const emailTemplate = emails.find((t) => t.id === emailId) ?? null;
  const questions = useMemo(() => readForm(letterTemplate?.form)?.added ?? [], [letterTemplate]);
  const asked = useMemo(() => letterAnswers(letterTemplate?.form, answers), [letterTemplate, answers]);
  const letter = useMemo(() => (letterTemplate ? renderMessage(letterTemplate, { ...values, ...asked.values }) : null), [letterTemplate, values, asked]);
  // The email is previewed with an example link; the real one-time link is made when it is sent.
  const mail = useMemo(() => (emailTemplate ? renderMessage(emailTemplate, { ...values, signing_link: "https://your-site/staff/welcome (personal link)", login_url: "https://your-site/login", link_expiry: `in ${hrNumber("hrms.staff_account_link_days", 7)} days` }) : null), [emailTemplate, values]);
  const letterGaps = letter ? [...letter.missing, ...letter.unknown].filter((k) => !questions.some((q) => q.key === k)) : [];
  const mailGaps = mail ? [...mail.missing, ...mail.unknown] : [];
  const blocked = resend ? null : context?.problem ?? null;
  const chosen = resend || (source === "template" ? Boolean(letterTemplate) && letterGaps.length === 0 && !asked.missing.length : Boolean(file));
  const ready = !blocked && mailGaps.length === 0 && chosen;
  const draftLeft = step === "edit" ? templatePlaceholders(draft) : [];

  const fail = (e: unknown, fallback: string) => {
    if (e instanceof StaffAdminError) {
      const detail = e.result.unsupported ? ` Found: “${e.result.unsupported}”.` : "";
      setError(`${e.message}${detail}`);
    } else setError(e instanceof Error ? e.message : fallback);
  };
  const showPreview = async (html: string | null) => {
    if (!letterTemplate || busy) return;
    setError(""); setBusy("Making the preview…");
    try {
      const result = await staffAdminActions.previewOffer(profileId, letterTemplate.id, html, answers);
      setPreview({ pdfBase64: result.pdfBase64 ?? "", pages: result.pages ?? 0, title: result.title ?? letter?.subject ?? "", html: result.html ?? "", edited: Boolean(result.edited) });
      setEdited(result.edited ? (result.html ?? html) : null);
      setStep("preview");
    } catch (e) { fail(e, "The preview could not be made."); }
    finally { setBusy(""); }
  };
  const startEdit = () => { setDraft(edited ?? preview?.html ?? letter?.html ?? ""); setSaveAs(""); setError(""); setStep("edit"); };
  const saveAsTemplate = async () => {
    if (!letterTemplate || !saveAs.trim() || busy) return;
    setBusy("Saving the template…"); setError("");
    try {
      // The one template table (20261113170000): a new offer letter version 1, rich HTML with its plain-text copy.
      const html = sanitizeTemplateHtml(draft);
      await signingAdmin("template_save", null, { name: saveAs.trim(), title: letterTemplate.subject, body_html: html, body: templateText(html), kind: "text", audience: "employee", category: "offer_letter" });
      setSavedAs(saveAs.trim()); setSaveAs("");
    } catch (e) { fail(e, "The template could not be saved."); }
    finally { setBusy(""); }
  };

  const send = async () => {
    if (!ready || busy) return;
    setError("");
    try {
      if (!resend) {
        if (source === "template") { setBusy("Making the letter…"); await staffAdminActions.generateOffer(profileId, letterId, edited, answers); }
        else { setBusy("Checking the PDF…"); await staffAdminActions.uploadOffer(profileId, file!); }
      }
      setBusy("Sending the email…");
      const result = await staffAdminActions.sendOfferWithLogin(profileId, emailId || null);
      onDone(result, result.link ? "Email is switched off: copy the sign-in link from the window and send it yourself."
        : resend ? "The offer email was sent again with a new sign-in link."
          : result.needsPassword === false ? "The offer was emailed. This person already has a login, so they sign in with their existing password."
            : "The offer letter was emailed with the person's sign-in link.");
    } catch (e) {
      setStep(source === "template" ? "preview" : "choose");
      fail(e, "The offer could not be sent.");
    } finally { setBusy(""); }
  };

  // rule-policy: technical save-and-send 2026-12-09 owner (SAVE-AND-SEND): one send attempt when opened from Save and send; the server checks are unchanged. No configurable value.
  const [autoTried, setAutoTried] = useState(false);
  useEffect(() => {
    if (!autoSend || autoTried || !context) return;
    setAutoTried(true);
    if (ready) void send();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSend, autoTried, context, ready]);

  // OFFER-SEND-SIMPLE (owner 2026-12-09: "no need for these steps; just the preview on screen, and Send sends the offer letter"): the
  // letter's PDF preview is made as soon as a template is chosen and nothing is missing; Send offer makes the letter and emails it at once.
  // rule-policy: technical offer-send-simple 2026-12-09 owner (OFFER-SEND-SIMPLE): one screen (preview + Send); the server checks are unchanged. No configurable value.
  useEffect(() => {
    if (resend || autoSend || !context || source !== "template" || !letterTemplate || questions.length || letterGaps.length || blocked || busy || preview || step !== "choose") return;
    void showPreview(edited);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resend, autoSend, context, source, letterId, letterGaps.length, blocked, preview, step]);

  const title = resend ? `Send the offer email again: ${name}` : `Send offer letter: ${name}`;
  if (loadError) return <Modal open title={title} onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Close</Button>}><p role="alert" className={ALERT}>{loadError}</p></Modal>;
  if (!context) return <Modal open title={title} onClose={onClose}><p className="text-sm text-foreground-600" role="status">Preparing the letter…</p></Modal>;

  const footer = (() => {
    const cancel = <Button variant="outline" disabled={Boolean(busy)} onClick={onClose}>Cancel</Button>;
    if (step === "confirm") return <><Button variant="outline" disabled={Boolean(busy)} onClick={() => setStep(resend || source === "upload" ? "choose" : "preview")}>Back</Button><Button disabled={Boolean(busy)} onClick={() => void send()} data-testid="offer-send-confirm">{busy || "Send the offer"}</Button></>;
    if (step === "preview") return <>{cancel}
      {questions.length ? <Button variant="outline" disabled={Boolean(busy)} onClick={() => setStep("choose")} data-testid="offer-answers-back">Change the answers</Button> : null}
      <Button icon="ri-send-plane-line" disabled={Boolean(busy) || !ready} onClick={() => void send()} data-testid="offer-send-confirm">{busy || "Send offer"}</Button></>;
    if (step === "edit") return <><Button variant="outline" disabled={Boolean(busy)} onClick={() => setStep("preview")}>Back</Button>
      {edited ? <Button variant="outline" disabled={Boolean(busy)} onClick={() => { setEdited(null); void showPreview(null); }} data-testid="offer-edit-discard">Discard my changes</Button> : null}
      <Button disabled={Boolean(busy) || draftLeft.length > 0} onClick={() => void showPreview(draft)} data-testid="offer-edit-preview">{busy || "Preview with my changes"}</Button></>;
    if (resend || source === "upload") return <>{cancel}<Button icon="ri-send-plane-line" disabled={!ready || Boolean(busy)} onClick={() => void send()} data-testid="offer-send-confirm">{busy || (resend ? "Send again" : "Send offer")}</Button></>;
    return <>{cancel}<Button disabled={!ready || Boolean(busy)} onClick={() => void showPreview(edited)} data-testid="offer-preview-next">{busy || "Show the letter"}</Button></>;
  })();

  return (
    <Modal closable={!busy} open width="max-w-5xl" title={title} onClose={() => { if (!busy) onClose(); }} footer={footer}>
      <div className="space-y-4" data-testid="offer-send-dialog">
        {blocked ? <p role="alert" className={ALERT} data-testid="offer-blocked">{blocked}</p> : null}
        {busy ? <p role="status" className="text-sm text-foreground-600">{busy}</p> : null}

        {step === "confirm" ? (
          <div className="space-y-3" data-testid="offer-confirm">
            <p className="text-sm text-foreground-800">This sends <strong>one email to {email}</strong> with {resend ? "the offer that is already out" : "the offer letter"} and a personal sign-in link.</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-foreground-700">
              {resend ? null : <li>{source === "template"
                ? <>The letter is made from <strong>{letterTemplate?.name}</strong>{edited ? <> <strong>with your edits</strong></> : null} and saved as a PDF against {name}, exactly as previewed. Editing the template later does not change it{edited ? "; the template itself was not changed by your edits" : ""}.</>
                : <>The PDF <strong>{file?.name}</strong> is checked and saved against {name}.</>}</li>}
              <li>A login is created for them if they do not have one. The link lets them choose their own password; it works once, for {hrNumber("hrms.staff_account_link_days", 7)} days. No password is emailed.</li>
              <li>Until they are Active they can only see and sign their offer letter and see their own documents.</li>
              <li>If the email cannot be sent, nothing is changed and no login is left behind.</li>
            </ul>
          </div>
        ) : step === "preview" && preview ? (
          <div className="space-y-2" data-testid="offer-pdf-preview">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-sm text-foreground-800">The letter <strong>{name}</strong> will receive at <strong>{email}</strong>, with a personal sign-in link.</p>
              {letters.length > 1 ? <Select className="w-auto" value={letterId} aria-label="Offer letter template" onChange={(e) => { setEdited(null); setPreview(null); setStep("choose"); setLetterId(e.target.value); }} data-testid="offer-letter-template">
                {letters.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select> : null}
            </div>
            {pdfUrl ? <iframe title="Offer letter preview" src={pdfUrl} className="h-[65vh] w-full rounded-md border border-background-300 bg-white" /> : null}
          </div>
        ) : step === "edit" ? (
          <div className="space-y-3" data-testid="offer-edit-step">
            <p className="text-sm text-foreground-800">Change the text of <strong>this letter only</strong>. The saved template “{letterTemplate?.name}” stays as it is unless you save your version as a new template.</p>
            {/* // rule-policy: technical one-document-form 2026-12-24 owner (ONE-DOCUMENT-FORM): one document form; no configurable value. */}
            {/* ONE-DOCUMENT-FORM: the same editor as the Documents pages. */}<DocumentRichText mode="document" value={draft} onChange={setDraft} minHeight={280} label="Wording of this offer" testId="send-offer-editor" />
            {draftLeft.length ? <p role="alert" className={ALERT} data-testid="offer-edit-placeholders">The letter still has {draftLeft.map((k) => `{{${k}}}`).join(", ")} in it. Fill it in or remove it before previewing.</p> : null}
            <div className="flex flex-wrap items-end gap-2 rounded-md border border-background-200 bg-background-50 p-3">
              <Field label="Save my version as a new template (optional)" hint="Keeps the person's details as typed; replace them with placeholders in Templates › HR if you want to reuse it for others.">
                <TextInput value={saveAs} maxLength={120} placeholder="Template name" onChange={(e) => setSaveAs(e.target.value)} data-testid="offer-save-as-name" />
              </Field>
              <Button size="sm" variant="outline" disabled={Boolean(busy) || !saveAs.trim() || draftLeft.length > 0} onClick={() => void saveAsTemplate()} data-testid="offer-save-as">Save as new template</Button>
              {savedAs ? <p className={`w-full ${NOTICE}`}>Saved as “{savedAs}”. It is listed under <Link to={`${STAFF_TEMPLATES_PATH}?module=hr`} className="font-semibold underline">Templates › HR</Link>.</p> : null}
            </div>
          </div>
        ) : (
          <>
            {resend ? <p className={NOTICE}>The letter already sent stays as it is. This sends the email again{context.letter ? <> (letter: <strong>{context.letter.title}</strong>, from “{context.letter.templateName}”{context.letter.edited ? ", edited" : ""})</> : null} with a new sign-in link; any earlier link stops working.</p> : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Offer letter">
                  <Select value={source === "upload" ? "__upload" : letterId} onChange={(e) => { setEdited(null); setPreview(null); if (e.target.value === "__upload") setSource("upload"); else { setSource("template"); setLetterId(e.target.value); } }} data-testid="offer-letter-template">
                    <option value="">Choose an offer letter template</option>
                    {letters.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    <option value="__upload">Use a PDF I upload instead…</option>
                  </Select>
                </Field>
                <Field label="Email">
                  <Select value={emailId} onChange={(e) => setEmailId(e.target.value)} data-testid="offer-email-template">
                    <option value="">Built-in offer email</option>
                    {emails.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </Select>
                </Field>
              </div>
            )}
            {resend ? (
              <Field label="Email">
                <Select value={emailId} onChange={(e) => setEmailId(e.target.value)} data-testid="offer-email-template">
                  <option value="">Built-in offer email</option>
                  {emails.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
            ) : null}
            {!resend && source === "upload" ? (
              <Field label="Offer letter (PDF)" required hint="7 MB or smaller, not password-protected. It is checked before it is stored.">
                <input type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" data-testid="offer-upload-file" />
              </Field>
            ) : null}
            {!resend && source === "template" && letters.length === 0 ? <p className={ALERT}>There is no offer letter template yet. <Link to={`${STAFF_TEMPLATES_PATH}?module=hr`} className="font-semibold underline">Add one under Templates › HR</Link>, or upload a PDF.</p> : null}
            {!resend && source === "template" && questions.length ? (
              <section className="rounded-md border border-amber-300 bg-amber-50/60 p-3" data-testid="offer-questions"><p className="text-sm font-semibold text-foreground-950">This letter asks</p>
                <AddedFields idPrefix="offer-" fields={questions} answers={answers} errors={Object.fromEntries(Object.entries(asked.problems).filter(([k]) => answers[k] !== undefined))} onChange={(k, v) => { setEdited(null); setPreview(null); setAnswers((a) => ({ ...a, [k]: v })); }} /></section>
            ) : null}
            {!resend && source === "template" && letterGaps.length ? (
              <p role="alert" className={ALERT} data-testid="offer-missing">The letter cannot be sent yet: <strong>{placeholderLabels(letterGaps)}</strong> {letterGaps.length === 1 ? "has" : "have"} no value for {name}. Add {letterGaps.length === 1 ? "it" : "them"} in the pay details or the employment details, or choose another template.</p>
            ) : null}
            {mailGaps.length ? <p role="alert" className={ALERT} data-testid="offer-email-missing">The email template needs <strong>{placeholderLabels(mailGaps)}</strong>, which {name} does not have yet. Choose another email template or fix this one.</p> : null}
            {!resend && source === "template" && letter ? (
              <div>
                <p className="mb-1.5 text-label font-medium text-foreground-800">Letter: {letter.subject}{edited ? " (with your edits)" : ""}</p>
                <div className="max-h-[36vh] overflow-y-auto rounded-md border border-background-300 bg-white px-6 py-5 shadow-sm" data-testid="offer-letter-preview">
                  {/* Sanitised by renderMessage (allow-list rebuild) and every value is escaped. */}
                  <div className={TEMPLATE_PROSE} dangerouslySetInnerHTML={{ __html: edited ?? letter.html }} />
                </div>
                <p className="mt-1 text-xs text-foreground-600">Next, the letter is shown as the PDF the person will receive; you can edit it there.</p>
              </div>
            ) : null}
            {mail ? (
              <details className="rounded-md border border-background-200 bg-background-50 px-3 py-2">
                <summary className="cursor-pointer text-label font-medium text-foreground-800">Email preview: {mail.subject}</summary>
                <div className={`mt-2 ${TEMPLATE_PROSE}`} data-testid="offer-email-preview" dangerouslySetInnerHTML={{ __html: mail.html }} />
              </details>
            ) : null}
          </>
        )}
        {error ? <p role="alert" className={ALERT} data-testid="offer-send-error">{error}</p> : null}
      </div>
    </Modal>
  );
}
