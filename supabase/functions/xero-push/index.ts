// =====================================================================
// xero-push: Xero Payroll AU (XERO-LINK 2026-12-06; XERO-EMPLOYEE-EXCHANGE and XERO-PAY-SYNC 2026-12-28).
//
// Uses the Xero OAuth connection made in Integrations > Connections > Xero (integration_connections 'xero'; the organisation's own app keys
// saved there, else EF_XERO_CLIENT_ID / EF_XERO_CLIENT_SECRET; tokens renewed by accessToken()). HR admin only.
//   'sync'    reads the organisation, employees, pay items, payroll calendars and the details of matched people, and stores them.
//   'details' reads the details of the given matched people again.
//   'add'     creates employees in Xero, one by one: Xero is read again first, one add at a time per person, an idempotency key per request; then the person is read back.
//   'update'  sends the chosen details of one matched person. The person is read right before: what changed in Xero since the admin looked (`seen`) stops it. Of the pay template only the
//             one ordinary earnings line changes. When Xero does not take it, the reason is kept (hr_xero_update_failed) and the screen offers Retry.
//   'preview' reads the calendars and the timesheets Xero already has for a pay period, then answers public.hr_xero_hours.
//   'push'    the same check, then one DRAFT timesheet per person (payroll approves them in Xero).
// Field names, formats and limits follow Xero's published Payroll AU specification (XeroAPI/Xero-OpenAPI, read 2026-12-28).
// Xero's answers never reach logs; only Xero's validation messages and the listed details are kept (the ordinary pay for HR admins only, never in an error or a log). No tax file number, tax declaration, bank or super detail is read or sent.
// =====================================================================
// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): Xero's API addresses, page size and limits; the rules are in the database and fixedRules.ts.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { accessToken } from "../_shared/integrations/credentials.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const API = "https://api.xero.com";
const PAYROLL = `${API}/payroll.xro/1.0`;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ID = "00000000-0000-0000-0000-000000000000";
const PAGE = 100, MAX_PAGES = 20;
type Row = Record<string, unknown>;
export interface XeroAddress { line1?: string; line2?: string; suburb?: string; state?: string; postcode?: string }
export interface XeroDetails { firstName: string; middleNames: string; lastName: string; email: string; phone: string; dateOfBirth: string; startDate: string; jobTitle: string; address: XeroAddress;
  /** Payroll's own choices in Xero (XERO-EMPLOYMENT-DETAILS): the ordinary earnings rate, without which Xero refuses timesheets, and the employment and income type. */
  ordinaryRateId?: string; employmentType?: string; incomeType?: string;
  /** XERO-PAY-SYNC: the ordinary pay. Left out when Xero did not show the pay template. */ pay?: XeroPay }
/** The ordinary earnings line: "50.00" an hour, or "85000.00" a year for "38" hours a week. "several" / "other": only payroll changes it. `payable` (ours): the chosen pay item takes an amount. */
export interface XeroPay { kind: "" | "hourly" | "salary" | "several" | "other"; amount: string; hoursWeek: string; payable?: boolean }

/** An answer for the screen, thrown from anywhere below. */
class Stop extends Error { constructor(public status: number, message: string, public extra: Row = {}) { super(message); } }
/** Xero asks us to wait (429). */
class Wait extends Error { constructor(public seconds: number, public daily: boolean) { super("wait"); } }
const waitText = (w: Wait) => w.daily ? "Xero's limit for today is used up. Try again tomorrow." : `Xero asks us to wait ${w.seconds} seconds. Try again after that.`;
const SIGN_IN = "Sign in to Xero again to allow adding employees.";

/** Xero's "/Date(1700000000000+0000)/" to YYYY-MM-DD (ISO strings pass through). */
export function xeroDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = v.match(/\/Date\((-?\d+)/);
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 10);
  return ISO_DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null;
}
/** YYYY-MM-DD to the date format of Xero Payroll AU. */
export const toXeroDate = (iso: string) => `/Date(${Date.parse(`${iso}T00:00:00Z`)}+0000)/`;

