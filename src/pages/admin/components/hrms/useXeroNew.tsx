// XERO-PAY-SYNC (owner 2026-12-28): adding one person to Xero, with everything it still needs asked for on the spot; after "Add as Active now" and an activation it follows in the same drawer.
// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screens only; who may do what, what is missing and what is sent is decided on the server (fixedRules.ts); no configurable value.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ALERT, HEAD, LINK, NOTICE } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { STAFF_XERO_PATH } from "@/pages/admin/lib/staffRoutes";
import { listSchedules, staffXero, xeroCall, xeroMap, xeroReadySave, type PaySchedule, type XeroAddResult, type XeroArrived, type XeroReadyForm, type XeroStaff } from "@/lib/hrmsApi";
import { showName } from "@/lib/personName";
import { DemoTick } from "./XeroPeopleDrawers";
import { sentLines, xeroBlocked } from "./xeroText";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"];
const ARRIVED: Record<XeroArrived["state"], { label: string; icon: string; tone: string }> = {
  arrived: { label: "In Xero", icon: "ri-check-line", tone: "text-foreground-950" }, blank: { label: "Still blank in Xero", icon: "ri-error-warning-line", tone: "font-medium text-primary-700" }, other: { label: "Different in Xero", icon: "ri-error-warning-line", tone: "font-medium text-primary-700" },
};
const PAYROLL_ENTERS = ["Tax file number", "Tax declaration", "Super fund", "Bank details"];
const EMPTY: XeroReadyForm = { phone: "", dateOfBirth: "", address: { line1: "", line2: "", suburb: "", state: "", postcode: "" }, startDate: "", jobTitle: "", payScheduleId: "", payBasis: "", rate: "", hoursWeek: "" };
/** Asked for on their Edit form, not here. */
const ELSEWHERE = ["firstName", "lastName", "email"];

