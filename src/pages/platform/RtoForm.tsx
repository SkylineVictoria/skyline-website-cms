import { useState } from "react";
import { Button, Select, TextInput } from "@/pages/admin/components/ui";
import { STATES, ZONE_OF, smallLogo, type Values } from "@/lib/platform";

type Set = (key: string, value: string) => void;
interface Props { v: Values; set: Set; errors: Record<string, string> }

export function Line({ id, label, hint, error, required, children }: { id: string; label: string; hint?: string; error?: string; required?: boolean; children: React.ReactNode }) {
  return <div><label htmlFor={id} className="block text-sm font-medium text-foreground-800">{label}{required ? <span aria-hidden="true" className="text-red-700"> *</span> : null}</label>
    <div className="mt-1">{children}</div>
    {error ? <p role="alert" className="mt-1 text-xs font-medium text-red-700">{error}</p> : hint ? <p className="mt-1 text-xs text-foreground-600">{hint}</p> : null}</div>;
}
function Text({ k, label, v, set, errors, hint, required, type = "text", max = 200 }: Props & { k: string; label: string; hint?: string; required?: boolean; type?: string; max?: number }) {
  return <Line id={`rto-${k}`} label={label} hint={hint} error={errors[k]} required={required}><TextInput id={`rto-${k}`} type={type} maxLength={max} value={v[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></Line>;
}

export function NameFields(p: Props) {
  return <div className="grid gap-4 sm:grid-cols-2">
    <div className="sm:col-span-2"><Text {...p} k="name" label="Name" required hint="As students see it" /></div>
    <Text {...p} k="shortName" label="Short name" required max={30} hint="Used in menus, emails and texts" />
    <Text {...p} k="legalName" label="Legal name" hint="As on its registration" />
    <Text {...p} k="abn" label="ABN" max={20} /><Text {...p} k="rto" label="RTO code" required max={10} />
    <Text {...p} k="cricos" label="CRICOS provider code" max={10} hint="Leave empty when it has none" /><Text {...p} k="trialLabel" label="Trial label" max={40} hint="Shown only here, for example Trial until March" />
  </div>;
}
export function PlaceFields(p: Props & { withParts?: boolean }) {
  const { v, set, errors, withParts } = p;
  return <div className="grid gap-4 sm:grid-cols-2">
    <div className="sm:col-span-2"><Text {...p} k="address" label="Address" /></div>
    {withParts ? <><Text {...p} k="suburb" label="Suburb" max={60} /><Text {...p} k="postcode" label="Postcode" max={4} /></> : null}
    <Line id="rto-state" label="State" required error={errors.state}><Select id="rto-state" value={v.state ?? ""} onChange={(e) => { set("state", e.target.value); set("timezone", ZONE_OF[e.target.value] ?? ""); }}><option value="">Choose</option>{STATES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Line>
    <Line id="rto-timezone" label="Time zone" required error={errors.timezone} hint="Every date and deadline follows it"><Select id="rto-timezone" value={v.timezone ?? ""} onChange={(e) => set("timezone", e.target.value)}><option value="">Choose</option>{Object.values(ZONE_OF).map((z) => <option key={z} value={z}>{z.replace("Australia/", "")}</option>)}</Select></Line>
    <Text {...p} k="phone" label="Phone" max={30} /><Text {...p} k="email" label="Email" type="email" required />
    <Text {...p} k="website" label="Own website" hint="Its other website, when it has one" /><Text {...p} k="emailDomain" label="Email domain" hint="For staff addresses, for example example.edu.au" max={120} />
  </div>;
}
export function LookFields({ v, set, errors }: Props) {
  const [problem, setProblem] = useState("");
  const colour = (k: string, label: string) => <Line id={`rto-${k}`} label={label} error={errors[k]}><div className="flex items-center gap-2">
    <input type="color" aria-label={`${label} picker`} className="h-10 w-12 rounded border border-background-300 bg-white" value={/^#[0-9a-f]{6}$/i.test(v[k] ?? "") ? v[k] : "#1f4e79"} onChange={(e) => set(k, e.target.value)} />
    <TextInput id={`rto-${k}`} maxLength={7} value={v[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></div></Line>;
  return <div className="space-y-4">
    <Line id="rto-logo" label="Logo" error={problem || errors.logo} hint="PNG, JPG or WebP. It can be changed later in its own settings.">
      <div className="flex flex-wrap items-center gap-3">{v.logo ? <img src={v.logo} alt="The chosen logo" className="h-12 max-w-[220px] rounded border border-background-200 bg-white object-contain p-1" /> : <span className="text-sm text-foreground-600">No logo yet</span>}
        <input id="rto-logo" type="file" accept="image/png,image/jpeg,image/webp" className="text-sm" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void smallLogo(f).then((x) => { set("logo", x); setProblem(""); }).catch((x: Error) => setProblem(x.message)); }} />
        {v.logo ? <Button size="sm" variant="outline" onClick={() => set("logo", "")}>Remove</Button> : null}</div></Line>
    <div className="grid gap-4 sm:grid-cols-2">{colour("primary", "Main colour")}{colour("accent", "Second colour")}</div>
    <div className="overflow-hidden rounded-lg border border-background-200"><div className="flex items-center justify-between px-4 py-3 text-white" style={{ background: v.primary || "#1f4e79" }}><b>{v.name || "The organisation"}</b><span className="rounded px-2 py-1 text-xs font-semibold" style={{ background: v.accent || "#5b6b7b" }}>Enrol now</span></div><p className="bg-white px-4 py-3 text-sm text-foreground-700">How the two colours look together.</p></div>
  </div>;
}
