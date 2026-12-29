import { useDataChanged } from "@/lib/liveData";
import { ConfirmDialog } from "@/components/hr/HrDrawer";
import HrTable, { type HrColumn } from "@/components/hr/HrTable";
import { ALERT, Badge, HEAD, LINK, NOTICE, Saved, SummaryRow, Toolbar } from "@/components/hr/HrUi";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { integrationRequest } from "@/pages/admin/integrations/api";
import { STAFF_XERO_PATH, staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { isOtherPerson, xeroCall, xeroChangeSeen, xeroLinkState, xeroMap, xeroSettingsSave, type XeroLinkState, type XeroPerson } from "@/lib/hrmsApi";
import { fmtDateTime, fmtRange } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { PayrollDrawer } from "./PayrollCard";
import { XERO_GROUPS, XERO_STATUS, statusNote } from "./xeroText";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Staff > Xero export, top: the Xero Payroll AU link, its pay items, and who is who (XERO-LINK 2026-12-06; XERO-EMPLOYEE-EXCHANGE 2026-12-28). */
// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): screen only; matching, filling and adding are decided on the server (fixedRules.ts); no configurable value.
export default function XeroLinkPanel() {
  const [s, setS] = useState<XeroLinkState | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState("");
  const [group, setGroup] = useState(""), [open, setOpen] = useState(""), [switchTo, setSwitchTo] = useState(""), [other, setOther] = useState<{ person: XeroPerson; id: string; text: string } | null>(null);
  const load = useCallback(async () => { try { setS(await xeroLinkState()); } catch (e) { setError(messageOf(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const act = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(""); setNotice(""); try { await fn(); } catch (e) { setError(messageOf(e)); await load(); } finally { setBusy(""); } };
  const read = (tenantId?: string) => act("sync", async () => {
    const r = await xeroCall<{ tenantName: string; employees: number; matchedByEmail: number; recovered?: number; waitSeconds?: number }>({ action: "sync", ...(tenantId ? { tenantId } : {}) });
    const matched = r.matchedByEmail + (r.recovered ?? 0);
    setNotice(`Read ${r.employees} employees from ${r.tenantName}${matched ? `, ${matched} matched` : ""}.${r.waitSeconds ? ` Xero asks us to wait ${r.waitSeconds} seconds before the other details are read. Press Read from Xero after that.` : ""}`);
    await load();
  });
  const signIn = () => act("signin", async () => {
    const connectionId = s?.connection?.id;
    if (!connectionId) throw new Error("Connect Xero first (Integrations › Connections › Xero).");
    const r = await integrationRequest<{ url: string; state: string; verifier?: string }>("oauth_start", { connectionId });
    sessionStorage.setItem("integration_oauth", JSON.stringify({ state: r.state, connectionId, verifier: r.verifier, returnTo: STAFF_XERO_PATH }));
    window.location.assign(r.url);
  });

  // XERO-SIGN-IN-READ: what the sign-in allows is known only after a read, so a sign-in newer than the last read is read by itself, once.
  // rule-policy: technical xero-sign-in-read 2026-12-28 owner (XERO-SIGN-IN-READ): screen only; the access is read from the Xero sign-in on the server; no configurable value.
  const signedInSince = s?.canAdd === false && s.connection?.status === "connected" && s.syncedAt && Date.parse(s.connection.updatedAt) > Date.parse(s.syncedAt) ? s.connection.updatedAt : "";
  const readFor = useRef("");
  useEffect(() => {
    if (!signedInSince || busy || readFor.current) return;
    readFor.current = signedInSince; void read();
  });

  if (error && !s) return <p role="alert" className={`mb-6 ${ALERT}`}>{error}</p>;
  if (!s) return <div className="mb-6"><LoadingState variant="list" rows={4} label="Loading the Xero link" /></div>;
  const connected = s.connection?.status === "connected" || Boolean(s.syncedAt && s.connection && s.connection.status !== "disabled" && s.connection.status !== "error");
  const used = new Set(s.staff.map((x) => x.xeroEmployeeId).filter(Boolean));
  const groups = XERO_GROUPS.map((g) => ({ ...g, count: s.staff.filter((p) => g.of.includes(p.status)).length }));
  const shown = group ? s.staff.filter((p) => XERO_GROUPS.find((g) => g.key === group)?.of.includes(p.status)) : s.staff;
  // XERO-PAY-SYNC: another name and another email is asked about first, with both shown
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
  const map = (p: XeroPerson, id: string | null, confirmed = false) => act(`map.${p.profileId}`, async () => { try { setS(await xeroMap(p.profileId, id, confirmed)); } catch (e) { if (id && isOtherPerson(messageOf(e))) setOther({ person: p, id, text: messageOf(e) }); else throw e; } });
  const setting = (key: "earningsRateId" | "overtimeRateId" | "payrollCalendarId" | "defaultSuperFundId", value: string) => act(key, async () => setS(await xeroSettingsSave({ [key]: value || null })));

  /** The one next step of a person. */
  const step = (p: XeroPerson) => {
    const waiting = !!busy;
    if (p.adding) return <span className="text-xs text-foreground-600">Being added to Xero</span>;
    switch (p.status) {
      case "suggested": return <Button size="sm" disabled={waiting} onClick={() => void map(p, p.candidates[0].id)} data-testid={`xero-confirm-${p.profileId}`}>Confirm</Button>;
      case "gone": case "terminated": return <Button size="sm" variant="outline" disabled={waiting} onClick={() => void map(p, null)} data-testid={`xero-again-${p.profileId}`}>Match again</Button>;
      case "choose": return <span className="text-xs text-foreground-600">Choose in the list</span>;
      default: return p.pending?.sending ? <span className="text-xs text-foreground-600">Being updated in Xero</span> : <Button size="sm" variant="outline" disabled={waiting} onClick={() => setOpen(p.profileId)} data-testid={`xero-payroll-${p.profileId}`}>{p.pending ? "Retry" : "Open payroll"}</Button>;
    }
  };
  const columns: HrColumn<XeroPerson>[] = [
    { key: "staff", label: "Staff", width: "w-[20%]", sort: (p) => showName(p.name), cell: (p) => <><Link to={staffEmployeePath(p.profileId)} className="font-semibold hover:underline">{showName(p.name)}</Link><span className="block truncate text-xs text-foreground-600" title={p.email ?? undefined}>{p.email || (p.staffNumber ? `Staff ID ${p.staffNumber}` : "")}</span></> },
    { key: "status", label: "Status", width: "w-[20%]", sort: (p) => XERO_GROUPS.findIndex((g) => g.of.includes(p.status)), testId: (p) => `xero-status-${p.profileId}`,
      cell: (p) => <><Badge tone={XERO_STATUS[p.status].tone}>{XERO_STATUS[p.status].label}</Badge><span className="mt-0.5 block break-words text-xs text-foreground-600">{statusNote(p)}</span></> },
    { key: "ready", label: "Ready to be paid", width: "w-[20%]", sort: (p) => (p.ready.ready ? 1 : 0), testId: (p) => `xero-ready-${p.profileId}`, cell: (p) => <><Badge tone={p.ready.ready ? "success" : "primary"}>{p.ready.ready ? "Ready" : "Not ready"}</Badge><span className="mt-0.5 block break-words text-xs text-foreground-600">{[...p.ready.missing, ...p.ready.warnings].map((m) => m.label).join(", ")}</span></> },
    { key: "xero", label: "Xero employee", width: "w-[24%]", cell: (p) => { const hint = p.status === "suggested" ? p.candidates[0] : null;
      return <><SearchableSelect aria-label={`Xero employee for ${p.name}`} className="w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm" disabled={!!busy || p.adding} value={p.xeroEmployeeId ?? ""} onChange={(e) => void map(p, e.target.value || null)} data-testid={`xero-map-${p.profileId}`}>
        <option value="">Not matched</option>
        {p.xeroEmployeeId && !s.employees.some((x) => x.id === p.xeroEmployeeId) ? <option value={p.xeroEmployeeId}>Gone from Xero</option> : null}
        {s.employees.filter((x) => x.id === p.xeroEmployeeId || (!used.has(x.id) && x.status !== "TERMINATED")).map((x) => <option key={x.id} value={x.id}>{x.name}{x.email ? ` · ${x.email}` : ""}</option>)}
      </SearchableSelect>{hint ? <span className="mt-0.5 block break-words text-xs text-foreground-600">Is it {hint.name}{hint.email ? ` · ${hint.email}` : ""}?</span> : null}</>; } },
    { key: "step", label: "Next step", width: "w-[16%]", cell: step },
  ];

  return <div className="mb-8 space-y-5" data-testid="xero-link">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h2 className="font-heading text-base font-semibold text-foreground-950">Xero Payroll AU <Badge tone={connected ? "success" : "primary"}>{connected ? "Connected" : s.connection?.status === "error" ? "Sign in again" : "Not connected"}</Badge></h2>
        <p className="mt-0.5 text-sm text-foreground-600">{s.tenantName ? <><b data-testid="xero-organisation">{s.tenantName}</b> · read {fmtDateTime(s.syncedAt)}</> : connected ? "Read your employees and pay items to start." : "Connect Xero, then read your employees and pay items."}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/admin/integrations/settings" className={`${LINK} text-sm`}>{connected ? "Manage connection" : "Connect Xero"}</Link>
        <Button size="sm" variant="outline" icon="ri-download-cloud-2-line" disabled={!!busy || !connected} onClick={() => void read()} data-testid="xero-read">{busy === "sync" ? "Reading…" : "Read from Xero"}</Button>
      </div>
    </div>
    {error ? <p role="alert" className={ALERT} data-testid="xero-link-error">{error}</p> : null}
    <Saved text={notice} onDone={() => setNotice("")} testId="xero-link-notice" />
    {s.orgChange ? <div role="status" className={`${ALERT} flex flex-wrap items-center justify-between gap-3`} data-testid="xero-org-change"><p className="min-w-0 flex-1 basis-64"><b>Xero is now connected to {s.orgChange.to}</b> (it was {s.orgChange.from}). The staff matches, pay items, payroll calendar and leave type matches of the old organisation were cleared. What was sent before is kept. Check the matches again.</p>
      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("seen", async () => setS(await xeroChangeSeen()))} data-testid="xero-org-seen">OK</Button></div> : null}
    {/* // rule-policy: technical xero-sign-in-read 2026-12-28 owner (XERO-SIGN-IN-READ): screen only; the access is read from the Xero sign-in on the server; no configurable value. */}
    {signedInSince && busy === "sync" ? <p role="status" className={NOTICE} data-testid="xero-checking">Reading from Xero after your sign-in…</p>
      : connected && s.canAdd === false ? <div className={`${NOTICE} flex flex-wrap items-center justify-between gap-3`} data-testid="xero-sign-in"><p className="min-w-0 flex-1 basis-64">Sign in to Xero again to allow adding employees. Everything else keeps working.</p>
      <Button size="sm" disabled={!!busy} onClick={() => void signIn()} data-testid="xero-sign-in-button">{busy === "signin" ? "Opening Xero…" : "Sign in to Xero"}</Button></div> : null}
    {s.isDemo ? <p className={NOTICE} data-testid="xero-demo-notice"><b>Demo Company: do not send real staff details.</b></p> : null}

    {s.syncedAt ? <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {s.organisations.length > 1 ? <Field label="Organisation"><Select value={s.tenantId ?? ""} disabled={!!busy} onChange={(e) => e.target.value && e.target.value !== s.tenantId && setSwitchTo(e.target.value)} data-testid="xero-tenant">{s.organisations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field> : null}
        <Field label="Pay item for ordinary hours"><Select value={s.earningsRateId ?? ""} disabled={!!busy} onChange={(e) => void setting("earningsRateId", e.target.value)} data-testid="xero-ordinary">
          <option value="">Choose…</option>{s.rates.map((r) => <option key={r.id} value={r.id} disabled={r.id === s.overtimeRateId}>{r.name}{r.id === s.overtimeRateId ? " (used for overtime)" : ""}</option>)}</Select></Field>
        <Field label="Pay item for overtime"><Select value={s.overtimeRateId ?? ""} disabled={!!busy} onChange={(e) => void setting("overtimeRateId", e.target.value)} data-testid="xero-overtime">
          <option value="">Choose…</option>{s.rates.map((r) => <option key={r.id} value={r.id} disabled={r.id === s.earningsRateId}>{r.name}{r.id === s.earningsRateId ? " (used for ordinary hours)" : ""}</option>)}</Select></Field>
        <Field label="Payroll calendar"><Select value={s.payrollCalendarId ?? ""} disabled={!!busy} onChange={(e) => void setting("payrollCalendarId", e.target.value)} data-testid="xero-calendar">
          <option value="">Choose…</option>{s.calendars.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type.toLowerCase()})</option>)}</Select></Field>
        <Field label="Default super fund (optional)" hint="Used only when it is chosen on a person's payroll form."><Select value={s.defaultSuperFundId ?? ""} disabled={!!busy} onChange={(e) => void setting("defaultSuperFundId", e.target.value)} data-testid="xero-super-fund">
          <option value="">None</option>{(s.superFunds ?? []).filter((q) => q.type !== "SMSF").map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</Select></Field>
      </div>
      {s.access && !s.access.includes("payroll.settings") ? <p className={`${NOTICE} flex flex-wrap items-center justify-between gap-3`} data-testid="xero-reconnect"><span className="min-w-0 flex-1 basis-64"><b>Reconnect Xero once to use this:</b> adding a super fund that is not in Xero yet. Matches and settings stay, and everything else keeps working.</span><Button size="sm" disabled={!!busy} onClick={() => void signIn()} data-testid="xero-reconnect-button">{busy === "signin" ? "Opening Xero…" : "Reconnect Xero"}</Button></p> : null}
      {s.notInXero?.length ? <p className="text-sm text-foreground-700" data-testid="xero-not-paid">Not paid through Xero payroll: {s.notInXero.map((q, i) => <span key={q.profileId}>{i ? ", " : ""}<button type="button" className={LINK} onClick={() => setOpen(q.profileId)}>{showName(q.name)}</button></span>)}.</p> : null}
      <section aria-labelledby="xero-people-title">
        <h3 id="xero-people-title" className={HEAD}>Staff and their Xero employee</h3>
        <p className="mb-2 mt-0.5 text-sm text-foreground-600">The same email is matched by itself. A match by name waits for you to confirm it.</p>
        <Toolbar><SummaryRow active={group} onPick={setGroup} items={groups.map((g) => ({ key: g.key, label: g.label, count: g.count }))} /></Toolbar>
        <HrTable rows={shown} rowKey={(p) => p.profileId} rowTestId={(p) => `xero-person-${p.profileId}`} testId="xero-people" columns={columns} minWidth={56} empty={group ? "Nobody has this status" : "No active staff"} />
      </section>
    </> : null}

    {s.pushes.length ? <section><h3 className={HEAD}>Sent to Xero</h3>
      <ul className="mt-1 divide-y divide-background-200 text-sm" data-testid="xero-sent">{s.pushes.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
        <span>{x.tenantName ? `${x.tenantName}: ` : ""}{fmtRange(x.from, x.to)} · {x.timesheets} timesheet{x.timesheets === 1 ? "" : "s"} · {fmtDateTime(x.at)}</span>
        <Badge tone={x.status === "sent" ? "success" : "primary"}>{x.status === "sent" ? "Sent" : x.status === "partial" ? "Partly sent" : "Not sent"}</Badge></li>)}</ul></section> : null}

    {open ? <PayrollDrawer key={open} profileId={open} onClose={() => { setOpen(""); void load(); }} onDone={setNotice} /> : null}
    <ConfirmDialog tone="primary" open={!!other} title="Is this the same person?" confirmLabel="Yes, the same person" message={other?.text ?? ""} onCancel={() => setOther(null)} onConfirm={() => { const o = other; setOther(null); if (o) void map(o.person, o.id, true); }} />
    <ConfirmDialog tone="primary" open={!!switchTo} title="Use another organisation?" confirmLabel="Switch and clear" onCancel={() => setSwitchTo("")} onConfirm={() => { const id = switchTo; setSwitchTo(""); void read(id); }}
      message={`Skyline will use ${s.organisations.find((o) => o.id === switchTo)?.name ?? "it"} from now on. The staff matches, pay items, payroll calendar and leave type matches of ${s.tenantName ?? "the old one"} are cleared. What was sent before is kept.`} />
  </div>;
}
