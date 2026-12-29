// PAYROLL-ONE-PLACE (owner 2026-12-29): the one Payroll form of an employee. One Save: Skyline first, then Xero. Used on their page, on the Xero list, and as the next step after "Add as Active now" and an activation.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screens only; what is checked, missing and sent is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ALERT, HEAD, LINK, NOTICE } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox from "@/components/ui/ReasonBox";
import AddressFields from "@/components/shared/wizard/AddressFields";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { getPayroll, previewPayroll, savePayroll, xeroCall, xeroMap, type Payroll, type PayrollInput, type TaxForm, type XeroAddResult, type XeroArrived, type XeroStaff } from "@/lib/hrmsApi";
import { bsbBank } from "@/lib/employeesApi";
import { hrNumber } from "@/lib/hrRules";
import { WEEKDAY_SHORT } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { reasonMissing } from "@/lib/reason";
import { tfnProblem } from "../../../../../supabase/functions/_shared/validation/tfn";
import { DemoTick } from "./DemoTick";
import { ExtrasFields, SuperFields, type ExtraForm, type SuperForm } from "./PayrollSuperFields";
import TaxFields from "./TaxFields";
import { EMPTY_SUPER, JOB_TYPE, PAYROLL_TAX, PAY_WARNING, changeText, detailText, neededText, stillMissing, superMissing, tfnText, taxFormOf, xeroBlocked, xeroMatched } from "./xeroText";

type Form = Omit<PayrollInput, "bank" | "tax" | "super" | "extras" | "inXero" | "startConfirm"> & { bank: NonNullable<PayrollInput["bank"]>; tax: TaxForm; inXero: boolean; super: SuperForm; extras: ExtraForm[] };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong."), codeOf = (e: unknown) => (e as { code?: string })?.code ?? "";
const STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"], HOME_KEYS = ["line1", "line2", "suburb", "state", "postcode"] as const, NO_BANK = { accountName: "", bsb: "", accountNumber: "", statementText: "SLIT Pay", bankName: "" };
const ARRIVED: Record<XeroArrived["state"], { label: string; good: boolean }> = { arrived: { label: "In Xero", good: true }, sent: { label: "Sent. Xero does not show it back", good: true }, blank: { label: "Still blank in Xero", good: false }, other: { label: "Different in Xero", good: false } };
const STALE = 5 * 60_000;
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
    bank: { ...NO_BANK, accountName: h.bank.accountName, statementText: h.bank.statementText || "SLIT Pay", bankName: d.bankName }, tax: taxFormOf(h.tax), inXero: d.inXero,
    super: fund ? { ...EMPTY_SUPER, choice: "own", fundId: fund.id, fundName: fund.name, fundAbn: fund.abn, usi: fund.usi, member: m!.number } : { ...EMPTY_SUPER, choice: s.choice, fundId: s.choice === "own" ? s.fundId : "", fundName: s.choice === "default" ? "" : s.fundName, fundAbn: s.choice === "default" ? "" : s.fundAbn, usi: s.usi, member: s.member, accountName: s.accountName, serviceAddress: s.serviceAddress },
    extras: h.extras.filter((x) => !x.removed).map(({ kind, id, amount, description }) => ({ kind, id, amount, description })) };
}

