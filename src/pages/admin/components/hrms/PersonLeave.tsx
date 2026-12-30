// HR-PEOPLE-CLEAR (owner 2026-12-30): the leave of one person: what they have, what is coming up or waits for an answer, and the rest closed until it is needed. On their Leave tab and in HR › Leave › Balances.
// rule-policy: technical hr-people-clear 2026-12-30 owner (HR-PEOPLE-CLEAR): screen layout and words; balances, who may add, approve or correct, and every leave rule stay in the database; no configurable value.
import { useCallback, useEffect, useState } from "react";
import FoldCard from "@/components/hr/FoldCard";
import { ALERT, Badge, LINK, Saved } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { leaveBalances, leaveCalendar, leaveEvidenceUrl, listLeaveTypes, type LeaveBalances, type LeaveCalendar, type LeaveRequest, type LeaveType } from "@/lib/hrmsApi";
import { isoToday } from "@/lib/hrTime";
import { UNPAID_CASUAL, dayRange, historyLine, leaveLine, plainDays, plainHours } from "@/lib/leaveWords";
import { useDataChanged } from "@/lib/liveData";
import { getMyStaff } from "@/lib/staffApi";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import { Button, Card } from "@/pages/admin/components/ui";
import AddLeave from "./AddLeave";
import CorrectBalance from "./CorrectBalance";
import LeaveDecision, { type LeaveDecisionKind } from "./LeaveDecision";

