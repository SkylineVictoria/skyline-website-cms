import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Card } from "@/pages/admin/components/ui";
import BankDetailsFields from "@/pages/admin/components/hrms/BankDetailsFields";
import { Saved } from "@/components/hr/HrUi";
import { useDataChanged } from "@/lib/liveData";
import { staffXero, xeroCall, type XeroStaff } from "@/lib/hrmsApi";
import { XeroUpdateDrawer } from "@/pages/admin/components/hrms/XeroPeopleDrawers";
import { XeroDiffers, XeroOffer } from "@/pages/admin/components/hrms/XeroPay";
import { xeroBlocked, xeroMatched } from "@/pages/admin/components/hrms/xeroText";
import { EMPTY_BANK, bankIsEmpty, bankProblems, bsbBank, formatBsb, getEmployeeBank, revealEmployeeBank, saveEmployeeBank, type EmployeeBank } from "@/lib/employeesApi";

/**
 * Bank details for pay on a person's page. Admins only (the database refuses an Editor). They are stored encrypted and arrive
 * MASKED (BSB 06••••, account •••• 4321). "Reveal" fetches them in full for this screen only and is written to the person's
 * history (who looked and when); they are hidden again with "Hide" or when the page is left. "Edit" asks for the new details
 * from scratch (the saved numbers are never loaded into a form); "Remove" deletes them.
 * XERO-BANK-TAX (2026-12-28): for somebody in Xero a change is saved here only, or here and in Xero, on the Admin's click.
 * `footer` sits under the details; `onChanged` runs after a save,
 * a removal or a reveal so the page can refresh its history and ticks.
 */
