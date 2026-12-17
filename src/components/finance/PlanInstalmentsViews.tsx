// STUDENT-PAYMENTS (owner 2026-12-09): Finance › Payments › Instalments (Overdue, Due this week, all; date range, search, sorting) and
// Balances (one row per student: total payable, paid, balance, overdue, next due). A student opens in the record drawer over this screen.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Field, Select, TextInput } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { financeBalances, financeInstalments, type FinanceInstalments, type InstalmentView, type StudentBalanceRow } from "@/lib/studentPayments";
import { INSTALMENT_STATUS, money, overdueLabel } from "@/lib/studentPaymentsRules";

const day = (value: string | null | undefined) => (value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" }) : "—");
const PAGE = 50;
const studentLink = (id: string) => `/admin/students/${id}?tab=fees`;

function useDebounced(value: string) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value.trim()), 300); return () => clearTimeout(t); }, [value]);
  return v;
}

export function InstalmentsView() {
  const [view, setView] = useState<InstalmentView>("overdue"); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [search, setSearch] = useState(""); const q = useDebounced(search); const [sort, setSort] = useState("due"); const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [offset, setOffset] = useState(0); const [data, setData] = useState<FinanceInstalments | null>(null); const [error, setError] = useState("");
  useEffect(() => { setOffset(0); }, [view, from, to, q, sort, dir]);
  useEffect(() => {
    let live = true;
    financeInstalments({ view, from: from || undefined, to: to || undefined, q: q || undefined, sort, dir, limit: PAGE, offset })
      .then((d) => { if (live) { setData(d); setError(""); } }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "Instalments could not be loaded."); });
    return () => { live = false; };
  }, [view, from, to, q, sort, dir, offset]);
  const s = data?.summary;
  const head = (key: string, label: string, right = false) => <th className={`py-2 pr-3 ${right ? "text-right" : ""}`}>
    <button type="button" className="font-semibold uppercase hover:underline" onClick={() => { if (sort === key) setDir(dir === "asc" ? "desc" : "asc"); else { setSort(key); setDir("asc"); } }}>
      {label}{sort === key ? (dir === "asc" ? " ▲" : " ▼") : ""}</button></th>;
  return <div className="space-y-4" data-testid="finance-instalments">
    <div className="grid gap-3 sm:grid-cols-2">
      <button type="button" onClick={() => setView("overdue")} className={`rounded-lg border p-4 text-left ${view === "overdue" ? "border-red-400 bg-red-50" : "border-background-300 bg-background-50"}`}>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Overdue</p>
        <p className="mt-1 text-2xl font-bold">{s ? money(s.overdueCents) : "…"}</p><p className="text-xs text-foreground-600">{s ? `${s.overdueCount} instalment${s.overdueCount === 1 ? "" : "s"}` : ""}</p></button>
      <button type="button" onClick={() => setView("due_week")} className={`rounded-lg border p-4 text-left ${view === "due_week" ? "border-amber-400 bg-amber-50" : "border-background-300 bg-background-50"}`}>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Due this week</p>
        <p className="mt-1 text-2xl font-bold">{s ? money(s.dueWeekCents) : "…"}</p><p className="text-xs text-foreground-600">{s ? `${s.dueWeekCount} instalment${s.dueWeekCount === 1 ? "" : "s"}, Monday to Sunday` : ""}</p></button>
    </div>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Show"><Select value={view} onChange={(e) => setView(e.target.value as InstalmentView)} data-testid="finance-instalments-view">
        <option value="overdue">Overdue</option><option value="due_week">Due this week</option><option value="unpaid">All unpaid</option><option value="paid">Paid</option>
        <option value="on_hold">On hold</option><option value="all">All</option></Select></Field>
      <Field label="Due from"><TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label="Due to"><TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      <Field label="Search"><TextInput value={search} placeholder="Student, ID or invoice" onChange={(e) => setSearch(e.target.value)} /></Field>
    </div>
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {!data ? <LoadingState label="Loading instalments…" /> : data.rows.length === 0 ? <p className="rounded-lg border border-background-300 p-4 text-sm text-foreground-600">No instalments match.</p>
      : <div className="overflow-x-auto rounded-lg border border-background-300"><table className="w-full text-sm">
        <thead className="bg-background-100 text-left text-xs text-foreground-600"><tr>{head("student", "Student")}<th className="pr-3">Course</th><th className="pr-3">#</th>
          {head("due", "Due")}{head("amount", "Amount", true)}{head("balance", "Balance", true)}{head("status", "Status")}{head("invoice", "Invoice")}</tr></thead>
        <tbody>{data.rows.map((r) => { const st = INSTALMENT_STATUS[r.status]; return <tr key={r.instalmentId} className="border-t border-background-200">
          <td className="py-2 pr-3"><Link className="font-semibold text-primary-700 hover:underline" to={studentLink(r.studentId)}>{r.studentName}</Link>
            {r.studentNumber ? <span className="block text-xs text-foreground-500">{r.studentNumber}</span> : null}</td>
          <td className="pr-3">{r.courseCode ?? "—"}</td><td className="pr-3">{r.kind === "charge" ? r.label : r.n}</td><td className="pr-3">{day(r.dueDate)}</td>
          <td className="pr-3 text-right">{money(r.amountCents)}</td><td className="pr-3 text-right">{r.balanceCents ? money(r.balanceCents) : "—"}</td>
          {/* // rule-policy: technical overdue-part-paid OVERDUE-PART-PAID (client 2026-12-14): a display label only (overdue with any amount paid); no configurable value. */}
          <td className="pr-3"><Badge tone={st?.tone ?? "muted"}>{overdueLabel(r.status, st?.label ?? r.status, r.paidCents)}</Badge></td><td className="pr-3 font-mono text-xs">{r.invoiceNumber ?? "—"}</td>
        </tr>; })}</tbody></table></div>}
    {data && data.total > PAGE ? <div className="flex items-center justify-between text-sm">
      <span>{offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total}</span>
      <span className="flex gap-3"><button type="button" disabled={offset === 0} className="font-semibold text-primary-700 disabled:opacity-40" onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</button>
        <button type="button" disabled={offset + PAGE >= data.total} className="font-semibold text-primary-700 disabled:opacity-40" onClick={() => setOffset(offset + PAGE)}>Next</button></span>
    </div> : null}
  </div>;
}

