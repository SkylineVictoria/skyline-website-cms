// ONE-PUNCH (owner 2026-12-24): a punch in of the old clock without a punch out. It is never closed or guessed: the person asks with the time they finished,
// and a manager or Admin decides (or puts the time in for another person). The pay hours change only then.
// rule-policy: technical one-punch 2026-12-24 owner (ONE-PUNCH): note and form layout; the checks are in the database.
import { useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button, Field, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { correctOldPunch } from "@/lib/attendance";
import { announceDataChanged } from "@/lib/liveData";
import { fmtDateTime, instantToZoned, tzAbbrev, zonedToInstant } from "@/lib/hrTime";

export default function OldPunch({ profileId, old, onDone }: { profileId: string | null; old: { id: string; at: string; timeZone: string; waiting?: boolean }; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true); setError("");
    try { await correctOldPunch(profileId, old.id, zonedToInstant(time, old.timeZone), reason.trim()); setOpen(false); announceDataChanged(); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "The request could not be sent."); } finally { setBusy(false); }
  };
  const start = () => { setTime(`${instantToZoned(old.at, old.timeZone).slice(0, 10)}T17:00`); setReason(""); setError(""); setOpen(true); };
  return <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950" data-testid="old-punch">
    <span><b>Old punch still open</b>: in since {fmtDateTime(old.at, old.timeZone)}, with no punch out.{old.waiting ? " Your correction is waiting for your manager." : ""}</span>
    {old.waiting ? null : <Button size="sm" variant="outline" onClick={start} data-testid="old-punch-correct">{profileId ? "Put in the punch out" : "Ask for a correction"}</Button>}
    <Modal open={open} title="Old punch still open" onClose={() => setOpen(false)}
      footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><NeedsButton missing={[time ? "" : "the punch out time", reasonMissing(reason)]} disabled={busy} onClick={() => void send()} data-testid="old-punch-send">{profileId ? "Save" : "Send for approval"}</NeedsButton></>}>
      <p className="text-sm text-foreground-700">Punched in {fmtDateTime(old.at, old.timeZone)}. When did {profileId ? "this person" : "you"} finish?</p>
      <div className="mt-4 max-w-xs"><Field label={`Punch out (${tzAbbrev(old.at, old.timeZone)})`} required><TextInput type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} data-testid="old-punch-time" /></Field></div>
      <div className="mt-4"><ReasonBox value={reason} onChange={setReason} testId="old-punch-reason" /></div>
      {error ? <p role="alert" className="mt-3 text-sm text-foreground-950">{error}</p> : null}
    </Modal>
  </div>;
}
