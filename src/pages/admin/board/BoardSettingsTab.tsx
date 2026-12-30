// STUDENT-BOARD (owner 2026-12-23): Student board settings for an Admin: the one switch (off by default; it cannot go on until the safety
// contacts are filled in), safety contacts, categories, how long ads stay, ads per student, the replies rule, warning words, clean-up.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button, Card, Field, TextArea, TextInput, Toggle } from "@/pages/admin/components/ui";
import { board, CATEGORIES, dayTime, messageOf, useBoardData, useBoardState } from "@/lib/board";
import { Loadable } from "./shared";

interface Settings { enabled: boolean; safetyPerson: string; safetyPhone: string; afterHours: string; categoriesOff: string[]; adDays: number; adsPerStudent: number; everyReplyWaits: boolean;
  warningWords: string[]; unsafeWords: string[]; keepMonths: number; cleanupAt: string | null; phoneAlerts: boolean;
  lastCleanup: Record<string, unknown> & { at?: string; ok?: boolean; failed?: string[] } }

const COUNT_WORDS: Record<string, string> = { endingAlerts: "ending alerts sent", endedAlerts: "ended alerts sent", studentsLeft: "students who left", ads: "ads deleted",
  announcements: "announcements deleted", discussionsClosed: "discussions closed", discussions: "discussions deleted", replies: "replies deleted", alerts: "alerts deleted", reports: "reports deleted" };

export default function BoardSettingsTab() {
  const q = useBoardData<Settings>("board_settings_get", {});
  return <Loadable q={q} empty={() => false}>{(s) => <SettingsForm s={s} again={q.again} />}</Loadable>;
}