export function BalancesView() {
  const [search, setSearch] = useState(""); const q = useDebounced(search); const [sort, setSort] = useState("balance");
  // PAYMENT-PLAN-CONFIRM (owner 2026-12-17): "Plans to confirm" lists the students whose plan, made at induction, waits for the Admin's Confirm plan.
  const [show, setShow] = useState<"" | "to_confirm">("");
  const [rows, setRows] = useState<StudentBalanceRow[] | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    financeBalances({ q: q || undefined, sort, filter: show || undefined }).then((d) => { if (live) { setRows(d ?? []); setError(""); } }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "Balances could not be loaded."); });
    return () => { live = false; };
  }, [q, sort, show]);
  return <div className="space-y-4" data-testid="finance-balances">
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Search"><TextInput value={search} placeholder="Student or ID" onChange={(e) => setSearch(e.target.value)} /></Field>
      <Field label="Sort by"><Select value={sort} onChange={(e) => setSort(e.target.value)}><option value="balance">Balance (highest first)</option><option value="overdue">Overdue (highest first)</option>
        <option value="student">Student</option><option value="next_due">Next due</option></Select></Field>
      <Field label="Show"><Select value={show} onChange={(e) => setShow(e.target.value as "" | "to_confirm")} data-testid="balances-show">
        <option value="">All students</option><option value="to_confirm">Plans to confirm</option></Select></Field>
    </div>
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {!rows ? <LoadingState label="Loading balances…" /> : rows.length === 0 ? <p className="rounded-lg border border-background-300 p-4 text-sm text-foreground-600">{show ? "No plans waiting for confirmation." : "No student payment plans yet."}</p>
      : <div className="overflow-x-auto rounded-lg border border-background-300"><table className="w-full text-sm">
        <thead className="bg-background-100 text-left text-xs uppercase text-foreground-600"><tr><th className="py-2 pr-3">Student</th><th className="pr-3 text-right">Total payable</th>
          <th className="pr-3 text-right">Paid</th><th className="pr-3 text-right">Balance</th><th className="pr-3 text-right">Overdue</th><th className="pr-3">Next due</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.studentId} className="border-t border-background-200">
          <td className="py-2 pr-3"><Link className="font-semibold text-primary-700 hover:underline" to={studentLink(r.studentId)}>{r.studentName}</Link>
            <span className="block text-xs text-foreground-500">{[r.studentNumber, r.plans > 1 ? `${r.plans} plans` : ""].filter(Boolean).join(" · ")}</span>
            {r.plansToConfirm ? <Badge tone="warn">Plan to confirm</Badge> : null}</td>
          <td className="pr-3 text-right">{money(r.totalPayableCents)}</td><td className="pr-3 text-right">{money(r.paidCents)}</td>
          <td className="pr-3 text-right font-semibold">{money(r.balanceCents)}</td><td className={`pr-3 text-right ${r.overdueCents ? "font-semibold text-red-700" : ""}`}>{r.overdueCents ? money(r.overdueCents) : "—"}</td>
          <td className="pr-3">{day(r.nextDue)}</td></tr>)}</tbody></table></div>}
  </div>;
}
