// =====================================================================
// xero-push — Xero Payroll AU link (XERO-LINK, owner 2026-12-06).
//
// Uses the Xero OAuth connection made in Integrations > Connections > Xero (integration_connections 'xero'; the organisation's own app keys
// saved there, else EF_XERO_CLIENT_ID / EF_XERO_CLIENT_SECRET; tokens renewed by accessToken()). HR admin only.
//   action 'sync': reads the organisation, employees, pay items (earnings rates, leave types) and payroll calendars from Xero and stores
//                  them (public.hr_xero_sync_store); staff with the same e-mail are matched automatically.
//   action 'push': sends the hours of a period as DRAFT timesheets (payroll approves them in Xero). The hours come only from
//                  public.hr_xero_hours, which is not defined yet (owner: "we will add later where the hours come from"), so
//                  until then a push answers 409 and nothing is sent.
// Xero's responses never reach logs; only counts and Xero's validation messages are kept in hr.xero_pushes.
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { accessToken } from "../_shared/integrations/credentials.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const API = "https://api.xero.com";
const PAYROLL = `${API}/payroll.xro/1.0`;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One day-hours line per staff member, as public.hr_xero_hours returns it once its source is defined. */
export interface XeroHoursRow { profileId: string; xeroEmployeeId: string | null; name: string; days: { date: string; hours: number }[] }

/** Xero's "/Date(1700000000000+0000)/" to YYYY-MM-DD (ISO strings pass through). */
export function xeroDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = v.match(/\/Date\((-?\d+)/);
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 10);
  return ISO_DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null;
}

/** Every date from..to (inclusive), YYYY-MM-DD. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

/** Builds Xero Payroll AU DRAFT timesheets: one per matched employee, one line on the chosen earnings rate, hours per day. */
export function buildTimesheets(rows: XeroHoursRow[], from: string, to: string, earningsRateId: string) {
  const days = daysBetween(from, to);
  const skipped: { profileId: string; name: string; reason: string }[] = [];
  const timesheets = [];
  for (const r of rows) {
    if (!r.xeroEmployeeId) { skipped.push({ profileId: r.profileId, name: r.name, reason: "Not matched to a Xero employee" }); continue; }
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    const byDay = new Map(r.days.map((d) => [d.date, Math.round(Number(d.hours) * 100) / 100]));
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    const units = days.map((d) => byDay.get(d) ?? 0);
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (!units.some((u) => u > 0)) { skipped.push({ profileId: r.profileId, name: r.name, reason: "No hours in this period" }); continue; }
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    timesheets.push({ EmployeeID: r.xeroEmployeeId, StartDate: `${from}T00:00:00`, EndDate: `${to}T00:00:00`, Status: "DRAFT",
      TimesheetLines: [{ EarningsRateID: earningsRateId, NumberOfUnits: units }] });
  }
  return { timesheets, skipped };
}

async function xero(token: string, tenant: string | null, path: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(tenant ? { "Xero-tenant-id": tenant } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) },
    signal: AbortSignal.timeout(20000), redirect: "error" });
  const text = await res.text();
  let data: unknown = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: res.ok, status: res.status, data: data as Record<string, unknown> | null };
}