/** Every date from..to (inclusive), YYYY-MM-DD. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const number = (v: unknown) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? n : 0; };
const linesOf = (e: Row) => ((e.PayTemplate as Row | undefined)?.EarningsLines as Row[] | undefined) ?? [];
/** Whether a line of the pay template is ordinary pay: the employee's own ordinary pay item, or any pay item of that type. */
const isOrdinary = (e: Row, ordinary: readonly string[]) => (l: Row) => { const id = text(l.EarningsRateID); return !!id && (id === text(e.OrdinaryEarningsRateID) || ordinary.includes(id)); };
/** The ordinary pay of a Xero employee; undefined when the answer has no pay template. */
export function payOf(e: Row, ordinary: readonly string[] = []): XeroPay | undefined {
  if (!e.PayTemplate) return undefined;
  const lines = linesOf(e).filter(isOrdinary(e, ordinary)), none: XeroPay = { kind: "", amount: "", hoursWeek: "" };
  if (!lines.length) return none;
  if (lines.length > 1) return { ...none, kind: "several" };
  const [l] = lines, salary = l.CalculationType === "ANNUALSALARY";
  if (!salary && l.CalculationType !== "ENTEREARNINGSRATE") return { ...none, kind: "other" };
  const amount = number(salary ? l.AnnualSalary : l.RatePerUnit), week = number(l.NumberOfUnitsPerWeek);
  return amount ? { kind: salary ? "salary" : "hourly", amount: amount.toFixed(2), hoursWeek: salary && week ? String(week) : "" } : none;
}
// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): Xero's own field names for hourly pay and salaries; the rules are in fixedRules.ts; no configurable value.
const amountOf = (p: XeroPay): Row => (p.kind === "salary" ? { AnnualSalary: Number(p.amount), NumberOfUnitsPerWeek: Number(p.hoursWeek) } : { RatePerUnit: Number(p.amount) });
const payLine = (rateId: string, p: XeroPay): Row => ({ EarningsRateID: rateId, CalculationType: p.kind === "salary" ? "ANNUALSALARY" : "ENTEREARNINGSRATE", ...amountOf(p) });
/** The pay template Xero has, with only the one ordinary line changed, or added when there is none. Every other line stays exactly as it was read. */
export function payTemplateWith(theirs: Row, ordinary: readonly string[], rateId: string, p: XeroPay): Row {
  const mine = isOrdinary(theirs, ordinary), lines = linesOf(theirs), has = payOf(theirs, ordinary)?.kind;
  return { ...(theirs.PayTemplate as Row), EarningsLines: lines.some(mine) ? lines.map((l) => (mine(l) ? (has ? { ...l, ...amountOf(p) } : payLine(text(l.EarningsRateID), p)) : l)) : [...lines, payLine(rateId, p)] };
}
const sendable = (d: XeroDetails) => !!(d.ordinaryRateId && d.pay?.payable && d.pay.amount && (d.pay.kind === "hourly" || (d.pay.kind === "salary" && number(d.pay.hoursWeek))));
/** The details of a Xero employee that Skyline compares; nothing else of the answer is kept. */
export function detailsOf(e: Row, ordinary: readonly string[] = []): XeroDetails {
  const a = (e.HomeAddress ?? {}) as Row, pay = payOf(e, ordinary);
  return { firstName: text(e.FirstName), middleNames: text(e.MiddleNames), lastName: text(e.LastName), email: text(e.Email), phone: text(e.Mobile) || text(e.Phone),
    dateOfBirth: xeroDate(e.DateOfBirth) ?? "", startDate: xeroDate(e.StartDate) ?? "", jobTitle: text(e.JobTitle),
    address: { line1: text(a.AddressLine1), line2: text(a.AddressLine2), suburb: text(a.City), state: text(a.Region), postcode: text(a.PostalCode) },
    ordinaryRateId: text(e.OrdinaryEarningsRateID) === NO_ID ? "" : text(e.OrdinaryEarningsRateID), employmentType: text(e.EmploymentType), incomeType: text(e.IncomeType), ...(pay ? { pay } : {}) };
}

const FIELDS = ["firstName", "middleNames", "lastName", "email", "phone", "dateOfBirth", "address", "startDate", "jobTitle", "ordinaryRate", "employmentType", "incomeType", "pay"] as const;
/** Payroll's own choices: filled in only when they are blank in Xero. */
const PAYROLL_OWN: readonly string[] = ["ordinaryRate", "employmentType", "incomeType"];
/** The chosen details in Xero's own field names. An empty value is left out: Xero's value is never blanked. */
export function employeeBody(d: XeroDetails, fields: readonly string[] = FIELDS): Row {
  const out: Row = {}, want = (f: string) => fields.includes(f);
  if (want("firstName") && d.firstName) out.FirstName = d.firstName;
  if (want("middleNames") && d.middleNames) out.MiddleNames = d.middleNames;
  if (want("lastName") && d.lastName) out.LastName = d.lastName;
  if (want("email") && d.email) out.Email = d.email;
  if (want("phone") && d.phone) {
    const local = d.phone.replace(/^\+61/, "0");
    if (/^\+61[2378]/.test(d.phone)) out.Phone = local; else out.Mobile = local;
  }
  if (want("dateOfBirth") && d.dateOfBirth) out.DateOfBirth = toXeroDate(d.dateOfBirth);
  if (want("startDate") && d.startDate) out.StartDate = toXeroDate(d.startDate);
  if (want("jobTitle") && d.jobTitle) out.JobTitle = d.jobTitle;
  if (want("address") && d.address?.line1) out.HomeAddress = { AddressLine1: d.address.line1, ...(d.address.line2 ? { AddressLine2: d.address.line2 } : {}), City: d.address.suburb, Region: d.address.state, PostalCode: d.address.postcode, Country: "AUSTRALIA" };
  if (want("ordinaryRate") && d.ordinaryRateId) out.OrdinaryEarningsRateID = d.ordinaryRateId;
  if (want("pay") && sendable(d)) out.PayTemplate = { EarningsLines: [payLine(d.ordinaryRateId!, d.pay!)] };
  if (want("employmentType") && d.employmentType) out.EmploymentType = d.employmentType;
  if (want("incomeType") && d.incomeType) out.IncomeType = d.incomeType;
  return out;
}

