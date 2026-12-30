import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeUsi, validateUsi } from "../../../../supabase/functions/_shared/validation/identifiers";
import { WizardTextField } from "@/components/shared/wizard/fields";
import { isUsiConnectionError, isUsiRefusal, UsiCallError, usiConsent, usiLocate, usiLocateConfirm, usiNameMatchApply, usiNameSet, usiServiceStatus, usiState, usiVerify, type UsiLocateReply, type UsiServiceStatus, type UsiState } from "@/lib/usi";
import UsiCheckRows from "@/components/shared/application-form/UsiCheckRows";
import UsiNameFields, { UsiRegistryName } from "@/components/shared/application-form/UsiNameFields";
import { sameUsiName, usiDraftName, usiDraftProblem, usiNameDraft, usiNameMatchNote, usiNameMatchPendingNote, usiNameMatchUndoneNote, usiNameText, type UsiNameDraft } from "@/lib/usiCheck";

type Tone = "ok" | "warn" | "bad" | "info";
const TONE: Record<Tone, string> = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-900",
  warn: "border-amber-200 bg-amber-50 text-amber-950",
  bad: "border-red-200 bg-red-50 text-red-900",
  info: "border-background-200 bg-background-100 text-foreground-800",
};
// rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
const PRIMARY = "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-semibold text-white transition-colors hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-50";
const BUTTON = "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-background-300 bg-background-50 px-3 text-sm font-medium text-foreground-800 transition-colors hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50";
const LINK = "cursor-pointer font-medium text-primary-700 underline-offset-2 hover:underline";
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Melbourne" }) : "";
const auDate = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };

/** The Registry's Locate result (stored as application_usi.locate_result) as the service names it. */
const LOCATE_RESULT: Record<string, string> = { Exact: "exact", MultipleExact: "multiple", NoMatch: "no_match", SingleNoContactMatch: "contact_mismatch", MultipleNoContactMatch: "contact_mismatch", NoIdenticalStrongPartial: "partial" };
/** Where each detail Locate uses is entered in the wizard (all on Personal details). */
const DETAIL_SCREEN = "personal";

type Found = { usi: string; masked: boolean };
type Note = { tone: Tone; text: string; items?: string[]; retry?: boolean };

/**
 * USI-WIZARD-LOCATE (owner 2026-12-08): the wizard's USI step. Permission first (the USI Act: no Registry search before the tick); then,
 * with the USI field empty, Locate runs by itself with the saved name, date of birth, gender, town / city of birth and email, and a found
 * USI is offered as "Is this yours?" (masked for an agent, who confirms it with the student). Otherwise the reason in plain words, the
 * missing details with a link to their screen, "enter my USI" or "I don't have a USI". A typed USI is verified as soon as it has 10 valid
 * characters. Submitting still re-checks the USI automatically. TEST applications use the USI test environment when it is set up,
 * otherwise only manual entry.
 */