export interface PayrollFormView { title: string; body: ReactNode; footer: ReactNode; busy: boolean; fresh: string }
/** The content of the Payroll drawer, so that it can follow another step in the same drawer. */
export function usePayrollForm({ profileId, added, onClose, onDone }: { profileId: string | null; /** They were just added or activated: the form may wait. */ added?: boolean; onClose: () => void; onDone?: (text: string) => void }): PayrollFormView {
  const top = useRef<HTMLDivElement>(null), [tries, setTries] = useState(0);
  const [d, setD] = useState<Payroll | null>(null), [form, setForm] = useState<Form | null>(null), [x, setX] = useState<XeroStaff | null>(null), [problems, setProblems] = useState<Record<string, string>>({}), [asked, setAsked] = useState(false);
  const [editBank, setEditBank] = useState(false), [warning, setWarning] = useState(""), [ok, setOk] = useState(false), [busy, setBusy] = useState(""), [error, setError] = useState(""), [failed, setFailed] = useState(""), [looking, setLooking] = useState(false), [dirty, setDirty] = useState(0), [saves, setSaves] = useState(0), [phoneKey, setPhoneKey] = useState(0);
  const [result, setResult] = useState<XeroAddResult | null>(null), [found, setFound] = useState<NonNullable<XeroAddResult["candidates"]> | null>(null);
  // the tax file number lives here until it is sent, then it is cleared, whatever Xero answered
  const [tfn, setTfn] = useState(""), turn = useRef(0);
  const show = useCallback((next: Payroll, keep = false) => { setD(next); setX(next.xero); if (!keep) { setForm(formOf(next)); setEditBank(!next.here.bank.last3); setPhoneKey((n) => n + 1); } }, []);

  useEffect(() => {
    if (!profileId) return;
    let live = true;
    setD(null); setForm(null); setX(null); setProblems({}); setAsked(false); setWarning(""); setOk(false); setBusy(""); setError(""); setFailed(""); setResult(null); setFound(null); setTfn(""); setDirty(0);
    void (async () => {
      try {
        let next = await getPayroll(profileId);
        const p = next.xero.person, old = !p?.detailsAt || Date.now() - Date.parse(p.detailsAt) > STALE;
        // what Xero has now is read first, so that nothing is asked twice; without an answer the form still opens
        if (xeroMatched(next.xero) && old) { try { await xeroCall({ action: "details", profileIds: [profileId], quiet: true }); next = await getPayroll(profileId); } catch { /* the last reading is shown */ } }
        if (live) show(next);
      } catch (e) { if (live) setError(messageOf(e)); }
    })();
    return () => { live = false; };
  }, [profileId, show]);

  const contractor = !!d?.contractor, numberOnly = !!d?.here.tax.numberRequired, typing = numberOnly ? !!tfn.trim() : form?.tax.tfn === "number", bankTyped = !!form && !!(form.bank.bsb.trim() || form.bank.accountNumber.trim()), h = d?.here;
  const bankChanged = !!form && !!h && editBank && (bankTyped || (h.bank.last3 ? form.bank.accountName.trim() !== h.bank.accountName || form.bank.statementText.trim() !== h.bank.statementText : !!form.bank.accountName.trim()));
  const input = useCallback((confirm: boolean): PayrollInput => {
    const { bank, tax, super: fund, extras, inXero, ...rest } = form!, was = taxFormOf(h!.tax), taxed = Object.fromEntries(Object.entries(tax).filter(([k, v]) => v && (k === "tfn" ? v !== "number" && !numberOnly : v !== was[k as keyof TaxForm])));
    return { ...rest, startConfirm: confirm, ...(bankChanged ? { bank: { ...bank, bankName: bank.bsb.trim() ? bsbBank(bank.bsb) || "" : bank.bankName } } : {}), ...(contractor ? {} : { inXero, ...(Object.keys(taxed).length ? { tax: taxed } : {}), super: fund, extras }) };
  }, [form, h, bankChanged, contractor, numberOnly]);

  // the look ahead: what Save would change in Xero
  useEffect(() => {
    if (!profileId || !form || busy) return;
    const mine = ++turn.current; setLooking(true);
    const timer = window.setTimeout(() => { previewPayroll(profileId, input(true)).then((r) => { if (turn.current !== mine) return; setX(r.xero); if (asked) setProblems((old) => ({ ...r.errors, ...(old.tfn ? { tfn: old.tfn } : {}) })); setLooking(false); }, () => { if (turn.current === mine) setLooking(false); }); }, dirty ? 450 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked only decides whether errors show
  }, [profileId, form, input, busy]);

  const name = d ? showName(d.name) : "", p = x?.person ?? null, rows = p?.compare ?? [], matched = xeroMatched(x), joining = !!form?.inXero && !contractor && !!d?.active;
  const using = !!x?.connected && joining, going = using && matched ? rows.filter((c) => c.send && (c.state === "different" || c.state === "missing_there") && !(typing && c.field === "tfn")) : [];
  const missing = (p?.ready?.missing ?? []).filter((m) => m.field !== "match" && !(typing && tfn && !tfnProblem(tfn) && m.field === "tfn")), missingNew = (p?.missingFields ?? []).filter((m) => !(typing && m.field === "tfn")), candidates = found ?? (matched ? [] : p?.candidates ?? []);
  const why = using ? notNow(x!) : "", wants = using && !why && (matched ? going.length > 0 || typing : !missingNew.length && !candidates.length);
  const patch = (next: Partial<Form>) => { setForm((f) => (f ? { ...f, ...next } : f)); setDirty((n) => n + 1); setFailed(""); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in next)))); };
  const clear = (...keys: string[]) => setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !keys.includes(k))));

  const finish = (text: string) => { onDone?.(text); onClose(); };
  const save = async () => {
    if (!profileId || !form || !d) return;
    const badNumber = typing ? tfnProblem(tfn) : "", moved = !!h?.startDate && form.startDate !== h.startDate;
    // the number is never kept: a forgotten tick would lose it
    if (typing && !badNumber && x?.isDemo && wants && !x.person?.demoOk && !ok) { setProblems((old) => ({ ...old, demo: "Tick this box first. Without it nothing goes to Xero, and the tax file number you typed would be lost." })); setTries((n) => n + 1); setAsked(true); return; }
    if (badNumber || (moved && reasonMissing(form.startReason))) { setProblems((old) => ({ ...old, ...(badNumber ? { tfn: badNumber } : {}), ...(moved && reasonMissing(form.startReason) ? { startReason: "Write why the start date changes." } : {}) })); setTries((n) => n + 1); setAsked(true); return; }
    setBusy("Saving"); setError(""); setFailed(""); setAsked(true);
    // what this screen showed as Xero's values: a change there since then stops the update
    const seen = Object.fromEntries(rows.map((c) => [c.field, c.there]));
    try {
      const r = await savePayroll(profileId, input(!!warning));
      if ("warning" in r) { setWarning(r.warning); return; }
      if ("errors" in r) { setProblems(r.errors); return; }
      setWarning(""); setProblems({}); setSaves((n) => n + 1); setDirty(0);
      const next = r.payroll, person = next.xero.person, now = xeroMatched(next.xero), pick = (person?.compare ?? []).filter((c) => c.send && (c.state === "different" || c.state === "missing_there") && !(typing && c.field === "tfn")).map((c) => c.field).concat(typing ? ["tfn"] : []);
      show(next); setAsked(false);
      const lost = typing ? " The tax file number is not kept: type it again then." : "", stop = notNow(next.xero), left = (person?.missingFields ?? []).filter((m) => !(typing && m.field === "tfn"));
      const only = !next.active || next.contractor || !next.inXero ? "Saved." : !next.xero.connected ? `Saved in Skyline. Xero is not connected.${lost}` : stop ? `Saved in Skyline. Not in Xero yet: ${stop}${lost}` : now && !pick.length ? "Saved." : !now && left.length ? `Saved in Skyline. Not in Xero yet. Still needed: ${neededText(left.map((m) => m.label))}.${lost}`
        : !now && person?.candidates.length ? `Saved in Skyline. They may be in Xero already: check the match.${lost}` : "";
      if (only) { finish(only); return; }
      // the form stays open at the box: a short message was missed, and the person was taken to be in Xero
      if (next.xero.isDemo && !ok && !person?.demoOk) { setFailed(`Tick the Demo Company box at the end of this form, then press Retry.${lost}`); setProblems({ demo: "Saved in Skyline. Not in Xero yet. Tick this box, then press Retry." }); return; }
      try {
        if (now) { await xeroCall({ action: "update", profileId, fields: pick, seen: Object.fromEntries(pick.map((f) => [f, seen[f] ?? ""])), confirmDemo: ok, ...(typing ? { taxFileNumber: tfn } : {}) }); finish("Saved here and in Xero."); return; }
        const [one] = (await xeroCall<{ results: XeroAddResult[] }>({ action: "add", profileIds: [profileId], confirmDemo: ok, ...(typing ? { taxFileNumber: tfn } : {}) })).results;
        if (one?.outcome === "added") { const left = one.left ?? []; if (left.length) setFailed(one.reason); else setResult(one); }
        else { if (one?.candidates?.length) setFound(one.candidates); setFailed(one?.reason || "They were not added to Xero."); }
      } catch (e) { setFailed(codeOf(e) === "changed" ? `${messageOf(e)} Both are shown below: press Save again to use yours, or take Xero's.` : messageOf(e)); }
      const after = await getPayroll(profileId); show(after);
      if (typing && !numberOnly) setForm((f) => (f ? { ...f, tax: { ...f.tax, tfn: after.xero.person?.compare.find((c) => c.field === "tfn")?.there ? "" : "number" } } : f)); // it is typed again: Skyline did not keep it
    } catch (e) { setError(messageOf(e)); } finally { setTfn(""); setBusy(""); setTries((n) => n + 1); }
  };
  const use = async (id: string) => { if (!profileId) return; setBusy("Matching"); setError(""); try { await xeroMap(profileId, id); setFound(null); setFailed(""); try { await xeroCall({ action: "details", profileIds: [profileId] }); } catch { /* read again when the form opens */ } const next = await getPayroll(profileId); setD(next); setX(next.xero); setForm((f) => (dirty && f ? f : formOf(next))); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); } };

  /** What went wrong is brought into view: the message, or the first field that needs another answer. */
  useEffect(() => { if (!tries) return; const at = top.current?.querySelector(problems.demo ? '[data-testid="xero-demo"]' : failed || error ? '[data-testid="payroll-failed"], [data-testid="payroll-error"]' : warning ? '[data-testid="payroll-warning"]' : Object.values(problems).some(Boolean) ? '[role="alert"]' : "none"); at?.scrollIntoView({ block: "center" });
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
  const text = (key: "jobTitle" | "rate" | "hoursWeek" | "dateOfBirth" | "startDate", label: string, props: Record<string, unknown> = {}, hint?: string) => <div><Field label={label} required={need} hint={hint}><TextInput value={form[key]} disabled={off} aria-invalid={!!problems[key]} onChange={(e) => { patch({ [key]: e.target.value }); if (key === "startDate") setWarning(""); }} data-testid={`payroll-${key}`} {...props} /></Field>{bad(key)}{key === "rate" ? there("pay", now?.pay?.amount ? () => patch({ payBasis: now.pay!.kind === "salary" ? "salary" : "hourly", rate: now.pay!.amount, ...(now.pay!.hoursWeek ? { hoursWeek: now.pay!.hoursWeek } : {}) }) : undefined) : key === "hoursWeek" ? null : there(key, () => patch({ [key]: String(now?.[key] ?? "") }))}</div>;
  const home = (next: Partial<Form["address"]>) => { patch({ address: { ...form.address, ...next } }); clear(...HOME_KEYS); };
  const bank = (key: "accountName" | "bsb" | "accountNumber" | "statementText", label: string, props: Record<string, unknown> = {}) => <div><Field label={label} required={need && !h.bank.last3}><TextInput value={form.bank[key]} disabled={off} autoComplete="off" aria-invalid={!!problems[key]} onChange={(e) => { patch({ bank: { ...form.bank, [key]: e.target.value } }); clear("accountName", "bsb", "accountNumber", "statementText"); }} data-testid={`payroll-${key}`} {...props} /></Field>{bad(key)}</div>;
  const part = (heading: string, children: ReactNode, testId: string, note?: ReactNode) => <section className="space-y-3 border-t border-background-200 pt-4 first:border-t-0 first:pt-0" data-testid={testId}><div><h3 className={HEAD}>{heading}</h3>{note ? <p className="text-xs text-foreground-600">{note}</p> : null}</div>{children}</section>;
  const moved = !!h.startDate && form.startDate !== h.startDate, inXeroTfn = rows.find((c) => c.field === "tfn")?.there === "In Xero", tfnNow = numberOnly && inXeroTfn && !h.tax.tfnGivenAt ? "In Xero" : tfnText(h.tax, inXeroTfn), taxAsk = (f: keyof TaxForm) => (h.tax.whm ? f === "studyLoan" || f === "tfn" || (f === "jobType" && !h.tax.jobType) : f === "jobType" ? !h.tax.jobType : true);
  // every detail that is missing is named before Save, also what is only on this form so far
  const needed = stillMissing(missingNew, { bank: form.bank, number: !typing ? "" : tfnProblem(tfn) ? "blank" : "given" }), noSuper = joining && (matched ? !!p?.ready?.warnings.some((w) => w.field === "super") : true) ? superMissing(form.super, h.super.choice === "smsf" && !!h.super.last3) : [];
  const words = going.map((c) => changeText(c)).concat(typing ? ["tax file number"] : []), payrollOwn = using && matched ? rows.filter((c) => c.state === "payroll" && c.here) : [], elsewhere = missingNew.filter((m) => ["firstName", "lastName", "email"].includes(m.field));
  const plan = !joining ? "" : !x?.connected ? "Xero is not connected, so this is saved in Skyline only." : why || (matched ? (words.length ? `${words.join(", ").replace(/^./, (c) => c.toUpperCase())}` : "Nothing changes in Xero.") : candidates.length ? "" : needed.length ? `Not added yet. Still needed: ${neededText(needed)}.` : `${name} is added with everything on this form.`);
  const canFind = !x?.connected ? "Connect Xero to look up a fund." : "", names = Object.fromEntries(h.extras.map((e) => [`${e.kind}:${e.id}`, e.name]));

  const body = <div ref={top} className="space-y-5" data-testid="payroll-form">
    {error ? <p role="alert" className={ALERT} data-testid="payroll-error">{error}</p> : null}
    {failed ? <div role="alert" className={ALERT} data-testid="payroll-failed"><b>Saved in Skyline. Not in Xero yet.</b> {failed}</div>
      : p?.pending && !p.pending.sending ? <div className={NOTICE} data-testid="payroll-pending"><b>Not in Xero yet.</b> {p.pending.reason}</div> : null}
    {candidates.length ? <div className={NOTICE} data-testid="payroll-candidates"><p className="font-semibold">They may be in Xero already.</p><p>A second employee is never made. If it is somebody else, payroll adds this person in Xero.</p>
      {candidates.map((c) => <p key={c.id} className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{c.name}{c.email ? ` · ${c.email}` : ""}</span><Button size="sm" disabled={off} onClick={() => void use(c.id)} data-testid={`payroll-use-${c.id}`}>Use this match</Button></p>)}</div> : null}
    {contractor ? <p className={NOTICE} data-testid="payroll-contractor">A subcontractor is not paid through Xero payroll. Their details are saved in Skyline only.</p>
      : <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-500" checked={form.inXero} disabled={off} onChange={(e) => patch({ inXero: e.target.checked })} data-testid="payroll-in-xero" /><span><b>Paid through Xero payroll</b><span className="block text-foreground-600">Off: everything is saved in Skyline and nothing goes to Xero.</span></span></label>}
    {elsewhere.length ? <p className={NOTICE}>Press Edit on their page to add: {elsewhere.map((f) => f.label.toLowerCase()).join(", ")}.</p> : null}

    {part("Contact", <>
      <div className="grid gap-3 sm:grid-cols-2"><div><p className="mb-1.5 text-label font-medium text-foreground-800">Phone {need ? <span className="text-primary-600">*</span> : null}</p><PhoneInput key={`phone-${phoneKey}`} id="payroll-phone" name="payroll_phone" value={form.phone} locked={off} invalid={!!problems.phone} onChange={(phone) => patch({ phone })} testId="payroll-phone" />{bad("phone")}{there("phone", () => { patch({ phone: now?.phone ?? "" }); setPhoneKey((n) => n + 1); })}</div>{text("dateOfBirth", "Date of birth", { type: "date" })}</div>
      {/* rule-policy: technical payroll-address-tfn 2026-12-29 owner (PAYROLL-ADDRESS-TFN): the address is searched and picked, as in the application form; typed only when the search is unavailable; the rules are in fixedRules.ts; no configurable value. */}
      <fieldset disabled={off} className="min-w-0"><AddressFields key={`address-${phoneKey}`} idPrefix="payroll-address-" testIdPrefix="payroll-" searchOnly australiaOnly searchLabel="Home address" value={{ street: form.address.line1, line2: form.address.line2, suburb: form.address.suburb, state: form.address.state, postcode: form.address.postcode, country: "Australia" }}
        errors={{ street: problems.line1, line2: problems.line2, suburb: problems.suburb, state: problems.state, postcode: problems.postcode }} onChange={(field, value) => { if (field !== "country") home({ [field === "street" ? "line1" : field]: value }); }}
        onPick={(pick) => home({ line1: pick.line, line2: pick.line2, suburb: pick.suburb, state: pick.state.toUpperCase(), postcode: pick.postcode })} /></fieldset>
      {h.address.line1 && form.address.line1 === h.address.line1 && !(form.address.suburb && form.address.state && form.address.postcode) ? <p className="mt-1 text-xs text-foreground-700" data-testid="payroll-address-part">Saved now, not complete: {[h.address.line2, h.address.line1, h.address.suburb, h.address.state, h.address.postcode].filter(Boolean).join(", ")}</p> : null}
      {there("address", now?.address ? () => { setPhoneKey((n) => n + 1); home({ line1: now.address!.line1 ?? "", line2: now.address!.line2 ?? "", suburb: now.address!.suburb ?? "", state: now.address!.state ?? "", postcode: now.address!.postcode ?? "" }); } : undefined)}
    </>, "payroll-contact")}
    {part("Job and pay", <>
      <div className="grid gap-3 sm:grid-cols-2">{text("jobTitle", "Job title", { maxLength: 150 })}{d.active ? text("startDate", "Start date", { type: "date" }) : null}</div>
      {moved ? <div><ReasonBox rows={2} value={form.startReason} onChange={(startReason) => patch({ startReason })} label="Why the start date changes" testId="payroll-startReason" />{bad("startReason")}</div> : null}
      {warning ? <p role="alert" className={ALERT} data-testid="payroll-warning">{warning} Check the date, or press Save anyway.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Field label="Pay schedule" required={need} hint={d.schedules.length ? undefined : "No pay schedules yet: add one under HR › Settings."}><Select value={form.payScheduleId} disabled={off} onChange={(e) => patch({ payScheduleId: e.target.value })} data-testid="payroll-payScheduleId"><option value="">{h.payScheduleId ? "Choose…" : "Not on a schedule"}</option>{d.schedules.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.frequency})</option>)}</Select></Field>{bad("payScheduleId")}</div>
        <div><Field label="Hourly or salary" required={need}><Select value={form.payBasis} disabled={off} onChange={(e) => patch({ payBasis: e.target.value as Form["payBasis"], rate: "" })} data-testid="payroll-payBasis"><option value="">Choose…</option><option value="hourly">Hourly</option><option value="salary">Salary (annual)</option></Select></Field>{bad("payBasis")}</div>
        {text("rate", form.payBasis === "salary" ? "Annual salary (AUD)" : form.payBasis === "hourly" ? "Hourly rate (AUD)" : "Pay rate (AUD)", { inputMode: "decimal" })}{text("hoursWeek", "Weekly hours", { inputMode: "decimal" }, `At most ${hrNumber("hrms.staff_weekly_hours_cap", 80)}.`)}</div>
      {going.some((c) => c.field === "pay") ? <p className={NOTICE} data-testid="payroll-pay-warning">{PAY_WARNING}</p> : null}
      <details className="text-sm"><summary className="cursor-pointer font-medium text-foreground-800">Usual work days and award</summary><div className="mt-2 space-y-3">
        <div className="flex flex-wrap gap-3">{[1, 2, 3, 4, 5, 6, 7].map((n) => <label key={n} className="inline-flex items-center gap-1"><input type="checkbox" className="accent-primary-500" disabled={off} checked={form.usualWorkDays.includes(n)} onChange={() => patch({ usualWorkDays: form.usualWorkDays.includes(n) ? form.usualWorkDays.filter((q) => q !== n) : [...form.usualWorkDays, n].sort() })} /> {WEEKDAY_SHORT[n]}</label>)}</div>
        <Field label="Award (optional)"><TextInput maxLength={150} disabled={off} value={form.award} onChange={(e) => patch({ award: e.target.value })} data-testid="payroll-award" /></Field></div></details>
    </>, "payroll-job")}
    {part("Bank account", h.bank.last3 && !editBank ? <><p className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="payroll-bank-now"><span className="min-w-0 break-words">{h.bank.accountName}, BSB {h.bank.bsb}, account ending {h.bank.last3}</span><Button size="sm" variant="outline" disabled={off} onClick={() => setEditBank(true)} data-testid="payroll-bank-change">Change</Button></p>{there("bank")}</>
      : <><div className="grid gap-3 sm:grid-cols-2">{bank("accountName", "Account name", { maxLength: 100, placeholder: "As shown on the bank account" })}{bank("statementText", "Statement text", { maxLength: 18 })}{bank("bsb", "BSB", { maxLength: 7, inputMode: "numeric", placeholder: h.bank.last3 ? h.bank.bsb : "062-000" })}{bank("accountNumber", "Account number", { maxLength: 12, inputMode: "numeric", placeholder: h.bank.last3 ? `Ending ${h.bank.last3}, stays when left blank` : "12345678" })}</div>{there("bank")}</>, "payroll-bank")}
    {contractor ? null : part("Tax", <><TaxFields value={form.tax} onChange={(next) => { patch({ tax: { ...form.tax, ...next } }); clear(...Object.keys(next)); }} ask={taxAsk} problems={problems} disabled={off} tfn={tfn} onTfn={(v) => { setTfn(v); setDirty((n) => n + 1); clear("tfn"); }} number={numberOnly ? { has: h.tax.tfnGivenAt || inXeroTfn ? tfnNow : "", why: !joining ? "" : matched ? "Tax file number missing" : "Tax file number needed" } : null} known={tfnNow === "Not given yet" ? (need ? undefined : "Not given yet") : `Leave as it is (${tfnNow.replace(/^None/, "none")})`} numberOff={using && !why ? "" : "A number is typed when they can go to Xero."} />
      {there("tax")}<p className="text-xs text-foreground-600">{h.tax.jobType ? `Job type for tax: ${JOB_TYPE[h.tax.jobType].toLowerCase()}, from their employment. ` : ""}{h.tax.whm ? "Working holiday visa: payroll sets their tax in Xero. " : ""}{PAYROLL_TAX}</p></>, "payroll-tax")}
    {contractor ? null : part("Super", <><SuperFields value={form.super} onChange={(next) => { patch({ super: { ...form.super, ...next } }); clear("superChoice", "superFund", "superMember", "superFundName", "superFundAbn", "superBsb", "superAccount", "superAccountName", "superServiceAddress"); }} choices={d.choices} saved={h.super} problems={problems} disabled={off} canFind={canFind} required={need} />{there("super")}</>, "payroll-super-part")}
    {contractor || !x?.connected ? null : part("Regular extras", <><ExtrasFields value={form.extras} onChange={(extras) => { patch({ extras }); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !k.startsWith("extra")))); }} choices={d.choices} names={names} problems={problems} disabled={off} />{there("extras")}</>, "payroll-extras-part", "Optional: a fixed amount in every pay. Skyline changes only the lines it added.")}

    {joining ? <section className="space-y-2 border-t border-background-200 pt-4" aria-live="polite" data-testid="payroll-plan"><h3 className={HEAD}>What Save changes in Xero{x?.tenantName ? ` (${x.tenantName})` : ""}</h3>
      {looking ? <p className="text-sm text-foreground-600">Checking…</p> : <p className="text-sm text-foreground-900" data-testid="payroll-changes">{plan}</p>}
      {payrollOwn.length ? <p className="text-xs text-foreground-700">Payroll changes these in Xero: {payrollOwn.map((c) => c.label.toLowerCase()).join(", ")}.</p> : null}
      {matched && missing.length ? <p className="text-sm text-foreground-900" data-testid="payroll-missing">Still needed to be paid: {neededText(missing.map((m) => m.label))}.</p> : null}
      {x?.connected && !why && noSuper.length ? <p className="text-sm text-foreground-900" data-testid="payroll-super-missing">Super is not complete: {noSuper.join(", ")}. The law requires super.</p> : null}
      {x?.isDemo && wants && !x.person?.demoOk ? <><DemoTick checked={ok} onChange={(on) => { setOk(on); clear("demo"); }} />{bad("demo")}{ok || problems.demo ? null : <p className="text-xs text-foreground-700">Without the tick it is saved in Skyline only.</p>}</> : null}</section> : null}
    {Object.values(problems).some(Boolean) && asked ? <p role="alert" className={ALERT} data-testid="payroll-check">Nothing was saved. Check the fields marked above.</p> : null}
  </div>;
  const footer = <>{joining && matched && !why && words.length && !looking ? <p className="min-w-0 flex-1 self-center break-words text-xs text-foreground-700" data-testid="payroll-footer">In Xero: {plan}</p> : null}<Button variant="outline" disabled={off} onClick={onClose} data-testid="payroll-cancel">{added && !saves ? "Later" : failed ? "Close" : "Cancel"}</Button>
    <Button disabled={off} onClick={() => void save()} data-testid="payroll-save">{off ? `${busy}…` : warning ? "Save anyway" : (failed || (p?.pending && !p.pending.sending)) && !dirty ? "Retry" : "Save"}</Button></>;
  return { title, body, footer, busy: off, fresh: String(saves) };
}
