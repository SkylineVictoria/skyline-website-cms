// PAYMENT-CHARTS (2026-12-09): the student's payment notices (public.portal_payment_notices; kinds of payment_plan_notices: invoice,
// reminders 3 days and 24 hours before the due date, warnings 1 / 2 and the final notice, plan active / changed, paid, overdue cleared,
// credit note, fee charged, refund paid, hold). PaymentNoticeBanner: the most urgent open notice on every page of the student portal.
// PaymentNoticeList (Fees & payments): every notice with "I have read this".
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { NOTICE_LABEL, markNoticeRead, myNotices, overdueStage, tsDay, type NoticeKind, type PortalNotice } from "@/lib/portalPayments";

const URGENT: NoticeKind[] = ["final", "warning_2", "warning_1"];
const OPEN_ORDER: NoticeKind[] = ["reminder_1d", "reminder_3d", "due", "reminder_manual", "variation", "invoice"];

/** The notice to show first: an open overdue stage, else the nearest open reminder, else an unread plan change or invoice. */
function topNotice(notices: PortalNotice[]): PortalNotice | null {
  const stage = overdueStage(notices);
  if (stage) return stage;
  const open = notices.filter((n) => OPEN_ORDER.includes(n.kind) && !n.closed && (!["variation", "invoice"].includes(n.kind) || !n.readAt));
  return open.sort((a, b) => OPEN_ORDER.indexOf(a.kind) - OPEN_ORDER.indexOf(b.kind) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

export function PaymentNoticeBanner() {
  const [notices, setNotices] = useState<PortalNotice[] | null>(null);
  const { pathname } = useLocation();
  useEffect(() => { let live = true; myNotices().then((d) => { if (live) setNotices(d); }).catch(() => undefined); return () => { live = false; }; }, [pathname]);
  if (!notices || pathname.startsWith("/agency/fees")) return null;
  const n = topNotice(notices);
  if (!n) return null;
  const serious = URGENT.includes(n.kind);
  return <div role={serious ? "alert" : "status"} data-testid="payment-notice-banner"
    className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm ${n.kind === "final" ? "border-red-400 bg-red-50 text-red-900" : serious ? "border-amber-400 bg-amber-50 text-amber-950" : "border-primary-200 bg-primary-50 text-foreground-900"}`}>
    <span><strong>{n.title}.</strong> {serious ? "Open Fees & payments to see what is overdue and pay it." : n.kind === "variation" ? "Open Fees & payments to review your new plan." : "Open Fees & payments for the details."}</span>
    <Link to="/agency/fees" className="rounded-md bg-primary-600 px-3 py-2 font-semibold text-white hover:bg-primary-700">Fees & payments</Link>
  </div>;
}

/** Fees & payments › Payment notices: the newest first, unread ones marked; "I have read this" records the read time. */
export function PaymentNoticeList() {
  const [notices, setNotices] = useState<PortalNotice[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => myNotices().then((d) => { setNotices(d); setError(""); }).catch((e) => setError(e instanceof Error ? e.message : "Your notices could not be loaded.")), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const read = async (id: string) => { try { await markNoticeRead(id); await load(); } catch (e) { setError(e instanceof Error ? e.message : "The notice could not be marked as read."); } };
  if (error) return <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm text-red-700">{error}</p>;
  if (!notices?.length) return null;
  const unread = notices.filter((n) => !n.readAt).length;
  return <section className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="payment-notices">
    <h2 className="mb-2 text-base font-semibold">Payment notices{unread ? <span className="ml-2 rounded-full bg-primary-100 px-2 py-0.5 text-xs font-semibold text-primary-800">{unread} new</span> : null}</h2>
    <ul className="divide-y divide-background-100">{notices.slice(0, 30).map((x) => <li key={x.id} className="py-2" data-testid="payment-notice">
      <details open={!x.readAt && URGENT.includes(x.kind)}>
        <summary className="cursor-pointer">
          <span className={`${x.readAt ? "" : "font-semibold"} ${x.kind === "final" ? "text-red-800" : ""}`}>{x.title || NOTICE_LABEL[x.kind] || "Payment notice"}</span>
          <span className="ml-2 text-xs text-foreground-500">{NOTICE_LABEL[x.kind] ?? x.kind} · {tsDay(x.createdAt)}{x.readAt ? " · read" : ""}</span>
        </summary>
        <p className="mt-1 whitespace-pre-line leading-relaxed text-foreground-700">{x.body}</p>
        {!x.readAt ? <button type="button" onClick={() => void read(x.id)} className="mt-1 text-xs font-semibold text-primary-700 hover:underline">I have read this</button> : null}
      </details></li>)}</ul>
  </section>;
}
