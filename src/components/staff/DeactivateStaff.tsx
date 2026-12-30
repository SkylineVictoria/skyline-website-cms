// STAFF-USERS (owner 2026-12-24): make a staff member inactive. Their login stops working for staff. Someone who is also an Admin or Editor keeps
// that access unless the Admin says otherwise here: the question has to be answered first (the database refuses the change without an answer).
// HR-JOB-FORM-TIDY (owner 2026-12-30): their last working day is asked, today or later. A later day changes nothing until that day is over; what they have after it is shown before saving.
// rule-policy: technical staff-users 2026-12-24 owner (STAFF-USERS): the questions and their wording; the database decides.
import { useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, TextInput } from "@/pages/admin/components/ui";
import { fmtRange } from "@/lib/hrTime";
import { shortDay } from "@/lib/leaving";
import { adminDeactivateStaff, adminLeavingPreview, type LeavingPreview } from "@/lib/staffApi";
import { accessOf, peopleList, type Person } from "@/lib/people";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const days = (from: string, to: string) => (from === to ? shortDay(from) : fmtRange(from, to));
/** What they still have after the last day, and what still waits, in short lines. */
function Ahead({ p, day }: { p: LeavingPreview; day: string }) {
  const today = day === p.today, waiting = p.leave.filter((l) => l.status === "pending"), after = p.leave.filter((l) => l.status === "approved" && l.after);
  const lines: { key: string; text: string }[] = [
    p.classes ? { key: "classes", text: `${count(p.classes, "class", "classes")} ${today ? "from today" : "after this day"}, the first on ${shortDay(p.firstClass!)}. ${p.classes === 1 ? "It shows" : "They show"} “No trainer” until somebody else is picked.` } : { key: "classes", text: today ? "No upcoming classes." : "No classes after this day." },
    ...(p.onlyTrainerOf ? [{ key: "only", text: `They are the only trainer of ${p.onlyTrainerOf}. Add another trainer to it first${today ? "" : ", or they stay active after the last day"}.` }] : []),
    ...(waiting.length ? [{ key: "leave", text: `Leave still waiting for an answer: ${waiting.map((l) => `${l.type}, ${days(l.from, l.to)}`).join("; ")}.` }] : []),
    ...(after.length ? [{ key: "leave-after", text: `Approved leave after the last day: ${after.map((l) => `${l.type}, ${days(l.from, l.to)}`).join("; ")}. Cancel it on their Leave tab.` }] : []),
    ...(p.hours.length ? [{ key: "hours", text: `Hours not approved yet: ${p.hours.map((h) => fmtRange(h.from, h.to)).join("; ")}. They can still be approved after the last day.` }] : []),
    ...(p.requests ? [{ key: "requests", text: `${count(p.requests, "time correction")} still ${p.requests === 1 ? "waits" : "wait"} for an answer.` }] : []),
    ...(!waiting.length && !p.hours.length && !p.requests ? [{ key: "nothing", text: "No leave or hours are waiting." }] : []),
  ];
  return <div className="rounded-md border border-background-300 bg-background-100 p-3 text-foreground-950" data-testid="leaving-ahead"><p className="mb-1 font-semibold">Before you save</p>
    <ul className="list-disc space-y-1 pl-5">{lines.map((l) => <li key={l.key} data-testid={`leaving-${l.key}`}>{l.text}</li>)}</ul></div>;
}