function SettingsForm({ s, again }: { s: Settings; again: () => void }) {
  const [f, setF] = useState({ ...s, warning: s.warningWords.join(", "), unsafe: s.unsafeWords.join(", ") });
  useEffect(() => { setF({ ...s, warning: s.warningWords.join(", "), unsafe: s.unsafeWords.join(", ") }); }, [s]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const words = (t: string) => t.split(",").map((w) => w.trim()).filter(Boolean);
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      await board("board_settings_save", { p: { safetyPerson: f.safetyPerson, safetyPhone: f.safetyPhone, afterHours: f.afterHours, categoriesOff: f.categoriesOff, adDays: f.adDays,
        adsPerStudent: f.adsPerStudent, everyReplyWaits: f.everyReplyWaits, warningWords: words(f.warning), unsafeWords: words(f.unsafe), keepMonths: f.keepMonths, cleanupAt: f.cleanupAt } }, true);
      setMsg({ ok: true, text: "Saved." }); again();
    } catch (e) { setMsg({ ok: false, text: messageOf(e) }); } finally { setBusy(false); }
  };
  const lc = s.lastCleanup ?? {};
  return <div className="grid gap-4 xl:grid-cols-2" data-testid="board-settings">
    <SwitchCard enabled={s.enabled} ready={Boolean(s.safetyPerson.trim() && s.safetyPhone.trim() && s.afterHours.trim())} onDone={again} />
    <Card className="space-y-3 p-5">
      <h2 className="font-heading text-base font-semibold">Safety contacts</h2>
      <p className="text-sm text-foreground-600">{brandText("When words suggest a student may not be safe, every board Admin gets an alert inside Skyline with these contacts. Phone alerts are not available yet.")}</p>
      <Field label="Named person" required><TextInput value={f.safetyPerson} maxLength={120} onChange={(e) => setF({ ...f, safetyPerson: e.target.value })} data-testid="board-safety-person" /></Field>
      <Field label="Their phone" required><TextInput value={f.safetyPhone} maxLength={40} onChange={(e) => setF({ ...f, safetyPhone: e.target.value })} data-testid="board-safety-phone" /></Field>
      <Field label="Night and weekend contact" required hint="A person or service and their number."><TextInput value={f.afterHours} maxLength={200} onChange={(e) => setF({ ...f, afterHours: e.target.value })} data-testid="board-after-hours" /></Field>
    </Card>
    <Card className="space-y-3 p-5">
      <h2 className="font-heading text-base font-semibold">Ads</h2>
      <Field label="Categories shown"><div className="flex flex-wrap gap-2">{CATEGORIES.map((c) => { const on = !f.categoriesOff.includes(c.id); return <button key={c.id} type="button"
        onClick={() => setF({ ...f, categoriesOff: on ? [...f.categoriesOff, c.id] : f.categoriesOff.filter((x) => x !== c.id) })} aria-pressed={on}
        className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-primary-500 bg-primary-50 font-semibold" : "border-background-300 text-foreground-500 line-through"}`}>{c.label}</button>; })}</div></Field>
      <Field label="Longest an ad stays (days, 1 to 30)"><TextInput type="number" min={1} max={30} value={f.adDays} onChange={(e) => setF({ ...f, adDays: Number(e.target.value) })} /></Field>
      <Field label="Open ads per student (1 to 20)"><TextInput type="number" min={1} max={20} value={f.adsPerStudent} onChange={(e) => setF({ ...f, adsPerStudent: Number(e.target.value) })} /></Field>
      <p className="text-xs text-foreground-500">Every new, changed or reposted ad waits for an Admin. That rule cannot be switched off.</p>
    </Card>
    <Card className="space-y-3 p-5">
      <h2 className="font-heading text-base font-semibold">Discussions and words</h2>
      <Toggle checked={f.everyReplyWaits} onChange={(v: boolean) => setF({ ...f, everyReplyWaits: v })} label="Every reply waits for an Admin" />
      <p className="text-xs text-foreground-500">When off, safe replies show at once and a reply with a warning word waits.</p>
      <Field label="Warning words (comma between words)" hint="An ad or reply with one of these waits and is marked for the Admin."><TextArea rows={3} value={f.warning} onChange={(e) => setF({ ...f, warning: e.target.value })} /></Field>
      <Field label="Safety words (comma between words)" hint="These show 000 and Lifeline at once, put the item first and alert the safety contacts. The check cannot catch everything."><TextArea rows={3} value={f.unsafe} onChange={(e) => setF({ ...f, unsafe: e.target.value })} /></Field>
    </Card>
    <Card className="space-y-3 p-5">
      <h2 className="font-heading text-base font-semibold">Clean-up</h2>
      <Field label={brandText("Daily clean-up time (Melbourne)")}><TextInput type="time" value={f.cleanupAt ?? ""} onChange={(e) => setF({ ...f, cleanupAt: e.target.value })} /></Field>
      <Field label="Keep removed and reported items (months, 1 to 24)"><TextInput type="number" min={1} max={24} value={f.keepMonths} onChange={(e) => setF({ ...f, keepMonths: Number(e.target.value) })} /></Field>
      <div className="rounded-md bg-background-50 p-3 text-sm" data-testid="board-last-cleanup">
        <p className="font-medium">Last clean-up</p>
        {lc.at ? <><p>{dayTime(lc.at)}: {lc.ok === false || lc.failed?.length ? <span className="font-semibold text-red-700">some steps failed</span> : <span className="text-emerald-700">done</span>}</p>
          <p className="text-xs text-foreground-600">{Object.entries(lc).filter(([, n]) => typeof n === "number" && n > 0).map(([k, n]) => `${COUNT_WORDS[k] ?? k}: ${n}`).join(" · ") || "Nothing needed deleting."}</p>
          {lc.failed?.length ? <p className="text-xs text-red-700">Failed: {lc.failed.join(", ")}. Admins were told; it tries again tomorrow.</p> : null}</>
          : <p className="text-foreground-500">It has not run yet.</p>}
      </div>
    </Card>
    <div className="xl:col-span-2 flex items-center gap-3">
      <Button disabled={busy} onClick={() => void save()} data-testid="board-settings-save">{busy ? "Saving…" : "Save settings"}</Button>
      {msg ? <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p> : null}
    </div>
  </div>;
}

function SwitchCard({ enabled, ready, onDone }: { enabled: boolean; ready: boolean; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => { setBusy(true); setErr(""); try { await board("board_switch", { p_on: !enabled }, true); setAsking(false); onDone(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); } };
  return <Card className="p-5 xl:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-3" data-testid="board-switch">
      <div><h2 className="font-heading text-base font-semibold">Student board: {enabled ? "On" : "Off"}</h2>
        <p className="mt-1 text-sm text-foreground-600">{enabled ? "Current students 18 and over see it in their portal." : ready ? "Nobody sees it. Every board action is refused." : "Nobody sees it. Fill in and save the safety contacts before it can be turned on."}</p></div>
      <Button variant={enabled ? "outline" : "primary"} disabled={!enabled && !ready} title={!enabled && !ready ? "Fill in and save the safety contacts first" : undefined} onClick={() => setAsking(true)} data-testid="board-switch-open">{enabled ? "Turn off" : "Turn on"}</Button>
    </div>
    {asking ? <Drawer title={enabled ? "Turn the Student board off?" : "Turn the Student board on?"} width="narrow" testId="board-switch-drawer" onClose={() => { if (!busy) setAsking(false); }}
      actions={<Button disabled={busy} onClick={() => void go()} data-testid="board-switch-confirm">{busy ? "Saving…" : enabled ? "Turn off" : "Turn on"}</Button>}>
      <div className="space-y-3 py-4 text-sm"><p>{enabled ? "It leaves every student's menu at once. Nothing is deleted; the daily clean-up keeps running." : brandText("Current SLIT students aged 18 and over will see Student board in their portal. Nothing goes live without an Admin.")}</p>
        {err ? <p role="alert" className="text-red-700">{err}</p> : null}</div></Drawer> : null}
  </Card>;
}

/** The switch card in Website Settings, for an Admin (it opens the board's Settings). */
export function BoardSwitchLink() {
  const state = useBoardState();
  if (!state?.canSwitch) return null;
  return <Card className="p-5 xl:col-span-2"><div className="flex flex-wrap items-center justify-between gap-3" data-testid="board-settings-link">
    <div><h2 className="font-heading text-base font-semibold">Student board: {state.on ? "On" : "Off"}</h2>
      <p className="mt-1 text-sm text-foreground-600">{state.on ? "Students see it in their portal." : "Off by default. Fill in the safety contacts, then turn it on."}</p></div>
    <a href="/admin/board?tab=settings" className="inline-flex items-center rounded-md border border-background-300 px-4 py-2 text-sm font-medium hover:bg-background-100">Open board settings</a></div></Card>;
}
