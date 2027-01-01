import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { ListMessage, SearchBox } from "@/pages/admin/components/ListControls";
import { supabase } from "@/pages/admin/lib/supabase";
import { DEFAULT_FEE_CENTS, FEE_TYPES, feeTotal, money, rto, toCents, type FeeItem, type FeeType, type GstTreatment, type RtoCourse } from "@/pages/admin/lib/rto";

/** One price of a course: the course price, or the CoE / VoE price when that study load has its own. */
interface Price { label: string; own: boolean; items: FeeItem[] }
interface FeeRow { course_id: string; intake_id: string | null; item_type: FeeType; label: string; amount_cents: number; included_in_total: boolean | null; refundable: boolean | null; gst_treatment: GstTreatment }

const sum = (items: FeeItem[], types: FeeType[]) => {
  const lines = items.filter(i => types.includes(i.type));
  return lines.length ? lines.reduce((total, i) => total + (Number(i.amountCents) || 0), 0) : null;
};
const cell = (cents: number | null, discount = false) => cents === null
  ? <span className="text-foreground-400">—</span>
  : <span className={discount ? "text-green-700" : ""}>{discount ? "−" : ""}{money(cents)}</span>;
const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2).replace(/\.00$/, "") : "");
const typeLabel = (type: FeeType) => FEE_TYPES.find(t => t.id === type)?.label ?? type;

/** The boxes a course price is edited with (owner, 2026-11-30): the tuition fee, and the non-tuition fees (application, registration,
 *  material). Application covers the application / enrolment fee line. Other lines (deposit, OSHC, …) are kept as they are. */
const BOXES = [
  { key: "tuition", label: "Tuition fee", types: ["tuition"] as FeeType[], group: "tuition" },
  { key: "application", label: "Application fee", types: ["application", "enrolment"] as FeeType[], group: "non" },
  { key: "registration", label: "Registration fee", types: ["registration"] as FeeType[], group: "non" },
  { key: "material", label: "Material fee", types: ["material"] as FeeType[], group: "non" },
] as const;
type BoxKey = (typeof BOXES)[number]["key"];
const NON_TUITION: FeeType[] = ["application", "enrolment", "registration", "material"];

/** Sets one fee type's amount on the lines (the first line of those types, a new line when there is none, removed at 0). */
function withAmount(items: FeeItem[], types: FeeType[], cents: number): FeeItem[] {
  const index = items.findIndex(i => types.includes(i.type));
  if (cents <= 0) return index < 0 ? items : items.filter((_, k) => k !== index);
  if (index >= 0) return items.map((i, k) => (k === index ? { ...i, amountCents: cents } : i));
  return [...items, { type: types[0], label: typeLabel(types[0]), amountCents: cents }];
}

/** What a course without a tuition line shows (owner 2026-12-10, FEES-SAFETY). */
export const NO_TUITION_WARNING = "No tuition fee set: offer letters and payment plans will show $0";

