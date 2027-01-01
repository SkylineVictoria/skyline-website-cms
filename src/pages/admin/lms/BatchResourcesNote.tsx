// AUTO-TRAINER (owner, 2026-12-08): what happened when a pencilled batch was booked because its first student joined (lms_audit_log
// batch_resources_confirmed), in words: "Booked when the first student joined: N classes · X rooms moved · Y trainers replaced · Z need a
// fix", with the date of each class still to fix and a Fix link that opens that class's reschedule popup over this screen.
// rule-policy: technical auto-trainer 2026-12-08 owner (AUTO-TRAINER): display of the audit entry; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import { resourcesConfirmedText, type ResourcesConfirmed } from "@/pages/admin/lib/courseTrainers";

export default function BatchResourcesNote({ batchId, onFixed }: { batchId: string; onFixed?: () => void }) {
  const [entry, setEntry] = useState<{ at: string; after: ResourcesConfirmed } | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState("");
  // NOTE-FOLDED (owner 2026-12-10, the batch calendar comes first): the booking report is one line; its classes to fix open on Show.
  const [shown, setShown] = useState(false);
  // NOTE-CURRENT (owner 2026-12-10: "the student already joined, why this error"): the entry is from when the batch was booked; a class
  // listed there counts only while it still has no room / trainer now (batch_resources_classes); nothing left = no note.
  const [missing, setMissing] = useState<{ room: Set<string>; trainer: Set<string> } | null>(null);
  const load = useCallback(() => {
    void supabase.rpc("batch_resources_classes", { p_batch: batchId }).then(({ data }) => {
      const cls = ((data as { classes?: { id: string; room_id: string | null; trainer_id: string | null; soft: boolean }[] } | null)?.classes ?? []).filter((c) => !c.soft);
      setMissing({ room: new Set(cls.filter((c) => !c.room_id).map((c) => c.id)), trainer: new Set(cls.filter((c) => !c.trainer_id).map((c) => c.id)) });
    });
    void supabase.from("lms_audit_log").select("at, after").eq("action", "batch_resources_confirmed").eq("entity_id", batchId).order("at", { ascending: false }).limit(1)
      .then(({ data }) => { const row = (data as { at: string; after: ResourcesConfirmed | null }[] | null)?.[0]; setEntry(row?.after ? { at: row.at, after: row.after } : null); });
  }, [batchId]);
  useEffect(() => { load(); }, [load]);
  if (!entry || !missing) return null;
  const r = entry.after;
  const items = [
    ...(r.roomStillBusy ?? []).map((d, k) => ({ what: "No free room", when: d, id: r.roomStillBusyIds?.[k] ?? null })).filter((x) => !!x.id && missing.room.has(x.id)),
    ...(r.trainerBusy ?? []).map((d, k) => ({ what: "Trainer busy, nobody free", when: d, id: r.trainerBusyIds?.[k] ?? null })).filter((x) => !!x.id && missing.trainer.has(x.id)),
  ];
  const open = items.filter((x) => !x.id || !done.has(x.id + x.what));
  if (!open.length && !msg) return null;
  return <div className={`rounded-lg border p-2.5 text-xs ${open.length ? "border-amber-200 bg-amber-50 text-amber-950" : "border-green-200 bg-green-50 text-green-900"}`} data-testid="batch-resources-confirmed">
    <p className="font-semibold"><i className={`${open.length ? "ri-alert-line" : "ri-checkbox-circle-line"} mr-1`} aria-hidden="true" />{open.length ? `${open.length} class${open.length === 1 ? " still needs" : "es still need"} a fix (found when the batch was booked)` : resourcesConfirmedText(r)}</p>
    <p className="mt-0.5 text-[11px] opacity-80">{new Date(entry.at).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() })}</p>
    {msg ? <p className="mt-1 text-green-800" role="status">{msg}</p> : null}
    {open.length ? <button type="button" onClick={() => setShown((v) => !v)} aria-expanded={shown} className="mt-1 font-semibold underline">{shown ? "Hide" : `Show the ${open.length} class${open.length === 1 ? "" : "es"} to check`}</button> : null}
    {open.length && shown ? <ul className="mt-1.5 space-y-1">{open.map((x, k) => <li key={k} className="flex flex-wrap items-center gap-2">
      <span className="font-semibold">{x.when}</span><span>{x.what}</span>
      {x.id ? <button type="button" className="ml-auto rounded-md border border-amber-300 bg-white px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100" onClick={() => setFixing(x.id)}>Fix</button> : null}
    </li>)}</ul> : null}
    {fixing ? <RescheduleClassDialog sessionId={fixing} onClose={() => setFixing(null)}
      onDone={(m) => { setDone((s) => { const next = new Set(s); items.filter((x) => x.id === fixing).forEach((x) => next.add(x.id + x.what)); return next; }); setFixing(null); setMsg(m); onFixed?.(); }} /> : null}
  </div>;
}
