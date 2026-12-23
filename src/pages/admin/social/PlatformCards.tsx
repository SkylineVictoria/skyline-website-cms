import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { integrationRequest } from "@/pages/admin/integrations/api";
import { messageOf, social, type SocialRole } from "./api";
import { Btn, Loading, Note, Panel, Problem } from "./kit";
import { PLATFORMS, type Account } from "./model";

async function publisher<T>(body: Record<string, unknown>, fn = "social-publish"): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  if (error) { let m = "The platform check did not answer. Try again in a minute."; if (error.context instanceof Response) { try { m = (await error.context.clone().json()).error || m; } catch { /* keep the words above */ } } throw new Error(m); } return data as T;
}
/** Facebook and Instagram also tell the Inbox about new comments and messages. */
const listen = async (group: string) => { if (group === "meta") await publisher({ action: "listen" }, "social-inbox"); };
/** A card for each platform: connect, who is connected, check, disconnect. The sign-in itself goes through Integrations. */
export default function PlatformCards({ role }: { role: SocialRole }) {
  const [params, setParams] = useSearchParams(), admin = role === "admin", found = useRef(false);
  const [rows, setRows] = useState<Account[] | null>(null), [ready, setReady] = useState<string[] | null>(null), [error, setError] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(""), [ask, setAsk] = useState("");
  const load = useCallback(() => social<Account[]>("social_accounts_list").then((r) => { setRows(r); setError(""); }).catch((e) => setError(messageOf(e))), []);
  const run = useCallback(async (key: string, f: () => Promise<string>) => { setBusy(key); setError(""); setNote(""); try { setNote(await f()); await load(); } catch (e) { setError(messageOf(e)); await load(); } finally { setBusy(""); setAsk(""); } }, [load]);
  useEffect(() => { void load(); if (admin) void publisher<{ ready: string[] }>({ action: "setup" }).then((r) => setReady(r.ready)).catch(() => setReady([])); }, [load, admin]); useDataChanged(load);
  useEffect(() => { // back from a sign-in: read which pages it may use
    const group = window.sessionStorage.getItem("social_group"); if (!params.get("found") || !group || found.current) return; found.current = true; window.sessionStorage.removeItem("social_group");
    setParams((q) => { const n = new URLSearchParams(q); n.delete("found"); return n; }, { replace: true }); void run(group, async () => { await publisher({ action: "find", group }); await listen(group); return "Connected."; });
  }, [params, setParams, run]);
  if (!rows) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the accounts" />;
  const connect = (group: string) => run(group, async () => {
    const connectionId = await social<string>("social_connection_start", { p_group: group }); const r = await integrationRequest<{ url: string; state: string; verifier: string }>("oauth_start", { connectionId });
    window.sessionStorage.setItem("integration_oauth", JSON.stringify({ state: r.state, verifier: r.verifier, connectionId, returnTo: "/admin/social?tab=accounts&found=1" })); window.sessionStorage.setItem("social_group", group); window.location.assign(r.url); return "Opening the sign-in…";
  });
  const disconnect = (group: string) => run(group, async () => { const connectionId = await social<string>("social_connection_start", { p_group: group }); const r = await integrationRequest<{ message?: string }>("revoke", { connectionId }); await social("social_connection_ended", { p_group: group }, true); return r.message ?? "Disconnected."; });
  return <Panel title="Accounts" note="Where Skyline can post." testId="social-accounts">{note ? <div className="mb-3"><Note>{note}</Note></div> : null}{error ? <div className="mb-3"><Note bad>{error}</Note></div> : null}
    {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{PLATFORMS.map((p) => { const mine = rows.filter((r) => r.platform === p.id), a = mine.find((r) => r.inUse) ?? mine[0], open = ready?.includes(p.group), key = p.id;
      return <article key={p.id} className="flex flex-col rounded-2xl bg-[#ECEEF0] p-4" data-testid={`account-${p.id}`}><i className={`${p.icon} text-3xl`} style={{ color: p.color }} aria-hidden="true" /><h3 className="m-0 mt-2 font-heading text-base font-bold">{p.label}</h3>
        {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
        <p className={`m-0 mt-1 flex-1 text-sm ${a?.state === "problem" ? "text-red-800" : "text-[#4A4F55]"}`}>{a ? a.state === "connected" ? <>Connected as <b>{a.name}</b></> : a.error ?? "Connect again." : admin && ready === null ? "Checking…" : open ? "Not connected" : p.id === "x" ? "Off: X charges for each post" : "Waiting for approval"}</p>
        {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value. */}
        {mine.length > 1 && admin ? <div className="mt-2 space-y-1">{mine.filter((m) => m.id !== a.id).map((m) => <button key={m.id} type="button" className="block min-h-[40px] text-left text-sm font-semibold underline" onClick={() => void run(key, async () => { await social("social_account_use", { p_id: m.id }, true); return `Now using ${m.name}.`; })}>Use {m.name}</button>)}</div> : null}
        {admin ? <div className="mt-3 flex flex-wrap gap-2">{a ? <><Btn kind="quiet" disabled={!!busy} onClick={() => void run(p.group, async () => { await publisher({ action: "check", group: p.group }); await listen(p.group); return `${p.label} works.`; })}>Check</Btn>{a.state === "problem" ? <Btn disabled={!!busy || !open} onClick={() => void connect(p.group)}>Connect again</Btn> : null}
          {ask === key ? <Btn kind="danger" disabled={!!busy} onClick={() => void disconnect(p.group)}>{PLATFORMS.filter((x) => x.group === p.group).length > 1 ? `Yes, disconnect ${PLATFORMS.filter((x) => x.group === p.group).map((x) => x.label).join(" and ")}` : "Yes, disconnect"}</Btn> : <Btn kind="quiet" disabled={!!busy} onClick={() => setAsk(key)}>Disconnect</Btn>}</>
          : <Btn data-testid={`connect-${p.id}`} disabled={!open || !!busy} onClick={() => void connect(p.group)}>{busy === p.group ? "Opening…" : "Connect"}</Btn>}</div> : null}</article>; })}</div></Panel>;
}
