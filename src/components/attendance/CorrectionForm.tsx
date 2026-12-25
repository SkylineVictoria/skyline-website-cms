// STAFF-ATTENDANCE (owner 2026-12-24): ask for a time to be corrected, with a reason. A manager decides; the original time stays in the record.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): form layout; the checks are in the database.
import { useMemo, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { LINK } from "@/components/hr/HrUi";
import { Button, Select, TextInput } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import { askCorrection, KIND_TEXT, type DayDetail, type PunchKind } from "@/lib/attendance";
import { announceDataChanged } from "@/lib/liveData";
import { addDays, fmtDate, fmtTime, instantToZoned, zonedToInstant } from "@/lib/hrTime";

type Change = { time: string; next: boolean; remove: boolean };
type Added = { id: number; kind: PunchKind; breakKey: string; time: string; next: boolean };
export default function CorrectionForm({ detail, profileId, onClose, onDone }: { detail: DayDetail; profileId: string | null; onClose: () => void; onDone: () => void }) {
  const zone = detail.timeZone;
  const events = useMemo(() => detail.events.filter((e) => e.counts), [detail]);
  const start = useMemo(() => Object.fromEntries(events.map((e) => { const l = instantToZoned(e.at, zone); return [e.id, { time: l.slice(11, 16), next: l.slice(0, 10) !== detail.date, remove: false }]; })) as Record<string, Change>, [events, zone, detail.date]);
  const [changes, setChanges] = useState(start);
  const [added, setAdded] = useState<Added[]>(() => (detail.day?.missing ? [{ id: 1, kind: "out", breakKey: "", time: "", next: false }] : []));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const at = (time: string, next: boolean) => zonedToInstant(`${next ? addDays(detail.date, 1) : detail.date}T${time}`, zone);
  const list = [
    ...events.flatMap((e) => { const c = changes[e.id], was = start[e.id]; return !c ? [] : c.remove ? [{ action: "remove", eventId: e.id }] : c.time && (c.time !== was.time || c.next !== was.next) ? [{ action: "change", eventId: e.id, at: at(c.time, c.next) }] : []; }),
    ...added.filter((a) => a.time && (a.kind !== "break_start" || a.breakKey)).map((a) => ({ action: "add", kind: a.kind, ...(a.kind === "break_start" ? { breakKey: a.breakKey } : {}), at: at(a.time, a.next) })),
  ];
  const send = async () => {
    setBusy(true); setError("");
    try { await askCorrection(profileId, detail.date, list, reason.trim()); announceDataChanged(); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "The request could not be sent."); } finally { setBusy(false); }
  };
  const patch = (id: string, c: Partial<Change>) => setChanges((o) => ({ ...o, [id]: { ...o[id], ...c } }));
  const patchAdded = (id: number, c: Partial<Added>) => setAdded((o) => o.map((a) => (a.id === id ? { ...a, ...c } : a)));
  return <Modal open width="max-w-xl" title={`Correct ${fmtDate(detail.date)}`} onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><NeedsButton missing={[list.length ? "" : "a changed or added time", reasonMissing(reason)]} disabled={busy} onClick={() => void send()} data-testid="correction-send">Send for approval</NeedsButton></>}>
    <p className="text-sm text-foreground-600">Change only what is wrong. The original times are kept, and nothing changes until it is approved.</p>
    <div className="mt-4 space-y-3">{events.map((e) => { const c = changes[e.id]; return c ? <div key={e.id} className="flex flex-wrap items-center gap-3 text-sm">
      <span className="w-40 text-foreground-800">{KIND_TEXT[e.kind]} ({fmtTime(e.at, zone)})</span>
      <div className="w-36"><TextInput type="time" aria-label={`${KIND_TEXT[e.kind]} time`} value={c.time} disabled={c.remove} required onChange={(x) => patch(e.id, { time: x.target.value })} /></div>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={c.next} disabled={c.remove} onChange={(x) => patch(e.id, { next: x.target.checked })} />Next day</label>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={c.remove} onChange={(x) => patch(e.id, { remove: x.target.checked })} />Remove</label>
    </div> : null; })}</div>
    <div className="mt-4 space-y-3">{added.map((a) => <div key={a.id} className="flex flex-wrap items-center gap-3 text-sm">
      <div className="w-40"><Select aria-label="What to add" value={a.kind} onChange={(e) => patchAdded(a.id, { kind: e.target.value as PunchKind })}>{(["in", "break_start", "break_end", "out"] as const).map((k) => <option key={k} value={k}>{KIND_TEXT[k]}</option>)}</Select></div>
      {a.kind === "break_start" ? <div className="w-36"><Select aria-label="Which break" value={a.breakKey} onChange={(e) => patchAdded(a.id, { breakKey: e.target.value })}><option value="">Which break</option>{detail.breaks.map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}</Select></div> : null}
      <div className="w-36"><TextInput type="time" aria-label="Time to add" value={a.time} required onChange={(e) => patchAdded(a.id, { time: e.target.value })} data-testid="correction-add-time" /></div>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={a.next} onChange={(x) => patchAdded(a.id, { next: x.target.checked })} />Next day</label>
      <button type="button" className={LINK} onClick={() => setAdded((o) => o.filter((x) => x.id !== a.id))}>Remove</button>
    </div>)}</div>
    <div className="mt-3"><Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setAdded((o) => [...o, { id: Date.now(), kind: "out", breakKey: "", time: "", next: false }])}>Add a missing time</Button></div>
    <div className="mt-4"><ReasonBox value={reason} onChange={setReason} testId="correction-reason" /></div>
    {error ? <p role="alert" className="mt-3 text-sm text-foreground-950">{error}</p> : null}
  </Modal>;
}