export default function WizardUsiStep({ applicationId, answers, value, error, onUsi, onGoTo, onAnswer, onSave }: {
  applicationId?: string;
  /** The wizard's answers (the name and date of birth shown in "We found a USI for…", and which details are still empty). */
  answers: Record<string, string>;
  value: string;
  error?: string;
  onUsi: (usi: string) => void;
  /** Opens an earlier wizard screen by its id. */
  onGoTo?: (screen: string) => void;
  /** USI-MISMATCH-DETAIL: changes an answer (the name or date of birth corrected right here after a mismatch). */
  onAnswer?: (name: string, value: string) => void;
  /** Saves the wizard's answers (Verify again saves first: the server checks the saved name and date of birth); "" or the problem. */
  onSave?: () => Promise<string>;
}) {
  const [state, setState] = useState<UsiState | null>(null);
  const [svc, setSvc] = useState<UsiServiceStatus | null>(null);
  const [svcError, setSvcError] = useState(false);
  const [busy, setBusy] = useState<"" | "locate" | "verify" | "consent" | "confirm" | "save">("");
  const [saveProblem, setSaveProblem] = useState("");
  // USI-MISMATCH-DETAIL: a checked field (name or date of birth) was edited here since the last check (saved or not).
  const [edited, setEdited] = useState(false);
  // USI-CONSENT-DEFAULT: the box follows the click at once while the permission is saved.
  const [ticking, setTicking] = useState<boolean | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [result, setResult] = useState<{ outcome: string; reply?: UsiLocateReply; missing?: string[]; error?: string } | null>(null);
  const [declined, setDeclined] = useState(false);
  const [verifyNote, setVerifyNote] = useState<Note | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  // USI-REGISTRY-NAME: the "Name as on your USI account" fields (null: not edited, they show the saved USI name or the application's).
  const [nameDraft, setNameDraft] = useState<UsiNameDraft | null>(null);
  const [nameProblem, setNameProblem] = useState("");
  // USI-NAME-RETRY: what happened to the name the USI matched with (updated, with Undo; or undone).
  const [nameNote, setNameNote] = useState<{ tone: Tone; text: string; undo: boolean } | null>(null);
  const nameApplied = useRef(false);
  const autoLocated = useRef(false);
  const verifiedFor = useRef("");
  // USI-TOKEN-REGION (owner 2026-12-21): after a refusal (signed out, not allowed, e.g. the application was just submitted) nothing runs by
  // itself again on this visit; the buttons still work.
  const refused = useRef(false);
  const fieldWrap = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    if (!applicationId) return null;
    try { const s = await usiState(applicationId); setState(s); return s; } catch { return null; }
  }, [applicationId]);
  useEffect(() => {
    if (!applicationId) return;
    let live = true;
    void reload().then((s) => { if (live && s?.locatedUsi) setFound({ usi: s.locatedUsi, masked: s.locatedMasked }); });
    // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
    usiServiceStatus(applicationId).then((r) => { if (live) setSvc(r); }, () => { if (live) setSvcError(true); });
    return () => { live = false; };
  }, [applicationId, reload]);

  const role = state?.role ?? "viewer";
  const isStudent = role === "student";
  const registryOpen = !!svc?.canUseRegistry;
  const permitted = !!state?.consentAt;
  const current = normalizeUsi(value);
  const formatProblem = current.length === 10 ? validateUsi(current) : "";
  const canSearch = registryOpen && !!state?.canVerify;
  const their = isStudent ? "your" : "the student's";

  /* ---------------------------------------------------------------- permission ticked by default */
  // USI-CONSENT-DEFAULT (owner 2026-12-08): the permission starts ticked (recorded like a tick: who / when), so the search starts straight
  // away; once someone unticks it on purpose it stays unticked. The student confirms it again in their declaration when they sign.
  const defaultTicked = useRef(false);
  useEffect(() => {
    if (defaultTicked.current || !applicationId || !state || busy) return;
    if (!state.canConsent || state.consentAt || state.consentWithdrawnAt) return;
    defaultTicked.current = true;
    void setPermission(true, false, true);
  });

  /* ---------------------------------------------------------------- Locate */
  // USI-CONSENT-DEFAULT (owner 2026-12-08): unticking the permission stops any search: a search still running is ignored when it answers
  // (the database keeps nothing from it either, usi_record).
  const searchRun = useRef(0);
  // USI-TOKEN-REGION (owner 2026-12-21): "Search again" (fresh) runs a new search with a new ATO sign-in, with the searching loader.
  const locate = useCallback(async (fresh = false) => {
    if (!applicationId) return;
    const run = ++searchRun.current;
    setBusy("locate"); setNote(null); setResult(null); setFound(null); setDeclined(false);
    try {
      const r = await usiLocate(applicationId, true, fresh);
      if (run !== searchRun.current) return;
      if (r.outcome === "exact" && r.usi) setFound({ usi: r.usi, masked: !!r.masked });
      else if (r.outcome !== "withdrawn") setResult({ outcome: r.outcome, reply: r });
    } catch (e) {
      if (run !== searchRun.current) return;
      const err = e as UsiCallError;
      const missing = Array.isArray(err.body?.missing) ? (err.body.missing as string[]) : undefined;
      if (isUsiRefusal(e)) refused.current = true;
      setResult({ outcome: err.code === "missing_details" ? "missing" : "error", missing, error: err.message });
    } finally { if (run === searchRun.current) { setBusy(""); void reload(); } }
  }, [applicationId, reload]);

  // Once permitted, with the USI field empty and the Registry open, search by itself (once per visit, and never again after a search
  // already ran for this application: Locate is limited per application and day; "Search again" is there for that).
  useEffect(() => {
    if (autoLocated.current || refused.current || !state || !svc || busy) return;
    if (!permitted || !canSearch || !state.canLocate || current || state.locatedAt || state.locatedUsi) return;
    autoLocated.current = true;
    void locate();
  }, [state, svc, busy, permitted, canSearch, current, locate]);

  // USI-SEARCH-LOADER (owner 2026-12-17): the "Searching the USI Registry…" loader shows from the moment the step opens (while the
  // application's USI state, the service check and the default permission load, until the automatic search answers), not only once
  // the search call starts; the USI field stays locked while a search is coming or running so nothing is typed over it.
  const loadingStart = !!applicationId && (!state || (!svc && !svcError));
  const consentComing = !!state && !permitted && state.canConsent && !state.consentWithdrawnAt && (!defaultTicked.current || busy === "consent");
  const autoComing = !!state && !!svc && !autoLocated.current && canSearch && state.canLocate && !current && !state.locatedAt && !state.locatedUsi && (permitted || consentComing);
  const searching = busy === "locate" || loadingStart || autoComing;

  /* ---------------------------------------------------------------- name from the USI check */
  // USI-NAME-RETRY (owner 2026-12-08): when Verify matched only after changing the name with the student's own words (first word of the
  // first name, names swapped, the family name's hyphen / space), the application's name is updated at once (audit-logged) and the
  // wizard's fields follow; Undo puts it back.
  const applyNameMatch = useCallback(async (undo = false) => {
    if (!applicationId) return;
    nameApplied.current = true;
    setBusy("save");
    try {
      const s = await usiNameMatchApply(applicationId, undo);
      setState(s);
      const m = s.nameMatch;
      if (m) {
        const n = undo ? m.from : m.to;
        onAnswer?.("first_name", n.firstName); onAnswer?.("middle_name", n.middleName); onAnswer?.("last_name", n.familyName);
        setNameNote(undo ? { tone: "info", text: `${usiNameMatchUndoneNote(m)} ${usiNameMatchPendingNote(m)}`, undo: false } : { tone: "ok", text: usiNameMatchNote(m), undo: true });
      }
    } catch (e) { setNameNote({ tone: "warn", text: (e as Error).message, undo: false }); }
    finally { setBusy(""); }
  }, [applicationId, onAnswer]);

  /* ---------------------------------------------------------------- Verify */
  const verify = useCallback(async (usi: string, fresh = false) => {
    if (!applicationId) return;
    verifiedFor.current = usi;
    setBusy("verify"); setVerifyNote(null);
    try {
      const r = await usiVerify(applicationId, usi, fresh);
      setEdited(false);
      // The staff panel's messages (UsiPanel). USI-MISMATCH-DETAIL: a mismatch is explained field by field below the field instead.
      const text = r.outcome === "valid" ? "Verified: the USI matches the student's name and date of birth."
        : r.outcome === "deactivated" ? "This USI has been deactivated by the USI Registry. The student must use their current USI, or contact the Registry."
        : "No USI record was found for this number. Check the 10 characters.";
      setVerifyNote(r.outcome === "mismatch" || r.nameMatch ? null : { tone: r.outcome === "valid" ? "ok" : "bad", text });
      if (r.outcome === "valid" && r.nameMatch) await applyNameMatch();
    } catch (e) {
      const err = e as UsiCallError;
      const missing = Array.isArray(err.body?.missing) ? (err.body.missing as string[]) : undefined;
      // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
      if (isUsiRefusal(e)) refused.current = true;
      // USI-TOKEN-REGION: the USI Registry could not be reached (ATO unavailable, or our connection): the message as the server words it
      // for this person, and Try again (a new ATO sign-in).
      // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
      setVerifyNote({ tone: err.code === "rate_limited" || isUsiConnectionError(e) ? "warn" : "bad", text: missing?.length ? "Add these on Personal details first, then verify again:" : err.message || "The USI could not be checked.", items: missing, retry: isUsiConnectionError(e) });
    } finally { setBusy(""); void reload(); }
  }, [applicationId, reload, applyNameMatch]);
  // USI-TOKEN-REGION (owner 2026-12-21; 403 of 20 Dec): an automatic check first reads who may check now (the application may have been
  // submitted meanwhile, when only SLIT staff check it), and never runs after a refusal.
  const autoVerify = useCallback(async (usi: string) => {
    verifiedFor.current = usi;
    const fresh = await reload();
    if (!fresh?.canVerify || refused.current) return;
    await verify(usi);
  }, [reload, verify]);

  // A check that matched with the changed name before this visit (e.g. the automatic check) updates the name once, unless it was undone.
  useEffect(() => {
    const m = state?.nameMatch;
    if (nameApplied.current || busy || !m || !state?.canApplyName || m.applied || m.undoneAt || state.status !== "valid") return;
    void applyNameMatch();
  }, [state, busy, applyNameMatch]);

  // USI-MISMATCH-DETAIL (owner 2026-12-08): after correcting the name or date of birth here, Verify again saves first, then verifies.
  const fix = (name: string, v: string) => { setEdited(true); onAnswer?.(name, v); };
  // USI-REGISTRY-NAME (owner 2026-12-08): the name as on the USI account is saved with the USI check (never over the passport name);
  // false when it could not be saved.
  const draft = nameDraft ?? usiNameDraft(state?.usiName, answers);
  const saveUsiName = async (): Promise<boolean> => {
    if (!applicationId || !state) return false;
    const next = usiDraftName(draft);
    const legal = usiNameDraft(null, answers);
    if (state.usiName ? sameUsiName(next, state.usiName) : sameUsiName(next, usiDraftName(legal))) return true;
    const problem = usiDraftProblem(draft);
    if (problem) { setNameProblem(problem); return false; }
    setNameProblem(""); setBusy("save");
    try { setState(await usiNameSet(applicationId, next)); setNameDraft(null); return true; }
    catch (e) { setNameProblem((e as Error).message); return false; }
    finally { setBusy(""); }
  };
  const takeRegistryName = async () => {
    if (!applicationId || !state?.registryName) return;
    setNameProblem(""); setBusy("save");
    try { setState(await usiNameSet(applicationId, state.registryName, "registry")); setNameDraft(null); }
    catch (e) { setNameProblem((e as Error).message); setBusy(""); return; }
    setBusy("");
    if (current.length === 10 && !formatProblem) await verify(current);
  };
  const clearUsiName = async () => {
    if (!applicationId) return;
    setBusy("save");
    try { setState(await usiNameSet(applicationId, {})); setNameDraft(null); }
    catch (e) { setNote({ tone: "bad", text: (e as Error).message }); setBusy(""); return; }
    setBusy("");
    if (current.length === 10 && !formatProblem && canSearch) await verify(current);
  };
  const searchWithName = async () => { if (await saveUsiName()) await locate(); };
  const verifyAgain = async () => {
    setSaveProblem("");
    if (fixName && !(await saveUsiName())) return;
    if (onSave) {
      setBusy("save");
      const problem = await onSave();
      setBusy("");
      if (problem) { setSaveProblem(`Not checked: ${problem}`); return; }
    }
    await verify(current);
  };

  // A typed USI is verified once it has 10 valid characters (format first), once per value.
  useEffect(() => {
    if (!canSearch || busy || refused.current || current.length !== 10 || formatProblem || verifiedFor.current === current) return;
    // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
    // USI-NAME-RETRY: a name mismatch from before the retries (no attempts kept) is checked again, with the retries.
    const retryable = state?.status === "mismatch" && !state.attempts?.length && state.matches.dateOfBirth === "Match" && (state.matches.firstName === "NoMatch" || state.matches.familyName === "NoMatch");
    if (state?.usi === current && state.status && state.status !== "stale" && !state.detailsChanged && !retryable) { verifiedFor.current = current; return; }
    void autoVerify(current);
  }, [canSearch, busy, current, formatProblem, state, autoVerify]);

  /* ---------------------------------------------------------------- permission, Yes / No, I don't have a USI */
  const setPermission = async (given: boolean, requestCreate = false, byDefault = false) => {
    if (!applicationId) return;
    if (!given) { searchRun.current += 1; setFound(null); setResult(null); }
    setBusy("consent"); setNote(null); setTicking(given);
    try { setState(await usiConsent(applicationId, given, requestCreate, byDefault)); }
    catch (e) { setNote({ tone: "bad", text: (e as Error).message }); }
    finally { setBusy(""); setTicking(null); }
  };
  const answer = async (accept: boolean) => {
    if (!applicationId) return;
    setBusy("confirm"); setNote(null);
    try {
      const usi = await usiLocateConfirm(applicationId, accept);
      setFound(null);
      if (accept && usi) { onUsi(usi); setBusy(""); await verify(usi); return; }
      setDeclined(true);
      onUsi("");
    } catch (e) { setNote({ tone: "bad", text: (e as Error).message }); }
    finally { setBusy(""); void reload(); }
  };
  const focusField = () => fieldWrap.current?.querySelector("input")?.focus();

  /* ---------------------------------------------------------------- the result in plain words */
  const lastOutcome = result?.outcome ?? (state?.locateResult && !found && !current ? LOCATE_RESULT[state.locateResult] ?? null : null);
  const searched = result?.reply?.searched;
  const missingNames = (): string[] => {
    if (result?.missing?.length) return result.missing;
    const out: string[] = [];
    const empty = (n: string) => !String(answers[n] ?? "").trim();
    if (searched ? !searched.middleName : empty("middle_name")) out.push("Middle name (if the student has one)");
    if (searched ? !searched.townOfBirth : empty("place_of_birth")) out.push("Town / city of birth");
    if (searched ? !searched.email : empty("email")) out.push("Email");
    return out;
  };
  const reasonText = (outcome: string): string => {
    switch (outcome) {
      case "multiple": return `More than one record matches: add ${their} middle name or town of birth.`;
      case "contact_mismatch": return "A USI record matches the name and date of birth, but not the email or mobile on the application. Use the email the student gave the USI Registry, or enter the USI.";
      case "partial": return "No exact match was found. Check the spelling of the name and the date of birth.";
      case "no_match": return isStudent ? "No USI was found for your details. If you have never had a USI, choose \"I don't have a USI\"." : "No USI was found for these details. If the student has never had a USI, choose \"I don't have a USI\".";
      case "exact": return isStudent ? "You said the USI found is not yours. Enter your USI, or choose \"I don't have a USI\"." : "The USI found was not the student's. Enter the student's USI, or choose \"I don't have a USI\".";
      case "missing": return "The USI Registry needs more details to search. Add these, then search again:";
      // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
      default: return result?.error || result?.reply?.errors?.[0]?.message || result?.reply?.message || "The USI Registry could not be searched. Enter the USI, or try again later.";
    }
  };
  const listMissing = lastOutcome === "missing" || lastOutcome === "multiple" || lastOutcome === "partial" || lastOutcome === "no_match" || lastOutcome === "contact_mismatch";

  /* ---------------------------------------------------------------- the badge (as the staff panel) */
  // A TEST application without the USI test environment is never sent to a Registry (not on submit either).
  const testOnly = svc?.reasonCode === "test_unavailable";
  const badge = (): { tone: Tone; text: string } | null => {
    if (!current) return null;
    if (current.length < 10) return null;
    if (formatProblem) return { tone: "bad", text: "Not a valid USI" };
    if (busy === "verify") return { tone: "info", text: "Checking…" };
    // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
    if (testOnly) return { tone: "info", text: "Not checked: TEST application" };
    if (!state || state.usi !== current || !state.status) return canSearch ? null : { tone: "info", text: "Checked when the application is submitted" };
    if (state.status === "stale" || state.detailsChanged) return { tone: "warn", text: "Details changed: checked again on submit" };
    // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
    if (state.status === "valid") return { tone: "ok", text: "Verified" };
    if (state.status === "mismatch") return { tone: "warn", text: [state.matches.firstName === "NoMatch" || state.matches.familyName === "NoMatch" || state.matches.singleName === "NoMatch" ? "Name mismatch" : "", state.matches.dateOfBirth === "NoMatch" ? "Date of birth mismatch" : ""].filter(Boolean).join(" · ") || "Details do not match" };
    // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
    if (state.status === "deactivated") return { tone: "bad", text: "Deactivated" };
    return { tone: "bad", text: "Not found" };
  };
  const b = badge();
  // USI-MISMATCH-DETAIL: the last check of this USI did not match; which fields can be corrected here.
  const mismatch = !!state && !formatProblem && state.usi === current && state.status === "mismatch" && busy !== "verify" ? state : null;
  const canFix = !!mismatch && canSearch && !!onAnswer;
  const fixName = !!mismatch && (["firstName", "familyName", "singleName"] as const).some((k) => mismatch.matches[k] === "NoMatch");
  const fixDob = !!mismatch && mismatch.matches.dateOfBirth === "NoMatch";
  const name = [answers.first_name, answers.middle_name, answers.last_name].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ") || "the student";
  const unavailable = svc && !registryOpen ? (svc.reasonCode === "test_unavailable" ? "USI search isn't available for test applications." : svc.reason || "The USI Registry cannot be used for this application.") : "";

  return (
    <div className="space-y-4" data-testid="wizard-usi" data-usi-gate={svc ? (registryOpen ? "open" : "closed") : svcError ? "closed" : "loading"}>
      {applicationId && state && state.role !== "viewer" ? (
        <label className="flex items-start gap-2 rounded-lg border border-background-200 bg-background-100/60 p-3 text-sm text-foreground-800">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary-500" checked={ticking ?? permitted} disabled={(!!busy && busy !== "locate") || !state.canConsent} onChange={(e) => void setPermission(e.target.checked)} data-testid="usi-consent" />
          <span>
            {isStudent ? brandText("I permit Skyline Institute of Technology to find or create my USI with the USI Registry using the details in this application.")
              : brandText("The student permits Skyline Institute of Technology to find or create their USI with the USI Registry using the details in this application.")}
            {permitted && state.consentByName ? <span className="block text-xs text-foreground-500">Recorded {when(state.consentAt)} by {state.consentByName}.</span> : null}
            {!permitted && state.consentWithdrawnAt ? <span className="block text-xs text-foreground-500" data-testid="usi-consent-withdrawn">Unticked {when(state.consentWithdrawnAt)}{state.consentWithdrawnByName ? ` by ${state.consentWithdrawnByName}` : ""}: no search is made.</span> : null}
          </span>
        </label>
      ) : null}

      {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
      {svcError ? <p role="status" className={`rounded-md border p-2.5 text-sm ${TONE.warn}`} data-testid="usi-service-unavailable">USI search is paused: the USI service could not be reached. Enter the USI; it is checked when the application is submitted.</p> : null}
      {unavailable ? <p role="status" className={`rounded-md border p-2.5 text-sm ${TONE.warn}`} data-testid="usi-search-unavailable">{unavailable} Enter the USI below.</p> : null}
      {svc && registryOpen && svc.registryEnvironment === "test" ? <p className="text-xs font-semibold uppercase tracking-wide text-amber-800" data-testid="usi-test-environment">TEST application: the USI test environment is used, results are not real.</p> : null}
      {state && registryOpen && !state.canVerify && state.role === "staff" ? <p className="text-sm text-foreground-600" data-testid="usi-staff-only">Only an Admin or RTO Manager can search the USI Registry. Enter the USI; it is checked when the application is submitted.</p> : null}
      {state && canSearch && !permitted && !current && !searching ? <p className="text-sm text-foreground-600" data-testid="usi-tick-first">Tick the permission above and we search the USI Registry for {their} USI, or enter it below.</p> : null}

      {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
      {searching ? (
        <p role="status" className={`flex items-center gap-2 rounded-md border p-3 text-sm ${TONE.info}`} data-testid="usi-searching"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Searching the USI Registry…</p>
      ) : null}

      {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
      {found ? (
        <div role="status" className={`space-y-3 rounded-md border p-3 text-sm ${TONE.ok}`} data-testid="usi-found">
          <p>We found a USI for <strong>{name}</strong>{answers.dob ? <>, born {auDate(answers.dob)}</> : null}: <strong className="font-mono tracking-wider" data-testid="usi-found-value">{found.usi}</strong>. {isStudent ? "Is this yours?" : "Is this the student's USI?"}</p>
          {state?.locatedUsi ? <UsiRegistryName state={state} /> : null}
          {found.masked ? <p className="text-xs" data-testid="usi-found-masked">Confirm with the student: only they see the whole USI until it is used. Choose Yes only if the student agrees it is theirs.</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={!!busy || !permitted} onClick={() => void answer(true)} data-testid="usi-found-yes">
              <i className={busy === "confirm" ? "ri-loader-4-line animate-spin" : "ri-check-line"} aria-hidden="true" />Yes, use this USI
            </button>
            {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
            <button type="button" className={BUTTON} disabled={!!busy} onClick={() => void answer(false)} data-testid="usi-found-no">No, it's not mine</button>
          </div>
          {!permitted ? <p className="text-xs">Tick the student's permission above first.</p> : null}
        </div>
      ) : null}

      {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
      {!found && !searching && (lastOutcome || declined) ? (
        <div role="status" className={`space-y-2 rounded-md border p-3 text-sm ${TONE.warn}`} data-testid="usi-locate-result" data-outcome={declined ? "declined" : lastOutcome ?? ""}>
          <p>{reasonText(declined ? "exact" : lastOutcome ?? "")}</p>
          {listMissing && missingNames().length ? (
            <ul className="list-disc space-y-0.5 pl-5" data-testid="usi-missing">
              {missingNames().map((m) => (
                <li key={m}>{m}{onGoTo ? <> · <button type="button" className={LINK} onClick={() => onGoTo(DETAIL_SCREEN)}>Add it on Personal details</button></> : null}</li>
              ))}
            </ul>
          ) : null}
          {canSearch && permitted && !declined && (lastOutcome === "no_match" || lastOutcome === "partial") && state?.canLocate ? (
            <div className="space-y-2 border-t border-amber-200 pt-2" data-testid="usi-locate-name">
              <UsiNameFields draft={draft} onChange={(d) => { setNameDraft(d); setNameProblem(""); }} isStudent={isStudent} disabled={!!busy} problem={nameProblem} />
              <button type="button" className={BUTTON} disabled={!!busy} onClick={() => void searchWithName()} data-testid="usi-search-with-name">Search again with this name</button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
            <button type="button" className={LINK} onClick={focusField} data-testid="usi-enter-mine">{isStudent ? "Enter my USI" : "Enter the student's USI"}</button>
            {state?.createRequestedAt ? <span className="text-emerald-900" data-testid="usi-create-requested">{brandText("Asked Skyline to create the USI on")} {when(state.createRequestedAt)}.</span>
              : <button type="button" className={LINK} disabled={!!busy || !permitted} onClick={() => void setPermission(true, true)} data-testid="usi-dont-have">I don't have a USI</button>}
            {canSearch && permitted && lastOutcome !== "exact" ? <button type="button" className={LINK} disabled={!!busy} onClick={() => void locate(true)} data-testid="usi-search-again">Search again</button> : null}
          </div>
          {state?.createRequestedAt ? <p className="text-xs">{brandText("SLIT staff create the USI with")} {their} identity document when they review the application.</p> : null}
        </div>
      ) : null}

      {note ? <p role="alert" className={`rounded-md border p-2.5 text-sm ${TONE[note.tone]}`} data-testid="usi-note">{note.text}</p> : null}

      <div ref={fieldWrap} className="space-y-2">
        {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
        <WizardTextField id="wizard-usi_number" name="usi_number" label="USI number" value={value} error={error || formatProblem || undefined} maxLength={10} upper
          placeholder={searching ? "Searching the USI Registry…" : "10 characters, e.g. BNGH7C75FN"} disabled={searching} onChange={(v) => { setVerifyNote(null); onUsi(v); }} testId="wizard-usi-number" />
        {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
        {b ? <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE[b.tone]}`} data-testid="usi-status">{b.text}</span> : null}
        {/* USI-NAME-RETRY (owner 2026-12-08): "Verified. First name updated to HIMANI; GIRISHKUMAR moved to Middle name." with Undo. */}
        {nameNote ? (
          <p role="status" className={`rounded-md border p-2.5 text-sm ${TONE[nameNote.tone]}`} data-testid="usi-name-match">
            {nameNote.text}{nameNote.undo && state?.canApplyName ? <> <button type="button" className={LINK} disabled={!!busy} onClick={() => void applyNameMatch(true)} data-testid="usi-name-undo">Undo</button></> : null}
          </p>
        ) : state?.nameMatch && state.status === "valid" && current && state.usi === current ? (
          <p role="status" className={`rounded-md border p-2.5 text-sm ${TONE[state.nameMatch.applied ? "ok" : "info"]}`} data-testid="usi-name-match">
            {state.nameMatch.applied ? usiNameMatchNote(state.nameMatch) : usiNameMatchPendingNote(state.nameMatch)}
            {state.nameMatch.applied && state.canApplyName ? <> <button type="button" className={LINK} disabled={!!busy} onClick={() => void applyNameMatch(true)} data-testid="usi-name-undo">Undo</button></> : null}
          </p>
        ) : null}
        {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
        {/* USI-MISMATCH-DETAIL (owner 2026-12-08): one row per field checked with the value sent, which field to fix, the name rules, the
            name / date of birth to correct right here and Verify again (no going back a step). */}
        {mismatch ? (
          <div role="status" className={`space-y-3 rounded-md border p-3 text-sm ${TONE.warn}`} data-testid="usi-mismatch">
            <UsiCheckRows matches={mismatch.matches} sent={mismatch.sent} mismatch isStudent={isStudent}>
              {canFix ? (
                <div className="space-y-3 border-t border-amber-200 pt-3" data-testid="usi-fix">
                  {fixDob ? <p className="text-xs">{isStudent ? "Correct your date of birth here if it is wrong:" : "Correct the student's date of birth here if it is wrong:"}</p> : null}
                  {fixName ? (
                    <>
                      {/* USI-REGISTRY-NAME (owner 2026-12-08): the Registry's name from Find, else the name as on the USI account. */}
                      {state?.registryName && !sameUsiName(state.registryName, mismatch.sent) ? <UsiRegistryName state={state} onUse={() => void takeRegistryName()} busy={busy === "save" || busy === "verify"} disabled={!!busy} />
                        : state?.registryMessage && !state.registryName ? <UsiRegistryName state={state} /> : null}
                      <UsiNameFields draft={draft} onChange={(d) => { setNameDraft(d); setNameProblem(""); setEdited(true); }} isStudent={isStudent} disabled={!!busy} problem={nameProblem} />
                    </>
                  ) : null}
                  {fixDob ? (
                    <div className="max-w-xs">
                      <WizardTextField id="usi-fix-dob" name="usi_fix_dob" label="Date of Birth" type="date" value={answers.dob ?? ""} onChange={(v) => fix("dob", v)} testId="usi-fix-dob" />
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" className={PRIMARY} disabled={!!busy} onClick={() => void verifyAgain()} data-testid="usi-verify-again">
                      <i className={busy === "save" || busy === "verify" ? "ri-loader-4-line animate-spin" : "ri-shield-check-line"} aria-hidden="true" />
                      {busy === "save" ? "Saving…" : busy === "verify" ? "Checking…" : "Verify again"}
                    </button>
                    {mismatch.detailsChanged || edited ? <span className="text-xs" data-testid="usi-details-changed">Changed since the last check.</span> : null}
                  </div>
                  {saveProblem ? <p role="alert" className="text-xs text-red-800" data-testid="usi-save-problem">{saveProblem}</p> : null}
                </div>
              ) : null}
            </UsiCheckRows>
          </div>
        ) : null}
        {state?.usiName && current ? (
          <p className="text-xs text-foreground-600" data-testid="usi-name-used">
            Checked with the name as on the USI account: <strong className="font-semibold">{usiNameText(state.usiName)}</strong>{state.usiName.source === "registry" ? " (from the USI Registry)" : ""}.
            {canSearch ? <> <button type="button" className={LINK} disabled={!!busy} onClick={() => void clearUsiName()} data-testid="usi-name-clear">Use the application's name instead</button></> : null}
          </p>
        ) : null}
        {verifyNote && current === verifiedFor.current ? (
          <div role="status" className={`rounded-md border p-2.5 text-sm ${TONE[verifyNote.tone]}`} data-testid="usi-verify-note">
            {verifyNote.text}
            {verifyNote.items?.length ? <ul className="mt-1 list-disc pl-4">{verifyNote.items.map((i) => <li key={i}>{i}</li>)}</ul> : null}
            {verifyNote.retry && canSearch ? <> <button type="button" className={LINK} disabled={!!busy} onClick={() => void verify(current, true)} data-testid="usi-verify-retry">Try again</button></> : null}
          </div>
        ) : null}
        {!found && !lastOutcome && !declined && canSearch && permitted && !current && state?.locatedAt ? (
          <button type="button" className={LINK} disabled={!!busy} onClick={() => void locate(true)} data-testid="usi-search-again">Search the USI Registry again</button>
        ) : null}
        {testOnly ? null : <p className="text-xs text-foreground-500">The USI is checked again automatically when the application is submitted.</p>}
      </div>
    </div>
  );
}
