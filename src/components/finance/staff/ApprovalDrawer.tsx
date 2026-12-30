// APPROVAL-DEEP-LINK (owner 2026-12-21: "Overview approvals open the approval itself, not just the student"): one approval, opened from its
// own address (?approval=<id> on the student's Payments tab: the Overview card, the approval email, a pasted link). It shows what changed
// (before -> after), who asked, when and why, every step, and Approve / Reject (a reason is required to reject) / Return for changes right
// there. Once decided (here or by someone else) it says who decided it and when instead of the buttons. After a decision: a toast and Back
// to Overview. The matching approval on the Payments tab behind is scrolled into view and highlighted briefly.
// rule-policy: technical approval-deep-link 2026-12-21 owner (APPROVAL-DEEP-LINK): layout only; finance_approval_decide checks every decision.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { DrawerContext } from "@/router/recordDrawerCore";
import { Badge, Button, TextArea } from "@/pages/admin/components/ui";
import { approvalDetail, decideApproval, myFinanceRoles, type ApprovalDetail, type FinanceRoleKey } from "@/lib/financeAdmin";
import { useToast } from "@/pages/admin/components/toastContext";
import { SUBJECT_LABEL } from "@/pages/admin/finance/payments/model";
import { errorText, money } from "./format";

/** DD/MM/YYYY h:mm am, Melbourne time. */
const at12 = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = new Intl.DateTimeFormat("en-AU", { timeZone: rtoZone(), day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("day")}/${g("month")}/${g("year")} ${g("hour")}:${g("minute")} ${g("dayPeriod").toLowerCase()}`;
};
const DONE: Record<string, string> = { approved: "Already approved", rejected: "Already rejected", returned: "Already returned for changes" };
const TONE: Record<string, "warn" | "muted" | "success" | "accent"> = { pending: "warn", waiting: "muted", approved: "success", rejected: "accent", returned: "accent", cancelled: "muted" };

/** Scroll the approval on the screen behind into view and highlight it for a moment (it may still be loading: try for a few seconds). */
function useHighlight(id: string) {
  useEffect(() => {
    let tries = 0; let undo: number | undefined;
    const timer = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-approval-step="${id}"]`);
      if (!el && ++tries < 20) return;
      window.clearInterval(timer);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("ring-2", "ring-amber-400", "bg-amber-50", "rounded");
      undo = window.setTimeout(() => el.classList.remove("ring-2", "ring-amber-400", "bg-amber-50", "rounded"), 2500);
    }, 250);
    return () => { window.clearInterval(timer); window.clearTimeout(undo); };
  }, [id]);
}