/** Course › Overview › Fees (owner, 2026-11-30): tuition and non-tuition fees typed in place; saved as the course's fee lines (rto_admin fees_save). */
function CoursePriceEditor({ courseId, items: saved, canEdit, onSaved }: { courseId: string; items: FeeItem[]; canEdit: boolean; onSaved: () => void }) {
  const [items, setItems] = useState<FeeItem[]>(saved);
  const [typed, setTyped] = useState<Partial<Record<BoxKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedOk, setSavedOk] = useState(false);
  // FEES-SAVE-AS-TYPED (owner 2026-12-13: "remove save fees", replaces the Save fees button of FEES-SAFETY 2026-12-10): a typed fee is
  // saved on its own shortly after typing stops, when it is a valid amount (every save is still logged: rto_admin fees_save ->
  // course_fees_saved). A course without fees is offered the suggested non-tuition fees (Business rule finance.course_fee_suggestions).
  // A box typed in again while a save runs keeps what was typed.
  useEffect(() => {
    setItems(saved);
    setTyped(t => Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== dollars(sum(saved, BOXES.find(b => b.key === k)?.types ?? [])))));
  }, [saved]);
  const dirty = Object.keys(typed).length > 0;
  const shown = (key: BoxKey) => typed[key] ?? dollars(sum(items, BOXES.find(b => b.key === key)?.types ?? []));
  const change = (key: BoxKey, value: string) => { setSavedOk(false); setTyped(t => ({ ...t, [key]: value })); setError(""); };
  // rule-policy: technical fees-safety FEES-SAFETY (owner 2026-12-10): the suggested fees come from Business rule finance.course_fee_suggestions and are only offered, never saved on their own; no configurable value.
  const suggestion = BOXES.filter(b => b.group === "non").map(b => ({ key: b.key, label: b.label, cents: DEFAULT_FEE_CENTS[b.key] ?? 0 }));
  const useSuggestion = () => { setSavedOk(false); setError(""); setTyped(t => ({ ...Object.fromEntries(suggestion.map(x => [x.key, dollars(x.cents) || "0"])), ...t })); };

  const build = (): FeeItem[] | string => {
    let next = items;
    for (const box of BOXES) {
      if (typed[box.key] === undefined) continue;
      const cents = (typed[box.key] ?? "").trim() === "" ? 0 : toCents(typed[box.key] ?? "");
      if (cents === null) return `${box.label}: enter an amount such as 250 or 250.50.`;
      next = withAmount(next, box.types, cents);
    }
    return next;
  };
  const preview = dirty ? build() : items;
  const now = typeof preview === "string" ? items : preview;
  const tuition = sum(now, ["tuition"]) ?? 0;
  const nonTuition = sum(now, NON_TUITION) ?? 0;
  const save = async () => {
    if (typeof build() === "string") { setError(build() as string); return; }
    const sent = typed;
    setBusy(true); setError("");
    try {
      // the typed boxes go onto the lines as saved now (read again), never onto an older copy on screen: lines saved elsewhere meanwhile stay
      const fresh = await supabase.from("course_fee_items").select("item_type,label,amount_cents,included_in_total,refundable,gst_treatment").eq("course_id", courseId).is("intake_id", null).order("sort");
      if (fresh.error) throw new Error(fresh.error.message);
      let next: FeeItem[] = ((fresh.data ?? []) as Omit<FeeRow, "course_id" | "intake_id">[]).map(r => ({ type: r.item_type, label: r.label, amountCents: Number(r.amount_cents) || 0, includedInTotal: r.included_in_total ?? undefined, refundable: r.refundable ?? undefined, gstTreatment: r.gst_treatment }));
      for (const box of BOXES) {
        if (sent[box.key] === undefined) continue;
        next = withAmount(next, box.types, (sent[box.key] ?? "").trim() === "" ? 0 : (toCents(sent[box.key] ?? "") ?? 0));
      }
      await rto("fees_save", { courseId, items: next });
      setItems(next);
      setTyped(t => Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== sent[k as BoxKey])));
      setSavedOk(true);
      onSaved();
    }
    catch (e) { setError(e instanceof Error ? e.message : "The fees were not saved."); }
    finally { setBusy(false); }
  };
  const valid = typeof preview !== "string";
  // rule-policy: technical fees-save-as-typed 2026-12-13 owner (FEES-SAVE-AS-TYPED): the save waits for typing to stop; no configurable value.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!dirty || !valid || busy || !canEdit) return;
    const t = window.setTimeout(() => void saveRef.current(), 800);
    return () => window.clearTimeout(t);
  }, [typed, dirty, valid, busy, canEdit]);
  // Next, Back or Close pressed straight after typing: what was typed is saved now, not thrown away with the waiting timer.
  const waiting = useRef(false);
  waiting.current = dirty && valid && canEdit;
  useEffect(() => () => { if (waiting.current) void saveRef.current(); }, []);
  const savedTuition = sum(saved, ["tuition"]) ?? 0;

  const input = (key: BoxKey, label: string, main = false) => <label key={key} className="text-xs font-medium uppercase tracking-wide text-foreground-500">{label}
    <span className="mt-1 flex items-center gap-1 normal-case tracking-normal">
      <span className="text-sm font-semibold text-foreground-700">$</span>
      <input inputMode="decimal" aria-label={label} disabled={!canEdit} value={shown(key)} placeholder="0" onChange={e => change(key, e.target.value)}
        className={"w-28 rounded-md bg-white px-2 py-1.5 text-right text-sm tabular-nums text-foreground-950 placeholder:text-foreground-500 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200 disabled:bg-background-100 " + (main ? "border-2 border-primary-300 font-semibold" : "border-2 border-background-300 font-semibold")} />
    </span>
  </label>;
  return <div>
    {savedTuition <= 0 ? <p role="alert" data-testid="fees-no-tuition" className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
      <i className="ri-error-warning-line mt-0.5" aria-hidden="true" />{NO_TUITION_WARNING}</p> : null}
    {canEdit && !saved.length && suggestion.some(x => x.cents > 0) ? <div data-testid="fees-suggestion" className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-primary-300 bg-primary-50/60 px-3 py-2 text-sm text-foreground-700">
      <span>Suggested non-tuition fees (not saved): {suggestion.map(x => `${x.label} ${money(x.cents)}`).join(" · ")}</span>
      <Button variant="outline" size="sm" onClick={useSuggestion} disabled={busy}>Use suggested fees</Button>
    </div> : null}
    <div className="grid gap-4 p-4 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
      <div className="rounded-lg border border-background-200 p-3">
        <p className="mb-2 text-sm font-semibold text-foreground-900">Tuition</p>
        {input("tuition", "Tuition fee", true)}
      </div>
      <div className="rounded-lg border border-background-200 p-3">
        <p className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold text-foreground-900">Non-tuition fees
          <span className="text-xs font-normal text-foreground-600">Subtotal <b className="tabular-nums text-foreground-900">{money(nonTuition)}</b></span></p>
        <div className="flex flex-wrap gap-4">{BOXES.filter(b => b.group === "non").map(b => input(b.key, b.label))}</div>
      </div>
      <div className="flex flex-col justify-center rounded-lg bg-primary-50 px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-primary-800">Total fees</p>
        <p className="font-heading text-2xl font-bold tabular-nums text-foreground-950">{money(feeTotal(now))}</p>
      </div>
    </div>
    <p className="px-4 pb-3 text-xs text-foreground-500">Total fees = tuition fee + non-tuition fees. Agency (agent) commission is paid on the tuition fee only{tuition ? ` (${money(tuition)})` : ""}; non-tuition fees earn no commission.</p>
    {canEdit ? <div className="flex flex-wrap items-center justify-between gap-2 border-t border-background-200 px-4 py-2 text-xs">
      <p className="flex items-center gap-1.5" aria-live="polite" data-testid="fees-save-state">
        {typeof preview === "string" ? <span className="font-semibold text-red-700"><i className="ri-error-warning-line mr-1" aria-hidden="true" />{preview}</span>
          : error ? <span className="font-semibold text-red-700"><i className="ri-error-warning-line mr-1" aria-hidden="true" />{error}</span>
          : busy ? <span className="text-foreground-500"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Saving…</span>
          : dirty ? <span className="text-foreground-500"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Saving…</span>
          : savedOk ? <span className="text-green-700"><i className="ri-check-line mr-1" aria-hidden="true" />Saved</span> : null}
      </p>
      <span className="text-foreground-500">Fees save as you type.</span>
    </div> : null}
  </div>;
}