export default function DeactivateStaff({ id, name, isTrainer, onClose, onDone }: { id: string; name?: string; isTrainer?: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [person, setPerson] = useState<Person | null | undefined>(undefined);
  const [remove, setRemove] = useState<boolean | null>(null);
  const [day, setDay] = useState(""), [ahead, setAhead] = useState<LeavingPreview | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([peopleList(), adminLeavingPreview(id, null)]).then(([l, p]) => {
      if (!live) return;
      const found = l.people.find((x) => x.staffId === id) ?? null, set = found?.leaving && !found.leaving.done ? found.leaving : null;
      if (set) { setDay(set.lastDay < p.today ? "" : set.lastDay); setNote(set.note); setRemove(set.removeAccess); }
      setAhead(p); setPerson(found);
    }, (e: Error) => { if (live) { setPerson(null); setError(e.message); } });
    return () => { live = false; };
  }, [id]);
  const today = ahead?.today ?? "", past = !!day && !!today && day < today, good = !!day && !!today && !past;
  useEffect(() => { // what they have after the chosen day
    if (!good) return;
    let live = true;
    const timer = window.setTimeout(() => { adminLeavingPreview(id, day).then((p) => { if (live) setAhead(p); }, (e: Error) => { if (live) setError(e.message); }); }, 150);
    return () => { live = false; window.clearTimeout(timer); };
  }, [id, day, good]);
  const who = name ?? person?.name ?? "this person", access = person ? accessOf(person) : null, changing = !!person?.leaving && !person.leaving.done, now = good && day === today, later = good && !now;
  const save = async () => {
    setBusy(true); setError("");
    try {
      await adminDeactivateStaff(id, note.trim(), access ? remove : null, day);
      onDone(later ? `Last working day set to ${shortDay(day)}. ${who} stays active until the end of that day.`
        : [isTrainer ? "Marked inactive, and taken off their courses and upcoming classes." : "Marked inactive.", access ? (remove ? `Their ${access} access was removed too.` : `They keep their ${access} access.`) : ""].filter(Boolean).join(" "));
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); setBusy(false); }
  };
  const missing = person === undefined ? "Loading" : !day ? "Choose their last working day" : past ? "Choose today or a later day" : access && remove === null ? `Choose whether to remove their ${access} access` : "";
  return <Modal open title={changing ? `Change the last day of ${who}` : `Make ${who} inactive`} closable={!busy} onClose={() => { if (!busy) onClose(); }}
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy || !!missing} title={missing || undefined} onClick={() => void save()} data-testid="deactivate-confirm">{busy ? "Saving…" : later ? "Save last day" : "Make inactive"}</Button></>}>
    {person === undefined ? <LoadingState variant="list" /> : <div className="space-y-4 text-sm text-foreground-800">
      <div className="max-w-60"><Field label="Last working day" required hint={past ? undefined : "Today or a later day."}><TextInput type="date" min={today || undefined} value={day} disabled={busy} aria-invalid={past} onChange={(e) => setDay(e.target.value)} data-testid="last-day" /></Field>
        {past ? <p role="alert" className="mt-1 text-xs font-medium text-primary-700" data-testid="last-day-problem">The last working day must be today or later.</p> : null}</div>
      <p data-testid="last-day-what">{later ? `They stay active until the end of ${shortDay(day)}, then become inactive by themselves.` : now ? "They become inactive as soon as you save." : "After that day they become inactive."} Then they can no longer use the Staff Portal or punch in{isTrainer ? ", and they are taken off all their courses and out of every upcoming class. Past classes keep them" : ""}. Their record, documents and history stay, and you can make them active again. Final pay is done in Xero.</p>
      {good && ahead ? <Ahead p={ahead} day={day} /> : null}
      {access ? <fieldset className="rounded-md border border-background-300 bg-background-100 p-3 text-foreground-950" data-testid="also-admin">
        <legend className="px-1 font-semibold">{who} also has {access} access</legend>
        <p className="mb-2">Remove it as well{later ? " after the last day" : ""}?</p>
        <label className="flex cursor-pointer items-start gap-2 py-1"><input type="radio" name="also-admin" className="mt-1" checked={remove === true} onChange={() => setRemove(true)} data-testid="also-admin-remove" /><span><b>Yes, remove {access} access too.</b> They can no longer open the admin site.</span></label>
        <label className="flex cursor-pointer items-start gap-2 py-1"><input type="radio" name="also-admin" className="mt-1" checked={remove === false} onChange={() => setRemove(false)} data-testid="also-admin-keep" /><span><b>No, keep it.</b> They stay an {access} but are no longer staff.</span></label>
      </fieldset> : null}
      <Field label="Note" hint="Optional. Kept in their history."><TextInput value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} data-testid="staff-decision-note" /></Field>
      {error ? <p role="alert" className="rounded-md border border-background-300 bg-background-100 px-3 py-2 text-foreground-950" data-testid="deactivate-error">{error}</p> : null}
    </div>}
  </Modal>;
}