/** The content of the "add this person to Xero" drawer, so that it can follow another step in the same drawer. */
export function useXeroNew({ profileId, ask, onClose }: { profileId: string | null; /** Start with the question. */ ask?: boolean; onClose: () => void }): { title: string; body: ReactNode; footer: ReactNode; busy: boolean; fresh: string } {
  const [x, setX] = useState<XeroStaff | null>(null), [schedules, setSchedules] = useState<PaySchedule[]>([]), [stage, setStage] = useState<"ask" | "form" | "done">("form");
  const [form, setForm] = useState<XeroReadyForm>(EMPTY), [problems, setProblems] = useState<Record<string, string>>({}), [ok, setOk] = useState(false), [busy, setBusy] = useState(""), [error, setError] = useState(""), [result, setResult] = useState<XeroAddResult | null>(null);
  useEffect(() => {
    if (!profileId) return;
    let live = true;
    setX(null); setStage(ask ? "ask" : "form"); setForm(EMPTY); setProblems({}); setOk(false); setBusy(""); setError(""); setResult(null);
    Promise.all([staffXero(profileId), listSchedules()]).then(([s, list]) => {
      if (!live) return;
      const h = s.here, home = h && ["", "australia", "au"].includes((h.address.country ?? "").trim().toLowerCase());
      setX(s); setSchedules(list.filter((q) => q.isActive));
      if (h) setForm({ phone: h.phone, dateOfBirth: h.dateOfBirth, address: home ? { line1: h.address.line1 ?? "", line2: h.address.line2 ?? "", suburb: h.address.suburb ?? "", state: STATES.includes(h.address.state) ? h.address.state : "", postcode: h.address.postcode ?? "" } : EMPTY.address,
        startDate: h.startDate, jobTitle: h.jobTitle, payScheduleId: h.payScheduleId, payBasis: h.pay.kind === "hourly" || h.pay.kind === "salary" ? h.pay.kind : "", rate: h.pay.amount, hoursWeek: h.weeklyHours || String(s.defaultHoursWeek ?? "") });
    }, (e) => { if (live) setError(messageOf(e)); });
    return () => { live = false; };
  }, [profileId, ask]);

  const p = x?.person ?? null, name = p ? showName(p.name) : "", missing = (p?.missingFields ?? []).map((f) => f.field), needs = (f: string) => missing.includes(f);
  const elsewhere = (p?.missingFields ?? []).filter((f) => ELSEWHERE.includes(f.field)), here = missing.filter((f) => !ELSEWHERE.includes(f));
  const found = result?.candidates?.length ? result.candidates : p?.candidates ?? [], matched = !!p?.xeroEmployeeId;
  const blocked = !x ? "" : !x.inPayroll ? "Only active staff who are paid through payroll are added to Xero." : xeroBlocked(x) || (!x.calendarName ? "Choose the payroll calendar on Xero export first." : !x.hasOrdinaryItem ? "Choose the pay item for ordinary hours on Xero export first." : p?.adding ? "They are being added already. Read from Xero in two minutes to see the result." : "");
  const patch = (next: Partial<XeroReadyForm>) => { setForm((f) => ({ ...f, ...next })); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in next)))); };
  const home = (next: Partial<XeroReadyForm["address"]>) => { setForm((f) => ({ ...f, address: { ...f.address, ...next } })); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in next)))); };

  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(""); try { await fn(); } catch (e) { setError(messageOf(e)); if (profileId) await staffXero(profileId).then(setX, () => undefined); } finally { setBusy(""); } };
  /** Skyline first, then Xero. */
  const go = (send: boolean) => run("send", async () => {
    if (!profileId) return;
    if (here.length) {
      const r = await xeroReadySave(profileId, Object.fromEntries(here.map((f) => [f, form[f as keyof XeroReadyForm]])) as Partial<XeroReadyForm>);
      if ("errors" in r) { setProblems(r.errors); return; }
      setX(r.xero); setProblems({});
    }
    if (!send) return;
    const [one] = (await xeroCall<{ results: XeroAddResult[] }>({ action: "add", profileIds: [profileId], confirmDemo: ok })).results;
    setX(await staffXero(profileId)); setResult(one ?? null);
    if (one?.outcome === "added") setStage("done"); else setError(one?.reason || "They were not added to Xero.");
  });
  const use = (id: string) => run("match", async () => { if (!profileId) return; await xeroMap(profileId, id); setX(await staffXero(profileId)); setResult({ profileId, name, outcome: "matched", reason: "Matched to the employee who is already in Xero." }); setStage("done"); });

  const bad = (key: string) => (problems[key] ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700" data-testid={`xero-new-error-${key}`}>{problems[key]}</p> : null);
  const text = (key: "jobTitle" | "rate" | "hoursWeek" | "dateOfBirth" | "startDate", label: string, props: Record<string, unknown> = {}) => (needs(key) ? <div><Field label={label} required><TextInput value={form[key]} disabled={!!busy} aria-invalid={!!problems[key]} onChange={(e) => patch({ [key]: e.target.value })} data-testid={`xero-new-${key}`} {...props} /></Field>{bad(key)}</div> : null);
  const line = (key: "line1" | "line2" | "suburb" | "postcode", label: string, props: Record<string, unknown> = {}) => <div><Field label={label} required={key !== "line2"}><TextInput value={form.address[key]} disabled={!!busy} aria-invalid={!!problems[key]} onChange={(e) => home({ [key]: e.target.value })} data-testid={`xero-new-${key}`} {...props} /></Field>{bad(key)}</div>;
  const payroll = <section><h3 className={HEAD}>Payroll enters these in Xero</h3><ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-foreground-800" data-testid="xero-new-payroll">{PAYROLL_ENTERS.map((t) => <li key={t}>{t}</li>)}</ul><p className="mt-1 text-xs text-foreground-600">Skyline never asks for or stores the tax file number.</p></section>;

  let body: ReactNode, footer: ReactNode, title = name ? `Add ${name} to Xero` : "Add to Xero";
  if (!x) { body = error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" rows={4} label="Loading their details" />; footer = <Button variant="outline" onClick={onClose}>Close</Button>; }
  else if (stage === "ask") {
    title = "Add them to Xero as well?";
    body = <div className="space-y-3 text-sm text-foreground-800" data-testid="xero-new-ask"><p><b>{name}</b> is added in Skyline. Payroll can pay them once they are in Xero{x.tenantName ? ` (${x.tenantName})` : ""} too.</p>
      <p>{here.length ? "The next step asks for what Xero still needs." : "Xero has everything it needs from Skyline."} You can also do this later on their page or on Xero export.</p></div>;
    footer = <><Button variant="outline" onClick={onClose} data-testid="xero-new-later">Not now</Button><Button onClick={() => setStage("form")} data-testid="xero-new-yes">Yes</Button></>;
  } else if (stage === "done" && result) {
    title = `${name} is in Xero`;
    body = <div className="space-y-5" data-testid="xero-new-done"><p className="text-sm text-foreground-800" data-testid="xero-new-result">{result.reason}</p>
      {result.checklist ? <section><h3 className={HEAD}>What Xero has now</h3><ul className="mt-1 divide-y divide-background-200 border-y border-background-200 text-sm" data-testid="xero-new-checklist">{result.checklist.map((c) => <li key={c.label} className="flex items-center justify-between gap-3 py-2" data-state={c.state}>
        <span>{c.label}</span><span className={`inline-flex items-center gap-1 text-right ${ARRIVED[c.state].tone}`}><i className={ARRIVED[c.state].icon} aria-hidden="true" />{ARRIVED[c.state].label}</span></li>)}</ul></section>
        : result.outcome === "added" ? <p className={NOTICE}>Xero did not show the new employee yet. Press Read from Xero on Xero export to see what arrived.</p> : null}
      {payroll}</div>;
    footer = <Button onClick={onClose} data-testid="xero-new-close">Close</Button>;
  } else {
    const why = found.length ? "Use the match above." : elsewhere.length ? "Complete the name and email first." : x.isDemo && !ok ? "Tick the Demo Company box first." : "";
    body = matched ? <p className="text-sm" data-testid="xero-new-matched">{name} is matched to {p?.xeroName || "an employee"} in Xero.</p> : <div className="space-y-5" data-testid="xero-new-form">
      {error ? <p role="alert" className={ALERT} data-testid="xero-new-error">{error}</p> : null}
      {blocked ? <p className={NOTICE} data-testid="xero-new-blocked">{blocked} <Link to={STAFF_XERO_PATH} className={LINK}>Open Xero export</Link></p> : null}
      {found.length ? <section className={NOTICE} data-testid="xero-new-found"><p className="font-semibold">They may be in Xero already.</p><p>A second employee is never made. If it is somebody else, payroll adds this person in Xero.</p>
        {found.map((c) => <p key={c.id} className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{c.name}{c.email ? ` · ${c.email}` : ""}</span><Button size="sm" disabled={!!busy} onClick={() => void use(c.id)} data-testid={`xero-new-use-${c.id}`}>Use this match</Button></p>)}</section> : null}
      {elsewhere.length ? <p className={NOTICE}>Press Edit on their page to add: {elsewhere.map((f) => f.label.toLowerCase()).join(", ")}.</p> : null}
      {here.length ? <section className="space-y-3"><div><h3 className={HEAD}>Xero still needs</h3><p className="text-sm text-foreground-600">Saved in Skyline first.</p></div>
        {needs("phone") ? <div><p className="mb-1.5 text-label font-medium text-foreground-800">Phone <span className="text-primary-600">*</span></p><PhoneInput id="xero-new-phone" name="xero_new_phone" value={form.phone} locked={!!busy} invalid={!!problems.phone} onChange={(phone) => patch({ phone })} testId="xero-new-phone" />{bad("phone")}</div> : null}
        <div className="grid gap-3 sm:grid-cols-2">{text("dateOfBirth", "Date of birth", { type: "date" })}{text("startDate", "Start date", { type: "date" })}</div>
        {needs("address") ? <fieldset className="space-y-3"><legend className="text-sm font-semibold text-foreground-950">Home address in Australia</legend>{line("line1", "Street address", { maxLength: 200 })}{line("line2", "Address line 2 (optional)", { maxLength: 200 })}
          <div className="grid gap-3 sm:grid-cols-3">{line("suburb", "Suburb", { maxLength: 100 })}<div><Field label="State" required><Select value={form.address.state} disabled={!!busy} onChange={(e) => home({ state: e.target.value })} data-testid="xero-new-state"><option value="">Choose…</option>{STATES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>{bad("state")}</div>{line("postcode", "Postcode", { inputMode: "numeric", maxLength: 4 })}</div></fieldset> : null}
        {text("jobTitle", "Job title", { maxLength: 150 })}
        <div className="grid gap-3 sm:grid-cols-2">
          {needs("payScheduleId") ? <div><Field label="Pay schedule" required hint={schedules.length ? undefined : "No pay schedules yet: add one under HR › Settings."}><Select value={form.payScheduleId} disabled={!!busy} onChange={(e) => patch({ payScheduleId: e.target.value })} data-testid="xero-new-payScheduleId"><option value="">Choose…</option>{schedules.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.frequency})</option>)}</Select></Field>{bad("payScheduleId")}</div> : null}
          {needs("payBasis") ? <div><Field label="Hourly or salary" required><Select value={form.payBasis} disabled={!!busy} onChange={(e) => patch({ payBasis: e.target.value as XeroReadyForm["payBasis"] })} data-testid="xero-new-payBasis"><option value="">Choose…</option><option value="hourly">Hourly</option><option value="salary">Salary (annual)</option></Select></Field>{bad("payBasis")}</div> : null}
          {text("rate", form.payBasis === "salary" ? "Annual salary (AUD)" : form.payBasis === "hourly" ? "Hourly rate (AUD)" : "Pay rate (AUD)", { inputMode: "decimal" })}{text("hoursWeek", "Weekly hours", { inputMode: "decimal" })}</div></section> : null}
      {p?.details ? <section><h3 className={HEAD}>{here.length ? "Skyline has already" : "This is what is sent"}</h3><dl className="mt-2 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">{[...sentLines(p.details), ["Payroll calendar", x.calendarName ?? ""]].filter(([, v]) => v || !here.length).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-foreground-600">{label}</dt><dd className="break-words">{value || "—"}</dd></div>)}</dl></section> : null}
      {payroll}
      {!blocked && !found.length && x.isDemo ? <DemoTick checked={ok} onChange={setOk} /> : null}
      {!blocked && why ? <p className="text-sm text-foreground-700" data-testid="xero-new-why">{why}</p> : null}</div>;
    footer = <><Button variant="outline" disabled={!!busy} onClick={onClose} data-testid="xero-new-later">{ask ? "Not now" : "Close"}</Button>{matched ? null
      : blocked || found.length ? (here.length && x.inPayroll ? <Button disabled={!!busy} onClick={() => void go(false)} data-testid="xero-new-save">{busy ? "Saving…" : "Save details"}</Button> : null)
      : <Button disabled={!!busy || !!why} title={why} onClick={() => void go(true)} data-testid="xero-new-send">{busy ? "Adding…" : here.length ? "Save and add to Xero" : "Add to Xero"}</Button>}</>;
  }
  return { title, body, footer, busy: !!busy, fresh: `xero-${stage}-${missing.length}` };
}
