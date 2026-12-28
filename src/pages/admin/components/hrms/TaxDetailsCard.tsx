// XERO-BANK-TAX (owner 2026-12-28): the tax answers payroll needs, next to the bank details on a person's page (HR admins only). The tax file number goes through this drawer to Xero and is never kept.
// rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): screens only; what is required, kept and sent is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Saved } from "@/components/hr/HrUi";
import { Button, Card } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { fmtDateTime } from "@/lib/hrTime";
import { saveTaxDetails, staffXero, xeroCall, type TaxForm, type XeroStaff } from "@/lib/hrmsApi";
import { tfnProblem } from "../../../../../supabase/functions/_shared/validation/tfn";
import TaxFields from "./TaxFields";
import { XeroDiffers, XeroOffer } from "./XeroPay";
import { XeroUpdateDrawer } from "./XeroPeopleDrawers";
import { JOB_TYPE, PAYROLL_TAX, RESIDENCY, TFN_REASON, taxFormOf, taxText, xeroBlocked, xeroMatched } from "./xeroText";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const YES_NO: Record<string, string> = { yes: "Yes", no: "No" };

export default function TaxDetailsCard({ profileId, onChanged }: { profileId: string; onChanged?: () => void }) {
  const [x, setX] = useState<XeroStaff | null>(null), [form, setForm] = useState<TaxForm | null>(null), [tfn, setTfn] = useState(""), [problems, setProblems] = useState<Record<string, string>>({});
  const [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [failed, setFailed] = useState(""), [notice, setNotice] = useState(""), [updating, setUpdating] = useState(false);
  const load = useCallback(async () => { try { const next = await staffXero(profileId); setX(next); return next; } catch (e) { setError(messageOf(e)); return null; } }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const t = x?.here?.tax;
  if (!x?.inPayroll || !t) return null;

  const rows = x.person?.compare ?? [], row = (field: string) => rows.find((c) => c.field === field), tax = row("tax"), number = row("tfn"), matched = xeroMatched(x);
  const inXero = matched && number?.there === "In Xero", tfnNow = t.tfnReason ? `None: ${TFN_REASON[t.tfnReason]?.toLowerCase()}` : t.tfnGivenAt ? `Given to Xero ${fmtDateTime(t.tfnGivenAt)}${t.tfnGivenBy ? ` by ${t.tfnGivenBy}` : ""}` : inXero ? "In Xero" : "Not given yet";
  const typing = form?.tfn === "number", next = form ? { whm: t.whm, residency: form.taxResidency, threshold: form.taxResidency === "foreign" ? "no" : form.taxThreshold, loan: form.studyLoan, jobType: form.jobType } as typeof t : t, nextText = taxText(next);
  const taxChanged = !!form && nextText !== taxText(t), sendsTax = !!nextText && nextText !== (tax?.there ?? ""), sendsTfn = !!form?.tfn && !(form.tfn !== "number" && TFN_REASON[form.tfn] === number?.there);
  // payroll's own cases stop only the tax answers; a number can still go
  const note = !matched || !sendsTax ? "" : tax?.state === "unread" ? "The tax details in Xero were not read yet. Close this and press Read now first" : tax?.state === "payroll" ? tax.note : "";
  const offer = matched && !!form && ((sendsTax && (taxChanged || !!failed)) || sendsTfn || !!failed), why = !offer ? "" : (note && !sendsTfn ? note : "") || xeroBlocked(x) || (x.isDemo && !ok ? "Tick the Demo Company box first." : "");
  const open = () => { setForm(taxFormOf(t)); setTfn(""); setProblems({}); setError(""); setFailed(""); setOk(false); };
  const close = () => { setForm(null); setTfn(""); };
  const save = async (toXero: boolean) => {
    if (!form) return;
    const wrong = typing ? tfnProblem(tfn) : "";
    if (wrong) { setProblems({ tfn: wrong }); return; }
    setBusy(true); setError(""); setFailed("");
    try {
      const r = await saveTaxDetails(profileId, { ...form, tfn: typing ? "" : form.tfn });
      if ("errors" in r) { setProblems(r.errors); return; }
      setX(r.xero); setProblems({}); onChanged?.();
      if (toXero) {
        const now = r.xero.person?.compare ?? [], fields = now.filter((c) => (c.field === "tax" && c.send) || (c.field === "tfn" && !typing && c.send)).map((c) => c.field).concat(typing ? ["tfn"] : []);
        try { if (fields.length) await xeroCall({ action: "update", profileId, fields, seen: { tax: tax?.there ?? "", tfn: number?.there ?? "" }, confirmDemo: ok, ...(typing ? { taxFileNumber: tfn } : {}) }); setNotice("Saved here and in Xero."); }
        catch (e) { setFailed(messageOf(e)); return; } finally { setTfn(""); await load(); }
      } else setNotice("The tax details were saved.");
      close();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const readNow = async () => { setBusy(true); setError(""); try { await xeroCall({ action: "details", profileIds: [profileId] }); await load(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const item = (label: string, value: ReactNode, testId: string) => <div><dt className="text-xs font-medium text-foreground-600">{label}</dt><dd className="mt-1 break-words text-sm text-foreground-900" data-testid={testId}>{value || "—"}</dd></div>;

  return <Card className="mb-4 p-5" data-testid="tax-card">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-heading text-base font-bold text-foreground-950">Tax details</h2><Button size="sm" variant="outline" onClick={open} data-testid="tax-edit">{t.loan ? "Edit" : "Add tax details"}</Button></div>
    <Saved text={notice} onDone={() => setNotice("")} />
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {t.whm ? item("Resident for tax", "Working holiday visa: payroll sets their tax in Xero", "tax-now-residency") : <>{item("Resident for tax", RESIDENCY[t.residency], "tax-now-residency")}{item("Claims the tax-free threshold", YES_NO[t.threshold], "tax-now-threshold")}</>}
      {item("Study or training loan", YES_NO[t.loan], "tax-now-loan")}{item("Job type for tax", JOB_TYPE[t.jobType], "tax-now-jobtype")}{item("Tax file number", tfnNow, "tax-now-tfn")}
    </dl>
    <XeroDiffers x={x} field="tax" busy={busy} onRead={() => void readNow()} onUpdate={() => setUpdating(true)} />
    {error && !form ? <p role="alert" className={`mt-3 ${ALERT}`}>{error}</p> : null}
    {updating && x.person ? <XeroUpdateDrawer person={x.person} only={["tax", "tfn"]} demo={x.isDemo} blocked={xeroBlocked(x)} onClose={() => setUpdating(false)} onDone={(text) => { setUpdating(false); setNotice(text); void load(); }} /> : null}
    {form ? <Modal open title="Tax details" closable={!busy} fresh={failed ? "saved" : ""} onClose={close}
      footer={<><Button variant="outline" disabled={busy} onClick={close}>{failed ? "Close" : "Cancel"}</Button>
        <Button variant={offer ? "outline" : "primary"} disabled={busy || typing} title={typing ? "The tax file number goes to Xero only, so it cannot be saved here." : ""} onClick={() => void save(false)} data-testid="tax-save">{busy ? "Saving…" : offer ? "Save here only" : "Save"}</Button>
        {offer && !(note && !sendsTfn) ? <Button disabled={busy || !!why} title={why} onClick={() => void save(true)} data-testid="tax-save-xero">{busy ? "Saving…" : failed ? "Retry" : "Save and update Xero"}</Button> : null}</>}>
      <div className="space-y-4" data-testid="tax-dialog">
        <TaxFields value={form} onChange={(patch) => { setForm({ ...form, ...patch }); setProblems((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in patch)))); }} ask={(f) => (f === "jobType" ? !t.jobType : t.whm ? f === "studyLoan" || f === "tfn" : true)} problems={problems} disabled={busy}
          tfn={tfn} onTfn={(v) => { setTfn(v); setProblems(({ tfn: _old, ...rest }) => rest); }} known={tfnNow === "Not given yet" ? "Not given yet" : "Leave as it is"} numberOff={matched ? "" : "A number is typed when they are added to Xero."} />
        <p className="text-xs text-foreground-600">{t.jobType ? `Job type for tax: ${JOB_TYPE[t.jobType].toLowerCase()}, from their employment. ` : ""}{PAYROLL_TAX}</p>
        {offer ? <><XeroOffer now={sendsTax || !sendsTfn ? tax?.there ?? "" : number?.there ?? ""} next={[sendsTax && !note ? nextText : "", sendsTfn ? (typing ? "a tax file number" : `no tax file number (${TFN_REASON[form.tfn]?.toLowerCase()})`) : ""].filter(Boolean).join(", ") || nextText} note={sendsTfn ? "" : note} demo={x.isDemo} ok={ok} onOk={setOk} failed={failed} />
          {failed && typing ? <p className="text-sm text-foreground-700">Type the tax file number again: Skyline did not keep it.</p> : null}{why && !note ? <p className="text-sm text-foreground-700">{why}</p> : null}</> : null}
        {error ? <p role="alert" className={ALERT} data-testid="tax-error">{error}</p> : null}
      </div></Modal> : null}
  </Card>;
}
