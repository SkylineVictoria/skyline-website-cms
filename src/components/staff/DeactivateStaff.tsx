// STAFF-USERS (owner 2026-12-24): make a staff member inactive. Their login stops working for staff at once. Someone who is also an Admin or Editor keeps
// that access unless the Admin says otherwise here: the question has to be answered first (the database refuses the change without an answer).
// rule-policy: technical staff-users 2026-12-24 owner (STAFF-USERS): the question and its wording; the database decides.
import { useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, TextInput } from "@/pages/admin/components/ui";
import { adminDeactivateStaff } from "@/lib/staffApi";
import { accessOf, peopleList, type Person } from "@/lib/people";

export default function DeactivateStaff({ id, name, isTrainer, onClose, onDone }: { id: string; name?: string; isTrainer?: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [person, setPerson] = useState<Person | null | undefined>(undefined);
  const [remove, setRemove] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    peopleList().then((l) => { if (live) setPerson(l.people.find((p) => p.staffId === id) ?? null); }, (e: Error) => { if (live) { setPerson(null); setError(e.message); } });
    return () => { live = false; };
  }, [id]);
  const who = name ?? person?.name ?? "this person", access = person ? accessOf(person) : null;
  const save = async () => {
    setBusy(true); setError("");
    try {
      await adminDeactivateStaff(id, note.trim(), access ? remove : null);
      onDone([isTrainer ? "Marked inactive, and taken off their courses and upcoming classes." : "Marked inactive.", access ? (remove ? `Their ${access} access was removed too.` : `They keep their ${access} access.`) : ""].filter(Boolean).join(" "));
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); setBusy(false); }
  };
  return <Modal open title={`Make ${who} inactive`} closable={!busy} onClose={() => { if (!busy) onClose(); }}
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy || person === undefined || (!!access && remove === null)} onClick={() => void save()} data-testid="deactivate-confirm">{busy ? "Saving…" : "Make inactive"}</Button></>}>
    {person === undefined ? <LoadingState variant="list" /> : <div className="space-y-4 text-sm text-foreground-800">
      <p>They can no longer use the Staff Portal or punch in. Their record, documents and history stay, and you can make them active again.{isTrainer ? " They are taken off all their courses and out of every upcoming class (those classes show \"No trainer\" until one is picked). Past classes keep them." : ""}</p>
      {access ? <fieldset className="rounded-md border border-background-300 bg-background-100 p-3 text-foreground-950" data-testid="also-admin">
        <legend className="px-1 font-semibold">{who} also has {access} access</legend>
        <p className="mb-2">Remove it as well?</p>
        <label className="flex cursor-pointer items-start gap-2 py-1"><input type="radio" name="also-admin" className="mt-1" checked={remove === true} onChange={() => setRemove(true)} data-testid="also-admin-remove" /><span><b>Yes, remove {access} access too.</b> They can no longer open the admin site.</span></label>
        <label className="flex cursor-pointer items-start gap-2 py-1"><input type="radio" name="also-admin" className="mt-1" checked={remove === false} onChange={() => setRemove(false)} data-testid="also-admin-keep" /><span><b>No, keep it.</b> They stay an {access} but are no longer staff.</span></label>
      </fieldset> : null}
      <Field label="Note" hint="Optional. Kept in their history."><TextInput value={note} onChange={(e) => setNote(e.target.value)} data-testid="staff-decision-note" /></Field>
      {error ? <p role="alert" className="rounded-md border border-background-300 bg-background-100 px-3 py-2 text-foreground-950">{error}</p> : null}
    </div>}
  </Modal>;
}
