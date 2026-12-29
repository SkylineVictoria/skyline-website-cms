// PAYROLL-ONE-PLACE (owner 2026-12-29): Payroll setup, a drawer used once: the Xero connection, pay items, a payroll calendar per pay schedule, leave type matches, the default super fund, who is who in Xero, and the CSV backup.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; matching, filling and adding are decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import HrDrawer, { ConfirmDialog } from "@/components/hr/HrDrawer";
import { ALERT, Badge, HEAD, LINK, NOTICE, Saved, SummaryRow } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { integrationRequest } from "@/pages/admin/integrations/api";
import { STAFF_XERO_PATH, staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { isOtherPerson, xeroCall, xeroLeaveMap, xeroLinkState, xeroMap, xeroSettingsSave, type XeroLinkState, type XeroPerson } from "@/lib/hrmsApi";
import { fmtDateTime, fmtRange } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { PayrollDrawer } from "./PayrollCard";
import PayrollCsv from "./PayrollCsv";
import { XERO_GROUPS, XERO_STATUS, likelyLeave, needsReconnect, statusNote, xeroConnected } from "./xeroText";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const PICK = "w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";

export default function PayrollSetup({ periodId, xeroError = "", onClose }: { periodId: string; /** Why the page could not read Xero just now. */ xeroError?: string; onClose: () => void }) {
  const [s, setS] = useState<XeroLinkState | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [readOk, setReadOk] = useState(false), [busy, setBusy] = useState("");
  const [group, setGroup] = useState(""), [open, setOpen] = useState(""), [switchTo, setSwitchTo] = useState(""), [other, setOther] = useState<{ person: XeroPerson; id: string; text: string } | null>(null);
  const load = useCallback(async () => { try { setS(await xeroLinkState()); } catch (e) { setError(messageOf(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const act = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(""); setNotice(""); try { await fn(); } catch (e) { setError(messageOf(e)); await load(); } finally { setBusy(""); } };
  const read = (tenantId?: string) => act("sync", async () => {
    const r = await xeroCall<{ tenantName: string; employees: number; matchedByEmail: number; recovered?: number; waitSeconds?: number }>({ action: "sync", ...(tenantId ? { tenantId } : {}) }), matched = r.matchedByEmail + (r.recovered ?? 0); setReadOk(true);
    setNotice(`Read ${r.employees} employees from ${r.tenantName}${matched ? `, ${matched} matched` : ""}.${r.waitSeconds ? ` Xero asks us to wait ${r.waitSeconds} seconds before the other details are read. Press Read again after that.` : ""}`);
    await load();
  });
  const signIn = () => act("signin", async () => {
    const connectionId = s?.connection?.id;
    if (!connectionId) throw new Error("Connect Xero first (Integrations › Connections › Xero).");
    const r = await integrationRequest<{ url: string; state: string; verifier?: string }>("oauth_start", { connectionId });
    sessionStorage.setItem("integration_oauth", JSON.stringify({ state: r.state, connectionId, verifier: r.verifier, returnTo: STAFF_XERO_PATH }));
    window.location.assign(r.url);
  });
  // XERO-PAY-SYNC: another name and another email is asked about first, with both shown
  const map = (p: XeroPerson, id: string | null, confirmed = false) => act(`map.${p.profileId}`, async () => { try { setS(await xeroMap(p.profileId, id, confirmed)); } catch (e) { if (id && isOtherPerson(messageOf(e))) setOther({ person: p, id, text: messageOf(e) }); else throw e; } });
  const setting = (key: "earningsRateId" | "overtimeRateId" | "holidayRateId" | "defaultSuperFundId", value: string) => act(key, async () => setS(await xeroSettingsSave({ [key]: value || null })));

  const body = () => {
    if (!s) return error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="list" rows={6} label="Loading Payroll setup" />;
    const lost = needsReconnect(error || (readOk ? "" : xeroError)), connected = xeroConnected(s), waiting = !!busy, used = new Set(s.staff.map((x) => x.xeroEmployeeId).filter(Boolean));
    const canSettings = !s.access || s.access.includes("payroll.settings"), canAll = canSettings && (!s.access || ["payroll.payruns", "payroll.payslip.read"].every((x) => s.access!.includes(x)));
    const groups = XERO_GROUPS.map((g) => ({ ...g, count: s.staff.filter((p) => g.of.includes(p.status)).length })), shown = group ? s.staff.filter((p) => XERO_GROUPS.find((g) => g.key === group)?.of.includes(p.status)) : [...s.staff].sort((a, b) => at(a) - at(b));
    /** The one next step of a person. */
    const step = (p: XeroPerson) => {
      if (p.adding) return <span className="text-xs text-foreground-600">Being added to Xero</span>;
      switch (p.status) {
        case "suggested": return <Button size="sm" disabled={waiting} onClick={() => void map(p, p.candidates[0].id)} data-testid={`xero-confirm-${p.profileId}`}>Confirm</Button>;
        case "gone": case "terminated": return <Button size="sm" variant="outline" disabled={waiting} onClick={() => void map(p, null)} data-testid={`xero-again-${p.profileId}`}>Match again</Button>;
        case "choose": return <span className="text-xs text-foreground-600">Choose in the list</span>;
        default: return p.pending?.sending ? <span className="text-xs text-foreground-600">Being updated in Xero</span> : <Button size="sm" variant="outline" disabled={waiting} onClick={() => setOpen(p.profileId)} data-testid={`xero-payroll-${p.profileId}`}>{p.pending ? "Retry" : "Open payroll"}</Button>;
      }
    };
    return <div className="space-y-7" data-testid="xero-link">
      <section><div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56"><h3 className={HEAD}>Xero connection <Badge tone={connected && !lost ? "success" : "primary"}>{lost ? "Reconnect needed" : connected ? "Connected" : s.connection?.status === "error" ? "Sign in again" : "Not connected"}</Badge></h3>
          <p className="mt-0.5 text-sm text-foreground-600">{s.tenantName ? <><b data-testid="xero-organisation">{s.tenantName}</b> · read {fmtDateTime(s.syncedAt)}</> : connected ? "Not read yet." : "Connect Xero to match your staff and send their hours."}</p></div>
        <div className="flex flex-wrap items-center gap-3"><Link to="/admin/integrations/settings" className={`${LINK} text-sm`}>{connected ? "Manage connection" : "Connect Xero"}</Link>
          <Button size="sm" variant="outline" icon="ri-loop-left-line" disabled={waiting || !connected} onClick={() => void read()} data-testid="xero-read">{busy === "sync" ? "Reading…" : "Read again"}</Button></div></div>
        {lost ? <div role="alert" className={`mt-3 ${ALERT} flex flex-wrap items-center justify-between gap-3`} data-testid="xero-lost"><p className="min-w-0 flex-1 basis-64"><b>Reconnect Xero.</b> Skyline has no access to an organisation in Xero now. This happens when the Demo Company was reset or the access was taken away in Xero.</p>
          <Button size="sm" disabled={waiting} onClick={() => void signIn()} data-testid="xero-lost-button">{busy === "signin" ? "Opening Xero…" : "Reconnect Xero"}</Button></div>
          : error ? <p role="alert" className={`mt-3 ${ALERT}`} data-testid="xero-link-error">{error}</p> : null}
        <Saved text={notice} onDone={() => setNotice("")} testId="xero-link-notice" />
        {s.isDemo ? <p className={`mt-3 ${NOTICE}`}><b>Demo Company: do not send real staff details.</b></p> : null}
        {/* // rule-policy: technical xero-sign-in-read 2026-12-28 owner (XERO-SIGN-IN-READ): screen only; the access is read from the Xero sign-in on the server; no configurable value. */}
        {connected && !lost && s.canAdd === false ? <div className={`mt-3 ${NOTICE} flex flex-wrap items-center justify-between gap-3`} data-testid="xero-sign-in"><p className="min-w-0 flex-1 basis-64">Sign in to Xero again to allow adding employees. Everything else keeps working.</p>
          <Button size="sm" disabled={waiting} onClick={() => void signIn()} data-testid="xero-sign-in-button">{busy === "signin" ? "Opening Xero…" : "Sign in to Xero"}</Button></div> : null}
        {!lost && !canAll && s.canAdd !== false ? <div className={`mt-3 ${NOTICE} flex flex-wrap items-center justify-between gap-3`} data-testid="xero-reconnect"><p className="min-w-0 flex-1 basis-64"><b>Reconnect Xero once to use this:</b> {canSettings ? "" : "adding a super fund that is not in Xero yet, creating a payroll calendar, and "}preparing and checking the pay run. Matches and settings stay, and everything else keeps working.</p>
          <Button size="sm" disabled={waiting} onClick={() => void signIn()} data-testid="xero-reconnect-button">{busy === "signin" ? "Opening Xero…" : "Reconnect Xero"}</Button></div> : null}
        {s.organisations.length > 1 ? <div className="mt-3 max-w-sm"><Field label="Organisation"><Select value={s.tenantId ?? ""} disabled={waiting} onChange={(e) => e.target.value && e.target.value !== s.tenantId && setSwitchTo(e.target.value)} data-testid="xero-tenant">{s.organisations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field></div> : null}
      </section>

      {s.syncedAt ? <>
        <section><h3 className={HEAD}>Pay items</h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <Field label="Ordinary hours"><Select value={s.earningsRateId ?? ""} disabled={waiting} onChange={(e) => void setting("earningsRateId", e.target.value)} data-testid="xero-ordinary">
              <option value="">Choose…</option>{s.rates.map((r) => <option key={r.id} value={r.id} disabled={r.id === s.overtimeRateId}>{r.name}{r.id === s.overtimeRateId ? " (used for overtime)" : ""}</option>)}</Select></Field>
            <Field label="Overtime"><Select value={s.overtimeRateId ?? ""} disabled={waiting} onChange={(e) => void setting("overtimeRateId", e.target.value)} data-testid="xero-overtime">
              <option value="">Choose…</option>{s.rates.map((r) => <option key={r.id} value={r.id} disabled={r.id === s.earningsRateId}>{r.name}{r.id === s.earningsRateId ? " (used for ordinary hours)" : ""}</option>)}</Select></Field>
            <Field label="Paid public holidays"><Select value={s.holidayRateId ?? ""} disabled={waiting} onChange={(e) => void setting("holidayRateId", e.target.value)} data-testid="xero-holiday">
              <option value="">Same as ordinary hours</option>{s.rates.filter((r) => r.id !== s.earningsRateId).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          </div></section>

        <section data-testid="setup-calendars"><h3 className={HEAD}>Payroll calendars</h3><p className="mt-0.5 text-sm text-foreground-600">The calendar in Xero needs the same dates as the pay schedule.</p>
          <ul className="mt-2 divide-y divide-background-200">{s.schedules.map((q) => { const fits = q.calendarId ? q.fits.includes(q.calendarId) : false, user = (id: string) => s.schedules.find((o) => o.id !== q.id && o.calendarId === id), free = q.fits.find((id) => !user(id)), suggestion = q.calendarId && fits ? null : s.calendars.find((c) => c.id === free), used = free ? undefined : s.calendars.find((c) => c.id === q.fits[0]);
            return <li key={q.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_16rem] sm:items-start" data-testid={`setup-schedule-${q.id}`}>
              <div className="min-w-0 text-sm"><b>{q.name}</b><span className="block text-foreground-600">{q.from && q.to ? `Now ${fmtRange(q.from, q.to)}` : "No pay period yet"} · {q.people} {q.people === 1 ? "person" : "people"}</span>
                {q.calendarId && !fits && q.from ? <span className="block text-foreground-900">The dates of this calendar are different in Xero.</span> : null}
                {suggestion ? <span className="mt-1 flex flex-wrap items-center gap-2">Is it {suggestion.name}?<Button size="sm" disabled={waiting} onClick={() => void act("schedule", async () => setS(await xeroSettingsSave({ scheduleId: q.id, scheduleCalendarId: suggestion.id })))} data-testid={`setup-calendar-confirm-${q.id}`}>Confirm</Button></span>
                  : !fits && q.from ? <span className="mt-1 flex flex-wrap items-center gap-2">{used ? `${used.name} has these dates and is used by ${user(used.id)?.name}.` : "No calendar in Xero has these dates."}<Button size="sm" variant="outline" disabled={waiting || !canSettings} title={canSettings ? undefined : "Reconnect Xero once to use this"} onClick={() => void act("calendar", async () => { const r = await xeroCall<{ name: string }>({ action: "calendar", scheduleId: q.id }); setNotice(`${r.name} is in Xero and chosen here.`); await load(); })} data-testid={`setup-calendar-create-${q.id}`}>{busy === "calendar" ? "Creating…" : "Create it in Xero"}</Button></span> : null}</div>
              <Select aria-label={`Payroll calendar of ${q.name}`} value={q.calendarId ?? ""} disabled={waiting} onChange={(e) => void act("schedule", async () => setS(await xeroSettingsSave({ scheduleId: q.id, scheduleCalendarId: e.target.value || null })))} data-testid={`setup-calendar-${q.id}`}><option value="">Choose…</option>{s.calendars.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type.toLowerCase()})</option>)}</Select></li>; })}
            {!s.schedules.length ? <li className="py-3 text-sm text-foreground-600">No pay schedule yet. Add one in HR settings.</li> : null}</ul></section>

        <section data-testid="leave-xero-match"><h3 className={HEAD}>Leave types</h3><p className="mt-0.5 text-sm text-foreground-600">Approved leave goes to Xero under this type. Paid leave needs a paid type; without one it stops that person. Skyline keeps the leave balances.</p>
          <ul className="mt-2 divide-y divide-background-200">{(s.skylineLeaveTypes ?? []).map((t) => { const theirs = (s.leaveTypes ?? []).filter((q) => q.isPaid === t.isPaid), hint = t.xeroLeaveTypeId ? null : likelyLeave(t.name, theirs), picked = s.leaveTypes?.find((q) => q.id === t.xeroLeaveTypeId), days = /^day/i.test(picked?.units ?? "");
            return <li key={t.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_16rem] sm:items-start"><div className="min-w-0 text-sm"><b>{t.name}</b>{t.isPaid ? "" : " (unpaid)"}{t.xeroLeaveTypeId ? null : <> <Badge tone={t.isPaid ? "primary" : "muted"}>{t.isPaid && !hint ? "Needs a paid leave type in Xero" : "Not matched"}</Badge></>}
              {hint ? <span className="mt-1 flex flex-wrap items-center gap-2">Is it {hint.name}?<Button size="sm" disabled={waiting} onClick={() => void act("leave", async () => setS(await xeroLeaveMap(t.id, hint.id)))} data-testid={`leave-xero-confirm-${t.code}`}>Confirm</Button></span> : null}
              {days ? <span className="block text-foreground-900">Counted in days in Xero. Skyline sends hours: change it to hours in Xero.</span> : null}</div>
              <Select aria-label={`Xero leave type for ${t.name}`} value={t.xeroLeaveTypeId ?? ""} disabled={waiting} onChange={(e) => void act("leave", async () => setS(await xeroLeaveMap(t.id, e.target.value || null)))} data-testid={`leave-xero-${t.code}`}><option value="">Not matched</option>{theirs.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</Select></li>; })}</ul></section>

        <section className="max-w-sm"><Field label="Default super fund (optional)" hint="Used only when it is chosen on a person's payroll form."><Select value={s.defaultSuperFundId ?? ""} disabled={waiting} onChange={(e) => void setting("defaultSuperFundId", e.target.value)} data-testid="xero-super-fund">
          <option value="">None</option>{(s.superFunds ?? []).filter((q) => q.type !== "SMSF").map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</Select></Field></section>

        <section aria-labelledby="xero-people-title"><h3 id="xero-people-title" className={HEAD}>Staff and their Xero employee</h3>
          <p className="mb-2 mt-0.5 text-sm text-foreground-600">The same email is matched by itself. Any other match waits for you to confirm it.</p>
          <SummaryRow active={group} onPick={setGroup} items={groups.map((g) => ({ key: g.key, label: g.label, count: g.count }))} />
          <ul className="mt-2 divide-y divide-background-200" data-testid="xero-people">{shown.map((p) => { const hint = p.status === "suggested" ? p.candidates[0] : null;
            return <li key={p.profileId} className="grid gap-2 py-3 sm:grid-cols-[1fr_16rem_8rem] sm:items-start" data-testid={`xero-person-${p.profileId}`}>
              <div className="min-w-0 text-sm"><Link to={staffEmployeePath(p.profileId)} className="font-semibold hover:underline">{showName(p.name)}</Link><span className="block break-words text-xs text-foreground-600">{p.email || (p.staffNumber ? `Staff ID ${p.staffNumber}` : "")}</span>
                <span className="mt-1 block" data-testid={`xero-status-${p.profileId}`}><Badge tone={XERO_STATUS[p.status].tone}>{XERO_STATUS[p.status].label}</Badge><span className="mt-0.5 block break-words text-xs text-foreground-600">{statusNote(p)}</span></span>
                <span className="mt-1 block" data-testid={`xero-ready-${p.profileId}`}><Badge tone={p.ready.ready ? "success" : "primary"}>{p.ready.ready ? "Ready to be paid" : "Not ready to be paid"}</Badge><span className="mt-0.5 block break-words text-xs text-foreground-600">{[...p.ready.missing, ...p.ready.warnings].map((m) => m.label).join(", ")}</span></span></div>
              <div className="min-w-0"><SearchableSelect aria-label={`Xero employee for ${p.name}`} className={PICK} disabled={waiting || p.adding} value={p.xeroEmployeeId ?? ""} onChange={(e) => void map(p, e.target.value || null)} data-testid={`xero-map-${p.profileId}`}>
                <option value="">Not matched</option>
                {p.xeroEmployeeId && !s.employees.some((x) => x.id === p.xeroEmployeeId) ? <option value={p.xeroEmployeeId}>Gone from Xero</option> : null}
                {s.employees.filter((x) => x.id === p.xeroEmployeeId || (!used.has(x.id) && x.status !== "TERMINATED")).map((x) => <option key={x.id} value={x.id}>{x.name}{x.email ? ` · ${x.email}` : ""}</option>)}
              </SearchableSelect>{hint ? <span className="mt-0.5 block break-words text-xs text-foreground-600">Is it {hint.name}{hint.email ? ` · ${hint.email}` : ""}?</span> : null}</div>
              <div>{step(p)}</div></li>; })}
            {!shown.length ? <li className="py-3 text-sm text-foreground-600">{group ? "Nobody has this status" : "No active staff"}</li> : null}</ul>
          {s.notInXero?.length ? <p className="mt-2 text-sm text-foreground-700" data-testid="xero-not-paid">Not paid through Xero payroll: {s.notInXero.map((q, i) => <span key={q.profileId}>{i ? ", " : ""}<button type="button" className={LINK} onClick={() => setOpen(q.profileId)}>{showName(q.name)}</button></span>)}.</p> : null}</section>
      </> : null}

      {s.pushes.length ? <section><h3 className={HEAD}>Sent to Xero</h3>
        <ul className="mt-1 divide-y divide-background-200 text-sm" data-testid="xero-sent">{s.pushes.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
          <span>{x.tenantName ? `${x.tenantName}: ` : ""}{fmtRange(x.from, x.to)} · {x.timesheets} timesheet{x.timesheets === 1 ? "" : "s"} · {fmtDateTime(x.at)}</span>
          <Badge tone={x.status === "sent" ? "success" : "primary"}>{x.status === "sent" ? "Sent" : x.status === "partial" ? "Partly sent" : "Not sent"}</Badge></li>)}</ul></section> : null}
      <PayrollCsv periodId={periodId} onNotice={setNotice} />
    </div>;
  };
  return <><HrDrawer title="Payroll setup" subtitle="Done once. Come back when something changes in Xero." width="full" guard={false} onClose={onClose} testId="payroll-setup">{body()}</HrDrawer>
    {open ? <PayrollDrawer key={open} profileId={open} onClose={() => { setOpen(""); void load(); }} onDone={setNotice} /> : null}
    <ConfirmDialog tone="primary" open={!!other} title="Is this the same person?" confirmLabel="Yes, the same person" message={other?.text ?? ""} onCancel={() => setOther(null)} onConfirm={() => { const o = other; setOther(null); if (o) void map(o.person, o.id, true); }} />
    <ConfirmDialog tone="primary" open={!!switchTo} title="Use another organisation?" confirmLabel="Switch and clear" onCancel={() => setSwitchTo("")} onConfirm={() => { const id = switchTo; setSwitchTo(""); void read(id); }}
      message={`Skyline will use ${s?.organisations.find((o) => o.id === switchTo)?.name ?? "it"} from now on. The staff matches, pay items, payroll calendars and leave type matches of ${s?.tenantName ?? "the old one"} are cleared. What was sent before is kept.`} /></>;
}
/** The order in which the matches are worked through. */
function at(p: XeroPerson) { return XERO_GROUPS.findIndex((g) => g.of.includes(p.status)); }
