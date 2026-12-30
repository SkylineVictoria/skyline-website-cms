import { brandText } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeUsi, validateUsi } from "../../../../supabase/functions/_shared/validation/identifiers";
import { cleanUsiDocument, USI_DOCUMENTS, usiDocument, usiDocumentProblems, type UsiDocumentField } from "../../../../supabase/functions/_shared/validation/usi-documents";
import { isUsiConnectionError, isUsiRefusal, UsiCallError, usiConsent, usiCountries, usiCreate, usiLocate, usiNameMatchApply, usiNameSet, usiServiceStatus, usiState, usiVerify, type UsiServiceStatus, type UsiState } from "@/lib/usi";
import SearchableSelect from "@/components/ui/SearchableSelect";
import UsiCheckRows from "@/components/shared/application-form/UsiCheckRows";
import UsiNameFields, { UsiRegistryName } from "@/components/shared/application-form/UsiNameFields";
import CorrectStudentName from "@/components/students/CorrectStudentName";
import { sameUsiName, usiDraftName, usiDraftProblem, usiNameDraft, usiNameMatchNote, usiNameMatchPendingNote, usiNameMatchUndoneNote, usiNameText, type UsiNameDraft } from "@/lib/usiCheck";
import DatePicker from "@/components/ui/DatePicker";

type Tone = "ok" | "warn" | "bad" | "info";
const TONE: Record<Tone, string> = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-900",
  warn: "border-amber-200 bg-amber-50 text-amber-950",
  bad: "border-red-200 bg-red-50 text-red-900",
  info: "border-background-200 bg-background-100 text-foreground-800",
};
const BUTTON = "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-background-300 bg-background-50 px-3 text-xs font-medium text-foreground-800 transition-colors hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-50";
const INPUT = "h-9 w-full rounded-lg border border-background-300 bg-background-50 px-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40";
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Melbourne" }) : "";

/**
 * The USI checks under the USI field (USI-SERVICE, 2026-11-23): Verify against the USI Registry, "I don't know my USI" (Locate, with the
 * student's permission) and "I don't have a USI" (Create by SLIT staff with the student's permission and an identity document).
 * The name and date of birth checked are the application's saved answers (the server reads them), so `beforeCall` saves the form first.
 * Document numbers live only in this component's state until the request is sent, and are cleared right after.
 */
