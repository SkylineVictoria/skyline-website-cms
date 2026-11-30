import { useCallback, useEffect, useMemo, useState } from "react";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { ListMessage, SearchBox } from "@/pages/admin/components/ListControls";
import { supabase } from "@/pages/admin/lib/supabase";
import { FEE_TYPES, feeTotal, lineTotal, money, rto, toCents, type FeeItem, type FeeType, type GstTreatment, type RtoCourse } from "@/pages/admin/lib/rto";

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

/** The five boxes a course price is edited with. Enrolment covers the enrolment / application fee line. */
const BOXES = [
  { key: "total", label: "Total fees" },
  { key: "enrolment", label: "Enrolment fee", types: ["enrolment", "application"] as FeeType[] },
  { key: "monthly", label: "Monthly fee", types: ["monthly"] as FeeType[] },
  { key: "discount", label: "Discount", types: ["discount"] as FeeType[] },
  { key: "administrative", label: "Administrative fee", types: ["administrative"] as FeeType[] },
] as const;
type BoxKey = (typeof BOXES)[number]["key"];

/** Sets one fee type's amount on the lines (the first line of those types, a new line when there is none, removed at 0). */
function withAmount(items: FeeItem[], types: FeeType[], cents: number): FeeItem[] {
  const index = items.findIndex(i => types.includes(i.type));
  if (cents <= 0) return index < 0 ? items : items.filter((_, k) => k !== index);
  if (index >= 0) return items.map((i, k) => (k === index ? { ...i, amountCents: cents } : i));
  return [...items, { type: types[0], label: typeLabel(types[0]), amountCents: cents }];
}

/** The tuition line is set so the total comes out at the amount typed (GST-exclusive tuition included). */
function withTotal(items: FeeItem[], cents: number): FeeItem[] | null {
  const others = items.filter(i => i.type !== "tuition");
  const wanted = cents - feeTotal(others);
  if (wanted < 0) return null;
  const tuition = items.find(i => i.type === "tuition") ?? { type: "tuition" as FeeType, label: typeLabel("tuition"), amountCents: 0 };
  // lineTotal is linear in the amount, so one proportional step finds the amount whose line total is the one wanted.
  const probe = lineTotal({ ...tuition, amountCents: wanted }) || wanted;
  const amount = Math.round(wanted * wanted / probe);
  return withAmount(items, ["tuition"], amount);
}

/** Course › Overview › Fees (owner, 2026-11-30): the course price typed in place; saved as the course's fee lines (rto_admin fees_save). */
function CoursePriceEditor({ courseId, items: saved, canEdit, onSaved }: { courseId: string; items: FeeItem[]; canEdit: boolean; onSaved: () => void }) {
  const [items, setItems] = useState<FeeItem[]>(saved);
  const [typed, setTyped] = useState<Partial<Record<BoxKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setItems(saved); setTyped({}); }, [saved]);
  const dirty = Object.keys(typed).length > 0;
  const shown = (key: BoxKey) => typed[key] ?? dollars(key === "total" ? (items.length ? feeTotal(items) : null) : sum(items, (BOXES.find(b => b.key === key && "types" in b && b.types) as { types?: FeeType[] } | undefined)?.types ?? []));

  const change = (key: BoxKey, value: string) => { setTyped(t => ({ ...t, [key]: value })); setError(""); };
  const build = (): FeeItem[] | string => {
    let next = items;
    for (const box of BOXES) {
      if (box.key === "total" || typed[box.key] === undefined) continue;
      const cents = (typed[box.key] ?? "").trim() === "" ? 0 : toCents(typed[box.key] ?? "");
      if (cents === null) return `${box.label}: enter an amount such as 250 or 250.50.`;
      next = withAmount(next, box.types, cents);
    }
    if (typed.total !== undefined) {
      const cents = typed.total.trim() === "" ? 0 : toCents(typed.total);
      if (cents === null) return "Total fees: enter an amount such as 15000.";
      const withTuition = withTotal(next, cents);
      if (!withTuition) return `Total fees cannot be less than the other fees (${money(feeTotal(next.filter(i => i.type !== "tuition")))}).`;
      next = withTuition;
    }
    return next;
  };
  const preview = dirty ? build() : items;
  const save = async () => {
    const next = build();
    if (typeof next === "string") { setError(next); return; }
    setBusy(true); setError("");
    try { await rto("fees_save", { courseId, items: next }); setTyped({}); onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : "The fees were not saved."); }
    finally { setBusy(false); }
  };

  const box = "w-28 rounded-md border bg-background-50 px-2 py-1.5 text-right text-sm tabular-nums";
  return <div>
    <div className="grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-5">
      {BOXES.map(b => <label key={b.key} className="text-xs font-medium uppercase tracking-wide text-foreground-500">{b.label}
        <span className="mt-1 flex items-center gap-1 normal-case tracking-normal">
          <span className="text-sm text-foreground-500">{b.key === "discount" ? "−$" : "$"}</span>
          <input inputMode="decimal" aria-label={b.label} disabled={!canEdit || busy} value={shown(b.key)} placeholder="0"
            onChange={e => change(b.key, e.target.value)}
            className={box + (b.key === "total" ? " border-2 border-primary-300 font-semibold" : " border-background-300") + (b.key === "discount" ? " text-green-700" : "")} />
          {b.key === "monthly" ? <span className="text-xs text-foreground-500">/ month</span> : null}
        </span>
      </label>)}
    </div>
    <p className="px-4 pb-3 text-xs text-foreground-500">Total fees = tuition and the other fees, less the discount; the monthly fee is an instalment and is not added. Typing the total sets the tuition fee.</p>
    {dirty ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary-200 bg-primary-50 px-4 py-2.5">
      <span className="text-sm text-foreground-800">{typeof preview === "string" ? <span className="font-semibold text-red-700">{preview}</span>
        : <>New total <b>{money(feeTotal(preview))}</b></>}{error ? <span className="ml-2 font-semibold text-red-700">{error}</span> : null}</span>
      <span className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => { setTyped({}); setError(""); }} className="rounded-lg border border-background-300 bg-background-50 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50">Cancel</button>
        <button type="button" disabled={busy || typeof preview === "string"} onClick={() => void save()} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save fees"}</button>
      </span>
    </div> : null}
  </div>;
}

