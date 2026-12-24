// ATTENDANCE-APPROVALS (owner 2026-12-24): Approve needs no reason; Refuse opens the reason box, then "Refuse request".
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): layout; the database checks every decision.
import { useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";

export default function DecideButtons({ busy, cannot, onDecide }: { busy: boolean; /** Why it cannot be approved yet. */ cannot?: string | null; onDecide: (approve: boolean, note: string) => void }) {
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState("");
  if (refusing) return <div className="mt-3 space-y-2">
    <ReasonBox value={note} onChange={setNote} hint="They see this" autoFocus testId="refuse-reason" />
    <div className="flex flex-wrap items-start justify-end gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setRefusing(false); setNote(""); }}>Back</Button>
      <NeedsButton size="sm" missing={[reasonMissing(note)]} disabled={busy} onClick={() => onDecide(false, note.trim())} data-testid="refuse-send">Refuse request</NeedsButton>
    </div>
  </div>;
  return <div className="mt-3">
    {cannot ? <p className="mb-2 text-sm text-amber-900">{cannot}</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || !!cannot} onClick={() => onDecide(true, "")} data-testid="request-approve">Approve</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setRefusing(true)} data-testid="request-refuse">Refuse</Button>
    </div>
  </div>;
}
