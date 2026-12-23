import { useEffect, useMemo, useRef, useState } from "react";
import IntakeSelect from "@/pages/agency/components/IntakeSelect";
import { intakeKey, type OpenIntake } from "@/pages/agency/lib/intakes";
import { checkApplicationPackage, type PackageCheck } from "@/pages/agency/lib/portalApplications";

// MULTI-COURSE MC-7 (owner 2026-12-23): "Add another course to this application" in the enrolment form (agents, students, staff).
// One course looks and works exactly as before: this part shows only a button until a second course is added. Each course has its own
// intake; the list is in study order (by AQF level when a course is added; Move up / down and Remove until the letter is sent), with the
// gaps between courses, what is paid now (the first course) and later (each later course's material fee), blocks and warnings.
// rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.

/** One course of the application: index 0 is the course chosen above (the first course). */
export interface PackageItem { course: string; intakeId: string; intakeLabel: string; joinDate?: string }

// rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
export const MAX_PACKAGE_COURSES = 3;

const money = (cents: number | null | undefined) =>
  cents == null ? "not set" : new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);

// rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
export default function WizardPackageCourses({ items, courseOptions, courseIdOf, onItems, readOnly = false, error, defaultLoad, onlyLoad, className }: {
  items: PackageItem[];
  courseOptions: string[] | null;
  courseIdOf: (label: string) => string | null;
  /** The new list (index 0 becomes the first course). */
  onItems: (items: PackageItem[]) => void;
  readOnly?: boolean;
  error?: string;
  // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  defaultLoad?: "coe" | "voe";
  onlyLoad?: "coe" | "voe";
  className: string;
}) {
  const [check, setCheck] = useState<PackageCheck | null>(null);
  const [checkError, setCheckError] = useState("");
  const sortNext = useRef(false);
  const many = items.length > 1;
  const ids = useMemo(() => items.map((item) => ({ courseId: item.course ? courseIdOf(item.course) ?? "" : "", intakeId: item.intakeId || null })), [items, courseIdOf]);
  const key = JSON.stringify(ids);

  useEffect(() => {
    if (!many || ids.some((item) => !item.courseId)) { setCheck(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      checkApplicationPackage(ids).then((result) => {
        if (!live) return;
        setCheck(result); setCheckError("");
        // A course just added goes into study order by AQF level (lowest first); the order can still be changed by hand.
        if (sortNext.current) {
          sortNext.current = false;
          const rank = (index: number) => result.courses[index]?.aqf ?? 99;
          const order = items.map((_, index) => index).sort((a, b) => rank(a) - rank(b) || a - b);
          if (order.some((at, index) => at !== index)) onItems(order.map((at) => items[at]));
        }
      }, (e: unknown) => { if (live) setCheckError(e instanceof Error ? e.message : "The courses could not be checked."); });
    }, 250);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the check runs when the courses or intakes change
  }, [key, many]);

  const set = (index: number, patch: Partial<PackageItem>) => onItems(items.map((item, at) => (at === index ? { ...item, ...patch } : item)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...items];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onItems(next);
  };
  const add = () => onItems([...items, { course: "", intakeId: "", intakeLabel: "" }]);
  const remove = (index: number) => onItems(items.filter((_, at) => at !== index));
  const taken = (index: number) => new Set(items.filter((_, at) => at !== index).map((item) => item.course));

  if (!many) {
    if (readOnly || !items[0]?.course) return null;
    return (
      <div data-testid="wizard-package-add-wrap">
        <button type="button" onClick={add} data-testid="wizard-add-course"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:text-primary-800">
          <i className="ri-add-line" aria-hidden="true" /> Add another course to this application
        </button>
      </div>
    );
  }

  const row = (index: number) => check?.courses[index];
  return (
    <section id="wizard-course_package" tabIndex={-1} className="space-y-3 rounded-lg border border-background-200 bg-background-50 p-3 sm:p-4" data-testid="wizard-package" aria-label="Courses in this application">
      <div>
        <h3 className="text-sm font-semibold text-foreground-900">Courses in this application</h3>
        <p className="text-xs text-foreground-600">In study order: one offer letter and one signature for all of them. Each course has its own intake.</p>
      </div>
      <ol className="space-y-3">
        {items.map((item, index) => {
          const info = row(index);
          return (
            <li key={index} className="rounded-md border border-background-200 bg-white p-3" data-testid={`wizard-package-row-${index + 1}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Course {index + 1}{index === 0 ? " (first)" : ""}{info?.level ? ` · ${info.level}` : ""}</span>
                {readOnly ? null : (
                  <span className="flex items-center gap-1">
                    <button type="button" className="rounded px-2 py-1 text-xs text-foreground-700 hover:bg-background-100 disabled:opacity-40" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move course ${index + 1} up`} data-testid={`wizard-package-up-${index + 1}`}><i className="ri-arrow-up-line" aria-hidden="true" /> Up</button>
                    <button type="button" className="rounded px-2 py-1 text-xs text-foreground-700 hover:bg-background-100 disabled:opacity-40" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label={`Move course ${index + 1} down`} data-testid={`wizard-package-down-${index + 1}`}><i className="ri-arrow-down-line" aria-hidden="true" /> Down</button>
                    {index > 0 ? <button type="button" className="rounded px-2 py-1 text-xs text-primary-700 hover:bg-primary-50" onClick={() => remove(index)} data-testid={`wizard-package-remove-${index + 1}`}><i className="ri-close-line" aria-hidden="true" /> Remove</button> : null}
                  </span>
                )}
              </div>
              {index === 0 || readOnly ? (
                <p className="mt-1 text-sm font-medium text-foreground-900">{item.course || "—"}<span className="block text-xs font-normal text-foreground-600">Intake: {item.intakeLabel || info?.intake?.label || "not chosen"}{index === 0 && !readOnly ? " (change it above)" : ""}</span></p>
              ) : (
                <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor={`wizard-package-course-${index + 1}`} className="mb-1 block text-xs font-medium text-foreground-700">Course</label>
                    <select id={`wizard-package-course-${index + 1}`} className={className} value={item.course} data-testid={`wizard-package-course-${index + 1}`}
                      onChange={(e) => { sortNext.current = true; set(index, { course: e.target.value, intakeId: "", intakeLabel: "", joinDate: "" }); }}>
                      <option value="">{courseOptions === null ? "Loading courses…" : "Select a course"}</option>
                      {(courseOptions ?? []).filter((label) => !taken(index).has(label)).map((label) => <option key={label} value={label}>{label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`wizard-package-intake-${index + 1}`} className="mb-1 block text-xs font-medium text-foreground-700">Intake</label>
                    <IntakeSelect id={`wizard-package-intake-${index + 1}`} courseId={item.course ? courseIdOf(item.course) : null} className={className}
                      value={intakeKey(item.intakeId, item.intakeLabel, item.joinDate)} defaultLoad={defaultLoad} onlyLoad={onlyLoad}
                      onChange={(intake: OpenIntake | null) => set(index, { intakeId: intake?.id ?? "", intakeLabel: intake?.display ?? "", joinDate: intake?.joinDate ?? "" })} />
                  </div>
                </div>
              )}
              {info ? (
                <p className="mt-2 text-xs text-foreground-600" data-testid={`wizard-package-info-${index + 1}`}>
                  {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value. */}
                  {info.gapDays != null ? <span className="mr-2">{info.gapDays === 0 ? "Starts straight after the course before." : `Gap: ${info.gapDays} day${info.gapDays === 1 ? "" : "s"} after the course before.`}</span> : null}
                  {index === 0 ? <span>Pay now: {money((info.enrolCents ?? 0) + (info.materialCents ?? 0))}</span> : <span>Later: material fee {money(info.materialCents)}</span>}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      {readOnly || items.length >= MAX_PACKAGE_COURSES ? null : (
        <button type="button" onClick={add} data-testid="wizard-add-course" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:text-primary-800">
          <i className="ri-add-line" aria-hidden="true" /> Add another course to this application
        </button>
      )}
      {check ? (
        <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2" data-testid="wizard-package-pay">
          <div className="rounded-md bg-primary-50 p-3">
            <p className="font-semibold text-primary-900">Pay now: {money(check.payNowCents)}</p>
            <p className="text-xs text-primary-900">{check.payNow}</p>
          </div>
          <div className="rounded-md bg-background-100 p-3">
            <p className="font-semibold text-foreground-900">Later</p>
            <ul className="text-xs text-foreground-700">
              {check.later.map((item) => <li key={item.code}>{item.code}: material fee {money(item.materialCents)}. {item.due}</li>)}
            </ul>
          </div>
          {check.totalCents != null ? <p className="text-xs text-foreground-600 sm:col-span-2">All courses together: {money(check.totalCents)}.</p> : null}
        </div>
      ) : null}
      {check?.warnings.length ? <ul className="space-y-1 rounded-md bg-amber-50 p-2 text-xs text-amber-900" data-testid="wizard-package-warnings">{check.warnings.map((text) => <li key={text}><i className="ri-error-warning-line" aria-hidden="true" /> {text}</li>)}</ul> : null}
      {check?.blocks.length ? <ul className="space-y-1 rounded-md bg-red-50 p-2 text-xs text-red-800" role="alert" data-testid="wizard-package-blocks">{check.blocks.map((text) => <li key={text}>{text}</li>)}</ul> : null}
      {checkError ? <p className="text-xs text-red-700" role="alert">{checkError}</p> : null}
      {error ? <p className="text-xs font-medium text-red-700" role="alert" data-testid="wizard-package-error">{error}</p> : null}
    </section>
  );
}