/**
 * Courses › a course › Overview › Fees (courseId) and the all-courses list: Total fees, Enrolment fee, Monthly fee, Discount and
 * Administrative fee. Inside a course the course price is edited in place; a CoE / VoE price of its own shows under it.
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

  const shownCourses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (courses ?? []).filter(c => (!courseId || c.id === courseId) && (!q || `${c.code} ${c.name} ${c.label}`.toLowerCase().includes(q)));
  }, [courses, search, courseId]);

  // Inside a course: the course price as boxes, then any CoE / VoE price of its own.
  if (courseId) {
    if (error) return <Card><ListMessage icon="ri-error-warning-line" title="Fees did not load" text={error} action={<Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>} /></Card>;
    if (!courses) return <Card><p className="px-4 py-6 text-center text-sm text-foreground-500">Loading fees…</p></Card>;
    const list = prices.get(courseId) ?? [];
    const coursePrice = list.find(p => !p.own)?.items ?? [];
    const own = list.filter(p => p.own);
    return <Card>
      <CoursePriceEditor courseId={courseId} items={coursePrice} canEdit={canEdit} onSaved={() => void load()} />
      {own.length ? <div className="border-t border-background-200 px-4 py-3 text-sm">
        {own.map(p => <p key={p.label} className="text-foreground-700"><b>{p.label}</b>: total {money(feeTotal(p.items))}
          {[["Enrolment", sum(p.items, ["enrolment", "application"])], ["Monthly", sum(p.items, ["monthly"])], ["Discount", sum(p.items, ["discount"])], ["Administrative", sum(p.items, ["administrative"])]]
            .filter(([, v]) => v !== null).map(([l, v]) => ` · ${l} ${money(v as number)}`).join("")}</p>)}
      </div> : null}
    </Card>;
  }

  const head = "whitespace-nowrap text-right";
  return <div data-testid="course-fees-page" className="space-y-4">
    <div>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">Course fees</h1>
      <p className="text-sm text-foreground-500">Total, enrolment, monthly, discount and administrative fees of every course. Change them on the course's Overview.</p>
    </div>
    <SearchBox label="Search courses" value={search} onSearch={setSearch} placeholder="Search course code or name" />
    <Card>
      {error ? <ListMessage icon="ri-error-warning-line" title="Course fees did not load" text={error} action={<Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>} />
        : courses && shownCourses.length === 0 ? <ListMessage icon="ri-money-dollar-circle-line" title={courses.length ? "No courses match" : "No courses yet"} text={courses.length ? "Check the spelling." : "Add a course first; its fees show here."} />
        : <ResponsiveTable aria-busy={!courses}>
          <thead><tr>
            <th className="w-[30%]">Course</th>
            <th className={head}>Total fees</th><th className={head}>Enrolment fee</th><th className={head}>Monthly fee</th>
            <th className={head}>Discount</th><th className={head}>Administrative fee</th>
          </tr></thead>
          <tbody>
            {!courses ? <tr><td colSpan={6} className="py-10 text-center text-foreground-500">Loading course fees…</td></tr> : shownCourses.flatMap(c => {
              const list = prices.get(c.id) ?? [{ label: "Course price", own: false, items: [] }];
              return list.map((p, index) => <tr key={c.id + ":" + p.label} className={"align-top " + (index ? "bg-background-100/50" : "")} data-testid="course-fee-row">
                <td>{index === 0 ? <>
                  <span className="font-medium text-foreground-900">{c.code} {c.name}</span>
                  {!c.isActive ? <Badge>Inactive</Badge> : null}
                </> : <span className="pl-3 text-xs font-medium text-foreground-600">↳ {p.label}</span>}</td>
                <td className="whitespace-nowrap text-right font-semibold tabular-nums">{p.items.length ? money(feeTotal(p.items)) : <span className="font-normal text-foreground-400">Not set</span>}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["enrolment", "application"]))}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["monthly"]))}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["discount"]), true)}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["administrative"]))}</td>
              </tr>);
            })}
          </tbody>
        </ResponsiveTable>}
    </Card>
  </div>;
}
