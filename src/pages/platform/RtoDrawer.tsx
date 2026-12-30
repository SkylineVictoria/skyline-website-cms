import { useCallback, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { AdminError, AdminLoading, Badge, Button, SectionTabs, TextInput, Toggle } from "@/pages/admin/components/ui";
import { call, day, inviteAdmin, useLoaded, type Part, type RtoDetail, type Values } from "@/lib/platform";
import { Line, LookFields, NameFields, PlaceFields } from "./RtoForm";

const DID: Record<string, string> = {
  create: "Organisation created", platform_create: "Organisation created", platform_view: "Opened by a platform administrator", details: "Details changed", suspend: "Suspended", reactivate: "Switched on again", module_on: "Part switched on", module_off: "Part switched off",
  domain_add: "Web address added", domain_primary: "Main web address changed", domain_remove: "Web address removed", domain: "Web address checked", domain_claim: "Web address asked for", domain_verify: "Web address checked", domain_revoke: "Web address removed",
  membership: "Member changed", member_invite: "Member invited", member_invite_cancel: "Invitation cancelled", member_accept: "Invitation accepted", member_joined: "Somebody with a Skyline sign-in was added", agency: "Agency link changed", organisation_opened: "Opened by somebody who switched organisation",
  config_draft: "Settings draft saved", config_publish: "Settings published", config_restore: "Settings restored",
};
const say = (d: Record<string, unknown>) => Object.entries(d ?? {}).filter(([, x]) => x !== "" && x !== null).map(([k, x]) => `${k}: ${Array.isArray(x) ? x.join(", ") : String(x)}`).join(" · ");
const box = "rounded-lg border border-background-200 bg-white";

/** One organisation: details, web addresses, administrators, parts, use, connections, errors and the audit log. */
export default function RtoDrawer({ id, parts, onClose }: { id: string; parts: Part[]; onClose: () => void }) {
  const load = useCallback(() => call<RtoDetail>("platform_rto_get", { p_tenant: id }), [id]);
  const { value: d, error, again } = useLoaded(load);
  const [tab, setTab] = useState("details"), [busy, setBusy] = useState(false), [note, setNote] = useState(""), [problem, setProblem] = useState("");
  const [changed, setChanged] = useState<Values>({}), [errors, setErrors] = useState<Record<string, string>>({});
  const [host, setHost] = useState(""), [proof, setProof] = useState(""), [person, setPerson] = useState({ name: "", email: "" }), [why, setWhy] = useState("");
  const run = async (work: () => Promise<string>) => { setBusy(true); setProblem(""); setNote(""); try { setNote(await work()); again(); return true; } catch (e) { setProblem((e as Error).message); return false; } finally { setBusy(false); } };

  if (error && !d) return <Drawer title="Organisation" onClose={onClose}><div className="p-6"><AdminError message={error} onRetry={again} /></div></Drawer>;
  if (!d) return <Drawer title="Organisation" onClose={onClose}><div className="p-6"><AdminLoading label="Opening the organisation…" /></div></Drawer>;
  const main = d.domains.find((x) => x.main && x.verifiedAt)?.host ?? d.domains.find((x) => x.verifiedAt)?.host ?? null, on = d.status === "active";
  const v = { ...d.values, ...changed }, set = (k: string, x: string) => { setChanged((c) => ({ ...c, [k]: x })); setErrors((e) => { const { [k]: _gone, ...rest } = e; return rest; }); };
  const dirty = Object.keys(changed).some((k) => changed[k] !== (d.values[k] ?? ""));
  const save = () => run(async () => {
    const r = await call<{ ok: boolean; errors?: Record<string, string> }>("platform_rto_save", { p_tenant: id, p: Object.fromEntries(Object.entries(changed).filter(([k, x]) => x !== (d.values[k] ?? ""))) });
    if (!r.ok) { setErrors(r.errors ?? {}); throw new Error("Check the marked answers."); }
    setChanged({}); return "Saved.";
  });
  const usage: [string, number][] = [["People who work there", d.usage.staff], ["Students", d.usage.students], ["Applications", d.usage.applications], ["Files", d.usage.files], ["Emails in 30 days", d.usage.emails30], ["Errors in 7 days", d.usage.errors7]];

  return <Drawer title={d.values.name} onClose={onClose} testId="rto-drawer" actions={<Badge tone={on ? "success" : "warn"}>{on ? "Active" : "Suspended"}</Badge>}>
    <div className="space-y-4 p-4 sm:p-6">
      <SectionTabs active={tab} onChange={(t) => { setTab(t); setNote(""); setProblem(""); }} tabs={[{ id: "details", label: "Details" }, { id: "web", label: "Web addresses" }, { id: "admins", label: "Administrators" }, { id: "parts", label: "Parts" }, { id: "use", label: "Use and errors" }, { id: "log", label: "Audit log" }]} />
      {problem ? <p role="alert" className="text-sm font-medium text-red-700">{problem}</p> : null}{note ? <p role="status" className="text-sm font-medium text-emerald-800">{note}</p> : null}

      {tab === "details" ? <div className="max-w-3xl space-y-6">
        <NameFields v={v} set={set} errors={errors} /><PlaceFields v={v} set={set} errors={errors} /><LookFields v={v} set={set} errors={errors} />
        <p className="text-sm text-foreground-600">Its numbers start with <b>{d.prefix}</b>. Set up {day(d.createdAt)}.{d.demo ? " This is a demo organisation." : ""}</p>
        <Button disabled={busy || !dirty} onClick={() => void save()}>Save changes</Button>
        {d.founding ? <p className="border-t border-background-200 pt-4 text-sm text-foreground-600">The first organisation cannot be suspended here.</p> : <section className="space-y-3 border-t border-background-200 pt-4">
          <h3 className="font-semibold text-foreground-950">{on ? "Suspend this organisation" : "Switch this organisation on again"}</h3>
          <p className="text-sm text-foreground-700">{on ? "Its website and sign-in close at once for everybody. No record is deleted." : "Everybody can sign in again and every record is as it was."}</p>
          <Line id="rto-why" label="Reason" required><TextInput id="rto-why" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></Line>
          <Button variant={on ? "danger" : "primary"} disabled={busy || !why.trim()} onClick={() => void run(async () => { await call("tenant_set_status", { p_tenant: id, p_status: on ? "inactive" : "active", p_reason: why.trim() }); setWhy(""); return on ? "Suspended." : "Switched on again."; })}>{on ? "Suspend" : "Switch on"}</Button></section>}
      </div> : null}

      {tab === "web" ? <div className="max-w-3xl space-y-4">
        <ul className={`${box} divide-y divide-background-200`}>{d.domains.map((x) => <li key={x.host} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div><p className="font-medium text-foreground-950">{x.host} {x.main ? <Badge tone="success">Main</Badge> : null} {x.verifiedAt ? null : <Badge tone="warn">Asked for, not checked</Badge>}</p><p className="text-xs text-foreground-600">{x.verifiedAt ? `Checked ${day(x.verifiedAt)}${x.evidence ? `: ${x.evidence}` : ""}` : "Add it below with how you checked it."}</p></div>
          <div className="flex gap-2">{!x.main && x.verifiedAt ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await call("platform_domain", { p_tenant: id, p_action: "primary", p_host: x.host }); return "Changed."; })}>Make main</Button> : null}
            {!x.main ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await call("platform_domain", { p_tenant: id, p_action: "remove", p_host: x.host }); return "Removed."; })}>Remove</Button> : null}</div></li>)}
          {d.domains.length ? null : <li className="px-4 py-3 text-sm text-foreground-600">No web address yet, so nobody can open it.</li>}</ul>
        <section className={`${box} space-y-3 p-4`}><h3 className="font-semibold text-foreground-950">Add a web address</h3>
          <Line id="new-host" label="Web address" required hint="It must also be added to the hosting of the website and to the allowed sign-in addresses."><TextInput id="new-host" value={host} placeholder="portal.example.edu.au" onChange={(e) => setHost(e.target.value)} /></Line>
          <Line id="new-proof" label="How did you check that it owns this address?" required><TextInput id="new-proof" value={proof} maxLength={300} onChange={(e) => setProof(e.target.value)} /></Line>
          <Button disabled={busy || !host.trim() || !proof.trim()} onClick={() => void run(async () => { await call("platform_domain", { p_tenant: id, p_action: "add", p_host: host, p_note: proof }); setHost(""); setProof(""); return "Added."; })}>Add</Button></section>
      </div> : null}

      {tab === "admins" ? <div className="max-w-3xl space-y-4">
        <ul className={`${box} divide-y divide-background-200`}>{d.admins.map((a) => <li key={a.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><div><p className="font-medium text-foreground-950">{a.name || a.email}</p><p className="text-xs text-foreground-600">{a.name ? `${a.email} · ` : ""}Last sign-in: {day(a.lastSignIn)}</p></div><Badge tone={a.active ? "success" : "muted"}>{a.active ? "Active" : "Not active"}</Badge></li>)}
          {d.admins.length ? null : <li className="px-4 py-3 text-sm text-foreground-600">No administrator yet.</li>}</ul>
        <section className={`${box} space-y-3 p-4`}><h3 className="font-semibold text-foreground-950">Invite an administrator</h3>
          <div className="grid gap-3 sm:grid-cols-2"><Line id="adm-name" label="Name" required><TextInput id="adm-name" value={person.name} maxLength={120} onChange={(e) => setPerson({ ...person, name: e.target.value })} /></Line><Line id="adm-email" label="Email" required><TextInput id="adm-email" type="email" value={person.email} maxLength={254} onChange={(e) => setPerson({ ...person, email: e.target.value })} /></Line></div>
          <Button disabled={busy || !main || !on || !person.name.trim() || !person.email.trim()} onClick={() => void run(async () => { const r = await inviteAdmin(main ?? "", person.name.trim(), person.email.trim()); setPerson({ name: "", email: "" }); return r.joined ? "Added. This person already signs in to Skyline and can open this organisation too." : r.emailSent ? "Invited by email." : `No email was sent. Give the person this link: ${r.link ?? "none was made"}`; })}>Invite</Button>
          {!main ? <p className="text-xs text-foreground-600">Add a web address first.</p> : !on ? <p className="text-xs text-foreground-600">Switch the organisation on first.</p> : null}</section>
        <p className="text-sm text-foreground-600">Its administrators remove or change its other people themselves, under Users.</p>
      </div> : null}

      {tab === "parts" ? <div className="max-w-3xl space-y-3"><p className="text-sm text-foreground-700">A part that is off is hidden and closed for everybody in this organisation. Nothing is deleted.</p>
        <ul className={`${box} divide-y divide-background-200`}>{parts.map((p) => <li key={p.key} className="flex items-center justify-between gap-3 px-4 py-3"><div><p className="text-sm font-medium text-foreground-900">{p.name}</p><p className="text-xs text-foreground-600">{p.about}</p></div>
          <Toggle checked={!d.modulesOff.includes(p.key)} disabled={busy} label={p.name} labelHidden onChange={(x) => void run(async () => { await call("platform_rto_module", { p_tenant: id, p_module: p.key, p_on: x }); return `${p.name} is ${x ? "on" : "off"}.`; })} /></li>)}</ul></div> : null}

      {tab === "use" ? <div className="space-y-5"><dl className="grid grid-cols-2 gap-3 md:grid-cols-3">{usage.map(([k, n]) => <div key={k} className={`${box} p-4`}><dt className="text-xs text-foreground-600">{k}</dt><dd className="mt-1 text-2xl font-semibold text-foreground-950">{n.toLocaleString("en-AU")}</dd></div>)}</dl>
        <section><h3 className="font-semibold text-foreground-950">Connections</h3>{d.connections.length ? <ul className="mt-2 flex flex-wrap gap-2">{d.connections.map((c) => <li key={c.connector}><Badge tone={c.status === "connected" ? "success" : "muted"}>{c.connector.replace(/[_-]/g, " ")}: {c.status.replace(/_/g, " ")}</Badge></li>)}</ul> : <p className="mt-1 text-sm text-foreground-600">Nothing is connected yet.</p>}</section>
        <section><h3 className="font-semibold text-foreground-950">Latest errors</h3>{d.errors.length ? <ul className={`${box} mt-2 divide-y divide-background-200`}>{d.errors.map((e, i) => <li key={i} className="px-4 py-3 text-sm"><p className="font-medium text-foreground-900">{e.function}{e.times > 1 ? `, ${e.times} times` : ""} <span className="font-normal text-foreground-600">{day(e.at)}</span></p><p className="break-words text-foreground-700">{e.error}</p></li>)}</ul> : <p className="mt-1 text-sm text-foreground-600">No errors.</p>}</section></div> : null}

      {tab === "log" ? <ul className={`${box} divide-y divide-background-200`}>{d.audit.map((a, i) => <li key={i} className="px-4 py-3 text-sm"><p><b className="font-medium text-foreground-950">{DID[a.action] ?? a.action.replace(/_/g, " ")}</b> <span className="text-foreground-600">{day(a.at)}{a.actor ? ` by ${a.actor}` : ""}</span></p>{say(a.details) ? <p className="break-words text-xs text-foreground-600">{say(a.details)}</p> : null}</li>)}{d.audit.length ? null : <li className="px-4 py-3 text-sm text-foreground-600">Nothing yet.</li>}</ul> : null}
    </div>
  </Drawer>;
}
