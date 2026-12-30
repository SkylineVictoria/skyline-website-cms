import { brandText } from "@/lib/brandText";
import { useState } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AdminError, AdminLoading, Badge, Button, Field, TextArea, TextInput } from "@/pages/admin/components/ui";
import { fmtDateTime as formatDateTime } from "@/lib/hrTime";
import { STAGES, STATE_WORDS, dollars, friends, reasonWords, useFriends, wordsOf, type FriendDetail } from "@/lib/friends";

// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
const WHAT: Record<string, string> = { joined: "Joined", ready: "Ready to approve", amount: "Amount changed", asked: "Approved by an Admin and sent to the CEO", returned: "Sent back by the CEO", approved: "Approved by the CEO", used: "Came off invoice", no_credit: "No credit", cancelled: "Cancelled",
  ended: "Ended", look: "Something changed after the credit was used", looked: "Looked at", stopped: "Said stop to messages" };

/** One friend with the credit: the checks, the amount, Approve or No credit, and the history. The stage comes from the application by itself. */
export default function FriendDrawer({ id, admin, onClose }: { id: string; admin: boolean; onClose: () => void }) {
  const q = useFriends<FriendDetail>("friend_get", { p_id: id }), d = q.data;
  const [ask, setAsk] = useState<"amount" | "no" | "stop" | null>(null), [amount, setAmount] = useState(""), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (fn: string, params: Record<string, unknown>) => { if (busy) return; setBusy(true); setError(""); try { await friends(fn, { p_id: id, ...params }, true); setAsk(null); setReason(""); } catch (e) { setError(wordsOf(e)); } finally { setBusy(false); } };
  const start = (what: typeof ask) => { setAsk(what); setError(""); setReason(""); if (d) setAmount(String(d.amountCents / 100)); };
  const check = (ok: boolean | null | undefined, yes: string, no: string) => <li className="flex items-center gap-2"><i className={ok ? "ri-checkbox-circle-fill text-emerald-700" : "ri-checkbox-blank-circle-line text-foreground-500"} aria-hidden="true" />{ok ? yes : no}</li>;
  const open = d && ["waiting", "ready"].includes(d.state);
  return <Drawer title={d ? d.name : "Friend"} width="narrow" testId="friend-drawer" onClose={onClose}>
    {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
    {q.error ? <div className="py-4"><AdminError message={wordsOf(q.error)} onRetry={q.again} /></div> : !d ? <AdminLoading variant="list" rows={3} /> : <div className="space-y-5 py-4 text-sm">
      {d.lookReason ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-900" data-testid="friend-look"><p className="font-semibold">{reasonWords(d.lookReason)}.</p><p className="mt-1">{dollars(d.usedCents)} already came off the student&rsquo;s invoice. Nothing is taken back by itself. Decide with Finance.</p>
        {admin ? <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={() => void run("friend_looked", {})} data-testid="friend-looked">I looked at this</Button> : null}</div> : null}
      <dl className="m-0 grid grid-cols-[110px_1fr] gap-y-1.5"><dt className="text-foreground-600">Invited by</dt><dd className="m-0"><Link to={`/admin/students/${d.inviterId}`} className="font-semibold text-primary-700 hover:underline">{d.inviter}</Link> {d.inviterNumber}</dd>
        {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
        <dt className="text-foreground-600">Phone</dt><dd className="m-0">{d.phone ?? "Not given"}{d.mayContact === false ? " (do not contact)" : ""}</dd><dt className="text-foreground-600">Stage</dt><dd className="m-0" data-testid="friend-stage">{STAGES.find((s) => s.id === d.stage)?.label}</dd>
        {d.course ? <><dt className="text-foreground-600">Course</dt><dd className="m-0">{d.course}</dd></> : null}<dt className="text-foreground-600">Joined</dt><dd className="m-0">{formatDateTime(d.joinedAt)}</dd>
        {d.friendStudentId ? <><dt className="text-foreground-600">Record</dt><dd className="m-0"><Link to={`/admin/students/${d.friendStudentId}`} className="font-semibold text-primary-700 hover:underline">Open the friend&rsquo;s record</Link></dd></> : null}</dl>
      <section className="rounded-lg border border-background-200 p-4"><div className="flex items-center justify-between gap-3"><h3 className="m-0 font-heading text-lg font-bold" data-testid="friend-amount">{dollars(d.amountCents)}</h3><Badge tone={STATE_WORDS[d.state].tone}>{STATE_WORDS[d.state].label}</Badge></div>
        {d.joinedAmountCents !== d.amountCents ? <p className="mt-1 text-foreground-600">It was {dollars(d.joinedAmountCents)} when the friend joined.</p> : null}{d.reason ? <p className="mt-1">{reasonWords(d.reason, d.reasonWords)}.</p> : null}
        {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
        {d.usedCents > 0 ? <p className="mt-1">{dollars(d.usedCents)} used.{d.state === "approved" ? ` ${dollars(d.amountCents - d.usedCents)} waits for the next invoice.` : d.droppedCents > 0 ? ` ${dollars(d.droppedCents)} ended unused.` : ""}</p> : d.state === "approved" ? <p className="mt-1">It waits for the next unpaid invoice.</p> : null}
        <ul className="m-0 mt-3 list-none space-y-1 p-0">{check(d.checks.started, "Started class", "Has not started class")}{check(d.checks.paid, "First fee paid and cleared", "First fee not paid and cleared")}{check(d.checks.noAgent, "No agent", "Has an agent")}{check(d.checks.notBefore, "Not a student or lead before", brandText("Known to SLIT before"))}{check(d.checks.local, "Citizen or permanent resident", "Citizen or permanent resident: not confirmed")}</ul>
        {d.uses.map((u) => <p key={`${u.note}`} className="mt-2">{dollars(u.amountCents)} off invoice {u.invoice} (credit note {u.note}).</p>)}
        {admin && (open || d.state === "finance") && !ask ? <div className="mt-4 flex flex-wrap gap-2">
          {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
          {d.state !== "finance" ? <Button disabled={busy || d.state !== "ready"} title={d.state !== "ready" ? "The friend must start class and pay the first fee first" : undefined} onClick={() => void run("friend_credit_decide", { p_decision: "approve" })} data-testid="friend-approve">{busy ? "Saving…" : "Approve"}</Button> : null}
          <Button variant="outline" disabled={busy} onClick={() => start("no")} data-testid="friend-no">No credit</Button>{open ? <Button variant="ghost" disabled={busy} onClick={() => start("amount")} data-testid="friend-change">Change amount</Button> : null}</div> : null}
        {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
        {d.state === "ready" ? <p className="mt-2 text-foreground-600">After you approve, the CEO decides in Finance. Then it comes off the next invoice.</p> : null}
        {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
        {ask === "amount" || ask === "no" ? <div className="mt-4 space-y-3" data-testid="friend-ask">{ask === "amount" ? <Field label="New amount in dollars ($1 to $5,000)" required><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="friend-new-amount" /></Field> : null}
          {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
          <Field label="Reason" required><TextArea rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="friend-reason" /></Field>
          <div className="flex gap-2"><Button disabled={busy || reason.trim().length < 3} onClick={() => void (ask === "amount" ? run("friend_credit_amount", { p_amount: amount, p_reason: reason }) : run("friend_credit_decide", { p_decision: "no", p_reason: reason }))} data-testid="friend-save">{busy ? "Saving…" : ask === "amount" ? "Save amount" : "Give no credit"}</Button><Button variant="ghost" disabled={busy} onClick={() => setAsk(null)}>Back</Button></div></div> : null}
        <p role="alert" className="mt-2 text-red-700" data-testid="friend-error">{error}</p></section>
      {admin && d.leadId && d.mayContact ? ask === "stop" ? <div className="flex flex-wrap items-center gap-2"><span>No more calls or texts to this friend?</span><Button size="sm" disabled={busy} onClick={() => void run("friend_stop", {})} data-testid="friend-stop-yes">Yes, stop</Button><Button size="sm" variant="ghost" onClick={() => setAsk(null)}>Back</Button></div>
        : <Button size="sm" variant="outline" onClick={() => start("stop")} data-testid="friend-stop">The friend said stop</Button> : null}
      <section><h3 className="m-0 font-heading text-base font-bold">History</h3><ul className="m-0 mt-2 list-none space-y-2 p-0" data-testid="friend-history">{d.history.map((h, k) => <li key={k}><span className="font-semibold">{WHAT[h.what] ?? h.what}</span>{h.what === "amount" ? `: ${dollars(h.oldCents ?? 0)} to ${dollars(h.newCents ?? 0)}. ${h.words}` : h.what === "used" ? ` ${h.words}: ${dollars(h.newCents ?? 0)}` : h.words ? `: ${reasonWords(h.words)}` : ""}
        <span className="block text-xs text-foreground-500">{formatDateTime(h.at)}{h.by ? ` · ${h.by}` : ""}</span></li>)}</ul></section>
    </div>}
  </Drawer>;
}