export default function UsiPanel({ applicationId, usi, onUsi, beforeCall, readOnly = false, documentPrefill, onName }: {
  applicationId: string;
  /** The USI field's current value. */
  usi: string;
  /** Puts a found or created USI into the USI field. */
  onUsi: (usi: string) => void;
  /** Saves the form so the server checks the latest answers. */
  beforeCall?: () => Promise<unknown>;
  readOnly?: boolean;
  /** Values to start a document with (e.g. the passport number already on the application), per document type. */
  documentPrefill?: () => Partial<Record<string, Record<string, string>>>;
  /** USI-NAME-RETRY: the name was updated to the one the USI matched with (or put back): the form shows it (already saved). */
  onName?: (name: { first_name: string; middle_name: string; last_name: string }) => void;
}) {
  const [state, setState] = useState<UsiState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<"" | "verify" | "locate" | "create" | "consent">("");
  // USI-TOKEN-REGION: retry = the USI Registry could not be reached; "Try again" runs that check once more with a new ATO sign-in.
  const [note, setNote] = useState<{ tone: Tone; text: string; items?: string[]; retry?: "verify" | "locate" } | null>(null);
  // USI-TOKEN-REGION (owner 2026-12-21): after a refusal (signed out, not allowed) nothing runs by itself again on this visit.
  const refused = useRef(false);
  const [path, setPath] = useState<"" | "locate" | "create">("");
  const [docType, setDocType] = useState("visa");
  const [docValues, setDocValues] = useState<Record<string, string>>({});
  const [docErrors, setDocErrors] = useState<Record<string, string>>({});
  const [town, setTown] = useState("");
  const [countries, setCountries] = useState<{ code: string; name: string }[] | null>(null);
  const [countryCode, setCountryCode] = useState("");
  const [needCountry, setNeedCountry] = useState(false);
  // USI-REGISTRY-NAME: the "Name as on the student's USI account" fields (null: the saved USI name, else the name last sent).
  const [nameDraft, setNameDraft] = useState<UsiNameDraft | null>(null);
  const [nameProblem, setNameProblem] = useState("");

  // USI-PROD: test mode and whether this application may reach the Registry (the server refuses the same cases).
  const [svc, setSvc] = useState<UsiServiceStatus | null>(null);
  const [svcError, setSvcError] = useState(false);
  useEffect(() => {
    let live = true;
    setSvc(null); setSvcError(false);
    // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
    usiServiceStatus(applicationId).then((r) => { if (live) setSvc(r); }, () => { if (live) setSvcError(true); });
    return () => { live = false; };
  }, [applicationId]);
  const registryOpen = !!svc?.canUseRegistry;
  const createOpen = registryOpen && !!svc?.canCreate;

  const reload = useCallback(() => usiState(applicationId).then((s) => { setState(s); setLoadError(""); }, (e: Error) => setLoadError(e.message)), [applicationId]);
  useEffect(() => { void reload(); }, [reload]);
  useDataChanged(reload); // LIVE-DATA: reload when data changes

  const current = normalizeUsi(usi);
  const formatProblem = current ? validateUsi(current) : "";
  const forThisUsi = !!state?.usi && state.usi === current;
  const permitted = !!state?.consentAt;
  const isStaff = state?.role === "staff";
  // USI-LOCKED-STAFF (owner 2026-12-07): an Admin / RTO Manager can still Verify and Find on a locked form; the server writes the result
  // (application_usi, and a found USI into the student's details), so nothing goes through the form. Create stays with editable forms.
  const staffOnLocked = readOnly && isStaff && !!state?.canVerify;
  const canAct = (!readOnly || staffOnLocked) && !!state && state.role !== "viewer";
  // USI-FIND-FIX (owner 2026-12-07: "the panel must always say why Find can't run"): the first reason Find is off, never a silent button.
  // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
  const findBlocked = !svc ? (svcError ? "The USI service status could not be read. Try again later." : "Checking the USI service…")
    : !registryOpen ? (svc.reason || (svc.testMode ? "USI checks are in test mode and this is not a TEST application." : "The USI service cannot be used for this application."))
    // USI-WIZARD-LOCATE (owner 2026-12-08): the student or agent searches from the wizard's USI screen (it asks "Is this yours?").
    : !isStaff ? "Search the USI Registry from the USI screen of the application wizard."
    : !state?.canVerify ? "Only an Admin or RTO Manager can search the USI Registry."
    : !permitted ? "Tick the student's permission above first."
    : !state?.canLocate ? "The USI Registry cannot be searched for this application."
    : "";

  const run = async <T,>(kind: typeof busy, fn: () => Promise<T>): Promise<T | null> => {
    setBusy(kind); setNote(null);
    try { await beforeCall?.(); return await fn(); }
    catch (e) {
      const err = e as UsiCallError;
      const missing = Array.isArray(err.body?.missing) ? (err.body.missing as string[]) : undefined;
      if (isUsiRefusal(e)) refused.current = true;
      const retry = isUsiConnectionError(e) && (kind === "verify" || kind === "locate") ? kind : undefined;
      // rule-policy: technical usi-find-fix 2026-12-07 owner (USI-FIND-FIX): the USI panel says why Find cannot run and lists missing fields by name; wording only, no configurable value.
      setNote({ tone: err.code === "rate_limited" || retry ? "warn" : "bad", text: missing?.length ? "Add these to the application first, then try again:" : err.message || "That could not be done.", items: missing, retry });
      if (err.body?.problems && typeof err.body.problems === "object") setDocErrors(err.body.problems as Record<string, string>);
      if (Array.isArray(err.body?.errors) && err.body.errors.length) setNote({ tone: "bad", text: "The USI Registry did not create the USI.", items: (err.body.errors as { code: string; message: string }[]).map((x) => `${x.message} (USI ${x.code})`) });
      if (Array.isArray(err.body?.missing) && (err.body.missing as string[]).includes("the country of birth")) { setNeedCountry(true); if (!countries) void usiCountries().then(setCountries, () => undefined); }
      return null;
    } finally { setBusy(""); void reload(); }
  };

  // USI-NAME-RETRY (owner 2026-12-08): when Verify matched only after changing the name with the student's own words, the name is
  // updated at once (drafts directly; submitted / enrolled through "Correct student name", Admin / RTO Manager), audit-logged, with Undo.
  const [nameNote, setNameNote] = useState<{ tone: Tone; text: string; undo: boolean } | null>(null);
  const nameApplied = useRef(false);
  const autoVerified = useRef(false);
  const applyName = async (undo: boolean) => {
    nameApplied.current = true;
    try {
      const s = await usiNameMatchApply(applicationId, undo);
      setState(s);
      const m = s.nameMatch;
      if (m) {
        const n = undo ? m.from : m.to;
        onName?.({ first_name: n.firstName, middle_name: n.middleName, last_name: n.familyName });
        setNameNote(undo ? { tone: "info", text: `${usiNameMatchUndoneNote(m)} ${usiNameMatchPendingNote(m)}`, undo: false } : { tone: "ok", text: usiNameMatchNote(m), undo: true });
      }
    } catch (e) { setNameNote({ tone: "warn", text: (e as Error).message, undo: false }); }
  };
  const nameMatchAction = (undo: boolean) => void (async () => { setBusy("verify"); await applyName(undo); setBusy(""); })();

  const verify = (fresh = false) => void run("verify", async () => {
    const r = await usiVerify(applicationId, current, fresh);
    if (r.outcome === "valid" && r.nameMatch) { await applyName(false); return; }
    // USI-MISMATCH-DETAIL (owner 2026-12-08): a mismatch is explained field by field under the badge (UsiCheckRows), not here.
    if (r.outcome === "mismatch") return;
    const text = r.outcome === "valid" ? "Verified: the USI matches the student's name and date of birth."
      : r.outcome === "deactivated" ? "This USI has been deactivated by the USI Registry. The student must use their current USI, or contact the Registry."
      : "No USI record was found for this number. Check the 10 characters.";
    setNote({ tone: r.outcome === "valid" ? "ok" : "bad", text });
  });

  // USI-REGISTRY-NAME (owner 2026-12-08): the name as on the USI account is used by Verify / Find (never the passport name on the
  // application); "Use this name for the USI" takes the Registry's name from Find. Both verify straight away.
  const sentName = state?.sent ? { first_name: state.sent.firstName, last_name: state.sent.familyName ?? state.sent.singleName } : {};
  const draft = nameDraft ?? usiNameDraft(state?.usiName, sentName);
  const verifyWithName = (source: "typed" | "registry") => void (async () => {
    if (!state) return;
    const next = source === "registry" && state.registryName ? state.registryName : usiDraftName(draft);
    if (source === "typed") {
      const problem = usiDraftProblem(draft);
      if (problem) { setNameProblem(problem); return; }
    }
    setNameProblem("");
    if (!sameUsiName(next, state.usiName)) {
      setBusy("verify");
      try { setState(await usiNameSet(applicationId, next, source)); setNameDraft(null); }
      catch (e) { setNameProblem((e as Error).message); setBusy(""); return; }
      setBusy("");
    }
    verify();
  })();
  const clearUsiName = () => void (async () => {
    setBusy("verify");
    try { setState(await usiNameSet(applicationId, {})); setNameDraft(null); }
    catch (e) { setNote({ tone: "bad", text: (e as Error).message }); setBusy(""); return; }
    setBusy("");
    verify();
  })();
  // On open (Admin / RTO Manager): a USI not verified yet, changed since, or a name mismatch from before the retries is checked at once;
  // a check that matched with a changed name updates the name once (not after an Undo).
  useEffect(() => {
    if (autoVerified.current || refused.current || !state || !svc || busy) return;
    if (!canAct || !state.canVerify || !registryOpen || !current || formatProblem) return;
    autoVerified.current = true;
    const retryable = state.status === "mismatch" && !state.attempts?.length && state.matches.dateOfBirth === "Match" && (state.matches.firstName === "NoMatch" || state.matches.familyName === "NoMatch");
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    if (!(!forThisUsi || !state.status || state.status === "stale" || state.detailsChanged || retryable)) return;
    // USI-TOKEN-REGION (owner 2026-12-21; 403 of 20 Dec): a student or agent may only check before submitting, so who may check is read
    // again first (the application may have been submitted since this panel loaded).
    if (isStaff) { verify(); return; }
    void usiState(applicationId).then((s) => { setState(s); if (s.canVerify && s.role !== "viewer" && !refused.current) verify(); }, () => undefined);
  });
  useEffect(() => {
    const m = state?.nameMatch;
    if (nameApplied.current || busy || !m || !canAct || !state?.canApplyName || m.applied || m.undoneAt || state.status !== "valid") return;
    nameMatchAction(false);
  });

  // rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): the name fields show under a name that did not match; no configurable value.
  const nameFailed = state?.status === "mismatch" && (["firstName", "familyName", "singleName"] as const).some((k) => state.matches[k] === "NoMatch");

  const setPermission = (given: boolean, requestCreate = false) => void (async () => {
    setBusy("consent"); setNote(null);
    try { setState(await usiConsent(applicationId, given, requestCreate)); }
    catch (e) { setNote({ tone: "bad", text: (e as Error).message }); }
    finally { setBusy(""); }
  })();

  const locate = (fresh = false) => void run("locate", async () => {
    const r = await usiLocate(applicationId, false, fresh);
    if (r.outcome === "exact" && r.usi) {
      onUsi(r.usi);
      setPath("");
      setNote({ tone: r.verified?.outcome === "valid" ? "ok" : "warn", text: `USI found: ${r.usi}. It has been put in the USI field${r.verified?.outcome === "valid" ? " and verified" : ""}.` });
    } else {
      const text = r.outcome === "multiple" ? "More than one USI record matches these details. Add the student's middle name, town or city of birth, or check the email address, then try again."
        : r.outcome === "contact_mismatch" ? "A USI record matches the name and date of birth, but not the email or mobile on the application."
        : r.outcome === "partial" ? "No exact match was found. Check the spelling of the name and the date of birth."
        : "No USI was found for these details. If the student has never had a USI, choose \"I don't have a USI\".";
      setNote({ tone: "warn", text, items: [r.message ?? "", ...r.errors.map((x) => x.message)].filter(Boolean) });
    }
  });

  const openCreate = () => {
    setPath("create");
    const pre = documentPrefill?.() ?? {};
    setDocValues(pre[docType] ?? {});
  };
  const create = () => {
    const problems = usiDocumentProblems(docType, docValues);
    setDocErrors(problems);
    if (Object.keys(problems).length) return;
    const doc = { type: docType, values: cleanUsiDocument(docType, docValues) };
    void run("create", async () => {
      const r = await usiCreate(applicationId, doc, { townCityOfBirth: town.trim() || undefined, countryOfBirthCode: countryCode || undefined });
      setDocValues({}); setDocErrors({});   // the document number is never kept
      if (r.usi) {
        onUsi(r.usi);
        setPath("");
        setNote({ tone: "ok", text: `USI created: ${r.usi}${r.verified?.outcome === "valid" ? ", verified" : ""}. It has been put in the USI field.` });
      }
    }).finally(() => setDocValues({}));
  };

  const badge = (): { tone: Tone; text: string } => {
    if (!current) return { tone: "info", text: "No USI entered" };
    if (formatProblem) return { tone: "bad", text: "Not a valid USI" };
    if (!forThisUsi || !state?.status) return { tone: "info", text: "Not verified yet" };
    if (state.status === "stale") return state.reverifyStopped ? { tone: "warn", text: "Details changed: verify again" } : { tone: "warn", text: "Details changed: re-checking" };
    if (state.detailsChanged) return { tone: "warn", text: "Details changed since the check" };
    if (state.status === "valid") return { tone: "ok", text: "Verified" };
    if (state.status === "mismatch") return { tone: "warn", text: [state.matches.firstName === "NoMatch" || state.matches.familyName === "NoMatch" || state.matches.singleName === "NoMatch" ? "Name mismatch" : "", state.matches.dateOfBirth === "NoMatch" ? "Date of birth mismatch" : ""].filter(Boolean).join(" · ") || "Details do not match" };
    if (state.status === "deactivated") return { tone: "bad", text: "Deactivated" };
    return { tone: "bad", text: "Not found" };
  };
  const b = badge();
  const def = usiDocument(docType);
  const fieldInput = (f: UsiDocumentField) => {
    const id = `usi-doc-${f.key}`;
    const value = docValues[f.key] ?? "";
    const set = (v: string) => setDocValues((prev) => ({ ...prev, [f.key]: v }));
    const required = typeof f.required === "function" ? f.required(docValues) : f.required;
    return (
      <label key={f.key} htmlFor={id} className="block text-xs font-medium text-foreground-700">
        {f.label}{required ? <span className="text-primary-600"> *</span> : null}
        {f.kind === "select"
          ? <SearchableSelect id={id} className={`${INPUT} mt-1`} value={value} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{f.options?.map((o) => <option key={o} value={o}>{o}</option>)}</SearchableSelect>
          : f.kind === "date" ? <DatePicker id={id} type="date" className={`${INPUT} mt-1 text-left`} value={value} clearable={!required} onChange={(e) => set(e.target.value)} />
          : <input id={id} type="text" autoComplete="off" className={`${INPUT} mt-1`} value={value} onChange={(e) => set(f.upper ? e.target.value.toUpperCase() : e.target.value)} />}
        {f.help ? <span className="mt-0.5 block font-normal text-foreground-500">{f.help}</span> : null}
        {docErrors[f.key] ? <span role="alert" className="mt-0.5 block font-normal text-red-700">{docErrors[f.key]}</span> : null}
      </label>
    );
  };

  if (loadError) return <p className="text-xs text-foreground-500 md:col-span-2" data-testid="usi-panel-error">USI check unavailable: {loadError}</p>;
  return (
    <section className="space-y-3 rounded-lg border border-background-200 p-3 text-sm md:col-span-2" aria-label="USI check" data-testid="usi-panel" data-usi-gate={svc ? (registryOpen ? "open" : "closed") : svcError ? "closed" : "loading"}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE[b.tone]}`} data-testid="usi-status">{b.text}</span>
        {forThisUsi && state?.environment === "test" ? <span className="rounded-full border border-amber-300 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800" title="Checked against the USI test environment (3PT), not the live Registry">Test environment</span> : null}
        <span className="ml-auto" />
        {canAct && state?.canVerify ? (
          <button type="button" className={PRIMARY} disabled={!!busy || !current || !!formatProblem || !registryOpen} onClick={() => verify()} data-testid="usi-verify">
            <i className={busy === "verify" ? "ri-loader-4-line animate-spin" : "ri-shield-check-line"} aria-hidden="true" />{busy === "verify" ? "Checking…" : "Verify"}
          </button>
        ) : null}
      </div>

      {/* USI-NAME-RETRY (owner 2026-12-08): "Verified. First name updated to HIMANI; GIRISHKUMAR moved to Middle name." with Undo. */}
      {nameNote ? (
        <p role="status" className={`rounded-md border p-2.5 text-xs ${TONE[nameNote.tone]}`} data-testid="usi-name-match">
          {nameNote.text}{nameNote.undo && canAct && state?.canApplyName ? <> <button type="button" className="cursor-pointer font-medium text-primary-700 underline-offset-2 hover:underline" disabled={!!busy} onClick={() => nameMatchAction(true)} data-testid="usi-name-undo">Undo</button></> : null}
        </p>
      ) : forThisUsi && state?.nameMatch && state.status === "valid" ? (
        <p role="status" className={`rounded-md border p-2.5 text-xs ${TONE[state.nameMatch.applied ? "ok" : "info"]}`} data-testid="usi-name-match">
          {state.nameMatch.applied ? usiNameMatchNote(state.nameMatch) : usiNameMatchPendingNote(state.nameMatch)}
          {state.nameMatch.applied && canAct && state.canApplyName ? <> <button type="button" className="cursor-pointer font-medium text-primary-700 underline-offset-2 hover:underline" disabled={!!busy} onClick={() => nameMatchAction(true)} data-testid="usi-name-undo">Undo</button></> : null}
        </p>
      ) : null}

      {state && !isStaff ? (
        <p className="text-xs text-foreground-600" data-testid="usi-auto-note">The USI is checked automatically when the application is submitted. Our admissions team checks it again if needed.</p>
      ) : null}

      {svcError ? (
        /* // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own. */
        <p role="status" className={`rounded-md border p-2.5 text-xs ${TONE.warn}`} data-testid="usi-service-unavailable">USI checks are paused: the USI service status could not be read. Try again later.</p>
      ) : svc?.testMode ? (
        /* // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own. */
        <div role="status" className={`rounded-md border p-2.5 text-xs ${TONE.warn}`} data-testid="usi-test-mode">
          <p className="font-semibold">USI checks are in test mode, results are not real.</p>
          <p className="mt-0.5">{registryOpen ? "This is a TEST application: Verify, Find and Create use the USI test environment." : "Verify, Find and Create are switched off for this application because it is not a TEST application."}</p>
        </div>
      ) : svc && !registryOpen && isStaff ? (
        // rule-policy: technical usi-find-fix 2026-12-07 owner (USI-FIND-FIX): the USI panel says why Find cannot run and lists missing fields by name; wording only, no configurable value.
        <p role="status" className={`rounded-md border p-2.5 text-xs ${TONE.warn}`} data-testid="usi-service-blocked">Verify and Find are off: {svc.reason || "the USI service cannot be used for this application."}</p>
      ) : null}

      {forThisUsi && state?.verifiedAt && state.status !== "stale" ? (
        <div className={`text-xs text-foreground-700${state.status === "mismatch" ? ` rounded-md border p-2.5 ${TONE.warn}` : ""}`} data-testid="usi-check">
          <UsiCheckRows matches={state.matches} sent={state.sent} mismatch={state.status === "mismatch"} isStudent={state.role === "student"} />
          {state.status === "mismatch" && state.detailsChanged ? <p className="mt-1 font-medium" data-testid="usi-details-changed">The name or date of birth has changed since this check: press Verify again.</p> : null}
          {nameFailed && canAct && state.canVerify && registryOpen ? (
            <div className="mt-2 space-y-2 border-t border-amber-200 pt-2" data-testid="usi-fix">
              {state.registryName && !sameUsiName(state.registryName, state.sent) ? <UsiRegistryName state={state} onUse={() => verifyWithName("registry")} busy={busy === "verify"} disabled={!!busy} />
                : state.registryMessage && !state.registryName ? <UsiRegistryName state={state} /> : null}
              <UsiNameFields draft={draft} onChange={(d) => { setNameDraft(d); setNameProblem(""); }} isStudent={false} disabled={!!busy} problem={nameProblem} />
              <button type="button" className={PRIMARY} disabled={!!busy || !current} onClick={() => verifyWithName("typed")} data-testid="usi-verify-again">
                <i className={busy === "verify" ? "ri-loader-4-line animate-spin" : "ri-shield-check-line"} aria-hidden="true" />{busy === "verify" ? "Checking…" : "Verify again"}
              </button>
            </div>
          ) : null}
          {state.usiName ? (
            <p className="mt-1" data-testid="usi-name-used">Checked with the name as on the USI account: <strong className="font-semibold">{usiNameText(state.usiName)}</strong>{state.usiName.source === "registry" ? " (from the USI Registry)" : ""}{state.usiName.byName ? `, set by ${state.usiName.byName}` : ""}.
              {canAct && state.canVerify && registryOpen ? <> <button type="button" className="cursor-pointer font-medium text-primary-700 hover:underline" disabled={!!busy} onClick={clearUsiName} data-testid="usi-name-clear">Use the application's name instead</button></> : null}
            </p>
          ) : null}
          {/* STUDENT-NAME-CORRECT (owner 2026-12-08): the legal name itself is wrong (e.g. middle names in the first name): Admin / RTO Manager. */}
          {state.role === "staff" && canAct && state.status === "mismatch" ? <div className="mt-2"><CorrectStudentName applicationId={applicationId} compact onCorrected={() => void reload()} /></div> : null}
          <p className="mt-1 text-foreground-500">Checked {when(state.verifiedAt)}{state.verifiedByName ? ` by ${state.verifiedByName}` : ""}{state.verifiedByRole === "automatic" ? " (automatic re-check)" : ""}.</p>
        </div>
      ) : null}
      {forThisUsi && state?.status === "stale" ? (
        <p className="text-xs text-amber-900">{state.reverifyStopped
          ? `The name or date of birth changed and the automatic re-check could not finish${state.reverifyLastError ? ` (${state.reverifyLastError})` : ""}. Press Verify.`
          : "The name or date of birth changed after the USI was checked. It is being checked again automatically."}</p>
      ) : null}

      {note ? (
        <div role="status" className={`rounded-md border p-2.5 text-xs ${TONE[note.tone]}`} data-testid="usi-note">
          {note.text}
          {note.items?.length ? <ul className="mt-1 list-disc pl-4">{note.items.map((i) => <li key={i}>{i}</li>)}</ul> : null}
          {note.retry && canAct ? (
            <button type="button" className={`${BUTTON} mt-2`} disabled={!!busy} onClick={() => note.retry === "locate" ? locate(true) : verify(true)} data-testid="usi-search-again">
              <i className={busy === note.retry ? "ri-loader-4-line animate-spin" : "ri-refresh-line"} aria-hidden="true" />{busy === note.retry ? "Searching…" : note.retry === "locate" ? "Search again" : "Verify again"}
            </button>
          ) : null}
        </div>
      ) : null}

      {canAct && state?.canConsent ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <button type="button" className="cursor-pointer font-medium text-primary-700 hover:underline" onClick={() => setPath(path === "locate" ? "" : "locate")} aria-expanded={path === "locate"} data-testid="usi-dont-know">I don't know my USI</button>
          {readOnly ? null : <button type="button" className="cursor-pointer font-medium text-primary-700 hover:underline" onClick={() => path === "create" ? setPath("") : openCreate()} aria-expanded={path === "create"} data-testid="usi-dont-have">I don't have a USI</button>}
        </div>
      ) : null}
      {staffOnLocked ? <p className="text-xs text-foreground-500" data-testid="usi-locked-staff">The form is locked. Verify and Find still work: the result is saved on the server.</p> : null}

      {canAct && (path === "locate" || (path === "create" && !readOnly)) ? (
        <div className="space-y-3 rounded-md border border-background-200 bg-background-100/60 p-3">
          <label className="flex items-start gap-2 text-xs text-foreground-800">
            <input type="checkbox" className="mt-0.5" checked={permitted} disabled={busy === "consent"} onChange={(e) => setPermission(e.target.checked)} data-testid="usi-consent" />
            <span>
              {state?.role === "student" ? brandText("I permit Skyline Institute of Technology to find or create my USI on my behalf with the USI Registry, using the details in this application.")
                : brandText("The student permits Skyline Institute of Technology to find or create their USI on their behalf with the USI Registry, using the details in this application.")}
              {permitted && state?.consentByName ? <span className="block text-foreground-500">Recorded {when(state.consentAt)} by {state.consentByName}.</span> : null}
            </span>
          </label>

          {path === "locate" ? (
            <div className="space-y-1">
              <p className="text-xs text-foreground-600">{brandText("Skyline searches the USI Registry with the student's name, date of birth, gender, town or city of birth and email from this application.")}</p>
              <button type="button" className={PRIMARY} disabled={!!busy || !!findBlocked} onClick={() => locate()} data-testid="usi-locate">
                <i className={busy === "locate" ? "ri-loader-4-line animate-spin" : "ri-search-line"} aria-hidden="true" />{busy === "locate" ? "Searching…" : "Find the USI"}
              </button>
              {/* // rule-policy: technical usi-find-fix 2026-12-07 owner (USI-FIND-FIX): the USI panel says why Find cannot run and lists missing fields by name; wording only, no configurable value. */}
              {findBlocked ? <p className="text-xs text-amber-900" role="status" data-testid="usi-locate-blocked">{findBlocked}</p> : null}
            </div>
          ) : null}

          {path === "create" && !isStaff ? (
            <div className="space-y-1 text-xs text-foreground-700">
              <p>{brandText("SLIT staff create the USI with the student's identity document when they review the application. Add the student's town or city of birth to the application.")}</p>
              {state?.createRequestedAt ? <p className="font-medium text-emerald-800">Requested {when(state.createRequestedAt)}.</p>
                : <button type="button" className={BUTTON} disabled={!permitted || !!busy} onClick={() => setPermission(true, true)} data-testid="usi-request-create">{brandText("Ask Skyline to create the USI")}</button>}
            </div>
          ) : null}

          {path === "create" && isStaff ? (
            <div className="space-y-3">
              {state?.createRequestedAt ? <p className="text-xs text-foreground-600">The student / agency asked for a USI on {when(state.createRequestedAt)}.</p> : null}
              <p className="text-xs text-foreground-600">An identity document is always required. Names and date of birth must match the document exactly. The document number is sent to the USI Registry once and never stored.</p>
              <label className="block text-xs font-medium text-foreground-700" htmlFor="usi-doc-type">Identity document
                <SearchableSelect id="usi-doc-type" className={`${INPUT} mt-1`} value={docType} onChange={(e) => { setDocType(e.target.value); setDocErrors({}); setDocValues((documentPrefill?.() ?? {})[e.target.value] ?? {}); }} data-testid="usi-doc-type">
                  {USI_DOCUMENTS.map((d) => <option key={d.type} value={d.type}>{d.label}</option>)}
                </SearchableSelect>
                {def?.help ? <span className="mt-0.5 block font-normal text-foreground-500">{def.help}</span> : null}
              </label>
              <div className="grid gap-3 sm:grid-cols-2">{def?.fields.map(fieldInput)}</div>
              <label className="block text-xs font-medium text-foreground-700" htmlFor="usi-town">Town / city of birth (only if not on the application)
                <input id="usi-town" className={`${INPUT} mt-1`} value={town} maxLength={50} onChange={(e) => setTown(e.target.value)} autoComplete="off" />
              </label>
              {needCountry ? (
                <label className="block text-xs font-medium text-foreground-700" htmlFor="usi-country">Country of birth (USI list)
                  <SearchableSelect id="usi-country" className={`${INPUT} mt-1`} value={countryCode} disabled={!countries} onChange={(e) => setCountryCode(e.target.value)}>
                    <option value="">{countries ? "Choose…" : "Loading…"}</option>{countries?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </SearchableSelect>
                </label>
              ) : null}
              <button type="button" className={PRIMARY} disabled={!permitted || !!busy || !state?.canCreate || !createOpen} onClick={create} data-testid="usi-create">
                <i className={busy === "create" ? "ri-loader-4-line animate-spin" : "ri-user-add-line"} aria-hidden="true" />{busy === "create" ? "Creating…" : "Create the USI"}
              </button>
              {!permitted ? <p className="text-xs text-foreground-500">Tick the student's permission above first.</p> : null}
              {svc && !svc.testMode && !svc.canCreate && svc.reason ? <p className="text-xs text-foreground-500" data-testid="usi-create-blocked">{svc.reason}</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
