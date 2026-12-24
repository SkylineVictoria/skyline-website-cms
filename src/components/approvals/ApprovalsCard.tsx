// ATTENDANCE-APPROVALS (owner 2026-12-24): "Waiting for approval": one line per kind with its count; a line opens a drawer over this screen with the
// requests, oldest first. On the Overview for Admins; in the Staff Portal for a manager's own team (team).
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): layout; the counts are the lists, from one place in the database.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { APPROVAL_KINDS, useApprovals, waitedLong, waitedText } from "@/lib/approvals";
import ApprovalItem from "./ApprovalItem";

export default function ApprovalsCard({ team = false, className = "" }: { team?: boolean; className?: string }) {
  const { list, reload } = useApprovals(team);
  const [params, setParams] = useSearchParams();
  const [done, setDone] = useState("");
  const open = APPROVAL_KINDS.find((k) => k.kind === params.get("approvals"));
  const show = (kind: string | null) => { setDone(""); setParams((p) => { const n = new URLSearchParams(p); if (kind) n.set("approvals", kind); else n.delete("approvals"); return n; }); };
  if (list === null) return null;
  const lines = APPROVAL_KINDS.map((k) => ({ ...k, items: (list ?? []).filter((a) => a.kind === k.kind) })).filter((k) => k.items.length);
  const items = open ? (list ?? []).filter((a) => a.kind === open.kind) : [];
  return <section className={`rounded-card border border-background-200 bg-background-50 p-5 ${className}`} data-testid="approvals-card" aria-labelledby="approvals-title">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="approvals-title" className="font-heading text-lg font-semibold text-foreground-950">Waiting for approval{team ? " in your team" : ""}</h2>
      {list?.length ? <span className="text-sm text-foreground-600" data-testid="approvals-total">{list.length} in all</span> : null}
    </div>
    {!list ? <LoadingState variant="inline" label="Loading" /> : !lines.length ? <p className="mt-2 text-sm text-foreground-600" data-testid="approvals-none">No approvals waiting</p>
      : <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{lines.map((l) => <li key={l.kind}>
        <button type="button" onClick={() => show(l.kind)} data-testid={`approvals-${l.kind}`} className="flex w-full cursor-pointer items-center gap-3 rounded-md border border-background-200 bg-white px-3 py-2.5 text-left hover:border-primary-300 hover:bg-primary-50">
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground-900">{l.label}</span>
            <span className={`block text-xs ${waitedLong(l.items[0].at) ? "font-semibold text-red-700" : "text-foreground-600"}`}>oldest {waitedText(l.items[0].at)}</span></span>
          <span className="text-xl font-bold tabular-nums text-foreground-950" data-testid="approvals-count">{l.items.length}</span>
        </button></li>)}</ul>}
    {open ? <Drawer title={open.label} width="narrow" onClose={() => show(null)} testId="approvals-drawer">
      <div className="space-y-3 pt-4">
        {done ? <p role="status" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900" data-testid="approvals-done">{done}</p> : null}
        {!list ? <LoadingState variant="list" label="Loading" /> : items.length ? <ul className="space-y-3">{items.map((a) => <ApprovalItem key={a.id} a={a} onDone={(text) => { setDone(text); void reload(); }} />)}</ul>
          : <p className="text-sm text-foreground-600">No approvals waiting here.</p>}
      </div>
    </Drawer> : null}
  </section>;
}