export interface HoursPerson { profileId: string; name: string; xeroEmployeeId: string; days: { date: string; ordinary: number; overtime: number }[]; /** Earlier tries Xero refused, or deleted there. */ attempt?: number }
/** One DRAFT timesheet: ordinary and overtime on their own pay items, one number per day of the period. */
export function timesheetBody(p: HoursPerson, from: string, to: string, ordinaryId: string, overtimeId: string | null): Row {
  const at = new Map(p.days.map((d) => [d.date, d])), days = daysBetween(from, to);
  const line = (id: string, kind: "ordinary" | "overtime") => ({ EarningsRateID: id, NumberOfUnits: days.map((d) => Math.round(Number(at.get(d)?.[kind] ?? 0) * 100) / 100) });
  const lines = [line(ordinaryId, "ordinary"), ...(overtimeId ? [line(overtimeId, "overtime")] : [])].filter((l) => l.NumberOfUnits.some((u) => u > 0));
  return { EmployeeID: p.xeroEmployeeId, StartDate: toXeroDate(from), EndDate: toXeroDate(to), Status: "DRAFT", TimesheetLines: lines };
}

/** The access allowed by a Xero sign-in, read from the token itself; null when it does not say. */
export function allowed(token: string, scope: string): boolean | null {
  try {
    const said = (JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { scope?: string | string[] }).scope;
    const list = Array.isArray(said) ? said : typeof said === "string" ? said.split(" ") : null;
    return list ? list.includes(scope) : null;
  } catch { return null; }
}

