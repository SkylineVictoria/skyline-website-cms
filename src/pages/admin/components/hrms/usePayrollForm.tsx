// PAYROLL-ONE-PLACE (owner 2026-12-29): the one Payroll form of an employee. One Save: Skyline first, then Xero. Used on their page, on the Xero list, and as the next step after "Add as Active now" and an activation.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screens only; what is checked, missing and sent is decided on the server (fixedRules.ts); no configurable value.
// HR-SCREENS-COMPACT (owner 2026-12-29): somebody new gets four short steps; Edit on a card of an employee opens only that part, in place.
// rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): screen layout; no configurable value.
import { brandText } from "@/lib/brandText";
import { formatPhone } from "../../../../../supabase/functions/_shared/validation/phone";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ALERT, DetailsLeft, HEAD, LINK, Message, NOTICE } from "@/components/hr/HrUi";
import EmailField from "@/components/identity/EmailField";
import { isEmailTakenError } from "@/lib/identity/email";
import { Steps } from "@/pages/admin/components/cohorts-simple/batchKit";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox from "@/components/ui/ReasonBox";
import AddressFields from "@/components/shared/wizard/AddressFields";
import FinalButton, { LastStepButtons } from "@/components/hr/FinalButton";
import { TitlePick } from "./JobPicks";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { getPayroll, previewPayroll, savePayroll, xeroCall, xeroMap, type Payroll, type PayrollInput, type TaxForm, type XeroAddResult, type XeroArrived, type XeroStaff } from "@/lib/hrmsApi";
import { bsbBank, employeeProblems, saveEmployee } from "@/lib/employeesApi";
import { hrNumber } from "@/lib/hrRules";
import { WEEKDAY_SHORT, fmtDate, money } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { reasonMissing } from "@/lib/reason";
import { tfnProblem } from "../../../../../supabase/functions/_shared/validation/tfn";
import { DemoTick } from "./DemoTick";
import { ExtrasFields, SuperFields, type ExtraForm, type SuperForm } from "./PayrollSuperFields";
import TaxFields from "./TaxFields";
import { EMPTY_SUPER, JOB_TYPE, PAYROLL_TAX, PAY_WARNING, changeText, detailText, neededText, partOf, stillMissing, superMissing, taxText, tfnText, taxFormOf, xeroBlocked, xeroMatched, type PayPart } from "./xeroText";

export interface PayPerson { firstName: string; lastName: string; email: string; phone: string; /** They sign in with this email. */ hasLogin: boolean }
const PART_KEYS: Record<PayPart, string[]> = { personal: ["dateOfBirth"], contact: ["phone", "address"], job: ["jobTitle", "startDate", "startReason", "startConfirm"], pay: ["payScheduleId", "payBasis", "rate", "hoursWeek", "usualWorkDays", "award", "inXero", "extras"], bank: ["bank"], tax: ["tax"], super: ["super"] };
const STEP_NAMES = ["Personal", "Job and pay", "Bank and super", "Tax and check"], LAST = 3;
/** The step a detail, or a box that is wrong, is on. */
const stepOf = (key: string) => (["firstName", "lastName", "email", "phone", "dateOfBirth", "address", "line1", "line2", "suburb", "state", "postcode"].includes(key) ? 0 : ["jobTitle", "startDate", "startReason", "startWarning", "payScheduleId", "payBasis", "rate", "hoursWeek", "usualWorkDays", "award", "pay"].includes(key) || key.startsWith("extra") ? 1 : ["bank", "accountName", "bsb", "accountNumber", "statementText"].includes(key) || key.startsWith("super") ? 2 : LAST);

type Form = Omit<PayrollInput, "bank" | "tax" | "super" | "extras" | "inXero" | "startConfirm"> & { bank: NonNullable<PayrollInput["bank"]>; tax: TaxForm; inXero: boolean; super: SuperForm; extras: ExtraForm[] };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong."), codeOf = (e: unknown) => (e as { code?: string })?.code ?? "";
const STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"], HOME_KEYS = ["line1", "line2", "suburb", "state", "postcode"] as const, NO_BANK = { accountName: "", bsb: "", accountNumber: "", statementText: brandText("SLIT Pay"), bankName: "" };
const ARRIVED: Record<XeroArrived["state"], { label: string; good: boolean }> = { arrived: { label: "In Xero", good: true }, sent: { label: "Sent. Xero does not show it back", good: true }, blank: { label: "Still blank in Xero", good: false }, other: { label: "Different in Xero", good: false } };
const STALE = 5 * 60_000;
/** What is still blank for them, by detail: from the server, and by looking at the form when Xero is not used yet. */
function leftOf(x: XeroStaff, form: Form, d: Payroll, number: "" | "blank" | "given"): { field: string; label: string }[] {
  if (d.contractor || !form.inXero) return [];
  const p = x.person, matched = xeroMatched(x), fund = !matched || p?.ready?.warnings.some((w) => w.field === "super") ? superMissing(form.super, d.here.super.choice === "smsf" && !!d.here.super.last3) : [], add = fund.length ? [{ field: "super", label: "Super" }] : [];
  if (p) return [...(matched ? p.ready.missing.filter((m) => m.field !== "match" && !(m.field === "tfn" && number === "given")) : stillMissing(p.missingFields.filter((m) => !(number && m.field === "tfn")), { bank: form.bank, number })), ...add];
  const blank: [string, string, boolean][] = [["phone", "Phone", !!form.phone], ["dateOfBirth", "Date of birth", !!form.dateOfBirth], ["address", "Home address", !!form.address.line1], ["jobTitle", "Job title", !!form.jobTitle], ["startDate", "Start date", !!form.startDate], ["payScheduleId", "Pay schedule", !!form.payScheduleId], ["rate", "Pay rate", !!form.rate], ["accountNumber", "Bank account", !!(d.here.bank.last3 || form.bank.accountNumber)], ["taxResidency", "Tax details", !!form.tax.taxResidency]];
  return [...blank.filter(([, , ok]) => !ok).map(([field, label]) => ({ field, label })), ...add];
}
/** The steps to look at: something is left there, or Xero filled a blank that Skyline has not saved yet. The others are skipped. */
const openSteps = (x: XeroStaff, form: Form, d: Payroll, number: "" | "blank" | "given") => { const steps = new Set<number>([...leftOf(x, form, d, number), ...(xeroMatched(x) ? (d.xero.person?.compare ?? []).filter((c) => c.fill && c.state === "missing_here") : [])].map((m) => stepOf(m.field))); return [0, 1, 2, 3].filter((n) => steps.has(n)); };
/** Why nothing can go to Xero for them now ("" when it can). */
const notNow = (x: XeroStaff) => { const p = x.person, matched = xeroMatched(x); return xeroBlocked(x) || (p?.xeroEmployeeId && !matched ? "They have left in Xero. Match them again first." : p?.adding ? "They are being added already. See the result in two minutes." : matched ? "" : !x.calendarName ? "Choose the payroll calendar of their pay schedule in HR › Payroll › Payroll setup first." : !x.hasOrdinaryItem ? "Choose the pay item for ordinary hours in HR › Payroll › Payroll setup first." : ""); };

