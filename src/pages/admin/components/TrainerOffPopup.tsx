// CLASS-DELIVERY-AUTOMATIC (owner, 2026-12-03: "No need punch in punch out. If the trainer is off completely the class needs to get
// rescheduled and the admin needs a popup to reschedule that"): every admin page opens this popup when a class (from the delivered-hours
// rule's start to 62 days ahead) falls on a day its trainer is off (time off in Bookings, or no longer active). Each one is rescheduled
// from here (RescheduleClassDialog); "Later" hides it for this browser session until another class is added to the list.
// rule-policy: technical class-delivery-automatic 2026-12-03 owner (CLASS-DELIVERY-AUTOMATIC): the admin's popup lists classes whose trainer is off; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";

interface OffClass { id: string; date: string; start: string; end: string; unit: string | null; unitName: string | null; batch: string | null; why: string; past: boolean }
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const KEY = "trainer-off-popup-later";

export default function TrainerOffPopup() {
  const [list, setList] = useState<OffClass[]>([]);
  const [open, setOpen] = useState(false);
  const [moving, setMoving] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async (first: boolean) => {
    const { data, error } = await supabase.rpc("classes_trainer_off");
    if (error || !Array.isArray(data)) return;
    const rows = data as OffClass[];
    setList(rows);
    if (!first) return;
    let later = "";
    try { later = sessionStorage.getItem(KEY) ?? ""; } catch { later = ""; }
    // a class not in the list the admin put off reopens the popup
    if (rows.some((r) => !later.split(",").includes(r.id))) setOpen(true);
  }, []);
  useEffect(() => { void load(true); }, [load]);
  const putOff = () => {
    setOpen(false);
    try { sessionStorage.setItem(KEY, list.map((r) => r.id).join(",")); } catch { /* the popup simply opens again next time */ }
  };
  if (!list.length && !open) return null;
  return <>
    {list.length && !open ? <button type="button" onClick={() => setOpen(true)} title="Classes whose trainer is off"
      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100" data-testid="trainer-off-chip">
      <i className="ri-user-unfollow-line" aria-hidden="true" />{list.length}</button> : null}
    <Modal open={open} title="Trainer off: reschedule these classes" width="max-w-xl" onClose={putOff}
      footer={<div className="flex justify-end"><Button variant="outline" onClick={putOff}>Later</Button></div>}>
      <div className="space-y-3 text-sm" data-testid="trainer-off-popup">
        <p className="text-foreground-700">The trainer is off on these days, so the classes can&rsquo;t run and don&rsquo;t count as delivered. Give each one a new time.</p>
        {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-green-800">{notice}</p> : null}
        {!list.length ? <p className="rounded-lg bg-green-50 p-2 text-green-800">All rescheduled.</p> : null}
        <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{list.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          <div className="min-w-[170px] flex-1">
            <p className="font-semibold text-foreground-950">{c.unit ?? "Class"} · {day(c.date)} · {c.start}–{c.end}{c.past ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">missed</span> : null}</p>
            <p className="truncate text-xs text-foreground-600">{[c.batch, c.why].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" onClick={() => { setNotice(""); setMoving(c.id); }} data-testid="trainer-off-reschedule"
            className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-calendar-event-line" aria-hidden="true" />Reschedule</button>
        </li>)}</ul>
      </div>
    </Modal>
    {moving ? <RescheduleClassDialog sessionId={moving} onClose={() => setMoving("")} onDone={(msg) => { setMoving(""); setNotice(msg); void load(false); }} /> : null}
  </>;
}