/** Xero's validation messages only (never tokens or full bodies). */
function messages(data: Record<string, unknown> | null): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if ((k === "Message" || k === "message") && typeof x === "string") out.add(x.slice(0, 300)); else walk(x); }
  };
  walk(data);
  return [...out].slice(0, 20);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "", anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "", service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const authorization = req.headers.get("Authorization") ?? "";
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in required." }, 401);
    const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: who, error: whoError } = await caller.auth.getUser();
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (whoError || !who.user) return json({ error: "Sign in required." }, 401);
    // HR admin only: hr_xero_state refuses anyone else.
    const gate = await caller.rpc("hr_xero_state");
    if (gate.error) return json({ error: "Only HR can do this." }, 403);
    const raw = await req.text(); if (raw.length > 4000) return json({ error: "Request too large." }, 413);
    let body: Record<string, unknown>; try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "Invalid JSON." }, 400); }
    const action = String(body.action ?? "");
    if (action !== "sync" && action !== "push") return json({ error: "Unknown action." }, 400);

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    const conn = await admin.from("integration_connections").select("id,connector_id,updated_at,status").eq("connector_id", "xero").order("created_at").limit(1).maybeSingle();
    if (conn.error) return json({ error: "The Xero connection could not be read." }, 500);
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (!conn.data || conn.data.status === "disabled") return json({ error: "Connect Xero first (Integrations › Connections › Xero)." }, 409);
    let token: string;
    try { token = (await accessToken(conn.data, (n, a) => admin.rpc(n, a), (n) => Deno.env.get(n))).token; }
    catch (e) {
      const code = e instanceof Error ? e.message : "";
      return json({ error: code === "oauth_configuration_missing" ? "No Xero app keys are saved yet. Add them in Integrations › Connections › Xero." : "Xero needs to be reconnected (Integrations › Connections › Xero)." }, 409);
    }
    if (!token) return json({ error: "Connect Xero first (Integrations › Connections › Xero)." }, 409);

    if (action === "sync") {
      const ctx = await admin.rpc("hr_xero_push_context");
      const tenants = await xero(token, null, `${API}/connections`);
      if (!tenants.ok || !Array.isArray(tenants.data)) return json({ error: "Xero did not list the organisation. Reconnect Xero." }, 502);
      const orgs = (tenants.data as { tenantId: string; tenantName: string; tenantType: string }[]).filter((t) => t.tenantType === "ORGANISATION");
      const tenant = orgs.find((t) => t.tenantId === (ctx.data as { tenantId?: string } | null)?.tenantId) ?? orgs[0];
      if (!tenant) return json({ error: "No Xero organisation is connected." }, 409);
      const employees: Record<string, unknown>[] = [];
      for (let page = 1; page <= 20; page++) {
        const r = await xero(token, tenant.tenantId, `${PAYROLL}/Employees?page=${page}`);
        // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
        if (!r.ok) return json({ error: r.status === 403 ? "Xero refused payroll access. Reconnect Xero and allow payroll." : "Xero employees could not be read.", details: messages(r.data) }, 502);
        const list = (r.data?.Employees as Record<string, unknown>[] | undefined) ?? [];
        employees.push(...list);
        if (list.length < 100) break;
      }
      const items = await xero(token, tenant.tenantId, `${PAYROLL}/PayItems`);
      const cals = await xero(token, tenant.tenantId, `${PAYROLL}/PayrollCalendars`);
      if (!items.ok || !cals.ok) return json({ error: "Xero pay items or payroll calendars could not be read.", details: [...messages(items.data), ...messages(cals.data)] }, 502);
      const rates = (((items.data?.PayItems as Record<string, unknown> | undefined)?.EarningsRates as Record<string, unknown>[] | undefined) ?? [])
        .map((x) => ({ id: String(x.EarningsRateID ?? ""), name: String(x.Name ?? ""), type: String(x.EarningsType ?? ""), rateType: String(x.RateType ?? "") })).filter((x) => x.id);
      // LEAVE-AU: Xero Payroll leave types (matched to the NES leave types by name, or by hand on the Xero panel)
      const leaveTypes = (((items.data?.PayItems as Record<string, unknown> | undefined)?.LeaveTypes as Record<string, unknown>[] | undefined) ?? [])
        .map((x) => ({ id: String(x.LeaveTypeID ?? ""), name: String(x.Name ?? ""), isPaid: x.IsPaidLeave !== false, units: String(x.TypeOfUnits ?? "") })).filter((x) => x.id);
      const calendars = ((cals.data?.PayrollCalendars as Record<string, unknown>[] | undefined) ?? [])
        .map((x) => ({ id: String(x.PayrollCalendarID ?? ""), name: String(x.Name ?? ""), type: String(x.CalendarType ?? ""), startDate: xeroDate(x.StartDate), paymentDate: xeroDate(x.PaymentDate) })).filter((x) => x.id);
      const stored = await admin.rpc("hr_xero_sync_store", { p: {
        tenantId: tenant.tenantId, tenantName: tenant.tenantName, rates, calendars, leaveTypes,
        employees: employees.map((e) => ({ id: e.EmployeeID, firstName: e.FirstName, lastName: e.LastName, email: e.Email, status: e.Status, payrollCalendarId: e.PayrollCalendarID })) } });
      if (stored.error) return json({ error: "The Xero lists could not be saved." }, 500);
      return json({ ok: true, tenantName: tenant.tenantName, ...(stored.data as Record<string, unknown>), rates: rates.length, calendars: calendars.length, leaveTypes: leaveTypes.length });
    }

    // push
    const from = String(body.from ?? ""), to = String(body.to ?? "");
    if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || to < from) return json({ error: "Choose the pay period." }, 400);
    const ctx = (await admin.rpc("hr_xero_push_context")).data as { tenantId?: string; earningsRateId?: string } | null;
    if (!ctx?.tenantId) return json({ error: "Refresh from Xero first." }, 409);
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (!ctx.earningsRateId) return json({ error: "Choose the pay item for worked hours first." }, 409);
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    const hours = await caller.rpc("hr_xero_hours", { p_from: from, p_to: to });
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (hours.error) return json({ error: hours.error.message }, 400);
    const h = hours.data as { source: string | null; rows: XeroHoursRow[] };
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (!h?.source) return json({ error: "The hours to send to Xero are not set up yet. Nothing was sent." }, 409);
    const { timesheets, skipped } = buildTimesheets(h.rows ?? [], from, to, ctx.earningsRateId);
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    if (!timesheets.length) return json({ error: "No hours to send for this period.", skipped }, 409);
    const sent = await xero(token, ctx.tenantId, `${PAYROLL}/Timesheets`, { method: "POST", body: JSON.stringify(timesheets) });
    const created = ((sent.data?.Timesheets as Record<string, unknown>[] | undefined) ?? []).map((t) => ({ timesheetId: t.TimesheetID, employeeId: t.EmployeeID, errors: messages(t) }));
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    const status = !sent.ok ? "failed" : created.some((c) => c.errors.length) || skipped.length ? "partial" : "sent";
    const result = { httpStatus: sent.status, created, skipped, errors: sent.ok ? [] : messages(sent.data) };
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    await admin.rpc("hr_xero_push_record", { p: { from, to, status, source: h.source, lines: timesheets, result, by: who.user.id } });
    if (!sent.ok) return json({ error: "Xero did not accept the timesheets.", details: result.errors }, 502);
    // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    return json({ ok: true, status, sent: created.length, skipped });
  } catch {
    return json({ error: "Xero could not be reached. Try again." }, 502);
  }
});