const MAIN: { code: string; label: string }[] = [{ code: "annual", label: "Annual leave" }, { code: "personal", label: "Personal leave" }], FEW = 12;
const TITLE = "font-heading text-base font-semibold text-foreground-950";
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export default function PersonLeave({ profileId, name, active = true, add = true }: { profileId: string; name: string; /** Only active staff take leave. */ active?: boolean; /** Off where the page has its own Add leave button. */ add?: boolean }) {
  const [data, setData] = useState<LeaveBalances | null>(null), [types, setTypes] = useState<LeaveType[] | null>(null), [staff, setStaff] = useState<LeaveCalendar["staff"] | null>(null), [mine, setMine] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false), [correcting, setCorrecting] = useState(false), [deciding, setDeciding] = useState<{ row: LeaveRequest; kind: LeaveDecisionKind } | null>(null), [all, setAll] = useState(false);
  const load = useCallback(async () => { try { const [b, t] = await Promise.all([leaveBalances(profileId), listLeaveTypes()]); setData(b); setTypes(t); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Their leave could not be loaded."); } }, [profileId]);
  useEffect(() => { setData(null); setAll(false); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  // nobody adds, approves or corrects their own leave: the database refuses it, so the buttons say so
  useEffect(() => { let live = true; getMyStaff().then((m) => { if (live) setMine(m?.profile.id === profileId); }, () => { if (live) setMine(false); }); return () => { live = false; }; }, [profileId]);
  useEffect(() => { if (!add) return; let live = true; const t = isoToday(); leaveCalendar(t, t).then((c) => { if (live) setStaff(c.staff); }, () => undefined); return () => { live = false; }; }, [add]);

  if (!data || !types) return <Card className="p-4">{error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" rows={5} label="Loading their leave" />}</Card>;
  const daily = Number(data.dailyHours), today = isoToday(), others = data.balances.filter((b) => !MAIN.some((m) => m.code === b.code));
  const before = data.balances.filter((b) => MAIN.some((m) => m.code === b.code) && Number(b.balanceHours) !== 0);
  const coming = data.requests.filter((r) => r.status === "pending" || (r.status === "approved" && r.endDate >= today)).sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || a.startDate.localeCompare(b.startDate));
  const lines = all ? data.ledger : data.ledger.slice(0, FEW), last = data.ledger[0], said = (text: string) => { setNotice(text); void load(); };
  const dates = (r: LeaveRequest) => dayRange(r.startDate, r.endDate);
  return <div className="space-y-4" data-testid="person-leave">
    <Saved text={notice} onDone={() => setNotice("")} testId="person-leave-saved" />
    {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        {/* HR-CASUAL-LEAVE (owner 2026-12-30): in place of the two figures; what they still have from before is named under it */}
        {data.casual ? <div className="min-w-0 flex-1 basis-72" data-testid="leave-casual"><p className="font-heading text-lg font-semibold text-foreground-950">Casual: no paid annual or personal leave</p>
          {before.map((b) => <p key={b.code} className="mt-0.5 text-sm text-foreground-900" data-testid={`leave-before-${b.code}`}>{b.name}: {plainDays(b.availableHours ?? b.balanceHours, daily)} ({plainHours(b.availableHours ?? b.balanceHours)}) left from before they became casual{Number(b.pendingHours) ? `, ${plainDays(b.pendingHours, daily)} waiting for an answer` : ""}</p>)}</div>
          : <dl className="grid min-w-0 flex-1 basis-72 grid-cols-2 gap-x-6 sm:max-w-xl">{MAIN.map((m) => { const b = data.balances.find((x) => x.code === m.code); if (!b) return null; const waiting = Number(b.pendingHours);
          return <div key={m.code} className="min-w-0" data-testid={`leave-balance-${m.code}`}><dt className="text-sm text-foreground-600">{m.label} available</dt>
            <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2"><span className="font-heading text-2xl font-bold tabular-nums text-foreground-950 sm:text-3xl">{plainDays(b.availableHours ?? b.balanceHours, daily)}</span><span className="text-sm tabular-nums text-foreground-600">{plainHours(b.availableHours ?? b.balanceHours)}</span></dd>
            {waiting ? <dd className="mt-0.5 text-xs text-foreground-700">{plainDays(waiting, daily)} waiting for an answer</dd> : null}</div>; })}</dl>}
        <div className="flex items-center gap-2">{add ? <Button icon="ri-add-line" disabled={mine || !active || !staff} onClick={() => setAdding(true)} data-testid="person-leave-add">Add leave</Button> : null}
          <MoreMenu size="md" label={`More for the leave of ${name}`} items={[{ label: "Correct a balance", icon: "ri-scales-3-line", disabled: mine, onClick: () => setCorrecting(true), testId: "leave-correct-open" }]} /></div>
      </div>
      <p className="mt-3 text-sm text-foreground-700">{data.casual ? "Long service leave" : "Leave"} builds up by itself each time a pay period is locked, and goes down when leave is approved.{data.casual ? " Unpaid leave can always be added." : ""}</p>
      {mine ? <p className="mt-1 text-sm text-foreground-700" data-testid="person-leave-own">This is your own leave. Ask for it in My HR; somebody else approves or corrects it.</p> : !active && add ? <p className="mt-1 text-sm text-foreground-700">Only active staff can take leave. Make them active first.</p> : null}
    </Card>
    <Card className="p-4"><section data-testid="person-leave-coming"><h2 className={TITLE}>Coming up and waiting</h2>
      {coming.length ? <ul className="mt-2 divide-y divide-background-200">{coming.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-sm" data-testid={`leave-row-${r.id}`}>
        <div className="min-w-0 flex-1 basis-56"><p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-foreground-950">{dates(r)}<Badge tone={r.status === "pending" ? "warn" : "success"}>{r.status === "pending" ? "Waiting for an answer" : "Approved"}</Badge></p>
          <p className="break-words text-foreground-600">{r.leaveTypeName}, {plainDays(r.hours, daily)} ({plainHours(r.hours)}){r.casualUnpaid ? `. ${UNPAID_CASUAL}` : ""}{r.note ? `. ${r.note}` : ""}{r.evidencePath ? <> <button type="button" className={LINK} onClick={() => void leaveEvidenceUrl(r.evidencePath as string).then((u) => window.open(u, "_blank", "noopener"), () => setError("The evidence could not be opened."))}>Evidence</button></> : null}</p></div>
        {mine ? null : r.status === "pending" ? <span className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setDeciding({ row: r, kind: "rejected" })} data-testid={`leave-reject-${r.id}`}>Decline</Button><Button size="sm" variant="outline" icon="ri-check-line" onClick={() => setDeciding({ row: r, kind: "approved" })} data-testid={`leave-approve-${r.id}`}>Approve</Button></span>
          : <MoreMenu label={`Actions for the leave ${dates(r)}`} items={[{ label: "Cancel the leave", icon: "ri-delete-bin-line", danger: true, onClick: () => setDeciding({ row: r, kind: "cancelled" }), testId: `leave-cancel-${r.id}` }]} />}</li>)}</ul>
        : <p className="mt-1 text-sm text-foreground-600">No leave is coming up, and nothing waits for an answer.</p>}</section></Card>
    {others.length ? <FoldCard title="Other leave" testId="person-leave-other" summary={`${others.slice(0, 2).map((b, i) => (i ? lower(b.name) : b.name)).join(", ")}${others.length > 2 ? ` and ${others.length - 2} more` : ""}`}>
      <dl className="divide-y divide-background-200 text-sm">{others.map((b) => <div key={b.leaveTypeId} className="grid grid-cols-1 gap-x-6 gap-y-0.5 py-2 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" data-testid={`leave-balance-${b.code}`}><dt className="font-medium text-foreground-950">{b.name}</dt><dd className="min-w-0 break-words text-foreground-700">{leaveLine(b, types.find((t) => t.id === b.leaveTypeId), daily, data.casual)}</dd></div>)}</dl></FoldCard> : null}
    <FoldCard title="History" testId="person-leave-history" summary={last ? `Last: ${historyLine(last).amount} ${lower(last.leaveTypeName)}, ${dayRange(last.effectiveDate, last.effectiveDate)}` : "Nothing yet"}>
      {last ? <><ul className="divide-y divide-background-200 text-sm">{lines.map((l) => { const h = historyLine(l); return <li key={l.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 py-2 first:pt-0 last:pb-0 sm:grid-cols-[5.5rem_minmax(0,1fr)_12rem]"><b className="font-semibold tabular-nums text-foreground-950">{h.amount}</b><span className="min-w-0 break-words text-foreground-900">{h.words}</span><span className="col-start-2 text-foreground-600 sm:col-start-3 sm:text-right">{l.leaveTypeName}</span></li>; })}</ul>
        {data.ledger.length > lines.length ? <button type="button" className={`${LINK} mt-3 text-sm`} onClick={() => setAll(true)}>Show all {data.ledger.length}</button> : null}</> : <p className="text-sm text-foreground-600">Nothing has been earned, taken or corrected yet.</p>}</FoldCard>

    {adding && staff ? <AddLeave staff={staff} types={types} preset={{ profileIds: [profileId], date: "", leaveTypeId: data.casual && !before.length ? types.find((t) => t.code === "unpaid")?.id : undefined }} onAdded={() => void load()} onClose={() => setAdding(false)} /> : null}
    {correcting ? <CorrectBalance profileId={profileId} name={name} data={data} onClose={() => setCorrecting(false)} onSaved={(text, next) => { setCorrecting(false); setData(next); said(text); }} /> : null}
    {deciding ? <LeaveDecision row={deciding.row} kind={deciding.kind} onClose={() => setDeciding(null)} onDone={(text) => { setDeciding(null); said(text); }} /> : null}
  </div>;
}