/** What is saved in Skyline; a blank is filled with what Xero has, so only what nobody knows is asked for. */
function formOf(d: Payroll): Form {
  const h = d.here, now = d.inXeroNow, blanks = new Set((d.xero.person?.compare ?? []).filter((c) => c.fill && c.state === "missing_here").map((c) => c.field)), from = (field: string, mine: string, theirs?: string) => mine || (blanks.has(field) ? theirs ?? "" : "");
  const home = ["", "australia", "au"].includes((h.address.country ?? "").trim().toLowerCase()) ? h.address : null, a: Record<string, string> = (home?.line1 ? home : blanks.has("address") ? now?.address : home) as Record<string, string> ?? {};
  const mine = h.pay.kind === "hourly" || h.pay.kind === "salary", p = mine ? h.pay : blanks.has("pay") && (now?.pay?.kind === "hourly" || now?.pay?.kind === "salary") ? now.pay : null;
  const s = h.super, m = now?.super?.lines === 1 ? now.super.memberships.find((x) => x.id === now.super!.lineId) : now?.super?.lines === 0 && now.super.memberships.length === 1 ? now.super.memberships[0] : undefined, fund = !s.choice && m ? d.choices?.funds.find((f) => f.id === m.fundId && f.type !== "SMSF") : undefined;
  return { phone: from("phone", h.phone, now?.phone), dateOfBirth: from("dateOfBirth", h.dateOfBirth, now?.dateOfBirth), address: { line1: a.line1 ?? "", line2: a.line2 ?? "", suburb: a.suburb ?? "", state: STATES.includes(a.state) ? a.state : "", postcode: a.postcode ?? "" },
    jobTitle: from("jobTitle", h.jobTitle, now?.jobTitle), startDate: from("startDate", h.startDate, now?.startDate), startReason: "", payScheduleId: h.payScheduleId, payBasis: p ? (p.kind as "hourly" | "salary") : "", rate: p?.amount ?? "",
    hoursWeek: h.weeklyHours || (!mine && p?.hoursWeek) || (d.pay.ordinaryHoursWeek === null ? String(d.pay.effectiveOrdinaryHoursWeek ?? "") : ""), usualWorkDays: d.pay.usualWorkDays ?? d.pay.effectiveUsualWorkDays, award: d.pay.award ?? "",
    bank: { ...NO_BANK, accountName: h.bank.accountName, statementText: h.bank.statementText || brandText("SLIT Pay"), bankName: d.bankName }, tax: taxFormOf(h.tax), inXero: d.inXero,
    super: fund ? { ...EMPTY_SUPER, choice: "own", fundId: fund.id, fundName: fund.name, fundAbn: fund.abn, usi: fund.usi, member: m!.number } : { ...EMPTY_SUPER, choice: s.choice, fundId: s.choice === "own" ? s.fundId : "", fundName: s.choice === "default" ? "" : s.fundName, fundAbn: s.choice === "default" ? "" : s.fundAbn, usi: s.usi, member: s.member, accountName: s.accountName, serviceAddress: s.serviceAddress },
    extras: h.extras.filter((x) => !x.removed).map(({ kind, id, amount, description }) => ({ kind, id, amount, description })) };
}

