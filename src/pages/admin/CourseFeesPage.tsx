import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { ListMessage, SearchBox } from "@/pages/admin/components/ListControls";
import { supabase } from "@/pages/admin/lib/supabase";
import { feeTotal, money, rto, stepPath, type FeeItem, type FeeType, type GstTreatment, type RtoCourse } from "@/pages/admin/lib/rto";

/** One price of a course: the course price, or the CoE / VoE price when that study load has its own. */
interface Price { label: string; items: FeeItem[] }
interface FeeRow { course_id: string; intake_id: string | null; item_type: FeeType; label: string; amount_cents: number; included_in_total: boolean | null; refundable: boolean | null; gst_treatment: GstTreatment }

const sum = (items: FeeItem[], types: FeeType[]) => {
  const lines = items.filter(i => types.includes(i.type));
  return lines.length ? lines.reduce((total, i) => total + (Number(i.amountCents) || 0), 0) : null;
};
const cell = (cents: number | null, discount = false) => cents === null
  ? <span className="text-foreground-400">—</span>
  : <span className={discount ? "text-green-700" : ""}>{discount ? "−" : ""}{money(cents)}</span>;

/**
 * Courses & Units › Course fees (owner, 2026-11-30: "fees should talk about only fees"): every course with its Total fees, Enrolment fee,
 * Monthly fee, Discount and Administrative fee; a CoE / VoE price of its own shows under the course. Fees are edited on the course's
 * Fees step.
 */
export default function CourseFeesPage({ courseId }: { courseId?: string } = {}) {
  const [courses, setCourses] = useState<RtoCourse[] | null>(null);
  const [prices, setPrices] = useState<Map<string, Price[]>>(new Map());
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      const [list, fees] = await Promise.all([
        rto<RtoCourse[]>("course_list"),
        supabase.from("course_fee_items").select("course_id,intake_id,item_type,label,amount_cents,included_in_total,refundable,gst_treatment").order("sort"),
      ]);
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
        const price = course.get(key) ?? { label: r.intake_id ? `${load || "Other"} price` : "Course price", items: [] };
        price.items.push({ type: r.item_type, label: r.label, amountCents: Number(r.amount_cents) || 0, includedInTotal: r.included_in_total ?? undefined, refundable: r.refundable ?? undefined, gstTreatment: r.gst_treatment });
        course.set(key, price); byCourse.set(r.course_id, course);
      }
      setPrices(new Map([...byCourse].map(([id, m]) => [id, [...m.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0)).map(([, p]) => p)])));
      setCourses(list); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Course fees did not load."); setCourses([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (courses ?? []).filter(c => (!courseId || c.id === courseId) && (!q || `${c.code} ${c.name} ${c.label}`.toLowerCase().includes(q)));
  }, [courses, search, courseId]);

  const head = "whitespace-nowrap text-right";
  return <div data-testid="course-fees-page" className="space-y-4">
    {courseId ? null : <><div>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">Course fees</h1>
      <p className="text-sm text-foreground-500">Total, enrolment, monthly, discount and administrative fees of every course. Change them on the course's Fees step.</p>
    </div>
    <SearchBox label="Search courses" value={search} onSearch={setSearch} placeholder="Search course code or name" /></>}
    <Card>
      {error ? <ListMessage icon="ri-error-warning-line" title="Course fees did not load" text={error} action={<Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>} />
        : courses && shown.length === 0 ? <ListMessage icon="ri-money-dollar-circle-line" title={courses.length ? "No courses match" : "No courses yet"} text={courses.length ? "Check the spelling." : "Add a course first; its fees show here."} />
        : <ResponsiveTable aria-busy={!courses}>
          <thead><tr>
            <th className="w-[30%]">Course</th>
            <th className={head}>Total fees</th><th className={head}>Enrolment fee</th><th className={head}>Monthly fee</th>
            <th className={head}>Discount</th><th className={head}>Administrative fee</th><th className="w-20"><span className="sr-only">Edit</span></th>
          </tr></thead>
          <tbody>
            {!courses ? <tr><td colSpan={7} className="py-10 text-center text-foreground-500">Loading course fees…</td></tr> : shown.flatMap(c => {
              const list = prices.get(c.id) ?? [{ label: "Course price", items: [] }];
              return list.map((p, index) => <tr key={c.id + ":" + p.label} className={"align-top " + (index ? "bg-background-100/50" : "")} data-testid="course-fee-row">
                <td>{index === 0 ? <>
                  <span className="font-medium text-foreground-900">{c.code} {c.name}</span>
                  {!c.isActive ? <Badge className="ml-2">Inactive</Badge> : null}
                  {list.length > 1 ? <span className="block text-xs text-foreground-500">{p.label}</span> : null}
                </> : <span className="pl-3 text-xs font-medium text-foreground-600">↳ {p.label}</span>}</td>
                <td className="whitespace-nowrap text-right font-semibold tabular-nums">{p.items.length ? money(feeTotal(p.items)) : <span className="font-normal text-foreground-400">Not set</span>}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["enrolment", "application"]))}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["monthly"]))}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["discount"]), true)}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{cell(sum(p.items, ["administrative"]))}</td>
                <td className="text-right">{index === 0 ? <Link to={stepPath(c.id, "fees")} className="text-sm font-semibold text-primary-700 hover:underline">Edit</Link> : null}</td>
              </tr>);
            })}
          </tbody>
        </ResponsiveTable>}
    </Card>
  </div>;
}
