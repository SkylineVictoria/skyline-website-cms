// SCHOLARSHIPS (client 2026-12-10): Finance › Payments › Scholarships: every scholarship on a payment plan with its status; a row opens the
// scholarship in a drawer over the list (?open=<id>), the same panel as on Student › Fees & payments. Added from the student's Fees & payments.
// rule-policy: technical scholarships 2026-12-10 client (SCHOLARSHIPS): the scholarships list; every rule is checked by payment_scholarship_admin.
import { useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { SCHOLARSHIP_STATUS, listScholarships, minus } from "@/lib/scholarships";
import { canFrom, money } from "@/components/finance/staff/format";
import { ScholarshipById, ScholarshipPill } from "@/components/finance/staff/Scholarships";
import { day, useLoad, useOpenItem, type RoleState } from "./model";
import { Empty, ErrorBox, StudentLink, Table, rowClass } from "./shared";

export default function ScholarshipsView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [status, setStatus] = useState("");
  const list = useLoad(() => listScholarships(status), [status]);
  const can = useMemo(() => canFrom(roles.roles), [roles.roles]);
  return <div className="space-y-4" data-testid="finance-scholarships">
    <p className="text-sm text-foreground-600">Scholarships reduce a student's unpaid tuition on their payment plan. They are added on the student's Fees &amp; payments, approved by the RTO Manager and then the CEO, and applied when the CEO approves: unpaid instalments are reduced or waived, invoiced ones get a credit note, and the student is emailed the scholarship letter.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)} data-testid="scholarships-status">
        <option value="">All</option>{Object.entries(SCHOLARSHIP_STATUS).map(([v, s]) => <option key={v} value={v}>{s.label}</option>)}</Select></Field>
      <span className="flex-1" />
      <Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading scholarships" />) : !list.data.length ? <Empty text="No scholarships." />
      : <Table testId="scholarships-table" head={["Asked on", "Student", "Course", "Scholarship", "Amount", "Total payable", "Status"]}>
        {list.data.map((s) => <tr key={s.id} className={rowClass} onClick={() => setOpen(s.id)} data-testid="scholarship-list-row">
          <td className="px-3 py-2 whitespace-nowrap">{day(s.submittedAt ?? s.createdAt)}</td>
          <td className="px-3"><StudentLink id={s.studentId} name={s.studentName} number={s.studentNumber} /></td><td className="px-3">{s.courseCode ?? "—"}</td>
          <td className="px-3">{s.name}<span className="block text-xs text-foreground-500">{s.typeLabel}</span></td>
          <td className="px-3 text-right whitespace-nowrap">{minus(s.amountCents)}{s.basis === "percent" && s.percent != null ? <span className="block text-xs text-foreground-500">{s.percent}%</span> : null}</td>
          <td className="px-3 whitespace-nowrap">{money(s.totalBeforeCents)} → {money(s.totalAfterCents)}</td>
          <td className="px-3"><ScholarshipPill status={s.status} /></td></tr>)}
      </Table>}
    {open ? <Drawer title="Scholarship" onClose={() => setOpen(null)} testId="scholarship-drawer">
      <div className="py-4"><ScholarshipById key={open} id={open} can={can} onChanged={() => void list.reload()} /></div></Drawer> : null}
  </div>;
}