/** The same request always has the same key, so Xero does it once. */
async function idempotencyKey(kind: string, parts: string[]) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  return `skyline-${kind}-${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Xero's validation messages only (never tokens or full bodies). */
function messages(data: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if ((k === "Message" || k === "message") && typeof x === "string") out.add(x.slice(0, 300)); else walk(x); }
  };
  walk(data);
  return [...out].slice(0, 10);
}

function xeroClient(token: string) {
  const call = async (tenant: string | null, path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => {
    const res = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(tenant ? { "Xero-tenant-id": tenant } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
      signal: AbortSignal.timeout(20000), redirect: "error" });
    const body = await res.text();
    if (res.status === 429) { const s = Number(res.headers.get("retry-after")); throw new Wait(Number.isFinite(s) && s > 0 ? Math.ceil(s) : 60, /day/i.test(res.headers.get("x-rate-limit-problem") ?? "")); }
    let data: Row | null = null; try { data = body ? JSON.parse(body) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  };
  const read = async (tenant: string | null, path: string, what: string, headers?: Record<string, string>) => {
    const r = await call(tenant, path, { headers });
    if (r.status === 401) throw new Stop(409, "Xero needs to be reconnected (Integrations › Connections › Xero).", { code: "sign_in" });
    if (r.status === 403) throw new Stop(502, "Xero refused payroll access. Reconnect Xero and allow payroll.", { code: "sign_in" });
    if (!r.ok) throw new Stop(502, `Xero ${what} could not be read.`, { details: messages(r.data) });
    return r.data;
  };
  const pages = async (tenant: string, path: string, key: string, what: string, headers?: Record<string, string>) => {
    const all: Row[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const list = ((await read(tenant, `${path}?page=${page}`, what, headers))?.[key] as Row[] | undefined) ?? [];
      all.push(...list);
      if (list.length < PAGE) return all;
    }
    throw new Stop(502, `There are too many Xero ${what} to check. Nothing was sent.`);
  };
  return { call, read, pages };
}
type Client = ReturnType<typeof xeroClient>;

const employeeRow = (e: Row) => ({ id: e.EmployeeID, firstName: e.FirstName, lastName: e.LastName, email: e.Email, status: e.Status, payrollCalendarId: e.PayrollCalendarID });
const calendarRows = (data: Row | null) => ((data?.PayrollCalendars as Row[] | undefined) ?? [])
  .map((x) => ({ id: String(x.PayrollCalendarID ?? ""), name: String(x.Name ?? ""), type: String(x.CalendarType ?? ""), startDate: xeroDate(x.StartDate), paymentDate: xeroDate(x.PaymentDate) })).filter((x) => x.id);

/** The update this request is about, once it is known who asks. */
type Job = { failed?: (reason: string) => Promise<unknown> };
Deno.serve(async (req: Request) => {
  const job: Job = {}, res = await handle(req, job);
  if (job.failed && res.status >= 400) {
    try {
      const said = await res.clone().json() as { error?: string; code?: string; details?: string[] };
      // the amounts stay out of what is kept
      // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): an update that did not reach Xero is shown with its reason until it does; the rules are in fixedRules.ts; no configurable value.
      if (said.code !== "demo" && said.code !== "busy") await job.failed(said.code === "changed" ? "It changed in Xero after you looked. Nothing was changed there." : [said.error, ...(said.details ?? [])].filter(Boolean).join(" "));
    } catch { /* the screen still shows both sides */ }
  }
  return res;
});

async function handle(req: Request, job: Job): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "", anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "", service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in required." }, 401);
    const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: who, error: whoError } = await caller.auth.getUser();
    if (whoError || !who.user) return json({ error: "Sign in required." }, 401);
    const by = who.user.id as string;
    // HR admin only: hr_xero_state refuses anyone else.
    const gate = await caller.rpc("hr_xero_state");
    if (gate.error) return json({ error: "Only HR can do this." }, 403);
    const raw = await req.text(); if (raw.length > 20000) return json({ error: "Request too large." }, 413);
    let body: Row; try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "Invalid JSON." }, 400); }
    const action = String(body.action ?? "");
    if (!["sync", "details", "add", "update", "preview", "push"].includes(action)) return json({ error: "Unknown action." }, 400);
    const ids = Array.isArray(body.profileIds) ? [...new Set(body.profileIds.map(String))] : [];
    if (ids.some((x) => !UUID.test(x)) || (body.profileId !== undefined && !UUID.test(String(body.profileId))) || (body.periodId !== undefined && !UUID.test(String(body.periodId)))) return json({ error: "Invalid request." }, 400);

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const db = async (fn: string, args: Row, failed: string) => { const r = await admin.rpc(fn, args); if (r.error) throw new Stop(500, failed); return r.data as Row; };
    const ctx = await db("hr_xero_push_context", {}, "The Xero link could not be read.") as { tenantId?: string; ordinaryRateIds?: string[] } | null;
    const ordinary = ctx?.ordinaryRateIds ?? [], chosen = Array.isArray(body.fields) ? [...new Set(body.fields.map(String))] : [];
    if (action === "update" && body.profileId && chosen.length && chosen.every((x) => (FIELDS as readonly string[]).includes(x)) && ctx?.tenantId) {
      job.failed = (reason) => db("hr_xero_update_failed", { p_profile: String(body.profileId), p_tenant: ctx.tenantId, p_fields: chosen, p_reason: reason, p_by: by }, "not saved");
    }
    const conn = await admin.from("integration_connections").select("id,connector_id,updated_at,status").eq("connector_id", "xero").order("created_at").limit(1).maybeSingle();
    if (conn.error) return json({ error: "The Xero connection could not be read." }, 500);
    if (!conn.data || conn.data.status === "disabled") return json({ error: "Connect Xero first (Integrations › Connections › Xero).", code: "sign_in" }, 409);
    let token: string;
    try { token = (await accessToken(conn.data, (n, a) => admin.rpc(n, a), (n) => Deno.env.get(n))).token; }
    catch (e) {
      const code = e instanceof Error ? e.message : "";
      return json({ error: code === "oauth_configuration_missing" ? "No Xero app keys are saved yet. Add them in Integrations › Connections › Xero." : "Xero needs to be reconnected (Integrations › Connections › Xero).", code: "sign_in" }, 409);
    }
    if (!token) return json({ error: "Connect Xero first (Integrations › Connections › Xero).", code: "sign_in" }, 409);

    const xero = xeroClient(token);
    // Which organisations this sign-in reaches, and the one in use.
    const listed = await xero.read(null, `${API}/connections`, "organisations") as unknown;
    const orgs = (Array.isArray(listed) ? listed as { tenantId: string; tenantName: string; tenantType: string }[] : []).filter((t) => t.tenantType === "ORGANISATION");
    const current = orgs.find((t) => t.tenantId === ctx?.tenantId);

    if (action === "sync") {
      if (body.tenantId !== undefined && !orgs.some((t) => t.tenantId === body.tenantId)) return json({ error: "That organisation is not in this Xero sign-in." }, 400);
      const org = orgs.find((t) => t.tenantId === body.tenantId) ?? current ?? orgs[0];
      if (!org) return json({ error: "No Xero organisation is connected." }, 409);
      return json({ ok: true, ...(await readAll(xero, org, orgs, token, db)) });
    }
    if (!ctx?.tenantId) return json({ error: "Read from Xero first." }, 409);
    if (!current) return json({ error: "The Xero organisation has changed. Read from Xero first.", code: "organisation_changed" }, 409);
    const org = current;

    if (action === "details") {
      const wanted: string[] = [];
      for (const id of ids.slice(0, 20)) { const x = (await db("hr_xero_update_context", { p_profile: id }, "The person could not be read."))?.xeroEmployeeId; if (x) wanted.push(String(x)); }
      return json({ ok: true, ...(await readDetails(xero, org.tenantId, ordinary, wanted, db)) });
    }

    if (action === "add" || action === "update") {
      const canAdd = allowed(token, "payroll.employees");
      if (canAdd === false) { await db("hr_xero_access_store", { p_can_add: false }, "The Xero link could not be saved."); return json({ error: SIGN_IN, code: "write_access" }, 409); }
      const isDemo = await demoCompany(xero, org);
      if (isDemo && body.confirmDemo !== true) return json({ error: "Demo Company: do not send real staff details. Tick the box first.", code: "demo" }, 409);
      if (action === "add") {
        if (!ids.length || ids.length > 20) return json({ error: "Choose 1 to 20 people." }, 400);
        // Read Xero again right before creating: whoever is there already is matched or offered, not made twice.
        const employees = await xero.pages(org.tenantId, `${PAYROLL}/Employees`, "Employees", "employees");
        const known = employees.map(employeeRow);
        await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, isDemo, ...(canAdd === null ? {} : { canAdd }), employees: known } }, "The Xero lists could not be saved.");
        const results: Row[] = []; let stopped: Row | null = null;
        for (const id of ids) {
          if (stopped) { results.push({ profileId: id, ...stopped }); continue; }
          const claim = await db("hr_xero_add_claim", { p_profile: id, p_tenant: org.tenantId, p_by: by }, "The person could not be prepared.") as Row & { details?: XeroDetails };
          if (claim.outcome !== "send") { results.push(claim); continue; }
          const one = await addOne(xero, org.tenantId, ordinary, id, claim, by, db);
          if (one.code === "write_access") await db("hr_xero_access_store", { p_can_add: false }, "The Xero link could not be saved.");
          if (one.stop) stopped = { outcome: one.outcome, reason: one.reason };
          results.push({ profileId: id, name: claim.name, outcome: one.outcome, reason: one.reason, ...(one.checklist ? { checklist: one.checklist } : {}) });
        }
        return json({ ok: true, results });
      }
      return await update(xero, org.tenantId, ordinary, String(body.profileId ?? ""), chosen, (body.seen && typeof body.seen === "object" ? body.seen : {}) as Record<string, unknown>, by, db);
    }

    // preview / push
    const period = String(body.periodId ?? "");
    if (!period) return json({ error: "Choose the pay period." }, 400);
    let hours = await checked(xero, org, ordinary, period, db);
    if (action === "preview") return json({ ok: true, hours });
    if (hours.isDemo && body.confirmDemo !== true) return json({ error: "Demo Company: do not send real staff details. Tick the box first.", code: "demo" }, 409);
    const claim = await db("hr_xero_timesheets_claim", { p_period: period, p_profiles: ids.length ? ids : null, p_tenant: org.tenantId, p_by: by }, "The hours could not be prepared.") as Hours & { error?: string; take?: HoursPerson[] };
    if (claim.error) return json({ error: claim.error, hours }, 409);
    if (!claim.take?.length) return json({ error: "There is nothing to send: every timesheet is already in Xero, or still needs something first.", hours }, 409);
    const results: Row[] = []; let stop = "";
    for (const p of claim.take) {
      if (stop) { results.push({ profileId: p.profileId, status: "failed", error: stop }); continue; }
      const timesheet = timesheetBody(p, claim.period.startDate, claim.period.endDate, claim.earningsRateId, claim.overtimeRateId);
      try {
        const sent = await xero.call(org.tenantId, `${PAYROLL}/Timesheets`, { method: "POST", body: JSON.stringify([timesheet]), headers: { "Idempotency-Key": await idempotencyKey("timesheet", [org.tenantId, period, JSON.stringify(timesheet), ...(p.attempt ? [String(p.attempt)] : [])]) } });
        const made = (sent.data?.Timesheets as Row[] | undefined)?.[0], id = text(made?.TimesheetID);
        if (sent.ok && id && id !== NO_ID) results.push({ profileId: p.profileId, status: "sent", timesheetId: id, timesheet });
        else if (sent.status === 401 || sent.status === 403) { stop = "Not sent: Xero refused access. Reconnect Xero, then retry."; results.push({ profileId: p.profileId, status: "failed", error: stop }); }
        else if (sent.status >= 500) results.push({ profileId: p.profileId, status: "unknown", error: "Xero did not answer." });
        else results.push({ profileId: p.profileId, status: "failed", error: messages(sent.data).join(" ") || "Xero did not accept it." });
      } catch (e) {
        if (e instanceof Wait) { stop = `Not sent: ${waitText(e)}`; results.push({ profileId: p.profileId, status: "failed", error: stop }); }
        else results.push({ profileId: p.profileId, status: "unknown", error: "Xero did not answer." });
      }
    }
    const done = await db("hr_xero_timesheets_done", { p_period: period, p_tenant: org.tenantId, p_results: results, p_by: by }, "Xero answered, but the result could not be saved. Press Check Xero in two minutes.");
    hours = done.hours as Hours;
    return json({ ok: true, sent: done.sent, failed: done.failed, final: done.final, hours });
  } catch (e) {
    if (e instanceof Stop) return json({ error: e.message, ...e.extra }, e.status);
    if (e instanceof Wait) return json({ error: waitText(e), waitSeconds: e.seconds, code: "wait" }, 429);
    return json({ error: "Xero could not be reached. Try again." }, 502);
  }
}

type Db = (fn: string, args: Row, failed: string) => Promise<Row>;
type Org = { tenantId: string; tenantName: string };
type Hours = Row & { staff?: { xeroEmployeeId: string | null; setup?: string | null }[]; period: { startDate: string; endDate: string; status: string }; earningsRateId: string; overtimeRateId: string | null };

/** Whether the organisation is Xero's demo company; by its name when Xero does not say. */
async function demoCompany(xero: Client, org: Org): Promise<boolean> {
  try {
    const r = await xero.call(org.tenantId, `${API}/api.xro/2.0/Organisation`);
    const said = (r.data?.Organisations as Row[] | undefined)?.[0]?.IsDemoCompany;
    if (r.ok && typeof said === "boolean") return said;
  } catch (e) { if (e instanceof Wait) throw e; }
  return /^demo company/i.test(org.tenantName);
}

/** Xero's type of an ordinary pay item. */
const ORDINARY = "ORDINARYTIMEEARNINGS";
async function readAll(xero: Client, org: Org, orgs: Org[], token: string, db: Db) {
  const employees = await xero.pages(org.tenantId, `${PAYROLL}/Employees`, "Employees", "employees");
  const items = (await xero.read(org.tenantId, `${PAYROLL}/PayItems`, "pay items"))?.PayItems as Row | undefined;
  const calendars = calendarRows(await xero.read(org.tenantId, `${PAYROLL}/PayrollCalendars`, "payroll calendars"));
  const rates = ((items?.EarningsRates as Row[] | undefined) ?? []).map((x) => ({ id: String(x.EarningsRateID ?? ""), name: String(x.Name ?? ""), type: String(x.EarningsType ?? ""), rateType: String(x.RateType ?? "") })).filter((x) => x.id);
  // LEAVE-AU: Xero Payroll leave types (matched to the NES leave types by name, or by hand on the Leave page)
  const leaveTypes = ((items?.LeaveTypes as Row[] | undefined) ?? []).map((x) => ({ id: String(x.LeaveTypeID ?? ""), name: String(x.Name ?? ""), isPaid: x.IsPaidLeave !== false, units: String(x.TypeOfUnits ?? "") })).filter((x) => x.id);
  const isDemo = await demoCompany(xero, org), canAdd = allowed(token, "payroll.employees");
  const stored = await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, organisations: orgs.map((o) => ({ id: o.tenantId, name: o.tenantName })), isDemo, canAdd,
    rates, calendars, leaveTypes, employees: employees.map(employeeRow) } }, "The Xero lists could not be saved.");
  const { readDetails: next, ...counts } = stored as Row & { readDetails?: string[] };
  return { tenantName: org.tenantName, ...counts, rates: rates.length, calendars: calendars.length, leaveTypes: leaveTypes.length, ...(await readDetails(xero, org.tenantId, rates.filter((r) => r.type === ORDINARY).map((r) => r.id), next ?? [], db)) };
}

/** Address and job title are only in the answer for one employee, so matched people are read one by one, four at a time. */
async function readDetails(xero: Client, tenant: string, ordinary: readonly string[], ids: string[], db: Db): Promise<{ detailsRead: number; waitSeconds?: number }> {
  const got: Row[] = []; let waitSeconds: number | undefined;
  for (let i = 0; i < ids.length && waitSeconds === undefined; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (id) => {
      try {
        const e = ((await xero.call(tenant, `${PAYROLL}/Employees/${encodeURIComponent(id)}`)).data?.Employees as Row[] | undefined)?.[0];
        if (e) got.push({ id, status: e.Status, payrollCalendarId: e.PayrollCalendarID, details: detailsOf(e, ordinary) });
      } catch (e) { if (e instanceof Wait) waitSeconds = e.seconds; }
    }));
  }
  if (got.length) await db("hr_xero_details_store", { p: got }, "The Xero details could not be saved.");
  return { detailsRead: got.length, ...(waitSeconds === undefined ? {} : { waitSeconds }) };
}

export interface Arrived { label: string; state: "arrived" | "blank" | "other" }
/** After adding somebody: which of the details that were sent Xero shows, and which are still blank there. */
export function arrived(sent: XeroDetails, got: XeroDetails, calendar: { sent: string; got: string }): Arrived[] {
  const row = (label: string, value: unknown, same = true): Arrived => ({ label, state: !value ? "blank" : same ? "arrived" : "other" }), p = got.pay, mine = sent.pay;
  return [row("Name", got.firstName && got.lastName), row("Email", got.email), row("Phone", got.phone), row("Date of birth", got.dateOfBirth, got.dateOfBirth === sent.dateOfBirth), row("Address", got.address.line1), row("Start date", got.startDate, got.startDate === sent.startDate),
    row("Job title", got.jobTitle), row("Payroll calendar", calendar.got, calendar.got === calendar.sent), row("Ordinary pay item", got.ordinaryRateId, got.ordinaryRateId === sent.ordinaryRateId),
    row("Pay", p?.kind, !!mine && p?.kind === mine.kind && Number(p.amount) === Number(mine.amount) && (p.kind !== "salary" || Number(p.hoursWeek) === Number(mine.hoursWeek))), row("Employment type", got.employmentType), row("Income type", got.incomeType)];
}

async function addOne(xero: Client, tenant: string, ordinary: readonly string[], profile: string, claim: Row & { details?: XeroDetails }, by: string, db: Db): Promise<{ outcome: string; reason: string; stop?: boolean; code?: string; checklist?: Arrived[] }> {
  let d = claim.details!, note = "";
  const post = async () => { const employee = { ...employeeBody(d), PayrollCalendarID: claim.payrollCalendarId };
    return await xero.call(tenant, `${PAYROLL}/Employees`, { method: "POST", body: JSON.stringify([employee]), headers: { "Idempotency-Key": await idempotencyKey("employee", [tenant, profile, JSON.stringify(employee)]) } }); };
  const release = () => db("hr_xero_add_finish", { p_profile: profile, p_tenant: tenant, p_xero_id: null, p_details: null, p_by: by }, "The person could not be released.");
  try {
    let r = await post();
    // the income type decides the tax, so Xero may want payroll to choose it: the person is added without it rather than not at all
    // rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
    if (r.status === 400 && (d.incomeType || d.employmentType) && messages(r.data).some((m) => /income\s*type|employment\s*type|country\s*of\s*residence/i.test(m))) {
      d = { ...d, incomeType: "", employmentType: "" }; note = " Payroll chooses the income type in Xero."; r = await post();
    }
    // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the person is added without the pay rather than not at all, and the admin is told; the rules are in fixedRules.ts; no configurable value.
    if (r.status === 400 && sendable(d) && messages(r.data).some((m) => /pay\s*template|earnings\s*line|rate\s*per\s*unit|annual\s*salary|calculation\s*type|number\s*of\s*units/i.test(m))) {
      d = { ...d, pay: undefined }; note += " Xero did not take the pay: payroll enters it in their pay template."; r = await post();
    }
    const made = (r.data?.Employees as Row[] | undefined)?.[0], id = text(made?.EmployeeID);
    if (r.ok && id && id !== NO_ID) {
      let saved = false;
      for (let tries = 0; tries < 2 && !saved; tries++) {
        try { saved = !!(await db("hr_xero_add_finish", { p_profile: profile, p_tenant: tenant, p_xero_id: id, p_details: { ...d, pay: sendable(d) ? d.pay : { kind: "", amount: "", hoursWeek: "" } }, p_by: by }, "not saved")); } catch { /* once more, then the next read of Xero finds it */ }
      }
      if (saved) return { outcome: "added", reason: `Added to Xero and matched.${note}`, checklist: await readBack(xero, tenant, ordinary, id, claim, db) };
      return { outcome: "added_not_saved", reason: "Added to Xero, but the match was not saved here. Press Read from Xero: it will be found." };
    }
    if (r.status === 401 || r.status === 403) { await release(); return { outcome: "refused", reason: SIGN_IN, stop: true, code: "write_access" }; }
    if (r.status >= 500 || r.ok) return { outcome: "unknown", reason: "Xero did not say whether it worked. Press Read from Xero in two minutes." };
    await release();
    return { outcome: "refused", reason: messages(r.data).join(" ") || "Xero did not accept these details." };
  } catch (e) {
    if (e instanceof Wait) { await release(); return { outcome: "waiting", reason: `Not sent: ${waitText(e)}`, stop: true }; }
    if (e instanceof Stop) throw e;
    return { outcome: "unknown", reason: "Xero did not answer. Press Read from Xero in two minutes." };
  }
}

/** The new employee as Xero has them now, stored and compared with what was sent; undefined when Xero did not answer. */
async function readBack(xero: Client, tenant: string, ordinary: readonly string[], id: string, claim: Row & { details?: XeroDetails }, db: Db): Promise<Arrived[] | undefined> {
  try {
    const r = await xero.call(tenant, `${PAYROLL}/Employees/${encodeURIComponent(id)}`), e = r.ok ? (r.data?.Employees as Row[] | undefined)?.[0] : undefined;
    if (!e) return undefined;
    const got = detailsOf(e, ordinary);
    await db("hr_xero_details_store", { p: [{ id, status: e.Status, payrollCalendarId: e.PayrollCalendarID, details: got }] }, "not saved");
    return arrived(claim.details!, got, { sent: text(claim.payrollCalendarId), got: text(e.PayrollCalendarID) });
  } catch { return undefined; }
}

type Compared = { field: string; label: string; here: string; there: string; state: string; send: boolean; note: string };
async function update(xero: Client, tenant: string, ordinary: readonly string[], profile: string, chosen: string[], seen: Record<string, unknown>, by: string, db: Db): Promise<Response> {
  const fields = FIELDS.filter((f) => chosen.includes(f));
  if (!profile || !fields.length || fields.length !== chosen.length) return json({ error: "Choose what to update." }, 400);
  type Person = (Row & { xeroEmployeeId?: string; details: XeroDetails; missing: string[]; compare?: Compared[] }) | null;
  const context = () => db("hr_xero_update_context", { p_profile: profile }, "The person could not be read.") as Promise<Person>;
  const before = await context();
  if (!before?.xeroEmployeeId) return json({ error: "Match this person to a Xero employee first." }, 409);
  if (fields.includes("address") && before.missing.some((m) => m.startsWith("Home address"))) return json({ error: "The address needs a street, suburb, Australian state and 4-digit postcode first." }, 409);
  // one update at a time: a second click, or a second admin, sends nothing
  const claim = await db("hr_xero_update_claim", { p_profile: profile, p_tenant: tenant, p_fields: [...fields], p_by: by }, "The update could not be prepared.");
  if (claim.outcome !== "send") return json({ error: claim.reason, code: claim.outcome }, 409);
  const id = before.xeroEmployeeId, path = `${PAYROLL}/Employees/${encodeURIComponent(id)}`;
  const now = await xero.call(tenant, path), theirs = (now.data?.Employees as Row[] | undefined)?.[0];
  if (now.status === 404 || (now.ok && (!theirs || theirs.Status === "TERMINATED"))) return json({ error: "This employee has left or is gone in Xero. Read from Xero, then match again." }, 409);
  if (!now.ok || !theirs) return json({ error: "Xero employees could not be read." }, 502);
  const store = (e: Row) => db("hr_xero_details_store", { p: [{ id, status: e.Status, payrollCalendarId: e.PayrollCalendarID, details: detailsOf(e, ordinary) }] }, "The Xero details could not be saved.");
  await store(theirs);
  const was = detailsOf(theirs, ordinary), person = await context();
  if (person?.xeroEmployeeId !== id) return json({ error: "The match changed meanwhile. Look at the person again." }, 409);
  const rows = new Map((person.compare ?? []).map((c) => [c.field, c]));
  // what Xero has already needs no request; payroll's own choices are only filled in when they are blank
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): what is sent, and what stops it; the rules are in fixedRules.ts; no configurable value.
  const mine = fields.filter((f) => (PAYROLL_OWN.includes(f) ? rows.get(f)?.state === "missing_there" : rows.get(f)?.state !== "same"));
  // the admin decided on what the screen showed: another value in Xero now is shown first
  for (const f of mine) {
    const c = rows.get(f); if (!c || !(f in seen) && f !== "pay") continue;
    if (seen[f] !== c.there) return json({ error: `${c.label} changed in Xero after you looked. Xero now: ${c.there || "blank"}. Nothing was changed in Xero.`, code: "changed", field: f, there: c.there }, 409);
  }
  const pay = mine.includes("pay") ? rows.get("pay") : undefined;
  if (mine.includes("pay") && (!pay?.send || !was.pay || !sendable({ ...person.details, ordinaryRateId: was.ordinaryRateId || person.details.ordinaryRateId, pay: { ...person.details.pay!, payable: true } }))) {
    return json({ error: pay?.note ? `${pay.note}. Nothing was changed in Xero.` : "Xero did not show their pay, so payroll changes it in Xero.", code: "payroll" }, 409);
  }
  if (!mine.length) { await db("hr_xero_update_finish", { p_profile: profile, p_fields: [], p_details: was, p_by: by }, "The result could not be saved."); return json({ ok: true, updated: 0, already: true }); }
  // Xero needs the names and the date of birth in every request: its own values, unless ours were chosen
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): only the ordinary pay line changes, on the pay item payroll chose when it chose one; the rules are in fixedRules.ts; no configurable value.
  const employee = { ...employeeBody(was, ["firstName", "lastName", "dateOfBirth"]), ...employeeBody(person.details, mine.filter((f) => f !== "pay")),
    ...(pay ? { PayTemplate: payTemplateWith(theirs, ordinary, was.ordinaryRateId || person.details.ordinaryRateId!, person.details.pay!) } : {}), EmployeeID: id };
  let r: Awaited<ReturnType<Client["call"]>>;
  try { r = await xero.call(tenant, path, { method: "POST", body: JSON.stringify([employee]), headers: { "Idempotency-Key": await idempotencyKey("update", [tenant, String(theirs.UpdatedDateUTC ?? ""), String(claim.attempt ?? 0), JSON.stringify(employee)]) } }); }
  catch (e) { if (e instanceof Wait) throw e; throw new Stop(502, "Xero did not say whether it worked. Retry reads Xero first, so nothing is changed twice."); }
  if (r.status === 401 || r.status === 403) { await db("hr_xero_access_store", { p_can_add: false }, "The Xero link could not be saved."); return json({ error: SIGN_IN, code: "write_access" }, 409); }
  if (r.status >= 500) return json({ error: "Xero did not say whether it worked. Retry reads Xero first, so nothing is changed twice." }, 502);
  if (!r.ok) return json({ error: "Xero did not accept the change.", details: messages(r.data) }, 502);
  // read back: what Xero has now is what is shown
  let after: Row | undefined;
  try { const g = await xero.call(tenant, path); after = g.ok ? (g.data?.Employees as Row[] | undefined)?.[0] : undefined; } catch { /* below */ }
  if (pay) {
    const got = after ? payOf(after, ordinary) : undefined, want = person.details.pay!;
    if (!got) return json({ error: "Xero took the change, but could not be read back. Retry reads Xero first, so nothing is changed twice." }, 502);
    if (got.kind !== want.kind || Number(got.amount) !== Number(want.amount) || (want.kind === "salary" && Number(got.hoursWeek) !== Number(want.hoursWeek))) { await store(after!); return json({ error: "Xero answered, but still has other pay. Payroll checks it in Xero." }, 502); }
  }
  const sent = Object.fromEntries(mine.filter((f) => f !== "pay").map((f) => (f === "ordinaryRate" ? ["ordinaryRateId", person.details.ordinaryRateId] : [f, person.details[f]])));
  await db("hr_xero_update_finish", { p_profile: profile, p_fields: [...mine], p_details: after ? detailsOf(after, ordinary) : { ...was, ...sent }, p_by: by }, "Xero was updated, but the result could not be saved here. Press Read from Xero.");
  return json({ ok: true, updated: mine.length });
}

/** The hours of a locked period after looking at what Xero has now: its calendars, and the timesheets that touch these dates. */
async function checked(xero: Client, org: Org, ordinary: readonly string[], period: string, db: Db): Promise<Hours> {
  const read = async () => await db("hr_xero_hours", { p_period: period }, "The hours could not be read.") as Hours;
  const first = await read();
  if (first.period.status !== "locked") return first;
  const { startDate, endDate } = first.period;
  const calendars = calendarRows(await xero.read(org.tenantId, `${PAYROLL}/PayrollCalendars`, "payroll calendars"));
  await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, calendars } }, "The Xero lists could not be saved.");
  const since = new Date(Date.parse(`${startDate}T00:00:00Z`) - 60 * 864e5).toISOString();
  const found = (await xero.pages(org.tenantId, `${PAYROLL}/Timesheets`, "Timesheets", "timesheets", { "If-Modified-Since": since }))
    .map((t) => ({ xeroEmployeeId: text(t.EmployeeID), timesheetId: text(t.TimesheetID), status: text(t.Status), from: xeroDate(t.StartDate) ?? "", to: xeroDate(t.EndDate) ?? "", hours: hoursOf(t) }))
    .filter((t) => t.xeroEmployeeId && t.from <= endDate && t.to >= startDate);
  await db("hr_xero_timesheets_seen", { p_period: period, p_tenant: org.tenantId, p_found: found }, "The Xero timesheets could not be saved.");
  // people without an ordinary pay item when Xero was last read, or never read: payroll may have set it by hand since
  const next = await read(), again = (next.staff ?? []).filter((p) => p.setup && p.xeroEmployeeId).map((p) => p.xeroEmployeeId as string).slice(0, 40);
  if (!again.length) return next;
  await readDetails(xero, org.tenantId, ordinary, again, db);
  return await read();
}
function hoursOf(t: Row): number {
  if (typeof t.Hours === "number") return t.Hours;
  return ((t.TimesheetLines as Row[] | undefined) ?? []).flatMap((l) => (l.NumberOfUnits as number[] | undefined) ?? []).reduce((a, b) => a + Number(b), 0);
}
