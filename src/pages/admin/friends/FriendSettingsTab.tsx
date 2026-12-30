import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AdminError, AdminLoading, Button, Card, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { fmtDateTime as formatDateTime } from "@/lib/hrTime";
import { friends, useFriendState, useFriends, wordsOf, type FriendSettings } from "@/lib/friends";

export default function FriendSettingsTab() {
  const q = useFriends<FriendSettings>("friend_settings_get");
  if (q.error && !q.data) return <AdminError message={wordsOf(q.error)} onRetry={q.again} />;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  return q.data ? <Form s={q.data} /> : <AdminLoading variant="list" rows={3} />;
}

// rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
const formOf = (s: FriendSettings) => ({ amount: s.amountCents === null ? "" : String(s.amountCents / 100), maxPerYear: s.maxPerYear === null ? "" : String(s.maxPerYear), rememberDays: String(s.rememberDays), who: s.who as string });
function Form({ s }: { s: FriendSettings }) {
  const admin = s.role === "admin", saved = JSON.stringify(formOf(s));
  const [f, setF] = useState(formOf(s)), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [asking, setAsking] = useState(false), [signing, setSigning] = useState(false);
  const [, setParams] = useSearchParams();
  useEffect(() => setF(JSON.parse(saved) as ReturnType<typeof formOf>), [saved]);
  const change = (k: keyof typeof f) => (v: string) => { setMsg(null); setF((x) => ({ ...x, [k]: v })); };
  const save = async () => { setBusy(true); setMsg(null); try { await friends("friend_settings_save", { p: f }, true); setMsg({ ok: true, text: "Saved." }); } catch (e) { setMsg({ ok: false, text: wordsOf(e) }); } finally { setBusy(false); } };
  const turn = async () => { setBusy(true); setMsg(null); try { setParams({ tab: "settings" }, { replace: true }); await friends("friend_switch", { p_on: !s.on }, true); setAsking(false); } catch (e) { setMsg({ ok: false, text: wordsOf(e) }); } finally { setBusy(false); } };
  const file = async () => { const c = s.confirmation; if (!c) return; try { const r = await friends<{ name: string; type: string; file: string }>("friend_confirm_file", { p_id: c.id }); const a = document.createElement("a"); a.href = `data:${r.type};base64,${r.file.replace(/\s/g, "")}`; a.download = r.name; a.click(); } catch (e) { setMsg({ ok: false, text: wordsOf(e) }); } };
  const ready = s.amountCents !== null && s.maxPerYear !== null, changed = JSON.stringify(f) !== saved;
  return <div className="grid gap-4 xl:grid-cols-2" data-testid="friend-settings">
    <Card className="p-5 xl:col-span-2"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-heading text-base font-semibold" data-testid="friend-switch-state">Bring a friend: {s.on ? "On" : "Off"}</h2>
      <p className="mt-1 text-sm text-foreground-600">{s.on ? "Current students see it in their portal." : ready ? "Nobody sees it, and links show a page that says it is not open." : "Nobody sees it. Save the amount and the most friends each year, then turn it on."}</p></div>
      {admin ? <Button variant={s.on ? "outline" : "primary"} disabled={!s.on && (!ready || changed)} title={!s.on && !ready ? "Save the settings first" : undefined} onClick={() => setAsking(true)} data-testid="friend-switch">{s.on ? "Turn off" : "Turn on"}</Button> : null}</div></Card>
    <Card className="space-y-3 p-5"><h2 className="font-heading text-base font-semibold">Credit</h2>
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <Field label="Amount in dollars ($1 to $5,000)" required hint="A friend keeps the amount of the day they joined."><TextInput inputMode="decimal" value={f.amount} disabled={!admin} onChange={(e) => change("amount")(e.target.value)} data-testid="friend-set-amount" /></Field>
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <Field label="Most friends that count each year, for one student" required><TextInput inputMode="numeric" value={f.maxPerYear} disabled={!admin} onChange={(e) => change("maxPerYear")(e.target.value)} data-testid="friend-set-max" /></Field>
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <Field label="Days a link remembers the invite" required><TextInput inputMode="numeric" value={f.rememberDays} disabled={!admin} onChange={(e) => change("rememberDays")(e.target.value)} data-testid="friend-set-days" /></Field></Card>
    <Card className="space-y-3 p-5"><h2 className="font-heading text-base font-semibold">Who can be invited</h2>
      <Field label="Friends that can give a credit"><Select value={f.who} disabled={!admin || !s.confirmation} onChange={(e) => change("who")(e.target.value)} data-testid="friend-set-who"><option value="local">Citizens and permanent residents only</option><option value="all">Overseas friends too</option></Select></Field>
      {s.confirmation ? <p className="text-sm text-foreground-700">Signed by {s.confirmation.signedName}, {formatDateTime(s.confirmation.signedAt)}. <button type="button" onClick={() => void file()} className="font-semibold text-primary-700 hover:underline">{s.confirmation.fileName}</button></p>
        : <p className="text-sm text-foreground-700" data-testid="friend-locked"><i className="ri-lock-line" aria-hidden="true" /> Overseas friends are locked until the RTO Manager uploads a written confirmation and signs it.</p>}
      {s.canSign ? <Button variant="outline" onClick={() => setSigning(true)} data-testid="friend-sign">{s.confirmation ? "Sign a new confirmation" : "Upload and sign"}</Button> : null}</Card>
    {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
    <div className="flex flex-wrap items-center gap-3 xl:col-span-2">{admin ? <Button disabled={busy || !changed} onClick={() => void save()} data-testid="friend-save-settings">{busy ? "Saving…" : "Save settings"}</Button> : null}{msg && !asking ? <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p> : null}
      {s.lastRun.at ? <p className="text-sm text-foreground-600">Last daily check {formatDateTime(s.lastRun.at)}{s.lastRun.failed?.length ? <span className="text-red-700">: {s.lastRun.failed.length} failed</span> : ""}</p> : null}</div>
    {asking ? <Drawer title={s.on ? "Turn Bring a friend off?" : "Turn Bring a friend on?"} width="narrow" testId="friend-switch-drawer" onClose={() => { if (!busy) setAsking(false); }}><div className="space-y-3 py-4 text-sm">
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <p>{s.on ? "It leaves every student's menu, and links show a page that says it is not open. Approved credits that are not used yet wait until it is on again. Nothing is deleted." : "Every current student sees it in their portal and can send their link."}</p>{msg && !msg.ok ? <p role="alert" className="text-red-700">{msg.text}</p> : null}<Button disabled={busy} onClick={() => void turn()} data-testid="friend-switch-yes">{busy ? "Saving…" : s.on ? "Turn off" : "Turn on"}</Button></div></Drawer> : null}
    {signing ? <Sign onClose={() => setSigning(false)} /> : null}
  </div>;
}

function Sign({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null), [name, setName] = useState(""), [agree, setAgree] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const send = async () => {
    if (!file) return; setBusy(true); setError("");
    try {
      if (file.size > 3 * 1024 * 1024) throw new Error("The file is too big. Use one under 3 MB.");
      const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => no(new Error("The file could not be read.")); r.readAsDataURL(file); });
      await friends("friend_confirm_sign", { p_file_name: file.name, p_file_type: file.type, p_file: data, p_name: name, p_agree: agree }, true); onClose();
    } catch (e) { setError(wordsOf(e)); } finally { setBusy(false); }
  };
  return <Drawer title="Overseas friends: written confirmation" width="narrow" testId="friend-sign-drawer" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-sm">
    {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
    <Field label="Written confirmation (PDF, PNG or JPG, under 3 MB)" required><input type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="friend-sign-file" /></Field>
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 h-4 w-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="friend-sign-agree" /><span>{brandText("I am the RTO Manager. This document confirms that SLIT may give a credit when an overseas friend joins.")}</span></label>
    {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
    <Field label="Type your full name to sign" required><TextInput value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="friend-sign-name" /></Field>
    <p role="alert" className="text-red-700">{error}</p><Button disabled={busy || !file || !agree || name.trim().length < 3} onClick={() => void send()} data-testid="friend-sign-send">{busy ? "Saving…" : "Sign"}</Button></div></Drawer>;
}

/** The card in Website Settings: the only way in while it is off. */
export function FriendSwitchLink() {
  const state = useFriendState();
  if (!state?.canSwitch) return null;
  return <Card className="p-5 xl:col-span-2"><div className="flex flex-wrap items-center justify-between gap-3" data-testid="friend-settings-link"><div><h2 className="font-heading text-base font-semibold">Bring a friend: {state.on ? "On" : "Off"}</h2>
    <p className="mt-1 text-sm text-foreground-600">{state.on ? "Students see it in their portal." : "A student invites a friend and gets money off the next invoice. Nobody sees it while it is off."}</p></div>
    <Link to="/admin/friends?tab=settings" className="inline-flex items-center rounded-md border border-background-300 px-4 py-2 text-sm font-medium hover:bg-background-100">Open its settings</Link></div></Card>;
}
