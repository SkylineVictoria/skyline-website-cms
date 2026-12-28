// XERO-PAY-SYNC (owner 2026-12-28): what a person's page and Xero export share: "Not in Xero" and "Not updated in Xero yet", the question after a pay or start date change, and the drawer that adds one person to Xero.
// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screens only; who may do what, what is missing and what is sent is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, LINK, NOTICE } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import { STAFF_XERO_PATH } from "@/pages/admin/lib/staffRoutes";
import { useDataChanged } from "@/lib/liveData";
import { staffXero, type XeroStaff } from "@/lib/hrmsApi";
import { DemoTick, XeroUpdateDrawer } from "./XeroPeopleDrawers";
import { useXeroNew } from "./useXeroNew";
import { PAY_WARNING, neededText, xeroBlocked, xeroMatched } from "./xeroText";

/** After a change here: what Xero has now, what it would get, and what that means. */
export function XeroOffer({ now, next, note, pay, demo, ok, onOk, failed }: { now: string; next: string; /** Why only payroll can do it. */ note?: string; pay?: boolean; demo: boolean; ok: boolean; onOk: (on: boolean) => void; failed?: string }) {
  return <div className="space-y-3 border-t border-background-200 pt-3" data-testid="xero-offer">
    <p className="text-sm text-foreground-950">Xero now <b className="tabular-nums">{now || "blank"}</b>, new <b className="tabular-nums">{next}</b>.</p>
    {failed ? <p role="alert" className={ALERT} data-testid="xero-offer-failed"><b>Saved here. Not updated in Xero yet.</b> {failed}</p> : null}
    {note ? <p className={NOTICE} data-testid="xero-offer-note">{note}. Save it here, and tell payroll.</p> : <>
      {pay ? <p className="text-sm text-foreground-700" data-testid="xero-pay-warning">{PAY_WARNING}</p> : null}
      {demo ? <DemoTick checked={ok} onChange={onOk} /> : null}</>}
  </div>;
}

/** XERO-BANK-TAX: on the Bank and Tax details cards: what Xero has is another, and an Admin's click sends ours. What the person typed in onboarding waits here too. */
export function XeroDiffers({ x, field, onUpdate, onRead, busy }: { x: XeroStaff | null; field: "bank" | "tax"; onUpdate: () => void; onRead: () => void; busy: boolean }) {
  const row = x && xeroMatched(x) ? x.person?.compare.find((c) => c.field === field) : undefined;
  if (!x || !row || !row.here || row.state === "same" || row.state === "missing_here") return null;
  const why = xeroBlocked(x);
  return <div className={`mt-3 ${NOTICE}`} data-testid={`${field}-xero`}>
    <p className="text-sm"><b>{row.state === "unread" ? "Not read from Xero yet." : row.state === "payroll" ? "Payroll sets this in Xero." : "Not updated in Xero yet."}</b> {row.state === "unread" ? "" : <>Xero now: {row.there || "blank"}. {row.note ? `${row.note}.` : ""}</>}</p>
    {row.state === "unread" ? <Button size="sm" className="mt-2" variant="outline" disabled={busy || !!why} title={why} onClick={onRead} data-testid={`${field}-xero-read`}>{busy ? "Reading…" : "Read now"}</Button>
      : row.send ? <Button size="sm" className="mt-2" disabled={busy || !!why} title={why} onClick={onUpdate} data-testid={`${field}-xero-update`}>Update in Xero</Button> : null}
    {why && row.state !== "payroll" ? <p className="mt-1 text-xs text-foreground-700">{why}</p> : null}
  </div>;
}

/** Add one person to Xero, with everything it still needs. */
export function XeroNewDrawer({ profileId, onClose }: { profileId: string; onClose: () => void }) {
  const d = useXeroNew({ profileId, onClose });
  return <Modal open title={d.title} width="max-w-2xl" closable={!d.busy} fresh={d.fresh} onClose={onClose} footer={d.footer}>{d.body}</Modal>;
}

/** On a person's page: not in Xero, or not updated there yet, with the one next step. Shows nothing when all is well or Xero is not used. */
export function XeroNote({ profileId, onDone }: { profileId: string; onDone?: (text: string) => void }) {
  const [x, setX] = useState<XeroStaff | null>(null), [open, setOpen] = useState<"" | "new" | "retry">("");
  const load = useCallback(async () => { try { setX(await staffXero(profileId)); } catch { setX(null); } }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const p = x?.person;
  if (!x?.connected || !x.inPayroll || !p) return null;
  const labels = p.compare.filter((c) => p.pending?.fields.includes(c.field)).map((c) => c.label).join(", "), left = p.status === "gone" || p.status === "terminated";
  const box = (testId: string, badge: string, words: ReactNode, button?: ReactNode) => <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 ${NOTICE}`} data-testid={testId}><p className="min-w-0 flex-1 basis-56 text-sm"><Badge tone="warn">{badge}</Badge> <span className="ml-1 break-words">{words}</span></p>{button}</div>;
  return <>
    {p.pending ? (p.pending.sending ? box("staff-xero-pending", "Being updated in Xero", labels)
      : box("staff-xero-pending", "Not updated in Xero yet", <>{labels ? `${labels}: ` : null}{p.pending.reason}</>, <Button size="sm" disabled={!!xeroBlocked(x)} title={xeroBlocked(x)} onClick={() => setOpen("retry")} data-testid="staff-xero-retry">Retry</Button>))
      : p.adding ? box("staff-xero-none", "Being added to Xero", "Read from Xero in two minutes to see the result.")
      : left ? box("staff-xero-none", p.status === "gone" ? "Gone from Xero" : "Left in Xero", "Match them again on Xero export.", <Link to={STAFF_XERO_PATH} className={`${LINK} text-sm`}>Open Xero export</Link>)
      : !p.xeroEmployeeId ? box("staff-xero-none", p.missing.length && !p.candidates.length ? "Payroll details missing" : "Not in Xero", p.candidates.length ? "Somebody like them is there already: check the match." : p.missing.length ? `Still needed: ${neededText(p.missing)}.` : "Everything Xero needs is here.",
        <Button size="sm" onClick={() => setOpen("new")} data-testid="staff-xero-add">{p.candidates.length ? "Check the match" : "Add to Xero"}</Button>) : null}
    {open === "new" ? <XeroNewDrawer profileId={profileId} onClose={() => { setOpen(""); void load(); }} /> : null}
    {open === "retry" ? <XeroUpdateDrawer person={p} only={p.pending?.fields} demo={x.isDemo} blocked={xeroBlocked(x)} onClose={() => setOpen("")} onDone={(text) => { setOpen(""); onDone?.(text); void load(); }} /> : null}
  </>;
}
