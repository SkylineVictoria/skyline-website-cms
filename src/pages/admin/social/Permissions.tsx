import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Select, TextInput } from "@/pages/admin/components/ui";
import { messageOf, social } from "./api";
import { Btn, input, Note } from "./kit";
import { fileUrl, melbourneDay, platform, putFile, type Permission, type PlatformId } from "./model";

/** The written permission of a student who is shown or named: pick one that is saved, or save a new signed form. */
export default function Permissions({ picked, onPick }: { picked: string[]; onPick: (ids: string[]) => void }) {
  const [rows, setRows] = useState<Permission[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(""), [day, setDay] = useState(""), [age, setAge] = useState(""), [guardian, setGuardian] = useState(""), [form, setForm] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [stopped, setStopped] = useState<{ stopped: number; live: { title: string; platform: PlatformId; url: string | null }[] } | null>(null), [asking, setAsking] = useState("");
  const load = useCallback(() => social<Permission[]>("social_permissions_list").then(setRows).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(""); try { await f(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const save = () => run(async () => {
    if (!form) throw new Error("Add the signed form."); if (!age) throw new Error("Say if the student is under 18.");
    const id = await social<string>("social_permission_save", { p_name: name, p_given_on: day || null, p_path: await putFile(form, "permissions"), p_under_18: age === "yes", p_guardian: guardian || null }, true);
    onPick([...picked, id]); setAdding(false); setName(""); setDay(""); setAge(""); setGuardian(""); setForm(null); await load();
  });
  const takeBack = (id: string) => run(async () => { setStopped(await social("social_permission_take_back", { p_id: id }, true)); onPick(picked.filter((p) => p !== id)); setAsking(""); await load(); });
  return <div className="space-y-3 rounded-2xl bg-[#ECEEF0] p-3" data-testid="social-permissions">
    {rows.filter((r) => !r.takenBackAt).map((r) => <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-2">
      <label className="flex min-h-[44px] flex-1 items-center gap-3 font-semibold"><input type="checkbox" className="h-5 w-5" checked={picked.includes(r.id)} onChange={(e) => onPick(e.target.checked ? [...picked, r.id] : picked.filter((p) => p !== r.id))} />{r.name}{r.under18 ? <small className="font-normal">signed by {r.guardian}</small> : null}</label>
      <Btn kind="quiet" onClick={() => void run(async () => { window.open(await fileUrl(r.path), "_blank", "noopener"); })}>See form</Btn>
      {asking === r.id ? <><Btn kind="danger" disabled={busy} data-testid="permission-back-yes" onClick={() => void takeBack(r.id)}>Yes, stop their posts</Btn><Btn kind="quiet" onClick={() => setAsking("")}>No</Btn></> : <Btn kind="quiet" onClick={() => setAsking(r.id)}>Taken back</Btn>}
    </div>)}
    {stopped ? <Note bad={stopped.live.length > 0}>{stopped.stopped} waiting posts stopped. {stopped.live.length ? "Take these down now: " : "Nothing is live."}{stopped.live.map((l, i) => <span key={i}>{i ? ", " : ""}{l.url ? <a className="underline" href={l.url} target="_blank" rel="noopener noreferrer">{l.title} ({platform(l.platform).label})</a> : `${l.title} (${platform(l.platform).label})`}</span>)}</Note> : null}
    {adding ? <div className="space-y-3 rounded-xl bg-white p-3">
      <label className="block text-sm font-semibold">Student's full name<input className={input} value={name} onChange={(e) => setName(e.target.value)} data-testid="permission-name" /></label>
      <label className="block text-sm font-semibold">Day the form was signed<TextInput type="date" max={melbourneDay()} value={day} onChange={(e) => setDay(e.target.value)} /></label>
      <label className="block text-sm font-semibold">Under 18?<Select value={age} onChange={(e) => setAge(e.target.value)} aria-label="Under 18"><option value="">Choose</option><option value="no">No</option><option value="yes">Yes</option></Select></label>
      {age === "yes" ? <label className="block text-sm font-semibold">Parent or guardian who signed<input className={input} value={guardian} onChange={(e) => setGuardian(e.target.value)} /></label> : null}
      <label className="block text-sm font-semibold">Signed form<input type="file" accept="image/jpeg,image/png,application/pdf" className={input} onChange={(e) => setForm(e.target.files?.[0] ?? null)} data-testid="permission-form" /></label>
      <div className="flex gap-2"><Btn disabled={busy} data-testid="permission-save" onClick={() => void save()}>{busy ? "Saving…" : "Save permission"}</Btn><Btn kind="quiet" onClick={() => setAdding(false)}>Close</Btn></div>
    </div> : <Btn kind="quiet" icon="ri-add-line" data-testid="permission-add" onClick={() => setAdding(true)}>Add a signed permission</Btn>}
    {error ? <Note bad>{error}</Note> : null}
  </div>;
}