export default function ApprovalDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const navigate = useNavigate();
  const recordDrawer = useContext(DrawerContext);
  const { push } = useToast();
  const [item, setItem] = useState<ApprovalDetail | null>(null);
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState("");
  const [both, setBoth] = useState(false);
  const [actAs, setActAs] = useState<FinanceRoleKey>("ceo");
  const load = useCallback(async () => {
    try { setItem(await approvalDetail(id)); setError(""); } catch (e) { setError(errorText(e, "This approval could not be opened.")); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void myFinanceRoles().then((r) => setBoth(Boolean(r.ceo && r.rtoManager)), () => undefined); }, []);
  useHighlight(id);

  const decide = async (decision: "approve" | "reject" | "return") => {
    if (!item) return;
    setBusy(decision); setError("");
    try {
      await decideApproval(item.id, decision, comment, item.role === "rto_or_ceo" && both ? actAs : undefined);
      const word = decision === "approve" ? "Approved" : decision === "reject" ? "Rejected" : "Returned for changes";
      push(`${word}: ${SUBJECT_LABEL[item.subjectType] ?? "approval"}${item.studentName ? ` for ${item.studentName}` : ""}.`, "success");
      setDone(word); setComment("");
      await load();
    } catch (e) { setError(errorText(e, "The decision could not be saved.")); }
    finally { setBusy(""); }
  };
  const label = item ? SUBJECT_LABEL[item.subjectType] ?? "Approval" : "Approval";
  // inside the record drawer over Overview this closes it (one step back, so the browser's Back stays right); elsewhere it opens Overview
  const backToOverview = () => (recordDrawer ? recordDrawer.leave("/admin") : navigate("/admin"));

  return <Drawer title={`${label} · approval`} width="narrow" onClose={onClose} testId="approval-deep-drawer">
    <div className="space-y-4 py-2 text-sm">
      {!item && !error ? <div className="space-y-2" aria-busy="true"><div className="h-6 w-2/3 animate-pulse rounded bg-background-100" /><div className="h-24 animate-pulse rounded bg-background-100" /></div> : null}
      {error && !item ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800" data-testid="approval-deep-error">{error}</p> : null}
      {item ? <>
        {done ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-900" data-testid="approval-deep-done">
          <i className="ri-checkbox-circle-line text-lg" aria-hidden="true" /><span className="flex-1 font-semibold">{done}.</span>
          <Button size="sm" icon="ri-arrow-left-line" onClick={backToOverview} data-testid="approval-deep-back">Back to Overview</Button></div> : null}
        {!done && item.status !== "pending" ? <div className="rounded-lg border border-background-300 bg-background-50 p-3" data-testid="approval-deep-handled">
          {DONE[item.status] ? <p className="font-semibold text-foreground-900">{DONE[item.status]} by {item.decidedBy ?? "staff"}{item.decidedRole ? ` (${item.decidedRole})` : ""} on {at12(item.decidedAt)}.</p>
            : item.status === "waiting" ? <p className="font-semibold text-foreground-900">Not your turn yet: {item.current ? `the ${item.current.roleLabel} decides first` : "an earlier step decides first"}.</p>
            : <p className="font-semibold text-foreground-900">This request was withdrawn or replaced by a newer one.</p>}
          {item.comments ? <p className="mt-1 whitespace-pre-line text-foreground-700">“{item.comments}”</p> : null}
          {item.current ? <button type="button" className="mt-2 text-sm font-semibold text-primary-700 hover:underline" onClick={() => navigate(item.deepLink.replace(item.id, item.current!.id), { replace: true })}
            data-testid="approval-deep-current">Open the step waiting now ({item.current.roleLabel})</button> : null}
        </div> : null}

        <section className="space-y-2" data-testid="approval-deep-what">
          <div className="flex flex-wrap items-center gap-2"><Badge tone={TONE[item.status] ?? "muted"}>{item.status === "pending" ? `Waiting for the ${item.roleLabel}` : item.status === "waiting" ? "Not started" : item.status.replace(/^./, (c) => c.toUpperCase())}</Badge>
            {item.studentName ? <span className="font-semibold text-foreground-900">{item.studentName}</span> : null}</div>
          {item.change ? <div className="rounded-lg border border-background-200 bg-white p-3" data-testid="approval-deep-change">
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{item.change.type ?? "Change"}</p>
            <p className="mt-1 text-base font-semibold text-foreground-900">{money(item.change.beforeCents)} <i className="ri-arrow-right-line text-foreground-400" aria-hidden="true" /> {money(item.change.afterCents)}</p>
            {item.change.reason ? <p className="mt-1 text-foreground-700"><span className="text-foreground-500">Reason: </span>{item.change.reason}</p> : null}
            {item.change.evidence ? <p className="text-foreground-700"><span className="text-foreground-500">Evidence: </span>{item.change.evidence}</p> : null}
          </div> : null}
          <p className="whitespace-pre-line rounded-lg border border-background-200 bg-background-50 p-3 text-foreground-800" data-testid="approval-deep-summary">{item.summary ?? "—"}</p>
          <p className="text-xs text-foreground-500">Asked by {item.requestedBy ?? "staff"} on {at12(item.requestedAt)}{item.step > 1 ? ` · step ${item.step}` : ""}{item.round > 1 ? ` · round ${item.round}` : ""}</p>
        </section>

        {item.status === "pending" && !done ? (item.canDecide ? <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="approval-deep-decide">
          {item.role === "rto_or_ceo" && both ? <label className="block text-xs font-medium text-foreground-700">Act as
            <select className="ml-2 rounded-md border border-background-300 bg-white px-2 py-1 text-sm" value={actAs} onChange={(e) => setActAs(e.target.value as FinanceRoleKey)}>
              <option value="ceo">CEO</option><option value="rto_manager">RTO Manager</option></select></label> : null}
          <label className="block text-xs font-medium text-foreground-700" htmlFor="approval-deep-comment">Comment (a reason is required to reject or return)</label>
          <TextArea id="approval-deep-comment" rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} data-testid="approval-deep-comment" />
          <div className="flex flex-wrap gap-2">
            <Button icon="ri-check-line" disabled={Boolean(busy)} onClick={() => void decide("approve")} data-testid="approval-deep-approve">{busy === "approve" ? "Approving…" : "Approve"}</Button>
            <Button variant="danger" icon="ri-close-line" disabled={Boolean(busy) || !comment.trim()} title={comment.trim() ? undefined : "Write the reason first."}
              onClick={() => void decide("reject")} data-testid="approval-deep-reject">{busy === "reject" ? "Rejecting…" : "Reject"}</Button>
            <Button variant="outline" icon="ri-arrow-go-back-line" disabled={Boolean(busy) || !comment.trim()} title={comment.trim() ? undefined : "Write the reason first."}
              onClick={() => void decide("return")} data-testid="approval-deep-return">Return for changes</Button>
          </div>
        </section> : <p className="rounded-lg border border-background-200 bg-background-50 p-3 text-foreground-700" data-testid="approval-deep-cannot">
          {item.selfBlocked ? `You asked for this approval: another ${item.roleLabel} decides it.` : `This step needs the ${item.roleLabel}.`}</p>) : null}
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}

        {item.steps.length > 1 ? <section data-testid="approval-deep-steps"><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Steps</p>
          <ul className="space-y-1 text-xs">{item.steps.filter((s) => s.round === item.round).map((s) => <li key={s.id} className="flex flex-wrap items-center gap-1.5">
            <Badge tone={TONE[s.status] ?? "muted"}>{s.status === "pending" ? "Waiting for" : s.status === "waiting" ? "Then" : s.status} {s.roleLabel}</Badge>
            {s.decidedBy ? <span className="text-foreground-600">{s.decidedBy}{s.decidedRole ? ` (${s.decidedRole})` : ""} · {at12(s.decidedAt)}</span> : null}</li>)}</ul></section> : null}
        {!done ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={backToOverview} data-testid="approval-deep-overview">Back to Overview</button> : null}
      </> : null}
    </div>
  </Drawer>;
}