export default function BankDetailsCard({ profileId, footer, onChanged }: { profileId: string; footer?: ReactNode; onChanged?: () => void }) {
  const [bank, setBank] = useState<EmployeeBank | null | undefined>(undefined);
  const [full, setFull] = useState<EmployeeBank | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<EmployeeBank | null>(null);
  const [problems, setProblems] = useState<Partial<Record<keyof EmployeeBank, string>>>({});
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  // rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
  const [x, setX] = useState<XeroStaff | null>(null), [ok, setOk] = useState(false), [failed, setFailed] = useState(""), [notice, setNotice] = useState(""), [updating, setUpdating] = useState(false);
  const loadXero = useCallback(async () => { try { const next = await staffXero(profileId); setX(next); return next; } catch { setX(null); return null; } }, [profileId]);
  useEffect(() => { void loadXero(); }, [loadXero]);
  useDataChanged(loadXero); // LIVE-DATA: reload when data changes
  const row = xeroMatched(x) ? x?.person?.compare.find((c) => c.field === "bank") ?? null : null, typed = !!editing && !bankIsEmpty(editing), last3 = (editing?.accountNumber ?? "").replace(/\D/g, "").slice(-3);
  const xeroNote = !row ? "" : row.state === "unread" ? "The bank account in Xero was not read yet. Close this and press Read now first" : row.state === "payroll" ? row.note : "";
  const offerWhy = !row || !x ? "" : xeroNote || xeroBlocked(x) || (editing && editing.accountName.trim().length > 32 ? "Xero takes an account name of up to 32 characters." : "") || (x.isDemo && !ok ? "Tick the Demo Company box first." : "");

  const load = useCallback(async () => {
    try { setBank(await getEmployeeBank(profileId)); setError(""); }
    catch (e) { setBank(null); setError(e instanceof Error ? e.message : "The bank details could not be loaded."); }
  }, [profileId]);
  useEffect(() => { setFull(null); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const reveal = async () => {
    setBusy(true); setError("");
    try { setFull(await revealEmployeeBank(profileId)); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "The bank details could not be shown."); }
    finally { setBusy(false); }
  };

  const readNow = async () => {
    setBusy(true); setError("");
    try { await xeroCall({ action: "details", profileIds: [profileId] }); await loadXero(); } catch (e) { setError(e instanceof Error ? e.message : "Xero could not be read."); } finally { setBusy(false); }
  };

  const save = async (toXero = false) => {
    if (!editing) return;
    // Everything is needed here: a blank form is not a way to delete (Remove is).
    const again = !!failed && !typed, found = again ? {} : bankIsEmpty(editing) ? { accountName: "Enter the account name.", bsb: "The BSB must be 6 digits, for example 062-000.", accountNumber: "The account number must be 4 to 10 digits." } : bankProblems(editing);
    setProblems(found);
    if (Object.keys(found).length) return;
    setBusy(true); setError(""); setFailed("");
    try {
      // saved here first; the form is emptied so the numbers do not stay on the screen, and Retry sends what is saved
      if (!again) { const next = await saveEmployeeBank(profileId, { ...editing, bankName: editing.bankName.trim() || bsbBank(editing.bsb) }); setBank(next); setFull(null); if (toXero) setEditing({ ...EMPTY_BANK, statementText: next?.statementText ?? "SLIT Pay" }); onChanged?.(); }
      if (toXero) {
        try { await xeroCall({ action: "update", profileId, fields: ["bank"], seen: { bank: row?.there ?? "" }, confirmDemo: ok }); setNotice("Saved here and in Xero."); }
        catch (e) { setFailed(e instanceof Error ? e.message : "Xero could not be reached."); return; } finally { await loadXero(); }
      }
      setEditing(null);
    }
    catch (e) { setError(e instanceof Error ? e.message : "The bank details could not be saved."); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true); setError("");
    try { await saveEmployeeBank(profileId, EMPTY_BANK); setBank(null); setFull(null); setRemoving(false); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "The bank details could not be removed."); }
    finally { setBusy(false); }
  };

  const shown = full ?? bank;
  return (
    <Card className="mb-4 p-5" data-testid="bank-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground-950">Bank details (for pay)</h2>
        <span className="flex flex-wrap gap-2">
          {bank ? (full
            ? <Button size="sm" variant="outline" icon="ri-eye-off-line" onClick={() => setFull(null)} data-testid="bank-hide">Hide</Button>
            : <Button size="sm" variant="outline" icon="ri-eye-line" disabled={busy} onClick={() => void reveal()} data-testid="bank-reveal">{busy ? "Opening…" : "Reveal"}</Button>) : null}
          <Button size="sm" variant="outline" icon="ri-bank-line" onClick={() => { setEditing({ ...EMPTY_BANK, statementText: bank?.statementText ?? "SLIT Pay" }); setProblems({}); setError(""); setFailed(""); setOk(false); }} data-testid="bank-edit">{bank ? "Edit" : "Add bank details"}</Button>
          {bank ? <Button size="sm" variant="outline" onClick={() => { setRemoving(true); setError(""); }} data-testid="bank-remove">Remove</Button> : null}
        </span>
      </div>
      <Saved text={notice} onDone={() => setNotice("")} />
      {bank === undefined ? <LoadingState variant="panel" rows={3} label="Loading bank details" /> : shown ? (
        <>
          <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><dt className="text-xs uppercase text-foreground-500">Account name</dt><dd className="mt-1">{shown.accountName}</dd></div>
            <div><dt className="text-xs uppercase text-foreground-500">Bank</dt><dd className="mt-1">{shown.bankName || "—"}</dd></div>
            <div><dt className="text-xs uppercase text-foreground-500">BSB</dt><dd className="mt-1" data-testid="bank-bsb">{full ? formatBsb(full.bsb) : shown.bsb}</dd></div>
            <div><dt className="text-xs uppercase text-foreground-500">Account number</dt><dd className="mt-1" data-testid="bank-account-number">{shown.accountNumber}</dd></div>
            <div><dt className="text-xs uppercase text-foreground-500">Statement text</dt><dd className="mt-1" data-testid="bank-statement">{shown.statementText}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-foreground-500" data-testid="bank-state">
            {full ? "Shown in full. This view was recorded in the history below." : "Stored encrypted and shown masked. Reveal shows them in full and is recorded in the history (who and when)."}
          </p>
        </>
      ) : <p className="text-sm text-foreground-500">No bank details yet. The person adds them in the onboarding wizard, or add them here. Payroll needs them to pay the person.</p>}
      <XeroDiffers x={x} field="bank" busy={busy} onRead={() => void readNow()} onUpdate={() => setUpdating(true)} />
      {footer ? <div className="mt-3 border-t border-background-200 pt-3">{footer}</div> : null}
      {error && !editing && !removing ? <p role="alert" className="mt-3 rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950">{error}</p> : null}
      {editing ? (
        <Modal closable={!busy} open title="Bank details" onClose={() => { if (!busy) setEditing(null); }}
          footer={<><Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>{failed ? "Close" : "Cancel"}</Button>
            {!failed || typed ? <Button variant={row ? "outline" : "primary"} disabled={busy} onClick={() => void save()} data-testid="bank-save">{busy ? "Saving…" : row ? "Save here only" : "Save"}</Button> : null}
            {row && !xeroNote ? <Button disabled={busy || !!offerWhy} title={offerWhy} onClick={() => void save(true)} data-testid="bank-save-xero">{busy ? "Saving…" : failed && !typed ? "Retry" : "Save and update Xero"}</Button> : null}</>}>
          <div className="space-y-3">
            <p className="text-sm text-foreground-700">{bank ? "Type the new details. They replace the saved ones, which are not shown here." : "The account the employee is paid into."}</p>
            <BankDetailsFields value={editing} problems={problems} disabled={busy} onChange={(next) => { setEditing(next); if (Object.keys(problems).length) setProblems(bankProblems(next)); }} />
            {row && x && (typed || failed) ? <><XeroOffer now={row.there} next={last3 ? `Account ending ${last3}` : bank ? `Account ending ${bank.accountNumber.replace(/\D/g, "").slice(-3)}` : "the account you type"} note={xeroNote} demo={x.isDemo} ok={ok} onOk={setOk} failed={failed} />{offerWhy && !xeroNote ? <p className="text-sm text-foreground-700">{offerWhy}</p> : null}</> : null}
            {error ? <p role="alert" className="rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950">{error}</p> : null}
          </div>
        </Modal>
      ) : null}
      {updating && x?.person ? <XeroUpdateDrawer person={x.person} only={["bank"]} demo={x.isDemo} blocked={xeroBlocked(x)} onClose={() => setUpdating(false)} onDone={(text) => { setUpdating(false); setNotice(text); void loadXero(); }} /> : null}
      {removing ? (
        <Modal closable={!busy} open title="Remove the bank details?" onClose={() => { if (!busy) setRemoving(false); }}
          footer={<><Button variant="outline" disabled={busy} onClick={() => setRemoving(false)}>Cancel</Button>
            <Button variant="danger" disabled={busy} onClick={() => void remove()} data-testid="bank-remove-confirm">{busy ? "Removing…" : "Remove"}</Button></>}>
          <p className="text-sm text-foreground-700">The saved account is deleted and cannot be brought back. Add the details again when you have them.</p>
          {error ? <p role="alert" className="mt-3 rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950">{error}</p> : null}
        </Modal>
      ) : null}
    </Card>
  );
}
