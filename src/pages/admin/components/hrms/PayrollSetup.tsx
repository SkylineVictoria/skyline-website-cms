// PAYROLL-ONE-PLACE (owner 2026-12-29): Payroll setup, a drawer used once: the Xero connection, pay items, a payroll calendar per pay schedule, leave type matches, the default super fund, who is who in Xero, and the CSV backup.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; matching, filling and adding are decided on the server (fixedRules.ts); no configurable value.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import HrDrawer, { ConfirmDialog } from "@/components/hr/HrDrawer";
import { ALERT, Badge, Fold, HEAD, LINK, Message, Saved } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { Avatar } from "@/pages/admin/components/cohorts-simple/batchKit";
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

// rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): four sections, closed when done, and one line per person; screen layout; no configurable value.
/** One section of the setup: a tick when it is done, else how much is left. */
function Section({ title, left, note, action, open, onToggle, children, testId }: { title: string; left: number; note?: ReactNode; action?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; testId: string }) {
  return <section className="rounded-lg border border-background-200 bg-background-50" data-testid={testId} data-done={!left} aria-label={title}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <button type="button" className="flex min-w-0 flex-1 basis-52 cursor-pointer items-center gap-3 rounded text-left" aria-expanded={open} onClick={onToggle} data-testid={`${testId}-toggle`}>
        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${left ? "bg-primary-100 text-primary-900" : "bg-emerald-600 text-white"}`} aria-hidden="true">{left ? left : <i className="ri-check-line" />}</span>
        <span className="min-w-0"><span className="block text-sm font-semibold text-foreground-950">{title} <span className={left ? "font-medium text-foreground-600" : "sr-only"} data-testid={`${testId}-left`}>{left ? `${left} left` : "Done"}</span></span>{note ? <span className="block break-words text-xs text-foreground-600">{note}</span> : null}</span>
        <i className={`ri-arrow-down-s-line ml-auto text-lg leading-none text-foreground-500 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" /></button>{action}</div>
    {open ? <div className="space-y-4 border-t border-background-200 px-4 py-4">{children}</div> : null}</section>;
}
type Key = "connection" | "items" | "leave" | "staff";
/** The labels of what is left for a person, each once. "Not in Xero yet" is the status, not a detail. */
const leftFor = (p: XeroPerson) => [...new Set(p.ready.missing.filter((m) => m.field !== "match").map((m) => m.label))];
/** The one status of a person. */
function stateOf(p: XeroPerson): { label: string; tone: "success" | "primary" | "warn" | "muted" | "accent" } {
  const n = leftFor(p).length;
  if (p.adding) return { label: "Being added", tone: "warn" };
  if (["suggested", "choose", "gone", "terminated"].includes(p.status)) return XERO_STATUS[p.status];
  if (p.pending) return p.pending.sending ? { label: "Being updated", tone: "warn" } : { label: "Not updated in Xero", tone: "primary" };
  if (n) return { label: `${n} ${n === 1 ? "detail" : "details"} left`, tone: "primary" };
  if (["missing", "add"].includes(p.status)) return XERO_STATUS.add;
  return p.ready.ready ? p.status === "different" ? XERO_STATUS.different : { label: "Ready", tone: "success" } : { label: "Not ready", tone: "primary" };
}

