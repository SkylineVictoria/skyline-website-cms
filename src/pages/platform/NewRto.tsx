import { useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button, TextInput, Toggle } from "@/pages/admin/components/ui";
import { call, inviteAdmin, type Part, type Values } from "@/lib/platform";
import { Line, LookFields, NameFields, PlaceFields } from "./RtoForm";

const STEPS = ["Organisation", "Place and contact", "Web address", "Look", "Parts", "First administrator"] as const;
const FIELDS: string[][] = [["name", "shortName", "legalName", "abn", "rto", "cricos", "trialLabel"], ["address", "suburb", "postcode", "state", "timezone", "phone", "email", "website", "emailDomain"], ["host", "hostEvidence", "prefix"], ["logo", "primary", "accent"], [], ["adminName", "adminEmail"]];

/** Setting up an organisation: six short steps, then one save. The same try can be sent again: the organisation is made once. */
export default function NewRto({ parts, onClose, onMade }: { parts: Part[]; onClose: () => void; onMade: (id: string) => void }) {
  const id = useMemo(() => crypto.randomUUID(), []);
  const [step, setStep] = useState(0), [v, setV] = useState<Values>({ primary: "#1f4e79", accent: "#5b6b7b" }), [off, setOff] = useState<string[]>([]), [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [made, setMade] = useState<{ link: string | null; words: string } | null>(null);
  const set = (key: string, value: string) => { setV((x) => ({ ...x, [key]: value })); setErrors((x) => { const { [key]: _gone, ...rest } = x; return rest; }); };
  const facts = () => Object.fromEntries(Object.entries({ ...v, id, prefix: (v.prefix ?? "").toUpperCase(), host: (v.host ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") }).filter(([k, x]) => x !== "" && k !== "adminName" && k !== "adminEmail"));

  const go = async (to: number) => {
    if (to <= step) { setStep(to); return; }
    setBusy(true); setProblem("");
    try {
      const all = await call<Record<string, string>>("platform_rto_check", { p: facts() }), here = Object.fromEntries(Object.entries(all).filter(([k]) => FIELDS[step].includes(k)));
      setErrors(here);
      if (!Object.keys(here).length) setStep(step + 1);
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  const save = async () => {
    const mine: Record<string, string> = {};
    if ((v.adminName ?? "").trim().length < 2) mine.adminName = "Enter the person's name.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test((v.adminEmail ?? "").trim())) mine.adminEmail = "Enter a valid email address.";
    if (Object.keys(mine).length) { setErrors(mine); return; }
    setBusy(true); setProblem("");
    try {
      const r = await call<{ ok: boolean; host?: string; errors?: Record<string, string> }>("platform_rto_create", { p: { ...facts(), contactName: v.adminName, modulesOff: off } });
      if (!r.ok) { const e = r.errors ?? {}; setErrors(e); const at = FIELDS.findIndex((f) => f.some((k) => k in e)); if (at >= 0) setStep(at); else setProblem("Check the answers and try again."); return; }
      try {
        const a = await inviteAdmin(r.host ?? String(facts().host), (v.adminName ?? "").trim(), (v.adminEmail ?? "").trim());
        setMade({ link: a.link, words: a.joined ? "This person already signs in to Skyline and can now open this organisation too." : a.emailSent ? "The administrator got an email to choose a password." : a.link ? "No email was sent. Give the administrator this link to choose a password:" : "No email was sent. This person already has a sign-in and uses their own password." });
      } catch (e) { setMade({ link: null, words: `The organisation is ready, but its administrator was not invited: ${(e as Error).message} Invite them from its page.` }); }
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };

  const form = { v, set, errors };
  return <Drawer title="New organisation" onClose={() => (made ? onMade(id) : onClose())} testId="new-rto">
    <div className="mx-auto max-w-2xl space-y-5 p-4 sm:p-6">
      {made ? <div role="status" className="space-y-4 rounded-lg border border-emerald-300 bg-emerald-50 p-5">
        <h2 className="text-lg font-semibold text-emerald-900">{v.name} is ready</h2><p className="text-sm text-emerald-900">{made.words}</p>
        {made.link ? <p className="break-all rounded bg-white p-3 font-mono text-xs">{made.link}</p> : null}
        <Button onClick={() => onMade(id)}>Open it</Button></div> : <>
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{STEPS.map((s, i) => <li key={s}><button type="button" disabled={i >= step || busy} onClick={() => void go(i)} aria-current={i === step ? "step" : undefined} className={i === step ? "font-semibold text-primary-700" : i < step ? "text-foreground-700 underline" : "cursor-default text-foreground-500"}>{i + 1}. {s}</button></li>)}</ol>
        <h2 className="text-lg font-semibold text-foreground-950">{STEPS[step]}</h2>
        {step === 0 ? <NameFields {...form} /> : null}
        {step === 1 ? <PlaceFields {...form} withParts /> : null}
        {step === 2 ? <div className="space-y-4">
          <Line id="rto-host" label="Web address" required error={errors.host} hint="Where its website and sign-in open, for example portal.example.edu.au"><TextInput id="rto-host" value={v.host ?? ""} onChange={(e) => set("host", e.target.value)} /></Line>
          <Line id="rto-hostEvidence" label="How did you check that it owns this address?" required error={errors.hostEvidence}><TextInput id="rto-hostEvidence" value={v.hostEvidence ?? ""} maxLength={300} onChange={(e) => set("hostEvidence", e.target.value)} /></Line>
          <Line id="rto-prefix" label="Letters for its numbers" required error={errors.prefix} hint="2 to 10 letters. Its student, invoice and certificate numbers start with them. They cannot be changed later."><TextInput id="rto-prefix" value={v.prefix ?? ""} maxLength={10} onChange={(e) => set("prefix", e.target.value.toUpperCase())} /></Line>
        </div> : null}
        {step === 3 ? <LookFields {...form} /> : null}
        {step === 4 ? <><p className="text-sm text-foreground-700">Courses, students, admissions, assessments and Document Studio are always there. Switch off what this organisation does not use.</p>
          <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{parts.map((p) => <li key={p.key} className="flex items-center justify-between gap-3 px-4 py-3"><div><p className="text-sm font-medium text-foreground-900">{p.name}</p><p className="text-xs text-foreground-600">{p.about}</p></div><Toggle checked={!off.includes(p.key)} label={p.name} labelHidden onChange={(on) => setOff((x) => (on ? x.filter((k) => k !== p.key) : [...x, p.key]))} /></li>)}</ul></> : null}
        {step === 5 ? <div className="space-y-4"><p className="text-sm text-foreground-700">This person looks after the organisation: its settings, users and connections.</p>
          <Line id="rto-adminName" label="Name" required error={errors.adminName}><TextInput id="rto-adminName" value={v.adminName ?? ""} maxLength={120} onChange={(e) => set("adminName", e.target.value)} /></Line>
          <Line id="rto-adminEmail" label="Email" required error={errors.adminEmail}><TextInput id="rto-adminEmail" type="email" value={v.adminEmail ?? ""} maxLength={254} onChange={(e) => set("adminEmail", e.target.value)} /></Line></div> : null}
        {problem ? <p role="alert" className="text-sm font-medium text-red-700">{problem}</p> : null}
        <div className="flex justify-between gap-3 border-t border-background-200 pt-4"><Button variant="outline" disabled={busy || step === 0} onClick={() => void go(step - 1)}>Back</Button>
          {step < STEPS.length - 1 ? <Button disabled={busy} onClick={() => void go(step + 1)}>{busy ? "Checking…" : "Next"}</Button> : <Button disabled={busy} onClick={() => void save()}>{busy ? "Setting up…" : "Create organisation"}</Button>}</div>
      </>}
    </div>
  </Drawer>;
}
