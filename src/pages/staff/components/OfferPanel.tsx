import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ConfirmDialog } from "@/components/hr/HrDrawer";
import { fmtDay } from "@/lib/hrTime";
import { ALERT } from "@/components/hr/HrUi";
import ContractSigner, { type ContractSignState } from "@/components/signing/ContractSigner";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, TextInput } from "@/pages/admin/components/ui";
import { formatSignedAt } from "@/lib/signedTime";
import { LinkInvalidError, NoOfferError, myDocumentsLink, type OfferApi, type OfferView } from "@/lib/staffOnboardingApi";
import SignatureInput from "@/components/signing/SignatureInput";


/**
 * The offer letter: read the PDF, type your full name, tick the agreement (wording from the server, stored with the signature) and
 * sign. Afterwards it shows the signed copy. Used by /staff/offer (a private link, `api` carries the token) and by the signed-in
 * person's page before they are Active (`api` uses their session). The staff-onboarding function re-checks every call.
 */
export default function OfferPanel({ api, onInvalid, onSigned, heading = true, acceptViaWizard = false }: {
  api: OfferApi; onInvalid: () => void; onSigned?: (view: OfferView) => void; heading?: boolean;
  /** OFFER-SIGN-LAST: the signed-in person accepts here, adds their details and documents in the wizard, and signs on its last screen. */
  acceptViaWizard?: boolean;
}) {
  const [view, setView] = useState<OfferView | null>(null);
  const [consentText, setConsentText] = useState("");
  const [error, setError] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  // SIGN-LIKE-DOCUSIGN: initials and signature are placed on the contract itself.
  const [initialsState, setInitialsState] = useState<ContractSignState>({ needed: false, initials: "", complete: true, name: "", signature: null });
  const onContract = (s: ContractSignState) => { setInitialsState(s); if (s.needed) { if (s.name) setName(s.name); setSignature(s.signature); } };
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<{ name?: string; consent?: string; signature?: string }>({});
  // STAFF-OFFER-FULL-PART-TIME: Accept (sign) or Decline (optional reason, confirmed once).
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [declined, setDeclined] = useState(false);
  const [showSign, setShowSign] = useState(false);

  const handle = useCallback((e: unknown) => {
    if (e instanceof LinkInvalidError || e instanceof NoOfferError) { onInvalid(); return; }
    setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }, [onInvalid]);

  const loadPdf = useCallback((v: OfferView) => {
    // A short-lived (5 minute) link to the private file: the offer, or the signed copy once signed.
    void api.viewUrl(v.offer.signedAt ? "signed" : "offer").then(setPdfUrl, handle);
  }, [api, handle]);

  useEffect(() => {
    void api.open().then((r) => { setView(r.view); setConsentText(r.consent); loadPdf(r.view); }, handle);
  }, [api, handle, loadPdf]);

  const sign = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problems: { name?: string; consent?: string; signature?: string } = {};
    if (!initialsState.needed && !name.trim()) problems.name = "Type your full name to sign.";
    if (!initialsState.needed && !signature) problems.signature = "Type or draw your signature.";
    if (!agreed) problems.consent = "Tick the box to agree.";
    setFieldError(problems);
    if (problems.name || problems.consent || problems.signature) return;
    // SIGN-INSIDE-CONTRACT: every page initialled first.
    if (!initialsState.complete || (initialsState.needed && !signature)) { setError("Click each yellow tag on the contract to initial every page and sign it."); return; }
    setBusy(true);
    setError("");
    try {
      const r = await api.sign(name.trim(), signature, initialsState.needed ? initialsState.initials : null);
      setView(r.view);
      loadPdf(r.view);
      onSigned?.(r.view);
    } catch (e) { handle(e); } finally { setBusy(false); }
  };

  const [sure, setSure] = useState(false);
  const decline = async () => {
    if (busy) return;
    setSure(false);
    setBusy(true); setError("");
    try { await api.decline(reason.trim()); setDeclined(true); }
    catch (e) { handle(e); } finally { setBusy(false); }
  };


  // Accept: the signature form here when the details and documents are already in; otherwise the document wizard, whose last screen
  // signs the offer (the database signs an offer only after the documents: 20261125001517, owner 2026-11-24 "offer signed last").
  const accept = async () => {
    if (busy) return;
    setBusy(true); setError(""); setDeclining(false);
    try {
      const link = await myDocumentsLink();
      if (link.purpose === "sign" || !link.token) {
        setShowSign(true); setBusy(false);
        window.setTimeout(() => document.querySelector('[data-testid="offer-sign-form"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
        return;
      }
      window.location.assign(`/staff/onboard#t=${link.token}`);
    } catch (e) { handle(e); setBusy(false); }
  };

  if (declined || view?.offer.declinedAt) {
    return (
      <section className="rounded-card border border-background-200 bg-background-50 p-6" data-testid="offer-declined">
        <h1 className="font-heading text-xl font-bold text-foreground-950">You declined the offer</h1>
        <p className="mt-2 text-sm text-foreground-700">Thank you for letting us know. We have recorded your decision and the HR team can see it. If this was a mistake, please contact us.</p>
      </section>
    );
  }

  if (!view) return error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" label="Opening your offer" />;

  const signed = Boolean(view.offer.signedAt);
  const declineForm = (
    <div className="mt-4 max-w-xl rounded-md border border-background-300 p-4" data-testid="offer-decline-form">
      <Field label="Reason (optional)" hint="Shared with the HR team only.">
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3}
          className="w-full rounded-md border border-background-300 px-3 py-2 text-sm" data-testid="offer-decline-reason" />
      </Field>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="danger" disabled={busy} onClick={() => setSure(true)} data-testid="offer-decline-confirm">{busy ? "Sending…" : "Decline the offer"}</Button>
        <ConfirmDialog open={sure} title="Decline this offer?" message="You cannot undo this here. We are told that you declined." confirmLabel="Decline the offer" onCancel={() => setSure(false)} onConfirm={() => void decline()} />
        <Button type="button" variant="outline" disabled={busy} onClick={() => setDeclining(false)}>Cancel</Button>
      </div>
    </div>
  );
  return (
    <>
      {heading ? <>
        <h1 className="font-heading text-2xl font-bold text-foreground-950">{signed ? "Your signed offer" : "Your offer letter"}</h1>
        <p className="mt-1 text-sm text-foreground-600">
          {signed
            ? `Thank you, ${view.offer.signerName ?? view.name}. You signed on ${formatSignedAt(view.offer.signedAt)}. We will email you a copy of the signed letter.`
            : `Hello ${view.name}. Please read the offer letter below. This private link works until ${fmtDay(view.expiresAt)}.`}
        </p>
      </> : (
        <p className="text-sm text-foreground-700" data-testid="offer-status-line">
          {signed ? `You signed this offer on ${formatSignedAt(view.offer.signedAt)}. A copy was emailed to you.` : acceptViaWizard ? "Read the letter, then press Accept (you add your details and documents and sign on the last screen), or Decline." : "Please read the letter, then sign it below."}
        </p>
      )}
      {error ? <p role="alert" className={`mt-4 ${ALERT}`}>{error}</p> : null}

      <section className={`${heading ? "mt-6" : "mt-3"} rounded-card border border-background-200 bg-background-50 p-4`} data-testid="offer-document">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-semibold text-foreground-900">{signed ? "Signed offer letter" : view.offer.filename}</p>
          {/* OFFER-ACCEPT-TOP (owner 2026-12-09: "move Accept or Reject in place of Open the offer PDF; after accepting put him to sign"):
              before signing, Accept / Decline sit here; Accept opens the signature form straight away. */}
          {!signed && !view.readOnly && acceptViaWizard ? (
            <div className="flex flex-wrap items-center gap-2" data-testid="offer-accept-block">
              <Button type="button" icon="ri-check-line" disabled={busy || showSign} data-testid="offer-accept-continue"
                onClick={() => void accept()}>
                {busy ? "Opening…" : showSign ? "Accepted: sign below" : "Accept"}</Button>
              {!declining ? <Button type="button" variant="outline" disabled={busy} onClick={() => { setShowSign(false); setDeclining(true); }} data-testid="offer-decline-open">Decline</Button> : null}
            </div>
          ) : pdfUrl ? (
            <a href={pdfUrl} target="_blank" rel="noopener noreferrer" data-testid="offer-open-pdf"
              className="inline-flex items-center gap-2 rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 transition-colors hover:bg-primary-600">
              <i className="ri-file-pdf-2-line" aria-hidden="true" />
              {signed ? "Open the signed offer PDF" : "Open the offer PDF"}
            </a>
          ) : null}
        </div>
        {pdfUrl ? (
          signed || view.readOnly
            // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value.
            ? <iframe title={signed ? "Signed offer letter" : "Offer letter"} src={pdfUrl} referrerPolicy="no-referrer" className="mt-3 h-[70vh] w-full rounded-md border border-background-200 bg-background-100" />
            : <div className="mt-3"><ContractSigner pdfUrl={pdfUrl} name={name} onChange={onContract} testId="offer-contract" height="h-[70vh]" /></div>
        ) : (
          error ? null : <LoadingState variant="spinner" label="Loading the letter" className="mt-3" />
        )}
        {!signed && acceptViaWizard && declining ? declineForm : null}
        <p className="mt-2 flex flex-wrap gap-3 text-xs text-foreground-600">
          <button type="button" onClick={() => loadPdf(view)} className="cursor-pointer hover:text-foreground-900">Letter not showing? Load it again</button>
          {/* Mobile Safari often shows nothing for a PDF inside a frame: a plain link opens it in a new tab. */}
          {pdfUrl && !signed && acceptViaWizard ? <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="hover:text-foreground-900" data-testid="offer-open-pdf">Open in a new tab</a> : null}
        </p>
      </section>

      {signed || view.readOnly || (acceptViaWizard && !showSign) ? null : (
        <form onSubmit={(e) => void sign(e)} className="mt-6 rounded-card border border-background-200 bg-background-50 p-6" data-testid="offer-sign-form" noValidate>
          <h2 className="font-heading text-lg font-bold text-foreground-950">Sign the offer</h2>
          {initialsState.needed ? (
            // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value.
            <p className="mt-3 text-sm text-foreground-700" data-testid="offer-contract-status">{initialsState.complete ? <>Signed as <strong>{name.trim()}</strong> on every page.</> : "Click each yellow tag on the contract above to initial every page and sign it."}</p>
          ) : <>
          <div className="mt-4 max-w-md">
            <Field label="Your full name" required>
              <TextInput value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={200} aria-invalid={Boolean(fieldError.name)} />
            </Field>
            {fieldError.name ? <p className="mt-1 text-xs text-primary-700" role="alert">{fieldError.name}</p> : null}
          </div>
          <div className="mt-4 text-sm" data-testid="offer-sign-pad">
            <span className="mb-1 block font-medium text-foreground-800">Your signature</span>
            <SignatureInput name={name} testId="offer-signature" onChange={(v) => setSignature(v?.png ?? null)} />
            {fieldError.signature ? <p className="mt-1 text-xs text-primary-700" role="alert">{fieldError.signature}</p> : null}
          </div>
          </>}
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm text-foreground-800">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-background-400 text-primary-600 focus:ring-primary-200" />
            <span>{consentText}</span>
          </label>
          {fieldError.consent ? <p className="mt-1 text-xs text-primary-700" role="alert">{fieldError.consent}</p> : null}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy} data-testid="offer-accept">{busy ? "Signing…" : "Accept and sign the offer"}</Button>
            {acceptViaWizard ? null : !declining ? <Button type="button" variant="outline" disabled={busy} onClick={() => setDeclining(true)} data-testid="offer-decline-open">Decline the offer</Button> : null}
          </div>
          {declining && !acceptViaWizard ? declineForm : null}
        </form>
      )}
    </>
  );
}