export default function PayrollSetup({ periodId, xeroError = "", onClose }: { periodId: string; /** Why the page could not read Xero just now. */ xeroError?: string; onClose: () => void }) {
  const [s, setS] = useState<XeroLinkState | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [readOk, setReadOk] = useState(false), [busy, setBusy] = useState("");
  const [show, setShow] = useState<"" | "left" | "ready">(""), [find, setFind] = useState(""), [more, setMore] = useState<string[]>([]), [open, setOpen] = useState(""), [switchTo, setSwitchTo] = useState(""), [other, setOther] = useState<{ person: XeroPerson; id: string; text: string } | null>(null);
  /** What was opened or closed by hand; a section that had something left when the drawer opened stays open until then. */
  const [shut, setShut] = useState<Partial<Record<Key, boolean>>>({}), [first, setFirst] = useState<Record<Key, number> | null>(null);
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
    const unpaidIs = s.leaveTypes?.find((q) => q.id === s.skylineLeaveTypes?.find((t) => t.code === "unpaid")?.xeroLeaveTypeId)?.name;
    const toMatch = (s.skylineLeaveTypes ?? []).filter((q) => q.isPaid && !q.xeroLeaveTypeId).length, noCalendar = s.schedules.filter((q) => q.people && !(q.calendarId && q.fits.includes(q.calendarId))).length;
    const left: Record<Key, number> = { connection: connected && !lost && s.syncedAt && s.canAdd !== false && canAll ? 0 : 1, items: (s.earningsRateId ? 0 : 1) + (s.overtimeRateId ? 0 : 1) + noCalendar, leave: toMatch, staff: s.staff.filter((p) => !p.ready.ready).length };
    if (!first) setFirst(left);
    const isOpen = (k: Key) => shut[k] ?? (left[k] > 0 || (first ?? left)[k] > 0), section = (k: Key) => ({ left: left[k], open: isOpen(k), onToggle: () => setShut((o) => ({ ...o, [k]: !isOpen(k) })), testId: `setup-${k}` });
    const words = find.trim().toLowerCase(), shown = [...s.staff].sort((a, b) => Number(a.ready.ready) - Number(b.ready.ready) || at(a) - at(b) || showName(a.name).localeCompare(showName(b.name))).filter((p) => (!show || p.ready.ready === (show === "ready")) && (!words || `${p.name} ${p.email ?? ""}`.toLowerCase().includes(words)));
    const filters = [{ key: "" as const, label: "All", count: s.staff.length }, { key: "left" as const, label: "Not ready", count: left.staff }, { key: "ready" as const, label: "Ready", count: s.staff.length - left.staff }];
    /** The one next step of a person. */
    const step = (p: XeroPerson) => {
      if (p.adding) return <span className="text-xs text-foreground-600">Being added to Xero</span>;
      switch (p.status) {
        case "suggested": return <Button size="sm" disabled={waiting} onClick={() => void map(p, p.candidates[0].id)} data-testid={`xero-confirm-${p.profileId}`}>Confirm</Button>;
        case "gone": case "terminated": return <Button size="sm" variant="outline" disabled={waiting} onClick={() => void map(p, null)} data-testid={`xero-again-${p.profileId}`}>Match again</Button>;
        case "choose": return <Button size="sm" disabled={waiting} onClick={() => setMore((l) => (l.includes(p.profileId) ? l : [...l, p.profileId]))} data-testid={`xero-choose-${p.profileId}`}>Choose</Button>;
        default: return p.pending?.sending ? <span className="text-xs text-foreground-600">Being updated in Xero</span> : <Button size="sm" variant="outline" disabled={waiting} onClick={() => setOpen(p.profileId)} data-testid={`xero-payroll-${p.profileId}`}>{p.pending ? "Retry" : "Open payroll"}</Button>;
      }
    };
    return <div className="space-y-3" data-testid="xero-link">
      <Saved text={notice} onDone={() => setNotice("")} testId="xero-link-notice" />
      {lost ? <Message strong title="Reconnect Xero." testId="xero-lost" action={<Button size="sm" aria-busy={busy === "signin" || undefined} disabled={waiting} onClick={() => void signIn()} data-testid="xero-lost-button">{busy === "signin" ? "Opening Xero…" : "Reconnect Xero"}</Button>}>{brandText("Skyline has no access to an organisation in Xero now. This happens when the Demo Company was reset or the access was taken away in Xero.")}</Message>
        : error ? <p role="alert" className={ALERT} data-testid="xero-link-error">{error}</p> : null}
      {/* // rule-policy: technical xero-sign-in-read 2026-12-28 owner (XERO-SIGN-IN-READ): screen only; the access is read from the Xero sign-in on the server; no configurable value. */}
      <Section title="Connection" {...section("connection")} note={s.tenantName ? <><span data-testid="xero-organisation">{s.tenantName}</span> · read {fmtDateTime(s.syncedAt)}</> : connected ? "Not read yet." : "Connect Xero to match your staff and send their hours."}
        action={connected ? <Button size="sm" variant="outline" icon="ri-loop-left-line" aria-busy={busy === "sync" || undefined} disabled={waiting} onClick={() => void read()} data-testid="xero-read">{busy === "sync" ? "Reading…" : "Read again"}</Button> : null}>
        <div className="flex flex-wrap items-center gap-3 text-sm"><Badge tone={connected && !lost ? "success" : "primary"}>{lost ? "Reconnect needed" : connected ? "Connected" : s.connection?.status === "error" ? "Sign in again" : "Not connected"}</Badge>{s.isDemo ? <span className="text-foreground-700">Demo Company: do not send real staff details.</span> : null}<Link to="/admin/integrations/settings" className={`${LINK} text-sm`}>{connected ? "Manage connection" : "Connect Xero"}</Link></div>
        {connected && !lost && s.canAdd === false ? <Message title="Sign in to Xero again to allow adding employees." testId="xero-sign-in" action={<Button size="sm" aria-busy={busy === "signin" || undefined} disabled={waiting} onClick={() => void signIn()} data-testid="xero-sign-in-button">{busy === "signin" ? "Opening Xero…" : "Sign in to Xero"}</Button>}>Everything else keeps working.</Message> : null}
        {!lost && !canAll && s.canAdd !== false ? <Message title="Reconnect Xero once to use this:" testId="xero-reconnect" action={<Button size="sm" aria-busy={busy === "signin" || undefined} disabled={waiting} onClick={() => void signIn()} data-testid="xero-reconnect-button">{busy === "signin" ? "Opening Xero…" : "Reconnect Xero"}</Button>}>{canSettings ? "" : "adding a super fund that is not in Xero yet, creating a payroll calendar, and "}preparing and checking the pay run. Matches and settings stay.</Message> : null}
        {s.organisations.length > 1 ? <div className="max-w-sm"><Field label="Organisation"><Select value={s.tenantId ?? ""} disabled={waiting} onChange={(e) => e.target.value && e.target.value !== s.tenantId && setSwitchTo(e.target.value)} data-testid="xero-tenant">{s.organisations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field></div> : null}
      </Section>

      {s.syncedAt ? <>
        <Section title="Pay items and calendars" {...section("items")}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
            <Field label="Ordinary hours"><Select value={s.earningsRateId ?? ""} disabled={waiting} onChange={(e) => void setting("earningsRateId", e.target.value)} data-testid="xero-ordinary">
              <option value="">Choose…</option>{s.rates.map((r) => <option key={r.id} value={r.id} disabled={r.id === s.overtimeRateId}>{r.name}{r.id === s.overtimeRateId ? " (used for overtime)" : ""}</option>)}</Select></Field>
            <Field label="Overtime"><Select value={s.overtimeRateId ?? ""} disabled={waiting} onChange={(e) => void setting("overtimeRateId", e.target.value)} data-testid="xero-overtime">
              <option value="">Choose…</option>{s.rates.map((r) => <option key={r.id} value={r.id} disabled={r.id === s.earningsRateId}>{r.name}{r.id === s.earningsRateId ? " (used for ordinary hours)" : ""}</option>)}</Select></Field>
            <Field label="Paid public holidays"><Select value={s.holidayRateId ?? ""} disabled={waiting} onChange={(e) => void setting("holidayRateId", e.target.value)} data-testid="xero-holiday">
              <option value="">Same as ordinary hours</option>{s.rates.filter((r) => r.id !== s.earningsRateId).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          </div>
          <div data-testid="setup-calendars"><h3 className={HEAD}>Payroll calendars</h3><p className="mt-0.5 text-sm text-foreground-600">The calendar in Xero needs the same dates as the pay schedule.</p>
          <ul className="mt-2 divide-y divide-background-200">{s.schedules.map((q) => { const fits = q.calendarId ? q.fits.includes(q.calendarId) : false, user = (id: string) => s.schedules.find((o) => o.id !== q.id && o.calendarId === id), free = q.fits.find((id) => !user(id)), suggestion = q.calendarId && fits ? null : s.calendars.find((c) => c.id === free), used = free ? undefined : s.calendars.find((c) => c.id === q.fits[0]);
            return <li key={q.id} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-start" data-testid={`setup-schedule-${q.id}`}>
              <div className="min-w-0 text-sm"><b>{q.name}</b><span className="block text-foreground-600">{q.from && q.to ? `Now ${fmtRange(q.from, q.to)}` : "No pay period yet"} · {q.people} {q.people === 1 ? "person" : "people"}</span>
                {q.calendarId && !fits && q.from ? <span className="block text-foreground-900">The dates of this calendar are different in Xero.</span> : null}
                {suggestion ? <span className="mt-1 flex flex-wrap items-center gap-2">Is it {suggestion.name}?<Button size="sm" disabled={waiting} onClick={() => void act("schedule", async () => setS(await xeroSettingsSave({ scheduleId: q.id, scheduleCalendarId: suggestion.id })))} data-testid={`setup-calendar-confirm-${q.id}`}>Confirm</Button></span>
                  : !fits && q.from ? <span className="mt-1 flex flex-wrap items-center gap-2">{used ? `${used.name} has these dates and is used by ${user(used.id)?.name}.` : "No calendar in Xero has these dates."}<Button size="sm" variant="outline" disabled={waiting || !canSettings} title={canSettings ? undefined : "Reconnect Xero once to use this"} onClick={() => void act("calendar", async () => { const r = await xeroCall<{ name: string }>({ action: "calendar", scheduleId: q.id }); setNotice(`${r.name} is in Xero and chosen here.`); await load(); })} data-testid={`setup-calendar-create-${q.id}`}>{busy === "calendar" ? "Creating…" : "Create it in Xero"}</Button></span> : null}</div>
              <Select aria-label={`Payroll calendar of ${q.name}`} value={q.calendarId ?? ""} disabled={waiting} onChange={(e) => void act("schedule", async () => setS(await xeroSettingsSave({ scheduleId: q.id, scheduleCalendarId: e.target.value || null })))} data-testid={`setup-calendar-${q.id}`}><option value="">Choose…</option>{s.calendars.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type.toLowerCase()})</option>)}</Select></li>; })}
            {!s.schedules.length ? <li className="py-3 text-sm text-foreground-600">No pay schedule yet. Add one in HR settings.</li> : null}</ul></div>
          <div className="max-w-sm"><Field label="Default super fund (optional)" hint="Used only when it is chosen on a person's payroll form."><Select value={s.defaultSuperFundId ?? ""} disabled={waiting} onChange={(e) => void setting("defaultSuperFundId", e.target.value)} data-testid="xero-super-fund">
          <option value="">None</option>{(s.superFunds ?? []).filter((q) => q.type !== "SMSF").map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</Select></Field></div></Section>

        <Section title="Leave types" {...section("leave")}><div data-testid="leave-xero-match"><p className="text-sm text-foreground-600">{brandText("Approved leave goes to Xero under this type. Paid leave needs a paid type; without one it stops that person. Skyline keeps the leave balances.")}</p>
          <ul className="mt-1 divide-y divide-background-200">{(s.skylineLeaveTypes ?? []).map((t) => { const theirs = (s.leaveTypes ?? []).filter((q) => q.isPaid === t.isPaid), hint = t.xeroLeaveTypeId ? null : likelyLeave(t.name, theirs), picked = s.leaveTypes?.find((q) => q.id === t.xeroLeaveTypeId), days = /^day/i.test(picked?.units ?? "");
            return <li key={t.id} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-start"><div className="min-w-0 text-sm"><b>{t.name}</b>{t.isPaid ? "" : " (unpaid)"}{t.xeroLeaveTypeId ? null : <> <Badge tone={t.isPaid ? "primary" : "muted"}>{t.isPaid && !hint ? "Needs a paid leave type in Xero" : "Not matched"}</Badge></>}
              {/* HR-CASUAL-LEAVE-2: casual staff need no match of their own for these two */}
              {t.casualUnpaid ? <span className="block text-foreground-600" data-testid={`leave-xero-casual-${t.code}`}>Unpaid for casual staff. {unpaidIs ? `Theirs goes to Xero as ${unpaidIs}; no match is needed for them here.` : "Theirs is not sent until Unpaid leave is matched."}</span> : null}
              {hint ? <span className="mt-1 flex flex-wrap items-center gap-2">Is it {hint.name}?<Button size="sm" disabled={waiting} onClick={() => void act("leave", async () => setS(await xeroLeaveMap(t.id, hint.id)))} data-testid={`leave-xero-confirm-${t.code}`}>Confirm</Button></span> : null}
              {days ? <span className="block text-foreground-900">{brandText("Counted in days in Xero. Skyline sends hours: change it to hours in Xero.")}</span> : null}</div>
              <Select aria-label={`Xero leave type for ${t.name}`} value={t.xeroLeaveTypeId ?? ""} disabled={waiting} onChange={(e) => void act("leave", async () => setS(await xeroLeaveMap(t.id, e.target.value || null)))} data-testid={`leave-xero-${t.code}`}><option value="">Not matched</option>{theirs.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</Select></li>; })}</ul></div></Section>

        <Section title="Staff" {...section("staff")} note={`${s.staff.length - left.staff} of ${s.staff.length} ready to be paid`}>
          <div className="flex flex-wrap items-center gap-2"><input type="search" aria-label="Search staff" placeholder="Search name or email" className={`${PICK} sm:w-64`} value={find} onChange={(e) => setFind(e.target.value)} data-testid="setup-search" />
            <div role="group" aria-label="Show" className="flex flex-wrap gap-0.5">{filters.map((f) => <button key={f.key || "all"} type="button" aria-pressed={show === f.key} onClick={() => setShow(f.key)} data-testid={`setup-show-${f.key || "all"}`}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-label transition-colors duration-200 ${show === f.key ? "bg-primary-100 text-primary-900" : "text-foreground-700 hover:bg-background-200/70 hover:text-foreground-950"}`}>{f.label}<b className="tabular-nums">{f.count}</b></button>)}</div></div>
          <ul className="divide-y divide-background-200" data-testid="xero-people">{shown.map((p) => { const hint = p.status === "suggested" ? p.candidates[0] : null, on = more.includes(p.profileId), state = stateOf(p), note = p.status === "missing" ? "" : statusNote(p), items = leftFor(p);
            return <li key={p.profileId} className="py-2.5" data-testid={`xero-person-${p.profileId}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Avatar name={showName(p.name)} />
                <div className="min-w-0 flex-1 basis-40 text-sm"><Link to={staffEmployeePath(p.profileId)} className="font-semibold hover:underline">{showName(p.name)}</Link><span className="block truncate text-xs text-foreground-600" title={p.email ?? undefined}>{p.email || (p.staffNumber ? `Staff ID ${p.staffNumber}` : "")}</span></div>
                <div className="flex items-center gap-2 max-sm:w-full max-sm:flex-wrap max-sm:pl-11"><button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded sm:w-44" aria-expanded={on} aria-label={`${on ? "Hide" : "Show"} the details of ${showName(p.name)}: ${state.label}`} onClick={() => setMore((l) => (on ? l.filter((x) => x !== p.profileId) : [...l, p.profileId]))} data-testid={`xero-more-${p.profileId}`}>
                  <span data-testid={`xero-status-${p.profileId}`}><Badge tone={state.tone}>{state.label}</Badge></span><i className={`ri-arrow-down-s-line leading-none text-foreground-500 transition-transform duration-150 motion-reduce:transition-none ${on ? "rotate-180" : ""}`} aria-hidden="true" /></button>
                <span className="ml-auto flex justify-end sm:w-32">{step(p)}</span></div></div>
              {on ? <div className="mt-2 grid grid-cols-1 gap-3 rounded-md bg-background-100 p-3 text-sm sm:ml-11 sm:grid-cols-2" data-testid={`xero-details-${p.profileId}`}>
                <div className="min-w-0 space-y-1.5">{note ? <p className="break-words text-foreground-800">{note}</p> : null}
                  {items.length ? <ul className="space-y-1 text-foreground-800">{items.map((label) => <li key={label} className="flex min-w-0 items-start gap-2"><i className="ri-checkbox-blank-circle-line mt-0.5 text-xs text-foreground-500" aria-hidden="true" /><span className="min-w-0 break-words">{label}</span></li>)}</ul> : null}
                  {p.ready.warnings.map((w) => <p key={w.field} className="break-words text-foreground-700">{w.label}</p>)}
                  {!note && !items.length && !p.ready.warnings.length ? <p className="text-foreground-700">{p.ready.ready ? "Nothing is left." : "Everything is filled in. Add them to Xero on their payroll form."}</p> : null}</div>
                <div className="min-w-0"><p className="mb-1 text-xs font-medium text-foreground-700">Their employee in Xero</p><SearchableSelect aria-label={`Xero employee for ${p.name}`} className={PICK} disabled={waiting || p.adding} value={p.xeroEmployeeId ?? ""} onChange={(e) => void map(p, e.target.value || null)} data-testid={`xero-map-${p.profileId}`}>
                  <option value="">Not matched</option>
                  {p.xeroEmployeeId && !s.employees.some((x) => x.id === p.xeroEmployeeId) ? <option value={p.xeroEmployeeId}>Gone from Xero</option> : null}
                  {s.employees.filter((x) => x.id === p.xeroEmployeeId || (!used.has(x.id) && x.status !== "TERMINATED")).map((x) => <option key={x.id} value={x.id}>{x.name}{x.email ? ` · ${x.email}` : ""}</option>)}
                </SearchableSelect></div></div> : null}
              {hint ? <p className="mt-1 break-words text-xs text-foreground-700 sm:ml-11">Is it {hint.name}{hint.email ? ` · ${hint.email}` : ""} in Xero?</p> : null}</li>; })}
            {!shown.length ? <li className="py-6 text-center text-sm text-foreground-600">{s.staff.length ? words ? "Nobody has this name or email." : show === "ready" ? "Nobody is ready yet." : "Everybody is ready." : "No active staff."}</li> : null}</ul>
          {s.notInXero?.length ? <Fold testId="xero-not-paid" label={`${s.notInXero.length} ${s.notInXero.length === 1 ? "person is" : "people are"} not paid through Xero payroll`}><ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">{s.notInXero.map((q) => <li key={q.profileId}><button type="button" className={LINK} onClick={() => setOpen(q.profileId)}>{showName(q.name)}</button></li>)}</ul></Fold> : null}</Section>
      </> : null}

      <Fold label="Sent before, and the CSV backup" testId="setup-more" className="px-4 pt-2"><div className="space-y-6">
      {s.pushes.length ? <section><h3 className={HEAD}>Sent to Xero</h3>
        <ul className="mt-1 divide-y divide-background-200 text-sm" data-testid="xero-sent">{s.pushes.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
          <span>{x.tenantName ? `${x.tenantName}: ` : ""}{fmtRange(x.from, x.to)} · {x.timesheets} timesheet{x.timesheets === 1 ? "" : "s"} · {fmtDateTime(x.at)}</span>
          <Badge tone={x.status === "sent" ? "success" : "primary"}>{x.status === "sent" ? "Sent" : x.status === "partial" ? "Partly sent" : "Not sent"}</Badge></li>)}</ul></section> : null}
      <PayrollCsv periodId={periodId} onNotice={setNotice} /></div></Fold>
    </div>;
  };
  return <><HrDrawer title="Payroll setup" subtitle="Done once. Come back when something changes in Xero." width="full" guard={false} onClose={onClose} testId="payroll-setup">{body()}</HrDrawer>
    {open ? <PayrollDrawer key={open} profileId={open} onClose={() => { setOpen(""); void load(); }} onDone={setNotice} /> : null}
    <ConfirmDialog tone="primary" open={!!other} title="Is this the same person?" confirmLabel="Yes, the same person" message={other?.text ?? ""} onCancel={() => setOther(null)} onConfirm={() => { const o = other; setOther(null); if (o) void map(o.person, o.id, true); }} />
    <ConfirmDialog tone="primary" open={!!switchTo} title="Use another organisation?" confirmLabel="Switch and clear" onCancel={() => setSwitchTo("")} onConfirm={() => { const id = switchTo; setSwitchTo(""); void read(id); }}
      message={brandText(`Skyline will use ${s?.organisations.find((o) => o.id === switchTo)?.name ?? "it"} from now on. The staff matches, pay items, payroll calendars and leave type matches of ${s?.tenantName ?? "the old one"} are cleared. What was sent before is kept.`)} /></>;
}
/** The order in which the matches are worked through. */
function at(p: XeroPerson) { return XERO_GROUPS.findIndex((g) => g.of.includes(p.status)); }