/**
 * Courses › a course › Overview › Fees (courseId) and the all-courses list: Tuition fee, Non-tuition fees (application, registration,
 * material) and Total fees. Inside a course the course price is edited in place; a CoE / VoE price of its own shows under it.
 */
export default function CourseFeesPage({ courseId }: { courseId?: string } = {}) {
  const [courses, setCourses] = useState<RtoCourse[] | null>(null);
  const [prices, setPrices] = useState<Map<string, Price[]>>(new Map());
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => { rto<{ rtoManager: boolean }>("me").then(m => setCanEdit(m.rtoManager)).catch(() => undefined); }, []);

  const load = useCallback(async () => {
    try {
      let feeQuery = supabase.from("course_fee_items").select("course_id,intake_id,item_type,label,amount_cents,included_in_total,refundable,gst_treatment").order("sort");
      if (courseId) feeQuery = feeQuery.eq("course_id", courseId);
      const [list, fees] = await Promise.all([rto<RtoCourse[]>("course_list"), feeQuery]);
      if (fees.error) throw new Error(fees.error.message);
      const rows = (fees.data ?? []) as FeeRow[];
      // A CoE / VoE price is kept on the study load's ongoing group; read only its load to label it.
      const groupIds = [...new Set(rows.map(r => r.intake_id).filter((id): id is string => !!id))];
      const loads = new Map<string, string>();
      if (groupIds.length) {
        const { data } = await supabase.from("course_intakes").select("id,study_load").in("id", groupIds);
        for (const g of (data ?? []) as { id: string; study_load: string | null }[]) loads.set(g.id, g.study_load ?? "");
      }
      const byCourse = new Map<string, Map<string, Price>>();
      for (const r of rows) {
        const key = r.intake_id ?? "";
        const course = byCourse.get(r.course_id) ?? new Map<string, Price>();
        const load = r.intake_id ? (loads.get(r.intake_id) ?? "").toUpperCase() : "";
        const price = course.get(key) ?? { label: r.intake_id ? `${load || "Other"} price` : "Course price", own: !!r.intake_id, items: [] };
        price.items.push({ type: r.item_type, label: r.label, amountCents: Number(r.amount_cents) || 0, includedInTotal: r.included_in_total ?? undefined, refundable: r.refundable ?? undefined, gstTreatment: r.gst_treatment });
        course.set(key, price); byCourse.set(r.course_id, course);
      }
      setPrices(new Map([...byCourse].map(([id, m]) => [id, [...m.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0)).map(([, p]) => p)])));
      setCourses(list); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Course fees did not load."); setCourses([]); }
  }, [courseId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const shownCourses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (courses ?? []).filter(c => (!courseId || c.id === courseId) && (!q || `${c.code} ${c.name} ${c.label}`.toLowerCase().includes(q)));
  }, [courses, search, courseId]);

  // Inside a course: the course price as boxes, then any CoE / VoE price of its own.
  if (courseId) {
    if (error) return <Card><ListMessage icon="ri-error-warning-line" title="Fees did not load" text={error} action={<Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>} /></Card>;
    if (!courses) return <Card><LoadingState variant="panel" label="Loading fees" className="p-4" /></Card>;
    const list = prices.get(courseId) ?? [];
    const coursePrice = list.find(p => !p.own)?.items ?? [];
    const own = list.filter(p => p.own);
    return <Card>
      <CoursePriceEditor courseId={courseId} items={coursePrice} canEdit={canEdit} onSaved={() => void load()} />
      {own.length ? <div className="border-t border-background-200 px-4 py-3 text-sm">
        {own.map(p => <p key={p.label} className="text-foreground-700"><b>{p.label}</b>: total {money(feeTotal(p.items))}
          {[["Tuition", sum(p.items, ["tuition"])], ["Non-tuition", sum(p.items, NON_TUITION)]]
            .filter(([, v]) => v !== null).map(([l, v]) => ` · ${l} ${money(v as number)}`).join("")}</p>)}
      </div> : null}
    </Card>;
  }

  const head = "whitespace-nowrap text-right";
  return <div data-testid="course-fees-page" className="space-y-4">
    <div>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">Course fees</h1>
      <p className="text-sm text-foreground-500">Tuition, non-tuition and total fees of every course. Change them on the course's Overview.</p>
    </div>
    <SearchBox label="Search courses" value={search} onSearch={setSearch} placeholder="Search course code or name" />
    <Card>
      {error ? <ListMessage icon="ri-error-warning-line" title="Course fees did not load" text={error} action={<Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>} />
        : courses && shownCourses.length === 0 ? <ListMessage icon="ri-money-dollar-circle-line" title={courses.length ? "No courses match" : "No courses yet"} text={courses.length ? "Check the spelling." : "Add a course first; its fees show here."} />
        : <ResponsiveTable aria-busy={!courses}>
          <thead><tr>
            <th className="w-[30%]">Course</th>
            <th className={head}>Tuition fee</th><th className={head}>Non-tuition fees</th><th className={head}>Total fees</th>
          </tr></thead>
          <tbody>
            {!courses ? <tr><td colSpan={4} className="p-4"><LoadingState variant="table" columns={4} label="Loading course fees" /></td></tr> : shownCourses.flatMap(c => {
              const list = prices.get(c.id) ?? [{ label: "Course price", own: false, items: [] }];
              return list.map((p, index) => <tr key={c.id + ":" + p.label} className={"align-top " + (index ? "bg-background-100/50" : "")} data-testid="course-fee-row">
                <td>{index === 0 ? <>
                  <span className="font-medium text-foreground-900">{c.code} {c.name}</span>
                  {!c.isActive ? <Badge>Inactive</Badge> : null}
                  {!(sum(p.items, ["tuition"]) ?? 0) ? <span className="ml-1"><Badge tone="warn">No tuition fee set</Badge></span> : null}
                </> : <span className="pl-3 text-xs font-medium text-foreground-600">↳ {p.label}</span>}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["tuition"]))}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, NON_TUITION))}</td>
                <td className="whitespace-nowrap text-right font-semibold tabular-nums">{p.items.length ? money(feeTotal(p.items)) : <span className="font-normal text-foreground-400">Not set</span>}</td>
              </tr>);
            })}
          </tbody>
        </ResponsiveTable>}
    </Card>
  </div>;
}
