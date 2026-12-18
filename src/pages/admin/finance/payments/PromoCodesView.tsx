// OFFER-TUITION (owner 2026-12-14): Finance › Payments › Promo codes: each code has one amount off the tuition, set by the CEO or a user
// the CEO allowed ("Scholarships & promo codes"); staff apply it on the offer letter as it is (a bigger amount goes to the CEO). Optional
// course, dates and maximum uses; a use is counted when the offer is sent. A code opens in a drawer over the list (?open=<id> | new).
// rule-policy: technical offer-tuition 2026-12-14 owner (OFFER-TUITION): the promo code list and form; every rule is checked by tuition_promo_admin.
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { dollarsToCents, promoCodes, savePromoCode, type PromoCode } from "@/lib/offerTuition";
import { money } from "@/components/finance/staff/format";
import { day, useLoad, useOpenItem } from "./model";
import { Empty, ErrorBox, Table, rowClass } from "./shared";
import DatePicker from "@/components/ui/DatePicker";

interface CourseOption { id: string; code: string | null; name: string | null }

export default function PromoCodesView() {
  const [open, setOpen] = useOpenItem();
  const list = useLoad(() => promoCodes(), []);
  useDataChanged(() => void list.reload());
  const [courses, setCourses] = useState<CourseOption[]>([]);
  useEffect(() => { void supabase.from("cms_courses").select("id, code, name").order("code").then((r) => setCourses((r.data ?? []) as CourseOption[])); }, []);
  const canEdit = Boolean(list.data?.canEdit);
  const editing = open === "new" ? null : list.data?.codes.find((c) => c.id === open) ?? null;
  return <div className="space-y-4" data-testid="finance-promo-codes">
    <p className="text-sm text-foreground-600">A promo code takes its amount off the tuition on an offer letter. Staff apply it as it is (no approval); a bigger amount goes to the CEO.
      A use is counted when the offer is sent.</p>
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex-1" />
      <Button icon="ri-add-line" disabled={!canEdit} title={!canEdit ? "Only the CEO, or a user the CEO allowed (Scholarships & promo codes), makes promo codes" : undefined}
        onClick={() => setOpen("new")} data-testid="promo-new">New promo code</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading promo codes" />) : !list.data.codes.length ? <Empty text="No promo codes yet." />
      : <Table testId="promo-table" min="min-w-[760px]" head={["Code", "Name", "Amount", "Course", "Valid", "Uses", "Status"]}>
        {list.data.codes.map((c) => <tr key={c.id} className={rowClass} onClick={() => setOpen(c.id)} data-testid="promo-row">
          <td className="px-3 py-2 font-mono">{c.code}</td><td className="px-3">{c.name}</td><td className="px-3 text-right whitespace-nowrap">{money(c.amountCents)}</td>
          <td className="px-3">{c.courseCode ?? "Any course"}</td>
          <td className="px-3 whitespace-nowrap">{c.validFrom || c.validTo ? `${c.validFrom ? day(c.validFrom) : "…"} – ${c.validTo ? day(c.validTo) : "…"}` : "Always"}</td>
          <td className="px-3">{c.uses}{c.maxUses ? ` of ${c.maxUses}` : ""}</td>
          <td className="px-3">{c.active ? "Active" : "Inactive"}</td></tr>)}
      </Table>}
    {open ? <Drawer title={editing ? `Promo code ${editing.code}` : "New promo code"} onClose={() => setOpen(null)} testId="promo-drawer">
      <PromoForm key={open} code={editing} courses={courses} canEdit={canEdit} onSaved={(r) => { list.setData(r); setOpen(null); }} />
    </Drawer> : null}
  </div>;
}

function PromoForm({ code, courses, canEdit, onSaved }: { code: PromoCode | null; courses: CourseOption[]; canEdit: boolean;
  onSaved: (r: { canEdit: boolean; codes: PromoCode[] }) => void }) {
  const [f, setF] = useState({ code: code?.code ?? "", name: code?.name ?? "", amount: code ? String(code.amountCents / 100) : "", courseId: code?.courseId ?? "",
    validFrom: code?.validFrom ?? "", validTo: code?.validTo ?? "", maxUses: code?.maxUses ? String(code.maxUses) : "", active: code?.active ?? true });
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const cents = dollarsToCents(f.amount);
  const block = !canEdit ? "Only the CEO, or a user the CEO allowed, changes promo codes." : !f.code.trim() ? "Enter the code." : !f.name.trim() ? "Enter the scholarship name."
    : !cents ? "Enter the amount off the tuition." : null;
  const save = async () => {
    setBusy(true); setError("");
    try {
      onSaved(await savePromoCode({ id: code?.id, code: f.code.trim(), name: f.name.trim(), amountCents: cents ?? 0, courseId: f.courseId || null, validFrom: f.validFrom || null,
        validTo: f.validTo || null, maxUses: f.maxUses ? Number(f.maxUses) : null, active: f.active }));
    } catch (e) { setError(e instanceof Error ? e.message : "The promo code could not be saved."); setBusy(false); }
  };
  const input = "w-full rounded-lg border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  return <div className="space-y-3 py-4" data-testid="promo-form">
    <Field label="Code" required><input className={`${input} font-mono`} value={f.code} disabled={!canEdit} onChange={(e) => set("code", e.target.value.toUpperCase())} data-testid="promo-code" /></Field>
    <Field label="Scholarship name (printed on the offer)" required><input className={input} value={f.name} disabled={!canEdit} onChange={(e) => set("name", e.target.value)} data-testid="promo-name" /></Field>
    <Field label="Amount off the tuition ($)" required><input className={input} inputMode="decimal" value={f.amount} disabled={!canEdit} onChange={(e) => set("amount", e.target.value)} data-testid="promo-amount" /></Field>
    <Field label="Course (optional)"><Select value={f.courseId} disabled={!canEdit} onChange={(e) => set("courseId", e.target.value)} data-testid="promo-course">
      <option value="">Any course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.code ?? c.id} {c.name ?? ""}</option>)}</Select></Field>
    <div className="grid grid-cols-2 gap-3">
      <Field label="Valid from (optional)"><DatePicker type="date" className={input} value={f.validFrom} disabled={!canEdit} onChange={(e) => set("validFrom", e.target.value)} /></Field>
      <Field label="Valid to (optional)"><DatePicker type="date" className={input} value={f.validTo} disabled={!canEdit} onChange={(e) => set("validTo", e.target.value)} /></Field>
    </div>
    <Field label="Maximum uses (optional)"><input className={input} inputMode="numeric" value={f.maxUses} disabled={!canEdit} onChange={(e) => set("maxUses", e.target.value.replace(/\D/g, ""))} /></Field>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} disabled={!canEdit} onChange={(e) => set("active", e.target.checked)} data-testid="promo-active" />Active</label>
    {code ? <p className="text-xs text-foreground-500">Used {code.uses} time{code.uses === 1 ? "" : "s"}. Last changed by {code.updatedBy ?? "—"}.</p> : null}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <Button onClick={() => void save()} disabled={Boolean(block) || busy} title={block ?? undefined} data-testid="promo-save">{busy ? "Saving…" : "Save"}</Button>
  </div>;
}
