// BATCH-SCREENS · New batch (owner 2026-12-17): type (PreReq / Regular), CoE / VoE, name (suggested, editable) and seats.
// NEW-BATCH-BARE (owner 2026-12-17: "allow to create batch with name and Seat only dont block resources nor allowing student allocation from
// here"): the batch is made switched off with no class times, trainer, room or student (batch_make_bare). It is switched on from its Status
// drop-down by moving a student into it; Move sets its class times, trainer and room then (BATCH-STATUS-DROPDOWN).
// rule-policy: technical new-batch-bare 2026-12-17 owner (NEW-BATCH-BARE): a new batch is a name and seats; the database checks every rule; no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { suggestName } from "./batchData";
import { RefusalBanner } from "./batchKit";
import { btnPrimary, btnSoft, field, KIND_LABEL, refusal, SIDE_LABEL, type Kind, type Side } from "./batchUtil";

export default function NewBatchDrawer({ courseId, courseLabel, side: side0, kind: kind0, taken, onClose, onCreated }: { courseId: string; courseLabel: string; side: Side; kind: Kind; taken: string[];
  onClose: () => void; onCreated: (id: string, message: string) => void }) {
  const [kind, setKind] = useState<Kind>(kind0);
  const [side, setSide] = useState<Side>(side0);
  const [names, setNames] = useState<string[]>(taken);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [seats, setSeats] = useState("");
  const [group, setGroup] = useState<string | null | undefined>(undefined);
  // the side's first batch of each kind (a next batch follows it)
  const [has, setHas] = useState<{ regular: boolean; prerequisite: boolean }>({ regular: false, prerequisite: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  useEffect(() => {
    let live = true;
    setGroup(undefined);
    void Promise.all([
      supabase.from("cohort_groups").select("id,imported,created_at").eq("course_id", courseId).eq("calendar", side).is("archived_at", null).order("created_at"),
      supabase.from("intake_batches").select("name,code,cohort_type,group_id").eq("course_id", courseId).eq("calendar", side).is("archived_at", null),
    ]).then(([g, b]) => {
      if (!live) return;
      const groups = (g.data ?? []) as { id: string; imported: boolean | null }[];
      const gid = (groups.find((x) => !x.imported) ?? groups[0])?.id ?? null;
      const rows = (b.data ?? []) as { name: string | null; code: string | null; cohort_type: string; group_id: string | null }[];
      setNames(rows.map((x) => x.name || x.code || ""));
      setHas({ regular: rows.some((x) => x.group_id === gid && x.cohort_type === "regular"), prerequisite: rows.some((x) => x.group_id === gid && x.cohort_type === "prerequisite") });
      setGroup(gid);
    });
    return () => { live = false; };
  }, [courseId, side]);
  useEffect(() => { if (!touched) setName(suggestName(kind, names)); }, [kind, names, touched]);
  const seatsN = seats.trim() ? Number(seats) : null;
  const seatsBad = seatsN !== null && (!Number.isInteger(seatsN) || seatsN < 1 || seatsN > 1000);
  const S = SIDE_LABEL[side];
  // what the database allows here (the reason is shown and Make stays greyed out until it is met)
  const blocked = group === undefined ? "Loading…"
    : group === null || !has[kind] ? `Place the first ${S} student first: the first ${KIND_LABEL[kind]} batch is made with them.` : "";
  const why = blocked || (!name.trim() ? "Give the batch a name." : seatsBad ? "Seats are a whole number from 1 to 1000." : "");

  const save = async () => {
    if (why || !group) return;
    setBusy(true); setError(null);
    const r = await supabase.rpc("batch_make_bare", { p_kind: kind, p_group: group, p_name: name.trim(), p_seats: seatsN });
    setBusy(false);
    if (r.error) { setError(refusal(r.error)); return; }
    const out = (r.data ?? {}) as { batchId?: string; name?: string };
    onCreated(out.batchId ?? "", `${out.name || name.trim()} was made. It is inactive and holds no room or trainer: switch it on from its Status when a student moves in (you set its class times, trainer and room then).`);
  };
  const seg = <T extends string>(value: T, options: { id: T; label: string }[], set: (v: T) => void, test: string) => <div className="grid grid-cols-2 gap-1 rounded-xl bg-background-100 p-1" role="radiogroup">
    {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={busy} onClick={() => set(o.id)} data-testid={`${test}-${o.id}`}
      className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${value === o.id ? "bg-white text-foreground-900 shadow-sm" : "text-foreground-600"}`}>{o.label}</button>)}</div>;
  return <Drawer title="New batch" width="narrow" onClose={() => { if (!busy) onClose(); }} testId="new-batch">
    {busy ? <LoadingState label={`Making ${name.trim() || "the batch"}…`} /> :
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-sm text-foreground-600">{courseLabel}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><p className="text-sm font-medium">Type</p>{seg(kind, [{ id: "prerequisite", label: KIND_LABEL.prerequisite }, { id: "regular", label: KIND_LABEL.regular }], (v) => setKind(v as Kind), "new-kind")}</div>
        <div className="space-y-1.5"><p className="text-sm font-medium">Calendar</p>{seg(side, [{ id: "coe", label: SIDE_LABEL.coe }, { id: "voe", label: SIDE_LABEL.voe }], (v) => setSide(v as Side), "new-side")}</div>
        <label className="block text-sm font-medium">Name<input className={`${field} mt-1`} value={name} maxLength={120} disabled={!!blocked} onChange={(e) => { setTouched(true); setName(e.target.value); }} data-testid="new-name" /></label>
        <label className="block text-sm font-medium">Seats<input className={`${field} mt-1`} type="number" min={1} max={1000} value={seats} disabled={!!blocked} placeholder="Intake size" onChange={(e) => setSeats(e.target.value)} data-testid="new-seats" />
          <span className="mt-1 block text-xs font-normal text-foreground-500">Leave empty to use the intake&rsquo;s size.</span></label>
      </div>
      {blocked && group !== undefined ? <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="new-blocked">
        <i className="ri-lock-line mt-0.5" aria-hidden="true" />{blocked}</p> : null}
      {!blocked ? <p className="rounded-xl border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-700" data-testid="new-bare-note">
        It is made <b>inactive</b>: no class times, trainer, room or student yet. It runs on the {S} master calendar like the other {KIND_LABEL[kind]} batches. To start it, pick <b>Active</b> in its Status: you choose the student who moves in and set its class times, trainer and room then.</p> : null}
      <RefusalBanner error={error} onClose={() => setError(null)} />
      <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-background-200 bg-white pt-4">
        {why && !blocked && group !== undefined ? <span className="mr-auto text-xs text-amber-800" data-testid="new-why">{why}</span> : null}
        <button type="button" className={btnSoft} onClick={onClose}>Cancel</button>
        <button type="submit" className={btnPrimary} disabled={!!why} data-testid="new-save">Make batch</button>
      </div>
    </form>}
  </Drawer>;
}