/** Boxes that are saved beside the part "job": the rest of the job (HR-PEOPLE-CLEAR). */
export interface PayBeside { body: ReactNode; /** What is missing there, said under its own box; nothing is saved then. */ check: () => string; save: (jobTitle: string) => Promise<unknown> }
export interface PayrollFormView { title: string; body: ReactNode; footer: ReactNode; busy: boolean; fresh: string }
/** The content of the Payroll drawer, so that it can follow another step in the same drawer. */
export function usePayrollForm({ profileId, added, part, person, beside, onClose, onDone }: { profileId: string | null; /** They were just added or activated: the form may wait. */ added?: boolean; /** Only this part, for the card it belongs to; otherwise the steps. */ part?: PayPart; /** Their name and email, changed with the parts "personal" and "contact". */ person?: PayPerson; beside?: PayBeside; onClose: () => void; onDone?: (text: string) => void }): PayrollFormView {
  const top = useRef<HTMLDivElement>(null), [tries, setTries] = useState(0), steps = !part, [at, setAt] = useState(0), [later, setLater] = useState(-1), [opened, setOpened] = useState<string[]>([]), [more, setMore] = useState(false);
  const [who, setWho] = useState({ firstName: person?.firstName ?? "", lastName: person?.lastName ?? "", email: person?.email ?? "" }), [emailError, setEmailError] = useState<unknown>(null), [emailStops, setEmailStops] = useState(false);
  const [d, setD] = useState<Payroll | null>(null), [form, setForm] = useState<Form | null>(null), [x, setX] = useState<XeroStaff | null>(null), [problems, setProblems] = useState<Record<string, string>>({}), [asked, setAsked] = useState(false);
  const [editBank, setEditBank] = useState(false), [warning, setWarning] = useState(""), [ok, setOk] = useState(false), [busy, setBusy] = useState(""), [error, setError] = useState(""), [failed, setFailed] = useState(""), [looking, setLooking] = useState(false), [dirty, setDirty] = useState(0), [saves, setSaves] = useState(0), [phoneKey, setPhoneKey] = useState(0);
  const [result, setResult] = useState<XeroAddResult | null>(null), [found, setFound] = useState<NonNullable<XeroAddResult["candidates"]> | null>(null);
  // the tax file number lives here until it is sent, then it is cleared, whatever Xero answered
  const [tfn, setTfn] = useState(""), turn = useRef(0);
  const show = useCallback((next: Payroll, keep = false) => { setD(next); setX(next.xero); if (!keep) { setForm(formOf(next)); setEditBank(part === "bank" || !next.here.bank.last3); setOpened([]); setPhoneKey((n) => n + 1); } }, [part]);

  useEffect(() => {
    if (!profileId) return;
    let live = true;
    setD(null); setForm(null); setX(null); setProblems({}); setAsked(false); setWarning(""); setOk(false); setBusy(""); setError(""); setFailed(""); setResult(null); setFound(null); setTfn(""); setDirty(0); setLater(-1); setMore(false);
    void (async () => {
      try {
        let next = await getPayroll(profileId);
        const p = next.xero.person, old = !p?.detailsAt || Date.now() - Date.parse(p.detailsAt) > STALE;
        // what Xero has now is read first, so that nothing is asked twice; without an answer the form still opens
        if (xeroMatched(next.xero) && old) { try { await xeroCall({ action: "details", profileIds: [profileId], quiet: true }); next = await getPayroll(profileId); } catch { /* the last reading is shown */ } }
        if (live) { show(next); const wait = next.xero.person?.pending; setAt(wait && !wait.sending ? LAST : openSteps(next.xero, formOf(next), next, "")[0] ?? (next.contractor || !next.inXero ? 0 : LAST)); }
      } catch (e) { if (live) setError(messageOf(e)); }
    })();
    return () => { live = false; };
  }, [profileId, show]);

  const contractor = !!d?.contractor, numberOnly = !!d?.here.tax.numberRequired, typing = numberOnly ? !!tfn.trim() : form?.tax.tfn === "number", bankTyped = !!form && !!(form.bank.bsb.trim() || form.bank.accountNumber.trim()), h = d?.here;
  const bankChanged = !!form && !!h && editBank && (bankTyped || (h.bank.last3 ? form.bank.accountName.trim() !== h.bank.accountName || form.bank.statementText.trim() !== h.bank.statementText : !!form.bank.accountName.trim()));
  const input = useCallback((confirm: boolean): PayrollInput => {
    const { bank, tax, super: fund, extras, inXero, ...rest } = form!, was = taxFormOf(h!.tax), taxed = Object.fromEntries(Object.entries(tax).filter(([k, v]) => v && (k === "tfn" ? v !== "number" && !numberOnly : v !== was[k as keyof TaxForm])));
    const all: PayrollInput = { ...rest, startConfirm: confirm, ...(bankChanged ? { bank: { ...bank, bankName: bank.bsb.trim() ? bsbBank(bank.bsb) || "" : bank.bankName } } : {}), ...(contractor ? {} : { inXero, ...(Object.keys(taxed).length ? { tax: taxed } : {}), super: fund, extras }) };
    // a card changes only its own part: what is not sent stays as it is
    return part ? (Object.fromEntries(Object.entries(all).filter(([k]) => PART_KEYS[part].includes(k))) as unknown as PayrollInput) : all;
  }, [form, h, bankChanged, contractor, numberOnly, part]);

  // the look ahead: what Save would change in Xero
  useEffect(() => {
    if (!profileId || !form || busy) return;
    const mine = ++turn.current; setLooking(true);
    const timer = window.setTimeout(() => { previewPayroll(profileId, input(true)).then((r) => { if (turn.current !== mine) return; setX(r.xero); if (asked) setProblems((old) => ({ ...r.errors, ...(old.tfn ? { tfn: old.tfn } : {}) })); setLooking(false); }, () => { if (turn.current === mine) setLooking(false); }); }, dirty ? 450 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked only decides whether errors show
  }, [profileId, form, input, busy]);

  const name = d ? showName(d.name) : "", p = x?.person ?? null, rows = p?.compare ?? [], matched = xeroMatched(x), joining = !!form?.inXero && !contractor && !!d?.active;
  /** What this Save sends: everything that differs, or on a card its own part and what Xero has not taken yet. */
  const mine = (field: string, person = p) => !part || partOf(field) === part || (!!person?.pending && !person.pending.sending && person.pending.fields.includes(field));
  const using = !!x?.connected && joining, going = using && matched ? rows.filter((c) => c.send && (c.state === "different" || c.state === "missing_there") && !(typing && c.field === "tfn") && mine(c.field)) : [];
  const missing = (p?.ready?.missing ?? []).filter((m) => m.field !== "match" && !(typing && tfn && !tfnProblem(tfn) && m.field === "tfn")), missingNew = (p?.missingFields ?? []).filter((m) => !(typing && m.field === "tfn")), candidates = found ?? (matched ? [] : p?.candidates ?? []);
  const why = using ? notNow(x!) : "", wants = using && !why && (matched ? going.length > 0 || typing : !missingNew.length && !candidates.length);
  const patch = (next: Partial<Form>) => { setForm((f) => (f ? { ...f, ...next } : f)); setDirty((n) => n + 1); setFailed(""); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in next)))); };
  const clear = (...keys: string[]) => setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !keys.includes(k))));

  const finish = (text: string) => { onDone?.(text); onClose(); };
  /** Opens a step and starts at its top. */
  const go = (n: number) => { setAt(n); window.requestAnimationFrame(() => { const el = top.current; el?.scrollIntoView({ block: "start" }); el?.querySelector<HTMLElement>(`[data-step="${n}"]`)?.focus({ preventScroll: true }); }); };
  /** A box that is wrong is on this step: it is opened, and its text becomes a box. */
  const wrong = (found: Record<string, string>) => { setProblems(found); const keys = Object.keys(found); if (steps && keys.length) setAt(Math.min(...keys.map(stepOf))); if (keys.some((k) => k.startsWith("extra"))) setMore(true); setTries((n) => n + 1); };
  /** Next checks this step only. A blank box stops once: the second press leaves it for later. */
  const next = async () => {
    if (!profileId || !form || !d) return;
    const moved = !!h?.startDate && form.startDate !== h.startDate; setBusy("Checking"); setError("");
    try {
      const r = await previewPayroll(profileId, input(true)); setX(r.xero);
      const bad = Object.fromEntries(Object.entries({ ...r.errors, ...(moved && reasonMissing(form.startReason) ? { startReason: "Write why the start date changes." } : {}) }).filter(([k]) => stepOf(k) === at));
      if (Object.keys(bad).length) { wrong(bad); return; }
      const left = leftOf(r.xero, form, d, typing ? tfnProblem(tfn) ? "blank" : "given" : ""), here = left.filter((m) => stepOf(m.field) === at);
      if (using && here.length && later !== at) { setLater(at); wrong(Object.fromEntries(here.map((m) => [m.field === "address" ? "line1" : m.field, "Still needed."]))); return; }
      setProblems({}); go(openSteps(r.xero, form, d, typing ? tfnProblem(tfn) ? "blank" : "given" : "").find((n) => n > at) ?? LAST);
    } catch (e) { setError(messageOf(e)); } finally { setBusy(""); }
  };
  const save = async () => {
    if (!profileId || !form || !d) return;
    const badNumber = typing ? tfnProblem(tfn) : "", moved = !!h?.startDate && form.startDate !== h.startDate;
    // the number is never kept: a forgotten tick would lose it
    let goes = wants;
    // the last change is still being checked: Save waits for that answer, it never judges older ones
    if (typing && !badNumber && looking && x?.isDemo && !x.person?.demoOk && !ok) {
      setBusy("Checking"); setError("");
      try {
        const r = await previewPayroll(profileId, input(true)), them = r.xero.person; setX(r.xero);
        if (Object.keys(r.errors).length) { wrong(r.errors); setAsked(true); return; }
        goes = using && !notNow(r.xero) && (xeroMatched(r.xero) || (!(them?.missingFields ?? []).some((m) => m.field !== "tfn") && !(found ?? them?.candidates ?? []).length));
      } catch (e) { setError(messageOf(e)); setTries((n) => n + 1); return; } finally { setBusy(""); }
    }
    if (typing && !badNumber && x?.isDemo && goes && !x.person?.demoOk && !ok) { if (steps) setAt(LAST); setProblems((old) => ({ ...old, demo: "Tick this box first. Without it nothing goes to Xero, and the tax file number you typed would be lost." })); setTries((n) => n + 1); setAsked(true); return; }
    if (badNumber || (moved && reasonMissing(form.startReason))) { wrong({ ...problems, ...(badNumber ? { tfn: badNumber } : {}), ...(moved && reasonMissing(form.startReason) ? { startReason: "Write why the start date changes." } : {}) }); setAsked(true); return; }
    // their name and email are kept beside the payroll details: checked first, saved after the rest is known to be right
    const named = !!person && ((part === "personal" && (who.firstName.trim() !== person.firstName || who.lastName.trim() !== person.lastName)) || (part === "contact" && who.email.trim().toLowerCase() !== person.email));
    if (named) { const found = employeeProblems({ ...who, phone: "" }); delete found.phone; if (Object.values(found).some(Boolean)) { wrong(found as Record<string, string>); return; } }
    if (beside?.check()) { setTries((n) => n + 1); return; }
    setBusy("Saving"); setError(""); setFailed(""); setAsked(true); let changed = false;
    // what this screen showed as Xero's values: a change there since then stops the update
    const seen = Object.fromEntries(rows.map((c) => [c.field, c.there]));
    try {
      if (named || beside) { const look = await previewPayroll(profileId, input(true)); if (Object.keys(look.errors).length) { wrong(look.errors); return; } }
      if (named) {
        try { await saveEmployee(profileId, { firstName: who.firstName, lastName: who.lastName, email: who.email, phone: "" }); }
        catch (e) { if (isEmailTakenError(e)) { setEmailError(e); return; } throw e; }
      }
      const r = await savePayroll(profileId, input(!!warning));
      if ("warning" in r) { setWarning(r.warning); if (steps) setAt(1); return; }
      if ("errors" in r) { wrong(r.errors); return; }
      if (beside) await beside.save(form.jobTitle.trim());
      setWarning(""); setProblems({}); setSaves((n) => n + 1); setDirty(0);
      const next = r.payroll, there = next.xero.person, now = xeroMatched(next.xero), pick = (there?.compare ?? []).filter((c) => c.send && (c.state === "different" || c.state === "missing_there") && !(typing && c.field === "tfn") && mine(c.field, there)).map((c) => c.field).concat(typing ? ["tfn"] : []);
      show(next); setAsked(false);
      const lost = typing ? " The tax file number is not kept: type it again then." : "", stop = notNow(next.xero), left = (there?.missingFields ?? []).filter((m) => !(typing && m.field === "tfn"));
      const only = !next.active || next.contractor || !next.inXero ? "Saved." : !next.xero.connected ? brandText(`Saved in Skyline. Xero is not connected.${lost}`) : stop ? brandText(`Saved in Skyline. Not in Xero yet: ${stop}${lost}`) : now && !pick.length ? "Saved." : !now && left.length ? brandText(`Saved in Skyline. Not in Xero yet: ${left.length === 1 ? `${neededText([left[0].label])} is` : `${left.length} details are`} still needed.${lost}`)
        : !now && there?.candidates.length ? brandText(`Saved in Skyline. They may be in Xero already: check the match.${lost}`) : "";
      if (only) { finish(only); return; }
      // the form stays open at the box: a short message was missed, and the person was taken to be in Xero
      if (next.xero.isDemo && !ok && !there?.demoOk) { if (steps) setAt(LAST); setFailed(`Tick the Demo Company box ${part ? "below" : "at the end of this form"}, then press Retry.${lost}`); setProblems({ demo: brandText("Saved in Skyline. Not in Xero yet. Tick this box, then press Retry.") }); return; }
      try {
        if (now) { await xeroCall({ action: "update", profileId, fields: pick, seen: Object.fromEntries(pick.map((f) => [f, seen[f] ?? ""])), confirmDemo: ok, ...(typing ? { taxFileNumber: tfn } : {}) }); finish("Saved here and in Xero."); return; }
        const [one] = (await xeroCall<{ results: XeroAddResult[] }>({ action: "add", profileIds: [profileId], confirmDemo: ok, ...(typing ? { taxFileNumber: tfn } : {}) })).results;
        if (one?.outcome === "added") { const left = one.left ?? []; if (left.length) setFailed(one.reason); else setResult(one); }
        else { if (one?.candidates?.length) setFound(one.candidates); setFailed(one?.reason || "They were not added to Xero."); }
      } catch (e) { changed = codeOf(e) === "changed"; setFailed(changed ? `${messageOf(e)} Both are shown below: press Save again to use yours, or take Xero's.` : messageOf(e)); }
      setTfn(""); // the number leaves the screen as soon as Xero has answered
      const after = await getPayroll(profileId); show(after);
      const other = changed ? after.xero.person?.compare.find((c) => c.send && c.state === "different" && c.there !== (seen[c.field] ?? "")) : undefined; if (other) { setOpened([other.field === "pay" ? "rate" : other.field]); if (steps) setAt(stepOf(other.field)); }
      if (typing && !numberOnly) setForm((f) => (f ? { ...f, tax: { ...f.tax, tfn: after.xero.person?.compare.find((c) => c.field === "tfn")?.there ? "" : "number" } } : f)); // it is typed again: Skyline did not keep it
    } catch (e) { setError(messageOf(e)); } finally { setTfn(""); setBusy(""); setTries((n) => n + 1); }
  };
  const use = async (id: string) => { if (!profileId) return; setBusy("Matching"); setError(""); try { await xeroMap(profileId, id); setFound(null); setFailed(""); try { await xeroCall({ action: "details", profileIds: [profileId] }); } catch { /* read again when the form opens */ } const next = await getPayroll(profileId); setD(next); setX(next.xero); setForm((f) => (dirty && f ? f : formOf(next))); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); } };

  /** What went wrong is brought into view: the message, or the first field that needs another answer. */
  useEffect(() => { if (!tries) return; const at = top.current?.querySelector(problems.demo ? '[data-testid="xero-demo"]' : failed || error ? '[data-testid="payroll-failed"], [data-testid="payroll-error"]' : warning ? '[data-testid="payroll-warning"]' : Object.values(problems).some(Boolean) ? '[data-step]:not([hidden]) [role="alert"]' : "none"); at?.scrollIntoView({ block: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once after each Save, never while somebody types
  }, [tries]);

  const off = !!busy, title = !d ? "Payroll" : result ? `${name} is in Xero` : added ? `Payroll for ${name}` : `Payroll: ${name}`;
  if (!d || !form || !h) return { title, busy: false, fresh: "", body: error ? <p role="alert" className={ALERT} data-testid="payroll-error">{error}</p> : <LoadingState variant="panel" rows={6} label="Loading their payroll details" />, footer: <Button variant="outline" onClick={onClose}>Close</Button> };
  if (result) return { title, busy: false, fresh: "done", footer: <Button onClick={() => finish("Saved here and in Xero.")} data-testid="payroll-close">Close</Button>,
    body: <div className="space-y-4" data-testid="payroll-added"><p className="text-sm text-foreground-800">{result.reason}</p>
      {result.checklist ? <section><h3 className={HEAD}>What Xero has now</h3><ul className="mt-1 divide-y divide-background-200 border-y border-background-200 text-sm" data-testid="payroll-checklist">{result.checklist.map((c) => <li key={c.label} className="flex items-center justify-between gap-3 py-2" data-state={c.state}><span>{c.label}</span>
        <span className={`inline-flex items-center gap-1 text-right ${ARRIVED[c.state].good ? "text-foreground-950" : "font-medium text-primary-700"}`}><i className={ARRIVED[c.state].good ? "ri-check-line" : "ri-error-warning-line"} aria-hidden="true" />{ARRIVED[c.state].label}</span></li>)}</ul></section> : null}</div> };

  const bad = (key: string) => (problems[key] ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700" data-testid={`payroll-error-${key}`}>{problems[key]}</p> : null);
  /** What Xero has, where it is another, and one click to take it. */
  const there = (field: string, take?: () => void) => { const c = using && matched ? rows.find((r) => r.field === field) : undefined; if (!c?.there || c.state === "same" || c.state === "unread") return null;
    return <p className="mt-1 text-xs text-foreground-700" data-testid={`payroll-xero-${field}`}>Xero now: {detailText(field, c.there)}{c.note ? `. ${c.note}.` : ""}{take && c.fill ? <> <button type="button" className={LINK} disabled={off} onClick={take} data-testid={`payroll-take-${field}`}>Use Xero's</button></> : null}</p>; };
  const now = d.inXeroNow, need = using;
  const text = (key: "rate" | "hoursWeek" | "dateOfBirth" | "startDate", label: string, props: Record<string, unknown> = {}, hint?: string) => <div><Field label={label} required={need} hint={hint}><TextInput value={form[key]} disabled={off} aria-invalid={!!problems[key]} onChange={(e) => { patch({ [key]: e.target.value }); if (key === "startDate") setWarning(""); }} data-testid={`payroll-${key}`} {...props} /></Field>{bad(key)}{key === "rate" ? there("pay", now?.pay?.amount ? () => { setOpened((o) => [...o, "rate"]); patch({ payBasis: now.pay!.kind === "salary" ? "salary" : "hourly", rate: now.pay!.amount, ...(now.pay!.hoursWeek ? { hoursWeek: now.pay!.hoursWeek } : {}) }); } : undefined) : key === "hoursWeek" ? null : there(key, () => { setOpened((o) => [...o, key]); patch({ [key]: String(now?.[key] ?? "") }); })}</div>;
  const home = (next: Partial<Form["address"]>) => { patch({ address: { ...form.address, ...next } }); clear(...HOME_KEYS); };
  const bank = (key: "accountName" | "bsb" | "accountNumber" | "statementText", label: string, props: Record<string, unknown> = {}) => <div><Field label={label} required={need && !h.bank.last3 && key !== "statementText"}><TextInput value={form.bank[key]} disabled={off} autoComplete="off" aria-invalid={!!problems[key]} onChange={(e) => { patch({ bank: { ...form.bank, [key]: e.target.value } }); clear("accountName", "bsb", "accountNumber", "statementText"); }} data-testid={`payroll-${key}`} {...props} /></Field>{bad(key)}</div>;
  const moved = !!h.startDate && form.startDate !== h.startDate, inXeroTfn = rows.find((c) => c.field === "tfn")?.there === "In Xero", tfnNow = numberOnly && inXeroTfn && !h.tax.tfnGivenAt ? "In Xero" : tfnText(h.tax, inXeroTfn), taxAsk = (f: keyof TaxForm) => (h.tax.whm ? f === "studyLoan" || f === "tfn" || (f === "jobType" && !h.tax.jobType) : f === "jobType" ? !h.tax.jobType : true);
  // every detail that is missing is named before Save, also what is only on this form so far
  const number = !typing ? "" as const : tfnProblem(tfn) ? "blank" as const : "given" as const, needed = stillMissing(missingNew, { bank: form.bank, number }), noSuper = joining && (matched ? !!p?.ready?.warnings.some((w) => w.field === "super") : true) ? superMissing(form.super, h.super.choice === "smsf" && !!h.super.last3) : [], left = x ? leftOf(x, form, d, number) : [];
  const words = going.map((c) => changeText(c)).concat(typing ? ["tax file number"] : []), payrollOwn = using && matched ? rows.filter((c) => c.state === "payroll" && c.here && mine(c.field)) : [], elsewhere = missingNew.filter((m) => ["firstName", "lastName", "email"].includes(m.field));
  const plan = !joining ? "" : !x?.connected ? brandText("Xero is not connected, so this is saved in Skyline only.") : why || (matched ? (words.length ? `${words.join(", ").replace(/^./, (c) => c.toUpperCase())}` : "Nothing changes in Xero.") : candidates.length ? "" : needed.length ? "Not added yet." : `${name} is added with everything on this form.`);
  const canFind = !x?.connected ? "Connect Xero to look up a fund." : "", names = Object.fromEntries(h.extras.map((e) => [`${e.kind}:${e.id}`, e.name]));

  /** What Skyline has already is text with Change; Change, a mistake or a blank makes it a box. On a card everything is a box. */
  const known = (key: string, label: string, value: string, box: ReactNode, wide = false) => {
    const shut = steps && !!value && !opened.includes(key) && !problems[key] && !(key === "rate" && problems.payBasis);
    if (!shut) return <div key={key} className={`min-w-0 ${wide ? "sm:col-span-2" : ""}`}>{box}</div>;
    return <div key={key} className="min-w-0 border-b border-background-200 pb-2 sm:col-span-2" data-testid={`payroll-known-${key}`}><div className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0 break-words text-foreground-900"><span className="block text-xs font-medium text-foreground-600">{label}</span>{value}</span>
      <button type="button" className={`${LINK} shrink-0`} disabled={off} aria-label={`Change ${label.toLowerCase()}`} onClick={() => setOpened((o) => [...o, key])} data-testid={`payroll-change-${key}`}>Change</button></div>{there(key === "rate" ? "pay" : key, key === "rate" || !(key in (now ?? {})) || key === "address" ? undefined : () => { setOpened((o) => [...o, key]); patch({ [key]: String((now as Record<string, unknown>)[key] ?? "") }); setPhoneKey((n) => n + 1); })}</div>;
  };
  const day = (v: string) => (v ? fmtDate(v, { day: "numeric", month: "short", year: "numeric" }) : ""), schedule = d.schedules.find((s) => s.id === h.payScheduleId), taxed = taxText(h.tax), superSaved = !!h.super.choice && !superMissing({ ...EMPTY_SUPER, ...h.super, bsb: "", accountNumber: "" }, !!h.super.last3).length;
  const part_ = (id: string, heading: string, children: ReactNode, note?: ReactNode) => <section className="space-y-3" data-testid={id}>{heading && steps ? <h3 className={HEAD}>{heading}</h3> : null}{note ? <p className="text-xs text-foreground-600">{note}</p> : null}{children}</section>;
  // boxes beside the phone and the address are as high as they are
  const grid = (children: ReactNode, high = false) => <div className={`grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 ${high ? "[&_input]:min-h-[46px]" : ""}`}>{children}</div>;
  const nameBox = (key: "firstName" | "lastName", label: string) => <div><Field label={label} required><TextInput value={who[key]} maxLength={100} disabled={off} autoComplete="off" aria-invalid={!!problems[key]} onChange={(e) => { setWho((w) => ({ ...w, [key]: e.target.value })); clear(key); }} data-testid={`payroll-${key}`} /></Field>{bad(key)}{there(key)}</div>;

  const birth = known("dateOfBirth", "Date of birth", day(h.dateOfBirth), text("dateOfBirth", "Date of birth", { type: "date" }));
  const phone = known("phone", "Phone", h.phone, <><p className="mb-1.5 text-label font-medium text-foreground-800">Phone {need ? <span className="text-primary-600">*</span> : null}</p><PhoneInput key={`phone-${phoneKey}`} id="payroll-phone" name="payroll_phone" value={form.phone} locked={off} invalid={!!problems.phone} onChange={(v) => patch({ phone: v })} testId="payroll-phone" />{bad("phone")}{there("phone", () => { patch({ phone: now?.phone ?? "" }); setPhoneKey((n) => n + 1); })}</>);
  const address = <div className="min-w-0 sm:col-span-2" key="address">
    {/* rule-policy: technical payroll-address-tfn 2026-12-29 owner (PAYROLL-ADDRESS-TFN): the address is searched and picked, as in the application form; typed only when the search is unavailable; the rules are in fixedRules.ts; no configurable value. */}
    <fieldset disabled={off} className="min-w-0"><AddressFields key={`address-${phoneKey}`} idPrefix="payroll-address-" testIdPrefix="payroll-" searchOnly australiaOnly searchLabel="Home address" value={{ street: form.address.line1, line2: form.address.line2, suburb: form.address.suburb, state: form.address.state, postcode: form.address.postcode, country: "Australia" }}
      errors={{ street: problems.line1, line2: problems.line2, suburb: problems.suburb, state: problems.state, postcode: problems.postcode }} onChange={(field, value) => { if (field !== "country") home({ [field === "street" ? "line1" : field]: value }); }}
      onPick={(pick) => home({ line1: pick.line, line2: pick.line2, suburb: pick.suburb, state: pick.state.toUpperCase(), postcode: pick.postcode })} /></fieldset>
    {h.address.line1 && form.address.line1 === h.address.line1 && !(form.address.suburb && form.address.state && form.address.postcode) ? <p className="mt-1 text-xs text-foreground-700" data-testid="payroll-address-part">Saved now, not complete: {[h.address.line2, h.address.line1, h.address.suburb, h.address.state, h.address.postcode].filter(Boolean).join(", ")}</p> : null}
    {there("address", now?.address ? () => { setPhoneKey((n) => n + 1); home({ line1: now.address!.line1 ?? "", line2: now.address!.line2 ?? "", suburb: now.address!.suburb ?? "", state: now.address!.state ?? "", postcode: now.address!.postcode ?? "" }); } : undefined)}</div>;
  const inXeroTick = contractor ? null : <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-500" checked={form.inXero} disabled={off} onChange={(e) => patch({ inXero: e.target.checked })} data-testid="payroll-in-xero" /><span><b className="font-semibold">Paid through Xero payroll</b><span className="block text-foreground-600">{brandText("Off: everything is saved in Skyline and nothing goes to Xero.")}</span></span></label>;
  const jobBoxes = <>{known("jobTitle", "Job title", h.jobTitle, <div><TitlePick value={form.jobTitle} onChange={(jobTitle) => patch({ jobTitle })} disabled={off} required={need} invalid={!!problems.jobTitle} testId="payroll-jobTitle" />{bad("jobTitle")}{there("jobTitle")}</div>)}{d.active ? known("startDate", "Start date", day(h.startDate), text("startDate", "Start date", { type: "date" })) : null}
      {moved ? <div className="sm:col-span-2"><ReasonBox rows={2} value={form.startReason} onChange={(startReason) => patch({ startReason })} label="Why the start date changes" testId="payroll-startReason" />{bad("startReason")}</div> : null}
      {warning ? <div className="sm:col-span-2"><Message strong title={warning} testId="payroll-warning">Check the date, or press Save anyway.</Message></div> : null}</>;
  const jobPay = part_("payroll-job", "", <>
    {grid(<>{steps ? jobBoxes : null}{known("payScheduleId", "Pay schedule", schedule ? `${schedule.name} (${schedule.frequency})` : "", <><Field label="Pay schedule" required={need} hint={d.schedules.length ? undefined : "No pay schedules yet: add one under HR › Settings."}><Select value={form.payScheduleId} disabled={off} onChange={(e) => patch({ payScheduleId: e.target.value })} data-testid="payroll-payScheduleId"><option value="">{h.payScheduleId ? "Choose…" : "Not on a schedule"}</option>{d.schedules.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.frequency})</option>)}</Select></Field>{bad("payScheduleId")}</>)}
      {known("hoursWeek", "Weekly hours", h.weeklyHours ? `${h.weeklyHours} hours` : "", text("hoursWeek", "Weekly hours", { inputMode: "decimal" }, `At most ${hrNumber("hrms.staff_weekly_hours_cap", 80)}.`))}
      {known("rate", "Pay", h.pay.amount && h.pay.kind ? (h.pay.kind === "salary" ? `Salary ${money(h.pay.amount)} a year` : `Hourly ${money(h.pay.amount)}`) : "", grid(<>
        <div><Field label="Hourly or salary" required={need}><Select value={form.payBasis} disabled={off} onChange={(e) => patch({ payBasis: e.target.value as Form["payBasis"], rate: "" })} data-testid="payroll-payBasis"><option value="">Choose…</option><option value="hourly">Hourly</option><option value="salary">Salary (annual)</option></Select></Field>{bad("payBasis")}</div>
        {text("rate", form.payBasis === "salary" ? "Annual salary (AUD)" : form.payBasis === "hourly" ? "Hourly rate (AUD)" : "Pay rate (AUD)", { inputMode: "decimal" })}</>), true)}</>)}
    {going.some((c) => c.field === "pay") ? <p className={NOTICE} data-testid="payroll-pay-warning">{PAY_WARNING}</p> : null}
    {inXeroTick}
    <details className="group text-sm" open={more} onToggle={(e) => setMore(e.currentTarget.open)} data-testid="payroll-more"><summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded font-medium text-foreground-800 hover:text-foreground-950 [&::-webkit-details-marker]:hidden"><i className="ri-arrow-right-s-line text-base leading-none transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />More options<span className="font-normal text-foreground-600">work days, award{contractor || !x?.connected ? "" : ", regular extras"}</span></summary><div className="mt-3 space-y-4 border-l-2 border-background-200 pl-4">
      <fieldset><legend className="mb-1.5 text-label font-medium text-foreground-800">Usual work days</legend><div className="flex flex-wrap gap-3">{[1, 2, 3, 4, 5, 6, 7].map((n) => <label key={n} className="inline-flex items-center gap-1"><input type="checkbox" className="accent-primary-500" disabled={off} checked={form.usualWorkDays.includes(n)} onChange={() => patch({ usualWorkDays: form.usualWorkDays.includes(n) ? form.usualWorkDays.filter((q) => q !== n) : [...form.usualWorkDays, n].sort() })} /> {WEEKDAY_SHORT[n]}</label>)}</div></fieldset>
      <Field label="Award (optional)"><TextInput maxLength={150} disabled={off} value={form.award} onChange={(e) => patch({ award: e.target.value })} data-testid="payroll-award" /></Field>
      {contractor || !x?.connected ? null : <section className="space-y-2" data-testid="payroll-extras-part"><h4 className="text-label font-medium text-foreground-800">Regular extras</h4><p className="text-xs text-foreground-600">{brandText("A fixed amount in every pay. Skyline changes only the lines it added.")}</p><ExtrasFields value={form.extras} onChange={(extras) => { patch({ extras }); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !k.startsWith("extra")))); }} choices={d.choices} names={names} problems={problems} disabled={off} />{there("extras")}</section>}</div></details></>);
  const bankPart = part_("payroll-bank", "Bank account", h.bank.last3 && !editBank ? <><p className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="payroll-bank-now"><span className="min-w-0 break-words">{h.bank.accountName}, BSB {h.bank.bsb}, account ending {h.bank.last3}</span><button type="button" className={LINK} aria-label="Change bank account" disabled={off} onClick={() => setEditBank(true)} data-testid="payroll-bank-change">Change</button></p>{there("bank")}</>
    : <>{grid(<>{bank("accountName", "Account name", { maxLength: 100, placeholder: "As shown on the bank account" })}{bank("statementText", "Statement text", { maxLength: 18 })}{bank("bsb", "BSB", { maxLength: 7, inputMode: "numeric", placeholder: h.bank.last3 ? h.bank.bsb : "062-000" })}{bank("accountNumber", "Account number", { maxLength: 12, inputMode: "numeric", placeholder: h.bank.last3 ? `Ending ${h.bank.last3}, stays when left blank` : "12345678" })}</>)}{there("bank")}</>);
  const superPart = contractor ? null : part_("payroll-super-part", "Super", known("super", "Super", superSaved ? h.super.text : "", <><SuperFields value={form.super} onChange={(next) => { patch({ super: { ...form.super, ...next } }); clear("super", "superChoice", "superFund", "superMember", "superFundName", "superFundAbn", "superBsb", "superAccount", "superAccountName", "superServiceAddress"); }} choices={d.choices} saved={h.super} problems={problems} disabled={off} canFind={canFind} required={need} />{there("super")}</>));
  const taxShut = steps && !!taxed && !opened.includes("tax") && !["taxResidency", "taxThreshold", "studyLoan", "jobType"].some((k) => problems[k]);
  const taxPart = contractor ? null : part_("payroll-tax", "Tax", <>{taxShut ? known("tax", "Tax", taxed, null) : null}<TaxFields value={form.tax} onChange={(next) => { patch({ tax: { ...form.tax, ...next } }); clear(...Object.keys(next)); }} ask={(f) => taxAsk(f) && (f === "tfn" || !taxShut)} problems={problems} disabled={off} tfn={tfn} onTfn={(v) => { setTfn(v); setDirty((n) => n + 1); clear("tfn"); }} number={numberOnly ? { has: h.tax.tfnGivenAt || inXeroTfn ? tfnNow : "", why: !joining ? "" : matched ? "Tax file number missing" : "Tax file number needed" } : null} known={tfnNow === "Not given yet" ? (need ? undefined : "Not given yet") : `Leave as it is (${tfnNow.replace(/^None/, "none")})`} numberOff={using && !why ? "" : "A number is typed when they can go to Xero."} />
    {taxShut ? null : there("tax")}<p className="text-xs text-foreground-600">{h.tax.jobType ? `Job type for tax: ${JOB_TYPE[h.tax.jobType].toLowerCase()}, from their employment. ` : ""}{h.tax.whm ? "Working holiday visa: payroll sets their tax in Xero. " : ""}{PAYROLL_TAX}</p></>);

  // what will be saved, in three lines, before the one Save
  const fund = form.super.choice === "default" ? "our default fund" : form.super.fundName || "no fund yet", sum: [string, string][] = [
    [STEP_NAMES[0], [form.phone ? formatPhone(form.phone) : "", form.dateOfBirth ? `Born ${day(form.dateOfBirth)}` : "", form.address.line1 ? `${[form.address.line2, form.address.line1].filter(Boolean).join(", ")}, ${form.address.suburb}` : ""].filter(Boolean).join(" · ")],
    [STEP_NAMES[1], [form.jobTitle, form.rate ? `${form.payBasis === "salary" ? "Salary" : "Hourly"} ${money(form.rate)}` : "", form.hoursWeek ? `${form.hoursWeek} hours a week` : ""].filter(Boolean).join(" · ")],
    [STEP_NAMES[2], [form.bank.accountNumber.trim() ? `Account ending ${form.bank.accountNumber.replace(/\D/g, "").slice(-3)}` : h.bank.last3 ? `Account ending ${h.bank.last3}` : "", contractor || !form.super.choice ? "" : `Super: ${fund}`].filter(Boolean).join(" · ")]];
  const onStep = (n: number) => left.filter((m) => stepOf(m.field) === n);
  const summary = <section data-testid="payroll-summary"><h3 className={HEAD}>What is saved</h3><dl className="mt-1 divide-y divide-background-200 border-y border-background-200 text-sm">{sum.map(([label, value], n) => <div key={label} className="flex items-start justify-between gap-3 py-2"><div className="min-w-0"><dt className="text-xs font-medium text-foreground-600">{label}</dt><dd className="break-words text-foreground-900">{value || "Nothing yet"}{onStep(n).length ? <span className="ml-1.5 font-medium text-primary-700">{onStep(n).length} left</span> : null}</dd></div>
    <button type="button" className={`${LINK} shrink-0`} disabled={off} aria-label={`Open step ${n + 1}, ${label}`} onClick={() => go(n)} data-testid={`payroll-summary-${n}`}>Open</button></div>)}</dl></section>;
  const demo = x?.isDemo && wants && !x.person?.demoOk ? <><DemoTick checked={ok} onChange={(on) => { setOk(on); clear("demo"); }} />{bad("demo")}{ok || problems.demo ? null : <p className="text-xs text-foreground-700">{brandText("Without the tick it is saved in Skyline only.")}</p>}</> : null;
  const planPart = joining ? <section className={`space-y-2 ${part ? "border-t border-background-200 pt-3" : ""}`} aria-live="polite" data-testid="payroll-plan"><h3 className={part ? "text-label font-medium text-foreground-800" : HEAD}>What Save changes in Xero{x?.tenantName ? ` (${x.tenantName})` : ""}</h3>
    {looking && !x ? <p className="text-sm text-foreground-600">Checking…</p> : <div className={`text-sm text-foreground-900 transition-opacity ${looking ? "opacity-60" : ""}`} aria-busy={looking} data-testid="payroll-changes">{plan}{!matched && !why && !candidates.length && x?.connected ? <DetailsLeft items={needed.map((m) => m.label)} /> : null}</div>}
    {payrollOwn.length ? <p className="text-xs text-foreground-700">Payroll changes these in Xero: {payrollOwn.map((c) => c.label.toLowerCase()).join(", ")}.</p> : null}
    {!part && matched && missing.length ? <div className="text-sm text-foreground-900" data-testid="payroll-missing">Still needed to be paid.<DetailsLeft items={missing.map((m) => m.label)} /></div> : null}
    {(!part || part === "super") && x?.connected && !why && noSuper.length ? <div className="text-sm text-foreground-900" data-testid="payroll-super-missing">Super is not complete. The law requires it.<DetailsLeft items={noSuper.map((t) => t.replace(/^./, (c) => c.toUpperCase()))} /></div> : null}
    {demo}</section> : null;
  const step = (n: number, children: ReactNode) => <div key={n} data-step={n} tabIndex={-1} hidden={at !== n} role="group" aria-label={`Step ${n + 1} of 4: ${STEP_NAMES[n]}`} className="space-y-5 outline-none" data-testid={`payroll-step-${n + 1}`}>{children}
    {n < LAST && later === n && onStep(n).length ? <p role="status" className="text-sm text-foreground-800" data-testid="payroll-step-left">{onStep(n).length} {onStep(n).length === 1 ? "detail" : "details"} left. Press Next again to add {onStep(n).length === 1 ? "it" : "them"} later.</p> : null}</div>;

  const body = <div ref={top} className="space-y-4" data-testid="payroll-form">
    {steps ? <Steps steps={STEP_NAMES} at={at} done={[0, 1, 2, 3].map((n) => (joining ? !onStep(n).length : n < at) && n !== at)} onPick={off ? undefined : go} compact /> : null}
    {error ? <p role="alert" className={ALERT} data-testid="payroll-error">{error}</p> : null}
    {failed ? <Message strong title={brandText("Saved in Skyline. Not in Xero yet.")} testId="payroll-failed">{failed}</Message>
      : p?.pending && !p.pending.sending ? <Message title="Not in Xero yet." testId="payroll-pending">{p.pending.reason}</Message> : null}
    {candidates.length ? <div className={NOTICE} data-testid="payroll-candidates"><p className="font-semibold">They may be in Xero already.</p><p>A second employee is never made. If it is somebody else, payroll adds this person in Xero.</p>
      {candidates.map((c) => <p key={c.id} className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{c.name}{c.email ? ` · ${c.email}` : ""}</span><Button size="sm" disabled={off} onClick={() => void use(c.id)} data-testid={`payroll-use-${c.id}`}>Use this match</Button></p>)}</div> : null}
    {contractor && !part ? <p className={NOTICE} data-testid="payroll-contractor">{brandText("A subcontractor is not paid through Xero payroll. Their details are saved in Skyline only.")}</p> : null}
    {elsewhere.length && !part ? <Message title="Their name or email is missing.">Add it on their page, under Details.</Message> : null}
    {part === "personal" ? grid(<>{nameBox("firstName", "First name")}{nameBox("lastName", "Last name")}{birth}</>) : null}
    {part === "contact" ? grid(<><div>{person?.hasLogin ? <Field label="Email" hint="They sign in with this email, so it stays."><TextInput value={who.email} disabled readOnly data-testid="payroll-email" /></Field>
      : <><Field label="Email" required><EmailField value={who.email} onChange={(email) => { setWho((w) => ({ ...w, email })); setEmailError(null); clear("email"); }} kind="hr_staff" context="admin" recordId={profileId} savedEmail={person?.email ?? null} serverError={emailError} onStatusChange={(_status, blocking) => setEmailStops(blocking)} aria-invalid={!!problems.email} disabled={off} maxLength={254} autoComplete="off" inputMode="email" data-testid="payroll-email" /></Field>{bad("email")}{there("email")}</>}</div>{phone}{address}</>, true) : null}
    {part === "job" ? part_("payroll-job", "", <>{grid(jobBoxes)}{beside?.body}</>) : part === "pay" ? jobPay : part === "bank" ? bankPart : part === "tax" ? taxPart : part === "super" ? superPart : null}
    {steps ? <>{step(0, part_("payroll-contact", "", grid(<>{phone}{birth}{address}</>, true)))}{step(1, jobPay)}{step(2, <>{bankPart}{superPart}</>)}{step(LAST, <>{taxPart}{summary}{planPart}</>)}</> : planPart}
    {Object.values(problems).some(Boolean) && asked ? <p role="alert" className={ALERT} data-testid="payroll-check">Nothing was saved. Check the {steps ? "boxes" : "box"} marked above.</p> : null}
  </div>;
  const saving = part || at === LAST || warning || failed, size = part ? "sm" as const : "md" as const;
  const others = <><Button variant="outline" size={size} disabled={off} onClick={onClose} data-testid="payroll-cancel">{added && !saves ? "Later" : failed ? "Close" : "Cancel"}</Button>
    {steps && at > 0 ? <Button variant="outline" disabled={off} onClick={() => go(at - 1)} data-testid="payroll-back">Back</Button> : null}</>;
  // the last step: Save is apart, and the place of Next stays empty (FinalButton.tsx)
  const final = <FinalButton size={size} disabled={off || emailStops} onPress={() => void save()} data-testid="payroll-save">{off ? `${busy}…` : warning ? "Save anyway" : (failed || (p?.pending && !p.pending.sending)) && !dirty ? "Retry" : "Save"}</FinalButton>;
  const footer = !saving ? <>{others}<Button key="next" disabled={off} onClick={() => void next()} data-testid="payroll-next">{off ? `${busy}…` : "Next"}</Button></> : steps ? <LastStepButtons final={final}>{others}</LastStepButtons> : <>{others}{final}</>;
  return { title, body, footer, busy: off, fresh: String(saves) };
}

