// Course Overview › CRICOS (owner, 2026-11-30: "grab data from CRICOS also and display"): the course's entry on the CRICOS register,
// read live by its CRICOS course code through the cricos-lookup function (nothing is saved). If the register cannot be read, the
// CRICOS details saved on the course are shown instead.
import { useEffect, useState } from "react";
import { CODE_PATTERN, CRICOS_SECTIONS, LOCATION_FIELDS, display, loadCricos, lookupCricos, type CricosFields, type CricosLocation } from "@/pages/admin/lib/cricos";

type Entry = { fields: CricosFields; locations: CricosLocation[]; warnings: string[]; fetchedAt: string | null; live: boolean };
/** Read once per CRICOS code while the page is open. */
const live = new Map<string, Promise<Entry>>();
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" }) : "";

export default function CricosOverview({ courseId, cricosCode }: { courseId: string; cricosCode: string }) {
  const code = cricosCode.trim().toUpperCase();
  const [state, setState] = useState<{ code: string; entry?: Entry; error?: string } | null>(null);
  useEffect(() => {
    let on = true;
    setState(null);
    const saved = (reason: string) => loadCricos(courseId)
      .then(record => { if (on) setState({ code, entry: { fields: record.fields, locations: record.locations, warnings: [reason], fetchedAt: record.fetchedAt, live: false } }); })
      .catch((cause: unknown) => { if (on) setState({ code, error: cause instanceof Error ? cause.message : "CRICOS details could not be read." }); });
    if (!CODE_PATTERN.test(code)) { void saved(code ? `${code} is not a CRICOS course code (6 digits and a letter).` : "This course has no CRICOS code."); return () => { on = false; }; }
    let pending = live.get(code);
    if (!pending) {
      pending = lookupCricos(code).then(found => ({ fields: found.fields, locations: found.locations, warnings: found.warnings ?? [], fetchedAt: found.fetched_at, live: true }));
      live.set(code, pending);
    }
    pending.then(entry => { if (on) setState({ code, entry }); })
      .catch((cause: unknown) => { live.delete(code); void saved(`The CRICOS register could not be read just now (${cause instanceof Error ? cause.message : "no answer"}). Showing the details saved on the course.`); });
    return () => { on = false; };
  }, [code, courseId]);

  const card = "rounded-xl border border-background-200 bg-background-50";
  const head = <h3 className="flex items-center gap-2 border-b border-background-200 px-4 py-3 font-heading text-sm font-semibold text-foreground-900">
    <i className="ri-earth-line text-primary-600" aria-hidden="true" />CRICOS{code ? <span className="font-normal text-foreground-500">· {code}</span> : null}
</h3>;
  if (!state || state.code !== code) return <section className={card}>{head}<p role="status" className="px-4 py-6 text-center text-sm text-foreground-500">Reading {code || "the course"} from the CRICOS register…</p></section>;
  if (!state.entry) return <section className={card}>{head}<p className="px-4 py-3 text-sm text-red-700">{state.error}</p></section>;

  const { fields, locations, warnings, fetchedAt } = state.entry;
  const sections = CRICOS_SECTIONS.map(section => ({ title: section.title, rows: section.fields.filter(field => fields[field.key] !== null && fields[field.key] !== undefined && fields[field.key] !== "") }))
    .filter(section => section.rows.length);
  return <section className={card}>
    {head}
    <div className="space-y-4 p-4 text-sm">
      {warnings.length ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">{warnings.join(" ")}</p> : null}
      {!sections.length && !locations.length ? <p className="text-foreground-500">No CRICOS details found for this course.</p> : null}
      {sections.map(section => <div key={section.title}>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">{section.title}</h4>
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{section.rows.map(field => <div key={field.key} className={"min-w-0 " + (field.wide ? "sm:col-span-2" : "")}>
          <dt className="text-xs text-foreground-500">{field.label}</dt>
          <dd className="break-words font-medium text-foreground-950">{field.key === "institution_website" && fields[field.key]
            ? <a className="text-primary-700 underline" href={/^https?:/i.test(String(fields[field.key])) ? String(fields[field.key]) : `https://${String(fields[field.key])}`} target="_blank" rel="noreferrer">{String(fields[field.key])}</a>
            : display(field.key, fields[field.key])}</dd></div>)}</dl>
      </div>)}
      {locations.length ? <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Locations ({locations.length})</h4>
        <ul className="space-y-1.5">{locations.map((row, index) => <li key={index} className="rounded-lg border border-background-200 px-3 py-2">
          <span className="font-semibold text-foreground-950">{row.location_name}</span>{row.location_type ? <span className="ml-2 text-xs text-foreground-500">{row.location_type}</span> : null}
          <span className="block text-foreground-700">{LOCATION_FIELDS.filter(f => f.key !== "location_name" && f.key !== "location_type").map(f => row[f.key]).filter(Boolean).join(", ")}</span>
        </li>)}</ul>
      </div> : null}
      {fetchedAt ? <p className="text-xs text-foreground-500">{state.entry.live ? "Read from the CRICOS register" : "Saved from the CRICOS register"} {when(fetchedAt)}.</p> : null}
    </div>
  </section>;
}
