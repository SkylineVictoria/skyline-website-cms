import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import StaffMfaGate from "@/components/StaffMfaGate";
import { AdminError, AdminLoading, Badge, Button, TextInput, Toggle } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { call, day, useLoaded, type Part, type PlatformAdmin, type RtoRow } from "@/lib/platform";
import { loginUrl } from "@/lib/loginRouting";
import NewRto from "./NewRto";
import RtoDrawer from "./RtoDrawer";

interface Me { admin: boolean; modules: Part[] | null }

/** The platform area: every organisation on Skyline. Only platform administrators get past the first check, and the database checks every call again. */
export default function PlatformPage() { return <StaffMfaGate><Checked /></StaffMfaGate>; }

function Checked() {
  const navigate = useNavigate(), [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { let here = true;
    void supabase.auth.getSession().then(({ data }) => { if (here) { setSignedIn(Boolean(data.session)); if (!data.session) navigate(loginUrl("/platform"), { replace: true }); } });
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") navigate("/login", { replace: true }); });
    return () => { here = false; sub.subscription.unsubscribe(); }; }, [navigate]);
  return signedIn ? <Area /> : <div className="p-10"><AdminLoading label="Checking your session…" /></div>;
}

function Area() {
  const me = useLoaded(useCallback(() => call<Me>("platform_me"), []));
  const out = <Button size="sm" variant="outline" onClick={() => void supabase.auth.signOut({ scope: "local" })}>Sign out</Button>;
  if (me.error) return <div className="p-10"><AdminError message={me.error} onRetry={me.again} /></div>;
  if (!me.value) return <div className="p-10"><AdminLoading label="Opening the platform area…" /></div>;
  if (!me.value.admin) return <main className="mx-auto max-w-md px-4 py-24 text-center"><i className="ri-lock-line text-3xl text-foreground-500" aria-hidden="true" /><h1 className="mt-3 text-xl font-semibold">This area is for platform administrators</h1><p className="mb-5 mt-2 text-sm text-foreground-600">Your sign-in does not have it.</p>{out}</main>;
  return <div className="min-h-screen bg-background-100"><header className="flex items-center justify-between gap-3 bg-ink px-4 py-3 text-white sm:px-6"><p className="font-heading text-lg font-semibold">Skyline platform</p><div className="text-foreground-900">{out}</div></header>
    <main className="mx-auto max-w-6xl space-y-10 px-4 py-6 sm:px-6"><Organisations parts={me.value.modules ?? []} /><Administrators /></main></div>;
}

function Organisations({ parts }: { parts: Part[] }) {
  const [params, setParams] = useSearchParams(), [find, setFind] = useState(""), open = params.get("open"), adding = params.get("new") === "1";
  const list = useLoaded(useCallback(() => call<RtoRow[]>("platform_rtos"), []));
  const show = (next: Record<string, string>) => setParams(next);
  const rows = (list.value ?? []).filter((r) => `${r.name} ${r.short} ${r.rto ?? ""} ${r.host ?? ""}`.toLowerCase().includes(find.trim().toLowerCase()));
  return <section aria-labelledby="orgs"><div className="flex flex-wrap items-end justify-between gap-3"><div><h1 id="orgs" className="font-heading text-2xl font-semibold text-foreground-950">Organisations</h1><p className="text-sm text-foreground-600">Each one has its own website, people, students and records.</p></div>
    <Button onClick={() => show({ new: "1" })}><i className="ri-add-line" aria-hidden="true" /> New organisation</Button></div>
    <div className="my-4 max-w-sm"><TextInput aria-label="Find an organisation" placeholder="Find by name, RTO code or web address" value={find} onChange={(e) => setFind(e.target.value)} /></div>
    {list.error && !list.value ? <AdminError message={list.error} onRetry={list.again} /> : !list.value ? <AdminLoading label="Loading organisations…" /> :
      <div className="overflow-x-auto rounded-lg border border-background-200 bg-white"><table className="w-full min-w-[760px] text-left text-sm"><thead className="border-b border-background-200 text-xs text-foreground-600"><tr>{["Organisation", "Web address", "State", "Students", "Applications", "Errors, 7 days", "Status"].map((h) => <th key={h} scope="col" className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-background-200">{rows.map((r) => <tr key={r.id} className="cursor-pointer hover:bg-background-50" onClick={() => show({ open: r.id })}>
          <td className="px-4 py-3"><span className="flex items-center gap-3"><span aria-hidden="true" className="h-8 w-1.5 rounded" style={{ background: r.primary ?? "#94a3b8" }} /><span><button type="button" className="text-left font-semibold text-foreground-950 hover:underline" onClick={(e) => { e.stopPropagation(); show({ open: r.id }); }}>{r.name}</button><span className="block text-xs text-foreground-600">RTO {r.rto || "not set"}{r.trialLabel ? ` · ${r.trialLabel}` : ""}</span></span></span></td>
          <td className="px-4 py-3">{r.host ?? "None yet"}</td><td className="px-4 py-3">{r.state ?? ""}</td><td className="px-4 py-3">{r.usage.students.toLocaleString("en-AU")}</td><td className="px-4 py-3">{r.usage.applications.toLocaleString("en-AU")}</td><td className={`px-4 py-3 ${r.usage.errors7 ? "font-semibold text-red-700" : ""}`}>{r.usage.errors7}</td>
          <td className="px-4 py-3"><Badge tone={r.status === "active" ? "success" : "warn"}>{r.status === "active" ? "Active" : "Suspended"}</Badge></td></tr>)}
          {rows.length ? null : <tr><td colSpan={7} className="px-4 py-6 text-center text-foreground-600">No organisation matches.</td></tr>}</tbody></table></div>}
    {adding ? <NewRto parts={parts} onClose={() => show({})} onMade={(id) => { list.again(); show({ open: id }); }} /> : open ? <RtoDrawer key={open} id={open} parts={parts} onClose={() => show({})} /> : null}
  </section>;
}

function Administrators() {
  const list = useLoaded(useCallback(() => call<PlatformAdmin[]>("platform_admins_list"), []));
  const [email, setEmail] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const change = async (who: string, active: boolean) => { setBusy(true); setProblem(""); try { await call("platform_admin_set", { p_email: who, p_active: active }); if (active) setEmail(""); list.again(); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); } };
  return <section aria-labelledby="padmins"><h2 id="padmins" className="font-heading text-xl font-semibold text-foreground-950">Platform administrators</h2><p className="text-sm text-foreground-600">They manage every organisation from this page. It gives no access to an organisation&rsquo;s own records.</p>
    <ul className="mt-4 divide-y divide-background-200 rounded-lg border border-background-200 bg-white">{(list.value ?? []).map((a) => <li key={a.userId} className="flex items-center justify-between gap-3 px-4 py-3 text-sm"><div className="min-w-0"><p className="font-medium text-foreground-950">{a.email}{a.you ? " (you)" : ""}</p><p className="text-xs text-foreground-600">Since {day(a.since)}</p></div><Toggle checked={a.active} disabled={busy || a.you} label={`Platform administrator: ${a.email}`} labelHidden onChange={(x) => void change(a.email, x)} /></li>)}</ul>
    <div className="mt-3 flex flex-wrap gap-2"><div className="w-full max-w-sm"><TextInput type="email" aria-label="Email of a new platform administrator" placeholder="Email of somebody who signs in to Skyline" value={email} onChange={(e) => setEmail(e.target.value)} /></div><Button variant="outline" disabled={busy || !email.trim()} onClick={() => void change(email, true)}>Add</Button></div>
    {problem || list.error ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{problem || list.error}</p> : null}</section>;
}
